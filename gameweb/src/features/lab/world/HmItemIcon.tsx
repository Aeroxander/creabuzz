import type { ReactElement } from "react";

/**
 * Original storybook item glyphs for the farm Pocket inventory.
 *
 * Each glyph is a flat 32x32 SVG drawing: warm fills, round ink outlines and at
 * most one small highlight or shade. The module owns every shape, uses no
 * gradients, filters, external assets, text or DOM ids, so any number of icons
 * can be rendered side by side without `<defs>` collisions. Shapes are drawn
 * from scratch for this project's crops, tools, dishes and interface marks.
 */

export type HmItemIconKind = "produce" | "seed" | "dish" | "tool" | "ui";

const INK = "#3a2817";
const CREAM = "#fff3d6";
const STEAM = "#8a7a5e";
const LEAF = "#5f8e3a";
const LEAF_DEEP = "#3d6727";
const LEAF_DARK = "#2f5520";
const LEAF_LIGHT = "#8fb654";
const GOLD = "#e9b949";
const GOLD_DEEP = "#b57e1f";
const GOLD_LIGHT = "#f6d77b";
const TERRACOTTA = "#b8562c";
const TERRACOTTA_DARK = "#9c4424";
const WOOD = "#b9803f";
const WOOD_LIGHT = "#e2b979";

/** Shared silhouettes that are painted twice (fill, then a crisp ink outline). */
const CABBAGE_PATH =
  "M16 28.2C9.6 28.2 6 24 6.4 18.4 6.8 12.2 10.8 8 16 8 21.2 8 25.2 12.2 25.6 18.4 26 24 22.4 28.2 16 28.2Z";
const PUMPKIN_PATH =
  "M16 8.6C21.2 8.6 26.2 11.6 26.8 17.6 27.4 23.8 22.8 27.6 16 27.6 9.2 27.6 4.6 23.8 5.2 17.6 5.8 11.6 10.8 8.6 16 8.6Z";
const CLOUD_PATH =
  "M9.2 19C6.2 19 4 16.8 4 14 4 11.4 6 9.4 8.4 9 9.2 6.2 11.6 4.4 14.4 4.4 16.8 4.4 18.8 5.8 19.8 7.8 20.6 7.4 21.4 7.2 22.2 7.2 24.6 7.2 26.4 9 26.8 11.4 27.8 11.6 28.4 12.5 28.4 13.6 28.4 14.6 27.8 15.4 27 15.8 27 17.2 26 18.4 24.6 18.8L24.2 19Z";

type MetalPalette = {
  readonly fill: string;
  readonly light: string;
  readonly dark: string;
};

const STEEL: MetalPalette = {
  fill: "#c3bdae",
  light: "#f3ede0",
  dark: "#8e8776",
};
const COPPER: MetalPalette = {
  fill: "#dd9069",
  light: "#fbe0c6",
  dark: "#a85b3c",
};

type CanPalette = {
  readonly body: string;
  readonly dark: string;
  readonly light: string;
  readonly rose: string;
};

const TEAL_CAN: CanPalette = {
  body: "#7fa6a1",
  dark: "#4f7772",
  light: "#cfe4dd",
  rose: "#9fbfb8",
};
const COPPER_CAN: CanPalette = {
  body: "#dd9069",
  dark: "#a85b3c",
  light: "#fbe0c6",
  rose: "#f0b58f",
};

/**
 * Paper seed packet: crimped top, cream field, leaf-green stripe and a
 * terracotta band with a small leaf stamp. `mark` is the compact original crop
 * drawing placed in the cream field; `null` leaves a generic leaf instead.
 */
function seedPacket(mark: ReactElement | null): ReactElement {
  return (
    <g>
      <rect x="6" y="5.8" width="20" height="23.2" rx="2" fill="#fbf2df" />
      <path d="M6 21H26V22.2H6Z" fill="#6f9c43" />
      <path
        d="M6 22.2H26V27.4C26 28.4 25.2 29 24.2 29H7.8C6.8 29 6 28.4 6 27.4Z"
        fill={TERRACOTTA}
      />
      <rect
        x="6"
        y="5.8"
        width="20"
        height="23.2"
        rx="2"
        fill="none"
        stroke={INK}
        strokeWidth="2"
      />
      <path
        d="M5.6 4.5 8.2 5.5 10.8 4.3 13.4 5.5 16 4.3 18.6 5.5 21.2 4.3 23.8 5.5 26.4 4.5 26.4 7 5.6 7Z"
        fill="#f0ddb7"
        stroke={INK}
        strokeWidth="1.8"
      />
      {mark ?? (
        <g>
          <path
            d="M16 19.6C11.6 18.4 9.4 14.6 10 9.4 14.8 11.4 17.2 15.2 16 19.6Z"
            fill="#6f9c43"
            stroke={INK}
            strokeWidth="1.8"
          />
          <path
            d="M12 11.8C13.4 14.4 14.8 16.8 15.6 19"
            fill="none"
            stroke={LEAF_DEEP}
            strokeWidth="1.2"
          />
          <path
            d="M16 18C18.2 16.6 20.8 16 23 16.6 22 19 19.8 20.4 17.2 20.2Z"
            fill={LEAF_LIGHT}
            stroke={INK}
            strokeWidth="1.8"
          />
        </g>
      )}
      <path
        d="M16 27.2C14 27 12.6 25.9 12 24.2 14.1 24.4 15.6 25.5 16.2 27Z"
        fill={CREAM}
      />
      <path
        d="M16 27.2C18 27 19.4 25.9 20 24.2 17.9 24.4 16.4 25.5 15.8 27Z"
        fill="#f1dca9"
      />
      <path d="M16 27.8V24.8" fill="none" stroke={CREAM} strokeWidth="1.4" />
    </g>
  );
}

/** Woven burlap sack: the UI "sack" and, with a leaf, the produce fallback. */
function sackGlyph(leaf: boolean): ReactElement {
  return (
    <g>
      {leaf ? (
        <g>
          <path
            d="M20.4 10.4C22.2 8 24.8 6.8 27.6 7.2 26.6 10 24 11.8 20.6 11.6Z"
            fill="#6f9c43"
            stroke={INK}
            strokeWidth="1.8"
          />
          <path
            d="M21.6 10.6C23.2 9.6 24.8 8.8 26.4 8.2"
            fill="none"
            stroke={LEAF_DARK}
            strokeWidth="1.2"
          />
        </g>
      ) : null}
      <path
        d="M11.6 12C12 9.8 13.2 8.2 14.8 7 15.2 8 15.6 8.6 16 8.6 16.4 8.6 16.8 8 17.2 7 18.8 8.2 20 9.8 20.4 12Z"
        fill={WOOD_LIGHT}
        stroke={INK}
        strokeWidth="2"
      />
      <path
        d="M11 11.8C8.8 15.6 7.4 19.4 7.8 23 8.2 26 10.8 27.6 13.6 27.9 15.2 28.1 16.8 28.1 18.4 27.9 21.2 27.6 23.8 26 24.2 23 24.6 19.4 23.2 15.6 21 11.8Z"
        fill="#d2a35f"
        stroke={INK}
        strokeWidth="2"
      />
      <path
        d="M10.6 12.2C13.6 13.2 18.4 13.2 21.4 12.2L21.6 14C18.4 15 13.6 15 10.4 14Z"
        fill="#8a5a2d"
        stroke={INK}
        strokeWidth="1.6"
      />
      <path
        d="M10 18.4C13 19.2 19 19.2 22 18.4M9.4 21.6C13 22.4 19 22.4 22.6 21.6M9.8 24.8C13 25.5 19 25.5 22.2 24.8"
        fill="none"
        stroke="#ad7c3f"
        strokeWidth="1.2"
      />
      <path
        d="M12.8 15.6V26.8M16 16V27.2M19.2 15.6V26.8"
        fill="none"
        stroke="#ad7c3f"
        strokeWidth="1.1"
      />
      <path
        d="M11.2 16.2C10.2 18.2 9.8 20.4 10 22.4"
        fill="none"
        stroke="#f0d5a3"
        strokeWidth="1.8"
      />
    </g>
  );
}

/** Garden hoe: pale wooden shaft, broad blade socketed at the lower end. */
function hoeGlyph(metal: MetalPalette): ReactElement {
  return (
    <g>
      <path
        d="M21.6 3.8 24.2 5.5 12.8 23.2 10.2 21.5Z"
        fill={WOOD}
        stroke={INK}
        strokeWidth="2"
      />
      <path
        d="M22.8 5.8 12 22"
        fill="none"
        stroke={WOOD_LIGHT}
        strokeWidth="1.2"
      />
      <path
        d="M9.4 21 13.4 23.2 11 28.6 4.8 26.6Z"
        fill={metal.fill}
        stroke={INK}
        strokeWidth="2"
      />
      <path
        d="M6.2 25.6 10.4 27"
        fill="none"
        stroke={metal.light}
        strokeWidth="1.6"
      />
      <path
        d="M12 23.6 10 27.4"
        fill="none"
        stroke={metal.dark}
        strokeWidth="1.3"
      />
      <path
        d="M11.3 21.5 13.1 22.6"
        fill="none"
        stroke={metal.dark}
        strokeWidth="1.6"
      />
    </g>
  );
}

