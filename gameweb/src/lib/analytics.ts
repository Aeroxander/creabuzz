/**
 * Minimal first-party Play analytics: anonymous funnel events, no third-party script, no wallet/pubkey/IP/content.
 *
 * The app keeps random `visitor` and `session` ids in local storage and posts small batches to `POST /api/analytics`.
 * The relay allowlists event names and stores only flat props. In unit tests `track` is a no-op unless a sink is set.
 * Respects Do Not Track and a local `creaton.analytics.optout` = "1".
 */
export type AnalyticsEventName =
  | "visit"
  | "game_open"
  | "play_start"
  | "clip_open"
  | "clip_share"
  | "share_click"
  | "item_shelf_view"
  | "buy_started"
  | "buy_confirmed"
  | "publish_succeeded";

export type AnalyticsProps = Record<string, string | number | boolean | null>;

interface Queued {
  event: AnalyticsEventName;
  props: AnalyticsProps;
}

interface AnalyticsBatch {
  visitor: string;
  session: string;
  events: Queued[];
}

type Sink = (batch: AnalyticsBatch) => Promise<void> | void;

const VISITOR_KEY = "creaton.analytics.visitor";
const SESSION_KEY = "creaton.analytics.session";
const OPTOUT_KEY = "creaton.analytics.optout";
const FLUSH_MS = 2_000;
const MAX_BATCH = 10;
let queue: Queued[] = [];
let timer: number | undefined;
let sink: Sink = defaultSink;
let sinkOverridden = false;

function canStore(): boolean {
  try {
    return typeof window !== "undefined" && !!window.localStorage;
  } catch {
    return false;
  }
}
function randomId(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function")
    return crypto.randomUUID();
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}-${Math.random().toString(36).slice(2)}`;
}
function kept(store: Storage | undefined, key: string): string {
  try {
    const old = store?.getItem(key) ?? null;
    if (old && /^[A-Za-z0-9_-]{8,64}$/.test(old)) return old;
    const next = randomId()
      .replace(/[^A-Za-z0-9_-]/g, "")
      .slice(0, 64);
    store?.setItem(key, next);
    return next;
  } catch {
    return randomId()
      .replace(/[^A-Za-z0-9_-]/g, "")
      .slice(0, 64);
  }
}
function ids(): { visitor: string; session: string } {
  if (!canStore()) return { visitor: randomId(), session: randomId() };
  try {
    return {
      visitor: kept(window.localStorage, VISITOR_KEY),
      session: kept(window.sessionStorage, SESSION_KEY),
    };
  } catch {
    return { visitor: randomId(), session: randomId() };
  }
}
function optedOut(): boolean {
  try {
    if (typeof navigator !== "undefined" && navigator.doNotTrack === "1")
      return true;
    return window.localStorage.getItem(OPTOUT_KEY) === "1";
  } catch {
    return false;
  }
}
function cleanProps(
  props: Record<string, unknown> | undefined,
): AnalyticsProps {
  const out: AnalyticsProps = {};
  for (const [key, value] of Object.entries(props ?? {})) {
    if (key.length === 0 || key.length > 40) continue;
    if (typeof value === "string") out[key] = value.slice(0, 200);
    else if (
      typeof value === "number" ||
      typeof value === "boolean" ||
      value === null
    )
      out[key] = value;
  }
  return out;
}

async function defaultSink(batch: AnalyticsBatch): Promise<void> {
  try {
    await fetch("/api/analytics", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(batch),
      keepalive: true,
    });
  } catch {
    // Analytics is best-effort; never interrupt the product for a lost event.
  }
}

/** Record one anonymous event. `surface` (path) and `game` (coordinate/digest) are promoted to report columns. */
export function track(
  event: AnalyticsEventName,
  props: AnalyticsProps = {},
): void {
  if (!sinkOverridden && import.meta.env.MODE === "test") return;
  if (optedOut()) return;
  queue.push({ event, props: cleanProps(props) });
  if (queue.length >= MAX_BATCH) {
    void flushAnalytics();
    return;
  }
  if (timer === undefined && typeof window !== "undefined") {
    timer = window.setTimeout(() => {
      timer = undefined;
      void flushAnalytics();
    }, FLUSH_MS);
  }
}

/** Send what is queued now. Called by the timer, page hide and tests; rejects only if an injected sink throws. */
export async function flushAnalytics(): Promise<void> {
  if (timer !== undefined && typeof window !== "undefined") {
    window.clearTimeout(timer);
    timer = undefined;
  }
  if (queue.length === 0) return;
  const events = queue.splice(0, MAX_BATCH);
  const { visitor, session } = ids();
  await sink({ visitor, session, events });
}

/** Test seam: `null` restores the network sink and the test-mode no-op. */
export function setAnalyticsSink(next: Sink | null): void {
  sink = next ?? defaultSink;
  sinkOverridden = next !== null;
  queue = [];
  if (timer !== undefined && typeof window !== "undefined") {
    window.clearTimeout(timer);
    timer = undefined;
  }
}

/** Opt out of analytics on this browser (sets a local flag and clears queued events). */
export function setAnalyticsOptOut(optOut: boolean): void {
  try {
    if (optOut) window.localStorage.setItem(OPTOUT_KEY, "1");
    else window.localStorage.removeItem(OPTOUT_KEY);
    if (optOut) queue = [];
  } catch {
    // Storage unavailable: analytics stays local to the page.
  }
}

if (typeof window !== "undefined") {
  window.addEventListener("pagehide", () => {
    void flushAnalytics();
  });
}
