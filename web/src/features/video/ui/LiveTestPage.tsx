import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";

import { subscribeChannel } from "@/features/channels/subscribe-channel";
import { useChannels } from "@/features/channels/use-channels";
import { makeNip98AuthHeader } from "@/shared/lib/nip98";
import { relayHttpBaseUrl, relayWsUrl } from "@/shared/lib/relay-url";
import { serverRelaySigner } from "@/shared/lib/server-settings";
import { Button } from "@/shared/ui/button";

import { BackersRefused, type BackersSetup } from "../lib/live-backers";
import { backersMode } from "../lib/live-backers-account";
import { BACKERS_COPY } from "../lib/live-backers-copy";
import { PasteDesk, TestKeys } from "../lib/live-backers-keys";
import {
  accountBackers,
  openerFor,
  testBackers,
} from "../lib/live-backers-wire";
import { CHAT_COPY } from "../lib/live-chat-copy";
import { LiveCreator, type LiveStartOptions } from "../lib/live-creator";
import {
  endedWords,
  LIVE_COPY,
  secondsText,
  stateWords,
} from "../lib/live-copy";
import {
  browserParts,
  canGoLiveOnServer,
  serverParts,
} from "../lib/live-parts";
import {
  LiveWatcher,
  type LiveWatchServer,
  type LiveWatchView,
  showsLockNote,
  watchBlocker,
} from "../lib/live-view";
import { LiveChatPanel } from "./LiveChatPanel";
import {
  BackersChoiceFields,
  BackersNote,
  type BackersChoice,
  OPEN_TO_ALL,
  PasteKeys,
} from "./LiveBackers";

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
  /** "server" is this server's own live route (no helpers); "helper" is the stand-in of the first slice. */
  via: "helper" | "server";
  helpers: string[];
  /** The room whose chat sits beside the picture, or null for a live with no chat. */
  chat: string | null;
}

const ROOM_ID =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

function readLink(search: string): WatchLink | null {
  const params = new URLSearchParams(search);
  const session = params.get("watch");
  const key = params.get("key");
  const helpers = (params.get("helper") ?? "")
    .split(",")
    .map((h) => h.trim())
    .filter(Boolean);
  const via = params.get("via") === "server" ? "server" : "helper";
  if (!session || !key || (via === "helper" && helpers.length === 0)) {
    return null;
  }
  if (!/^[a-z0-9-]{8,64}$/.test(session) || !/^[0-9a-f]{64}$/.test(key))
    return null;
  if (!helpers.every((h) => /^https?:\/\/[^\s/]+$/.test(h))) return null;
  const chat = params.get("chat");
  if (chat !== null && !ROOM_ID.test(chat)) return null;
  return {
    session,
    key,
    via,
    helpers: via === "server" ? [] : helpers,
    chat,
  };
}

function linkFor(link: WatchLink): string {
  const params = new URLSearchParams({ watch: link.session, key: link.key });
  if (link.via === "server") params.set("via", "server");
  else params.set("helper", link.helpers.join(","));
  if (link.chat) params.set("chat", link.chat);
  return `${window.location.origin}/live-test?${params}`;
}

const field =
  "rounded-md border border-border bg-background px-2 py-1.5 text-sm";

/**
 * Test builds only (`VITE_LIVE_TEST=1`): keeps a few bytes of each clear piece the creator seals, on the window, so the
 * proof can look for them in everything the server holds. A real build keeps nothing.
 */
function clearWitness(): BackersSetup["observe"] | undefined {
  if (import.meta.env.VITE_LIVE_TEST !== "1") return undefined;
  const seen: { n: number; samples: string[] }[] = [];
  (window as unknown as { __liveClear: typeof seen }).__liveClear = seen;
  return (n, clear) => {
    if (seen.length >= 64) return;
    const samples = [0.2, 0.4, 0.6, 0.8].map((at) => {
      const start = Math.floor(clear.length * at);
      return Array.from(clear.subarray(start, start + 32), (b) =>
        b.toString(16).padStart(2, "0"),
      ).join("");
    });
    seen.push({ n, samples });
  };
}

