import { hostConfigFromEnv } from "./config.js";
import { isolationStartupError } from "./isolation.js";
import { HostDirectory, type HostDirectoryPayload } from "./directory.js";
import { resolveMatchPublicKey } from "./keys.js";
import { HostOfferPublisher } from "./offer.js";
import { HostReceiptPublisher } from "./receipts.js";
import { HostDemandWatcher } from "./opportunities.js";
import { createGameHost } from "./server.js";
import { TunnelClient } from "./tunnel.js";

const sleep = (ms: number) =>
  new Promise<void>((resolve) => setTimeout(resolve, ms));

async function waitForTunnel(
  client: TunnelClient,
  timeoutMs = 10_000,
): Promise<boolean> {
  const started = Date.now();
  while (Date.now() - started < timeoutMs) {
    if (client.connected) return true;
    await sleep(50);
  }
  return client.connected;
}

async function main(): Promise<void> {
  const config = await hostConfigFromEnv();
  const isolationError = isolationStartupError(config.isolation);
  if (isolationError) throw new Error(isolationError);
  const publicKey = await resolveMatchPublicKey({
    envKey: config.matchPublicKey,
    roomsUrl: config.roomsUrl,
  });
  const host = await createGameHost({
    hostId: config.hostId,
    contentUrl: config.contentUrl,
    packages: config.packages,
    dataDir: config.dataDir,
    publicKey,
    capacity: config.capacity,
    ...(config.hostToken ? { hostToken: config.hostToken } : {}),
    ...(config.roomsUrl ? { roomsUrl: config.roomsUrl } : {}),
  });
  const hostPayload = (): HostDirectoryPayload => ({
    id: config.hostId,
    name: config.hostName,
    region: config.region,
    url: config.publicUrl,
    packages: host.packages(),
    capacity: config.capacity,
    kind: config.hostKind,
    ...(config.payout ? { payout: config.payout } : {}),
    isolation: config.isolation.mode,
  });
  let directory: HostDirectory | undefined;
  let demandWatcher: HostDemandWatcher | undefined;
  let offerPublisher: HostOfferPublisher | undefined;
  let receiptPublisher: HostReceiptPublisher | undefined;
  let tunnel: TunnelClient | undefined;
  let stopping = false;
  const shutdown = async (signal: string): Promise<void> => {
    if (stopping) return;
    stopping = true;
    console.log(`game-host: stopping (${signal})`);
    directory?.stop();
    demandWatcher?.stop();
    offerPublisher?.stop();
    receiptPublisher?.stop();
    tunnel?.stop();
    try {
      await host.close();
    } catch (error) {
      console.error("game-host: error while stopping", error);
    }
    process.exit(0);
  };
  process.once("SIGINT", () => void shutdown("SIGINT"));
  process.once("SIGTERM", () => void shutdown("SIGTERM"));

  try {
    await host.listen(config.listen.port, config.listen.hostname);
    console.log(
      `game-host: ${config.hostId} (${config.region}) listening on http://${config.listen.hostname}:${config.listen.port}; packages: ${host.packages().join(", ") || "(none)"}`,
    );

    if (config.gatewayUrl) {
      const localHost =
        config.listen.hostname === "0.0.0.0"
          ? "127.0.0.1"
          : config.listen.hostname === "::"
            ? "::1"
            : config.listen.hostname;
      tunnel = new TunnelClient({
        gatewayUrl: config.gatewayUrl,
        hostId: config.hostId,
        token: config.tunnelToken,
        localHost,
        localPort: config.listen.port,
        onError: (message, error) =>
          console.warn(
            message,
            error instanceof Error ? error.message : (error ?? ""),
          ),
      });
      tunnel.start();
      const connected = await waitForTunnel(tunnel);
      console.log(
        connected
          ? `game-host: tunnel connected; public URL ${config.publicUrl}`
          : `game-host: tunnel not connected yet; will keep retrying; public URL ${config.publicUrl}`,
      );
    }

    if (config.roomsUrl) {
      directory = new HostDirectory({
        roomsUrl: config.roomsUrl,
        hostToken: config.hostToken,
        host: hostPayload,
        onError: (message, error) =>
          console.warn(
            message,
            error instanceof Error ? error.message : (error ?? ""),
          ),
      });
      directory.start();
      console.log(`game-host: registering with ${config.roomsUrl} every 10s`);
    } else {
      console.log(
        "game-host: BUZZ_GAME_ROOMS_URL is unset; registration skipped",
      );
    }

    if (config.autoHost && config.roomsUrl) {
      demandWatcher = new HostDemandWatcher({
        roomsUrl: config.roomsUrl,
        store: host.store,
        limit: config.autoLimit,
        onLoaded: (packageId) =>
          console.log(
            `game-host: picked up demanded package ${packageId.slice(0, 12)}…`,
          ),
        onError: (message, error) =>
          console.warn(
            message,
            error instanceof Error ? error.message : (error ?? ""),
          ),
      });
      demandWatcher.start();
      console.log(
        `game-host: demand-driven hosting is on; polling opportunities (up to ${config.autoLimit} per poll)`,
      );
    }

    if (config.offerRelayUrl && config.offerSecretKey) {
      if (config.nostrReceipts && config.roomsUrl) {
        receiptPublisher = new HostReceiptPublisher({
          roomsUrl: config.roomsUrl,
          hostId: config.hostId,
          publicKey,
          relayUrl: config.offerRelayUrl,
          secretKey: config.offerSecretKey,
          onPublished: (entry) =>
            console.log(
              `game-host: published Nostr receipt for match ${entry.matchKey}`,
            ),
          onError: (message, error) =>
            console.warn(
              message,
              error instanceof Error ? error.message : (error ?? ""),
            ),
        });
        receiptPublisher.start();
        console.log(
          `game-host: publishing signed match receipts (kind 37023) to ${config.offerRelayUrl}`,
        );
      }
      offerPublisher = new HostOfferPublisher({
        relayUrl: config.offerRelayUrl,
        host: hostPayload,
        secretKey: config.offerSecretKey,
        onError: (message, error) =>
          console.warn(
            message,
            error instanceof Error ? error.message : (error ?? ""),
          ),
      });
      offerPublisher.start();
      console.log(
        `game-host: publishing a Nostr host offer (kind 37022) to ${config.offerRelayUrl}`,
      );
    }
  } catch (error) {
    tunnel?.stop();
    demandWatcher?.stop();
    receiptPublisher?.stop();
    offerPublisher?.stop();
    directory?.stop();
    await host.close().catch(() => {});
    throw error;
  }
}

main().catch((error) => {
  console.error("game-host: failed to start", error);
  process.exitCode = 1;
});
