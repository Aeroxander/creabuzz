import { useEffect, useId, useRef, type ReactNode } from "react";
import { Check, ChevronRight, Copy, House, Sprout, UserPlus, Users, X } from "lucide-react";
import {
  TOWN,
  TOWN_PROJECTS,
  TOWN_RESIDENTS,
  TOWN_ROLE_ORDER,
  TOWN_ROLES,
  onlineResidents,
  type TownResident,
  type TownRoleId,
} from "./town-data";
import { ResidentAvatar, RoleGlyph, TOWN_SERIF, TownMark } from "./town-chrome";

export type TownPanelId = "town" | "people" | "roles" | "invite";

const PRIMARY_BUTTON =
  "flex h-12 w-full items-center justify-center gap-2 rounded-full bg-[#243a2d] px-5 text-sm font-medium text-[#fbf3e3] transition-colors hover:bg-[#30493a] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#243a2d]";

const SECONDARY_BUTTON =
  "flex h-12 w-full items-center justify-center gap-2 rounded-full border border-[#cbbd9f] bg-transparent px-5 text-sm font-medium text-[#334334] transition-colors hover:border-[#9f9277] hover:bg-[#fff8ec] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#243a2d]";

/** A small, focus-trapped cream sheet. On phones it rises from the bottom. */
function Sheet({
  eyebrow,
  title,
  description,
  onClose,
  children,
}: {
  eyebrow: string;
  title: string;
  description?: string;
  onClose: () => void;
  children: ReactNode;
}) {
  const titleId = useId();
  const sheetRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const previous = document.activeElement as unknown as { focus?: () => void } | null;
    const sheet = sheetRef.current;
    sheet?.focus({ preventScroll: true });
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        onClose();
        return;
      }
      if (event.key !== "Tab" || !sheet) return;
      const focusable = Array.from(
        sheet.querySelectorAll(
          'button:not([disabled]), a[href], input:not([disabled]), textarea:not([disabled]), select:not([disabled])',
        ),
      ).filter((element) => element.getClientRects().length > 0) as unknown as Array<{ focus: () => void }>;
      if (focusable.length === 0) return;
      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      const active = document.activeElement;
      if (event.shiftKey && (active === first || active === sheet || !sheet.contains(active))) {
        event.preventDefault();
        last?.focus();
      } else if (!event.shiftKey && active === last) {
        event.preventDefault();
        first?.focus();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      previous?.focus?.();
    };
  }, [onClose]);

  return (
    <div className="fixed inset-0 z-50">
      <div
        aria-hidden="true"
        className="absolute inset-0 bg-[#07100b]/55 backdrop-blur-[3px]"
        onClick={onClose}
      />
      <div
        aria-labelledby={titleId}
        aria-modal="true"
        className="absolute inset-x-0 bottom-0 flex max-h-[90dvh] flex-col overflow-hidden rounded-t-[28px] border border-[#fff8ec]/70 bg-[#f7eedc] text-[#243128] shadow-[0_32px_90px_rgba(0,0,0,0.4)] outline-none sm:inset-x-auto sm:top-4 sm:right-4 sm:bottom-4 sm:max-h-none sm:w-[432px] sm:rounded-[28px]"
        ref={sheetRef}
        role="dialog"
        tabIndex={-1}
      >
        <button
          aria-label="Close panel"
          className="absolute top-3 right-3 z-10 flex h-11 w-11 items-center justify-center rounded-full text-[#737767] transition-colors hover:bg-[#243128]/8 hover:text-[#243128] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#243128]"
          data-testid="town-close-panel"
          onClick={onClose}
          type="button"
        >
          <X aria-hidden="true" size={18} />
        </button>
        <div className="min-h-0 flex-1 overflow-y-auto px-5 pt-5 pb-6 sm:px-7 sm:pt-7 sm:pb-7">
          <header className="pr-11">
            <p className="text-[10px] font-medium tracking-[0.28em] text-[#76806b] uppercase">{eyebrow}</p>
            <h2
              className="mt-2 text-[34px] leading-[1.02] text-[#20372a] sm:text-[38px]"
              id={titleId}
              style={{ fontFamily: TOWN_SERIF }}
            >
              {title}
            </h2>
            {description ? (
              <p className="mt-2.5 max-w-[32rem] text-[13px] leading-6 text-[#63705f]">{description}</p>
            ) : null}
          </header>
          {children}
        </div>
      </div>
    </div>
  );
}

