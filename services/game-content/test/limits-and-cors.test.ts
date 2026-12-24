import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { after, before, test } from "node:test";
import { GAME_PACKAGE_LIMITS } from "@creaton/core/project/game-package.ts";
import { DEFAULT_GAME_CONTENT_LIMITS } from "../src/packages.js";
import {
  APP_ORIGIN,
  packageFiles,
  type SignOptions,
  signUpload,
  startTestHost,
  uploadTo,
  type UploadOptions,
  zipOf,
} from "./helpers.js";

let base = "";
let host = "";
let closeHost = async () => {};

const upload = (zip: Uint8Array, options: UploadOptions = {}) =>
  uploadTo({ base, host }, zip, options);

const sign = (zip: Uint8Array, options: SignOptions = {}) =>
  signUpload(zip, { host, ...options });

before(async () => {
  const started = await startTestHost();
  base = started.base;
  host = started.host;
  closeHost = started.close;
});

after(async () => {
  await closeHost();
});

test("too many files is refused", async () => {
  const { files } = packageFiles({ name: "Many files" });
  const many: Record<string, string | Uint8Array> = { ...files };
  // game.json + client/index.html + client/app.js + server/index.js are 4; add 1,998 to reach 2,002.
  for (let index = 0; index < 1_998; index += 1) {
    many[`client/f-${index}.txt`] = "x";
  }
  const zip = zipOf(many);
  const response = await upload(zip, { event: sign(zip) });
  assert.equal(response.status, 400);
  assert.equal(
    ((await response.json()) as { error?: string }).error,
    "too_many_files",
  );
});

test("a file over GAME_PACKAGE_LIMITS.fileBytes is refused", async () => {
  const { files } = packageFiles({ name: "Big file" });
  // Zero-filled so the archive stays small while the extracted file is just over the per-file limit.
  files["client/big.bin"] = new Uint8Array(GAME_PACKAGE_LIMITS.fileBytes + 1);
  const zip = zipOf(files);
  assert.ok(zip.length < GAME_PACKAGE_LIMITS.bytes);
  const response = await upload(zip, { event: sign(zip) });
  assert.equal(response.status, 413);
  assert.equal(
    ((await response.json()) as { error?: string }).error,
    "package_too_large",
  );
});

test("body and aggregate limits are enforced on the same HTTP path", async () => {
  const limited = await startTestHost({
    limits: {
      bytes: 32 * 1024,
      files: 6,
      fileBytes: 8 * 1024,
      uncompressedBytes: 12 * 1024,
    },
  });
  try {
    // A valid tiny package works under these limits.
    const small = packageFiles({ name: "Limited small" });
    const smallZip = zipOf(small.files);
    const smallResponse = await uploadTo(limited, smallZip);
    assert.equal(smallResponse.status, 201);

    // Too many files: base package has 4, add 3 => 7 > 6. Keep each file tiny.
    const tooMany = packageFiles({ name: "Limited many" });
    for (let index = 0; index < 3; index += 1) {
      tooMany.files[`client/f-${index}.txt`] = "x";
    }
    const tooManyZip = zipOf(tooMany.files);
    const manyResponse = await uploadTo(limited, tooManyZip);
    assert.equal(manyResponse.status, 400);
    assert.equal(
      ((await manyResponse.json()) as { error?: string }).error,
      "too_many_files",
    );

    // One file is over the 8 KiB file cap.
    const tooBig = packageFiles({ name: "Limited file" });
    tooBig.files["client/big.bin"] = randomBytes(8 * 1024 + 1);
    const fileZip = zipOf(tooBig.files);
    const fileResponse = await uploadTo(limited, fileZip);
    assert.equal(fileResponse.status, 413);

    // Two 7 KiB files fit individually, but together exceed the 12 KiB aggregate cap.
    const total = packageFiles({ name: "Limited total" });
    total.files["client/a.bin"] = randomBytes(7 * 1024);
    total.files["client/b.bin"] = randomBytes(7 * 1024);
    const totalZip = zipOf(total.files);
    const totalResponse = await uploadTo(limited, totalZip);
    assert.equal(totalResponse.status, 413);

    // The body itself is over the 32 KiB limit; the raw parser refuses before the route.
    const oversizedZip = randomBytes(32 * 1024 + 1);
    const bodyResponse = await uploadTo(limited, oversizedZip, {
      event: sign(oversizedZip, { host: limited.host }),
    });
    assert.equal(bodyResponse.status, 413);
    assert.equal(
      ((await bodyResponse.json()) as { error?: string }).error,
      "package_too_large",
    );
  } finally {
    await limited.close();
  }
});

