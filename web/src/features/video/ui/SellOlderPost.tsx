/**
 * The sheet that sells an older private post (docs/next-version/LOCK-AND-KEEPER.md, A8): the price and where the money goes (the
 * same fields as the composer's), one press that makes the sale of the same video (nothing of it is uploaded again; only a new
 * list names the new lock), one confirm in the wallet, and then the composer, with the old post's words in the box and the
 * video already for sale, so the creator publishes a NEW post. The old post stays for backers only: a post cannot be changed.
 *
 * Loaded only when "Sell this post" is pressed. Closing it does not lose a sale that went up: its post is offered by the
 * composer's "Finish posting" until it is out.
 */

import { X } from "lucide-react";
import {
  useCallback,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
} from "react";
import { toast } from "sonner";

import { PostComposer } from "@/features/social/ui/PostComposer";
import { Button } from "@/shared/ui/button";
import { MODAL_BACKDROP_BLUR_CLASS } from "@/shared/ui/modalBackdrop";
import { MODAL_CONTENT_MOTION_CLASS } from "@/shared/ui/modalMotion";
import { useFocusTrap } from "@/shared/ui/use-focus-trap";

import type { PendingSale } from "../lib/item-publish";
import type { OlderPost } from "../lib/older-post";
import { escapeCloses, wordsEdited } from "../lib/older-sheet";
import {
  type PrivateChoice,
  PUBLIC_CHOICE,
  withBackersFree,
  withPrice,
} from "../lib/private-choice";
import {
  OLDER_COPY,
  SALE_COPY,
  SALE_STEP_WORDS,
  SALE_STOP_WORDS,
  type SaleStepName,
} from "../lib/sale-copy";
import { salePriceReasonId, saleReasonId } from "../lib/sale-reasons";
import type { SaleRun } from "../lib/sale-run";
import { saleChoiceOf } from "../lib/sale-terms";
import type { SaleSetup } from "../lib/sale-wire";
import { videoFailureWords } from "../lib/video-copy";
import { SaleFields } from "./SaleFields";

const TEST_ID = "sell-older";
const NEEDS_PRICE_ID = `${TEST_ID}-needs-price`;

/** The sale of an older post is a sale like the composer's: private, with a price typed. */
const START: PrivateChoice = { ...PUBLIC_CHOICE, on: true };

