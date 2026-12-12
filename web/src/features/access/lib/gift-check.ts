/**
 * The two looks at a gift's receiver that the sheet makes before it lets the press through: whether the address can open what
 * is given (`canOpenGift`: no code is a person's own key; code that answers the signature check is a wallet), and where their
 * paid time stands now (so the sheet can say, after, that months were added). The node is the pot's own, checked for the
 * network (`checkedPotNode`); a look that fails is an error the sheet shows as "could not check", never as "fine".
 */

import { readSubscriptionOf } from "@creaton/core/storage/access-buy-read.ts";

import { ethGetCode } from "@/features/launchpad/chain";
import { potNetwork, potRpcUrl } from "@/features/pot/lib/pot-network";
import { checkedPotNode, potRead } from "@/features/pot/lib/pot-read";

import { canOpenGift, SIGNATURE_PROBE } from "./buy-view";

/** What the sheet learns about the receiver of a gift. */
export interface GiftLook {
  can: "yes" | "no";
  /** The end of their paid time now (seconds), zero when none. */
  paidUntil: number;
}

/** Looks at `address` as a receiver of what is given on plan `plan` through the sales contract `access`. */
export async function lookAtReceiver(
  address: string,
  input: { access: string; plan: string },
): Promise<GiftLook> {
  const endpoint = await checkedPotNode(
    potNetwork()?.chainId ?? null,
    potRpcUrl(),
  );
  const code = await ethGetCode(endpoint, address);
  let answer: string | null = null;
  if (code !== "0x" && code !== "") {
    try {
      answer = await potRead()(address, SIGNATURE_PROBE.data);
    } catch {
      answer = null;
    }
  }
  const sub = await readSubscriptionOf(potRead(), { ...input, user: address });
  return { can: canOpenGift(code, answer), paidUntil: sub.paidUntil };
}
