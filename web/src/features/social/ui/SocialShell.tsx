import { BrowserNotifications } from "@/features/notifications/ui/BrowserNotifications";
import { Link, useNavigate, useRouterState } from "@tanstack/react-router";
import {
  Bell,
  Bookmark,
  Compass,
  Feather,
  Mail,
  MessagesSquare,
  PenLine,
  User,
  Users,
} from "lucide-react";
import type { ReactNode } from "react";

import { cn } from "@/shared/lib/cn";
import { existingUserPubkey } from "@/shared/lib/identity";
import { useMediaQuery } from "@/shared/hooks/use-media-query";

import { useNotificationBadge } from "../use-discovery";
import { useHasNewMessages } from "../use-messages-seen";
import { RightRail } from "./RightRail";

/**
 * The Rooms list. The side menu's Rooms and the phone's Rooms place both go here, so one name means one page on every
 * size (the Communities directory at `/c` is a different page, reached from the account menu).
 */
export const ROOMS_TO = "/rooms" as const;

type NavLinkTarget =
  | { to: "/" }
  | { to: "/social/explore" }
  | { to: "/boards" }
  | { to: "/social/notifications" }
  | { to: "/social/messages" }
  | { to: "/social/bookmarks" }
  | { to: "/rooms" }
  | { to: "/social/search" }
  | { to: "/u/$pubkey"; params: { pubkey: string } };

interface NavEntry {
  key: string;
  label: string;
  icon: typeof Feather;
  link: NavLinkTarget;
  /** The nav item stays highlighted for any path under this prefix. */
  prefix: string;
  badge?: number;
  /** The count could not be read: the badge says so instead of showing nothing new. */
  badgeFailed?: boolean;
  /** Something new without a count: a dot, and the link's name says so. */
  dot?: boolean;
}

function navEntries(
  me: string | null,
  unread: number,
  failed: boolean,
  newMessages: boolean,
): NavEntry[] {
  return [
    {
      key: "feed",
      label: "Home",
      icon: Feather,
      link: { to: "/" },
      prefix: "/",
    },
    // Explore and Rooms are not in the app's top bar, so this column is where they live. Explore is public.
    {
      key: "explore",
      label: "Explore",
      icon: Compass,
      link: { to: "/social/explore" as const },
      prefix: "/social/explore",
    },
    // Boards are a place of their own, like Explore: anyone can look. A board's own page (/b/<id>) is under it.
    {
      key: "boards",
      label: "Boards",
      icon: MessagesSquare,
      link: { to: "/boards" as const },
      prefix: "/boards",
    },
    ...(me
      ? [
          {
            key: "notifications",
            label: "Notifications",
            icon: Bell,
            link: { to: "/social/notifications" as const },
            prefix: "/social/notifications",
            badge: unread,
            badgeFailed: failed,
          },
          {
            key: "messages",
            label: "Messages",
            icon: Mail,
            link: { to: "/social/messages" as const },
            prefix: "/social/messages",
            dot: newMessages,
          },
          {
            key: "rooms",
            label: "Rooms",
            icon: Users,
            link: { to: ROOMS_TO },
            prefix: "/rooms",
          },
          {
            key: "bookmarks",
            label: "Bookmarks",
            icon: Bookmark,
            link: { to: "/social/bookmarks" as const },
            prefix: "/social/bookmarks",
          },
          {
            key: "profile",
            label: "Profile",
            icon: User,
            link: { to: "/u/$pubkey" as const, params: { pubkey: me } },
            prefix: `/u/${me}`,
          },
        ]
      : []),
  ];
}

function UnreadBadge({
  count,
  failed,
  dot,
}: {
  count?: number;
  failed?: boolean;
  dot?: boolean;
}) {
  if (failed) {
    return (
      <span
        className="absolute -right-2 -top-1.5 flex h-4 min-w-4 items-center justify-center rounded-full bg-amber-500 px-1 text-3xs font-bold text-black"
        data-testid="social-unread-failed"
      >
        <span aria-hidden>!</span>
        <span className="sr-only">Couldn't check for new notifications</span>
      </span>
    );
  }
  if (!count) {
    // The link's own name says "new messages"; the dot is only what the eye sees.
    return dot ? (
      <span
        aria-hidden
        className="absolute -right-1 -top-0.5 h-2.5 w-2.5 rounded-full bg-primary ring-2 ring-background"
        data-testid="social-new-messages-dot"
      />
    ) : null;
  }
  // The link's own name ("N new") is what a screen reader reads; the pill is only what the eye sees.
  return (
    <span
      className="absolute -right-2 -top-1.5 flex h-4 min-w-4 items-center justify-center rounded-full bg-primary px-1 text-3xs font-bold text-primary-foreground"
      data-testid="social-unread"
    >
      {count > 99 ? "99+" : count}
    </span>
  );
}