/** Watering can: wooden carry arch, rear loop, spout and perforated rose. */
function wateringCanGlyph(can: CanPalette): ReactElement {
  return (
    <g>
      <path
        d="M23.6 15.4C27.6 14.8 28.2 21.6 24 22.8"
        fill="none"
        stroke={INK}
        strokeWidth="4.6"
      />
      <path
        d="M23.6 15.4C27.6 14.8 28.2 21.6 24 22.8"
        fill="none"
        stroke={can.body}
        strokeWidth="2.4"
      />
      <path
        d="M14.2 13.2C14.2 8.4 15.8 6.2 18 6.2 20.2 6.2 21.8 8.4 21.8 13.2"
        fill="none"
        stroke={INK}
        strokeWidth="4.6"
      />
      <path
        d="M14.2 13.2C14.2 8.4 15.8 6.2 18 6.2 20.2 6.2 21.8 8.4 21.8 13.2"
        fill="none"
        stroke={WOOD}
        strokeWidth="2.4"
      />
      <path d="M13.6 22 7.6 14" fill="none" stroke={INK} strokeWidth="6.4" />
      <path
        d="M13.6 22 7.6 14"
        fill="none"
        stroke={can.body}
        strokeWidth="3.4"
      />
      <path
        d="M13.2 13.2H23.4C24.2 13.2 24.8 13.8 24.9 14.6L25.5 25.6C25.6 26.8 24.8 27.6 23.6 27.6H12.8C11.6 27.6 10.8 26.8 10.9 25.6L11.7 14.6C11.8 13.8 12.4 13.2 13.2 13.2Z"
        fill={can.body}
        stroke={INK}
        strokeWidth="2"
      />
      <path
        d="M12.4 16.2H23.6"
        fill="none"
        stroke={can.dark}
        strokeWidth="1.4"
      />
      <path
        d="M13.6 18.4C12.8 20 12.4 22 12.6 23.8"
        fill="none"
        stroke={can.light}
        strokeWidth="1.8"
      />
      <ellipse
        cx="6.8"
        cy="12"
        rx="3.5"
        ry="1.9"
        transform="rotate(-38 6.8 12)"
        fill={can.rose}
        stroke={INK}
        strokeWidth="2"
      />
    </g>
  );
}

/** Sickle: crescent blade socketed into a short wooden handle. */
function sickleGlyph(metal: MetalPalette): ReactElement {
  return (
    <g>
      <path
        d="M11.2 21.8C15.4 26.4 24.8 23.2 25.4 15.6 25.8 10.6 21.8 6.6 15.8 4.8 20.6 8.2 22 12.4 20.6 15.8 19 19.6 14.6 20.8 11.2 21.8Z"
        fill={metal.fill}
        stroke={INK}
        strokeWidth="2"
      />
      <path
        d="M13.4 22.6C18.2 23.6 23.2 21 24.2 16"
        fill="none"
        stroke={metal.light}
        strokeWidth="1.5"
      />
      <path
        d="M16.2 6.8C20.2 9 22.4 12.6 21.4 16.2 20.6 19 17.8 21.4 13.8 22.4"
        fill="none"
        stroke={metal.dark}
        strokeWidth="1.3"
      />
      <path d="M7.2 27 11.6 22.4" fill="none" stroke={INK} strokeWidth="5.8" />
      <path d="M7.2 27 11.6 22.4" fill="none" stroke={WOOD} strokeWidth="3" />
      <path
        d="M7.8 26 10.8 23"
        fill="none"
        stroke={WOOD_LIGHT}
        strokeWidth="1.1"
      />
      <circle
        cx="11.8"
        cy="22.2"
        r="2.8"
        fill={metal.fill}
        stroke={INK}
        strokeWidth="2"
      />
      <path
        d="M11.8 21.2V23.2"
        fill="none"
        stroke={metal.light}
        strokeWidth="1"
      />
    </g>
  );
}

