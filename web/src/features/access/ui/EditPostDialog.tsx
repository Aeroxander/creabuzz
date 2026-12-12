/**
 * "Edit a post" on the Selling card: how one post is sold (a price, free for everyone, or not for sale on its own) and
 * whether backers watch it free, in the shared money dialog with one press. A price shows, before it is saved, where each
 * sale goes. A lower price or Free takes effect at once; for a project run by two people it waits 14 days and the other
 * person can cancel it, and the dialog says so before the press. What people already paid never changes.
 * What it shows and sends is `lib/selling-view.ts` and `lib/selling-send.ts`.
 */

import {
  type RefObject,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
} from "react";

import type { ItemRead } from "@creaton/core/storage/access-read.ts";

import type { SellCtx } from "../lib/selling-ctx";
import { postStep } from "../lib/selling-send";
import {
  feeTable,
  type PostDraft,
  type PostMode,
  postChangeOf,
  postDraftOf,
  noticeDate,
  PRICE_NOTICE_SECONDS,
  typedPrice,
} from "../lib/selling-view";
import * as words from "../lib/selling-words";
import { FeeTableView, Group, MoneyField } from "./FormBits";
import { StepDialog } from "./StepDialog";

export function EditPostDialog({
  ctx,
  item,
  open,
  onClose,
  returnFocus,
}: {
  ctx: SellCtx;
  /** The post as it was read; null before one was chosen. */
  item: ItemRead | null;
  open: boolean;
  onClose: () => void;
  returnFocus: RefObject<HTMLElement | null>;
}) {
  const [draft, setDraft] = useState<PostDraft>({
    mode: "price",
    price: "",
    backersFree: false,
  });
  const [typed, setTyped] = useState(false);
  const itemRef = useRef(item);
  itemRef.current = item;
  const number = item?.number ?? null;
  // Each time the dialog opens it starts from the post as it is now; a read that lands while it is open does not move the form.
  useEffect(() => {
    if (open && itemRef.current && number !== null) {
      setDraft(postDraftOf(itemRef.current));
      setTyped(false);
    }
  }, [open, number]);
  const name = useId();
  const backersHelp = useId();
  const closedHelp = useId();
  const change = item ? postChangeOf(draft, item, ctx.env.role) : null;
  const priceError =
    draft.mode === "price" && typed
      ? (() => {
          const text = typedPrice(draft.price, false);
          return text.ok ? null : text.problem;
        })()
      : null;
  const step = useMemo(
    () =>
      item && change?.ok && !change.same
        ? postStep(ctx.env, {
            shown: item,
            price: change.price,
            flags: change.flags,
            split: ctx.read.split.current,
          })
        : null,
    [ctx.env, ctx.read.split.current, item, change],
  );
  const table =
    item && change?.ok && draft.mode === "price"
      ? feeTable({
          what: "this post",
          rows: [{ label: words.postName(item.number), price: change.price }],
          split: ctx.read.split.current,
          route: ctx.route,
        })
      : null;
  const date = noticeDate(ctx.env.now(), PRICE_NOTICE_SECONDS);
  const waiting = change?.ok === true && change.waits;
  const set = (patch: Partial<PostDraft>) => {
    setTyped(true);
    setDraft((d) => ({ ...d, ...patch }));
  };

  return (
    <StepDialog
      confirm={waiting ? "Ask for this change" : "Save the change"}
      ctx={ctx}
      description={words.EDIT_POST_DESCRIPTION}
      done={
        waiting
          ? `Done. The change takes effect on ${date} unless your co-signer cancels it.`
          : "Saved. People who already paid keep what they paid for."
      }
      onClose={onClose}
      open={open}
      returnFocus={returnFocus}
      step={step}
      testId="edit-post-dialog"
      title={item ? words.editPostTitle(item.number) : words.POSTS_TITLE}
    >
      <Group legend={words.POST_MODE_LEGEND}>
        {words.POST_MODES.map((mode) => (
          <label className="flex items-center gap-2 text-sm" key={mode.key}>
            <input
              checked={draft.mode === mode.key}
              className="size-4 max-sm:size-5"
              data-testid={`edit-post-mode-${mode.key}`}
              name={name}
              onChange={() => set({ mode: mode.key as PostMode })}
              type="radio"
              value={mode.key}
            />
            {mode.label}
          </label>
        ))}
      </Group>
      {draft.mode === "price" ? (
        <MoneyField
          error={priceError}
          label={words.POST_PRICE_LABEL}
          onChange={(price) => set({ price })}
          testId="edit-post-price"
          value={draft.price}
        />
      ) : null}
      {draft.mode === "closed" ? (
        <p className="text-sm text-muted-foreground" id={closedHelp}>
          {words.POST_CLOSED_HELP}
        </p>
      ) : null}
      <label className="flex items-center gap-2 text-sm font-medium">
        <input
          aria-checked={draft.backersFree}
          checked={draft.backersFree}
          aria-describedby={backersHelp}
          className="size-4 max-sm:size-5"
          data-testid="edit-post-backers"
          onChange={(event) => set({ backersFree: event.target.checked })}
          role="switch"
          type="checkbox"
        />
        {words.POST_BACKERS_LABEL}
      </label>
      <p className="-mt-2 text-xs text-muted-foreground" id={backersHelp}>
        {words.POST_BACKERS_HELP}
      </p>
      <FeeTableView table={table} />
      {draft.mode === "price" && table ? (
        <p className="text-sm text-muted-foreground">
          {words.POSTS_PRICE_NOTE}
        </p>
      ) : null}
      {waiting ? (
        <p className="text-sm" data-testid="edit-post-waits" role="status">
          {words.pairWait(date)}
        </p>
      ) : null}
      {change?.ok && change.same ? (
        <p
          className="text-sm text-muted-foreground"
          data-testid="edit-post-same"
        >
          {words.NOTHING_TO_CHANGE}
        </p>
      ) : null}
    </StepDialog>
  );
}
