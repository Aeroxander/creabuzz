import { defineRoom, defineServer } from "@colyseus/core";
import { WebSocketTransport } from "@colyseus/ws-transport";
import { Client } from "@colyseus/sdk";
import { GodotFpsRoom } from "../server/index.js";
const server = defineServer({
  greet: false,
  transport: new WebSocketTransport(),
  rooms: { godot_fps: defineRoom(GodotFpsRoom) },
});
await server.listen(2568, "127.0.0.1");
const seed = new Client("ws://127.0.0.1:2568");
const room = await seed.joinOrCreate("godot_fps", { name: "Seeder" });
console.log("ROOM_ID=" + (room.roomId || room.id));
room.onStateChange((s) => {
  console.log("STATE", JSON.stringify(s.toJSON()));
});
