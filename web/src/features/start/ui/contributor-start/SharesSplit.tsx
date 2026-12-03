import { MoreInfo } from "@/shared/ui/more-info";

import { formatBps, formatWhole } from "../../lib/contributor-project";

/**
 * Who holds what, as a bar and two lines: today the founder holds every Share; if the whole work budget were awarded the
 * contributors would hold most. The bar is a picture of the two percentages, which are also said in text, so nothing is
 * told by its colour alone.
 */
export function SharesSplit({
  preview,
}: {
  preview: {
    founderWhole: bigint;
    budgetWhole: bigint;
    contributorsBps: number;
  };
}) {
  const founderBps = 10_000 - preview.contributorsBps;
  const founder = formatBps(founderBps);
  const contributors = formatBps(preview.contributorsBps);
  return (
    <div className="flex flex-col gap-2" data-testid="contributor-preview">
      <div
        className="flex justify-between gap-2 text-xs font-medium"
        aria-hidden
      >
        <span>You {founder}</span>
        <span>Contributors up to {contributors}</span>
      </div>
      <div
        aria-hidden
        className="flex h-2 w-full overflow-hidden rounded-full bg-muted"
        data-testid="contributor-split-bar"
      >
        <div
          className="h-full bg-foreground/60"
          style={{ width: `${founderBps / 100}%` }}
        />
        <div
          className="h-full bg-emerald-500"
          style={{ width: `${preview.contributorsBps / 100}%` }}
        />
      </div>
      <p className="text-sm" data-testid="contributor-preview-start">
        Now: you hold {formatWhole(preview.founderWhole)} of{" "}
        {formatWhole(preview.founderWhole)} Shares.
      </p>
      <MoreInfo label="If all work is awarded">
        <p data-testid="contributor-preview-full">
          If all work is awarded: you {founder}, contributors {contributors} (an
          example).
        </p>
      </MoreInfo>
    </div>
  );
}
