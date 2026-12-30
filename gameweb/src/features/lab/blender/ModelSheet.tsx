import { useEffect, useId, useRef, useState } from "react";
import { Eye, EyeOff, KeyRound, X } from "lucide-react";
import {
  EMPTY_LLM_SETTINGS,
  chatCompletionsUrl,
  llmSettingsProblem,
  type LlmSettings,
} from "./llm";

interface ModelSheetProps {
  open: boolean;
  settings: LlmSettings;
  onClose: () => void;
  onSave: (settings: LlmSettings) => void;
  onForget: () => void;
}

const SERIF = '"Iowan Old Style", "Palatino Linotype", Palatino, Georgia, serif';

/**
 * Bring-your-own-model sheet. The key is deliberately kept out of every
 * Creaton request; this card is the only place it is edited.
 */
export function ModelSheet({ open, settings, onClose, onSave, onForget }: ModelSheetProps) {
  const [draft, setDraft] = useState<LlmSettings>({ ...settings });
  const [showKey, setShowKey] = useState(false);
  const [touched, setTouched] = useState(false);
  const urlRef = useRef<HTMLInputElement>(null);
  const sheetRef = useRef<HTMLDivElement>(null);
  const titleId = useId();
  const urlId = useId();
  const modelId = useId();
  const keyId = useId();
  const rememberId = useId();
  const noteId = useId();

  useEffect(() => {
    if (!open) return;
    setDraft({ ...settings });
    setShowKey(false);
    setTouched(false);
  }, [open, settings]);

  useEffect(() => {
    if (!open) return;
    const previous = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const timer = window.setTimeout(() => urlRef.current?.focus(), 30);
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        onClose();
        return;
      }
      if (event.key !== "Tab") return;
      const sheet = sheetRef.current;
      if (!sheet) return;
      const focusable = Array.from(
        sheet.querySelectorAll(
          'button:not([disabled]), input:not([disabled]), textarea:not([disabled]), select:not([disabled]), a[href]',
        ),
      ).filter((element) => element.getClientRects().length > 0) as unknown as Array<{ focus: () => void }>;
      if (focusable.length === 0) return;
      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      const active = document.activeElement;
      if (event.shiftKey && (active === first || !sheet.contains(active))) {
        event.preventDefault();
        last?.focus();
      } else if (!event.shiftKey && (active === last || !sheet.contains(active))) {
        event.preventDefault();
        first?.focus();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener("keydown", onKeyDown);
      previous?.focus();
    };
  }, [open, onClose]);

  if (!open) return null;

  const problem = llmSettingsProblem(draft);
  let endpoint = "";
  try {
    endpoint = chatCompletionsUrl(draft.baseUrl);
  } catch {
    endpoint = "";
  }
  const hasSaved = Boolean(settings.baseUrl || settings.model || settings.apiKey);
  const set = (patch: Partial<LlmSettings>) => {
    setTouched(true);
    setDraft((current) => ({ ...current, ...patch }));
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4 backdrop-blur-sm"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
      role="presentation"
    >
      <div
        aria-describedby={noteId}
        aria-labelledby={titleId}
        aria-modal="true"
        className="max-h-[calc(100dvh-2rem)] w-full max-w-lg overflow-y-auto rounded-[24px] border border-[#e7d8b8]/15 bg-[#111710] p-5 text-[#f3eee0] shadow-[0_30px_100px_rgba(0,0,0,0.65)] sm:p-6"
        data-testid="blender-model-sheet"
        ref={sheetRef}
        role="dialog"
      >
        <div className="flex items-start justify-between gap-4">
          <div>
            <p className="text-[10px] font-medium tracking-[0.3em] text-[#e9d8b5]/65 uppercase">
              Model connection
            </p>
            <h2
              className="mt-1.5 text-2xl leading-tight tracking-[0.01em] text-[#fff7e6]"
              id={titleId}
              style={{ fontFamily: SERIF, letterSpacing: "0.01em" }}
            >
              Bring your model
            </h2>
          </div>
          <button
            aria-label="Close model settings"
            className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full border border-white/10 text-white/65 transition-colors hover:bg-white/5 hover:text-white focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#e4bd7c]"
            onClick={onClose}
            type="button"
          >
            <X aria-hidden="true" size={18} />
          </button>
        </div>

        <p className="mt-3 text-sm leading-6 text-white/60" id={noteId}>
          Use an OpenAI-compatible chat model. The key stays in this browser and is sent only to the
          URL you enter — never through Creaton. Your prompt and Blender results go to that provider too.
        </p>

        <form
          className="mt-5 space-y-4"
          onSubmit={(event) => {
            event.preventDefault();
            setTouched(true);
            if (problem) return;
            onSave({ ...draft, baseUrl: draft.baseUrl.trim(), model: draft.model.trim(), apiKey: draft.apiKey.trim() });
          }}
        >
          <div>
            <label className="text-xs font-medium tracking-[0.08em] text-[#e9dcc0]/85" htmlFor={urlId}>
              Model URL
            </label>
            <input
              aria-describedby={`${urlId}-hint`}
              autoComplete="off"
              className="mt-1.5 h-11 w-full rounded-xl border border-white/12 bg-[#090d09] px-3 text-sm text-[#f7f1e2] outline-none placeholder:text-white/25 focus:border-[#e4bd7c]/65"
              data-testid="blender-model-url"
              id={urlId}
              inputMode="url"
              onChange={(event) => set({ baseUrl: event.target.value })}
              placeholder="https://api.openai.com/v1"
              ref={urlRef}
              spellCheck={false}
              type="url"
              value={draft.baseUrl}
            />
            <p className="mt-1.5 text-[11px] leading-5 text-white/40" id={`${urlId}-hint`}>
              A base URL or a full <code className="font-mono">/chat/completions</code> URL. Local
              servers usually use <code className="font-mono">http://localhost:11434/v1</code>.
            </p>
            {endpoint ? (
              <p className="mt-1 text-[11px] break-all text-[#e4bd7c]/65" data-testid="blender-endpoint-preview">
                Requests go to {endpoint}
              </p>
            ) : null}
          </div>

          <div className="grid gap-4 sm:grid-cols-2">
            <div>
              <label className="text-xs font-medium tracking-[0.08em] text-[#e9dcc0]/85" htmlFor={modelId}>
                Model
              </label>
              <input
                autoComplete="off"
                className="mt-1.5 h-11 w-full rounded-xl border border-white/12 bg-[#090d09] px-3 text-sm text-[#f7f1e2] outline-none placeholder:text-white/25 focus:border-[#e4bd7c]/65"
                data-testid="blender-model-name"
                id={modelId}
                onChange={(event) => set({ model: event.target.value })}
                placeholder="The provider's model ID"
                spellCheck={false}
                type="text"
                value={draft.model}
              />
            </div>
            <div>
              <label className="flex items-center gap-1.5 text-xs font-medium tracking-[0.08em] text-[#e9dcc0]/85" htmlFor={keyId}>
                <KeyRound aria-hidden="true" size={12} />
                API key
              </label>
              <div className="relative mt-1.5">
                <input
                  autoComplete="off"
                  className="h-11 w-full rounded-xl border border-white/12 bg-[#090d09] pr-11 pl-3 text-sm text-[#f7f1e2] outline-none placeholder:text-white/25 focus:border-[#e4bd7c]/65"
                  data-testid="blender-api-key"
                  id={keyId}
                  onChange={(event) => set({ apiKey: event.target.value })}
                  placeholder="Optional for local models"
                  spellCheck={false}
                  type={showKey ? "text" : "password"}
                  value={draft.apiKey}
                />
                <button
                  aria-label={showKey ? "Hide API key" : "Show API key"}
                  className="absolute inset-y-0 right-0 flex w-11 items-center justify-center rounded-r-xl text-white/45 transition-colors hover:text-white focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-[-3px] focus-visible:outline-[#e4bd7c]"
                  onClick={() => setShowKey((visible) => !visible)}
                  type="button"
                >
                  {showKey ? <EyeOff aria-hidden="true" size={16} /> : <Eye aria-hidden="true" size={16} />}
                </button>
              </div>
            </div>
          </div>

          <label className="flex cursor-pointer items-start gap-2.5 text-xs leading-5 text-white/60" htmlFor={rememberId}>
            <input
              checked={draft.rememberKey}
              className="mt-1 h-4 w-4 shrink-0 accent-[#e4bd7c]"
              data-testid="blender-remember-key"
              id={rememberId}
              onChange={(event) => set({ rememberKey: event.target.checked })}
              type="checkbox"
            />
            <span>
              Remember the key in this browser
              <span className="block text-white/35">
                Stored in localStorage. Anyone using this browser profile can read it; use a scoped key.
              </span>
            </span>
          </label>

          {touched && problem ? (
            <p className="text-xs leading-5 text-[#f0c78a]" role="alert">
              {problem}
            </p>
          ) : null}

          <div className="flex flex-wrap items-center gap-2 pt-1">
            <button
              className="mr-auto min-h-11 rounded-full px-2 text-xs text-white/45 underline decoration-white/20 underline-offset-4 transition-colors hover:text-white/75 disabled:cursor-not-allowed disabled:opacity-30"
              disabled={!hasSaved}
              onClick={() => {
                onForget();
                setDraft({ ...EMPTY_LLM_SETTINGS });
                setTouched(false);
              }}
              type="button"
            >
              Forget stored details
            </button>
            <button
              className="h-11 rounded-full border border-white/12 px-4 text-sm text-white/70 transition-colors hover:bg-white/5 hover:text-white focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#e4bd7c]"
              onClick={onClose}
              type="button"
            >
              Cancel
            </button>
            <button
              className="h-11 rounded-full bg-[#e4bd7c] px-5 text-sm font-semibold text-[#21190e] transition-colors hover:bg-[#f0d29a] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#f4e5c2] disabled:cursor-not-allowed disabled:opacity-40"
              data-testid="blender-save-settings"
              disabled={Boolean(problem)}
              type="submit"
            >
              Save model
            </button>
          </div>
        </form>

        <p className="mt-4 border-t border-white/8 pt-3 text-[11px] leading-5 text-white/35">
          Needs an OpenAI-compatible <code className="font-mono">chat/completions</code> endpoint and a
          model that can write Python. Some providers block browser requests (CORS); if that happens,
          use a local model or ask the provider for a browser-allowed key. Use https for anything that
          is not on localhost.
        </p>
      </div>
    </div>
  );
}
