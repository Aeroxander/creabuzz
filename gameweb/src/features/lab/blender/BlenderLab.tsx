import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type FormEvent,
  type KeyboardEvent,
} from "react";
import { Link } from "one";
import {
  AlertCircle,
  ArrowLeft,
  Check,
  ChevronDown,
  Download,
  LoaderCircle,
  RotateCcw,
  Send,
  Settings2,
  Sparkles,
  Square,
  X,
} from "lucide-react";
import type { BrowserBlenderSession } from "@knervous/blender-web/browser";
import {
  EXAMPLE_PROMPTS,
  MAX_AGENT_STEPS,
  buildAgentSystemPrompt,
  extractBlenderCode,
  formatBlenderFeedback,
  splitAssistantMessage,
  trimConversation,
  type MessageSegment,
} from "./agent";
import {
  clearLlmSettings,
  EMPTY_LLM_SETTINGS,
  loadLlmSettings,
  llmSettingsProblem,
  requestChatCompletion,
  saveLlmSettings,
  type LlmMessage,
  type LlmSettings,
} from "./llm";
import {
  BlenderRuntimeMissingError,
  BlenderWorkerError,
  createBlenderWorker,
  exportScene,
  resetBlender,
  runBlenderScript,
  type BlenderArtifacts,
  type BlenderBootProgress,
} from "./blender";
import { ModelSheet } from "./ModelSheet";

/**
 * Blender Lab — an AI-driven, in-browser Blender studio.
 *
 * Two independent halves live in this tab:
 *   1. Blender 5.3 (headless, WebAssembly) builds and renders on the CPU;
 *   2. an OpenAI-compatible chat model writes the Blender Python.
 *
 * The model connection is BYOK and lives in localStorage. No key or prompt is
 * sent to a Creaton server; the only network call to a model is made directly
 * from this page to the URL the user entered. Blender itself talks to nobody.
 */

const SERIF = '"Iowan Old Style", "Palatino Linotype", Palatino, Georgia, serif';
const LLM_TIMEOUT_MS = 180_000;
const BLENDER_OPERATION_TIMEOUT_MS = 150_000;

type BootState = "booting" | "ready" | "missing" | "error";

interface UserEntry {
  id: number;
  kind: "user";
  text: string;
}

interface AssistantEntry {
  id: number;
  kind: "assistant";
  content: string;
}

interface StepEntry {
  id: number;
  kind: "step";
  ok: boolean;
  durationMs: number;
  stdout: string;
  error?: string;
  previewError?: string;
}

type LabEntry = UserEntry | AssistantEntry | StepEntry;
type NewEntry = Omit<UserEntry, "id"> | Omit<AssistantEntry, "id"> | Omit<StepEntry, "id">;

class BlenderTimeoutError extends Error {
  constructor() {
    super("Blender took too long on that step and was stopped.");
    this.name = "BlenderTimeoutError";
  }
}

function messageOf(error: unknown, fallback: string): string {
  return error instanceof Error && error.message ? error.message : fallback;
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(bytes < 10 * 1024 ? 1 : 0)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function downloadBytes(bytes: Uint8Array, filename: string, type: string): void {
  const url = URL.createObjectURL(new Blob([new Uint8Array(bytes)], { type }));
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = filename;
  anchor.rel = "noopener";
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1_000);
}

function PhasePill({ entry }: { entry: StepEntry }) {
  if (entry.ok) {
    return (
      <div
        className="flex items-start gap-2.5 rounded-xl border border-[#aac58f]/15 bg-[#aac58f]/[0.055] px-3 py-2.5"
        data-testid="blender-step-ok"
      >
        <span className="mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-[#aac58f]/15 text-[#c4d9aa]">
          <Check aria-hidden="true" size={12} strokeWidth={2.5} />
        </span>
        <div className="min-w-0 flex-1">
          <p className="text-[11px] leading-5 text-[#c4d9aa]/80">
            Blender ran · {(entry.durationMs / 1000).toFixed(1)} s
            {entry.previewError ? " · preview unavailable" : ""}
          </p>
          {entry.stdout ? (
            <details className="group mt-1">
              <summary className="flex min-h-11 cursor-pointer list-none items-center gap-1 text-[11px] text-white/40 transition-colors hover:text-white/70">
                <ChevronDown aria-hidden="true" className="transition-transform group-open:rotate-180" size={12} />
                Output
              </summary>
              <pre className="mt-1 max-h-48 overflow-auto rounded-lg bg-black/25 p-2.5 font-mono text-[11px] leading-5 whitespace-pre-wrap text-white/60">
                {entry.stdout}
              </pre>
            </details>
          ) : null}
        </div>
      </div>
    );
  }
  return (
    <div
      className="rounded-xl border border-[#e4bd7c]/20 bg-[#e4bd7c]/[0.065] px-3 py-2.5"
      data-testid="blender-step-error"
    >
      <div className="flex items-start gap-2.5">
        <AlertCircle aria-hidden="true" className="mt-0.5 shrink-0 text-[#e4bd7c]" size={16} />
        <div className="min-w-0 flex-1">
          <p className="text-[11px] leading-5 text-[#f1d49e]">That step hit an error. The agent gets the traceback and can try again.</p>
          <details className="group mt-1" open>
            <summary className="flex min-h-11 cursor-pointer list-none items-center gap-1 text-[11px] text-white/45 transition-colors hover:text-white/75">
              <ChevronDown aria-hidden="true" className="transition-transform group-open:rotate-180" size={12} />
              See the error
            </summary>
            <pre className="mt-1 max-h-64 overflow-auto rounded-lg bg-black/30 p-2.5 font-mono text-[11px] leading-5 whitespace-pre-wrap text-[#f2d4a1]/80">
              {entry.error ?? "Blender did not report a traceback."}
            </pre>
          </details>
          {entry.stdout ? (
            <details className="group mt-0.5">
              <summary className="flex min-h-11 cursor-pointer list-none items-center gap-1 text-[11px] text-white/40 transition-colors hover:text-white/70">
                <ChevronDown aria-hidden="true" className="transition-transform group-open:rotate-180" size={12} />
                Printed output
              </summary>
              <pre className="mt-1 max-h-40 overflow-auto rounded-lg bg-black/25 p-2.5 font-mono text-[11px] leading-5 whitespace-pre-wrap text-white/60">
                {entry.stdout}
              </pre>
            </details>
          ) : null}
        </div>
      </div>
    </div>
  );
}

