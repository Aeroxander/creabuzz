import {
  type FormEvent,
  type KeyboardEvent,
  type MutableRefObject,
  type ReactNode,
  useEffect,
  useId,
  useRef,
} from "react";

import { MAIN_ID } from "@/app/main-scroll";
import { MoreInfo } from "@/shared/ui/more-info";

import { STEP_COPY } from "../../lib/contributor-start-copy";
import type { ContributorStep } from "../../lib/contributor-steps";

/** What takes the keyboard when the step changes: the step's heading, or the first answer that needs fixing. */
export type StepFocus = "heading" | "invalid";

/**
 * One step of the form: its heading (which takes the keyboard when the step changes, by any road: Next, Back, the
 * progress, Edit, Fix, or the browser's own Back and Forward), the one line under it, the answers, and the footer.
 *
 * Enter in a one-line answer is Next, as the form's submit; Enter in a longer answer is a new line, and Ctrl or Cmd with
 * Enter is Next from there too. The first arrival on the page does not move the keyboard, so a hand-off from another page
 * keeps its own focus.
 */
export function StepFrame({
  step,
  focus,
  onSubmit,
  children,
  footer,
}: {
  step: ContributorStep;
  /** Set by whoever changes the step before it does; read when the step has changed, then put back to the heading. */
  focus: MutableRefObject<StepFocus>;
  onSubmit: () => void;
  children: ReactNode;
  footer: ReactNode;
}) {
  const headingId = useId();
  const heading = useRef<HTMLHeadingElement | null>(null);
  const form = useRef<HTMLFormElement | null>(null);
  const shown = useRef(step);
  const copy = STEP_COPY[step];

  useEffect(() => {
    if (shown.current === step) return;
    shown.current = step;
    const want = focus.current;
    focus.current = "heading";
    document.getElementById(MAIN_ID)?.scrollTo({ top: 0 });
    const frame = requestAnimationFrame(() => {
      const invalid =
        want === "invalid"
          ? form.current?.querySelector<HTMLElement>('[aria-invalid="true"]')
          : null;
      (invalid ?? heading.current)?.focus();
    });
    return () => cancelAnimationFrame(frame);
  }, [step, focus]);

  const submit = (event: FormEvent) => {
    event.preventDefault();
    onSubmit();
  };
  const keys = (event: KeyboardEvent<HTMLFormElement>) => {
    if (
      event.key === "Enter" &&
      (event.ctrlKey || event.metaKey) &&
      event.target instanceof HTMLTextAreaElement
    ) {
      event.preventDefault();
      onSubmit();
    }
  };

  return (
    <form
      className="flex flex-col gap-5 sm:rounded-xl sm:border sm:bg-card sm:p-6 sm:shadow-sm"
      data-step={step}
      data-testid="contributor-form"
      noValidate
      onKeyDown={keys}
      onSubmit={submit}
      ref={form}
    >
      <section aria-labelledby={headingId} className="flex flex-col gap-5">
        <div className="flex flex-col gap-1">
          <h2
            className="text-xl font-bold outline-hidden"
            data-testid="contributor-step-heading"
            id={headingId}
            ref={heading}
            tabIndex={-1}
          >
            {copy.title}
          </h2>
          {/* The step's one line sits behind its one info button; on Shares the button names the rule itself. */}
          <MoreInfo
            label={
              step === "shares" ? "What is a Share?" : "More about this step"
            }
            testId="contributor-step-hint-toggle"
          >
            <span data-testid="contributor-step-hint">{copy.hint}</span>
          </MoreInfo>
        </div>
        {children}
      </section>
      {footer}
    </form>
  );
}
