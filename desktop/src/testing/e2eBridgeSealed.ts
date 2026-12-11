/**
 * creabuzz: mocked sealed (paid) post commands for the e2e bridge.
 *
 * Three seeded posts cover the card states: one locked (buy → unlock runs
 * end to end), one paid but not yet final on chain, and one written by the
 * mock user. Kept apart from e2eBridge.ts so the handlers stay readable.
 */

type MockStatus = {
  account: string;
  listed: boolean;
  active: boolean;
  price: string;
  access_count: number;
  is_creator: boolean;
  access_latest: boolean;
  access_safe: boolean;
  unlocked: boolean;
};

type MockPost = {
  id: string;
  pubkey: string;
  created_at: number;
  teaser: string;
  content_id: string;
  chain_id: number;
  paywall: string;
  price: string | null;
  token_symbol: string | null;
  mime: string | null;
  size: number | null;
  thumb: string | null;
  threshold: number;
  operator_count: number;
  operator_names: string[];
  on_configured_paywall: boolean;
};

const MOCK_ACCOUNT = "0x5e1f00000000000000000000000000000000c0de";
const MOCK_PAYWALL = "0x00000000000000000000000000000000000000aa";
const OPERATORS = [
  { url: "https://keys.creabuzz.example", name: "Creabuzz" },
  { url: "https://keys.atlas-storage.example", name: "Atlas Storage" },
  { url: "https://keys.kitelabs.example", name: "Kite Labs" },
];
const OPERATOR_NAMES = OPERATORS.map((o) => o.name);

/** Delay before a mocked purchase resolves, so the paying state is visible. */
export const MOCK_SEALED_BUY_DELAY_MS = 1_500;
/** Delay before a mocked unlock resolves, so the key-fetch state is visible. */
export const MOCK_SEALED_UNLOCK_DELAY_MS = 1_200;

const UNLOCKED_TEXT: Record<string, string> = {
  "sealed-1":
    "## Full tour notes\n\nThe three venues that sold out first, the set list we settled on, and what we would change next time.\n\n- **Night 1:** open with the new single\n- **Night 2:** acoustic set, no openers",
  "sealed-3":
    "## Studio diary, week 6\n\nStems for the bridge are finished. Uploading the rough mix for buyers first.",
};

let posts: MockPost[] = [];
let statuses = new Map<string, MockStatus>();

function post(
  n: number,
  pubkey: string,
  teaser: string,
  price: string,
  minutesAgo: number,
): MockPost {
  return {
    id: `sealed-${n}`.padEnd(64, "0"),
    pubkey,
    created_at: Math.floor(Date.now() / 1000) - minutesAgo * 60,
    teaser,
    content_id: `${n}`.padStart(64, "c"),
    chain_id: 84532,
    paywall: MOCK_PAYWALL,
    price,
    token_symbol: "USDC",
    mime: "text/markdown",
    size: 2_048 * n,
    thumb: null,
    threshold: 2,
    operator_count: 3,
    operator_names: OPERATOR_NAMES,
    on_configured_paywall: true,
  };
}

function status(overrides: Partial<MockStatus>): MockStatus {
  return {
    account: MOCK_ACCOUNT,
    listed: true,
    active: true,
    price: "5000000",
    access_count: 0,
    is_creator: false,
    access_latest: false,
    access_safe: false,
    unlocked: false,
    ...overrides,
  };
}

/** Restores the seeded posts. Called once when the bridge installs. */
export function resetMockSealed(
  ownPubkey: string,
  alicePubkey: string,
  bobPubkey: string,
): void {
  posts = [
    post(
      1,
      alicePubkey,
      "Tour wrap-up: what worked, what flopped, and the set list. Supporters get the full notes.",
      "5000000",
      12,
    ),
    post(
      2,
      bobPubkey,
      "Early access: the demo of the new track, before it goes anywhere else.",
      "2500000",
      48,
    ),
    post(3, ownPubkey, "Studio diary, week 6.", "3000000", 180),
  ];
  statuses = new Map([
    [posts[0].id, status({ price: "5000000", access_count: 41 })],
    [
      posts[1].id,
      status({ price: "2500000", access_count: 7, access_latest: true }),
    ],
    [
      posts[2].id,
      status({
        price: "3000000",
        access_count: 3,
        is_creator: true,
        unlocked: true,
      }),
    ],
  ]);
}

function sleep(ms: number) {
  return new Promise((resolve) => window.setTimeout(resolve, ms));
}

function requireStatus(eventId: string): MockStatus {
  const s = statuses.get(eventId);
  if (!s) throw new Error("post not found on this relay");
  return s;
}

function unlockResult(eventId: string) {
  const key = eventId.replace(/0+$/, "");
  const text = UNLOCKED_TEXT[key] ?? "Unlocked.";
  return {
    content_id: posts.find((p) => p.id === eventId)?.content_id ?? "",
    mime: "text/markdown",
    size: text.length,
    text,
    data_url: null,
    path: `/mock/sealed/${key}.bin`,
    keys_received: 2,
    threshold: 2,
  };
}

/**
 * Handles a sealed-post command, or returns `undefined` when `command` is
 * not one of them.
 */
export async function handleSealedMockCommand(
  command: string,
  payload: unknown,
): Promise<{ value: unknown } | undefined> {
  const args = (payload ?? {}) as Record<string, unknown>;
  switch (command) {
    case "sealed_config":
      return {
        value: {
          configured: true,
          chain_id: 84532,
          paywall: MOCK_PAYWALL,
          operators: OPERATORS,
          threshold: 2,
          payment: "kernel",
        },
      };
    case "get_sealed_posts":
      return { value: structuredClone(posts) };
    case "sealed_post_status":
      return {
        value: structuredClone(requireStatus(String(args.eventId))),
      };
    case "sealed_buy": {
      const s = requireStatus(String(args.eventId));
      await sleep(MOCK_SEALED_BUY_DELAY_MS);
      s.access_latest = true;
      s.access_safe = true;
      s.access_count += 1;
      return {
        value: {
          hash: `0x${"ab".repeat(32)}`,
          price: s.price,
          payment: "kernel",
        },
      };
    }
    case "sealed_unlock": {
      const eventId = String(args.eventId);
      const s = requireStatus(eventId);
      if (!s.access_safe && !s.unlocked) {
        throw new Error("only 0 of 2 key servers released a key");
      }
      await sleep(MOCK_SEALED_UNLOCK_DELAY_MS);
      s.unlocked = true;
      return { value: unlockResult(eventId) };
    }
    case "sealed_publish":
      return {
        value: {
          event_id: "sealed-9".padEnd(64, "0"),
          content_id: "9".padStart(64, "c"),
          list_hash: `0x${"cd".repeat(32)}`,
        },
      };
    default:
      return undefined;
  }
}
