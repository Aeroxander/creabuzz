/**
 * Entry the host runtime imports. `room` is the Colyseus 0.18 Room class; the
 * host wraps it with signed join-ticket auth (setting `client.auth`) before
 * registering it with its matchmaker.
 */
export { ArenaRoom as room } from "./room.js";
export { ArenaRoom } from "./room.js";
export { ArenaRoom as default } from "./room.js";