/** Focus the composer on this page, or take the reader to the feed to use it. */
function useCompose() {
  const navigate = useNavigate();
  return () => {
    const focus = () => {
      const el = document.getElementById("social-composer-input");
      el?.scrollIntoView({ block: "center", behavior: "smooth" });
      el?.focus({ preventScroll: true });
      return el !== null;
    };
    if (focus()) return;
    void navigate({ to: "/" }).then(() => setTimeout(focus, 150));
  };
}

function pathMatches(pathname: string, prefix: string): boolean {
  // A board opens from the Boards page, so Boards stays the place you are in; Home is only Home.
  if (prefix === "/") return pathname === "/";
  if (prefix === "/boards")
    return (
      pathname === "/boards" ||
      pathname.startsWith("/boards/") ||
      pathname.startsWith("/b/")
    );
  // Rooms stays the place you are in while a room is open (`/c/<host>`), and on the Communities page (`/c`) that opens
  // the same rooms, as well as on its own list.
  if (prefix === ROOMS_TO)
    return (
      pathname === ROOMS_TO || pathname === "/c" || pathname.startsWith("/c/")
    );
  return pathname === prefix || pathname.startsWith(`${prefix}/`);
}

/**
 * The social section's own frame, inside the app shell: the timeline column and, on a wide screen, a rail of projects,
 * trends and people to follow. The section nav is the app's side menu (wide) and the phone's tab bar, not repeated here.
 * The timeline and the rail are one group in the middle of the page, so the space either side of it is even.
 */
export function SocialShell({
  children,
  rail = true,
}: {
  children: ReactNode;
  rail?: boolean;
}) {
  // The rail is for a wide screen only: below 1024px it is not drawn under the feed, so its reads do not run either.
  const wideRail = useMediaQuery("(min-width: 1024px)");
  return (
    <div
      className="flex h-full w-full flex-1 overflow-y-auto"
      data-testid="social-shell"
    >
      {/* On a phone the one column is told it may shrink: left to size itself, a long name that is cut with an
          ellipsis (a project in the side panel) would set the column's width and push the page sideways. */}
      <div className="mx-auto flex w-full max-w-[64rem] items-start justify-center gap-6">
        <div className="plain min-w-0 w-full border-x md:max-w-[42rem] md:flex-1 xl:min-h-full">
          <div className="min-h-full">{children}</div>
        </div>

        {rail && wideRail ? (
          // The rail's one box is empty when none of its blocks has anything to show: then the column is not reserved, so
          // the timeline stays centred on the page instead of sitting beside a blank third of the screen.
          <aside
            aria-label="Discover"
            className="sticky top-0 w-80 shrink-0 self-start overflow-y-auto py-3 max-h-[calc(100dvh-4rem)] has-[>div:empty]:hidden"
            data-testid="social-rail"
          >
            <RightRail />
          </aside>
        ) : null}
      </div>
    </div>
  );
}

/**
 * The phone's bell, in the top bar: the same one number the side menu's bell shows on a wide screen (the page's
 * notifications and what is new in the rooms), so there is one bell and one number on every size.
 */
export function PhoneBell({
  rooms,
}: {
  rooms: { count: number; failed: boolean };
}) {
  const badge = useNotificationBadge();
  const unread = badge.unread + rooms.count;
  const failed = badge.failed || rooms.failed;
  return (
    <Link
      aria-label={`Notifications${failed ? ", couldn't check for new ones" : unread > 0 ? `, ${unread} new` : ""}`}
      className="relative flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-foreground/75 transition-colors hover:bg-foreground/[0.06] hover:text-foreground"
      data-testid="social-nav-notifications"
      title="Notifications"
      to="/social/notifications"
    >
      <span className="relative">
        <Bell aria-hidden className="h-6 w-6" />
        <UnreadBadge count={unread} failed={failed} />
      </span>
    </Link>
  );
}

/**
 * The app's one side menu on wide screens, on every page: Home, Explore, Boards, Notifications, Messages, Rooms, Bookmarks and
 * your Profile, and the Post button. They are not repeated in the top bar. The bell's count includes what is new in
 * the rooms (`rooms`), so there is one bell and one number. Rendered by the app shell, beside the page.
 */
