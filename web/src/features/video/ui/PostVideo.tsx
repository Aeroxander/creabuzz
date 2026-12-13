import { useEffect, useRef, useState } from "react";

import type {
  PostVideo as PostVideoData,
  StoredVideoRef,
} from "@creaton/core/social/post-video.ts";
import { accessTail } from "@creaton/core/storage/video-access.ts";
import {
  autoplayAllowed,
  autoplayRefused,
  viewLinesOf,
} from "@creaton/core/storage/video-play.ts";
import {
  canChooseQuality,
  qualityFor,
} from "@creaton/core/storage/video-quality.ts";
import {
  VideoOpenError,
  VideoSession,
} from "@creaton/core/storage/video-session.ts";

import { existingUserPubkey } from "@creaton/core/client/identity.ts";

import { soldNetwork } from "@/features/access/lib/access-network";

import {
  asksAgainWithoutKept,
  buyOffered,
  isOwnVideo,
  ownOpenOffered,
  type Lock,
  noteShown,
  playerLeftOut,
} from "../lib/lock-state";
import { MsePlayer } from "../lib/mse-player";
import { playsType } from "../lib/playback-source";
import {
  type PlayProblem,
  playerName,
  playProblemWords,
} from "../lib/play-copy";
import { serverFetchBytes } from "../lib/server-video";
import {
  useInView,
  useNearScreen,
  useReducedMotion,
} from "../lib/use-video-view";
import { videoHostOf } from "../lib/video-url";
import { lockPlaceOf } from "../lib/lock-place";
import { shareReadingKey, videoDeskFor } from "../lib/watch-wire";
import { chooseVideoQuality, useVideoQuality } from "../use-video-quality";
import { LetPeopleWatch } from "./LetPeopleWatch";
import { PlainVideo } from "./PlainVideo";
import { PrivateNote } from "./PrivateNote";
import { QualityMenu } from "./QualityMenu";
import { SellThisPost } from "./SellThisPost";
import { PlayButton, usePosterSrc, VideoFrame, VideoNote } from "./VideoFrame";

/** Whether this browser plays a picture codec through its media source (an iPhone's managed one included). */
function canPlay(codec: string): boolean {
  return playsType(`video/mp4; codecs="${codec}"`);
}

/**
 * A video that played by itself and has been off screen this long lets go of its player and what it loaded; it starts
 * again from the beginning when it is back on screen. A video the person started keeps its place.
 */
const RELEASE_OFF_SCREEN_MS = 10_000;

function saveData(): boolean {
  const connection = (
    navigator as Navigator & { connection?: { saveData?: boolean } }
  ).connection;
  return connection?.saveData === true;
}

function problemOf(error: unknown): PlayProblem {
  return error instanceof VideoOpenError && error.failure === "cannot-play"
    ? "cannot-play"
    : "unavailable";
}

/**
 * Who asked for the video to play: nobody yet, the page (on screen, without sound), or the person (a press, with
 * sound).
 */
type Intent = null | "auto" | "person";

/**
 * A stored video in a post. The poster shows at once. Near the screen the video's list is read; once most of it is
 * on screen it plays by itself without sound, unless the person asked for less motion or paused it themselves, in
 * which case "Play video" starts it. It pauses when scrolled away. Every piece is checked against the list before the
 * browser gets it, and the size follows the player's size on screen and the measured speed. A video that cannot be
 * played keeps its poster and says so in one sentence.
 */