const PRODUCE_GLYPHS = {
  turnip: (
    <g>
      <path
        d="M16 13.2C12.6 11.6 9.6 9.4 7.4 6.2 11.4 5.6 14.6 8 16.6 11.6Z"
        fill={LEAF}
        stroke={INK}
        strokeWidth="2"
      />
      <path
        d="M16.2 13C16.2 9.2 17.2 5.8 19.4 3.2 21 6.4 20.2 10.2 17.6 13.2Z"
        fill={LEAF_LIGHT}
        stroke={INK}
        strokeWidth="2"
      />
      <path
        d="M17.4 13.2C19.8 11.2 22.8 9.4 25.2 6.6 25 10.4 22 13.6 18 14.4Z"
        fill={LEAF}
        stroke={INK}
        strokeWidth="2"
      />
      <path
        d="M9.6 8 13.4 11.2M19.8 11.2 20.8 6.4M22.4 9.4 20.2 12.4"
        fill="none"
        stroke={LEAF_DARK}
        strokeWidth="1.1"
      />
      <path
        d="M10 13.4C7.6 16.2 8 21.4 11.2 24.6 13.2 26.6 18.8 26.6 20.8 24.6 24 21.4 24.4 16.2 22 13.4 19.2 11.4 12.8 11.4 10 13.4Z"
        fill="#f5ecdc"
        stroke={INK}
        strokeWidth="2"
      />
      <path
        d="M10.3 14.2C12 12.2 20 12.2 21.7 14.2 20.4 17.4 11.6 17.4 10.3 14.2Z"
        fill="#b99ad4"
      />
      <path
        d="M12.4 14.6C14 13.6 18 13.6 19.6 14.6"
        fill="none"
        stroke="#e4d4ef"
        strokeWidth="1.4"
      />
      <path
        d="M11.4 18.2C11.6 20.2 12.4 22 13.8 23.4"
        fill="none"
        stroke={CREAM}
        strokeWidth="1.8"
      />
      <path
        d="M21.4 17.8C21.4 20 20.4 22 18.8 23.4"
        fill="none"
        stroke="#d8c8ac"
        strokeWidth="1.6"
      />
      <path
        d="M15.8 26.4C16 27.4 16.2 28.2 16.6 29"
        fill="none"
        stroke={INK}
        strokeWidth="1.8"
      />
    </g>
  ),
  potato: (
    <g>
      <path
        d="M6.8 18.2C6 13.2 9.4 8.8 14.4 8.6 18.4 8.5 21.4 7 24.8 9.4 28 11.8 27.6 17.2 25.6 20.4 23.4 23.8 19.6 24.8 16 24.4 11.8 23.8 7.8 22.8 6.8 18.2Z"
        fill="#c58f52"
        stroke={INK}
        strokeWidth="2"
      />
      <path
        d="M24.6 16.8C24.2 19.4 21.8 22 18 23.2 21.8 23.2 24.8 20.6 24.6 16.8Z"
        fill="#a36a35"
      />
      <path
        d="M11.4 14.8C11.8 13.2 13.2 12.2 15 11.8"
        fill="none"
        stroke="#f3d9a8"
        strokeWidth="1.8"
      />
      <path
        d="M12.4 19.2C12.8 18.6 13.4 18.6 13.8 19.2M18 20.8C18.4 20.2 19 20.2 19.4 20.8M20.6 15.4C21 14.8 21.6 14.8 22 15.4"
        fill="none"
        stroke="#7a4e25"
        strokeWidth="1.5"
      />
      <circle cx="15.8" cy="16.4" r="0.8" fill="#7a4e25" />
    </g>
  ),
  cucumber: (
    <g>
      <path
        d="M24.6 8.2C26 6.8 27 5.4 27.4 3.8"
        fill="none"
        stroke={INK}
        strokeWidth="3.6"
      />
      <path
        d="M24.6 8.2C26 6.8 27 5.4 27.4 3.8"
        fill="none"
        stroke={LEAF}
        strokeWidth="1.8"
      />
      <path
        d="M8 23.5C5.8 21 6.8 16.2 10.6 12.4 14.4 8.6 19.6 6.4 23.4 7.6 25.4 8.2 25.8 10 25 11.8 22.8 17.6 18.4 22.4 13.4 24.6 11.4 25.5 9.4 25 8 23.5Z"
        fill="#4c7a31"
        stroke={INK}
        strokeWidth="2"
      />
      <path
        d="M10.4 20.2C11 16.8 14.2 12.8 18.4 10.2"
        fill="none"
        stroke={LEAF_LIGHT}
        strokeWidth="2.2"
      />
      <path
        d="M22.4 13.4C20.8 17.2 18 20.6 14.2 23.2"
        fill="none"
        stroke={LEAF_DARK}
        strokeWidth="2"
      />
      <circle cx="12.8" cy="18.8" r="0.8" fill={LEAF_DARK} />
      <circle cx="16.4" cy="15.2" r="0.8" fill={LEAF_DARK} />
      <circle cx="20" cy="11.8" r="0.8" fill={LEAF_DARK} />
      <circle cx="11.4" cy="21.2" r="0.6" fill="#a9c876" />
      <circle cx="18.6" cy="13.4" r="0.6" fill="#a9c876" />
    </g>
  ),
  strawberry: (
    <g>
      <path
        d="M16 27.8C12 24.8 7.4 20.2 8.2 15 8.8 11.2 12.2 9.8 16 11.4 19.8 9.8 23.2 11.2 23.8 15 24.6 20.2 20 24.8 16 27.8Z"
        fill="#d94a35"
        stroke={INK}
        strokeWidth="2"
      />
      <path
        d="M22.2 16.8C22.2 20.4 19.2 23.8 15.6 26.8 20 24.8 23.8 20.8 22.2 16.8Z"
        fill="#b53425"
      />
      <path
        d="M11.6 13.6C12.4 12.4 13.6 12 15 12.2"
        fill="none"
        stroke="#ff9b82"
        strokeWidth="1.8"
      />
      <path
        d="M11.4 16V17.2M15.4 16.6V17.8M19.6 16V17.2M13.2 20V21.2M17.8 20.2V21.4M15.8 24V25.1"
        fill="none"
        stroke="#ffe9b0"
        strokeWidth="1.7"
      />
      <path
        d="M16 12.4C13.6 13 11 12.2 8.8 10.4 11.8 9.4 14.4 10.2 15.6 12Z"
        fill={LEAF}
        stroke={INK}
        strokeWidth="1.8"
      />
      <path
        d="M16 12.4C18.4 13 21 12.2 23.2 10.4 20.2 9.4 17.6 10.2 16.4 12Z"
        fill={LEAF}
        stroke={INK}
        strokeWidth="1.8"
      />
      <path
        d="M16 12.6C15 10.6 15.6 7.8 17.6 5.8 19.4 8 19 10.8 17.2 12.8Z"
        fill="#7fae4e"
        stroke={INK}
        strokeWidth="1.8"
      />
    </g>
  ),
  cabbage: (
    <g>
      <path d={CABBAGE_PATH} fill="#7fae4e" />
      <path
        d="M16 28.2C10 28.2 6.2 24 6.5 18.4 6.8 14 8.6 10.8 11.8 9.2 9.8 13 9 17.6 10.6 21.8 11.6 24.4 13.6 26.8 16 28.2Z"
        fill={LEAF}
      />
      <path
        d="M16 28.2C22 28.2 25.8 24 25.5 18.4 25.2 14 23.4 10.8 20.2 9.2 22.2 13 23 17.6 21.4 21.8 20.4 24.4 18.4 26.8 16 28.2Z"
        fill={LEAF}
      />
      <path
        d="M11.8 9.2C9.8 13 9 17.6 10.6 21.8 11.6 24.4 13.6 26.8 16 28.2M20.2 9.2C22.2 13 23 17.6 21.4 21.8 20.4 24.4 18.4 26.8 16 28.2"
        fill="none"
        stroke={LEAF_DEEP}
        strokeWidth="1.4"
      />
      <path
        d="M16 10.4C12.2 13 11.4 17.8 13.4 21.6 14.2 23.2 15 24.8 16 26.4 17 24.8 17.8 23.2 18.6 21.6 20.6 17.8 19.8 13 16 10.4Z"
        fill="#a6c96a"
        stroke={LEAF_DEEP}
        strokeWidth="1.3"
      />
      <path
        d="M11.6 13.8C10.4 15.6 10 18 10.6 20.2"
        fill="none"
        stroke="#b4d47e"
        strokeWidth="1.6"
      />
      <path
        d="M20.4 13.8C21.6 15.6 22 18 21.4 20.2"
        fill="none"
        stroke="#b4d47e"
        strokeWidth="1.6"
      />
      <path d={CABBAGE_PATH} fill="none" stroke={INK} strokeWidth="2" />
    </g>
  ),
  tomato: (
    <g>
      <path
        d="M16 28C10.2 28 6.4 23.6 6.4 18.2 6.4 12.8 10.2 8.8 16 8.8 21.8 8.8 25.6 12.8 25.6 18.2 25.6 23.6 21.8 28 16 28Z"
        fill="#d94a35"
        stroke={INK}
        strokeWidth="2"
      />
      <path
        d="M23.8 21.2C22.2 24 19.4 25.8 16.2 26.2 20 26.4 23.4 24.2 23.8 21.2Z"
        fill="#b53425"
      />
      <path
        d="M10 15.2C10.6 13.2 12.2 11.8 14.4 11.4"
        fill="none"
        stroke="#ffb199"
        strokeWidth="2"
      />
      <path
        d="M16 5.2 17.4 8.6 20.8 7.8 18.8 10.8 21.6 12.4 17.8 12.8 16 15.6 14.2 12.8 10.4 12.4 13.2 10.8 11.2 7.8 14.6 8.6Z"
        fill={LEAF}
        stroke={INK}
        strokeWidth="1.8"
      />
      <path
        d="M16 10.6 13.6 9.6M16 10.6 18.4 9.6M16 10.6V7.4"
        fill="none"
        stroke="#a6c96a"
        strokeWidth="1.2"
      />
      <path
        d="M16.2 6C16.2 4.8 16.8 4 18 3.4"
        fill="none"
        stroke={INK}
        strokeWidth="3"
      />
      <path
        d="M16.2 6C16.2 4.8 16.8 4 18 3.4"
        fill="none"
        stroke={LEAF_DEEP}
        strokeWidth="1.6"
      />
    </g>
  ),
  corn: (
    <g>
      <path
        d="M16.2 6C15.2 4.8 14.6 3.8 14.4 2.6 16.4 3.2 17.6 4.4 18 6Z"
        fill={LEAF_LIGHT}
        stroke={INK}
        strokeWidth="1.8"
      />
      <path
        d="M16 4.8C20 4.8 22.4 8.8 22.4 14.4 22.4 20.4 19.8 26 16 28.4 12.2 26 9.6 20.4 9.6 14.4 9.6 8.8 12 4.8 16 4.8Z"
        fill={GOLD}
        stroke={INK}
        strokeWidth="2"
      />
      <path
        d="M11.6 11.6C14 12.2 18 12.2 20.4 11.6M11 15.4C14 16.1 18 16.1 21 15.4M11.2 19.4C14.2 20 17.8 20 20.8 19.4M12.4 23.2C14.4 23.8 17.6 23.8 19.6 23.2"
        fill="none"
        stroke={GOLD_DEEP}
        strokeWidth="1.2"
      />
      <path
        d="M13.4 8.8V24.4M16 7.2V26.6M18.6 8.8V24.4"
        fill="none"
        stroke={GOLD_DEEP}
        strokeWidth="1.2"
      />
      <path
        d="M12.4 9.8C12.8 8 13.8 6.8 15.4 6.4"
        fill="none"
        stroke="#fbe7a4"
        strokeWidth="1.8"
      />
      <path
        d="M11 17.2C8 19.6 6.2 23.6 6.8 27.8 10.2 26.4 12.8 23.2 14 19.4Z"
        fill={LEAF}
        stroke={INK}
        strokeWidth="2"
      />
      <path
        d="M21 17.2C24 19.6 25.8 23.6 25.2 27.8 21.8 26.4 19.2 23.2 18 19.4Z"
        fill={LEAF_LIGHT}
        stroke={INK}
        strokeWidth="2"
      />
      <path
        d="M9.2 25.4C10.6 23.8 11.8 21.8 12.6 19.6"
        fill="none"
        stroke={LEAF_DARK}
        strokeWidth="1.2"
      />
      <path
        d="M22.8 25.4C21.4 23.8 20.2 21.8 19.4 19.6"
        fill="none"
        stroke={LEAF_DEEP}
        strokeWidth="1.2"
      />
    </g>
  ),
  onion: (
    <g>
      <path
        d="M13.4 10.8C13.8 8 15 5.4 16.4 3.4 17.8 5.4 18.8 8 19 10.8Z"
        fill="#e3b25a"
        stroke={INK}
        strokeWidth="2"
      />
      <path d="M16.4 4.6V10" fill="none" stroke={GOLD_DEEP} strokeWidth="1.1" />
      <path
        d="M16.2 4.6C15.2 3.8 14 3.4 12.8 3.6 13.6 4.6 14.8 5.2 16.2 5.2Z"
        fill={LEAF}
        stroke={INK}
        strokeWidth="1.6"
      />
      <path
        d="M16.6 4.6C17.6 3.6 18.8 3.2 20.2 3.2 19.6 4.4 18.4 5.2 17 5.4Z"
        fill={LEAF_LIGHT}
        stroke={INK}
        strokeWidth="1.6"
      />
      <path
        d="M16 9.2C11.2 9.2 7.4 13 6.8 18 6.2 22.8 9.4 26.8 14 28 15 28.3 17 28.3 18 28 22.6 26.8 25.8 22.8 25.2 18 24.6 13 20.8 9.2 16 9.2Z"
        fill="#e3b25a"
        stroke={INK}
        strokeWidth="2"
      />
      <path
        d="M12.6 12.6C11 16.8 11.2 22 13 26.6M19.4 12.6C21 16.8 20.8 22 19 26.6M16 11.2C15.8 16 15.8 22 16 27.6"
        fill="none"
        stroke={GOLD_DEEP}
        strokeWidth="1.4"
      />
      <path
        d="M10.2 17.4C10 15.4 10.8 13.4 12.2 12"
        fill="none"
        stroke="#fbe7a4"
        strokeWidth="1.8"
      />
      <path
        d="M14.2 28.1C14.4 28.8 14.7 29.2 15.2 29.6M17.8 28.1C17.6 28.8 17.3 29.2 16.8 29.6M16 28.4V29.6"
        fill="none"
        stroke={INK}
        strokeWidth="1.5"
      />
    </g>
  ),
  pineapple: (
    <g>
      <path
        d="M13.4 10.8C11 10.2 8.6 8.6 7 6.2 9.6 6.2 12 7.4 14.2 9.6Z"
        fill={LEAF}
        stroke={INK}
        strokeWidth="1.8"
      />
      <path
        d="M18.6 10.8C21 10.2 23.4 8.6 25 6.2 22.4 6.2 20 7.4 17.8 9.6Z"
        fill={LEAF}
        stroke={INK}
        strokeWidth="1.8"
      />
      <path
        d="M14.6 10.6C12.8 8.8 11.4 6.4 10.8 3.8 13.2 4.8 14.8 6.8 15.8 9.6Z"
        fill={LEAF}
        stroke={INK}
        strokeWidth="1.8"
      />
      <path
        d="M17.4 10.6C19.2 8.8 20.6 6.4 21.2 3.8 18.8 4.8 17.2 6.8 16.2 9.6Z"
        fill={LEAF}
        stroke={INK}
        strokeWidth="1.8"
      />
      <path
        d="M16 10.6C15.2 7.8 15.4 5 16.6 2.6 18 5 18.2 7.8 17 10.6Z"
        fill={LEAF_LIGHT}
        stroke={INK}
        strokeWidth="1.8"
      />
      <path
        d="M16 9.6C20.4 9.6 23.6 13.2 23.6 18.6 23.6 24 20.4 28.2 16 28.2 11.6 28.2 8.4 24 8.4 18.6 8.4 13.2 11.6 9.6 16 9.6Z"
        fill={GOLD}
        stroke={INK}
        strokeWidth="2"
      />
      <path
        d="M11.8 24.6 19.4 13.6M11.2 19.4 16.4 11.8M15.4 25.4 21.2 17.2M11.4 14.6 14.6 10.8"
        fill="none"
        stroke="#a56a22"
        strokeWidth="1.3"
      />
      <path
        d="M20.2 24.6 12.6 13.6M20.8 19.4 15.6 11.8M16.6 25.4 10.8 17.2M20.6 14.6 17.4 10.8"
        fill="none"
        stroke="#a56a22"
        strokeWidth="1.3"
      />
      <path
        d="M10.8 17.2C10.8 14.8 12.2 12.8 14.4 12"
        fill="none"
        stroke="#fbe7a4"
        strokeWidth="1.8"
      />
    </g>
  ),
  pumpkin: (
    <g>
      <path
        d="M14.8 8.4C15 6.2 16 4.6 17.8 3.4 19.2 4.6 19 6.4 18.2 8.4Z"
        fill="#7f8f45"
        stroke={INK}
        strokeWidth="2"
      />
      <path
        d="M18 4.8C19.4 3.8 20.8 4 21.6 5 20.4 5.2 19.6 5.8 19.2 6.8"
        fill="none"
        stroke={LEAF}
        strokeWidth="1.8"
      />
      <path d={PUMPKIN_PATH} fill="#e2832c" />
      <path
        d="M16 8.8C11 8.8 7.4 12 6.8 17.4 6.2 23 9.6 27.2 16 27.4 12.6 24.6 10.6 20.6 11 16.4 11.3 12.8 13.2 10.2 16 8.8Z"
        fill="#f09a45"
      />
      <path
        d="M16 8.8C21 8.8 24.6 12 25.2 17.4 25.8 23 22.4 27.2 16 27.4 19.4 24.6 21.4 20.6 21 16.4 20.7 12.8 18.8 10.2 16 8.8Z"
        fill="#d27324"
      />
      <path
        d="M16 8.8C13.2 10.2 11.3 12.8 11 16.4 10.6 20.6 12.6 24.6 16 27.4M16 8.8C18.8 10.2 20.7 12.8 21 16.4 21.4 20.6 19.4 24.6 16 27.4"
        fill="none"
        stroke="#b85a1c"
        strokeWidth="1.3"
      />
      <path
        d="M8.4 14C7.8 16.2 7.8 18.6 8.6 20.8"
        fill="none"
        stroke="#fde0b0"
        strokeWidth="1.8"
      />
      <path
        d="M12.8 11.6C13.8 10.6 15 10 16.2 9.8"
        fill="none"
        stroke="#f8c37e"
        strokeWidth="1.6"
      />
      <path d={PUMPKIN_PATH} fill="none" stroke={INK} strokeWidth="2" />
    </g>
  ),
  eggplant: (
    <g>
      <path
        d="M15.4 9.4C15.4 7.2 16.2 5.4 17.8 3.6 19.2 5.2 19 7.2 18.4 9.6Z"
        fill={LEAF}
        stroke={INK}
        strokeWidth="2"
      />
      <path
        d="M16 10C11 10 8 14.2 8 19 8 24.2 11.6 28 16 28 20.4 28 24 24.2 24 19 24 14.2 21 10 16 10Z"
        fill="#7a4b8f"
        stroke={INK}
        strokeWidth="2"
      />
      <path
        d="M22.8 20.4C22.4 23.4 19.8 26 16 26.4 20.8 26.8 24.2 23.6 22.8 20.4Z"
        fill="#5a346e"
      />
      <path
        d="M11.2 17.2C11.2 14.8 12.6 12.8 14.8 12"
        fill="none"
        stroke="#c49ad6"
        strokeWidth="2"
      />
      <path
        d="M11.4 12.8C13 10.6 14.6 9 16 8.2 17.4 9 19 10.6 20.6 12.8 18.8 13 17.6 12.4 16 11.2 14.4 12.4 13.2 13 11.4 12.8Z"
        fill={LEAF}
        stroke={INK}
        strokeWidth="1.8"
      />
      <path
        d="M13.4 11.4C14.2 10.4 15 9.8 16 9.4"
        fill="none"
        stroke="#a6c96a"
        strokeWidth="1.4"
      />
    </g>
  ),
  carrot: (
    <g>
      <path
        d="M13.4 10.4C11.2 10 9 8.8 7.4 7 9.8 7 12.2 8 14.2 9.8Z"
        fill={LEAF}
        stroke={INK}
        strokeWidth="1.8"
      />
      <path
        d="M18.6 10.4C20.8 10 23 8.8 24.6 7 22.2 7 19.8 8 17.8 9.8Z"
        fill={LEAF_LIGHT}
        stroke={INK}
        strokeWidth="1.8"
      />
      <path
        d="M14.8 10.2C12.8 8.6 11.4 6.2 11.2 3.2 13.4 4.4 15 6.6 15.8 9.4Z"
        fill={LEAF}
        stroke={INK}
        strokeWidth="1.8"
      />
      <path
        d="M17.2 10.2C19.2 8.6 20.6 6.2 20.8 3.2 18.6 4.4 17 6.6 16.2 9.4Z"
        fill={LEAF}
        stroke={INK}
        strokeWidth="1.8"
      />
      <path
        d="M16 10.4C15 7.8 15.4 5 16.8 2.8 18.2 5 18.2 7.8 17 10.4Z"
        fill={LEAF_LIGHT}
        stroke={INK}
        strokeWidth="1.8"
      />
      <path
        d="M10.6 12C10.2 9.8 11.8 8.4 16 8.6 20.2 8.4 21.8 9.8 21.4 12 20.8 17 18.6 23.4 16 28.6 13.4 23.4 11.2 17 10.6 12Z"
        fill="#e07a2e"
        stroke={INK}
        strokeWidth="2"
      />
      <path
        d="M19.8 13.2C19.2 17.8 17.8 22.6 16.4 26.6"
        fill="none"
        stroke="#c05f1f"
        strokeWidth="1.8"
      />
      <path
        d="M12.4 16.4C12.4 14.6 12.9 13 13.8 11.8"
        fill="none"
        stroke="#f8c37e"
        strokeWidth="1.7"
      />
      <path
        d="M11.6 14.4C13.6 15 16 15.1 18.4 14.7M12.2 18.2C13.8 18.7 16 18.8 18 18.5M13.2 22.2C14.4 22.6 16 22.7 17.6 22.4M14.4 25.6C15.2 25.9 16 26 16.8 25.9"
        fill="none"
        stroke="#b5521a"
        strokeWidth="1.3"
      />
    </g>
  ),
  "sweet-potato": (
    <g>
      <path
        d="M5.2 20.2C4.4 20.6 3.8 21.2 3.4 22"
        fill="none"
        stroke={INK}
        strokeWidth="1.6"
      />
      <path
        d="M5 20C8 14.8 15.2 12.6 20.8 14.3 24.4 15.4 27.2 16.4 27.4 18.8 26.6 22.6 20.8 24.6 15.8 22.9 11.4 21.4 8 22.6 5 20Z"
        fill="#a5573a"
        stroke={INK}
        strokeWidth="2"
      />
      <path
        d="M8.4 18.4C9.6 16.4 11.8 15.2 14.6 14.6"
        fill="none"
        stroke="#f3c9a6"
        strokeWidth="1.8"
      />
      <path
        d="M11.6 20.6C13.6 20.4 15.8 20.9 17.8 21.9M20 16.9C21.2 17.6 22.2 18.6 22.8 19.8"
        fill="none"
        stroke="#7e3f28"
        strokeWidth="1.4"
      />
      <circle cx="16" cy="17.6" r="0.8" fill="#6b3320" />
      <circle cx="22.4" cy="19.6" r="0.8" fill="#6b3320" />
    </g>
  ),
  spinach: (
    <g>
      <path
        d="M14.4 21.4C14.8 23.8 14.4 26.2 13.4 28 15 28.6 17 28.6 18.6 28 17.6 26.2 17.2 23.8 17.6 21.4Z"
        fill="#c8d27a"
        stroke={INK}
        strokeWidth="1.8"
      />
      <path
        d="M15 22.2C10.6 21.8 7.2 20 5 16.6 9.8 17 13.4 19 15 22.2Z"
        fill="#3f7a3a"
        stroke={INK}
        strokeWidth="2"
      />
      <path
        d="M17 22.2C21.4 21.8 24.8 20 27 16.6 22.2 17 18.6 19 17 22.2Z"
        fill="#3f7a3a"
        stroke={INK}
        strokeWidth="2"
      />
      <path
        d="M15.2 21.8C10.2 19.8 6.8 15.8 6.2 9.4 12 12.6 15.4 16.8 15.2 21.8Z"
        fill="#3f7a3a"
        stroke={INK}
        strokeWidth="2"
      />
      <path
        d="M16.8 21.8C16.6 16.8 20 12.6 25.8 9.4 25.2 15.8 21.8 19.8 16.8 21.8Z"
        fill="#4d8a3a"
        stroke={INK}
        strokeWidth="2"
      />
      <path
        d="M16 22C11.8 19.6 11.2 12.4 16.6 4.4 21.4 12.4 20.6 19.6 16 22Z"
        fill="#2f6b34"
        stroke={INK}
        strokeWidth="2"
      />
      <path
        d="M16.2 20C16.2 15.4 16.2 11.4 16.6 6.8M14.8 20.4C12.2 17.2 9.8 14 7.8 11M17.2 20.4C19.8 17.2 22.2 14 24.2 11"
        fill="none"
        stroke="#7fae4e"
        strokeWidth="1.3"
      />
      <path
        d="M13.8 14.6C13.8 12.2 14.8 9.6 16.4 7.4"
        fill="none"
        stroke="#6f9e45"
        strokeWidth="1.6"
      />
    </g>
  ),
  "green-pepper": (
    <g>
      <path
        d="M15.4 10.6C15.2 8.4 15.8 6.6 17.2 5.2 18.8 6.4 19.2 8.2 18.8 10.6Z"
        fill="#4d7a2f"
        stroke={INK}
        strokeWidth="2"
      />
      <path
        d="M16 10C13.6 10 11.6 8.6 9.2 9.6 6.2 10.8 5 14.4 5.4 18.4 5.8 22.8 7.8 26.6 11.4 27.4 13.2 27.8 14.8 27.4 16 26.4 17.2 27.4 18.8 27.8 20.6 27.4 24.2 26.6 26.2 22.8 26.6 18.4 27 14.4 25.8 10.8 22.8 9.6 20.4 8.6 18.4 10 16 10Z"
        fill="#5f9a3c"
        stroke={INK}
        strokeWidth="2"
      />
      <path
        d="M23.4 21.4C22.4 24.2 19.8 26.2 16.4 26.8 20.6 26.8 23.8 24.6 23.4 21.4Z"
        fill="#47802d"
      />
      <path
        d="M11.6 11.6C9.8 14.8 10 21 12.2 25.4M20.4 11.6C22.2 14.8 22 21 19.8 25.4M16 11.2C15.8 15.6 15.8 21.4 16 26"
        fill="none"
        stroke={LEAF_DEEP}
        strokeWidth="1.5"
      />
      <path
        d="M7.8 14C7.4 15.6 7.4 17.4 7.8 19.2"
        fill="none"
        stroke="#a6c96a"
        strokeWidth="2"
      />
      <path
        d="M10 11.6C11 10.8 12.2 10.4 13.4 10.2"
        fill="none"
        stroke="#a6c96a"
        strokeWidth="1.6"
      />
    </g>
  ),
} satisfies Record<string, ReactElement>;