function AssistantContent({ segments }: { segments: MessageSegment[] }) {
  return (
    <div className="flex gap-3">
      <span
        aria-hidden="true"
        className="mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-full border border-[#e4bd7c]/20 text-[#e4bd7c]/80"
      >
        <Sparkles size={12} />
      </span>
      <div className="min-w-0 flex-1 space-y-2.5">
        {segments.map((segment, index) =>
          segment.type === "text" ? (
            <p className="text-sm leading-6 whitespace-pre-wrap text-[#f1ecdf]/90" key={index}>
              {segment.text}
            </p>
          ) : (
            <details
              className="group overflow-hidden rounded-xl border border-white/8 bg-black/20"
              key={index}
            >
              <summary className="flex min-h-11 cursor-pointer list-none items-center gap-2 px-3 text-[11px] tracking-[0.08em] text-white/45 uppercase transition-colors hover:text-white/70">
                <ChevronDown aria-hidden="true" className="transition-transform group-open:rotate-180" size={13} />
                {segment.language === "python" || segment.language === "py" ? "Python" : segment.language || "Code"}
              </summary>
              <pre className="max-h-72 overflow-auto border-t border-white/8 bg-[#080b08] p-3 font-mono text-[11px] leading-5 whitespace-pre-wrap text-[#d8d0bd]/90">
                {segment.text}
              </pre>
            </details>
          ),
        )}
      </div>
    </div>
  );
}

