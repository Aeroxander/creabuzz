// Teardown for the Media over QUIC spike scripts (docs/next-version/MOQ-SPIKE.md). Scripts only.
//
// A `finally` block does not run when Node is ended by a signal (Ctrl-C, `timeout 170 node ...`, a kill). The spike starts
// things that outlive it: the `moq-relay` child process and the iptables loss rules. Whatever starts such a thing registers
// its stop function here, so SIGINT, SIGTERM and SIGHUP (and a normal exit) stop it too. A SIGKILL cannot be caught: after
// one, look for a leftover `moq-relay` and for loss rules (`iptables -S INPUT | grep statistic`), see TRY-IT.md part 19.
const jobs = new Set();
let installed = false;

/** Runs every registered stop function now (the sync part of each first, in one go), then waits for the async parts. */
async function runAll() {
  const pending = [];
  for (const job of [...jobs]) {
    jobs.delete(job);
    try {
      const result = job(true);
      if (result && typeof result.then === "function") {
        pending.push(result.catch(() => {}));
      }
    } catch {}
  }
  await Promise.race([
    Promise.allSettled(pending),
    new Promise((resolve) => setTimeout(resolve, 5000)),
  ]);
}

function install() {
  if (installed) return;
  installed = true;
  // 'exit' allows only sync work: it is the net for a normal end and for `process.exit` elsewhere.
  process.on("exit", () => {
    for (const job of [...jobs]) {
      jobs.delete(job);
      try {
        job(true);
      } catch {}
    }
  });
  for (const [signal, code] of [
    ["SIGINT", 130],
    ["SIGTERM", 143],
    ["SIGHUP", 129],
  ]) {
    process.once(signal, () => {
      runAll().finally(() => process.exit(code));
    });
  }
}

/**
 * Registers `stop` (sync or async, safe to call twice) to run on a signal or exit. It is called with `true` there: the
 * process is going away, so a child that would take time to leave on its own is to be killed outright. Returns a function
 * that unregisters it.
 */
export function onTeardown(stop) {
  install();
  jobs.add(stop);
  return () => {
    jobs.delete(stop);
  };
}