const PRODUCE_ICONS: ReadonlyMap<string, ReactElement> = new Map(
  Object.entries(PRODUCE_GLYPHS),
);

/**
 * Compact seed-packet crop marks. These are drawn specifically for the small
 * cream field of the packet (bolder, fewer shapes than the 32px produce art)
 * so the crop stays readable at Pocket sizes and each packet stays light.
 */
const SEED_MARKS = {
  turnip: (
    <g>
      <path
        d="M16 12.4C13.8 11.4 12.2 10 11.4 8.2 14.2 8 16 9.4 16.8 11.4Z"
        fill={LEAF}
        stroke={INK}
        strokeWidth="1.8"
      />
      <path
        d="M16 12.2C15.8 10.8 16.4 9.4 18 8.2 19.6 9.6 19.4 11.2 17.6 12.6Z"
        fill={LEAF_LIGHT}
        stroke={INK}
        strokeWidth="1.8"
      />
      <path
        d="M10.8 12.8C9 15 9.6 17.6 12 18.8 13.6 19.8 18.4 19.8 20 18.8 22.4 17.6 23 15 21.2 12.8 19.2 11.4 12.8 11.4 10.8 12.8Z"
        fill="#f5ecdc"
        stroke={INK}
        strokeWidth="1.8"
      />
      <path
        d="M11.2 13.6C12.8 12.2 19.2 12.2 20.8 13.6 19.8 15.8 12.2 15.8 11.2 13.6Z"
        fill="#b99ad4"
      />
    </g>
  ),
  potato: (
    <g>
      <path
        d="M9.6 16.2C8.8 13.4 11.2 11 14.4 11 17.4 11 19.2 10 21.4 11.6 23.6 13.4 23.2 16.6 21 18.2 19 19.4 16.4 19.6 13.8 19.2 11.4 18.8 10 18.2 9.6 16.2Z"
        fill="#c58f52"
        stroke={INK}
        strokeWidth="1.8"
      />
      <path
        d="M12.4 14.2C12.8 13.2 13.8 12.6 15 12.4"
        fill="none"
        stroke="#f3d9a8"
        strokeWidth="1.6"
      />
      <path
        d="M12.8 16.8C13.2 16.4 13.8 16.4 14.2 16.8M18 18.2C18.4 17.8 19 17.8 19.4 18.2"
        fill="none"
        stroke="#7a4e25"
        strokeWidth="1.4"
      />
    </g>
  ),
  cucumber: (
    <g>
      <path
        d="M9.2 18.6C8 17 8.8 14.2 11.4 11.6 14 9 17.4 8.2 20 9 21.4 9.4 21.6 10.6 21 11.8 19.4 14.8 16.4 18 13.2 19.4 11.8 19.8 10.2 19.6 9.2 18.6Z"
        fill="#4c7a31"
        stroke={INK}
        strokeWidth="1.8"
      />
      <path
        d="M11.2 16.6C11.6 14.4 13.8 11.8 16.6 10.2"
        fill="none"
        stroke={LEAF_LIGHT}
        strokeWidth="2"
      />
      <path
        d="M19.4 11.6C18.2 14.4 16 16.8 13.4 18.2"
        fill="none"
        stroke={LEAF_DARK}
        strokeWidth="1.8"
      />
    </g>
  ),
  strawberry: (
    <g>
      <path
        d="M16 19.8C13.2 17.8 10 15 10.6 12 11 9.6 13.4 8.8 16 9.8 18.6 8.8 21 9.6 21.4 12 22 15 18.8 17.8 16 19.8Z"
        fill="#d94a35"
        stroke={INK}
        strokeWidth="1.8"
      />
      <path
        d="M12.8 13.2V14M16 13.6V14.4M19.2 13.2V14M14.4 16.6V17.4M17.6 16.6V17.4"
        fill="none"
        stroke="#ffe9b0"
        strokeWidth="1.5"
      />
      <path
        d="M16 11.6C14.2 12 12.4 11.6 11 10.4 12.8 9.6 14.6 9.8 16 11 16.4 9.6 17.4 8.6 18.8 8.2 19.2 9.4 18.8 10.6 17.8 11.6 19.4 11.2 20.8 11.2 22 11.8 20.8 12.8 19.2 13 17.8 12.8L16 13.4Z"
        fill={LEAF}
        stroke={INK}
        strokeWidth="1.6"
      />
    </g>
  ),
  cabbage: (
    <g>
      <path
        d="M16 19.6C12.2 19.6 9.8 17 10 14 10.2 10.6 12.6 8.2 16 8.2 19.4 8.2 21.8 10.6 22 14 22.2 17 19.8 19.6 16 19.6Z"
        fill="#7fae4e"
        stroke={INK}
        strokeWidth="1.8"
      />
      <path
        d="M16 9.8C13.4 11.6 12.8 14.6 14.2 17 14.8 17.8 15.4 18.6 16 19.2 16.6 18.6 17.2 17.8 17.8 17 19.2 14.6 18.6 11.6 16 9.8Z"
        fill="#a6c96a"
        stroke={LEAF_DEEP}
        strokeWidth="1.2"
      />
      <path
        d="M11.8 11.8C10.8 13.4 10.8 15.6 11.8 17.4M20.2 11.8C21.2 13.4 21.2 15.6 20.2 17.4"
        fill="none"
        stroke={LEAF_DEEP}
        strokeWidth="1.4"
      />
    </g>
  ),
  tomato: (
    <g>
      <path
        d="M16 19.8C11.8 19.8 9.2 17 9.2 13.6 9.2 10.4 12 8.2 16 8.2 20 8.2 22.8 10.4 22.8 13.6 22.8 17 20.2 19.8 16 19.8Z"
        fill="#d94a35"
        stroke={INK}
        strokeWidth="1.8"
      />
      <path
        d="M11.6 14.8C11.4 13.2 12.2 11.8 13.6 11"
        fill="none"
        stroke="#ffb199"
        strokeWidth="1.5"
      />
      <path
        d="M16 8.6 17 10.8 19.4 10.2 18 12.2 20 13.4 17.4 13.6 16 15.4 14.6 13.6 12 13.4 14 12.2 12.6 10.2 15 10.8Z"
        fill={LEAF}
        stroke={INK}
        strokeWidth="1.5"
      />
    </g>
  ),
  corn: (
    <g>
      <path
        d="M16 8.2C18.2 8.2 19.6 10.2 19.6 13 19.6 16 18.2 18.4 16 19.4 13.8 18.4 12.4 16 12.4 13 12.4 10.2 13.8 8.2 16 8.2Z"
        fill={GOLD}
        stroke={INK}
        strokeWidth="1.8"
      />
      <path
        d="M13.4 10.8C14.6 11.2 17.4 11.2 18.6 10.8M13 13.6C14.4 14.1 17.6 14.1 19 13.6"
        fill="none"
        stroke={GOLD_DEEP}
        strokeWidth="1.1"
      />
      <path
        d="M12.8 14.6C11 15.8 10 17.4 10.2 19.2 12 18.6 13.4 17.2 14.2 15.6ZM19.2 14.6C21 15.8 22 17.4 21.8 19.2 20 18.6 18.6 17.2 17.8 15.6Z"
        fill={LEAF}
        stroke={INK}
        strokeWidth="1.6"
      />
    </g>
  ),
  onion: (
    <g>
      <path
        d="M14.6 11.4C15 10 15.8 9 16.8 8.2 18 9.2 18.4 10.2 18.2 11.4Z"
        fill="#e3b25a"
        stroke={INK}
        strokeWidth="1.8"
      />
      <path
        d="M16.8 8.8C17.6 8.2 18.4 8 19.4 8.2 19 9.2 18.4 9.8 17.4 10Z"
        fill={LEAF}
        stroke={INK}
        strokeWidth="1.4"
      />
      <path
        d="M16 10.8C13.2 10.8 11 13.2 10.6 15.8 10.2 18 12.2 19.2 14.8 19.6 15.4 19.7 16.6 19.7 17.2 19.6 19.8 19.2 21.8 18 21.4 15.8 21 13.2 18.8 10.8 16 10.8Z"
        fill="#e3b25a"
        stroke={INK}
        strokeWidth="1.8"
      />
    </g>
  ),
  pineapple: (
    <g>
      <path
        d="M16 11.8C15.8 10.4 16.2 9.2 17.2 8.2 18.2 9.4 18.2 10.6 17.2 11.8ZM14.8 11.8C13.6 11 12.8 10 12.6 8.8 14.2 9 15.4 10 16 11.4ZM17.2 11.8C18.4 11 19.2 10 19.4 8.8 17.8 9 16.6 10 16 11.4Z"
        fill={LEAF}
        stroke={INK}
        strokeWidth="1.6"
      />
      <path
        d="M16 11.2C18.6 11.2 20.4 13.4 20.4 15.6 20.4 17.8 18.6 19.4 16 19.4 13.4 19.4 11.6 17.8 11.6 15.6 11.6 13.4 13.4 11.2 16 11.2Z"
        fill={GOLD}
        stroke={INK}
        strokeWidth="1.8"
      />
      <path
        d="M13.2 14 18.8 18M13.2 18 18.8 14"
        fill="none"
        stroke="#a56a22"
        strokeWidth="1.2"
      />
    </g>
  ),
  pumpkin: (
    <g>
      <path
        d="M15.2 10.6C15.4 9.6 16 8.8 17 8.4 18 9 18.2 9.8 17.8 10.6Z"
        fill="#7f8f45"
        stroke={INK}
        strokeWidth="1.8"
      />
      <path
        d="M10.6 12.4C12 10.4 14 9.4 16 9.4 18 9.4 20 10.4 21.4 12.4 22.8 14.6 22 17.4 20 18.6 18.4 19.4 13.6 19.4 12 18.6 10 17.4 9.2 14.6 10.6 12.4Z"
        fill="#e2832c"
        stroke={INK}
        strokeWidth="1.8"
      />
      <path
        d="M11.6 12.4C10.6 14.4 10.8 16.8 12.2 18.4M20.4 12.4C21.4 14.4 21.2 16.8 19.8 18.4M16 10.4C14.6 12.8 14.6 16.2 16 18.8M16 10.4C17.4 12.8 17.4 16.2 16 18.8"
        fill="none"
        stroke="#b85a1c"
        strokeWidth="1.2"
      />
    </g>
  ),
  eggplant: (
    <g>
      <path
        d="M15.6 11.2C15.6 9.8 16.2 8.8 17.4 8 18.4 9 18.4 10 18 11.2Z"
        fill={LEAF}
        stroke={INK}
        strokeWidth="1.6"
      />
      <path
        d="M16 10.8C12.8 10.8 10.8 13.4 10.8 15.8 10.8 18.2 13.2 19.6 16 19.6 18.8 19.6 21.2 18.2 21.2 15.8 21.2 13.4 19.2 10.8 16 10.8Z"
        fill="#7a4b8f"
        stroke={INK}
        strokeWidth="1.8"
      />
      <path
        d="M16 10.6C14.8 11 13.8 11.4 12.6 12.2 14.2 12.6 15.4 12.2 16 11.6 16.6 12.2 17.8 12.6 19.4 12.2 18.2 11.4 17.2 11 16 10.6Z"
        fill={LEAF}
        stroke={INK}
        strokeWidth="1.5"
      />
    </g>
  ),
  carrot: (
    <g>
      <path
        d="M14.2 11C12.8 10.4 11.8 9.4 11.2 8.2 13 8.2 14.4 9 15.4 10.4ZM17.8 11C19.2 10.4 20.2 9.4 20.8 8.2 19 8.2 17.6 9 16.6 10.4ZM16 10.8C15.4 9.6 15.8 8.6 17 8 18 9 18.2 9.8 17.6 10.8Z"
        fill={LEAF}
        stroke={INK}
        strokeWidth="1.6"
      />
      <path
        d="M12 12C11.8 10.6 13 9.8 16 10 19 9.8 20.2 10.6 20 12 19.6 15 18 18 16 19.6 14 18 12.4 15 12 12Z"
        fill="#e07a2e"
        stroke={INK}
        strokeWidth="1.8"
      />
      <path
        d="M13.4 14.4C14.6 14.8 16.2 15 17.8 14.8M14.2 17.2C15 17.5 16 17.6 16.8 17.5"
        fill="none"
        stroke="#b5521a"
        strokeWidth="1.2"
      />
    </g>
  ),
  "sweet-potato": (
    <g>
      <path
        d="M9.4 16.4C11.6 13.4 16 12.4 19.6 13.6 21.8 14.4 22.8 15.2 22.8 16.6 22.2 18.6 18.8 19.8 15.4 19 12.6 18.2 10.8 18.8 9.4 16.4Z"
        fill="#a5573a"
        stroke={INK}
        strokeWidth="1.8"
      />
      <path
        d="M11.6 15.8C12.6 14.8 14.2 14.2 16 14"
        fill="none"
        stroke="#f3c9a6"
        strokeWidth="1.6"
      />
      <path
        d="M15 18.2C16.6 18 18.2 18.4 19.6 19.2M19.8 15.6C20.6 16.2 21.2 17 21.6 17.8"
        fill="none"
        stroke="#7e3f28"
        strokeWidth="1.2"
      />
    </g>
  ),
  spinach: (
    <g>
      <path
        d="M15.4 16.4C15.6 17.4 15.2 18.6 14.6 19.4M16.6 16.4C16.4 17.4 16.8 18.6 17.4 19.4"
        fill="none"
        stroke="#c8d27a"
        strokeWidth="2.4"
      />
      <path
        d="M15 15.6C12.6 15 10.8 13 10.2 10 12.8 11.4 14.6 13.4 15.4 15.6Z"
        fill="#3f7a3a"
        stroke={INK}
        strokeWidth="1.8"
      />
      <path
        d="M17 15.6C19.4 15 21.2 13 21.8 10 19.2 11.4 17.4 13.4 16.6 15.6Z"
        fill="#3f7a3a"
        stroke={INK}
        strokeWidth="1.8"
      />
      <path
        d="M16 15.8C13.8 14 13.4 10.4 16.4 8.2 19.4 10.4 19 14 16 15.8Z"
        fill="#2f6b34"
        stroke={INK}
        strokeWidth="1.8"
      />
    </g>
  ),
  "green-pepper": (
    <g>
      <path
        d="M15.4 11.6C15.2 10.2 15.8 9.2 16.8 8.4 18 9.2 18.4 10.2 18.2 11.6Z"
        fill="#4d7a2f"
        stroke={INK}
        strokeWidth="1.8"
      />
      <path
        d="M16 11C13.6 11 12 9.8 10.4 10.8 8.8 11.8 8.4 14 8.8 16.2 9.2 18.4 10.6 19.8 12.6 19.8 13.8 19.8 15 19.2 16 18.4 17 19.2 18.2 19.8 19.4 19.8 21.4 19.8 22.8 18.4 23.2 16.2 23.6 14 23.2 11.8 21.6 10.8 20 9.8 18.4 11 16 11Z"
        fill="#5f9a3c"
        stroke={INK}
        strokeWidth="1.8"
      />
      <path
        d="M12.4 12.2C11.4 14.2 11.4 17 12.6 18.8"
        fill="none"
        stroke={LEAF_DEEP}
        strokeWidth="1.3"
      />
    </g>
  ),
} satisfies Record<string, ReactElement>;

