import { useEffect, useId, useRef, useState, type FormEvent } from "react";
import { ArrowLeft, ArrowRight, Check, Copy, House, Mail, Users } from "lucide-react";
import {
  DEFAULT_TOWN_CREST,
  DEFAULT_TOWN_ROLE,
  TOWN_CRESTS,
  TOWN_NAME_MAX,
  TOWN_RESIDENTS,
  TOWN_ROLE_ORDER,
  TOWN_ROLES,
  normalizeTownName,
  townFoundingDraft,
  validateTownName,
  type TownCrestId,
  type TownRoleId,
} from "./town-data";
import { RoleGlyph, TOWN_SERIF, TownMark } from "./town-chrome";
import { writeClipboard } from "./town-clipboard";
import { PRIMARY_BUTTON, SECONDARY_BUTTON, Sheet } from "./TownSheet";

const FIELD_LABEL =
  "text-[10px] font-medium tracking-[0.22em] text-[#76806b] uppercase";

/**
 * Local design preview of founding a town. No name, mark, role or invitation
 * leaves the browser: the town core will own creation, residency and invites.
 */
export function TownFounding({ onClose }: { onClose: () => void }) {
  const [step, setStep] = useState<"compose" | "preview">("compose");
  const [name, setName] = useState("");
  const [crestId, setCrestId] = useState<TownCrestId>(DEFAULT_TOWN_CREST);
  const [roleId, setRoleId] = useState<TownRoleId>(DEFAULT_TOWN_ROLE);
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);

  const nameId = useId();
  const noteId = useId();
  const nameRef = useRef<HTMLInputElement>(null);
  const previewDoneRef = useRef<HTMLButtonElement>(null);
  const returningToEdit = useRef(false);
  const copyTimerRef = useRef<number | null>(null);

  const draft = townFoundingDraft(name, crestId, roleId);
  const founder = TOWN_RESIDENTS.find((resident) => resident.isYou)?.name ?? "You";
  const nameLength = normalizeTownName(name).length;

  useEffect(() => {
    if (step === "preview") {
      previewDoneRef.current?.focus({ preventScroll: true });
    } else if (returningToEdit.current) {
      returningToEdit.current = false;
      nameRef.current?.focus({ preventScroll: true });
    }
  }, [step]);

  useEffect(() => {
    return () => {
      if (copyTimerRef.current) window.clearTimeout(copyTimerRef.current);
    };
  }, []);

  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const nextError = validateTownName(name);
    if (nextError) {
      setError(nextError);
      nameRef.current?.focus();
      return;
    }
    setError(null);
    setName(normalizeTownName(name));
    setCopied(false);
    setStep("preview");
  };

  const edit = () => {
    returningToEdit.current = true;
    setCopied(false);
    setStep("compose");
  };

  const copyCode = () => {
    void (async () => {
      const ok = await writeClipboard(draft.inviteCode);
      if (!ok) return;
      setCopied(true);
      if (copyTimerRef.current) window.clearTimeout(copyTimerRef.current);
      copyTimerRef.current = window.setTimeout(() => setCopied(false), 1_800);
    })();
  };

  return (
    <Sheet
      description={
        step === "compose"
          ? "Every town begins with one person, one plot and a first invitation. Name yours and choose its mark."
          : "This is what your first neighbour would see. Keep it, or go back and change the details."
      }
      eyebrow={step === "compose" ? "Founding" : "Founding preview"}
      onClose={onClose}
      testId="town-founding"
      title={step === "compose" ? "Found a town" : "The first invitation"}
    >
      {step === "compose" ? (
        <form className="mt-5" data-testid="town-founding-form" noValidate onSubmit={submit}>
          <label className={FIELD_LABEL} htmlFor={nameId}>
            Town name
          </label>
          <input
            aria-describedby={noteId}
            aria-invalid={error ? true : undefined}
            autoComplete="off"
            className="mt-2 h-14 w-full rounded-[18px] border border-[#cdbfa2] bg-[#fdf8ed] px-4 text-[27px] leading-none text-[#20372a] placeholder:text-[#b0a58f] focus:border-[#6b7d5c] focus:ring-2 focus:ring-[#d9c89f] focus:outline-none"
            data-testid="town-found-name"
            id={nameId}
            maxLength={TOWN_NAME_MAX}
            name="town-name"
            onChange={(event) => {
              setName(event.target.value);
              if (error) setError(null);
            }}
            placeholder="e.g. Alderwick"
            ref={nameRef}
            style={{ fontFamily: TOWN_SERIF }}
            type="text"
            value={name}
          />
          <div className="mt-1.5 flex items-start justify-between gap-3">
            <p
              className={`min-h-4 text-[11px] leading-4 ${error ? "text-[#a0523b]" : "text-[#8b8778]"}`}
              data-testid="town-founding-error"
              id={noteId}
              role={error ? "alert" : undefined}
            >
              {error ?? "You can change it at any time."}
            </p>
            <span className="shrink-0 text-[10px] leading-4 tabular-nums text-[#9b957f]">
              {nameLength}/{TOWN_NAME_MAX}
            </span>
          </div>

          <fieldset className="mt-5">
            <legend className={FIELD_LABEL}>Town mark</legend>
            <div className="mt-2 grid grid-cols-3 gap-2">
              {TOWN_CRESTS.map((crest) => {
                const selected = crest.id === crestId;
                return (
                  <button
                    aria-pressed={selected}
                    className={`relative rounded-[18px] border p-2.5 text-left transition-[border-color,background-color] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#243a2d] ${
                      selected
                        ? "border-[#7e8f70] shadow-[0_8px_22px_rgba(36,49,40,0.08)]"
                        : "border-[#d8c9af] bg-[#fbf5e9] hover:border-[#b9ab91] hover:bg-[#fff9ee]"
                    }`}
                    data-testid={`town-crest-${crest.id}`}
                    key={crest.id}
                    onClick={() => setCrestId(crest.id)}
                    style={selected ? { backgroundColor: crest.soft } : undefined}
                    type="button"
                  >
                    {selected ? (
                      <span className="absolute top-2 right-2 flex h-5 w-5 items-center justify-center rounded-full bg-[#243a2d] text-[#fbf3e3]">
                        <Check aria-hidden="true" size={11} strokeWidth={3} />
                      </span>
                    ) : null}
                    <TownMark background={crest.color} className="h-8 w-8" />
                    <span className="mt-2 block text-[11px] leading-4 font-medium text-[#2d3e31]">
                      {crest.name}
                    </span>
                  </button>
                );
              })}
            </div>
            <p className="mt-2 text-[11px] leading-5 text-[#817b6d]">{draft.crest.note}</p>
          </fieldset>

          <fieldset className="mt-5">
            <legend className={FIELD_LABEL}>Start as</legend>
            <div className="mt-2 grid grid-cols-3 gap-2">
              {TOWN_ROLE_ORDER.map((id) => {
                const role = TOWN_ROLES[id];
                const selected = id === roleId;
                return (
                  <button
                    aria-pressed={selected}
                    className={`rounded-[18px] border p-3 text-left transition-[border-color,background-color] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#243a2d] ${
                      selected
                        ? "shadow-[0_8px_22px_rgba(36,49,40,0.08)]"
                        : "border-[#d8c9af] bg-[#fbf5e9] hover:border-[#b9ab91] hover:bg-[#fff9ee]"
                    }`}
                    data-testid={`town-found-role-${id}`}
                    key={id}
                    onClick={() => setRoleId(id)}
                    style={selected ? { backgroundColor: role.accentSoft, borderColor: role.accent } : undefined}
                    type="button"
                  >
                    <span
                      className="flex h-8 w-8 items-center justify-center rounded-full"
                      style={{ backgroundColor: role.accent, color: "#fbf3e3" }}
                    >
                      <RoleGlyph roleId={id} size={15} />
                    </span>
                    <span className="mt-2 block text-[12px] leading-4 font-medium text-[#2d3e31]">
                      {role.name}
                    </span>
                  </button>
                );
              })}
            </div>
            <p className="mt-2 text-[11px] leading-5 text-[#817b6d]">{draft.role.description}</p>
            <p className="mt-1 text-[10px] leading-4 text-[#9b927f]">
              Roles can change whenever the town needs something else.
            </p>
          </fieldset>

          <button
            className={`${PRIMARY_BUTTON} mt-5`}
            data-testid="town-found-submit"
            type="submit"
          >
            Preview the first invitation
            <ArrowRight aria-hidden="true" size={16} />
          </button>
          <p className="mt-3 text-center text-[10px] leading-4 text-[#8b8778]">
            Design preview. Founding is not connected to a host yet.
          </p>
        </form>
      ) : (
        <div className="mt-5" data-testid="town-found-preview">
          <div className="relative overflow-hidden rounded-[24px] bg-[#223a2d] px-5 py-5 text-[#f8efdd] shadow-[0_18px_45px_rgba(22,35,27,0.18)]">
            <div
              aria-hidden="true"
              className="pointer-events-none absolute -top-16 -right-12 h-44 w-44 rounded-full border border-[#e7c989]/20"
            />
            <div
              aria-hidden="true"
              className="pointer-events-none absolute -right-2 -bottom-20 h-44 w-44 rounded-full border border-[#e7c989]/10"
            />
            <div className="relative flex items-center gap-2">
              <TownMark background={draft.crest.color} className="h-8 w-8" />
              <span className="text-[10px] font-medium tracking-[0.28em] text-[#e7c989] uppercase">
                You&apos;re invited
              </span>
            </div>
            <p
              className="relative mt-5 max-w-[18rem] text-[32px] leading-[1.04] break-words text-[#fff8e7]"
              data-testid="town-found-preview-name"
              style={{ fontFamily: TOWN_SERIF }}
            >
              {draft.name}
            </p>
            <p className="relative mt-3 max-w-[20rem] text-[13px] leading-5 text-[#f8efdd]/70">
              A new town on the ridge needs its first neighbour. Bring whatever you&apos;re good at — growing
              things, building things, or seeing what a street could feel like. There&apos;s room for all of it.
            </p>
            <p className="relative mt-4 text-[11px] text-[#e7c989]/90">
              From {founder}, founder · {draft.role.name}
            </p>
          </div>

          <div className="mt-4 rounded-[20px] border border-[#d8c9af] bg-[#fdf8ed] p-3.5">
            <div className="flex items-center justify-between gap-3">
              <div className="min-w-0">
                <p className="text-[9px] font-medium tracking-[0.2em] text-[#7a8172] uppercase">
                  First invitation code
                </p>
                <p
                  className="mt-1 font-mono text-sm leading-5 font-medium tracking-[0.08em] break-all text-[#243128] select-all"
                  data-testid="town-found-invite-code"
                >
                  {draft.inviteCode}
                </p>
              </div>
              <button
                aria-live="polite"
                className="flex h-11 shrink-0 items-center gap-2 rounded-full bg-[#243a2d] px-3.5 text-xs font-medium text-[#fbf3e3] transition-colors hover:bg-[#30493a] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#243a2d]"
                data-testid="town-found-copy"
                onClick={copyCode}
                type="button"
              >
                {copied ? (
                  <Check aria-hidden="true" size={14} strokeWidth={2.5} />
                ) : (
                  <Copy aria-hidden="true" size={14} />
                )}
                {copied ? "Copied" : "Copy"}
              </button>
            </div>
            <p className="mt-2 text-[10px] leading-4 text-[#8b8778]">
              Preview code only — nothing has been sent or created.
            </p>
          </div>

          <div className="mt-5">
            <p className="text-[10px] font-medium tracking-[0.24em] text-[#76806b] uppercase">
              How it begins
            </p>
            <ul className="mt-2 space-y-2.5">
              {[
                { icon: House, text: "You plant the first plot on the ridge." },
                { icon: Mail, text: "You send this invitation to your first neighbours." },
                { icon: Users, text: "Everyone chooses a role and the town starts to work." },
              ].map((item) => {
                const Icon = item.icon;
                return (
                  <li
                    className="flex items-start gap-2.5 text-[13px] leading-5 text-[#5d695b]"
                    key={item.text}
                  >
                    <span className="mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-[#eadfc9] text-[#5c6c50]">
                      <Icon aria-hidden="true" size={13} />
                    </span>
                    {item.text}
                  </li>
                );
              })}
            </ul>
          </div>

          <button
            className={`${SECONDARY_BUTTON} mt-5`}
            data-testid="town-found-edit"
            onClick={edit}
            type="button"
          >
            <ArrowLeft aria-hidden="true" size={16} />
            Edit the details
          </button>
          <button
            className={`${PRIMARY_BUTTON} mt-2.5`}
            data-testid="town-found-done"
            onClick={onClose}
            ref={previewDoneRef}
            type="button"
          >
            Back to Alderwick
          </button>
          <p className="mt-3 text-center text-[10px] leading-4 text-[#8b8778]">
            Preview only — no town or invitation has been created.
          </p>
        </div>
      )}
    </Sheet>
  );
}
