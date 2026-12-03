/**
 * The full moderation dashboard, for the people who run the server, at `/admin`. It is the same dashboard the server
 * also serves on its own admin address, mounted here so it signs with the passkey this page already holds: a passkey
 * belongs to one address in the browser, and the admin address is another.
 *
 * The dashboard talks to the server's admin API at the address the server advertises, and every request is signed by
 * the signed-in person. Anyone else (signed out, not one of the people who run the server, no admin API here, a
 * passkey that needs unlocking, a check that did not finish) is told what is missing and offered the next step.
 */

import { useCallback, useState } from "react";
import { useRouter, useRouterState } from "@tanstack/react-router";
import { AdminDashboard, type SignInNeed } from "buzz-admin-web/embed";

import { SIGN_IN_EVENT } from "@/features/identity/lib/account-copy";
import { SignRecovery } from "@/features/identity/ui/SignRecovery";
import { APP_NAME } from "@/shared/constants/brand";
import { usePageMeta } from "@/shared/lib/page-meta";
import { Button } from "@/shared/ui/button";

import { signAdminRequest } from "../admin-dashboard-signer";
import { ADMIN_PAGE_PATH, whatIsMissing } from "../lib/operatorStatus";
import { useOperatorStatus } from "../use-escalated-reports";

/** Why the dashboard cannot open yet, and the one thing to do about it. */
function Missing({
  status,
  recheck,
}: {
  status: Parameters<typeof whatIsMissing>[0];
  recheck: () => void;
}) {
  const said = whatIsMissing(status);
  return (
    <section
      aria-labelledby="admin-missing-heading"
      className="mx-auto flex w-full max-w-xl flex-col items-start gap-2 px-4 py-12 text-sm"
      data-outcome={status.kind}
      data-testid="admin-missing"
    >
      <h1
        className="text-lg font-semibold text-black dark:text-white"
        id="admin-missing-heading"
      >
        {said.title}
      </h1>
      {/* Always a status region: the same paragraph holds "checking" and then the outcome, and a region that appears
          with its text already in it is not announced. */}
      <p className="text-black/60 dark:text-muted-foreground" role="status">
        {said.body}
      </p>
      {said.next === "sign-in" ? (
        <Button
          onClick={() => window.dispatchEvent(new Event(SIGN_IN_EVENT))}
          size="sm"
          type="button"
        >
          Sign in
        </Button>
      ) : null}
      {said.next === "unlock" ? (
        <>
          <SignRecovery
            autoResume
            onUnlocked={recheck}
            showHeadline={false}
            testId="admin-unlock"
          />
          <Button onClick={recheck} size="sm" type="button" variant="outline">
            Check again
          </Button>
        </>
      ) : null}
      {said.next === "retry" ? (
        <Button onClick={recheck} size="sm" type="button">
          Try again
        </Button>
      ) : null}
    </section>
  );
}

function Dashboard({ origin }: { origin: string }) {
  const router = useRouter();
  const pathname = useRouterState({ select: (s) => s.location.pathname });
  // Set when a request could not be signed (the passkey locked again mid-session). The unlock goes above the
  // dashboard, in this page, because the dashboard's own styles stay inside it.
  const [need, setNeed] = useState<SignInNeed | null>(null);
  const navigate = useCallback(
    (url: string) => router.history.push(url),
    [router],
  );
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      {need ? (
        <div
          className="border-b border-black/10 bg-white px-4 py-3 dark:border-white/10 dark:bg-black"
          data-testid="admin-sign-in-needed"
        >
          <SignRecovery
            autoResume
            message={need.message}
            onUnlocked={need.retry}
            testId="admin-resume"
          />
        </div>
      ) : null}
      <AdminDashboard
        basePath={ADMIN_PAGE_PATH}
        navigate={navigate}
        onNeedSignIn={setNeed}
        origin={origin}
        pathname={pathname}
        sign={signAdminRequest}
      />
    </div>
  );
}

export function AdminDashboardPage() {
  const { status, recheck } = useOperatorStatus();
  usePageMeta({
    title: `Server dashboard · ${APP_NAME}`,
    description: "Reports and feedback for the people who run this server.",
  });
  if (status.kind === "operator") return <Dashboard origin={status.origin} />;
  return <Missing recheck={recheck} status={status} />;
}
