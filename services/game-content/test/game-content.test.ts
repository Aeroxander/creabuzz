import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { promises as fs } from "node:fs";
import path from "node:path";
import { after, before, test } from "node:test";
import { zipSync } from "fflate";
import {
  OTHER_PUBKEY,
  packageFiles,
  rawGet,
  type SignOptions,
  sha256,
  signUpload,
  type UploadOptions,
  uniqueName,
  uploadTo,
  type TestHost,
  zipOf,
  zippable,
  startTestHost,
} from "./helpers.js";

let base = "";
let host = "";
let dataDir = "";
let closeHost = async () => {};

const encoder = new TextEncoder();

const upload = (zip: Uint8Array, options: UploadOptions = {}) =>
  uploadTo({ base, host }, zip, options);

const sign = (zip: Uint8Array, options: SignOptions = {}) =>
  signUpload(zip, { host, ...options });

before(async () => {
  const started: TestHost = await startTestHost();
  base = started.base;
  host = started.host;
  dataDir = started.dataDir;
  closeHost = started.close;
});

after(async () => {
  await closeHost();
});

test("health responds and a valid package is stored and served", async () => {
  const health = await fetch(`${base}/health`);
  assert.equal(health.status, 200);
  assert.deepEqual(await health.json(), { ok: true });

  const { manifest, files } = packageFiles();
  const zip = zipOf(files);
  const id = sha256(zip);

  const created = await upload(zip);
  assert.equal(created.status, 201);
  assert.match(
    created.headers.get("access-control-allow-origin") ?? "",
    /http:\/\/app\.test/,
  );
  const body = (await created.json()) as {
    id: string;
    url: string;
    packageUrl: string;
    manifestUrl: string;
    manifest: Record<string, unknown>;
  };
  assert.equal(body.id, id);
  assert.equal(body.url, `${base}/g/${id}/client/index.html`);
  assert.equal(body.manifestUrl, `${base}/g/${id}/game.json`);
  assert.equal(body.packageUrl, `${base}/g/${id}/package.zip`);
  assert.deepEqual(body.manifest, manifest);

  const html = await fetch(body.url);
  assert.equal(html.status, 200);
  assert.equal(html.headers.get("content-type"), "text/html; charset=utf-8");
  assert.equal(
    html.headers.get("cache-control"),
    "public, max-age=31536000, immutable",
  );
  assert.equal(html.headers.get("access-control-allow-origin"), "*");
  assert.equal(
    html.headers.get("cross-origin-resource-policy"),
    "cross-origin",
  );
  assert.equal(html.headers.get("cross-origin-opener-policy"), "same-origin");
  assert.equal(
    html.headers.get("cross-origin-embedder-policy"),
    "credentialless",
  );
  assert.equal(await html.text(), String(files["client/index.html"]));

  const js = await fetch(`${base}/g/${id}/client/app.js`);
  assert.equal(js.status, 200);
  assert.equal(
    js.headers.get("content-type"),
    "text/javascript; charset=utf-8",
  );
  assert.equal(await js.text(), String(files["client/app.js"]));

  const serverFile = await fetch(`${base}/g/${id}/server/index.js`);
  assert.equal(serverFile.status, 200);
  assert.equal(
    serverFile.headers.get("content-type"),
    "text/javascript; charset=utf-8",
  );
  assert.equal(await serverFile.text(), String(files["server/index.js"]));

  const raw = await fetch(body.packageUrl);
  assert.equal(raw.status, 200);
  assert.equal(raw.headers.get("content-type"), "application/zip");
  assert.deepEqual(new Uint8Array(await raw.arrayBuffer()), zip);

  const savedManifest = await fetch(body.manifestUrl);
  assert.equal(savedManifest.status, 200);
  assert.equal(
    savedManifest.headers.get("content-type"),
    "application/json; charset=utf-8",
  );
  assert.deepEqual(await savedManifest.json(), manifest);

  const head = await fetch(body.url, { method: "HEAD" });
  assert.equal(head.status, 200);
  assert.equal(
    head.headers.get("content-length"),
    String(encoder.encode(String(files["client/index.html"])).length),
  );
  assert.equal(await head.text(), "");

  // The same bytes are idempotent: same id, same URLs, 200 instead of 201.
  const again = await upload(zip);
  assert.equal(again.status, 200);
  assert.deepEqual(await again.json(), body);

  // No directory listing, unknown files and dotfiles are not served.
  assert.equal((await fetch(`${base}/g/${id}/client/`)).status, 404);
  assert.equal((await fetch(`${base}/g/${id}/nope.js`)).status, 404);
  assert.equal((await fetch(`${base}/g/${id}/.env`)).status, 404);
  assert.equal((await fetch(`${base}/g/${id}/%2e%2e/game.json`)).status, 404);
  assert.equal(
    (await fetch(`${base}/g/not-an-id/client/index.html`)).status,
    404,
  );

  // Raw encoded paths reach the service unnormalized; the server still refuses them (or the missing dotfile).
  assert.equal(await rawGet(base, `/g/${id}/client/index.html`), 200);
  assert.equal(
    await rawGet(base, `/g/${id}/client/%2e%2e/%2e%2e/game.json`),
    404,
  );
  assert.equal(await rawGet(base, `/g/${id}/%2e%2e/package.zip`), 404);
  assert.equal(await rawGet(base, `/g/${id}/client%5c..%5cgame.json`), 404);
  assert.equal(await rawGet(base, `/g/${id}/client/.env`), 404);
  assert.equal(await rawGet(base, `/g/${id}/client/`), 404);

  // application/octet-stream is the other accepted body type, and `server` is optional.
  const second = zipOf(
    packageFiles({ name: uniqueName("Octet"), server: false }).files,
  );
  const octet = await upload(second, {
    contentType: "application/octet-stream",
  });
  assert.equal(octet.status, 201);
  const octetBody = (await octet.json()) as {
    id: string;
    manifest: { server?: unknown };
  };
  assert.equal(octetBody.manifest.server, undefined);
  assert.equal(
    (await fetch(`${base}/g/${octetBody.id}/client/index.html`)).status,
    200,
  );
});

