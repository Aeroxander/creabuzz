import { X } from "lucide-react";
import * as UI from "one/ui";
import { type ReactNode } from "react";

interface OverlayPaneProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  description?: string;
  children: ReactNode;
  testId?: string;
}

function Header({
  title,
  description,
}: {
  title: string;
  description?: string;
}) {
  return (
    <div className="flex items-start justify-between gap-3">
      <div className="min-w-0">
        <UI.Dialog.Title className="headline text-xl">{title}</UI.Dialog.Title>
        {description ? (
          <UI.Dialog.Description className="mt-1 text-sm text-muted">
            {description}
          </UI.Dialog.Description>
        ) : (
          <UI.Dialog.Description className="sr-only">
            {title}
          </UI.Dialog.Description>
        )}
      </div>
      <UI.Dialog.Close
        aria-label="Close"
        className="btn btn-ghost btn-sm -mr-2 min-h-11 min-w-11 text-ink"
      >
        <X aria-hidden="true" size={20} />
      </UI.Dialog.Close>
    </div>
  );
}

/**
 * A retro-styled bottom sheet, using One UI's shared dialog engine for focus, dismissal and native presentations.
 * The visual classes stay the same as the old Radix version, so the look is unchanged.
 */
export function Sheet({
  open,
  onOpenChange,
  title,
  description,
  children,
  testId,
}: OverlayPaneProps) {
  return (
    <UI.Dialog.Root onOpenChange={onOpenChange} open={open} presentation="sheet">
      <UI.Dialog.Viewport>
        <UI.Dialog.Backdrop className="overlay z-40" />
        <UI.Dialog.Popup
          className="sheet fixed inset-x-0 bottom-0 z-50 mx-auto flex max-h-[90dvh] w-full max-w-lg flex-col gap-4 overflow-y-auto rounded-t-3xl px-4 pt-3 [&>*]:shrink-0"
          data-testid={testId}
          style={{ paddingBottom: "calc(var(--safe-bottom) + 20px)" }}
        >
          <div
            aria-hidden="true"
            className="mx-auto h-1.5 w-10 shrink-0 rounded-full bg-white/30"
          />
          <Header description={description} title={title} />
          {children}
        </UI.Dialog.Popup>
      </UI.Dialog.Viewport>
    </UI.Dialog.Root>
  );
}

/** A centered retro dialog with the same One UI dialog engine. */
export function Dialog({
  open,
  onOpenChange,
  title,
  description,
  children,
  testId,
}: OverlayPaneProps) {
  return (
    <UI.Dialog.Root onOpenChange={onOpenChange} open={open} presentation="card">
      <UI.Dialog.Viewport>
        <UI.Dialog.Backdrop className="overlay z-40" />
        <UI.Dialog.Popup
          className="sheet fixed left-1/2 top-1/2 z-50 flex max-h-[85dvh] w-[calc(100%-32px)] max-w-md -translate-x-1/2 -translate-y-1/2 flex-col gap-4 overflow-y-auto rounded-3xl p-5 [&>*]:shrink-0"
          data-testid={testId}
        >
          <Header description={description} title={title} />
          {children}
        </UI.Dialog.Popup>
      </UI.Dialog.Viewport>
    </UI.Dialog.Root>
  );
}
