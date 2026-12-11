import {
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";

import { Button } from "@/shared/ui/button";

import { LiveCreator, type LiveStartOptions } from "../lib/live-creator";
import { LIVE_COPY, secondsText, stateWords } from "../lib/live-copy";
import { browserParts } from "../lib/live-parts";
import { LiveWatcher, type LiveWatchView } from "../lib/live-view";

const DEFAULT_HELPER = "http://127.0.0.1:8787";

/** Keeps the screen on while `on`; asked again when the page comes back, released when `on` ends. */
function useWakeLock(on: boolean): void {
  useEffect(() => {
    const wakeLock = (
      navigator as Navigator & {
        wakeLock?: { request(type: "screen"): Promise<{ release(): unknown }> };
      }
    ).wakeLock;
    if (!on || !wakeLock) return;
    let alive = true;
    let held: { release(): unknown } | null = null;
    const ask = () => {
      if (document.visibilityState !== "visible") return;
      wakeLock.request("screen").then(
        (lock) => {
          if (alive) held = lock;
          else void lock.release();
        },
        () => {},
      );
    };
    ask();
    document.addEventListener("visibilitychange", ask);
    return () => {
      alive = false;
      document.removeEventListener("visibilitychange", ask);
      void held?.release();
    };
  }, [on]);
}

/** What a watch link holds: the live's name, the key its notes are signed with, and the helpers to ask. */
interface WatchLink {
  session: string;
  key: string;
  helpers: string[];
}

function readLink(search: string): WatchLink | null {
  const params = new URLSearchParams(search);
  const session = params.get("watch");
  const key = params.get("key");
  const helpers = (params.get("helper") ?? "")
    .split(",")
    .map((h) => h.trim())
    .filter(Boolean);
  if (!session || !key || helpers.length === 0) return null;
  if (!/^[a-z0-9-]{8,64}$/.test(session) || !/^[0-9a-f]{64}$/.test(key))
    return null;
  if (!helpers.every((h) => /^https?:\/\/[^\s/]+$/.test(h))) return null;
  return { session, key, helpers };
}

function linkFor(link: WatchLink): string {
  const params = new URLSearchParams({
    watch: link.session,
    key: link.key,
    helper: link.helpers.join(","),
  });
  return `${window.location.origin}/live-test?${params}`;
}

const field =
  "rounded-md border border-border bg-background px-2 py-1.5 text-sm";

function Creator({ onLink }: { onLink: (link: WatchLink | null) => void }) {
  const creator = useMemo(() => new LiveCreator(browserParts), []);
  const state = useSyncExternalStore(creator.subscribe, creator.snapshot);
  const [helper, setHelper] = useState(DEFAULT_HELPER);
  const [source, setSource] = useState<LiveStartOptions["source"]>("clock");
  const [pieceMs, setPieceMs] = useState<LiveStartOptions["pieceMs"]>(1000);
  const [lines, setLines] = useState<LiveStartOptions["lines"]>(720);
  const running =
    state.phase === "starting" ||
    state.phase === "live" ||
    state.phase === "ending";
  useWakeLock(state.phase === "live");
  useEffect(() => () => creator.dispose(), [creator]);
  const helpers = useMemo(
    () =>
      helper
        .split(",")
        .map((h) => h.trim())
        .filter(Boolean),
    [helper],
  );
  const link = useMemo(
    () =>
      state.session && state.key
        ? { session: state.session, key: state.key, helpers }
        : null,
    [state.session, state.key, helpers],
  );
  // The link stays through the end, so a viewer opened in this window goes on to say "The live has ended".
  const offered =
    state.phase === "live" ||
    state.phase === "ending" ||
    state.phase === "ended";
  useEffect(() => onLink(offered ? link : null), [offered, link, onLink]);

  return (
    <section className="space-y-3" aria-labelledby="live-go-heading">
      <h2 id="live-go-heading" className="text-lg font-semibold">
        {LIVE_COPY.goLiveHeading}
      </h2>
      <div className="grid gap-3 sm:grid-cols-2">
        <label className="flex flex-col gap-1 text-sm sm:col-span-2">
          {LIVE_COPY.helperLabel}
          <input
            className={field}
            value={helper}
            disabled={running}
            onChange={(e) => setHelper(e.target.value)}
            data-testid="live-helper"
          />
          <span className="text-xs text-muted-foreground">
            {LIVE_COPY.helperHint}
          </span>
        </label>
        <label className="flex flex-col gap-1 text-sm">
          {LIVE_COPY.sourceLabel}
          <select
            className={field}
            value={source}
            disabled={running}
            onChange={(e) => setSource(e.target.value as typeof source)}
            data-testid="live-source"
          >
            <option value="clock">{LIVE_COPY.sourceClock}</option>
            <option value="camera">{LIVE_COPY.sourceCamera}</option>
          </select>
        </label>
        <label className="flex flex-col gap-1 text-sm">
          {LIVE_COPY.pieceLabel}
          <select
            className={field}
            value={pieceMs}
            disabled={running}
            onChange={(e) =>
              setPieceMs(Number(e.target.value) as typeof pieceMs)
            }
            data-testid="live-piece"
          >
            <option value={1000}>{LIVE_COPY.piece1}</option>
            <option value={2000}>{LIVE_COPY.piece2}</option>
          </select>
        </label>
        <label className="flex flex-col gap-1 text-sm">
          {LIVE_COPY.sizeLabel}
          <select
            className={field}
            value={lines}
            disabled={running}
            onChange={(e) => setLines(Number(e.target.value) as typeof lines)}
            data-testid="live-size"
          >
            <option value={720}>{LIVE_COPY.sizeLarge}</option>
            <option value={360}>{LIVE_COPY.sizeSmall}</option>
          </select>
        </label>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        {running ? (
          <Button
            type="button"
            variant="outline"
            disabled={state.phase !== "live"}
            onClick={() => void creator.end()}
            data-testid="live-end"
          >
            {LIVE_COPY.end}
          </Button>
        ) : (
          <Button
            type="button"
            onClick={() =>
              void creator.start({ helpers, source, pieceMs, lines })
            }
            data-testid="live-go"
          >
            {LIVE_COPY.goLive}
          </Button>
        )}
        <span
          role="status"
          aria-live="polite"
          className="text-sm"
          data-testid="live-creator-state"
        >
          {state.phase === "starting" ? LIVE_COPY.starting : null}
          {state.phase === "live" ? LIVE_COPY.youAreLive : null}
          {state.phase === "ending" ? LIVE_COPY.ending : null}
          {state.phase === "ended" ? (state.message ?? LIVE_COPY.ended) : null}
          {state.phase === "failed" && state.message ? state.message : null}
        </span>
      </div>
      {state.phase === "live" || state.phase === "starting" ? (
        <p className="text-sm text-muted-foreground">{LIVE_COPY.keepOpen}</p>
      ) : null}
      {link && (state.phase === "live" || state.phase === "ending") ? (
        <label className="flex flex-col gap-1 text-sm">
          {LIVE_COPY.linkLabel}
          <input
            readOnly
            className={field}
            value={linkFor(link)}
            onFocus={(e) => e.currentTarget.select()}
            data-testid="live-link"
          />
          <a
            className="underline"
            href={linkFor(link)}
            target="_blank"
            rel="noreferrer"
          >
            {LIVE_COPY.openLink}
          </a>
        </label>
      ) : null}
      <details
        className="text-xs text-muted-foreground"
        data-testid="live-creator-details"
      >
        <summary className="cursor-pointer select-none font-medium">
          {LIVE_COPY.technical}
        </summary>
        <pre
          className="mt-1 whitespace-pre-wrap break-words"
          data-testid="live-creator-json"
        >
          {JSON.stringify(
            {
              phase: state.phase,
              sent: state.sent,
              encoder: state.encoder,
              made: state.made,
              trips: state.trips,
            },
            null,
            1,
          )}
        </pre>
      </details>
    </section>
  );
}

function Watch({ link }: { link: WatchLink }) {
  const video = useRef<HTMLVideoElement | null>(null);
  const watcher = useRef<LiveWatcher | null>(null);
  const [view, setView] = useState<LiveWatchView | null>(null);
  const helperList = link.helpers.join(",");
  useEffect(() => {
    const element = video.current;
    if (!element) return;
    const next = new LiveWatcher({
      helpers: helperList.split(","),
      session: link.session,
      key: link.key,
      video: element,
      onChange: () => setView(next.view()),
    });
    watcher.current = next;
    next.start();
    setView(next.view());
    // The numbers that move with the play head, not with a head or a piece: asked for twice a second.
    const timer = setInterval(() => setView(next.view()), 500);
    return () => {
      clearInterval(timer);
      next.stop();
      watcher.current = null;
    };
  }, [link.session, link.key, helperList]);

  const status = view?.status ?? "waiting";
  return (
    <section className="space-y-3" aria-labelledby="live-watch-heading">
      <h2 id="live-watch-heading" className="text-lg font-semibold">
        {LIVE_COPY.watchHeading}
      </h2>
      <video
        ref={video}
        className="aspect-video w-full max-w-2xl rounded-md bg-black"
        muted
        playsInline
        controls
        data-testid="live-video"
      />
      <p
        role="status"
        aria-live="polite"
        className="text-sm font-medium"
        data-testid="live-state"
        data-status={status}
      >
        {stateWords(status)}
      </p>
      {view &&
      view.status !== "ended" &&
      view.playing === false &&
      view.firstPiece !== null ? (
        <p className="text-sm text-muted-foreground">{LIVE_COPY.paused}</p>
      ) : null}
      <div className="flex flex-wrap items-center gap-2">
        <Button
          type="button"
          variant="outline"
          onClick={() => watcher.current?.backToLive()}
          data-testid="live-back"
        >
          {LIVE_COPY.backToLive}
        </Button>
        <a
          className="text-sm underline"
          href={`${link.helpers[0]}/`}
          target="_blank"
          rel="noreferrer"
        >
          {LIVE_COPY.helperControls}
        </a>
      </div>
      <dl
        className="grid max-w-2xl grid-cols-2 gap-x-4 gap-y-1 text-sm"
        data-testid="live-numbers"
      >
        <dt>{LIVE_COPY.behind}</dt>
        <dd data-testid="live-behind">
          {secondsText(view?.behindSec ?? null)}
        </dd>
        <dt>{LIVE_COPY.pictureLate}</dt>
        <dd data-testid="live-late">
          {secondsText(view?.pictureLateSec ?? null)}
        </dd>
        <dt>{LIVE_COPY.received}</dt>
        <dd data-testid="live-received">{view?.counts.received ?? 0}</dd>
        <dt>{LIVE_COPY.refused}</dt>
        <dd data-testid="live-refused">{view?.counts.refused ?? 0}</dd>
        <dt>{LIVE_COPY.headsRefused}</dt>
        <dd data-testid="live-heads-refused">
          {view?.counts.headsRefused ?? 0}
        </dd>
        <dt>{LIVE_COPY.lost}</dt>
        <dd data-testid="live-lost">{view?.counts.lost ?? 0}</dd>
        <dt>{LIVE_COPY.joinedAt}</dt>
        <dd data-testid="live-first">{view?.firstPiece ?? "–"}</dd>
      </dl>
      <details className="text-xs text-muted-foreground">
        <summary className="cursor-pointer select-none font-medium">
          {LIVE_COPY.technical}
        </summary>
        <pre
          className="mt-1 whitespace-pre-wrap break-words"
          data-testid="live-watch-json"
        >
          {JSON.stringify(
            {
              status,
              counts: view?.counts,
              trouble: view?.trouble,
              newestAtJoin: view?.newestAtJoin,
              firstPiece: view?.firstPiece,
              readings: view?.readings,
            },
            null,
            1,
          )}
        </pre>
      </details>
    </section>
  );
}

/** The test page of the first live-video slice: go live from here, and watch from here or from a link. */
export function LiveTestPage() {
  const fromAddress = useMemo(() => readLink(window.location.search), []);
  const [mine, setMine] = useState<WatchLink | null>(null);
  const [watchingMine, setWatchingMine] = useState(false);
  const bad =
    !fromAddress && new URLSearchParams(window.location.search).has("watch");
  useEffect(() => {
    if (!mine) setWatchingMine(false);
  }, [mine]);
  return (
    <div className="mx-auto w-full max-w-3xl space-y-8 p-4">
      <header>
        <h1 className="text-2xl font-semibold" data-testid="live-title">
          {LIVE_COPY.title}
        </h1>
        <p className="mt-1 text-sm text-muted-foreground">{LIVE_COPY.note}</p>
      </header>
      {fromAddress ? (
        <Watch link={fromAddress} />
      ) : (
        <Creator onLink={setMine} />
      )}
      {bad ? (
        <p role="alert" className="text-sm">
          {LIVE_COPY.cannotWatch}
        </p>
      ) : null}
      {!fromAddress && mine ? (
        watchingMine ? (
          <Watch link={mine} />
        ) : (
          <Button
            type="button"
            variant="outline"
            onClick={() => setWatchingMine(true)}
            data-testid="live-watch-here"
          >
            {LIVE_COPY.watchHere}
          </Button>
        )
      ) : null}
    </div>
  );
}
