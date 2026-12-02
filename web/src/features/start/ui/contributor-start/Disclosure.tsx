import { ChevronRight } from "lucide-react";
import { type ReactNode, useId, useState } from "react";

import { cn } from "@/shared/lib/cn";

/**
 * Something optional or already filled in, closed until asked for. `forceOpen` keeps it open while what is inside needs
 * attention (a problem with a field in it), so a problem is never hidden behind a closed section. A real button with
 * `aria-expanded`, so it is one keyboard stop and says whether it is open.
 */
export function Disclosure({
  label,
  forceOpen = false,
  defaultOpen = false,
  testId,
  children,
}: {
  label: string;
  forceOpen?: boolean;
  defaultOpen?: boolean;
  testId: string;
  children: ReactNode;
}) {
  const id = useId();
  const [opened, setOpened] = useState(defaultOpen);
  const open = opened || forceOpen;
  return (
    <div className="flex flex-col gap-3" data-testid={testId}>
      <button
        aria-controls={open ? id : undefined}
        aria-expanded={open}
        className="flex w-fit items-center gap-1 rounded-md py-1 text-sm font-medium text-muted-foreground hover:text-foreground focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring max-sm:min-h-11"
        data-testid={`${testId}-toggle`}
        // Held open by a problem: pressing it would only change what it says, never close it.
        onClick={() => setOpened((was) => !(was || forceOpen))}
        type="button"
      >
        <ChevronRight
          aria-hidden
          className={cn(
            "h-4 w-4 transition-transform motion-reduce:transition-none",
            open && "rotate-90",
          )}
        />
        {label}
      </button>
      {open ? (
        <div className="flex flex-col gap-4" id={id}>
          {children}
        </div>
      ) : null}
    </div>
  );
}