test("bad or missing upload auth is refused with 401 JSON", async () => {
  const zip = zipOf(packageFiles({ name: "Bad Auth" }).files);
  const event = sign(zip);
  const expired = sign(zip, {
    expiration: Math.floor(Date.now() / 1000) - 10,
  });
  const tampered = {
    ...event,
    sig: (event.sig[0] === "0" ? "1" : "0") + event.sig.slice(1),
  };
  const wrongKey = { ...event, pubkey: OTHER_PUBKEY };

  const cases: Array<{ name: string; options: UploadOptions }> = [
    { name: "missing Authorization", options: { authorization: null } },
    {
      name: "non-Nostr Authorization",
      options: { authorization: "Basic abc" },
    },
    { name: "malformed base64", options: { authorization: "Nostr !!!" } },
    { name: "missing X-SHA-256", options: { xHash: null } },
    { name: "wrong X-SHA-256", options: { xHash: "0".repeat(64) } },
    {
      name: "wrong x tag",
      options: { event: sign(zip, { x: "f".repeat(64) }) },
    },
    { name: "expired proof", options: { event: expired } },
    {
      name: "wrong server",
      options: { event: sign(zip, { server: "other.example" }) },
    },
    {
      name: "wrong kind",
      options: { event: sign(zip, { kind: 24243 }) },
    },
    {
      name: "wrong verb",
      options: { event: sign(zip, { t: "delete" }) },
    },
    { name: "tampered signature", options: { event: tampered } },
    { name: "different signing key", options: { event: wrongKey } },
  ];

  for (const one of cases) {
    const response = await upload(zip, one.options);
    assert.equal(response.status, 401, one.name);
    const body = (await response.json()) as { error?: unknown };
    assert.equal(typeof body.error, "string", one.name);
  }
});

test("an invalid manifest or package layout is refused", async () => {
  const valid = packageFiles({ name: "Layout" });
  const manifest = valid.manifest as Record<string, unknown>;
  const noServerManifest = { ...manifest };
  delete noServerManifest.server;
  const noServerEntry = { ...valid.files };
  delete noServerEntry["server/index.js"];

  const cases: Array<{
    name: string;
    files: Record<string, string | Uint8Array>;
    status: number;
  }> = [
    {
      name: "missing game.json",
      files: { "client/index.html": "<h1>x</h1>" },
      status: 400,
    },
    {
      name: "malformed JSON",
      files: { ...valid.files, "game.json": "{" },
      status: 400,
    },
    {
      name: "invalid manifest format",
      files: {
        ...valid.files,
        "game.json": JSON.stringify({ ...manifest, format: 2 }),
      },
      status: 400,
    },
    {
      name: "entry missing from zip",
      files: {
        ...valid.files,
        "game.json": JSON.stringify({ ...manifest, entry: "client/nope.html" }),
      },
      status: 400,
    },
    {
      name: "server entry missing from zip",
      files: noServerEntry,
      status: 400,
    },
    {
      name: "extra top-level file",
      files: { ...valid.files, "README.md": "hello" },
      status: 400,
    },
    {
      name: "server files without server manifest",
      files: {
        ...valid.files,
        "game.json": JSON.stringify(noServerManifest),
      },
      status: 400,
    },
    {
      name: "entry outside client/",
      files: {
        ...valid.files,
        "game.json": JSON.stringify({ ...manifest, entry: "game.json" }),
      },
      status: 400,
    },
  ];

  for (const one of cases) {
    const zip = zipOf(one.files);
    const response = await upload(zip, { event: sign(zip) });
    assert.equal(response.status, one.status, one.name);
    const body = (await response.json()) as { error?: unknown };
    assert.equal(typeof body.error, "string", one.name);
  }
});

test("unsafe archive paths, collisions and symlinks are refused", async () => {
  const baseFiles = packageFiles({ name: "Unsafe" }).files;
  const probe = `__escape_${randomBytes(3).toString("hex")}`;
  const paths = [
    `../${probe}.txt`,
    `/tmp/${probe}.txt`,
    `client/../../${probe}.txt`,
    `client\\${probe}.js`,
    "client/.env",
    "client/./app.js",
  ];

  for (const unsafe of paths) {
    const zip = zipOf({ ...baseFiles, [unsafe]: "nope" });
    const response = await upload(zip, { event: sign(zip) });
    assert.equal(response.status, 400, unsafe);
  }

  const collisionZips = [
    zipOf({ ...baseFiles, "client/A.js": "a", "client/a.js": "b" }),
    zipOf({ ...baseFiles, "client/x": "a", "client/x/y": "b" }),
    zipOf({ ...baseFiles, "client/a": "a", "client/A/b": "b" }),
  ];
  for (const zip of collisionZips) {
    const response = await upload(zip, { event: sign(zip) });
    assert.equal(response.status, 400);
  }

  const linkZip = zipSync({
    ...zippable(baseFiles),
    "client/link": [
      encoder.encode("x"),
      { os: 3, attrs: (0o120777 << 16) >>> 0 },
    ],
  });
  const linkResponse = await upload(linkZip, { event: sign(linkZip) });
  assert.equal(linkResponse.status, 400);

  // Nothing from the probes was written outside the store.
  await assert.rejects(fs.access(path.join(dataDir, "..", `${probe}.txt`)));
  await assert.rejects(fs.access(path.join("/tmp", `${probe}.txt`)));
});