const GENERIC_SEED_PACKET = seedPacket(null);
const SEED_PACKETS: ReadonlyMap<string, ReactElement> = new Map(
  Object.entries(SEED_MARKS).map(
    ([id, mark]) => [id, seedPacket(mark)] as const,
  ),
);

const HOE_GLYPH = hoeGlyph(STEEL);

const TOOL_GLYPHS = {
  hoe: HOE_GLYPH,
  "watering-can": wateringCanGlyph(TEAL_CAN),
  sickle: sickleGlyph(STEEL),
  "copper-hoe": hoeGlyph(COPPER),
  "copper-watering-can": wateringCanGlyph(COPPER_CAN),
  "copper-sickle": sickleGlyph(COPPER),
} satisfies Record<string, ReactElement>;

const TOOL_ICONS: ReadonlyMap<string, ReactElement> = new Map(
  Object.entries(TOOL_GLYPHS),
);

const GENERIC_BOWL = (
  <g>
    <path
      d="M11.8 27.6 12.6 29.4H19.4L20.2 27.6Z"
      fill="#a86a3e"
      stroke={INK}
      strokeWidth="1.8"
    />
    <path
      d="M5.8 16.4H26.2C26 22.8 22 28 16 28 10 28 6 22.8 5.8 16.4Z"
      fill="#d9a35f"
      stroke={INK}
      strokeWidth="2"
    />
    <path
      d="M8.2 19.2C8.6 22 10.6 24.6 13.6 26"
      fill="none"
      stroke="#fbe7c6"
      strokeWidth="1.6"
    />
    <ellipse
      cx="16"
      cy="16.2"
      rx="10.4"
      ry="2.8"
      fill="#f5e2bb"
      stroke={INK}
      strokeWidth="2"
    />
    <ellipse cx="16" cy="16.5" rx="8.2" ry="1.8" fill={WOOD} />
    <ellipse cx="16" cy="16.4" rx="6.2" ry="1" fill="#d6a860" />
    <path
      d="M12.4 10.2C11.4 8.8 13.2 7.8 12.4 6.2M19.2 10C18.2 8.6 20 7.6 19.2 6"
      fill="none"
      stroke={STEAM}
      strokeWidth="1.5"
    />
  </g>
);

