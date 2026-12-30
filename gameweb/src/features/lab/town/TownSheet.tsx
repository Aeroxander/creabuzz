import { useEffect, useId, useRef, type ReactNode } from "react";
import { X } from "lucide-react";
import { TOWN_SERIF } from "./town-chrome";

export const PRIMARY_BUTTON =
  "flex h-12 w-full items-center justify-center gap-2 rounded-full bg-[#243a2d] px-5 text-sm font-medium text-[#fbf3e3] transition-colors hover:bg-[#30493a] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#243a2d]";

export const SECONDARY_BUTTON =
  "flex h-12 w-full items-center justify-center gap-2 rounded-full border border-[#cbbd9f] bg-transparent px-5 text-sm font-medium text-[#334334] transition-colors hover:border-[#9f9277] hover:bg-[#fff8ec] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#243a2d]";

/** A small, focus-trapped cream sheet. On phones it rises from the bottom. */
export function Sheet({
  eyebrow,
  title,
  description,
  onClose,
  testId,
  children,
}: {
  eyebrow: string;
  title: string;
  description?: string;
  onClose: () => void;
  testId?: string;
  children: ReactNode;
}) {
  const titleId = useId();
  const sheetRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const previous = document.activeElement as unknown as { focus?: () => void } | null;
    const sheet = sheetRef.current;
    sheet?.focus({ preventScroll: true });
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        onClose();
        return;
      }
      if (event.key !== "Tab" || !sheet) return;
      const focusable = Array.from(
        sheet.querySelectorAll(
          'button:not([disabled]), a[href], input:not([disabled]), textarea:not([disabled]), select:not([disabled])',
        ),
      ).filter((element) => element.getClientRects().length > 0) as unknown as Array<{ focus: () => void }>;
      if (focusable.length === 0) return;
      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      const active = document.activeElement;
      if (event.shiftKey && (active === first || active === sheet || !sheet.contains(active))) {
        event.preventDefault();
        last?.focus();
      } else if (!event.shiftKey && active === last) {
        event.preventDefault();
        first?.focus();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      previous?.focus?.();
    };
  }, [onClose]);

  return (
    <div className="fixed inset-0 z-50">
      <div
        aria-hidden="true"
        className="absolute inset-0 bg-[#07100b]/55 backdrop-blur-[3px]"
        onClick={onClose}
      />
      <div
        aria-labelledby={titleId}
        aria-modal="true"
        className="absolute inset-x-0 bottom-0 flex max-h-[90dvh] flex-col overflow-hidden rounded-t-[28px] border border-[#fff8ec]/70 bg-[#f7eedc] text-[#243128] shadow-[0_32px_90px_rgba(0,0,0,0.4)] outline-none sm:inset-x-auto sm:top-4 sm:right-4 sm:bottom-4 sm:max-h-none sm:w-[432px] sm:rounded-[28px]"
        data-testid={testId}
        ref={sheetRef}
        role="dialog"
        tabIndex={-1}
      >
        <button
          aria-label="Close panel"
          className="absolute top-3 right-3 z-10 flex h-11 w-11 items-center justify-center rounded-full text-[#737767] transition-colors hover:bg-[#243128]/8 hover:text-[#243128] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#243128]"
          data-testid="town-close-panel"
          onClick={onClose}
          type="button"
        >
          <X aria-hidden="true" size={18} />
        </button>
        <div className="min-h-0 flex-1 overflow-y-auto px-5 pt-5 pb-6 sm:px-7 sm:pt-7 sm:pb-7">
          <header className="pr-11">
            <p className="text-[10px] font-medium tracking-[0.28em] text-[#76806b] uppercase">{eyebrow}</p>
            <h2
              className="mt-2 text-[34px] leading-[1.02] text-[#20372a] sm:text-[38px]"
              id={titleId}
              style={{ fontFamily: TOWN_SERIF }}
            >
              {title}
            </h2>
            {description ? (
              <p className="mt-2.5 max-w-[32rem] text-[13px] leading-6 text-[#63705f]">{description}</p>
            ) : null}
          </header>
          {children}
        </div>
      </div>
    </div>
  );
}
