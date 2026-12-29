import { CloudRain, CloudSun, Menu, MessageCircle, MoonStar, Users, X } from "lucide-react";
import { calendarHudText, environmentHudText, seasonHudText } from "./helpers";
import { HUD_BUTTON_CLASS, ICON_HUD_BUTTON_CLASS } from "./styles";
import type { CalendarView, EnvironmentView, SeasonView } from "./types";

/** Top-left identity chip with connection state and the Friends trigger. */
export function ProfileChip({
  displayName,
  status,
  statusDotClass,
  friendCount,
  onOpenSocial,
}: {
  displayName: string;
  status: string;
  statusDotClass: string;
  friendCount: number;
  onOpenSocial: () => void;
}) {
  return (
    <div
      className="glass-text pointer-events-auto flex min-w-0 max-w-[min(17rem,60vw)] items-center gap-1 rounded-2xl py-1 pr-1 pl-1.5"
      data-testid="world-lab-profile"
    >
      <span
        aria-hidden="true"
        className="hm-avatar flex size-9 shrink-0 items-center justify-center rounded-full text-sm font-bold"
      >
        {(displayName || "T").slice(0, 1).toUpperCase()}
      </span>
      <span className="min-w-0 pr-1">
        <span className="block truncate text-sm leading-tight font-semibold">{displayName}</span>
        <span className="mt-0.5 flex items-center gap-1.5 text-2xs text-muted">
          <span aria-hidden="true" className={`size-1.5 shrink-0 rounded-full ${statusDotClass}`} />
          <span className="truncate" data-testid="world-lab-status">
            {status}
          </span>
        </span>
      </span>
      <button
        aria-label={`Friends and social${friendCount > 0 ? ` (${friendCount} mutual friends)` : ""}`}
        className="btn btn-ghost hm-wood-btn btn-sm shrink-0 px-2 text-ink"
        data-testid="world-lab-friends-button"
        onClick={onOpenSocial}
        type="button"
      >
        <Users aria-hidden="true" size={16} />
        <span className="hidden sm:inline">Friends</span>
        {friendCount > 0 ? (
          <span className="rounded-full bg-white/10 px-1.5 font-mono text-2xs">{friendCount}</span>
        ) : null}
      </button>
    </div>
  );
}

/** Host-clock environment and Garden season readouts shown under the top bar. */
export function EnvironmentChips({
  environment,
  season,
  calendar,
}: {
  environment: EnvironmentView | null;
  season: SeasonView | null;
  calendar?: CalendarView | null;
}) {
  if (!environment && !calendar && !season) return null;
  const weatherName = environment?.weather?.name ?? calendar?.weather.name ?? "";
  const phase = environment?.timeOfDay.phase ?? calendar?.phase;
  const rainy = /rain|storm|drizzle|shower/i.test(weatherName);
  const Emblem = rainy ? CloudRain : phase === "night" ? MoonStar : CloudSun;
  return (
    <div className="hm-almanac" data-testid="world-lab-almanac">
      <span aria-hidden="true" className="hm-almanac-emblem">
        <Emblem size={18} />
      </span>
      <div className="hm-almanac-lines">
        {environment ? (
          <p className="hm-almanac-line" data-testid="world-lab-environment">
            {environmentHudText(environment)}
          </p>
        ) : null}
        {calendar ? (
          <p className="hm-almanac-line hm-almanac-line--date" data-testid="world-lab-calendar">
            {calendarHudText(calendar)}
          </p>
        ) : null}
        {season ? (
          <p className="hm-almanac-line" data-testid="world-lab-season">
            {seasonHudText(season)}
          </p>
        ) : null}
      </div>
    </div>
  );
}

/** Chat (mobile only), Menu and Close buttons in the top bar. */
export function TopBarButtons({
  wideLayout,
  chatOpen,
  onToggleChat,
  onOpenMenu,
  onCloseLab,
}: {
  wideLayout: boolean;
  chatOpen: boolean;
  onToggleChat: () => void;
  onOpenMenu: () => void;
  onCloseLab: () => void;
}) {
  return (
    <>
      {!wideLayout ? (
        <button
          aria-expanded={chatOpen}
          aria-label={chatOpen ? "Hide chat" : "Open chat"}
          className={ICON_HUD_BUTTON_CLASS}
          data-testid="world-lab-chat-toggle"
          onClick={onToggleChat}
          type="button"
        >
          <MessageCircle aria-hidden="true" size={18} />
        </button>
      ) : null}
      <button
        aria-label="Open menu"
        className={HUD_BUTTON_CLASS}
        data-testid="world-lab-menu-button"
        onClick={onOpenMenu}
        type="button"
      >
        <Menu aria-hidden="true" size={17} />
        <span className="hidden sm:inline">Menu</span>
      </button>
      <button
        aria-label="Close One Game world lab"
        className={HUD_BUTTON_CLASS}
        data-testid="world-lab-close"
        onClick={onCloseLab}
        type="button"
      >
        <X aria-hidden="true" size={17} />
        <span className="hidden sm:inline">Close</span>
      </button>
    </>
  );
}