const DISH_GLYPHS = {
  "turnip-stew": (
    <g>
      <path
        d="M12.4 10.2C11.4 8.8 13.2 7.8 12.4 6.2M19.2 10C18.2 8.6 20 7.6 19.2 6"
        fill="none"
        stroke={STEAM}
        strokeWidth="1.5"
      />
      <path
        d="M11.8 27.6 12.6 29.4H19.4L20.2 27.6Z"
        fill="#a86a3e"
        stroke={INK}
        strokeWidth="1.8"
      />
      <path
        d="M5.8 16.4H26.2C26 22.8 22 28 16 28 10 28 6 22.8 5.8 16.4Z"
        fill="#c98452"
        stroke={INK}
        strokeWidth="2"
      />
      <path
        d="M8.2 19.2C8.6 22 10.6 24.6 13.6 26"
        fill="none"
        stroke="#f3c9a2"
        strokeWidth="1.6"
      />
      <ellipse
        cx="16"
        cy="16.2"
        rx="10.4"
        ry="2.8"
        fill="#e8b27e"
        stroke={INK}
        strokeWidth="2"
      />
      <ellipse cx="16" cy="16.4" rx="8.2" ry="1.7" fill="#e8b45c" />
      <rect
        x="10.6"
        y="13.8"
        width="4.2"
        height="3.4"
        rx="1.1"
        fill="#f5ecdc"
        stroke={INK}
        strokeWidth="1.4"
      />
      <rect
        x="17.4"
        y="14.4"
        width="4"
        height="3.2"
        rx="1.1"
        fill="#fff3d6"
        stroke={INK}
        strokeWidth="1.4"
      />
      <path
        d="M11.4 14.7C12.2 14.3 13.2 14.3 14 14.7"
        fill="none"
        stroke="#b99ad4"
        strokeWidth="1.2"
      />
      <rect
        x="14.4"
        y="15"
        width="2.4"
        height="2.2"
        rx="0.8"
        fill="#e07a2e"
        stroke={INK}
        strokeWidth="1.2"
      />
      <circle cx="19.9" cy="16.8" r="0.7" fill={LEAF} />
      <circle cx="13" cy="17.6" r="0.7" fill={LEAF} />
    </g>
  ),
  "carrot-soup": (
    <g>
      <path
        d="M12.6 10.8C11.6 9.4 13.4 8.4 12.6 6.8M19 10.6C18 9.2 19.8 8.2 19 6.6"
        fill="none"
        stroke={STEAM}
        strokeWidth="1.5"
      />
      <ellipse
        cx="16"
        cy="27"
        rx="11.4"
        ry="2.4"
        fill="#e7d3a8"
        stroke={INK}
        strokeWidth="2"
      />
      <path
        d="M23.6 16.6C27.2 16.4 27.6 22.8 24 23.2"
        fill="none"
        stroke={INK}
        strokeWidth="4.4"
      />
      <path
        d="M23.6 16.6C27.2 16.4 27.6 22.8 24 23.2"
        fill="none"
        stroke="#f1e3c4"
        strokeWidth="2.2"
      />
      <path
        d="M8 14.6V23.8C8 26.2 11 27.8 16 27.8 21 27.8 24 26.2 24 23.8V14.6Z"
        fill="#f1e3c4"
        stroke={INK}
        strokeWidth="2"
      />
      <path
        d="M21.2 17C21.2 20.4 19.6 23.6 16.6 25.6"
        fill="none"
        stroke="#d9c193"
        strokeWidth="1.6"
      />
      <ellipse
        cx="16"
        cy="14.6"
        rx="8"
        ry="2.6"
        fill="#fbf3e0"
        stroke={INK}
        strokeWidth="2"
      />
      <ellipse cx="16" cy="15" rx="6.2" ry="1.6" fill="#e07a2e" />
      <circle
        cx="13"
        cy="14.6"
        r="1.8"
        fill="#f7a85a"
        stroke={INK}
        strokeWidth="1.2"
      />
      <circle
        cx="18.4"
        cy="15.2"
        r="1.7"
        fill="#f7a85a"
        stroke={INK}
        strokeWidth="1.2"
      />
      <circle
        cx="15.8"
        cy="14.2"
        r="1.2"
        fill="#ffc17e"
        stroke={INK}
        strokeWidth="1"
      />
    </g>
  ),
  "tomato-salad": (
    <g>
      <ellipse
        cx="16"
        cy="23.2"
        rx="12.2"
        ry="5.2"
        fill="#f5ecd8"
        stroke={INK}
        strokeWidth="2"
      />
      <path
        d="M10 22.6C6.8 20.6 6 16.6 8.2 12.6 11.4 14.8 12.8 18.6 12.2 22.6ZM22 22.6C25.2 20.6 26 16.6 23.8 12.6 20.6 14.8 19.2 18.6 19.8 22.6Z"
        fill="#4d8a3a"
        stroke={INK}
        strokeWidth="2"
      />
      <path
        d="M16 22.8C12.2 21.4 11 16.8 13.6 12 15 9.8 16.6 8.6 18 7 19.2 9.8 20.6 13.4 20.4 16.8 20.2 20 18.6 22.2 16 22.8Z"
        fill="#8fb654"
        stroke={INK}
        strokeWidth="2"
      />
      <path
        d="M9.2 18.4C10.2 14.8 13 12.8 16.4 12.4 16.6 15.6 15 18.8 11.8 20.6 10.4 20.2 9.6 19.4 9.2 18.4Z"
        fill="#d94a35"
        stroke={INK}
        strokeWidth="2"
      />
      <path
        d="M22.8 18.8C21.8 15.2 19 13 15.6 12.6 15.4 15.8 17 19 20.2 20.8 21.6 20.4 22.4 19.6 22.8 18.8Z"
        fill="#e04a32"
        stroke={INK}
        strokeWidth="2"
      />
      <path
        d="M16 13.8C14.8 12 15 9.6 16.8 8.2 18.2 9.8 18.2 12.2 16.8 14Z"
        fill="#3f7a3a"
        stroke={INK}
        strokeWidth="1.6"
      />
      <circle
        cx="16"
        cy="21.8"
        r="2.8"
        fill="#e04a32"
        stroke={INK}
        strokeWidth="2"
      />
      <path
        d="M14.8 20.8C15.2 20 16 19.6 16.8 19.6"
        fill="none"
        stroke="#ffb199"
        strokeWidth="1.3"
      />
      <path
        d="M16 19.4 17 18.6 17.6 19.8 16 20.4 14.4 19.8 15 18.6Z"
        fill="#3f7a3a"
      />
    </g>
  ),
} satisfies Record<string, ReactElement>;

