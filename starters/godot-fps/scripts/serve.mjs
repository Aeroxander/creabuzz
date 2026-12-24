import http from "node:http";
import { readFile } from "node:fs/promises";
import { extname, join, normalize, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(
  fileURLToPath(new URL(".", import.meta.url)),
  "../dist/client",
);
const port = Number(process.env.PORT || 4181);
const types = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript",
  ".wasm": "application/wasm",
  ".pck": "application/octet-stream",
  ".png": "image/png",
  ".json": "application/json",
};

http
  .createServer(async (request, response) => {
    let pathname = decodeURIComponent(
      new URL(request.url, "http://localhost").pathname,
    );
    if (pathname.endsWith("/")) pathname += "index.html";
    try {
      const body = await readFile(
        join(root, normalize(pathname).replace(/^(\.\.[/\\])+/, "")),
      );
      response.writeHead(200, {
        "content-type": types[extname(pathname)] ?? "application/octet-stream",
        "cache-control": "no-store",
        "cross-origin-opener-policy": "same-origin",
        "cross-origin-embedder-policy": "require-corp",
        "cross-origin-resource-policy": "cross-origin",
      });
      response.end(body);
    } catch {
      response.writeHead(404);
      response.end("Not found");
    }
  })
  .listen(port, "127.0.0.1", () => {
    console.log(`Godot web build: http://127.0.0.1:${port}/`);
    console.log(
      "Run `pnpm export` first if dist/client/index.html is missing.",
    );
  });
