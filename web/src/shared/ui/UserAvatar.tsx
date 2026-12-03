import * as React from "react";
import type { CSSProperties } from "react";

import { parseAnimatedAvatarUrl } from "@/shared/lib/animatedAvatar";
import { cn } from "@/shared/lib/cn";
import { getInitials } from "@/shared/lib/initials";
import { rewriteRelayUrl } from "@/shared/lib/mediaUrl";
import { SOMEONE } from "@/shared/lib/no-name";
import { useServerMediaSrc } from "@/shared/lib/use-server-media";
import { Avatar, AvatarFallback, AvatarImage } from "@/shared/ui/avatar";

type UserAvatarSize = "xs" | "sm" | "md" | "lg" | "xl";

const sizeClasses: Record<UserAvatarSize, string> = {
  xs: "h-5 w-5 text-3xs",
  sm: "h-6 w-6 text-2xs",
  md: "h-9 w-9 text-xs",
  lg: "h-11 w-11 text-sm",
  xl: "h-16 w-16 text-base",
};

/**
 * A person's picture-less colour, from a stable key (their key, or their name): app/'s hue-from-key gradient. The
 * lightness is the darker step the contrast check needs: white initials on the gradient measure at least 4.9:1 for
 * every hue (the bright 400/500 shades fall under 4.5:1 at the `text-3xs` size these are drawn at, and axe flags them).
 */
export function avatarFallbackStyle(key: string): CSSProperties {
  const hash = Array.from(key.trim().toLowerCase()).reduce(
    (value, character) => (value * 31 + (character.codePointAt(0) ?? 0)) >>> 0,
    0,
  );
  const hue = hash % 360;
  return {
    backgroundImage: `linear-gradient(160deg, hsl(${hue} 50% 30%), hsl(${(hue + 40) % 360} 50% 22%))`,
  };
}

type UserAvatarProps = {
  avatarUrl: string | null;
  displayName: string;
  /** The person's key: the colour of a picture-less avatar follows it (their name when none is given). */
  pubkey?: string;
  size?: UserAvatarSize;
  accent?: boolean;
  shape?: "circle" | "squircle";
  className?: string;
  fallbackDelayMs?: number;
  imageDraggable?: boolean;
  testId?: string;
};

export function UserAvatar({
  avatarUrl,
  displayName,
  pubkey,
  size = "md",
  accent = false,
  shape,
  className,
  fallbackDelayMs = 200,
  imageDraggable,
  testId,
}: UserAvatarProps) {
  // Someone with no name gets a plain disc: an "S" would read as their initial.
  const initials = displayName === SOMEONE ? "" : getInitials(displayName);
  // Animated avatars show their static poster frame until hovered, then play
  // the animation.
  const animated = parseAnimatedAvatarUrl(avatarUrl);
  const [isHovered, setIsHovered] = React.useState(false);
  const address = animated
    ? rewriteRelayUrl(isHovered ? animated.animationUrl : animated.posterUrl)
    : avatarUrl
      ? rewriteRelayUrl(avatarUrl)
      : null;
  // A picture on this community's server needs a signed read; until it has
  // one (or if the reader cannot sign) the initials show.
  const media = useServerMediaSrc(address);
  const src = media.status === "ready" ? media.src : null;
  const resolvedShape = shape ?? "circle";
  const radiusClass =
    resolvedShape === "squircle" ? "rounded-[30%]" : "rounded-full";

  return (
    <Avatar
      // Animated avatars carry their own backdrop disc and transparent
      // surroundings — any container fill would flatten the pop-out.
      className={cn(
        sizeClasses[size],
        radiusClass,
        !animated && "shadow-xs",
        "border border-white/30",
        className,
      )}
      data-testid={testId}
      onMouseEnter={animated ? () => setIsHovered(true) : undefined}
      onMouseLeave={animated ? () => setIsHovered(false) : undefined}
    >
      {src ? (
        <AvatarImage
          alt={`${displayName} avatar`}
          className={cn("object-cover", !animated && "bg-secondary")}
          data-testid={testId ? `${testId}-image` : undefined}
          draggable={imageDraggable}
          referrerPolicy="no-referrer"
          src={src}
        />
      ) : null}
      <AvatarFallback
        className={cn(
          "font-semibold text-white",
          accent && "bg-primary text-primary-foreground",
        )}
        style={accent ? undefined : avatarFallbackStyle(pubkey ?? displayName)}
        data-testid={testId ? `${testId}-fallback` : undefined}
        delayMs={fallbackDelayMs}
      >
        {initials}
      </AvatarFallback>
    </Avatar>
  );
}
