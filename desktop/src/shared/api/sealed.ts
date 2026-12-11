import { invokeTauri } from "@/shared/api/tauri";

// creabuzz: sealed (paid) posts, kind 30201. See
// desktop/src-tauri/src/commands/sealed.rs for what each command checks.

export type SealedOperator = { url: string; name: string };

export type SealedConfig = {
  configured: boolean;
  chain_id: number;
  paywall: string | null;
  operators: SealedOperator[];
  threshold: number;
  payment: "kernel" | "eoa";
};

export type SealedPost = {
  id: string;
  pubkey: string;
  created_at: number;
  teaser: string;
  content_id: string;
  chain_id: number;
  paywall: string;
  /** Base units as a decimal string (USDC has 6 decimals). */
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

export type SealedPostStatus = {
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

export type SealedBuyResult = {
  hash: string;
  price: string;
  payment: "kernel" | "eoa";
};

export type SealedUnlockResult = {
  content_id: string;
  mime: string | null;
  size: number;
  text: string | null;
  data_url: string | null;
  path: string;
  keys_received: number | null;
  threshold: number;
};

export type SealedPublishResult = {
  event_id: string;
  content_id: string;
  list_hash: string;
};

export function getSealedConfig(): Promise<SealedConfig> {
  return invokeTauri<SealedConfig>("sealed_config");
}

export function getSealedPosts(options?: {
  limit?: number;
  before?: number;
  authors?: string[];
}): Promise<SealedPost[]> {
  return invokeTauri<SealedPost[]>("get_sealed_posts", {
    limit: options?.limit ?? 50,
    before: options?.before ?? null,
    authors: options?.authors ?? null,
  });
}

export function getSealedPostStatus(
  eventId: string,
): Promise<SealedPostStatus> {
  return invokeTauri<SealedPostStatus>("sealed_post_status", { eventId });
}

export function buySealedPost(
  eventId: string,
  maxPrice: string,
): Promise<SealedBuyResult> {
  return invokeTauri<SealedBuyResult>("sealed_buy", { eventId, maxPrice });
}

export function unlockSealedPost(eventId: string): Promise<SealedUnlockResult> {
  return invokeTauri<SealedUnlockResult>("sealed_unlock", { eventId });
}

export function publishSealedPost(input: {
  teaser: string;
  body: string | null;
  pickFile: boolean;
  price: string;
}): Promise<SealedPublishResult | null> {
  return invokeTauri<SealedPublishResult | null>("sealed_publish", input);
}
