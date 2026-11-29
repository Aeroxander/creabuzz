/// The dashboard as a component another page mounts (the web app's `/admin`).
///
/// Three things differ from the standalone page, and only these:
/// - it calls the admin API at the origin the host gives it and signs with the
///   host's signer (no extension, no probe: the mode is always NIP-98);
/// - it moves through the host's router, under a base path;
/// - it draws inside a shadow root with its own copy of the stylesheet, so its
///   global rules (`a`, `button`, `h1`, `body`...) never reach the host page
///   and the host page's rules never reach it.
///
/// A request that cannot be signed (a locked passkey) is reported to the host
/// through `onNeedSignIn`, which renders its own unlock control in the host's
/// own page, where the host's styles apply; `retry` reloads the dashboard once
/// the host has unlocked.

import { useCallback, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { AdminShell, HostRouting } from "./App";
import { type AdminApiConfig, configureAdminApi } from "./api";
import { adaptStylesheetForShadow, EMBED_ROOT_CLASS } from "./embed-style";
import adminStyles from "./styles.css?inline";

export type { AdminApiConfig } from "./api";

/// What the host is asked to resolve: this message says why nothing could be
/// signed, and `retry` reloads the dashboard once it can.
export interface SignInNeed {
  message: string;
  retry: () => void;
}

export interface AdminDashboardProps {
  /// The admin API's origin, as the server advertises it.
  origin: string;
  /// Returns the full `Authorization` header for one request.
  sign: AdminApiConfig["sign"];
  /// The host page's current path, and how it moves to another.
  pathname: string;
  navigate: (url: string) => void;
  /// Where the dashboard is mounted. Defaults to `/admin`.
  basePath?: string;
  /// Called with a need when a request could not be signed, and with `null`
  /// when the dashboard has been told to retry.
  onNeedSignIn?: (need: SignInNeed | null) => void;
}

const STYLESHEET = adaptStylesheetForShadow(adminStyles);

export function AdminDashboard({
  origin,
  sign,
  pathname,
  navigate,
  basePath = "/admin",
  onNeedSignIn,
}: AdminDashboardProps) {
  const hostRef = useRef<HTMLDivElement>(null);
  const [shadow, setShadow] = useState<ShadowRoot | null>(null);
  // Bumped to reload every page of the dashboard after the host unlocked.
  const [epoch, setEpoch] = useState(0);
  const needRef = useRef(onNeedSignIn);
  needRef.current = onNeedSignIn;
  const signRef = useRef(sign);
  signRef.current = sign;

  const retry = useCallback(() => {
    needRef.current?.(null);
    setEpoch((value) => value + 1);
  }, []);

  // The API layer is module-wide, so it is pointed at the host's origin before
  // any page of the dashboard loads (layout effects run before the pages' own
  // effects) and put back when the dashboard goes away.
  useLayoutEffect(() => {
    configureAdminApi({
      origin,
      sign: (url, method, body) => signRef.current(url, method, body),
      onSignInNeeded: (failure) =>
        needRef.current?.({ message: failure.message, retry }),
    });
    return () => configureAdminApi(null);
  }, [origin, retry]);

  // One shadow root per host element: attachShadow throws on a second call, so
  // a re-run (StrictMode) reuses the first.
  useLayoutEffect(() => {
    const host = hostRef.current;
    if (host) setShadow(host.shadowRoot ?? host.attachShadow({ mode: "open" }));
  }, []);

  return (
    <div data-testid="admin-dashboard-host" ref={hostRef}>
      {shadow
        ? createPortal(
            <>
              <style>{STYLESHEET}</style>
              <div className={EMBED_ROOT_CLASS}>
                <HostRouting
                  basePath={basePath}
                  navigate={navigate}
                  pathname={pathname}
                >
                  <AdminShell authMode="nip98" key={epoch} />
                </HostRouting>
              </div>
            </>,
            shadow,
          )
        : null}
    </div>
  );
}
