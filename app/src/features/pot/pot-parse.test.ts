// What people type, read strictly: a rate in percent a day. Anything that is not exactly one is nothing, never a guess.
import { describe, expect, it } from "vitest";
import { parseRate } from "./AllowanceSheets";

describe("a rate typed as a percent a day", () => {
  it("reads in parts per million", () => {
    expect(parseRate("0.10")).toBe(1_000);
    expect(parseRate("0.1")).toBe(1_000);
    expect(parseRate("0.2%")).toBe(2_000);
    expect(parseRate("1")).toBe(10_000);
    expect(parseRate("0")).toBe(0);
    expect(parseRate("0.0001")).toBe(1);
  });
  it("is nothing when it is not a rate", () => {
    for (const text of [
      "",
      "abc",
      "-1",
      "0.00001",
      "1,5",
      "1e3",
      "0.1.2",
      "1000",
    ])
      expect(parseRate(text), text).toBeNull();
  });
});