function Stats({
  items,
}: {
  items: ReadonlyArray<{ label: string; value: number | string }>;
}) {
  return (
    <dl className="mt-5 grid grid-cols-3 divide-x divide-[#d8c9af] border-y border-[#d8c9af] py-3">
      {items.map((item, index) => (
        <div
          className={`flex flex-col-reverse ${index === 0 ? "pr-2" : index === 2 ? "pl-4" : "px-4"}`}
          key={item.label}
        >
          <dt className="mt-0.5 text-[9px] font-medium tracking-[0.18em] text-[#7a8172] uppercase">
            {item.label}
          </dt>
          <dd
            className="text-[27px] leading-none text-[#20372a]"
            style={{ fontFamily: TOWN_SERIF }}
          >
            {item.value}
          </dd>
        </div>
      ))}
    </dl>
  );
}

function SectionLabel({ children }: { children: ReactNode }) {
  return (
    <p className="text-[10px] font-medium tracking-[0.24em] text-[#76806b] uppercase">{children}</p>
  );
}

function ProjectTag({ label, tone }: { label: string; tone: "open" | "working" | "warm" }) {
  const classes =
    tone === "open"
      ? "bg-[#dfe8d4] text-[#4f6b45]"
      : tone === "working"
        ? "bg-[#f0dccf] text-[#8a4e34]"
        : "bg-[#f4e3bd] text-[#7d5a26]";
  return (
    <span
      className={`shrink-0 rounded-full px-2.5 py-1 text-[9px] font-medium tracking-[0.08em] uppercase ${classes}`}
    >
      {label}
    </span>
  );
}

function TownInformation({
  residents,
  onClose,
  onOpenPanel,
}: {
  residents: readonly TownResident[];
  onClose: () => void;
  onOpenPanel: (panel: TownPanelId) => void;
}) {
  return (
    <Sheet
      description={`${TOWN.tagline}. Founded by ${TOWN.founder}; shaped by everyone who lives here.`}
      eyebrow="Town"
      onClose={onClose}
      title={TOWN.name}
    >
      <Stats
        items={[
          { label: "residents", value: residents.length },
          { label: "open plots", value: TOWN.openPlots },
          { label: "here now", value: onlineResidents(residents).length },
        ]}
      />

      <div className="mt-6">
        <SectionLabel>Around town</SectionLabel>
        <div className="mt-1 divide-y divide-[#d8c9af]">
          {TOWN_PROJECTS.map((project) => (
            <article className="py-3.5" key={project.id}>
              <div className="flex items-start justify-between gap-3">
                <h3 className="text-[15px] leading-5 font-medium text-[#243128]">{project.title}</h3>
                <ProjectTag label={project.tag} tone={project.tone} />
              </div>
              <p className="mt-1 text-[13px] leading-5 text-[#66705f]">{project.text}</p>
            </article>
          ))}
        </div>
      </div>

      <button
        className={`${PRIMARY_BUTTON} mt-5`}
        data-testid="town-invite-from-town"
        onClick={() => onOpenPanel("invite")}
        type="button"
      >
        <UserPlus aria-hidden="true" size={16} />
        Invite a neighbour
      </button>
    </Sheet>
  );
}

