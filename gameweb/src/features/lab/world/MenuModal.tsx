import type { ReactNode } from "react";
import {
  BookOpen,
  CookingPot,
  FlaskConical,
  Globe2,
  LogOut,
  type LucideIcon,
  NotebookPen,
  Settings,
  Users,
  X,
} from "lucide-react";
import { Link } from "one";
import { ICON_HUD_BUTTON_CLASS } from "./styles";
import type { MenuTab } from "./types";

const MENU_TABS: ReadonlyArray<{ id: MenuTab; label: string; icon: LucideIcon }> = [
  { id: "world", label: "World & travel", icon: Globe2 },
  { id: "journal", label: "Journal", icon: NotebookPen },
  { id: "play", label: "How to play", icon: BookOpen },
  { id: "cook", label: "Cookbook", icon: CookingPot },
  { id: "settings", label: "Settings", icon: Settings },
  { id: "lab", label: "Lab tools", icon: FlaskConical },
];

/** Modal shell for the game menu: header, section tabs, active panel and footer actions. */
export function MenuModal({
  menuTab,
  onMenuTabChange,
  activeWorldName,
  status,
  onClose,
  onOpenSocial,
  onCloseLab,
  showCookbook = false,
  children,
}: {
  menuTab: MenuTab;
  onMenuTabChange: (tab: MenuTab) => void;
  activeWorldName: string | null;
  status: string;
  onClose: () => void;
  onOpenSocial: () => void;
  onCloseLab: () => void;
  /** Render the Cookbook tab only when the active world advertises cooking recipes. */
  showCookbook?: boolean;
  children: ReactNode;
}) {
  const tabs = MENU_TABS.filter(({ id }) => id !== "cook" || showCookbook);
  return (
    <div
      aria-label="Game menu"
      aria-modal="true"
      className="fixed inset-0 z-50 flex items-end justify-center sm:items-center sm:p-4"
      role="dialog"
    >
      <button
        aria-label="Close menu"
        className="absolute inset-0 cursor-default bg-black/65 backdrop-blur-sm"
        onClick={onClose}
        tabIndex={-1}
        type="button"
      />
      <div className="glass-text relative flex max-h-[92dvh] w-full max-w-3xl flex-col overflow-hidden rounded-t-3xl border border-white/10 p-4 shadow-2xl sm:max-h-[min(44rem,calc(100dvh-2rem))] sm:rounded-3xl">
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <p className="text-2xs font-semibold tracking-[0.18em] text-mint-ink uppercase">Menu</p>
            <h2 className="headline mt-0.5 truncate text-2xl">{activeWorldName ?? "One Game"}</h2>
            <p className="mt-0.5 font-mono text-2xs text-muted">{status}</p>
          </div>
          <button
            aria-label="Close menu"
            className={ICON_HUD_BUTTON_CLASS}
            data-testid="world-lab-menu-close-x"
            onClick={onClose}
            type="button"
          >
            <X aria-hidden="true" size={18} />
          </button>
        </div>
        <div className="mt-3 flex min-h-0 flex-1 flex-col gap-3 sm:flex-row">
          <nav
            aria-label="Menu sections"
            className="flex shrink-0 gap-1 overflow-x-auto sm:w-44 sm:flex-col sm:overflow-visible"
          >
            {tabs.map(({ id, label, icon: Icon }) => (
              <button
                aria-current={menuTab === id ? "page" : undefined}
                className={`flex shrink-0 items-center gap-2 rounded-xl px-3 py-2 text-left text-xs font-semibold whitespace-nowrap transition ${
                  menuTab === id ? "bg-mint-ink/15 text-mint-ink" : "text-muted hover:bg-white/5 hover:text-ink"
                }`}
                data-testid={`world-lab-menu-tab-${id}`}
                key={id}
                onClick={() => onMenuTabChange(id)}
                type="button"
              >
                <Icon aria-hidden="true" size={16} />
                {label}
              </button>
            ))}
          </nav>
          <div className="min-h-0 flex-1 overflow-y-auto pr-1" data-testid={`world-lab-menu-panel-${menuTab}`}>
            {children}
          </div>
        </div>
        <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-white/10 pt-3">
          <button
            className="btn btn-ghost btn-sm text-ink"
            onClick={onOpenSocial}
            type="button"
          >
            <Users aria-hidden="true" size={15} />
            Friends &amp; social
          </button>
          <div className="flex flex-wrap items-center gap-2">
            <Link className="btn btn-ghost btn-sm text-ink" href="/" onClick={onClose}>
              Home
            </Link>
            <button
              className="btn btn-secondary btn-sm"
              data-testid="world-lab-menu-close"
              onClick={onCloseLab}
              type="button"
            >
              <LogOut aria-hidden="true" size={15} />
              Close world lab
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