export function BlenderLab() {
  const [settings, setSettings] = useState<LlmSettings>({ ...EMPTY_LLM_SETTINGS });
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [bootAttempt, setBootAttempt] = useState(0);
  const [bootState, setBootState] = useState<BootState>("booting");
  const [bootError, setBootError] = useState<string | null>(null);
  const [bootProgress, setBootProgress] = useState<BlenderBootProgress>({
    phase: "download",
    fraction: 0,
    detail: "Waking Blender…",
  });
  const [entries, setEntries] = useState<LabEntry[]>([]);
  const [artifacts, setArtifacts] = useState<BlenderArtifacts | null>(null);
  const [promptInput, setPromptInput] = useState("");
  const [busy, setBusy] = useState(false);
  const [working, setWorking] = useState<string | null>(null);
  const [runError, setRunError] = useState<string | null>(null);

  const sessionRef = useRef<BrowserBlenderSession | null>(null);
  const historyRef = useRef<LlmMessage[]>([]);
  const abortRef = useRef<AbortController | null>(null);
  const runIdRef = useRef(0);
  const entryIdRef = useRef(0);
  const chatScrollRef = useRef<HTMLDivElement>(null);
  const composerRef = useRef<HTMLTextAreaElement>(null);
  const unmountedRef = useRef(false);

  const hasModel = !llmSettingsProblem(settings);

  const openSettings = useCallback(() => setSettingsOpen(true), []);
  const closeSettings = useCallback(() => setSettingsOpen(false), []);
  const handleSaveSettings = useCallback((next: LlmSettings) => {
    setSettings(next);
    saveLlmSettings(next);
    setSettingsOpen(false);
    setRunError(null);
  }, []);
  const handleForgetSettings = useCallback(() => {
    clearLlmSettings();
    setSettings({ ...EMPTY_LLM_SETTINGS });
  }, []);

  // Read the remembered connection only after mount; the page has no server rendering of keys.
  useEffect(() => {
    const stored = loadLlmSettings();
    setSettings(stored);
    if (llmSettingsProblem(stored)) setSettingsOpen(true);
  }, []);

  useEffect(() => {
    const previous = document.title;
    document.title = "Blender · Creaton";
    return () => {
      document.title = previous;
    };
  }, []);

  useEffect(() => {
    unmountedRef.current = false;
    return () => {
      unmountedRef.current = true;
      abortRef.current?.abort();
      runIdRef.current += 1;
    };
  }, []);

  // Boot (and, on retry, re-boot) one persistent headless Blender in a worker.
  useEffect(() => {
    let cancelled = false;
    setBootState("booting");
    setBootError(null);
    setBootProgress({ phase: "download", fraction: 0, detail: "Waking Blender…" });
    void (async () => {
      try {
        if (typeof window !== "undefined" && !window.crossOriginIsolated) {
          throw new Error(
            "Blender's threaded runtime needs a cross-origin isolated page (COOP/COEP headers). This page did not get them.",
          );
        }
        const session = await createBlenderWorker((progress) => {
          if (!cancelled) setBootProgress(progress);
        });
        if (cancelled) {
          session.close();
          return;
        }
        sessionRef.current = session;
        setBootState("ready");
      } catch (error) {
        if (cancelled) return;
        if (error instanceof BlenderRuntimeMissingError) {
          setBootState("missing");
        } else {
          setBootState("error");
          setBootError(messageOf(error, "Blender could not start in this browser."));
        }
      }
    })();
    return () => {
      cancelled = true;
      const session = sessionRef.current;
      sessionRef.current = null;
      try {
        session?.close();
      } catch {
        // Already closed after a worker failure.
      }
    };
  }, [bootAttempt]);

  const retryBoot = useCallback(() => {
    abortRef.current?.abort();
    runIdRef.current += 1;
    const session = sessionRef.current;
    sessionRef.current = null;
    try {
      session?.close();
    } catch {
      // Already closed.
    }
    setEntries([]);
    historyRef.current = [];
    setArtifacts(null);
    setRunError(null);
    setPromptInput("");
    setBusy(false);
    setWorking(null);
    setBootAttempt((value) => value + 1);
  }, []);

  const previewUrl = useMemo(() => {
    if (!artifacts?.preview || typeof URL === "undefined") return null;
    return URL.createObjectURL(new Blob([new Uint8Array(artifacts.preview)], { type: "image/jpeg" }));
  }, [artifacts]);
  useEffect(() => {
    return () => {
      if (previewUrl) URL.revokeObjectURL(previewUrl);
    };
  }, [previewUrl]);

  useEffect(() => {
    const container = chatScrollRef.current;
    if (container) container.scrollTop = container.scrollHeight;
  }, [entries, working, runError]);

  const addEntry = useCallback((entry: NewEntry) => {
    const id = ++entryIdRef.current;
    setEntries((current) => [...current, { ...entry, id } as LabEntry]);
  }, []);

  const markBlenderDown = useCallback((message: string) => {
    const session = sessionRef.current;
    sessionRef.current = null;
    try {
      session?.close();
    } catch {
      // Already closed.
    }
    setBootState("error");
    setBootError(message);
  }, []);

  const handleStop = useCallback(() => {
    abortRef.current?.abort();
    setWorking((current) => (current ? "Stopping…" : current));
  }, []);

  const handleNewAsset = useCallback(async () => {
    if (busy || bootState !== "ready" || !sessionRef.current) return;
    const session = sessionRef.current;
    const runId = ++runIdRef.current;
    setBusy(true);
    setWorking("Clearing the stage…");
    setRunError(null);
    try {
      await resetBlender(session);
      if (runIdRef.current !== runId) return;
      setEntries([]);
      historyRef.current = [];
      setArtifacts(null);
      setPromptInput("");
    } catch (error) {
      if (runIdRef.current !== runId) return;
      if (error instanceof BlenderWorkerError) markBlenderDown(error.message);
      else setRunError(messageOf(error, "Blender could not clear the scene."));
    } finally {
      if (runIdRef.current === runId) {
        setBusy(false);
        setWorking(null);
      }
    }
  }, [bootState, busy, markBlenderDown]);

  async function handleSubmit() {
    if (busy) return;
    const prompt = promptInput.trim();
    if (!prompt) return;
    if (!hasModel) {
      setSettingsOpen(true);
      return;
    }
    if (bootState === "booting") {
      setRunError("Blender is still waking up. Give it a moment, then send again.");
      return;
    }
    if (bootState !== "ready" || !sessionRef.current) {
      setRunError("Blender is not running. Restart Blender to continue.");
      return;
    }

    const session = sessionRef.current;
    const controller = new AbortController();
    const runId = ++runIdRef.current;
    abortRef.current = controller;
    setPromptInput("");
    setRunError(null);
    setBusy(true);
    setWorking("Thinking…");
    addEntry({ kind: "user", text: prompt });
    historyRef.current = [...historyRef.current, { role: "user", content: prompt }];

    let modelTimedOut = false;
    let blenderTimedOut = false;
    const stale = () => runIdRef.current !== runId || controller.signal.aborted || unmountedRef.current;

    async function askModel(messages: LlmMessage[]): Promise<string> {
      modelTimedOut = false;
      const timer = window.setTimeout(() => {
        modelTimedOut = true;
        controller.abort();
      }, LLM_TIMEOUT_MS);
      try {
        return await requestChatCompletion(settings, messages, { signal: controller.signal });
      } finally {
        window.clearTimeout(timer);
      }
    }

    async function guardBlender<T>(operation: Promise<T>): Promise<T> {
      let timer = 0;
      let timedOut = false;
      const timeout = new Promise<never>((_, reject) => {
        timer = window.setTimeout(() => {
          timedOut = true;
          blenderTimedOut = true;
          try {
            session.close();
          } catch {
            // Closing an already finished session is harmless.
          }
          reject(new BlenderTimeoutError());
        }, BLENDER_OPERATION_TIMEOUT_MS);
      });
      try {
        return await Promise.race([operation, timeout]);
      } catch (error) {
        if (error instanceof BlenderTimeoutError || timedOut) throw new BlenderTimeoutError();
        throw error;
      } finally {
        window.clearTimeout(timer);
      }
    }

    try {
      for (let step = 1; step <= MAX_AGENT_STEPS; step += 1) {
        if (stale()) return;
        setWorking(step === 1 ? "Thinking…" : "Reading Blender's result…");
        const messages: LlmMessage[] = [
          { role: "system", content: buildAgentSystemPrompt() },
          ...trimConversation(historyRef.current, 24),
        ];
        const reply = await askModel(messages);
        if (stale()) return;
        addEntry({ kind: "assistant", content: reply });
        historyRef.current = [...historyRef.current, { role: "assistant", content: reply }];

        const code = extractBlenderCode(reply);
        if (!code) return;

        setWorking("Blender is building…");
        const startedAt = performance.now();
        let scriptResult: Awaited<ReturnType<typeof runBlenderScript>>;
        try {
          scriptResult = await guardBlender(runBlenderScript(session, code));
        } catch (error) {
          if (error instanceof BlenderTimeoutError || error instanceof BlenderWorkerError) {
            addEntry({
              kind: "step",
              ok: false,
              durationMs: Math.round(performance.now() - startedAt),
              stdout: "",
              error: messageOf(error, "Blender stopped."),
            });
          }
          throw error;
        }
        if (stale()) return;

        let nextArtifacts: BlenderArtifacts | null = null;
        let exportError: string | undefined;
        if (scriptResult.ok) {
          setWorking("Rendering a preview…");
          try {
            nextArtifacts = await guardBlender(exportScene(session));
            if (stale()) return;
            setArtifacts(nextArtifacts);
          } catch (error) {
            if (error instanceof BlenderTimeoutError || error instanceof BlenderWorkerError) {
              addEntry({
                kind: "step",
                ok: false,
                durationMs: Math.round(performance.now() - startedAt),
                stdout: scriptResult.stdout,
                error: messageOf(error, "Blender stopped while exporting."),
              });
              throw error;
            }
            exportError = messageOf(error, "The export failed.");
          }
        }
        if (stale()) return;

        const durationMs = Math.round(performance.now() - startedAt);
        const ok = scriptResult.ok && !exportError;
        const error = scriptResult.error ?? exportError;
        addEntry({
          kind: "step",
          ok,
          durationMs,
          stdout: scriptResult.stdout,
          error,
          previewError: nextArtifacts?.previewError,
        });
        historyRef.current = [
          ...historyRef.current,
          {
            role: "user",
            content: formatBlenderFeedback({
              step,
              ok,
              stdout: scriptResult.stdout,
              error,
              objects: scriptResult.objects,
              glbBytes: nextArtifacts?.glb.byteLength,
              blendBytes: nextArtifacts?.blend.byteLength,
              previewBytes: nextArtifacts?.preview?.byteLength,
              previewError: nextArtifacts?.previewError,
              durationMs,
            }),
          },
        ];

        if (!ok) continue;
        if (step === MAX_AGENT_STEPS) {
          addEntry({
            kind: "assistant",
            content:
              "I stopped after six steps so this session cannot loop forever. The scene and downloads on screen reflect the last successful step.",
          });
        }
      }
    } catch (error) {
      if (runIdRef.current !== runId || unmountedRef.current) return;
      if (controller.signal.aborted && !modelTimedOut && !blenderTimedOut) return;
      if (error instanceof BlenderWorkerError || error instanceof BlenderTimeoutError) {
        markBlenderDown(messageOf(error, "Blender stopped unexpectedly."));
        return;
      }
      if (modelTimedOut) {
        setRunError(
          `The model took longer than ${Math.round(LLM_TIMEOUT_MS / 1000)} seconds to answer. Try a shorter prompt or a faster model.`,
        );
        return;
      }
      setRunError(messageOf(error, "Something went wrong while generating the asset."));
    } finally {
      if (runIdRef.current === runId) {
        setBusy(false);
        setWorking(null);
        abortRef.current = null;
        if (!unmountedRef.current) composerRef.current?.focus();
      }
    }
  }

  function handleFormSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    void handleSubmit();
  }

  function handleComposerKeyDown(event: KeyboardEvent<HTMLTextAreaElement>) {
    if (event.key !== "Enter" || event.shiftKey || event.nativeEvent.isComposing) return;
    event.preventDefault();
    void handleSubmit();
  }

  function pickExample(example: string) {
    setPromptInput(example);
    setRunError(null);
    composerRef.current?.focus();
  }

  const percent = Math.round(bootProgress.fraction * 100);
  const statusLabel =
    bootState === "booting"
      ? "Booting"
      : bootState === "ready"
        ? busy
          ? "Working"
          : "Ready"
        : bootState === "missing"
          ? "Needs runtime"
          : "Offline";
  const statusDot =
    bootState === "ready" && !busy
      ? "bg-[#aac58f]"
      : bootState === "booting" || busy
        ? "animate-pulse bg-[#e4bd7c]"
        : "bg-[#d78a78]";
  const composerDisabled = busy || bootState !== "ready";
  const placeholder =
    bootState === "booting"
      ? "Blender is waking up…"
      : bootState !== "ready"
        ? "Blender is offline — restart it first"
        : "Describe an asset, or ask for a change…";
  const hasDownloads = Boolean(artifacts);

  return (
    <main
      className="flex h-dvh flex-col overflow-hidden bg-[#0b0f0c] font-sans text-[#f3eee0]"
      data-testid="blender-lab"
    >
      <header className="flex h-16 shrink-0 items-center justify-between gap-3 border-b border-white/8 bg-[#0b0f0c]/95 px-4 sm:px-6">
        <div className="flex min-w-0 items-center gap-2.5">
          <Link
            aria-label="Back to Creaton"
            className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full border border-white/10 text-white/65 transition-colors hover:bg-white/5 hover:text-white focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#e4bd7c]"
            href="/"
          >
            <ArrowLeft aria-hidden="true" size={18} />
          </Link>
          <div className="min-w-0">
            <p className="hidden text-[9px] font-medium tracking-[0.3em] text-[#e9d8b5]/55 uppercase sm:block">
              AI asset studio
            </p>
            <h1
              className="truncate text-[26px] leading-none text-[#fff7e6] sm:text-[30px]"
              style={{ fontFamily: SERIF, letterSpacing: "0.01em" }}
            >
              Blender
            </h1>
          </div>
        </div>
        <div className="flex shrink-0 items-center gap-2">
          <span
            aria-live="polite"
            className="flex h-9 items-center gap-1.5 rounded-full border border-white/8 px-2.5 text-[10px] tracking-[0.08em] text-white/55"
            data-testid="blender-status"
          >
            <span aria-hidden="true" className={`h-1.5 w-1.5 rounded-full ${statusDot}`} />
            {statusLabel}
          </span>
          <button
            aria-label={`Model connection${hasModel ? `: ${settings.model}` : " settings"}`}
            className="flex h-11 max-w-[9.5rem] items-center gap-2 rounded-full border border-white/12 px-3 text-xs text-white/75 transition-colors hover:bg-white/5 hover:text-white focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#e4bd7c] sm:max-w-[16rem]"
            data-testid="blender-model-button"
            onClick={openSettings}
            type="button"
          >
            <Settings2 aria-hidden="true" className="shrink-0" size={14} />
            <span className="hidden max-w-[12rem] truncate sm:inline">
              {hasModel ? settings.model : "Connect model"}
            </span>
            <span className="sm:hidden">Model</span>
          </button>
        </div>
      </header>

      <div className="grid min-h-0 flex-1 grid-cols-1 grid-rows-[minmax(0,38dvh)_minmax(0,1fr)] lg:grid-cols-[minmax(0,1.45fr)_minmax(390px,0.9fr)] lg:grid-rows-1">
        <section
          aria-label="Asset preview"
          className="relative min-h-0 overflow-hidden"
          style={{
            background:
              "radial-gradient(ellipse at 50% 35%, #1b241c 0%, #111610 48%, #090c09 100%)",
          }}
        >
          {bootState === "booting" && !artifacts ? (
            <div className="flex h-full flex-col items-center justify-center px-6 text-center">
              <LoaderCircle aria-hidden="true" className="animate-spin text-[#e4bd7c]" size={22} />
              <p className="mt-4 text-[10px] font-medium tracking-[0.3em] text-[#e9d8b5]/65 uppercase">
                Waking Blender
              </p>
              <p
                className="mt-2 text-2xl leading-tight text-[#fff7e6] sm:text-3xl"
                style={{ fontFamily: SERIF }}
              >
                A studio, in your tab.
              </p>
              <p className="mt-2 text-xs text-white/45">{bootProgress.detail || "Downloading Blender…"}</p>
              <div
                aria-label="Blender startup progress"
                aria-valuemax={100}
                aria-valuemin={0}
                aria-valuenow={percent}
                className="mt-5 h-1 w-48 overflow-hidden rounded-full bg-white/10"
                data-testid="blender-boot-progress"
                role="progressbar"
              >
                <div
                  className="h-full rounded-full bg-[#e4bd7c] transition-[width] duration-300"
                  style={{ width: `${Math.max(4, percent)}%` }}
                />
              </div>
              <p className="mt-2 text-[10px] tracking-[0.1em] text-white/30">{percent}% · first load is about 34 MB</p>
            </div>
          ) : bootState === "missing" ? (
            <div className="flex h-full flex-col items-center justify-center px-6 text-center">
              <p className="text-[10px] font-medium tracking-[0.3em] text-[#e9d8b5]/65 uppercase">
                Runtime check
              </p>
              <p className="mt-2 text-2xl leading-tight text-[#fff7e6]" style={{ fontFamily: SERIF }}>
                Blender is one command away.
              </p>
              <p className="mt-2 max-w-md text-sm leading-6 text-white/55">
                The WebAssembly runtime is not in this checkout yet. Run this in{" "}
                <code className="font-mono text-[#e9d8b5]/80">gameweb</code>, then try again.
              </p>
              <code className="mt-4 rounded-xl border border-white/10 bg-black/25 px-4 py-3 font-mono text-xs text-[#e4bd7c]">
                bun run blender:runtime
              </code>
              <button
                className="mt-5 h-11 rounded-full border border-white/15 px-5 text-sm text-white/75 transition-colors hover:bg-white/5 hover:text-white focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#e4bd7c]"
                onClick={retryBoot}
                type="button"
              >
                Try again
              </button>
            </div>
          ) : bootState === "error" && !artifacts ? (
            <div className="flex h-full flex-col items-center justify-center px-6 text-center">
              <AlertCircle aria-hidden="true" className="text-[#e4bd7c]/85" size={22} />
              <p className="mt-3 text-[10px] font-medium tracking-[0.3em] text-[#e9d8b5]/65 uppercase">
                Blender could not start
              </p>
              <p className="mt-2 max-w-lg text-sm leading-6 text-white/65" data-testid="blender-error">
                {bootError ?? "Blender could not start in this browser."}
              </p>
              <button
                className="mt-5 h-11 rounded-full border border-white/15 px-5 text-sm text-white/75 transition-colors hover:bg-white/5 hover:text-white focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#e4bd7c]"
                onClick={retryBoot}
                type="button"
              >
                Restart Blender
              </button>
              <p className="mt-3 max-w-sm text-[11px] leading-5 text-white/35">
                Restarting opens a fresh Blender and clears this conversation.
              </p>
            </div>
          ) : previewUrl ? (
            <figure className="relative flex h-full w-full items-center justify-center p-5 pb-24 sm:p-8 sm:pb-28">
              <img
                alt="Preview of the asset Blender has built"
                className="max-h-full max-w-full rounded-2xl border border-white/10 object-contain shadow-[0_24px_80px_rgba(0,0,0,0.45)]"
                data-testid="blender-preview"
                src={previewUrl}
              />
              <figcaption className="sr-only">
                Blender Cycles preview of the current scene. The GLB and .blend downloads are available below.
              </figcaption>
            </figure>
          ) : artifacts ? (
            <div className="flex h-full items-center justify-center px-6 pb-20 text-center">
              <div>
                <p className="text-[10px] font-medium tracking-[0.3em] text-[#e9d8b5]/65 uppercase">Almost there</p>
                <p className="mt-2 text-xl text-[#fff7e6]" style={{ fontFamily: SERIF }}>
                  The model is ready; the preview failed.
                </p>
                <p className="mt-2 max-w-sm text-sm leading-6 text-white/50">
                  The GLB and .blend are still available below. {artifacts.previewError ? "The preview renderer reported an error." : ""}
                </p>
              </div>
            </div>
          ) : (
            <div className="flex h-full flex-col items-center justify-center px-6 pb-16 text-center">
              <span
                aria-hidden="true"
                className="flex h-11 w-11 items-center justify-center rounded-full border border-[#e4bd7c]/20 text-[#e4bd7c]/75"
              >
                <Sparkles size={18} />
              </span>
              <p className="mt-4 text-[10px] font-medium tracking-[0.3em] text-[#e9d8b5]/55 uppercase">
                An empty stage
              </p>
              <p className="mt-2 text-2xl leading-tight text-[#fff7e6] sm:text-3xl" style={{ fontFamily: SERIF }}>
                Make something small.
              </p>
              <p className="mt-2 max-w-sm text-sm leading-6 text-white/45">
                Your asset appears here after the agent&apos;s first successful step.
              </p>
            </div>
          )}

          {bootState === "error" && artifacts ? (
            <div className="absolute inset-x-4 top-4 z-10 flex items-start gap-2.5 rounded-2xl border border-[#e4bd7c]/20 bg-[#18130c]/95 px-3.5 py-3 text-xs leading-5 text-[#f1d49e] shadow-xl">
              <AlertCircle aria-hidden="true" className="mt-0.5 shrink-0" size={15} />
              <div className="min-w-0 flex-1">
                <p>{bootError ?? "Blender is offline."}</p>
                <button
                  className="mt-1 min-h-8 text-[11px] underline decoration-[#e4bd7c]/40 underline-offset-4 hover:text-white"
                  onClick={retryBoot}
                  type="button"
                >
                  Restart Blender
                </button>
              </div>
            </div>
          ) : null}

          {hasDownloads ? (
            <div
              className="pointer-events-none absolute inset-x-0 bottom-0 z-10 flex flex-wrap items-end justify-between gap-2 bg-gradient-to-t from-black/80 via-black/35 to-transparent px-3 pt-16 pb-3 sm:px-4 sm:pb-4"
              data-testid="blender-downloads"
            >
              <p className="pointer-events-auto text-[10px] tracking-[0.15em] text-white/45 uppercase">
                Blender output
              </p>
              <div className="pointer-events-auto flex flex-wrap items-center gap-2">
                <button
                  aria-label={`Download GLB (${formatBytes(artifacts?.glb.byteLength ?? 0)})`}
                  className="flex h-11 items-center gap-2 rounded-full bg-[#e4bd7c] px-4 text-xs font-semibold text-[#21190e] transition-colors hover:bg-[#f0d29a] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#f4e5c2]"
                  data-testid="blender-download-glb"
                  onClick={() => {
                    if (artifacts) downloadBytes(artifacts.glb, "blender-asset.glb", "model/gltf-binary");
                  }}
                  type="button"
                >
                  <Download aria-hidden="true" size={14} />
                  GLB
                  <span className="font-normal opacity-65">{formatBytes(artifacts?.glb.byteLength ?? 0)}</span>
                </button>
                <button
                  aria-label={`Download .blend (${formatBytes(artifacts?.blend.byteLength ?? 0)})`}
                  className="flex h-11 items-center gap-2 rounded-full border border-white/15 bg-black/30 px-4 text-xs font-medium text-white/80 backdrop-blur-sm transition-colors hover:bg-black/50 hover:text-white focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#e4bd7c]"
                  data-testid="blender-download-blend"
                  onClick={() => {
                    if (artifacts) downloadBytes(artifacts.blend, "blender-asset.blend", "application/octet-stream");
                  }}
                  type="button"
                >
                  <Download aria-hidden="true" size={14} />
                  .blend
                  <span className="font-normal text-white/45">{formatBytes(artifacts?.blend.byteLength ?? 0)}</span>
                </button>
              </div>
            </div>
          ) : null}
        </section>

        <section
          aria-label="Blender assistant"
          className="flex min-h-0 flex-col border-t border-white/8 bg-[#0d120e] lg:border-t-0 lg:border-l"
        >
          <div className="flex h-14 shrink-0 items-center justify-between border-b border-white/8 px-4">
            <p className="text-[10px] font-medium tracking-[0.28em] text-[#e9d8b5]/55 uppercase">Studio</p>
            <button
              className="flex h-11 items-center gap-1.5 rounded-full px-2.5 text-[11px] text-white/45 transition-colors hover:bg-white/5 hover:text-white/80 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#e4bd7c] disabled:cursor-not-allowed disabled:opacity-30"
              data-testid="blender-new-asset"
              disabled={busy || bootState !== "ready"}
              onClick={() => void handleNewAsset()}
              type="button"
            >
              <RotateCcw aria-hidden="true" size={13} />
              New asset
            </button>
          </div>

          <div
            aria-label="Conversation"
            className="min-h-0 flex-1 space-y-5 overflow-y-auto px-4 py-4 sm:px-5"
            data-testid="blender-thread"
            ref={chatScrollRef}
            role="log"
          >
            {entries.length === 0 ? (
              <div className="flex min-h-full flex-col justify-center py-2" data-testid="blender-welcome">
                <p className="text-[10px] font-medium tracking-[0.3em] text-[#e9d8b5]/55 uppercase">
                  A quiet studio
                </p>
                <p
                  className="mt-2 max-w-sm text-2xl leading-tight text-[#fff7e6] sm:text-[28px]"
                  style={{ fontFamily: SERIF }}
                >
                  What should we make?
                </p>
                <p className="mt-3 max-w-md text-sm leading-6 text-white/55">
                  Blender 5.3 runs in this tab. Describe a prop, a character or a small scene; the
                  agent builds it in steps and hands you the GLB and .blend.
                </p>
                {!hasModel ? (
                  <button
                    className="mt-4 h-11 w-fit rounded-full bg-[#e4bd7c] px-4 text-xs font-semibold text-[#21190e] transition-colors hover:bg-[#f0d29a] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#f4e5c2]"
                    onClick={openSettings}
                    type="button"
                  >
                    Connect a model to begin
                  </button>
                ) : (
                  <p className="mt-3 text-[11px] leading-5 text-[#aac58f]/70">
                    Connected model: <span className="font-mono">{settings.model}</span>
                  </p>
                )}
                <p className="mt-6 text-[10px] font-medium tracking-[0.22em] text-[#e9d8b5]/45 uppercase">
                  Try one
                </p>
                <div className="mt-2 flex flex-col gap-2">
                  {EXAMPLE_PROMPTS.map((example, index) => (
                    <button
                      className="min-h-11 rounded-xl border border-white/8 bg-white/[0.025] px-3 py-2 text-left text-xs leading-5 text-white/60 transition-colors hover:border-white/15 hover:bg-white/[0.05] hover:text-white/85 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#e4bd7c]"
                      data-testid={`blender-example-${index}`}
                      key={example}
                      onClick={() => pickExample(example)}
                      type="button"
                    >
                      {example}
                    </button>
                  ))}
                </div>
              </div>
            ) : (
              entries.map((entry) => {
                if (entry.kind === "user") {
                  return (
                    <div className="flex justify-end" key={entry.id}>
                      <p className="max-w-[88%] rounded-2xl rounded-br-md border border-[#e4bd7c]/15 bg-[#e4bd7c]/[0.085] px-3.5 py-2.5 text-sm leading-6 whitespace-pre-wrap text-[#f7eedc]">
                        {entry.text}
                      </p>
                    </div>
                  );
                }
                if (entry.kind === "assistant") {
                  return (
                    <AssistantContent
                      key={entry.id}
                      segments={splitAssistantMessage(entry.content)}
                    />
                  );
                }
                return <PhasePill entry={entry} key={entry.id} />;
              })
            )}
            {working ? (
              <div
                aria-live="polite"
                className="flex items-center gap-2 pt-1 text-[11px] text-white/45"
                role="status"
              >
                <LoaderCircle aria-hidden="true" className="animate-spin text-[#e4bd7c]/80" size={13} />
                {working}
              </div>
            ) : null}
          </div>

          {runError ? (
            <div
              className="mx-4 mb-2 flex items-start gap-2.5 rounded-xl border border-[#e4bd7c]/25 bg-[#e4bd7c]/[0.08] px-3 py-2.5 text-xs leading-5 text-[#f0d19a] sm:mx-5"
              data-testid="blender-error-banner"
              role="alert"
            >
              <AlertCircle aria-hidden="true" className="mt-0.5 shrink-0" size={14} />
              <p className="min-w-0 flex-1">{runError}</p>
              <button
                aria-label="Dismiss message"
                className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-[#f0d19a]/60 transition-colors hover:bg-white/5 hover:text-white focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#e4bd7c]"
                onClick={() => setRunError(null)}
                type="button"
              >
                <X aria-hidden="true" size={13} />
              </button>
            </div>
          ) : null}

          <form
            aria-busy={busy}
            className="shrink-0 border-t border-white/8 bg-[#0b0f0c] px-4 pt-3 pb-3 sm:px-5"
            onSubmit={handleFormSubmit}
          >
            <label className="sr-only" htmlFor="blender-prompt">
              Describe the asset or change you want
            </label>
            <div className="flex items-end gap-2">
              <textarea
                className="min-h-[52px] flex-1 resize-none rounded-2xl border border-white/10 bg-[#080b08] px-3.5 py-3 text-sm leading-5 text-[#f6f0e2] outline-none placeholder:text-white/25 focus:border-[#e4bd7c]/55 disabled:cursor-not-allowed disabled:opacity-45"
                data-testid="blender-prompt"
                disabled={composerDisabled}
                id="blender-prompt"
                maxLength={4000}
                onChange={(event) => setPromptInput(event.target.value)}
                onKeyDown={handleComposerKeyDown}
                placeholder={placeholder}
                ref={composerRef}
                rows={2}
                value={promptInput}
              />
              {busy ? (
                <button
                  aria-label="Stop generating"
                  className="flex h-11 shrink-0 items-center gap-1.5 rounded-full border border-[#e4bd7c]/30 px-3.5 text-xs text-[#f0d19a] transition-colors hover:bg-[#e4bd7c]/10 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#e4bd7c]"
                  data-testid="blender-stop"
                  onClick={handleStop}
                  type="button"
                >
                  <Square aria-hidden="true" className="fill-current" size={11} />
                  Stop
                </button>
              ) : (
                <button
                  aria-label="Send prompt"
                  className="flex h-11 shrink-0 items-center gap-1.5 rounded-full bg-[#e4bd7c] px-4 text-xs font-semibold text-[#21190e] transition-colors hover:bg-[#f0d29a] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#f4e5c2] disabled:cursor-not-allowed disabled:opacity-35"
                  data-testid="blender-send"
                  disabled={!promptInput.trim() || bootState !== "ready"}
                  type="submit"
                >
                  <Send aria-hidden="true" size={13} />
                  Send
                </button>
              )}
            </div>
            <div className="mt-2 flex items-center justify-between gap-3 text-[10px] leading-4 text-white/30">
              <span className="hidden sm:inline">Enter sends · Shift+Enter for a new line</span>
              <span className="sm:hidden">One step at a time.</span>
              <span className="text-right">
                <a
                  className="underline decoration-white/15 underline-offset-2 transition-colors hover:text-white/60"
                  href="https://github.com/knervous/blender-wasm"
                  rel="noreferrer"
                  target="_blank"
                >
                  Blender 5.3 · GPL-3.0-or-later · source
                </a>
              </span>
            </div>
          </form>
        </section>
      </div>

      <ModelSheet
        onClose={closeSettings}
        onForget={handleForgetSettings}
        onSave={handleSaveSettings}
        open={settingsOpen}
        settings={settings}
      />
    </main>
  );
}
