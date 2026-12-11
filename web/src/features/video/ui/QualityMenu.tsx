import { Check, ChevronDown } from "lucide-react";
import { type KeyboardEvent, useEffect, useId, useRef, useState } from "react";

import { exceedsConnection } from "@creaton/core/storage/video-pick.ts";
import type { Quality } from "@creaton/core/storage/video-quality.ts";

import {
  QUALITY_COPY,
  qualityName,
  qualityShown,
  sizeWords,
} from "../lib/quality-copy";

/** One size a video has: its lines and what it needs, in bits a second. */
export interface QualitySize {
  lines: number;
  bitsPerSecond: number;
}

const PILL =
  "flex shrink-0 items-center gap-1 rounded-full bg-black/70 px-2.5 py-1 text-xs font-semibold text-white hover:bg-black/85 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white focus-visible:ring-offset-2 focus-visible:ring-offset-black max-sm:min-h-11 max-sm:px-3 max-sm:text-sm";
const ITEM =
  "flex w-full items-center gap-2 px-3 py-2 text-left text-sm text-white hover:bg-white/15 focus-visible:bg-white/20 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-white max-sm:min-h-11";

/**
 * The "Quality" control on a video: a button that opens a menu of "Auto" and each size the video has, one of them
 * checked. Auto shows the size playing now ("Auto (720p)"). A chosen size that is more than the connection was measured
 * to carry says so in one calm line under the menu.
 *
 * Keyboard: Enter, Space, or the arrow keys open it with the checked item focused; the arrows, Home and End move; Enter
 * or Space choose; Escape closes it and gives focus back to the button; Tab closes it. A press outside closes it too.
 */
export function QualityMenu({
  sizes,
  choice,
  playing,
  measured,
  onChoose,
}: {
  /** The sizes the video has, smallest first (never more than the video lists). */
  sizes: readonly QualitySize[];
  /** The choice that holds for this video: a size's lines, or null for Auto. */
  choice: Quality;
  /** The size on screen now, or null when none is yet. */
  playing: number | null;
  /** The connection's measured speed in bits a second, or null: the latest the player told. */
  measured: number | null;
  onChoose: (quality: Quality) => void;
}) {
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  const menuId = useId();
  const shown = qualityShown(choice, playing);

  // Opened: focus goes to the checked item, so the arrows start from what is chosen.
  useEffect(() => {
    if (!open) return;
    const all = itemsOf(root.current);
    (
      all.find((item) => item.getAttribute("aria-checked") === "true") ?? all[0]
    )?.focus();
  }, [open]);

  // A press outside closes the menu.
  useEffect(() => {
    if (!open) return;
    const outside = (event: PointerEvent) => {
      if (!root.current?.contains(event.target as Node)) setOpen(false);
    };
    document.addEventListener("pointerdown", outside);
    return () => document.removeEventListener("pointerdown", outside);
  }, [open]);

  const close = (focusButton: boolean) => {
    setOpen(false);
    if (focusButton) button.current?.focus();
  };

  const choose = (quality: Quality) => {
    onChoose(quality);
    close(true);
  };

  const onButtonKey = (event: KeyboardEvent) => {
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      setOpen(true);
    }
  };

  const onMenuKey = (event: KeyboardEvent) => {
    const all = itemsOf(root.current);
    const at = all.indexOf(document.activeElement as HTMLElement);
    const move = (to: number) => {
      event.preventDefault();
      all[(to + all.length) % all.length]?.focus();
    };
    switch (event.key) {
      case "ArrowDown":
        return move(at + 1);
      case "ArrowUp":
        return move(at - 1);
      case "Home":
        return move(0);
      case "End":
        return move(all.length - 1);
      case "Escape":
        // The video's own keys and the page's must not also see it.
        event.preventDefault();
        event.stopPropagation();
        return close(true);
      case "Tab":
        return close(false);
    }
  };

  const chosen = choice === null ? null : sizes.find((s) => s.lines === choice);
  const slow = chosen ? exceedsConnection(chosen, measured) : false;

  return (
    <div
      className="pointer-events-auto flex max-h-full min-h-0 flex-col items-end gap-1"
      data-testid="video-quality"
      ref={root}
    >
      <button
        aria-controls={open ? menuId : undefined}
        aria-expanded={open}
        aria-haspopup="menu"
        aria-label={qualityName(shown)}
        className={PILL}
        data-testid="video-quality-button"
        onClick={() => setOpen((now) => !now)}
        onKeyDown={onButtonKey}
        ref={button}
        type="button"
      >
        <span aria-hidden>{shown}</span>
        <ChevronDown aria-hidden className="h-3.5 w-3.5" />
      </button>
      {open ? (
        <div
          aria-label={QUALITY_COPY.name}
          className="min-h-0 min-w-32 overflow-y-auto overflow-x-hidden rounded-lg bg-black py-1 shadow-lg"
          data-testid="video-quality-menu"
          id={menuId}
          onKeyDown={onMenuKey}
          role="menu"
        >
          <MenuItem
            checked={choice === null}
            label={QUALITY_COPY.auto}
            onChoose={() => choose(null)}
            testId="video-quality-auto"
          />
          {sizes.map((size) => (
            <MenuItem
              checked={choice === size.lines}
              key={size.lines}
              label={sizeWords(size.lines)}
              onChoose={() => choose(size.lines)}
              testId={`video-quality-${size.lines}`}
            />
          ))}
        </div>
      ) : null}
      <div aria-live="polite" role="status">
        {slow ? (
          <p
            className="max-w-56 rounded-lg bg-black/75 px-2.5 py-1.5 text-xs text-white"
            data-testid="video-quality-note"
          >
            {QUALITY_COPY.mayPause}
          </p>
        ) : null}
      </div>
    </div>
  );
}

/** The menu's items in order. */
function itemsOf(menu: HTMLElement | null): HTMLElement[] {
  return Array.from(
    menu?.querySelectorAll<HTMLElement>('[role="menuitemradio"]') ?? [],
  );
}

function MenuItem({
  label,
  checked,
  onChoose,
  testId,
}: {
  label: string;
  checked: boolean;
  onChoose: () => void;
  testId: string;
}) {
  return (
    <button
      aria-checked={checked}
      className={ITEM}
      data-testid={testId}
      onClick={onChoose}
      role="menuitemradio"
      tabIndex={-1}
      type="button"
    >
      <Check
        aria-hidden
        className={checked ? "h-4 w-4" : "h-4 w-4 opacity-0"}
      />
      {label}
    </button>
  );
}
