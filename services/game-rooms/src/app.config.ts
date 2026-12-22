import { allowedOriginsFromEnv } from "./origins.js";
import { createGameServer } from "./server.js";

/** The default server for the entry point; tests and other hosts build their own with explicit origins. */
const server = createGameServer({
  origins: allowedOriginsFromEnv(process.env.BUZZ_GAME_ROOMS_ORIGINS),
});

export default server;
