import { mkdir } from "node:fs/promises";
import { createGameContentApp } from "./app.js";
import {
  allowedOriginsFromEnv,
  dataDirectory,
  listenAddress,
  publicBaseUrl,
} from "./config.js";

const address = listenAddress();
const origins = allowedOriginsFromEnv(process.env.BUZZ_GAME_CONTENT_ORIGINS);
const dataDir = dataDirectory(process.env.BUZZ_GAME_CONTENT_DIR);
const publicBase = publicBaseUrl(
  process.env.BUZZ_GAME_CONTENT_PUBLIC_URL,
  address,
);

if (origins.length === 0) {
  console.warn(
    "game-content: BUZZ_GAME_CONTENT_ORIGINS is unset; browser uploads from another origin will be refused",
  );
}

await mkdir(dataDir, { recursive: true });
const app = createGameContentApp({ dataDir, publicBase, origins });
const server = app.listen(address.port, address.hostname, () => {
  console.log(
    `game-content: listening on http://${address.hostname}:${address.port} (${origins.length} allowed browser origin(s); public ${publicBase})`,
  );
});
server.on("error", (error) => {
  console.error("game-content: the server stopped", error);
  process.exitCode = 1;
});

let closing = false;
function shutdown(signal: string): void {
  if (closing) return;
  closing = true;
  console.log(`game-content: stopping (${signal})`);
  const force = setTimeout(() => process.exit(1), 5_000);
  force.unref();
  server.close(() => {
    clearTimeout(force);
    process.exit(0);
  });
  server.closeAllConnections?.();
}

process.once("SIGINT", () => shutdown("SIGINT"));
process.once("SIGTERM", () => shutdown("SIGTERM"));