export default function SellOlderPost({
  post,
  words,
  onClose,
}: {
  post: OlderPost;
  /** What the old post says: the new post starts from it. */
  words: string;
  onClose: () => void;
}) {
  const titleId = useId();
  const introId = useId();
  const panelRef = useRef<HTMLDivElement>(null);
  useFocusTrap(panelRef);
  const [choice, setChoice] = useState<PrivateChoice>(START);
  const [setup, setSetup] = useState<SaleSetup | null>(null);
  // `started`: a note of the sale is kept (written before the wallet is asked), so the price is fixed: a press made again must
  // finish the same sale, or the network could show two sales of one video. A press that stopped before that (a server that
  // did not answer, a key that is not here) leaves the price free to change, and the next press starts afresh.
  const [started, setStarted] = useState(false);
  const [busy, setBusy] = useState(false);
  const [step, setStep] = useState<SaleStepName | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);
  // The sale that went up here: the composer below offers to finish this one, never an earlier video that also waits for its post.
  const [sold, setSold] = useState<PendingSale | null>(null);
  const run = useRef<SaleRun | null>(null);
  const pressing = useRef(false);
  const asked = saleChoiceOf(choice, setup?.plan ?? null);
  const ready = asked.kind === "sale" && setup !== null;

  const controls = useMemo(
    () => ({
      choice,
      setPrice: (text: string) => setChoice((now) => withPrice(now, text)),
      setBackersFree: (on: boolean) =>
        setChoice((now) => withBackersFree(now, on)),
      setSale: setSetup,
    }),
    [choice],
  );

  // The video's key is wiped from memory when the sheet goes (the sale's own note stays, to finish posting).
  useEffect(() => () => run.current?.dispose(), []);

  const close = useCallback(() => {
    if (!pressing.current) onClose();
  }, [onClose]);
  useEffect(() => {
    // After the composer's own handlers (bubbling, not capturing): a key they used is not used twice. Words the person wrote
    // in the new post are read from its box, wherever focus is.
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      const typed = panelRef.current?.querySelector("textarea")?.value ?? "";
      if (
        !escapeCloses({
          defaultPrevented: event.defaultPrevented,
          pressing: pressing.current,
          edited: sold !== null && wordsEdited(typed, words),
        })
      )
        return;
      event.stopPropagation();
      close();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [close, sold, words]);

  const press = async () => {
    // One press at a time: a second click while the wallet is open starts nothing.
    if (pressing.current || asked.kind !== "sale" || setup === null) return;
    pressing.current = true;
    setBusy(true);
    setProblem(null);
    setNote(null);
    try {
      if (run.current === null) {
        setStep("lock");
        const { startOlderSale } = await import("../lib/sale-wire");
        run.current = await startOlderSale({
          setup,
          terms: asked.terms,
          post,
        });
      }
      const current = run.current;
      if (current.built === null) {
        setStep("lock");
        await current.prepare();
      }
      const outcome = await current.sell({
        say: setStep,
        moved: () => setNote(SALE_STOP_WORDS.moved),
      });
      if (outcome.ok) {
        const note = current.pendingNote();
        if (note) setSold(note);
        else setProblem(OLDER_COPY.noNote);
      } else setProblem(outcome.words);
    } catch (error) {
      setProblem(
        videoFailureWords(error, { sealed: true, uploading: true }).text,
      );
    } finally {
      // The terms are fixed from the first note on. Without one nothing was asked of the wallet: the run is dropped (its key
      // wiped), so a price changed now is the price of the next press.
      if (run.current?.pendingNote()) setStarted(true);
      else {
        run.current?.dispose();
        run.current = null;
      }
      pressing.current = false;
      setBusy(false);
      setStep(null);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
      {/* Not a button and not announced: the Close button is the one stop for it (this click is for a pointer only). */}
      <div
        aria-hidden
        className={`absolute inset-0 cursor-default bg-black/40 ${MODAL_BACKDROP_BLUR_CLASS}`}
        data-testid={`${TEST_ID}-backdrop`}
        onClick={close}
      />
      <div
        aria-describedby={introId}
        aria-labelledby={titleId}
        aria-modal="true"
        className={`relative max-h-full w-full max-w-md overflow-y-auto rounded-2xl border border-foreground/10 bg-background p-4 text-foreground shadow-xl ${MODAL_CONTENT_MOTION_CLASS}`}
        data-testid={`${TEST_ID}-sheet`}
        ref={panelRef}
        role="dialog"
      >
        <div className="mb-2 flex items-center justify-between">
          <h2 className="text-base font-semibold" id={titleId}>
            {OLDER_COPY.title}
          </h2>
          <button
            aria-disabled={busy || undefined}
            aria-label={OLDER_COPY.close}
            className="rounded-md p-1.5 text-muted-foreground hover:bg-black/5 aria-disabled:opacity-50 dark:hover:bg-white/10 max-sm:min-h-11 max-sm:min-w-11"
            data-testid={`${TEST_ID}-close`}
            onClick={close}
            type="button"
          >
            <X aria-hidden className="h-4 w-4" />
          </button>
        </div>
        <p
          className="mb-3 text-sm text-muted-foreground"
          data-testid={`${TEST_ID}-intro`}
          id={introId}
        >
          {OLDER_COPY.intro}
        </p>
        {sold !== null ? (
          <div className="flex flex-col gap-2">
            <p
              className="text-sm font-medium"
              data-testid={`${TEST_ID}-sold`}
              role="status"
            >
              {OLDER_COPY.sold}
            </p>
            {/* Focus goes to the box: the button that was pressed is gone, and the next step is the words. */}
            <PostComposer
              autoFocus
              finishOnly={sold}
              initialText={words}
              onPosted={() => {
                toast.success("Posted");
                onClose();
              }}
              testId={`${TEST_ID}-composer`}
            />
          </div>
        ) : (
          <div className="flex flex-col gap-3">
            <SaleFields
              controls={controls}
              locked={started || busy}
              testId={TEST_ID}
            />
            {step ? (
              <p
                className="text-sm"
                data-testid={`${TEST_ID}-step`}
                role="status"
              >
                {SALE_STEP_WORDS[step]}
              </p>
            ) : null}
            {note ? (
              <p
                className="text-sm"
                data-testid={`${TEST_ID}-note`}
                role="status"
              >
                {note}
              </p>
            ) : null}
            {problem ? (
              <p
                className="text-sm text-destructive"
                data-testid={`${TEST_ID}-problem`}
                role="alert"
              >
                {problem}
              </p>
            ) : null}
            {/* aria-disabled, not disabled: focus stays on the button through the press, and after a stop it is there to press again. */}
            <Button
              aria-describedby={
                ready
                  ? undefined
                  : `${NEEDS_PRICE_ID} ${saleReasonId(TEST_ID)} ${salePriceReasonId(TEST_ID)}`
              }
              aria-disabled={!ready || busy || undefined}
              className="self-start aria-disabled:pointer-events-none aria-disabled:opacity-50"
              data-testid={`${TEST_ID}-start`}
              onClick={() => void press()}
              type="button"
            >
              {OLDER_COPY.start}
            </Button>
            <p className="text-xs text-muted-foreground">{OLDER_COPY.once}</p>
            {choice.price.trim() === "" ? (
              <p className="text-xs text-muted-foreground" id={NEEDS_PRICE_ID}>
                {SALE_COPY.needsPrice}
              </p>
            ) : null}
          </div>
        )}
      </div>
    </div>
  );
}
