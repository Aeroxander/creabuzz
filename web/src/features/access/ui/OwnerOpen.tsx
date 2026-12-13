/**
 * The way in for the creator of a video for sale on a device that does not hold its key (`PrivateNote` loads this only then). The
 * wallet that runs the project opens the video through the key servers with no purchase, so the note offers the same wallet
 * step as the Buy button (connect, switch network) and then one press that asks again. It never offers to buy: the creator is not
 * a buyer of their own video. Loaded on first use, so a page that never shows it never loads it.
 */

import { PotGate } from "@/features/pot/ui/PotGate";
import { PRIVATE_COPY } from "@/features/video/lib/private-copy";
import { Button } from "@/shared/ui/button";

import { soldNetwork } from "../lib/access-network";

/** The wallet step, then the press that asks the key servers again with the connected wallet. */
export default function OwnerOpen({ onOpen }: { onOpen: () => void }) {
  const network = soldNetwork();
  if (!network) return null;
  return (
    <PotGate chainId={network.chainId} what="open your video">
      {() => (
        <Button
          aria-label={PRIVATE_COPY.openWithWalletName}
          data-testid="post-video-own-open"
          onClick={onOpen}
          type="button"
          variant="secondary"
        >
          {PRIVATE_COPY.openWithWallet}
        </Button>
      )}
    </PotGate>
  );
}
