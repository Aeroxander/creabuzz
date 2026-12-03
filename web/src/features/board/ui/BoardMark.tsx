/**
 * A board's mark: the first letter of its name on a rounded square, tinted from the name with the same contrast-checked
 * colours a person's picture-less avatar uses. A rounded square, so a board never reads as a person's round avatar. It is
 * decoration (the name is always written beside it), so a screen reader skips it. If boards ever get a picture, this is
 * the one place to change.
 */

import { cn } from "@/shared/lib/cn";
import { avatarFallbackStyle } from "@/shared/ui/UserAvatar";

import { boardMarkLetter } from "../lib/board-mark";

const SIZES = {
  16: "h-4 w-4 rounded text-3xs",
  24: "h-6 w-6 rounded-md text-2xs",
  40: "h-10 w-10 rounded-lg text-base",
  48: "h-12 w-12 rounded-lg text-lg",
} as const;

export function BoardMark({
  name,
  size,
  className,
}: {
  name: string;
  size: keyof typeof SIZES;
  className?: string;
}) {
  return (
    <span
      aria-hidden
      className={cn(
        "grid shrink-0 place-items-center font-bold leading-none",
        SIZES[size],
        "text-white",
        className,
      )}
      data-testid="board-mark"
      style={avatarFallbackStyle(name)}
    >
      {boardMarkLetter(name)}
    </span>
  );
}