function Creator({ onLink }: { onLink: (link: WatchLink | null) => void }) {
  const [helper, setHelper] = useState(DEFAULT_HELPER);
  const canServer = useMemo(() => canGoLiveOnServer(), []);
  const [transport, setTransport] =
    useState<NonNullable<LiveStartOptions["transport"]>>("helper");
  const server = useMemo(() => serverParts(relayHttpBaseUrl()), []);
  const creator = useMemo(
    () => new LiveCreator({ ...browserParts, server }),
    [server],
  );
  const state = useSyncExternalStore(creator.subscribe, creator.snapshot);
  const [source, setSource] = useState<LiveStartOptions["source"]>("clock");
  const [pieceMs, setPieceMs] = useState<LiveStartOptions["pieceMs"]>(1000);
  const [lines, setLines] = useState<LiveStartOptions["lines"]>(720);
  const [room, setRoom] = useState("");
  const [backers, setBackers] = useState<BackersChoice>(OPEN_TO_ALL);
  const [keysText, setKeysText] = useState("");
  const rooms = useChannels().channels;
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
        ? {
            session: state.session,
            key: state.key,
            via: transport,
            helpers: transport === "server" ? [] : helpers,
            chat: room === "" ? null : room,
          }
        : null,
    [state.session, state.key, helpers, transport, room],
  );
  // The link stays through the end, so a viewer opened in this window goes on to say "The live has ended".
  const offered =
    state.phase === "live" ||
    state.phase === "ending" ||
    state.phase === "ended";
  useEffect(() => onLink(offered ? link : null), [offered, link, onLink]);

  // The keys of a backers-only live: made-up ones when the test beat is set, the account's own otherwise.
  const backersFor = useCallback(async (): Promise<BackersSetup> => {
    // Lines made for an earlier live open nothing of this one: never left on show.
    setKeysText("");
    const observe = clearWitness();
    const mode = backersMode(backers);
    if (mode.kind === "account") return accountBackers(observe);
    if (mode.kind === "bad") throw new BackersRefused("badTestKeys");
    const test = mode;
    const keys = new TestKeys(test.madeFor);
    await keys.makeAhead(test.madeFor);
    setKeysText(keys.lines());
    return testBackers({
      seconds: test.seconds,
      keys,
      ...(observe ? { observe } : {}),
    });
  }, [backers]);

  return (
    <section className="space-y-3" aria-labelledby="live-go-heading">
      <h2 id="live-go-heading" className="text-lg font-semibold">
        {LIVE_COPY.goLiveHeading}
      </h2>
      <div className="grid gap-3 sm:grid-cols-2">
        <label className="flex flex-col gap-1 text-sm sm:col-span-2">
          {LIVE_COPY.transportLabel}
          <select
            className={field}
            value={transport}
            disabled={running}
            onChange={(e) => setTransport(e.target.value as typeof transport)}
            data-testid="live-transport"
          >
            <option value="helper">{LIVE_COPY.transportHelper}</option>
            <option value="server" disabled={!canServer}>
              {LIVE_COPY.transportServer}
            </option>
          </select>
          {transport === "server" ? (
            <span className="text-xs text-muted-foreground">
              {LIVE_COPY.serverNote}
            </span>
          ) : null}
          {canServer ? null : (
            <span className="text-xs text-muted-foreground">
              {LIVE_COPY.serverNeedsKey}
            </span>
          )}
        </label>
        {transport === "helper" ? (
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
        ) : null}
        <label className="flex flex-col gap-1 text-sm sm:col-span-2">
          {CHAT_COPY.roomLabel}
          <select
            className={field}
            value={room}
            disabled={running}
            onChange={(e) => setRoom(e.target.value)}
            data-testid="live-room"
          >
            <option value="">{CHAT_COPY.roomNone}</option>
            {rooms.map((channel) => (
              <option key={channel.id} value={channel.id}>
                {channel.name}
              </option>
            ))}
          </select>
          <span className="text-xs text-muted-foreground">
            {rooms.length === 0 ? CHAT_COPY.roomNoneYet : CHAT_COPY.roomHint}
          </span>
        </label>
        <BackersChoiceFields
          choice={backers}
          disabled={running}
          keysText={keysText}
          onChange={setBackers}
        />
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
            onClick={() => {
              setKeysText("");
              void creator.start({
                transport,
                helpers: transport === "server" ? [] : helpers,
                source,
                pieceMs,
                lines,
                ...(backers.on ? { backers: backersFor } : {}),
              });
            }}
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
      {state.sealing ? (
        <p
          className="text-xs text-muted-foreground"
          data-testid="live-sealing"
          data-keys={state.sealing.keys}
          data-period={state.sealing.period}
        >
          {BACKERS_COPY.liveForBackers} {BACKERS_COPY.sealing}:{" "}
          {BACKERS_COPY.sealingNow(state.sealing.lastMs)}.{" "}
          {BACKERS_COPY.keysUsed}: {state.sealing.keys}.
        </p>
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
      {offered && link?.chat && state.session ? (
        <LiveChatPanel
          key={state.session}
          room={link.chat}
          session={state.session}
          mode="creator"
          clock={creator.chatClock}
        />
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
              sealing: state.sealing,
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
  // The keys a tester pasted (test only): one desk for as long as this window watches this live.
  const pasted = useRef(new PasteDesk());
  const helperList = link.helpers.join(",");
  const via = link.via;
  // Watching on the server signs every read with the account's own key: a page that does not hold it (a browser
  // extension signs only when asked) cannot, and a page the server has not told its signing key cannot check its notes.
  const holdsKey = useMemo(() => canGoLiveOnServer(), []);
  const relayKey = via === "server" ? serverRelaySigner() : null;
  const blocked = watchBlocker(via, holdsKey, relayKey);
  useEffect(() => {
    const element = video.current;
    if (!element || blocked) return;
    const server: LiveWatchServer | undefined =
      via === "server" && relayKey
        ? {
            base: relayHttpBaseUrl(),
            wsUrl: relayWsUrl(),
            relayKey,
            authorize: (url, method) => makeNip98AuthHeader(url, method),
            subscribe: (wsUrl, filter, callbacks) =>
              subscribeChannel(wsUrl, filter, {
                onEvent: callbacks.onEvent,
                onStatus: callbacks.onStatus,
              }),
          }
        : undefined;
    const next = new LiveWatcher({
      helpers: helperList ? helperList.split(",") : [],
      ...(server ? { server } : {}),
      session: link.session,
      key: link.key,
      video: element,
      opener: openerFor(
        server ? server.base : (helperList.split(",")[0] ?? ""),
        pasted.current,
      ),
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
  }, [link.session, link.key, helperList, via, relayKey, blocked]);

  const chatClock = useCallback(
    () => watcher.current?.chatClock() ?? { playheadMs: null, edgeMs: null },
    [],
  );
  const status = view?.status ?? "waiting";
  const lock = view?.lock ?? null;
  const words = view?.refused
    ? LIVE_COPY.onlyMembers
    : view?.missing
      ? LIVE_COPY.notHere
      : status === "ended"
        ? endedWords(view?.endedBy ?? null)
        : stateWords(status);
  if (blocked) {
    return (
      <section className="space-y-3" aria-labelledby="live-watch-heading">
        <h2 id="live-watch-heading" className="text-lg font-semibold">
          {LIVE_COPY.watchHeading}
        </h2>
        <p role="alert" className="text-sm" data-testid="live-blocked">
          {blocked === "key"
            ? LIVE_COPY.watchNeedsKey
            : LIVE_COPY.serverNotReady}
        </p>
      </section>
    );
  }
  return (
    <section className="space-y-3" aria-labelledby="live-watch-heading">
      <h2 id="live-watch-heading" className="text-lg font-semibold">
        {LIVE_COPY.watchHeading}
      </h2>
      <div className="relative w-full max-w-2xl">
        <video
          ref={video}
          className="aspect-video w-full rounded-md bg-black"
          muted
          playsInline
          controls
          data-testid="live-video"
        />
        {lock && showsLockNote(view) ? (
          <BackersNote
            lock={lock}
            later={
              view?.firstPiece !== null &&
              view?.firstPiece !== undefined &&
              view.firstPiece < lock.from
            }
            onTryAgain={() => watcher.current?.backToLive()}
          />
        ) : null}
      </div>
      {view?.head?.access ? (
        <PasteKeys
          desk={pasted.current}
          onUsed={() => watcher.current?.backToLive()}
        />
      ) : null}
      <p
        role="status"
        aria-live="polite"
        className="text-sm font-medium"
        data-testid="live-state"
        data-status={
          view?.refused ? "refused" : view?.missing ? "missing" : status
        }
        data-ended-by={view?.endedBy ?? ""}
      >
        {words}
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
        {link.via === "helper" ? (
          <a
            className="text-sm underline"
            href={`${link.helpers[0]}/`}
            target="_blank"
            rel="noreferrer"
          >
            {LIVE_COPY.helperControls}
          </a>
        ) : null}
      </div>
      {link.chat ? (
        <LiveChatPanel
          room={link.chat}
          session={link.session}
          mode="viewer"
          clock={chatClock}
        />
      ) : null}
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
              lock: view?.lock,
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
          <Watch link={{ ...mine, chat: null }} />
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
