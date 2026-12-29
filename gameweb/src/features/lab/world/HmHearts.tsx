import type { ReactElement } from "react";
import { HmItemIcon } from "./HmItemIcon";

/**
 * A compact row of friendship hearts, e.g. ♥♥♥♡♡ for 3 of 5.
 *
 * The host owns the points and the filled-heart count; this is a presentation-only meter shared by
 * the nearby neighbour cards and the Journal villager and companion cards. It is decorative apart
 * from its accessible label (`"Wren: 2 of 5 hearts"`); the surrounding row already names its owner.
 */
export function HmHearts({
  name,
  hearts,
  maxHearts,
  size = 12,
  testId,
}: {
  name: string;
  /** Whole filled hearts from the host. */
  hearts: number;
  /** Number of heart slots at the friendship ceiling. */
  maxHearts: number;
  /** SVG heart size in CSS pixels. */
  size?: number;
  /** Optional test id for audits, e.g. `world-lab-friendship-guide`. */
  testId?: string;
}): ReactElement | null {
  if (!Number.isFinite(maxHearts) || maxHearts <= 0) return null;
  const slots = Math.min(10, Math.max(1, Math.floor(maxHearts)));
  const filled = Math.max(0, Math.min(slots, Math.floor(Number.isFinite(hearts) ? hearts : 0)));
  const label = `${name}: ${filled} of ${slots} ${slots === 1 ? "heart" : "hearts"}`;
  return (
    <span
      aria-label={label}
      className="hm-hearts"
      data-testid={testId}
      role="img"
      title={label}
    >
      {Array.from({ length: slots }, (_, index) => (
        <HmItemIcon
          className={`hm-heart${index < filled ? " is-full" : ""}`}
          item="heart"
          key={index}
          kind="ui"
          size={size}
        />
      ))}
    </span>
  );
}
