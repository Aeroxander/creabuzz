import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

import { isBlobHash, isRasterImageType } from "./attachment-safety";

describe("attachment safety", () => {
  it("accepts only a 64-digit lowercase hex hash", () => {
    expect(isBlobHash("a".repeat(64))).toBe(true);
    for (const bad of ["x?y=1", "../..", "a".repeat(63), "A".repeat(64), ""])
      expect(isBlobHash(bad)).toBe(false);
  });

  it("opens only raster images, never SVG or other documents", () => {
    for (const ok of ["image/png", "image/jpeg", "image/gif", "image/webp"])
      expect(isRasterImageType(ok)).toBe(true);
    for (const bad of [
      "image/svg+xml",
      "image/svg",
      "text/html",
      "application/octet-stream",
      undefined,
    ])
      expect(isRasterImageType(bad)).toBe(false);
  });

  it("is what the dashboard's attachment code goes through", () => {
    const app = readFileSync(new URL("./App.tsx", import.meta.url), "utf8");
    expect(app).toMatch(/!isBlobHash\(hash\)/);
    expect(app).toMatch(/isRasterImageType\(objectType\)/);
    expect(app).not.toMatch(/startsWith\("image\/"\)/);
  });
});
