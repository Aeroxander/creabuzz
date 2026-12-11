// A small network shaper for the Media over QUIC spike (docs/next-version/MOQ-SPIKE.md). NOT shipped: scripts only.
//
// The container has no `tc netem` (the kernel is built without it) and Chromium's network emulation does not reach
// WebTransport, so delay, loss and a rate limit are done here, in user space, on a path of our own:
//
//   - `udpShaper`: sits in front of the relay's UDP port. Every datagram, each way, is dropped with `lossPct`, is
//     queued behind the ones before it at `rateBps` (a queue longer than `queueMs` drops the newest, as a router's
//     buffer does), and is delivered `delayMs` later. QUIC sees real packet loss and a real round trip time.
//   - `tcpShaper`: the same for a TCP port (the HTTP path), with ONE lane per direction shared by every connection (a
//     link has one rate, however many connections use it), and a bound on the queue like the UDP one: TCP cannot drop
//     bytes in user space without breaking the stream, so instead of dropping, a sender whose queue is longer than
//     `queueMs` is paused until it drains (the way a full buffer slows a TCP sender). Loss on the HTTP path is done by
//     the kernel (`dropTcpPort`, an iptables rule on the shaper's port), so TCP really retransmits. The two legs of that
//     path are a loopback hop with no delay (client to shaper) and the shaper's delay: loss is recovered at loopback
//     speed, which is FASTER than on a real 200 ms path. The HTTP numbers under loss are therefore the best case for HTTP.
//
// Both are deterministic given `seed` (a small PRNG), so a run can be repeated.
import { execFileSync } from "node:child_process";
import { createSocket } from "node:dgram";
import { createServer, connect } from "node:net";
import { onTeardown } from "./moq-spike-cleanup.mjs";

function prng(seed) {
  let s = seed >>> 0 || 1;
  return () => {
    // xorshift32
    s ^= s << 13;
    s >>>= 0;
    s ^= s >>> 17;
    s ^= s << 5;
    s >>>= 0;
    return s / 2 ** 32;
  };
}

/** One direction of a link: serialises at `rateBps`, bounds the queue, adds `delayMs`. `send(item, bytes)` is called on delivery. */
function lane({ delayMs, rateBps, queueMs, lossPct, random, deliver }) {
  let freeAt = 0;
  const stats = { sent: 0, dropped: 0, bytes: 0 };
  return {
    stats,
    /** How long what is queued still needs to leave, in milliseconds. */
    backlogMs() {
      return Math.max(0, freeAt - performance.now());
    },
    push(item, bytes, droppable) {
      const now = performance.now();
      if (droppable && lossPct > 0 && random() * 100 < lossPct) {
        stats.dropped += 1;
        return;
      }
      let departs = now;
      if (rateBps > 0) {
        const start = Math.max(now, freeAt);
        if (droppable && queueMs > 0 && start - now > queueMs) {
          stats.dropped += 1;
          return;
        }
        departs = start + (bytes * 8 * 1000) / rateBps;
        freeAt = departs;
      }
      stats.sent += 1;
      stats.bytes += bytes;
      const wait = Math.max(0, departs + delayMs - now);
      setTimeout(() => {
        // A socket closed while a datagram was still "on the wire" just loses it.
        try {
          deliver(item);
        } catch {}
      }, wait);
    },
  };
}

/**
 * UDP in front of `target` (host, port). `delayMs` is each way, so a round trip is twice it.
 * Returns `{ port, stats, stop }`.
 */