const DISH_ICONS: ReadonlyMap<string, ReactElement> = new Map(
  Object.entries(DISH_GLYPHS),
);

const SACK_GLYPH = sackGlyph(false);
const SACK_WITH_LEAF = sackGlyph(true);

const UI_GLYPHS = {
  coin: (
    <g>
      <circle cx="16" cy="16" r="11" fill={GOLD} stroke={INK} strokeWidth="2" />
      <circle
        cx="16"
        cy="16"
        r="8.4"
        fill={GOLD_LIGHT}
        stroke={GOLD_DEEP}
        strokeWidth="1.2"
      />
      <path d="M16 21.6V16.8" fill="none" stroke="#8d5a14" strokeWidth="1.6" />
      <path
        d="M16 18C13.4 17.8 11.8 16.4 11 14 13.8 14.2 15.6 15.6 16.2 17.8Z"
        fill="#c48a25"
        stroke="#8d5a14"
        strokeWidth="1.1"
      />
      <path
        d="M16 17C16.4 14.6 18.2 13 20.8 12.4 20.4 15 18.6 16.8 16 17.4Z"
        fill="#c48a25"
        stroke="#8d5a14"
        strokeWidth="1.1"
      />
      <path
        d="M7.8 12.2C9.2 9.6 11.6 8 14.4 7.6"
        fill="none"
        stroke="#fff3cd"
        strokeWidth="1.8"
      />
    </g>
  ),
  leaf: (
    <g>
      <path
        d="M8 24.4C6.8 25.8 5.8 27 5 28.4"
        fill="none"
        stroke={INK}
        strokeWidth="3.6"
      />
      <path
        d="M8 24.4C6.8 25.8 5.8 27 5 28.4"
        fill="none"
        stroke={LEAF}
        strokeWidth="2"
      />
      <path
        d="M7.4 24.2C9.6 15.8 15.8 8.4 25.8 5.6 26.8 15.6 21.4 23.4 11.6 25.4 10 25.8 8.6 25.2 7.4 24.2Z"
        fill={LEAF}
        stroke={INK}
        strokeWidth="2"
      />
      <path
        d="M25.8 5.6C26.8 15.6 21.4 23.4 11.6 25.4 20.2 21.6 24.2 14.2 25.8 5.6Z"
        fill={LEAF_DEEP}
      />
      <path
        d="M9.6 23.4C13.6 17.4 18.4 11.8 24 7"
        fill="none"
        stroke="#c8df9a"
        strokeWidth="1.6"
      />
      <path
        d="M10.4 18.8C12.4 14.4 15.8 10.6 20.2 8"
        fill="none"
        stroke="#a6c96a"
        strokeWidth="1.6"
      />
    </g>
  ),
  basket: (
    <g>
      <path
        d="M9.8 14.8C9.8 8.6 12.6 6 16 6 19.4 6 22.2 8.6 22.2 14.8"
        fill="none"
        stroke={INK}
        strokeWidth="5.6"
      />
      <path
        d="M9.8 14.8C9.8 8.6 12.6 6 16 6 19.4 6 22.2 8.6 22.2 14.8"
        fill="none"
        stroke="#c99452"
        strokeWidth="3"
      />
      <path
        d="M11.4 15C11.2 12.8 12.2 10.8 14.2 9.8 15 12 14.2 14 12.4 15.2Z"
        fill="#6f9c43"
        stroke={INK}
        strokeWidth="1.8"
      />
      <circle
        cx="20.4"
        cy="12.8"
        r="2.7"
        fill="#e04a32"
        stroke={INK}
        strokeWidth="1.8"
      />
      <path
        d="M19.2 11.6C19.6 11 20.4 10.6 21.2 10.6"
        fill="none"
        stroke="#ffb199"
        strokeWidth="1.2"
      />
      <path
        d="M5.6 14.4H26.4L24 25.8C23.6 27.2 22.4 28 21 28H11C9.6 28 8.4 27.2 8 25.8Z"
        fill="#d2a35f"
        stroke={INK}
        strokeWidth="2"
      />
      <rect
        x="5.4"
        y="14"
        width="21.2"
        height="3.2"
        rx="1.6"
        fill={WOOD_LIGHT}
        stroke={INK}
        strokeWidth="2"
      />
      <path
        d="M8 20.4C11.8 21.5 20.2 21.5 24 20.4M8.6 23.4C11.8 24.6 20.2 24.6 23.4 23.4M9.8 26.2C12.6 27.2 19.4 27.2 22.2 26.2"
        fill="none"
        stroke="#a9753c"
        strokeWidth="1.3"
      />
      <path
        d="M11.6 18.6V27.4M16 18.8V27.8M20.4 18.6V27.4"
        fill="none"
        stroke="#a9753c"
        strokeWidth="1.2"
      />
      <path
        d="M8.6 19C8 21 7.9 23 8.2 25"
        fill="none"
        stroke="#f0d5a3"
        strokeWidth="1.6"
      />
    </g>
  ),
  heart: (
    <g>
      <path
        d="M16 27.4C12.6 24.6 5.2 20.2 5.2 13.8 5.2 9.8 8.2 7 12 7 13.8 7 15.2 7.8 16 9.2 16.8 7.8 18.2 7 20 7 23.8 7 26.8 9.8 26.8 13.8 26.8 20.2 19.4 24.6 16 27.4Z"
        fill="#dc5340"
        stroke={INK}
        strokeWidth="2"
      />
      <path
        d="M8.4 13.2C8.4 11.2 9.8 9.6 11.8 9.4"
        fill="none"
        stroke="#ffb199"
        strokeWidth="2"
      />
      <circle cx="9.8" cy="15.6" r="1" fill="#ffb199" />
      <path
        d="M22.8 21C21.2 23 19 24.8 16.4 26.4"
        fill="none"
        stroke="#b53425"
        strokeWidth="2"
      />
    </g>
  ),
  sack: SACK_GLYPH,
  journal: (
    <g>
      <rect
        x="8.6"
        y="6.4"
        width="17"
        height="21.2"
        rx="1.6"
        fill="#f7ebd0"
        stroke={INK}
        strokeWidth="2"
      />
      <rect
        x="6.4"
        y="5"
        width="16.4"
        height="21.6"
        rx="1.8"
        fill={TERRACOTTA}
      />
      <path
        d="M6.6 6.8C6.6 5.8 7.4 5.2 8.4 5.2H10.2V26.4H8.4C7.4 26.4 6.6 25.8 6.6 24.8Z"
        fill={TERRACOTTA_DARK}
      />
      <rect
        x="6.4"
        y="5"
        width="16.4"
        height="21.6"
        rx="1.8"
        fill="none"
        stroke={INK}
        strokeWidth="2"
      />
      <path d="M10.2 6V26" fill="none" stroke={INK} strokeWidth="1.4" />
      <path
        d="M8.4 9.2V10.2M8.4 12.4V13.4M8.4 15.6V16.6M8.4 18.8V19.8M8.4 22V23"
        fill="none"
        stroke={GOLD}
        strokeWidth="1.4"
      />
      <path
        d="M17.6 20.8C13.6 20.2 11.4 17.2 11.8 13 15.6 14 18 17.2 18 20.8Z"
        fill={GOLD_LIGHT}
        stroke={INK}
        strokeWidth="1.4"
      />
      <path
        d="M13.4 15C14.8 17.2 16.4 19.2 17.2 20.8"
        fill="none"
        stroke={GOLD_DEEP}
        strokeWidth="1.1"
      />
      <path
        d="M19 5.2H21.6V23.2L20.3 21.4 19 23.2Z"
        fill={GOLD}
        stroke={INK}
        strokeWidth="1.8"
      />
      <path
        d="M11.6 8.2C12.8 7.4 14.2 7 15.6 6.9"
        fill="none"
        stroke="#e9a17e"
        strokeWidth="1.6"
      />
    </g>
  ),
  sun: (
    <g>
      <path
        d="M16 3.8V6.2M16 25.8V28.2M3.8 16H6.2M25.8 16H28.2M7.5 7.5 9.1 9.1M24.5 7.5 22.9 9.1M7.5 24.5 9.1 22.9M24.5 24.5 22.9 22.9"
        fill="none"
        stroke={INK}
        strokeWidth="4.2"
      />
      <path
        d="M16 3.8V6.2M16 25.8V28.2M3.8 16H6.2M25.8 16H28.2M7.5 7.5 9.1 9.1M24.5 7.5 22.9 9.1M7.5 24.5 9.1 22.9M24.5 24.5 22.9 22.9"
        fill="none"
        stroke={GOLD}
        strokeWidth="2"
      />
      <circle
        cx="16"
        cy="16"
        r="7.6"
        fill="#f2c14e"
        stroke={INK}
        strokeWidth="2"
      />
      <circle cx="16" cy="16" r="4.8" fill="#f8dc8e" />
      <path
        d="M10.8 13.6C11.6 11.2 13.6 9.4 16 9"
        fill="none"
        stroke="#fff3cd"
        strokeWidth="1.8"
      />
    </g>
  ),
  moon: (
    <g>
      <path
        d="M22.4 6.2C13.6 2.2 5.4 8.6 6.2 17.4 7 25.4 14.4 30 22.4 26.4 16.4 25.6 12.4 21.6 12.6 16.4 12.8 11 16.8 7.4 22.4 6.2Z"
        fill="#f2c14e"
        stroke={INK}
        strokeWidth="2"
      />
      <path
        d="M9 10.2C7.8 12.8 7.6 16.4 8.6 19.6"
        fill="none"
        stroke="#fff3cd"
        strokeWidth="2"
      />
      <path
        d="M26.2 9.8C26.6 10.8 27.4 11.6 28.4 12 27.4 12.4 26.6 13.2 26.2 14.2 25.8 13.2 25 12.4 24 12 25 11.6 25.8 10.8 26.2 9.8Z"
        fill={GOLD_LIGHT}
        stroke={INK}
        strokeWidth="1.2"
      />
      <path
        d="M26.6 21.6C26.9 22.4 27.5 23 28.3 23.3 27.5 23.6 26.9 24.2 26.6 25 26.3 24.2 25.7 23.6 24.9 23.3 25.7 23 26.3 22.4 26.6 21.6Z"
        fill={GOLD_LIGHT}
        stroke={INK}
        strokeWidth="1.2"
      />
    </g>
  ),
  rain: (
    <g>
      <path d={CLOUD_PATH} fill="#e6e9e0" stroke={INK} strokeWidth="2" />
      <path
        d="M8.6 16.6C11.4 18 14.8 18.5 18.2 18.3 20.8 18.2 23.2 17.6 25 16.4"
        fill="none"
        stroke="#c2c9bc"
        strokeWidth="1.6"
      />
      <path
        d="M8.2 13.4C8.6 11.4 10.2 10 12.2 9.6"
        fill="none"
        stroke="#fffdf5"
        strokeWidth="1.8"
      />
      <path
        d="M10.8 20.8C9.6 22.6 8.8 23.8 8.8 25.2 8.8 26.4 9.7 27.2 10.8 27.2 11.9 27.2 12.8 26.4 12.8 25.2 12.8 23.8 12 22.6 10.8 20.8Z"
        fill="#7ba7c2"
        stroke={INK}
        strokeWidth="1.8"
      />
      <path
        d="M20.2 21.2C19 23 18.2 24.2 18.2 25.6 18.2 26.8 19.1 27.6 20.2 27.6 21.3 27.6 22.2 26.8 22.2 25.6 22.2 24.2 21.4 23 20.2 21.2Z"
        fill="#7ba7c2"
        stroke={INK}
        strokeWidth="1.8"
      />
      <path
        d="M15.4 23C14.4 24.6 13.8 25.6 13.8 26.8 13.8 27.8 14.6 28.6 15.4 28.6 16.2 28.6 17 27.8 17 26.8 17 25.6 16.4 24.6 15.4 23Z"
        fill="#9dc0d4"
        stroke={INK}
        strokeWidth="1.8"
      />
      <path
        d="M24.8 22.8C23.8 24.4 23.2 25.4 23.2 26.6 23.2 27.6 24 28.4 24.8 28.4 25.6 28.4 26.4 27.6 26.4 26.6 26.4 25.4 25.8 24.4 24.8 22.8Z"
        fill="#9dc0d4"
        stroke={INK}
        strokeWidth="1.8"
      />
    </g>
  ),
  cloud: (
    <g>
      <path d={CLOUD_PATH} fill="#fbf6ea" stroke={INK} strokeWidth="2" />
      <path
        d="M8.6 16.6C11.4 18 14.8 18.5 18.2 18.3 20.8 18.2 23.2 17.6 25 16.4"
        fill="none"
        stroke="#d8c8ac"
        strokeWidth="1.6"
      />
      <path
        d="M8.2 13.4C8.6 11.4 10.2 10 12.2 9.6"
        fill="none"
        stroke="#fffdf5"
        strokeWidth="1.8"
      />
    </g>
  ),
  upgrade: (
    <g>
      <circle cx="16" cy="16" r="11" fill={GOLD} stroke={INK} strokeWidth="2" />
      <circle cx="16" cy="16" r="8.4" fill="#fbf0c8" />
      <path
        d="M16 8.8 22.4 16.6H19V22.8H13V16.6H9.6Z"
        fill={TERRACOTTA}
        stroke={INK}
        strokeWidth="1.8"
      />
      <path
        d="M14.4 17.8V21.2"
        fill="none"
        stroke={GOLD_LIGHT}
        strokeWidth="1.2"
      />
      <path
        d="M7.6 12.2C9 9.8 11.2 8.2 13.8 7.6"
        fill="none"
        stroke="#fff3cd"
        strokeWidth="1.6"
      />
    </g>
  ),
} satisfies Record<string, ReactElement>;