function People({
  residents,
  onClose,
  onOpenPanel,
}: {
  residents: readonly TownResident[];
  onClose: () => void;
  onOpenPanel: (panel: TownPanelId) => void;
}) {
  const here = onlineResidents(residents).length;
  return (
    <Sheet
      description={`${residents.length} neighbours call the ridge home. ${here} are here right now.`}
      eyebrow="Residents"
      onClose={onClose}
      title="The people here"
    >
      <ul className="mt-3 divide-y divide-[#d8c9af]">
        {residents.map((resident) => (
          <li className="flex items-start gap-3 py-3.5" key={resident.id}>
            <ResidentAvatar resident={resident} size={40} />
            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-2">
                <h3 className="text-sm leading-5 font-medium text-[#243128]">{resident.name}</h3>
                {resident.isYou ? (
                  <span className="rounded-full bg-[#e7c989] px-2 py-0.5 text-[9px] font-medium tracking-[0.1em] text-[#3d3822] uppercase">
                    You
                  </span>
                ) : null}
                <span className="ml-auto flex items-center gap-1.5 text-[9px] tracking-[0.12em] text-[#7a8172] uppercase">
                  <span
                    aria-hidden="true"
                    className={`h-1.5 w-1.5 rounded-full ${resident.online ? "bg-[#6f8e5c]" : "bg-[#b6ad9c]"}`}
                  />
                  {resident.online ? "Here" : "Away"}
                </span>
              </div>
              <p className="mt-0.5 text-[12px] leading-5 text-[#64705f]">{resident.roleLabel}</p>
              {!resident.isYou && resident.note !== resident.roleLabel ? (
                <p className="text-[11px] leading-5 text-[#8a8778]">{resident.note}</p>
              ) : null}
            </div>
          </li>
        ))}
      </ul>
      <button
        className={`${PRIMARY_BUTTON} mt-4`}
        data-testid="town-invite-from-people"
        onClick={() => onOpenPanel("invite")}
        type="button"
      >
        <UserPlus aria-hidden="true" size={16} />
        Invite someone new
      </button>
      <p className="mt-3 text-center text-[11px] leading-5 text-[#888273]">
        There is room for two more homes on the east lane.
      </p>
    </Sheet>
  );
}

function Roles({
  activeRole,
  onClose,
  onSelectRole,
}: {
  activeRole: TownRoleId;
  onClose: () => void;
  onSelectRole: (roleId: TownRoleId) => void;
}) {
  return (
    <Sheet
      description="A town works when the pantry is full, the roofs hold, and someone is thinking about the next street. Choose what you would like to be known for."
      eyebrow="How you help"
      onClose={onClose}
      title="Pick a role"
    >
      <div className="mt-5 space-y-3">
        {TOWN_ROLE_ORDER.map((roleId) => {
          const role = TOWN_ROLES[roleId];
          const selected = roleId === activeRole;
          return (
            <button
              aria-pressed={selected}
              className={`group block w-full rounded-[22px] border p-4 text-left transition-[border-color,background-color,box-shadow] duration-200 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#243a2d] ${
                selected
                  ? "shadow-[0_10px_30px_rgba(36,49,40,0.08)]"
                  : "border-[#d8c9af] bg-[#fbf5e9] hover:border-[#b9ab91] hover:bg-[#fff9ee]"
              }`}
              data-testid={`town-role-${roleId}`}
              key={roleId}
              onClick={() => onSelectRole(roleId)}
              style={selected ? { backgroundColor: role.accentSoft, borderColor: role.accent } : undefined}
              type="button"
            >
              <span className="flex items-start gap-3">
                <span
                  className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full"
                  style={{ backgroundColor: role.accent, color: "#fbf3e3" }}
                >
                  <RoleGlyph roleId={roleId} size={20} />
                </span>
                <span className="min-w-0 flex-1">
                  <span className="flex items-center justify-between gap-2">
                    <span
                      className="text-[22px] leading-none text-[#20372a]"
                      style={{ fontFamily: TOWN_SERIF }}
                    >
                      {role.name}
                    </span>
                    {selected ? (
                      <span
                        className="flex items-center gap-1 text-[9px] font-medium tracking-[0.12em] uppercase"
                        style={{ color: role.accent }}
                      >
                        <Check aria-hidden="true" size={12} strokeWidth={2.5} />
                        Your role
                      </span>
                    ) : (
                      <ChevronRight
                        aria-hidden="true"
                        className="text-[#9b9888] transition-transform group-hover:translate-x-0.5"
                        size={16}
                      />
                    )}
                  </span>
                  <span
                    className="mt-1 block text-[9px] font-medium tracking-[0.16em] uppercase"
                    style={{ color: role.accent }}
                  >
                    {role.kicker}
                  </span>
                  <span className="mt-2 block text-[13px] leading-5 text-[#64705f]">{role.description}</span>
                </span>
              </span>
            </button>
          );
        })}
      </div>
      <p className="mt-4 text-[11px] leading-5 text-[#807a6c]">
        Roles are not a cage. You can change what you are known for whenever the town needs you.
      </p>
    </Sheet>
  );
}