function StoredVideo({
  video,
  name,
  words,
  author,
}: {
  video: StoredVideoRef;
  name: string;
  /** What the post says: a new post made to sell this video starts from it. */
  words: string;
  author: string | null;
}) {
  const [box, setBox] = useState<HTMLDivElement | null>(null);
  const element = useRef<HTMLVideoElement | null>(null);
  const near = useNearScreen(box);
  const inView = useInView(box);
  const reducedMotion = useReducedMotion();
  const poster = usePosterSrc(video.posterUrl, !near);

  const [intent, setIntent] = useState<Intent>(null);
  const [session, setSession] = useState<VideoSession | null>(null);
  const [problem, setProblem] = useState<PlayProblem | null>(null);
  const [refused, setRefused] = useState(false);
  const [lock, setLock] = useState<Lock | null>(null);
  const [openingEnded, setOpeningEnded] = useState(false);
  /** Bumped by "Try again": the list is opened again and the key asked for again. */
  const [attempt, setAttempt] = useState(0);
  /** The next try leaves out the keys this browser kept (one of them did not open the video). */
  const skipKept = useRef(false);
  const [pausedByPerson, setPausedByPerson] = useState(false);
  const player = useRef<MsePlayer | null>(null);
  /** The size on screen now (its lines), as the player tells it; null until a piece is playing. */
  const [playingLines, setPlayingLines] = useState<number | null>(null);
  /** The connection's measured speed (bits a second), as the player told it after its latest piece. */
  const [speed, setSpeed] = useState<number | null>(null);
  /** A pause this component made (scrolled away), so the pause event is not taken for the person's. */
  const ourPause = useRef(false);
  /** The person's own press has been played once. */
  const personPlayed = useRef(false);

  const allowed = autoplayAllowed({
    inView,
    reducedMotion,
    pausedByPerson,
    failed: problem !== null,
  });

  // Read the list (and the smallest size's index) once the video is near the screen or pressed.
  const wanted = near || intent !== null;
  const { list, listUrl, durationMs } = video;
  // biome-ignore lint/correctness/useExhaustiveDependencies: `attempt` is only there to open the video again ("Try again").
  useEffect(() => {
    if (!wanted) return;
    let alive = true;
    let opened: VideoSession | null = null;
    // Leaving the page ends the wait for a key, so nothing is left asking.
    const leaving = new AbortController();
    const host = videoHostOf(listUrl);
    const { desk, confirm } = videoDeskFor(host, skipKept.current, list.hash);
    VideoSession.open({
      list,
      durationMs,
      hosts: [host],
      fetchBytes: serverFetchBytes(),
      canPlay,
      desk,
      signal: leaving.signal,
    }).then(
      (ready) => {
        if (!alive) return ready.close();
        opened = ready;
        skipKept.current = false;
        setSession(ready);
        // A key a creator's box gave is kept on this device only once it has opened this video. Only a plan's period key
        // is kept (the box keeps keys by plan and period); an item's key is asked for again.
        const access = ready.list.access;
        if (access && access.scope === "period" && !ready.previewOnly) {
          void confirm(access.plan, access.period);
        }
      },
      (error: unknown) => {
        if (!alive) return;
        // A private video with no free opening and no key: a calm note over the poster, not an error.
        if (error instanceof VideoOpenError && error.failure === "locked") {
          setLock({
            reason: error.refusal,
            afterOpening: false,
            plan: error.plan,
            item: error.item,
            tail: error.tail,
            price: error.price,
          });
        } else {
          setProblem(problemOf(error));
        }
      },
    );
    return () => {
      alive = false;
      leaving.abort();
      opened?.close();
      setSession(null);
    };
  }, [wanted, list, listUrl, durationMs, attempt]);

  // A private video the person cannot watch makes them findable: a creator can then pick them to let them watch.
  useEffect(() => {
    if (lock) shareReadingKey();
  }, [lock]);

  // Off screen for a while after playing by itself: let go of the player (the effect below stops it).
  useEffect(() => {
    if (inView || intent !== "auto") return;
    const timer = setTimeout(() => setIntent(null), RELEASE_OFF_SCREEN_MS);
    return () => clearTimeout(timer);
  }, [inView, intent]);

  // The page wants it playing: on screen and allowed.
  useEffect(() => {
    if (session && allowed && !refused && intent === null) setIntent("auto");
  }, [session, allowed, refused, intent]);

  // The person's saved size choice, as it holds for this video: a video without such a size plays Auto, and the saved
  // choice stays as it is. The player reads it before every piece, so a change shows up in the next piece.
  const offered = session?.qualitySizes ?? [];
  const choice = qualityFor(offered, useVideoQuality());
  const choiceNow = useRef(choice);
  useEffect(() => {
    choiceNow.current = choice;
  }, [choice]);

  // Attach the player once someone wants the video playing. Declared before the effect that plays, so in the same
  // commit the element already has its source when `play` is called.
  const playing = intent !== null;
  const attached = session !== null && playing;
  useEffect(() => {
    const video = element.current;
    if (!session || !playing || !video) return;
    const attached = new MsePlayer(
      video,
      session,
      () => {
        const rect = video.getBoundingClientRect();
        return {
          viewLines: viewLinesOf(rect.width, rect.height, devicePixelRatio),
          saveData: saveData(),
          quality: choiceNow.current,
        };
      },
      setProblem,
      undefined,
      // The free opening has been loaded and there is no key for more: the note follows the opening's end.
      (reason) =>
        setLock({
          reason,
          afterOpening: true,
          plan: session.list.access?.plan ?? null,
          item:
            session.list.access?.scope === "item"
              ? session.list.access.item
              : null,
          tail: session.list.access ? accessTail(session.list.access) : null,
          price: session.refusalPrice,
        }),
      setPlayingLines,
      setSpeed,
    );
    player.current = attached;
    setSpeed(session.bitsPerSecond);
    attached.start();
    return () => {
      // Let go first, so the pause `stop` makes is not taken for the person's.
      if (player.current === attached) player.current = null;
      attached.stop();
      setPlayingLines(null);
    };
  }, [session, playing]);

  // Play when allowed, pause when scrolled away.
  useEffect(() => {
    const video = element.current;
    if (!attached || !video || !player.current || problem) return;
    if (!inView) {
      if (!video.paused) {
        ourPause.current = true;
        video.pause();
      }
      return;
    }
    if (intent === "person" && !personPlayed.current) {
      personPlayed.current = true;
      video.muted = false;
      video.play().catch(() => {});
      return;
    }
    if (allowed && !refused && video.paused) {
      if (!personPlayed.current) video.muted = true;
      // Only a real refusal waits for a press: a play cut short by our own pause (scrolled off screen a moment after
      // it started) must start again when the video is back on screen.
      video.play().catch((error: unknown) => {
        if (autoplayRefused(error)) setRefused(true);
      });
    }
  }, [intent, inView, allowed, refused, problem, attached]);

  // Tell a pause of the person's from one of ours, so scrolling back does not restart what they paused.
  useEffect(() => {
    const video = element.current;
    if (!video) return;
    const paused = () => {
      if (ourPause.current) {
        ourPause.current = false;
        return;
      }
      if (!video.ended && player.current) setPausedByPerson(true);
    };
    const played = () => {
      setPausedByPerson(false);
      setOpeningEnded(false);
      // The video's own play control, pressed before anything was loaded.
      setIntent((now) => now ?? "person");
    };
    // Sound turned on: the person is watching it, so it keeps its player when scrolled away.
    const heard = () => {
      if (!video.muted && player.current) {
        personPlayed.current = true;
        setIntent("person");
      }
    };
    const ended = () => setOpeningEnded(true);
    video.addEventListener("pause", paused);
    video.addEventListener("ended", ended);
    video.addEventListener("play", played);
    video.addEventListener("volumechange", heard);
    return () => {
      video.removeEventListener("pause", paused);
      video.removeEventListener("ended", ended);
      video.removeEventListener("play", played);
      video.removeEventListener("volumechange", heard);
    };
  }, []);

  // The button the person pressed goes away: their focus moves to the player's own controls.
  const focusPlayer = useRef(false);
  useEffect(() => {
    if (intent !== "person" || !focusPlayer.current) return;
    focusPlayer.current = false;
    element.current?.focus();
  }, [intent]);

  const press = () => {
    focusPlayer.current = true;
    setPausedByPerson(false);
    setRefused(false);
    setIntent("person");
  };

  /** Asks for the video again: the list is opened and the key asked for once more. */
  const tryAgain = () => {
    skipKept.current = lock !== null && asksAgainWithoutKept(lock);
    setLock(null);
    setProblem(null);
    setOpeningEnded(false);
    setSession(null);
    setAttempt((n) => n + 1);
    press();
  };
  // A private video the person cannot watch shows its note at once, or when the free opening has ended.
  const showNote = noteShown(lock, openingEnded);
  const blocked = playerLeftOut(lock);

  // The creator, watching their own private video, can choose who else may.
  const mineToShare =
    session && !session.previewOnly ? session.list.access : null;

  return (
    <>
      <VideoFrame
        boxRef={setBox}
        height={video.height}
        poster={poster}
        posterAlt=""
        overlay={
          canChooseQuality({
            opened: session !== null,
            playing,
            failed: problem !== null,
            leftOut: showNote,
            sizeCount: offered.length,
          }) ? (
            <QualityMenu
              choice={choice}
              measured={speed}
              onChoose={chooseVideoQuality}
              playing={playingLines}
              sizes={offered}
            />
          ) : null
        }
        testId="post-video"
        width={video.width}
      >
        {problem || blocked ? null : (
          // biome-ignore lint/a11y/useMediaCaption: a post's video has no captions to offer yet; its words name it.
          <video
            aria-label={name}
            className="absolute inset-0 h-full w-full"
            controls={intent !== null}
            data-testid="post-video-player"
            playsInline
            poster={poster}
            preload="none"
            ref={element}
          />
        )}
        {problem ? (
          <VideoNote testId="post-video-problem">
            {playProblemWords(problem)}
          </VideoNote>
        ) : showNote && lock ? (
          <PrivateNote
            buy={
              buyOffered(
                lock,
                soldNetwork() !== null,
                isOwnVideo(lock, existingUserPubkey(), author),
              ) &&
              lock.plan &&
              lock.tail !== null
                ? {
                    plan: lock.plan,
                    number: lock.item,
                    tail: lock.tail,
                    price: lock.price,
                    place: lockPlaceOf(listUrl, list.hash),
                  }
                : null
            }
            mine={isOwnVideo(lock, existingUserPubkey(), author)}
            ownOpen={ownOpenOffered(
              lock,
              soldNetwork() !== null,
              isOwnVideo(lock, existingUserPubkey(), author),
            )}
            sold={lock.item !== null}
            onPaid={tryAgain}
            onTryAgain={tryAgain}
            reason={lock.reason}
          />
        ) : blocked ? null : intent === null ||
          (intent === "auto" && refused) ? (
          <PlayButton onPress={press} />
        ) : null}
      </VideoFrame>
      {mineToShare ? <LetPeopleWatch access={mineToShare} /> : null}
      {mineToShare && session ? (
        <SellThisPost post={{ video, list: session.list }} words={words} />
      ) : null}
    </>
  );
}

/** A video in a post: a stored one through the checked player, an original as it was posted. */
export default function PostVideo({
  video,
  words,
  author = null,
}: {
  video: PostVideoData;
  words: string;
  /** The key that signed the post: a post for sale is the author's own when they open it without the kept key. */
  author?: string | null;
}) {
  const name = playerName(words);
  return video.kind === "stored" ? (
    <StoredVideo author={author} name={name} video={video.ref} words={words} />
  ) : (
    <PlainVideo name={name} video={video.ref} />
  );
}
