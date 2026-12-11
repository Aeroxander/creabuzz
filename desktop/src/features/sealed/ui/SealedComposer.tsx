import { Paperclip, Plus } from "lucide-react";
import * as React from "react";

import { useSealedPublishMutation } from "@/features/sealed/hooks";
import { joinNames, parseTokenAmount } from "@/features/sealed/lib/format";
import type { SealedConfig } from "@/shared/api/sealed";
import { Button } from "@/shared/ui/button";
import { Input } from "@/shared/ui/input";
import { Textarea } from "@/shared/ui/textarea";

// creabuzz: write a paid post. The teaser is public; the body (or a picked
// file) is encrypted on this device before anything leaves it.

type SealedComposerProps = {
  config: SealedConfig;
};

export function SealedComposer({ config }: SealedComposerProps) {
  const [open, setOpen] = React.useState(false);
  const [teaser, setTeaser] = React.useState("");
  const [body, setBody] = React.useState("");
  const [price, setPrice] = React.useState("5");
  const publish = useSealedPublishMutation();
  const priceUnits = parseTokenAmount(price);
  const operatorNames = config.operators.map((o) => o.name);

  function reset() {
    setTeaser("");
    setBody("");
    setOpen(false);
  }

  async function submit(pickFile: boolean) {
    if (priceUnits === null) return;
    const result = await publish.mutateAsync({
      teaser: teaser.trim(),
      body: pickFile ? null : body,
      pickFile,
      price: priceUnits,
    });
    if (result) {
      reset();
    }
  }

  if (!open) {
    return (
      <Button
        className="self-start"
        data-testid="sealed-compose-open"
        onClick={() => setOpen(true)}
        size="sm"
        variant="outline"
      >
        <Plus />
        New paid post
      </Button>
    );
  }

  return (
    <form
      className="flex flex-col gap-3 rounded-2xl border border-border/60 bg-background/70 p-3"
      data-testid="sealed-composer"
      onSubmit={(event) => {
        event.preventDefault();
        void submit(false);
      }}
    >
      <Textarea
        aria-label="Public teaser"
        className="min-h-16 resize-none"
        onChange={(e) => setTeaser(e.target.value)}
        placeholder="Teaser everyone can see"
        value={teaser}
      />
      <Textarea
        aria-label="Paid content"
        className="min-h-28"
        onChange={(e) => setBody(e.target.value)}
        placeholder="The paid part, in markdown. Only buyers can read it."
        value={body}
      />
      <div className="flex flex-wrap items-center gap-2">
        <label
          className="flex items-center gap-1.5 text-xs text-muted-foreground"
          htmlFor="sealed-price"
        >
          Price
          <Input
            aria-invalid={priceUnits === null}
            aria-label="Price in USDC"
            className="h-8 w-24"
            id="sealed-price"
            inputMode="decimal"
            onChange={(e) => setPrice(e.target.value)}
            value={price}
          />
          USDC
        </label>
        <div className="ml-auto flex items-center gap-2">
          <Button
            disabled={publish.isPending}
            onClick={reset}
            size="sm"
            type="button"
            variant="ghost"
          >
            Cancel
          </Button>
          <Button
            disabled={publish.isPending || priceUnits === null}
            onClick={() => void submit(true)}
            size="sm"
            type="button"
            variant="outline"
          >
            <Paperclip />
            Sell a file
          </Button>
          <Button
            disabled={
              publish.isPending || priceUnits === null || body.trim() === ""
            }
            size="sm"
            type="submit"
          >
            {publish.isPending ? "Publishing…" : "Publish"}
          </Button>
        </div>
      </div>
      {publish.isError ? (
        <p className="text-xs text-destructive">
          {publish.error instanceof Error
            ? publish.error.message
            : String(publish.error)}
        </p>
      ) : null}
      <p className="text-2xs text-muted-foreground">
        Encrypted so any {config.threshold} of {joinNames(operatorNames)} can
        release it to buyers once they pay. You do not need to be online.
      </p>
    </form>
  );
}
