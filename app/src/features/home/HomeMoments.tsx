import { relayHttpBaseUrl } from "@creaton/core/client/relay-url.ts";
import { picturesOf } from "@creaton/core/social/pictures.ts";
import { Link } from "@tanstack/react-router";
import { nameOf, pictureOf, useProfiles } from "../../lib/profiles";
import type { NostrEvent } from "../../lib/relay";
import { Avatar } from "../../ui/avatar";
import { useRecentGameMoments } from "../games/use-games";

/** The `37001:<author>:<id>` coordinate behind a moment, as the game page's ref. */
function gameRefOf(moment: NostrEvent): string | null {
  const coordinate = moment.tags.find((tag) => tag[0] === "a")?.[1];
  if (!coordinate) return null;
  const [kind, author, ...rest] = coordinate.split(":");
  if (kind !== "37001" || !author || rest.length === 0) return null;
  return `${rest.join(":")}-${author.slice(0, 16)}`;
}

/** A small Home surface for moments shared about games; hides itself when there are none or the read failed. */
export function HomeMoments() {
  const moments = useRecentGameMoments();
  const list = (moments.data ?? []).slice(0, 4);
  const profiles = useProfiles(list.map((moment) => moment.pubkey)).data;
  if (list.length === 0) return null;
  return (
    <section
      className="flex flex-col gap-3"
      data-testid="home-moments"
      id="moments"
    >
      <h2 className="headline text-xl">Moments from games</h2>
      <ul className="flex flex-col gap-2">
        {list.map((moment) => {
          const ref = gameRefOf(moment);
          const shown = picturesOf(moment, (url) =>
            url.startsWith(relayHttpBaseUrl()),
          );
          return (
            <li
              className="glass glass-text flex gap-3 rounded-2xl p-3"
              data-testid={`home-moment-${moment.id.slice(0, 8)}`}
              key={moment.id}
            >
              <Avatar
                name={nameOf(profiles, moment.pubkey)}
                picture={pictureOf(profiles, moment.pubkey)}
                pubkey={moment.pubkey}
                size="sm"
              />
              <div className="min-w-0 flex-1">
                <p className="text-xs font-semibold">
                  {nameOf(profiles, moment.pubkey)}
                </p>
                <p className="whitespace-pre-wrap pt-1 text-sm">
                  {moment.content}
                </p>
                {shown[0] ? (
                  <img
                    alt={shown[0].alt}
                    className="mt-2 max-h-48 w-full rounded-xl object-cover"
                    src={shown[0].url}
                  />
                ) : null}
                {ref ? (
                  <Link
                    className="mt-2 inline-block text-xs font-semibold text-mint-ink underline-offset-2 hover:underline"
                    params={{ ref }}
                    to="/g/$ref"
                  >
                    Open game
                  </Link>
                ) : null}
              </div>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
