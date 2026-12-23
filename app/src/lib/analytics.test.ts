import { afterEach, describe, expect, it } from "vitest";
import { flushAnalytics, setAnalyticsSink, track } from "./analytics";

const batches: unknown[] = [];
setAnalyticsSink((batch) => {
  batches.push(batch);
});

afterEach(() => {
  batches.length = 0;
});

describe("minimal Play analytics", () => {
  it("queues allowlisted events with anonymous ids and flushes a batch", async () => {
    track("visit", { surface: "/" });
    track("game_open", { game: "37001:abc:orb" });
    await flushAnalytics();
    expect(batches.length).toBe(1);
    const batch = batches[0] as {
      visitor: string;
      session: string;
      events: Array<{ event: string }>;
    };
    expect(batch.visitor).toMatch(/^[A-Za-z0-9_-]{8,64}$/);
    expect(batch.session).toMatch(/^[A-Za-z0-9_-]{8,64}$/);
    expect(batch.events.map((event) => event.event)).toEqual([
      "visit",
      "game_open",
    ]);
  });

  it("drops non-primitive props and respects opt-out", async () => {
    track("clip_share", { game: "game", nested: { bad: true } as never });
    await flushAnalytics();
    const batch = batches[0] as {
      events: Array<{ props: Record<string, unknown> }>;
    };
    expect(batch.events[0]?.props).toEqual({ game: "game" });
    window.localStorage.setItem("creaton.analytics.optout", "1");
    track("visit", { surface: "/" });
    await flushAnalytics();
    expect(batches.length).toBe(1);
  });
});