function Invite({
  copied,
  onClose,
  onCopyInvite,
}: {
  copied: boolean;
  onClose: () => void;
  onCopyInvite: () => void;
}) {
  const inviter = TOWN_RESIDENTS.find((resident) => resident.isYou)?.name ?? "A neighbour";
  return (
    <Sheet
      description="Alderwick grows one neighbour at a time. Share a code with someone you would like to live here."
      eyebrow="Invite"
      onClose={onClose}
      title="Bring a neighbour"
    >
      <div className="relative mt-5 overflow-hidden rounded-[24px] bg-[#223a2d] px-5 py-5 text-[#f8efdd] shadow-[0_18px_45px_rgba(22,35,27,0.18)]">
        <div
          aria-hidden="true"
          className="pointer-events-none absolute -top-16 -right-12 h-44 w-44 rounded-full border border-[#e7c989]/20"
        />
        <div
          aria-hidden="true"
          className="pointer-events-none absolute -right-2 -bottom-20 h-44 w-44 rounded-full border border-[#e7c989]/10"
        />
        <div className="relative flex items-center gap-2">
          <TownMark className="h-7 w-7" />
          <span className="text-[10px] font-medium tracking-[0.28em] text-[#e7c989] uppercase">
            You&apos;re invited
          </span>
        </div>
        <p
          className="relative mt-5 max-w-[18rem] text-[30px] leading-[1.08] text-[#fff8e7]"
          style={{ fontFamily: TOWN_SERIF }}
        >
          Come make a home on the ridge.
        </p>
        <p className="relative mt-3 max-w-[20rem] text-[13px] leading-5 text-[#f8efdd]/70">
          There&apos;s a plot with your name on it, and a table with room for one more.
        </p>
        <p className="relative mt-4 text-[11px] text-[#e7c989]/90">From {inviter}</p>
      </div>

      <div className="mt-5 rounded-[20px] border border-[#d8c9af] bg-[#fdf8ed] p-3.5">
        <div className="flex items-center justify-between gap-3">
          <div className="min-w-0">
            <p className="text-[9px] font-medium tracking-[0.2em] text-[#7a8172] uppercase">Invite code</p>
            <p
              className="mt-1 font-mono text-sm leading-5 font-medium tracking-[0.08em] text-[#243128] select-all"
              data-testid="town-invite-code"
            >
              {TOWN.inviteCode}
            </p>
          </div>
          <button
            aria-live="polite"
            className="flex h-11 shrink-0 items-center gap-2 rounded-full bg-[#243a2d] px-3.5 text-xs font-medium text-[#fbf3e3] transition-colors hover:bg-[#30493a] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#243a2d]"
            data-testid="town-copy-invite"
            onClick={onCopyInvite}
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
          Preview code — this visual foundation is not connected to a live town yet.
        </p>
      </div>

      <div className="mt-5">
        <SectionLabel>A resident can</SectionLabel>
        <ul className="mt-2 space-y-2.5">
          {[
            { icon: House, text: "Claim a plot on the east lane and make it home." },
            { icon: Sprout, text: "Take up a role: farmer, architect or planner." },
            { icon: Users, text: "Help decide what the town builds next." },
          ].map((item) => {
            const Icon = item.icon;
            return (
              <li className="flex items-start gap-2.5 text-[13px] leading-5 text-[#5d695b]" key={item.text}>
                <span className="mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-[#eadfc9] text-[#5c6c50]">
                  <Icon aria-hidden="true" size={13} />
                </span>
                {item.text}
              </li>
            );
          })}
        </ul>
      </div>
    </Sheet>
  );
}