const UI_ICONS: ReadonlyMap<string, ReactElement> = new Map(
  Object.entries(UI_GLYPHS),
);

/**
 * Item ids covered by {@link HmItemIcon}, grouped by kind. Seed entries use the
 * `<crop>-seed` form; bare legacy crop ids are accepted for seeds as well.
 * Unknown ids also render a fallback and are intentionally not listed.
 */
export const HM_ITEM_ICON_KEYS: Readonly<
  Record<HmItemIconKind, readonly string[]>
> = Object.freeze({
  produce: Object.freeze(Object.keys(PRODUCE_GLYPHS)),
  seed: Object.freeze(Object.keys(PRODUCE_GLYPHS).map((id) => `${id}-seed`)),
  dish: Object.freeze(Object.keys(DISH_GLYPHS)),
  tool: Object.freeze(Object.keys(TOOL_GLYPHS)),
  ui: Object.freeze(Object.keys(UI_GLYPHS)),
});

function normalizeId(item: string): string {
  return typeof item === "string"
    ? item.trim().toLowerCase().replace(/\s+/g, "-")
    : "";
}

function glyphFor(kind: HmItemIconKind, id: string): ReactElement {
  if (kind === "seed") {
    const cropId = id.replace(/-seeds?$/, "");
    return (
      SEED_PACKETS.get(cropId) ?? SEED_PACKETS.get(id) ?? GENERIC_SEED_PACKET
    );
  }
  if (kind === "tool") return TOOL_ICONS.get(id) ?? HOE_GLYPH;
  if (kind === "dish") return DISH_ICONS.get(id) ?? GENERIC_BOWL;
  if (kind === "ui") return UI_ICONS.get(id) ?? SACK_GLYPH;
  return PRODUCE_ICONS.get(id) ?? SACK_WITH_LEAF;
}

/**
 * Original 32x32 storybook icon for one Pocket item.
 *
 * The SVG is decorative (`aria-hidden`, `focusable="false"`); the owning
 * inventory button or item label supplies the accessible name.
 *
 * @param item Item id, e.g. `"turnip"`, `"turnip-seed"`, `"copper-hoe"`,
 *   `"turnip-stew"` or `"coin"`. Ids are matched case-insensitively.
 * @param kind Which family to resolve `item` in. Defaults to `"produce"`.
 *   Seeds accept `<crop>-seed` and legacy bare crop ids. Unknown ids never
 *   throw: produce falls back to a woven sack with a leaf, seeds to a leaf
 *   packet, tools to a plain hoe, dishes to a plain bowl and ui to a sack.
 * @param size Square edge length in CSS pixels. Defaults to 28.
 * @param className Optional class forwarded to the `<svg>` for layout or
 *   sizing hooks.
 */
export function HmItemIcon({
  item,
  kind = "produce",
  size = 28,
  className,
}: {
  item: string;
  kind?: HmItemIconKind;
  size?: number;
  className?: string;
}): ReactElement {
  const dimension = Number.isFinite(size) && size > 0 ? size : 28;
  return (
    <svg
      aria-hidden="true"
      className={className}
      focusable="false"
      height={dimension}
      viewBox="0 0 32 32"
      width={dimension}
      xmlns="http://www.w3.org/2000/svg"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      {glyphFor(kind, normalizeId(item))}
    </svg>
  );
}
