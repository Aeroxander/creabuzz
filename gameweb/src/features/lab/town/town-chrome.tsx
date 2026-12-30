import type { CSSProperties } from "react";
import { DraftingCompass, Hammer, Sprout } from "lucide-react";
import type { TownResident, TownRoleId } from "./town-data";

export const TOWN_SERIF =
  '"Iowan Old Style", "Palatino Linotype", Palatino, Georgia, serif';

/** An original little roof-and-sun crest; a town mark, not a borrowed logo. */
export function TownMark({
  className = "",
  background = "#e7c989",
}: {
  className?: string;
  background?: string;
}) {
  return (
    <svg aria-hidden="true" className={className} fill="none" viewBox="0 0 40 40">
      <circle cx="20" cy="20" fill={background} r="20" />
      <circle cx="20" cy="9.3" fill="#b35f41" r="2.05" />
      <path
        d="M10.9 22.4 20 12.2l9.1 10.2"
        stroke="#20372a"
        strokeLinecap="round"
        strokeLinejoin="round"
        strokeWidth="1.7"
      />
      <path
        d="M13.6 22.3v6.6h12.8v-6.6M20 28.9v-4.7"
        stroke="#20372a"
        strokeLinecap="round"
        strokeLinejoin="round"
        strokeWidth="1.7"
      />
      <path
        d="M7.2 32.1c4.2-1.5 7.5-1.5 10.7 0"
        stroke="#20372a"
        strokeLinecap="round"
        strokeOpacity=".46"
        strokeWidth="1.2"
      />
    </svg>
  );
}

export function ResidentAvatar({
  resident,
  size = 32,
  className = "",
  style,
}: {
  resident: TownResident;
  size?: number;
  className?: string;
  style?: CSSProperties;
}) {
  return (
    <span
      aria-hidden="true"
      className={`inline-flex shrink-0 items-center justify-center rounded-full font-medium text-[#fff8e8] shadow-[inset_0_0_0_1px_rgba(255,255,255,0.18)] ${className}`}
      style={{
        backgroundColor: resident.color,
        fontFamily: TOWN_SERIF,
        fontSize: Math.max(12, Math.round(size * 0.42)),
        height: size,
        lineHeight: 1,
        width: size,
        ...style,
      }}
    >
      {resident.initial}
    </span>
  );
}

export function RoleGlyph({
  roleId,
  className = "",
  size = 18,
}: {
  roleId: TownRoleId;
  className?: string;
  size?: number;
}) {
  const Icon = roleId === "farmer" ? Sprout : roleId === "architect" ? Hammer : DraftingCompass;
  return <Icon aria-hidden="true" className={className} size={size} />;
}