/** The blocking first-visit invitation. It opens the role sheet when you move in. */
export function TownArrival({
  onBecomeResident,
  onLookAround,
}: {
  onBecomeResident: () => void;
  onLookAround: () => void;
}) {
  const primaryRef = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    primaryRef.current?.focus({ preventScroll: true });
  }, []);

  return (
    <div className="fixed inset-0 z-40 flex items-end justify-center p-3 sm:items-center sm:justify-start sm:p-8 lg:p-12">
      <div aria-hidden="true" className="absolute inset-0 bg-[#07100b]/60" />
      <div
        aria-hidden="true"
        className="absolute inset-0 hidden bg-gradient-to-r from-[#07100b]/90 via-[#07100b]/55 to-transparent sm:block"
      />
      <div
        aria-labelledby="town-arrival-title"
        aria-modal="true"
        className="relative max-h-[calc(100dvh-1.5rem)] w-full max-w-[476px] overflow-y-auto rounded-[28px] border border-[#fff8ec]/60 bg-[#f7eedc] p-6 text-[#243128] shadow-[0_32px_100px_rgba(0,0,0,0.42)] sm:max-h-[calc(100dvh-4rem)] sm:p-8"
        data-testid="town-arrival"
        role="dialog"
      >
        <div className="flex items-center justify-between gap-4">
          <div className="flex items-center gap-2.5">
            <TownMark className="h-9 w-9" />
            <div>
              <p className="text-[9px] font-medium tracking-[0.28em] text-[#76806b] uppercase">You&apos;re invited</p>
              <p className="mt-0.5 text-[11px] text-[#66705f]">to make a home on the ridge</p>
            </div>
          </div>
          <span className="rounded-full border border-[#cfc1a5] px-2.5 py-1 text-[8px] font-medium tracking-[0.18em] text-[#8d8778] uppercase">
            Visual foundation
          </span>
        </div>

        <h1
          className="mt-7 text-[54px] leading-[0.92] tracking-[-0.02em] text-[#20372a] sm:text-[62px]"
          id="town-arrival-title"
          style={{ fontFamily: TOWN_SERIF }}
        >
          Alderwick
        </h1>
        <p className="mt-2.5 max-w-[22rem] text-[15px] leading-6 text-[#5e695b]">
          A small town on the ridge, made by the people who live here.
        </p>

        <div className="mt-5 border-l-2 border-[#d9b873] pl-4">
          <p className="text-[14px] leading-6 text-[#3f4d3f]">
            We&apos;ve kept a plot for you by the old oak. Bring whatever you&apos;re good at — growing
            things, building things, or seeing how a street could feel. There&apos;s room for all of it.
          </p>
          <p className="mt-2.5 text-[12px] italic text-[#7c7565]" style={{ fontFamily: TOWN_SERIF }}>
            — Wren, town steward
          </p>
        </div>

        <div className="mt-5 flex flex-wrap items-center gap-x-3 gap-y-1 text-[10px] font-medium tracking-[0.1em] text-[#7a8172] uppercase">
          <span>{TOWN_RESIDENTS.length} residents</span>
          <span aria-hidden="true" className="text-[#bfb296]">
            ·
          </span>
          <span>{TOWN.openPlots} plots open</span>
        </div>

        <div className="mt-6 flex flex-col gap-2.5 sm:flex-row">
          <button
            className={`${PRIMARY_BUTTON} sm:flex-1`}
            data-testid="town-become-resident"
            onClick={onBecomeResident}
            ref={primaryRef}
            type="button"
          >
            Become a resident
          </button>
          <button
            className={`${SECONDARY_BUTTON} sm:w-auto sm:flex-none sm:px-5`}
            data-testid="town-look-around"
            onClick={onLookAround}
            type="button"
          >
            Look around first
          </button>
        </div>

        <p className="mt-4 text-[10px] leading-4 text-[#8b8778]">
          Drag to look around once you&apos;re in. This is a visual foundation: the town, invitations and
          roles are previews while the multiplayer layer is being built.
        </p>
      </div>
    </div>
  );
}

export function TownPanel({
  panel,
  residents,
  activeRole,
  copied,
  onClose,
  onOpenPanel,
  onSelectRole,
  onCopyInvite,
}: {
  panel: TownPanelId;
  residents: readonly TownResident[];
  activeRole: TownRoleId;
  copied: boolean;
  onClose: () => void;
  onOpenPanel: (panel: TownPanelId) => void;
  onSelectRole: (roleId: TownRoleId) => void;
  onCopyInvite: () => void;
}) {
  if (panel === "town") {
    return <TownInformation onClose={onClose} onOpenPanel={onOpenPanel} residents={residents} />;
  }
  if (panel === "people") {
    return <People onClose={onClose} onOpenPanel={onOpenPanel} residents={residents} />;
  }
  if (panel === "roles") {
    return <Roles activeRole={activeRole} onClose={onClose} onSelectRole={onSelectRole} />;
  }
  return <Invite copied={copied} onClose={onClose} onCopyInvite={onCopyInvite} />;
}
