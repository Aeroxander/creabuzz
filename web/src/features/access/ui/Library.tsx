/**
 * "My library" (docs/next-version/ACCESS-AND-PAYMENTS.md 4.3): what the person bought or was given, until when, and the state
 * of their subscriptions, read from the sales contract's log and the contract itself, never from a copy. One section for each
 * project: its subscription card, the posts they own and the passes they hold; then what they gave to others. A read that is
 * cut short says so. It sits on the portfolio page and is loaded only there, and only for a build that sells.
 *
 * What it shows is `lib/library-view.ts` and `lib/buy-words.ts`; what its presses send is `lib/library-send.ts`.
 */

import { allowanceOf } from "@creaton/core/pot/pot-reads.ts";
import { readLibrary } from "@creaton/core/storage/access-library-read.ts";
import { readDollar } from "@creaton/core/storage/access-read.ts";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useMemo, useRef, useState } from "react";

import { useLaunches } from "@/features/launchpad/use-launches";
import { potLogs } from "@/features/pot/lib/pot-logs";
import { potRead } from "@/features/pot/lib/pot-read";
import { PotGate, type PotReady } from "@/features/pot/ui/PotGate";
import {
  useFocusAfterRetry,
  useReadRetry,
} from "@/features/pot/use-read-retry";
import { Button } from "@/shared/ui/button";

import { accessSalesNetwork } from "../lib/access-network";
import * as words from "../lib/buy-words";
import type { LibraryEnv } from "../lib/library-send";
import { hasAnything, passLines, postLines } from "../lib/library-view";
import { BuySheet } from "./BuySheet";
import { SubscriptionCard } from "./SubscriptionCard";

/** The library's heading: where focus goes when what had it is gone. */
const LIBRARY_HEADING_ID = "library-heading";

const plain = (key: string): string => key.replace(/^0x/i, "").toLowerCase();