export function SideMenu({
  rooms = { count: 0, failed: false },
}: {
  /**
   * What is new in the rooms (mentions, a moderator's notice): counted on the same bell, so there is one bell and one
   * number. The Notifications page says how many of them are in rooms and links there.
   */
  rooms?: { count: number; failed: boolean };
}) {
  const me = existingUserPubkey();
  // Signed out there is nothing to count, so none of the count reads run: a visitor's page makes no extra requests.
  return me ? (
    <SignedInSideMenu me={me} rooms={rooms} />
  ) : (
    <SideMenuFrame entries={navEntries(null, 0, false, false)} me={null} />
  );
}

function SignedInSideMenu({
  me,
  rooms,
}: {
  me: string;
  rooms: { count: number; failed: boolean };
}) {
  const badge = useNotificationBadge();
  const unread = badge.unread + rooms.count;
  const failed = badge.failed || rooms.failed;
  const newMessages = useHasNewMessages();
  return (
    <SideMenuFrame
      entries={navEntries(me, unread, failed, newMessages)}
      me={me}
      notify={failed ? null : { unread }}
    />
  );
}

function SideMenuFrame({
  entries,
  me,
  notify = null,
}: {
  entries: NavEntry[];
  me: string | null;
  notify?: { unread: number } | null;
}) {
  const pathname = useRouterState({ select: (s) => s.location.pathname });
  const compose = useCompose();
  return (
    <nav
      aria-label="Side menu"
      className="flex w-14 shrink-0 flex-col items-center gap-1 overflow-y-auto px-1 py-3 xl:w-56 xl:items-stretch xl:px-3"
      data-testid="side-menu"
    >
      {me && notify ? (
        <BrowserNotifications me={me} unread={notify.unread} />
      ) : null}
      {entries.map((entry) => (
        <SocialNavLink entry={entry} key={entry.key} pathname={pathname} />
      ))}
      {/* Signed out, the page's one green button is the hero's "Start a project": no green "Post" beside it. */}
      {me ? (
        <button
          aria-label="Write a post"
          className="mt-3 flex h-11 w-11 items-center justify-center gap-2 rounded-full bg-primary text-sm font-semibold text-primary-foreground hover:bg-primary/90 xl:w-full"
          data-testid="social-compose"
          onClick={compose}
          type="button"
        >
          <PenLine aria-hidden className="h-5 w-5 xl:hidden" />
          <span className="hidden xl:inline">Post</span>
        </button>
      ) : null}
    </nav>
  );
}

function SocialNavLink({
  entry,
  pathname,
}: {
  entry: NavEntry;
  pathname: string;
}) {
  const Icon = entry.icon;
  const active = pathMatches(pathname, entry.prefix);
  return (
    <Link
      {...entry.link}
      aria-current={active ? "page" : undefined}
      // Always named in full: on a narrow screen the side menu shows only icons, so the name cannot come from the text.
      aria-label={`${entry.label}${entry.badge && !entry.badgeFailed ? `, ${entry.badge} new` : ""}${entry.badgeFailed ? ", couldn't check for new ones" : ""}${entry.dot ? ", new messages" : ""}`}
      className={cn(
        "flex shrink-0 items-center gap-4 rounded-full text-base transition-colors hover:bg-foreground/[0.06] hover:text-foreground",
        "h-11 w-11 justify-center xl:w-auto xl:justify-start xl:px-3",
        // The app's tab style: the mint ink marks the place you are in, the other items read as quiet foreground.
        active ? "font-bold text-primary-ink" : "text-foreground/75",
      )}
      data-testid={
        entry.key === "feed" ? "app-nav-home" : `social-nav-${entry.key}`
      }
      title={entry.label}
    >
      <span className="relative">
        <Icon aria-hidden size={22} />
        <UnreadBadge
          count={entry.badge}
          dot={entry.dot}
          failed={entry.badgeFailed}
        />
      </span>
      <span className="hidden xl:inline">{entry.label}</span>
    </Link>
  );
}

/** The sticky title bar every social page opens with. */
export function PageBar({
  title,
  back,
  actions,
  children,
}: {
  title: ReactNode;
  back?: ReactNode;
  /** Buttons at the right end of the title row. */
  actions?: ReactNode;
  children?: ReactNode;
}) {
  return (
    // Above the timeline: a post's avatar link is lifted (z-10) over its card's own link, and must still pass under this.
    // Translucent dark violet over the wash (`.bar-glass`), so the bar reads as one with the page.
    <header
      className="bar-glass sticky top-0 z-20 border-b border-border/60"
      data-testid="social-page-bar"
    >
      <div className="flex min-h-12 items-center gap-3 px-4">
        {back}
        <h1 className="min-w-0 flex-1 truncate text-lg font-bold text-black dark:text-white">
          {title}
        </h1>
        {actions ? (
          <div className="flex shrink-0 items-center gap-1.5">{actions}</div>
        ) : null}
      </div>
      {children}
    </header>
  );
}
