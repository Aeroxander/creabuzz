import { useCallback, useState } from "react";
import { Link } from "one";

/**
 * Host moderation-lab foundation for operators. It talks only to the reference host's admin endpoints using the
 * configured admin token (kept in page state, never bundled or persisted in the client). This is not a player role
 * system or a cross-host moderation network.
 */

interface Report {
  reportId: string;
  reporter: string;
  target: string;
  worldId: string;
  reason: string;
  detail?: string;
  createdAt: number;
  status: "open" | "resolved" | "dismissed";
}

const DEFAULT_HOST = "http://localhost:4200";

function short(pubkey: string): string {
  return pubkey.length > 12 ? `${pubkey.slice(0, 6)}…${pubkey.slice(-4)}` : pubkey;
}

export function OneGameModerationLab() {
  const [hostInput, setHostInput] = useState(DEFAULT_HOST);
  const [hostUrl, setHostUrl] = useState(DEFAULT_HOST);
  const [adminToken, setAdminToken] = useState("");
  const [reports, setReports] = useState<Report[]>([]);
  const [banned, setBanned] = useState<string[]>([]);
  const [muted, setMuted] = useState<string[]>([]);
  const [status, setStatus] = useState("Enter the host URL and admin token to load moderation state.");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    if (!adminToken.trim()) {
      setError("Enter the host's admin token. It is kept only in this page's memory.");
      return;
    }
    setBusy(true);
    setError(null);
    setStatus("Loading reports and moderation state…");
    try {
      const headers = { "x-world-admin-token": adminToken.trim() };
      const [reportsResponse, moderationResponse] = await Promise.all([
        fetch(`${hostUrl}/reports?status=open`, { headers, cache: "no-store" }),
        fetch(`${hostUrl}/moderation`, { headers, cache: "no-store" }),
      ]);
      const reportsPayload = (await reportsResponse.json().catch(() => ({}))) as { ok?: boolean; reports?: Report[]; error?: string };
      const moderationPayload = (await moderationResponse.json().catch(() => ({}))) as {
        ok?: boolean;
        banned?: string[];
        muted?: string[];
        error?: string;
      };
      if (!reportsResponse.ok || reportsPayload.ok === false) throw new Error(reportsPayload.error ?? `reports HTTP ${reportsResponse.status}`);
      if (!moderationResponse.ok || moderationPayload.ok === false) {
        throw new Error(moderationPayload.error ?? `moderation HTTP ${moderationResponse.status}`);
      }
      setReports(Array.isArray(reportsPayload.reports) ? reportsPayload.reports : []);
      setBanned(Array.isArray(moderationPayload.banned) ? moderationPayload.banned : []);
      setMuted(Array.isArray(moderationPayload.muted) ? moderationPayload.muted : []);
      setStatus(`Loaded ${reportsPayload.reports?.length ?? 0} open report(s), ${moderationPayload.banned?.length ?? 0} banned, ${moderationPayload.muted?.length ?? 0} muted.`);
    } catch (failure) {
      setReports([]);
      setBanned([]);
      setMuted([]);
      setStatus("Could not load moderation state");
      setError(failure instanceof Error ? failure.message : "Admin request failed.");
    } finally {
      setBusy(false);
    }
  }, [adminToken, hostUrl]);

  const adminAction = async (path: string, body: Record<string, unknown>, success: string) => {
    setBusy(true);
    setError(null);
    try {
      const response = await fetch(`${hostUrl}${path}`, {
        method: "POST",
        headers: { "content-type": "application/json", "x-world-admin-token": adminToken.trim() },
        body: JSON.stringify(body),
      });
      const payload = (await response.json().catch(() => ({}))) as { ok?: boolean; error?: string };
      if (!response.ok || payload.ok === false) throw new Error(payload.error ?? `admin action failed (HTTP ${response.status})`);
      setStatus(success);
      await load();
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : "Admin action failed.");
    } finally {
      setBusy(false);
    }
  };

  const applyHost = () => {
    const normalized = hostInput.trim().replace(/\/+$/, "") || DEFAULT_HOST;
    setHostInput(normalized);
    setHostUrl(normalized);
    setError(null);
    setStatus("Host set. Press Load.");
  };

  return (
    <main className="min-h-dvh bg-night p-4 pb-24" data-testid="one-game-moderation-lab">
      <div className="mx-auto flex max-w-3xl flex-col gap-3">
        <div className="flex items-center justify-between">
          <Link className="btn btn-ghost btn-sm text-ink" href="/lab/world">
            ← World lab
          </Link>
          <span className="rounded-full bg-white/10 px-3 py-1 text-2xs font-semibold tracking-wide text-mint-ink uppercase">
            host moderation
          </span>
        </div>
        <section className="glass rounded-2xl p-4">
          <h1 className="headline text-3xl">Moderation lab</h1>
          <p className="mt-1 text-sm text-muted">
            Operator-only view of a reference host&apos;s open player reports, bans and mutes. Admin tokens are shared
            operator secrets; they stay in this page&apos;s memory and are never saved or included in client bundles.
          </p>
          <form
            className="mt-3 flex flex-wrap items-end gap-2"
            onSubmit={(event) => {
              event.preventDefault();
              void load();
            }}
          >
            <label className="min-w-48 flex-1 text-2xs font-semibold text-muted" htmlFor="moderation-host">
              Host URL
              <input
                className="mt-1 w-full rounded-lg border border-white/10 bg-black/30 px-3 py-2 font-mono text-xs text-ink"
                data-testid="moderation-host"
                id="moderation-host"
                onChange={(event) => setHostInput(event.target.value)}
                spellCheck={false}
                value={hostInput}
              />
            </label>
            <label className="min-w-48 flex-1 text-2xs font-semibold text-muted" htmlFor="moderation-token">
              Admin token
              <input
                autoComplete="off"
                className="mt-1 w-full rounded-lg border border-white/10 bg-black/30 px-3 py-2 font-mono text-xs text-ink"
                data-testid="moderation-token"
                id="moderation-token"
                onChange={(event) => setAdminToken(event.target.value)}
                placeholder="Configured adminToken"
                spellCheck={false}
                type="password"
                value={adminToken}
              />
            </label>
            <button className="btn btn-ghost btn-sm text-ink" data-testid="moderation-set-host" onClick={applyHost} type="button">
              Set host
            </button>
            <button className="btn btn-secondary btn-sm" data-testid="moderation-load" disabled={busy} type="submit">
              {busy ? "Working…" : "Load"}
            </button>
          </form>
          <p className="mt-2 font-mono text-xs text-mint-ink" data-testid="moderation-status">
            {status}
          </p>
          {error ? (
            <p className="mt-1 text-xs text-danger" data-testid="moderation-error">
              {error}
            </p>
          ) : null}
        </section>

        <section className="glass rounded-2xl p-4" data-testid="moderation-reports">
          <h2 className="text-xs font-semibold tracking-wide text-muted uppercase">Open reports ({reports.length})</h2>
          <ul className="mt-2 flex flex-col gap-2 text-xs">
            {reports.map((report) => (
              <li className="rounded-lg border border-white/10 p-2" data-testid={`moderation-report-${report.reportId}`} key={report.reportId}>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="font-semibold">
                    {report.reason} · target {short(report.target)}
                  </span>
                  <span className="font-mono text-2xs text-muted">
                    {report.worldId} · {new Date(report.createdAt * 1000).toLocaleString()}
                  </span>
                </div>
                <p className="mt-1 text-muted">
                  reporter {short(report.reporter)} · target {report.target}
                </p>
                {report.detail ? <p className="mt-1">{report.detail}</p> : null}
                <div className="mt-2 flex flex-wrap gap-2">
                  <button
                    className="btn btn-ghost btn-sm text-ink"
                    disabled={busy}
                    onClick={() => void adminAction(`/reports/${report.reportId}/resolve`, { action: "dismiss" }, "Report dismissed.")}
                    type="button"
                  >
                    Dismiss
                  </button>
                  <button
                    className="btn btn-ghost btn-sm text-ink"
                    disabled={busy}
                    onClick={() => void adminAction(`/reports/${report.reportId}/resolve`, { action: "mute" }, "Report resolved: player muted.")}
                    type="button"
                  >
                    Mute target
                  </button>
                  <button
                    className="btn btn-secondary btn-sm"
                    disabled={busy}
                    onClick={() => void adminAction(`/reports/${report.reportId}/resolve`, { action: "ban" }, "Report resolved: target banned.")}
                    type="button"
                  >
                    Ban target
                  </button>
                </div>
              </li>
            ))}
            {reports.length === 0 ? <li className="text-muted">No open reports loaded.</li> : null}
          </ul>
        </section>

        <div className="grid gap-3 sm:grid-cols-2">
          <section className="glass rounded-2xl p-4" data-testid="moderation-banned">
            <h2 className="text-xs font-semibold tracking-wide text-muted uppercase">Banned ({banned.length})</h2>
            <ul className="mt-2 flex flex-col gap-1 text-xs">
              {banned.map((pubkey) => (
                <li className="flex items-center justify-between gap-2" key={pubkey}>
                  <span className="font-mono">{short(pubkey)}</span>
                  <button
                    className="btn btn-ghost btn-sm text-ink"
                    disabled={busy}
                    onClick={() => void adminAction("/moderation/unban", { pubkey }, "Player unbanned.")}
                    type="button"
                  >
                    Unban
                  </button>
                </li>
              ))}
              {banned.length === 0 ? <li className="text-muted">No bans loaded.</li> : null}
            </ul>
          </section>
          <section className="glass rounded-2xl p-4" data-testid="moderation-muted">
            <h2 className="text-xs font-semibold tracking-wide text-muted uppercase">Muted ({muted.length})</h2>
            <ul className="mt-2 flex flex-col gap-1 text-xs">
              {muted.map((pubkey) => (
                <li className="flex items-center justify-between gap-2" key={pubkey}>
                  <span className="font-mono">{short(pubkey)}</span>
                  <span className="flex gap-1">
                    <button
                      className="btn btn-ghost btn-sm text-ink"
                      disabled={busy}
                      onClick={() => void adminAction("/moderation/kick", { pubkey }, "Player kicked.")}
                      type="button"
                    >
                      Kick
                    </button>
                    <button
                      className="btn btn-ghost btn-sm text-ink"
                      disabled={busy}
                      onClick={() => void adminAction("/moderation/unmute", { pubkey }, "Player unmuted.")}
                      type="button"
                    >
                      Unmute
                    </button>
                  </span>
                </li>
              ))}
              {muted.length === 0 ? <li className="text-muted">No mutes loaded.</li> : null}
            </ul>
          </section>
        </div>

        <section className="glass rounded-2xl p-4">
          <p className="text-xs text-muted">
            This lab covers reports and host-wide bans/mutes/kick only. There are no player moderator roles, report
            history beyond the host&apos;s stored reports, cross-host moderation lists or appeals workflow yet. The player
            report form is in the World lab&apos;s <span className="text-ink">Private social &amp; groups</span> panel.
          </p>
        </section>
      </div>
    </main>
  );
}
