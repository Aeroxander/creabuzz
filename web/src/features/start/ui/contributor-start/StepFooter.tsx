import type { ReactNode } from "react";

import { Button } from "@/shared/ui/button";

/**
 * Back on the left, the one primary action on the right. On a phone the bar sticks to the bottom of the page's own
 * scroll area (above the tab bar, never covering what is typed, and not pushed by the on-screen keyboard as a fixed bar
 * would be), and the action fills the rest of the width.
 */
export function StepFooter({
  onBack,
  children,
}: {
  /** Absent on the first step. */
  onBack?: () => void;
  /** The primary action: Next, or Start. */
  children: ReactNode;
}) {
  return (
    <div
      className="sticky bottom-0 z-10 -mx-4 flex items-center gap-3 border-t bg-background px-4 py-3 sm:static sm:mx-0 sm:border-0 sm:bg-transparent sm:p-0"
      data-testid="contributor-footer"
    >
      {onBack ? (
        <Button
          className="max-sm:h-11"
          data-testid="contributor-back"
          onClick={onBack}
          type="button"
          variant="ghost"
        >
          Back
        </Button>
      ) : null}
      <div className="flex flex-1 justify-end max-sm:[&>*]:h-11 max-sm:[&>*]:flex-1">
        {children}
      </div>
    </div>
  );
}