function LibraryFor({
  ready,
  chainId,
  sales,
  fromBlock,
}: {
  ready: PotReady;
  chainId: number;
  sales: string;
  fromBlock: number;
}) {
  const account = ready.address;
  const queryClient = useQueryClient();
  const heading = useRef<HTMLHeadingElement>(null);
  const key = ["access", "library", sales, account.toLowerCase()];
  const reading = useQuery({
    queryKey: key,
    staleTime: 10_000,
    retry: false,
    refetchOnWindowFocus: false,
    queryFn: async () => {
      const read = potRead();
      const dollar = await readDollar(read, { access: sales });
      const [library, allowance] = await Promise.all([
        readLibrary(read, potLogs(), {
          access: sales,
          user: account,
          fromBlock,
        }),
        allowanceOf(read, dollar, account, sales),
      ]);
      return { library, allowance, dollar };
    },
  });
  const retry = useReadRetry(reading, key);
  const failed = retry.error !== null;
  useFocusAfterRetry(failed, retry, () => heading.current);

  const launches = useLaunches();
  const names = useMemo(() => {
    const map = new Map<string, string>();
    for (const { record } of launches.data ?? [])
      map.set(plain(record.chainKey ?? ""), record.name);
    return map;
  }, [launches.data]);

  const [buying, setBuying] = useState<string | null>(null);
  const opener = useRef<HTMLElement | null>(null);
  const data = reading.data ?? null;
  const now = Math.floor(Date.now() / 1000);
  const plans = data?.library.plans.filter(hasAnything) ?? [];

  const envFor = (dollar: string): LibraryEnv => ({
    read: potRead(),
    access: sales,
    dollar,
    plan: "",
    account,
    now: () => Math.floor(Date.now() / 1000),
  });

  return (
    <section
      aria-labelledby={LIBRARY_HEADING_ID}
      className="flex flex-col gap-3"
      data-testid="library"
    >
      <h2
        className="text-base font-semibold outline-none"
        id={LIBRARY_HEADING_ID}
        ref={heading}
        tabIndex={-1}
      >
        {words.LIBRARY_TITLE}
      </h2>
      <p className="text-sm text-muted-foreground">{words.LIBRARY_MEANING}</p>
      {reading.isPending ? (
        <p className="text-sm" data-testid="library-reading" role="status">
          {words.LIBRARY_READING}
        </p>
      ) : failed || !data ? (
        <div
          className="flex flex-col gap-2"
          data-testid="library-unread"
          role="alert"
        >
          <p className="text-sm">{words.LIBRARY_UNREAD}</p>
          <Button onClick={retry.retry} type="button" variant="outline">
            {words.LIBRARY_RETRY}
          </Button>
        </div>
      ) : (
        <>
          {!data.library.complete ? (
            <p className="text-sm" data-testid="library-partial" role="status">
              {words.LIBRARY_PARTIAL}
            </p>
          ) : null}
          {data.library.cut ? (
            <p className="text-sm" role="status">
              {words.LIBRARY_CUT}
            </p>
          ) : null}
          {plans.length === 0 ? (
            <p className="text-sm" data-testid="library-empty">
              {words.LIBRARY_EMPTY}
            </p>
          ) : (
            plans.map((plan) => {
              const name = words.libraryPlanName(
                names.get(plain(plan.plan)) ?? null,
                plan.plan,
              );
              const posts = postLines(plan);
              const passes = passLines(plan);
              return (
                <article
                  aria-label={name}
                  className="flex flex-col gap-2 rounded-lg border border-border p-3"
                  data-testid="library-plan"
                  key={plan.plan}
                >
                  <h3 className="text-sm font-semibold">{name}</h3>
                  <SubscriptionCard
                    allowance={data.allowance}
                    chainId={chainId}
                    env={{ ...envFor(data.dollar), plan: plan.plan }}
                    name={name}
                    now={now}
                    onChanged={() =>
                      void queryClient.invalidateQueries({ queryKey: key })
                    }
                    readKey={key}
                    onSubscribeAgain={(el) => {
                      opener.current = el;
                      setBuying(plan.plan);
                    }}
                    plan={plan}
                    ready={ready}
                  />
                  {passes.length > 0 ? (
                    <div>
                      <h4 className="text-sm font-medium">
                        {words.PASS_HEADING}
                      </h4>
                      <ul className="list-disc pl-5 text-sm">
                        {passes.map((line) => (
                          <li key={line}>{line}</li>
                        ))}
                      </ul>
                    </div>
                  ) : null}
                  {posts.length > 0 ? (
                    <div>
                      <h4 className="text-sm font-medium">
                        {words.POSTS_HEADING}
                      </h4>
                      <ul className="list-disc pl-5 text-sm">
                        {posts.map((post) => (
                          <li key={post.number}>{post.line}</li>
                        ))}
                      </ul>
                    </div>
                  ) : null}
                </article>
              );
            })
          )}
          <section
            aria-labelledby="library-given-heading"
            className="flex flex-col gap-1"
          >
            <h3 className="text-sm font-semibold" id="library-given-heading">
              {words.GIVEN_TITLE}
            </h3>
            {data.library.given.length === 0 ? (
              <p className="text-sm text-muted-foreground">
                {words.GIVEN_NONE}
              </p>
            ) : (
              <ul
                className="list-disc pl-5 text-sm"
                data-testid="library-given"
              >
                {data.library.given.map((gift) => {
                  const what =
                    gift.what === "post"
                      ? words.GIVEN_POST(gift.number)
                      : gift.what === "pass"
                        ? words.GIVEN_PASS(words.PASS_NAMES[gift.scope])
                        : words.GIVEN_MONTHS(gift.months);
                  return (
                    <li key={`${gift.plan}-${gift.block}-${what}-${gift.to}`}>
                      {words.giveLine(what, gift.to)}
                    </li>
                  );
                })}
              </ul>
            )}
          </section>
          {buying && data ? (
            <BuySheet
              chainId={chainId}
              dollar={data.dollar}
              onClose={() => setBuying(null)}
              onPaid={() =>
                void queryClient.invalidateQueries({ queryKey: key })
              }
              needsKey={false}
              open
              ready={ready}
              returnFocus={opener}
              sales={sales}
              target={{ plan: buying, number: null }}
            />
          ) : null}
        </>
      )}
    </section>
  );
}

/** The library, for a build that names a sales contract; nothing otherwise. */
export default function Library() {
  const network = accessSalesNetwork();
  if (!network) return null;
  return (
    <PotGate chainId={network.chainId} what="see your library">
      {(ready) => (
        <LibraryFor
          chainId={network.chainId}
          fromBlock={network.fromBlock}
          ready={ready}
          sales={network.sales}
        />
      )}
    </PotGate>
  );
}
