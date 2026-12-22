import server from "./app.config.js";
import { allowedOriginsFromEnv, listenAddress } from "./origins.js";

const { hostname, port } = listenAddress();
const origins = allowedOriginsFromEnv(process.env.BUZZ_GAME_ROOMS_ORIGINS);
if (origins.length === 0) {
  console.warn(
    "game-rooms: BUZZ_GAME_ROOMS_ORIGINS is unset; browser calls from another origin will be refused",
  );
}

try {
  // Colyseus installs its own graceful-shutdown handlers for SIGINT/SIGTERM and uncaught exceptions.
  await server.listen(port, hostname);
  console.log(
    `game-rooms: Colyseus listening on http://${hostname}:${port} (${origins.length} allowed browser origin(s))`,
  );
} catch (error) {
  console.error("game-rooms: the server failed to start", error);
  process.exitCode = 1;
}