test("upload CORS preflight follows the allowlist; public GET is open", async () => {
  const allowed = await fetch(`${base}/packages`, {
    method: "OPTIONS",
    headers: {
      Origin: APP_ORIGIN,
      "Access-Control-Request-Method": "POST",
      "Access-Control-Request-Headers": "authorization,content-type,x-sha-256",
    },
  });
  assert.equal(allowed.status, 204);
  assert.equal(allowed.headers.get("access-control-allow-origin"), APP_ORIGIN);
  assert.match(
    allowed.headers.get("access-control-allow-methods") ?? "",
    /POST/,
  );
  assert.match(
    allowed.headers.get("access-control-allow-headers") ?? "",
    /X-SHA-256/i,
  );
  assert.equal(allowed.headers.get("access-control-max-age"), "600");

  const blocked = await fetch(`${base}/packages`, {
    method: "OPTIONS",
    headers: {
      Origin: "https://evil.test",
      "Access-Control-Request-Method": "POST",
    },
  });
  assert.equal(blocked.status, 403);

  const { files } = packageFiles({ name: "CORS upload" });
  const zip = zipOf(files);
  const event = sign(zip);
  const blockedUpload = await upload(zip, {
    event,
    origin: "https://evil.test",
  });
  assert.equal(blockedUpload.status, 403);
  assert.equal((await blockedUpload.json()).error, "origin_not_allowed");

  // No Origin: a server-to-server upload is allowed without CORS headers.
  const serverToServer = await upload(zip, { event, origin: null });
  assert.equal(serverToServer.status, 201);
  assert.equal(serverToServer.headers.get("access-control-allow-origin"), null);

  // Public reads allow any caller.
  const read = await fetch(`${base}/health`, {
    headers: { Origin: "https://anywhere.test" },
  });
  assert.equal(read.status, 200);
  assert.equal(read.headers.get("access-control-allow-origin"), "*");

  const options = await fetch(`${base}/g/anything/client/index.html`, {
    method: "OPTIONS",
    headers: {
      Origin: "https://anywhere.test",
      "Access-Control-Request-Method": "GET",
    },
  });
  assert.equal(options.status, 204);
  assert.equal(options.headers.get("access-control-allow-origin"), "*");

  const wrongType = await fetch(`${base}/packages`, {
    method: "POST",
    headers: { "content-type": "text/plain", origin: APP_ORIGIN },
    body: "not a zip",
  });
  assert.equal(wrongType.status, 415);
  assert.equal((await wrongType.json()).error, "unsupported_media_type");
});

test("default limits are the shared package limits", () => {
  assert.equal(DEFAULT_GAME_CONTENT_LIMITS.bytes, GAME_PACKAGE_LIMITS.bytes);
  assert.equal(DEFAULT_GAME_CONTENT_LIMITS.files, GAME_PACKAGE_LIMITS.files);
  assert.equal(
    DEFAULT_GAME_CONTENT_LIMITS.fileBytes,
    GAME_PACKAGE_LIMITS.fileBytes,
  );
  assert.equal(
    DEFAULT_GAME_CONTENT_LIMITS.uncompressedBytes,
    128 * 1024 * 1024,
  );
});