export async function udpShaper({
  listenPort,
  target,
  delayMs = 0,
  lossPct = 0,
  rateBps = 0,
  queueMs = 300,
  seed = 1,
}) {
  const random = prng(seed);
  const front = createSocket("udp4");
  const clients = new Map(); // "ip:port" -> { back, address, port }
  const up = (client) =>
    lane({
      delayMs,
      rateBps,
      queueMs,
      lossPct,
      random,
      deliver: (msg) => client.back.send(msg, target.port, target.host),
    });
  const downs = [];
  front.on("message", (msg, from) => {
    const key = `${from.address}:${from.port}`;
    let client = clients.get(key);
    if (!client) {
      const back = createSocket("udp4");
      client = { back, up: null, down: null };
      client.up = up(client);
      client.down = lane({
        delayMs,
        rateBps,
        queueMs,
        lossPct,
        random,
        deliver: (m) => front.send(m, from.port, from.address),
      });
      downs.push(client.down);
      back.on("message", (m) => client.down.push(m, m.length, true));
      back.on("error", () => {});
      clients.set(key, client);
    }
    client.up.push(msg, msg.length, true);
  });
  front.on("error", () => {});
  await new Promise((resolve) => front.bind(listenPort, "127.0.0.1", resolve));
  return {
    port: listenPort,
    get stats() {
      const sum = (f) => downs.reduce((a, d) => a + d.stats[f], 0);
      return {
        downSent: sum("sent"),
        downDropped: sum("dropped"),
        downBytes: sum("bytes"),
      };
    },
    stop() {
      front.close();
      for (const c of clients.values()) c.back.close();
    },
  };
}

/**
 * TCP in front of `target`: delay (each way), a rate limit shared by all connections, and a bounded queue (see the header);
 * no loss. Returns `{ port, stop }`.
 */
export async function tcpShaper({
  listenPort,
  target,
  delayMs = 0,
  rateBps = 0,
  queueMs = 400,
}) {
  const sockets = new Set();
  const laneTo = () =>
    lane({
      delayMs,
      rateBps,
      queueMs: 0,
      lossPct: 0,
      random: () => 1,
      deliver: ({ to, chunk }) => {
        if (!to.destroyed) to.write(chunk);
      },
    });
  // One lane for each direction, shared by every connection.
  const toServer = laneTo();
  const toClient = laneTo();
  const server = createServer((client) => {
    const upstream = connect(target.port, target.host);
    sockets.add(client);
    sockets.add(upstream);
    const pipe = (from, to, l) => {
      from.on("data", (chunk) => {
        l.push({ to, chunk }, chunk.length, false);
        const backlog = l.backlogMs();
        if (queueMs > 0 && backlog > queueMs) {
          // A full queue slows the sender instead of growing without bound.
          from.pause();
          setTimeout(() => from.resume(), backlog - queueMs / 2);
        }
      });
      from.on("end", () => setTimeout(() => to.end(), delayMs + 50));
      from.on("error", () => to.destroy());
    };
    pipe(client, upstream, toServer);
    pipe(upstream, client, toClient);
    client.on("close", () => upstream.destroy());
    upstream.on("close", () => client.destroy());
  });
  await new Promise((resolve) =>
    server.listen(listenPort, "127.0.0.1", resolve),
  );
  return {
    port: listenPort,
    stop() {
      server.close();
      for (const s of sockets) s.destroy();
    },
  };
}

const rule = (port, side, pct) => [
  "-p",
  "tcp",
  `--${side}`,
  String(port),
  "-m",
  "statistic",
  "--mode",
  "random",
  "--probability",
  String(pct / 100),
  "-j",
  "DROP",
];

/**
 * Kernel loss on a loopback TCP port (both directions): needs root and iptables. Returns the function that removes the
 * rules, or throws with the reason (the caller then says loss was not measured). The rules are also removed when the
 * process gets SIGINT, SIGTERM or SIGHUP or exits (moq-spike-cleanup.mjs); after a SIGKILL they stay until removed by
 * hand (`iptables -S INPUT | grep statistic`, then `iptables -D INPUT ...` with the same arguments).
 */
export function dropTcpPort(port, pct) {
  const added = [];
  let unregister = () => {};
  function undo() {
    unregister();
    for (const side of added) {
      try {
        execFileSync("iptables", ["-D", "INPUT", ...rule(port, side, pct)], {
          stdio: "pipe",
        });
      } catch {}
    }
    added.length = 0;
  }
  // Registered before the first rule is added, so a signal between two rules still removes the first.
  unregister = onTeardown(undo);
  try {
    for (const side of ["dport", "sport"]) {
      execFileSync("iptables", ["-I", "INPUT", ...rule(port, side, pct)], {
        stdio: "pipe",
      });
      added.push(side);
    }
  } catch (error) {
    undo();
    throw new Error(`iptables could not add the loss rule: ${error.message}`);
  }
  return undo;
}
