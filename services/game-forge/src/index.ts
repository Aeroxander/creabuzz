import { dataDirectory, listenAddress, promptMaxLength } from "./config.js";
import { llmConfigFromEnv } from "./llm.js";
import { startForgeServer } from "./server.js";

const address = listenAddress();
const dataDir = dataDirectory();
const llm = llmConfigFromEnv(process.env);
const explicitBase = process.env.FORGE_PUBLIC_URL?.trim();

const handle = await startForgeServer({
  port: address.port,
  hostname: address.hostname,
  dataDir,
  ...(explicitBase ? { publicBase: explicitBase } : {}),
  llm,
  promptMaxLength: promptMaxLength(process.env),
});

console.log(
  `game-forge: listening on ${handle.base} (${handle.store.size()} built game(s); planner ${llm ? `llm ${llm.model}` : "deterministic"})`,
);

let stopping = false;
function shutdown(signal: string): void {
  if (stopping) return;
  stopping = true;
  console.log(`game-forge: stopping (${signal})`);
  const force = setTimeout(() => process.exit(1), 5_000);
  force.unref();
  void handle.close().then(
    () => process.exit(0),
    () => process.exit(1),
  );
}

process.once("SIGINT", () => shutdown("SIGINT"));
process.once("SIGTERM", () => shutdown("SIGTERM"));
