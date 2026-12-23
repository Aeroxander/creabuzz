import { createGateway } from "./gateway.js";
import { gatewayConfigFromEnv } from "./config.js";

const config = gatewayConfigFromEnv();
const gateway = createGateway(config);
const { hostname, port } = config.listen;

if (Object.keys(config.tunnelTokens).length === 0) {
  console.warn(
    "game-gateway: BUZZ_GAME_TUNNEL_TOKENS is unset; any client may open a host tunnel (local/dev only)",
  );
}

let closing = false;
async function shutdown(signal: string): Promise<void> {
  if (closing) return;
  closing = true;
  console.log(`game-gateway: stopping (${signal})`);
  try {
    await gateway.close();
  } catch (error) {
    console.error("game-gateway: error while stopping", error);
  }
  process.exit(0);
}

process.once("SIGINT", () => void shutdown("SIGINT"));
process.once("SIGTERM", () => void shutdown("SIGTERM"));

try {
  await new Promise<void>((resolve, reject) => {
    gateway.server.once("error", reject);
    gateway.server.listen(port, hostname, () => {
      gateway.server.off("error", reject);
      resolve();
    });
  });
  console.log(
    `game-gateway: listening on http://${hostname}:${port}, public URL ${config.publicUrl} (open tunnel: ${Object.keys(config.tunnelTokens).length === 0})`,
  );
} catch (error) {
  console.error("game-gateway: the server failed to start", error);
  process.exitCode = 1;
}
