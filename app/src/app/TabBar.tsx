import { Link, useRouterState } from "@tanstack/react-router";
import { CalendarCheck, Gamepad2, House, Plus, UserRound } from "lucide-react";
import type { ComponentType } from "react";
import { cn } from "../ui/cn";

interface Tab {
  to: string;
  label: string;
  icon: ComponentType<{ size?: number; "aria-hidden"?: boolean }>;
  /** Paths that belong to this tab besides its own (a project is reached from Home). */
  owns: (path: string) => boolean;
}

const TABS: readonly Tab[] = [
  {
    to: "/",
    label: "Home",
    icon: House,
    owns: (p) =>
      p === "/" ||
      p.startsWith("/p/") ||
      p.startsWith("/post/") ||
      p.startsWith("/u/") ||
      p.startsWith("/search") ||
      p.startsWith("/tag/") ||
      p.startsWith("/launchpad/"),
  },
  {
    to: "/play",
    label: "Play",
    icon: Gamepad2,
    owns: (p) =>
      p === "/play" ||
      p.startsWith("/g/") ||
      p === "/make" ||
      p.startsWith("/room/"),
  },
  { to: "/start", label: "Start", icon: Plus, owns: (p) => p === "/start" },
  {
    to: "/week",
    label: "This week",
    icon: CalendarCheck,
    owns: (p) => p === "/week",
  },
  {
    to: "/you",
    label: "You",
    icon: UserRound,
    owns: (p) => p.startsWith("/you"),
  },
];

/** The five tabs at the bottom of every screen: Home, Play, Start, This week, You. */
export function TabBar({ badge }: { badge?: number }) {
  const path = useRouterState({ select: (s) => s.location.pathname });
  return (
    <nav
      aria-label="Main"
      className="tabbar fixed inset-x-0 bottom-0 z-30"
      data-testid="tab-bar"
    >
      <ul className="mx-auto grid h-16 max-w-lg grid-cols-5">
        {TABS.map((tab) => {
          const active = tab.owns(path);
          const Icon = tab.icon;
          return (
            <li key={tab.to}>
              <Link
                aria-current={active ? "page" : undefined}
                className={cn(
                  "relative flex h-full flex-col items-center justify-center gap-0.5 text-2xs font-semibold transition-colors",
                  active ? "text-mint-ink" : "text-muted hover:text-ink",
                )}
                data-testid={`tab-link-${tab.label.toLowerCase().replace(" ", "-")}`}
                to={tab.to}
              >
                <Icon aria-hidden size={22} />
                <span>{tab.label}</span>
                {tab.to === "/you" && badge ? (
                  <span
                    className="num absolute top-2 left-1/2 ml-2 min-w-4 rounded-full bg-mint px-1 text-center text-2xs text-on-mint"
                    data-testid="you-badge"
                  >
                    <span className="sr-only">, </span>
                    {badge > 9 ? "9+" : badge}
                    <span className="sr-only"> new</span>
                  </span>
                ) : null}
              </Link>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}
