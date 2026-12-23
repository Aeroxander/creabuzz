import { relayHttpBaseUrl } from "@creaton/core/client/relay-url.ts";
import { picturesOf } from "@creaton/core/social/pictures.ts";
import { Link } from "@tanstack/react-router";
import { track } from "../../lib/analytics";
import { nameOf, pictureOf, useProfiles } from "../../lib/profiles";
import type { NostrEvent } from "../../lib/relay";
import { Avatar } from "../../ui/avatar";
import { useRecentGameClips } from "../games/use-games";

/** The `37001:<author>:<id>` coordinate behind a clip, as the game page's ref. */
function gameRefOf(clip: NostrEvent): string | null {
  const coordinate = clip.tags.find((tag) => tag[0] === "a")?.[1];
  if (!coordinate) return null;
  const [kind, author, ...rest] = coordinate.split(":");
  if (kind !== "37001" || !author || rest.length === 0) return null;
  return `${rest.join(":")}-${author.slice(0, 16)}`;
}

/** A small Home surface for clips shared about games; hides itself when there are none or the read failed. */
export function HomeClips() {
  const clips = useRecentGameClips();
  const list = (clips.data ?? []).slice(0, 4);
  const profiles = useProfiles(list.map((clip) => clip.pubkey)).data;
  if (list.length === 0) return null;
  return (
    <section
      className="flex flex-col gap-3"
      data-testid="home-clips"
      id="clips"
    >
      <h2 className="headline text-xl">Clips from games</h2>
      <ul className="flex flex-col gap-2">
        {list.map((clip) => {
          const ref = gameRefOf(clip);
          const coordinate = clip.tags.find((tag) => tag[0] === "a")?.[1];
          const shown = picturesOf(clip, (url) =>
            url.startsWith(relayHttpBaseUrl()),
          );
          return (
            <li
              className="glass glass-text flex gap-3 rounded-2xl p-3"
              data-testid={`home-clip-${clip.id.slice(0, 8)}`}
              key={clip.id}
            >
              <Avatar
                name={nameOf(profiles, clip.pubkey)}
                picture={pictureOf(profiles, clip.pubkey)}
                pubkey={clip.pubkey}
                size="sm"
              />
              <div className="min-w-0 flex-1">
                <p className="text-xs font-semibold">
                  {nameOf(profiles, clip.pubkey)}
                </p>
                <p className="whitespace-pre-wrap pt-1 text-sm">
                  {clip.content}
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
                    onClick={() => {
                      if (coordinate) track("clip_open", { game: coordinate });
                    }}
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
