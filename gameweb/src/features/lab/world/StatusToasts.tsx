/** Connection, identity, view and command error toasts shown under the top bar. */
export function StatusToasts({
  connectionError,
  reconnecting,
  identityError,
  viewError,
  commandError,
  onRetry,
}: {
  connectionError: string | null;
  reconnecting: boolean;
  identityError: string | null;
  viewError: string | null;
  commandError: string | null;
  onRetry: () => void;
}) {
  return (
    <>
      {connectionError ? (
        <p
          className="glass-text pointer-events-auto rounded-xl border border-danger/40 px-3 py-2 text-xs text-danger"
          data-testid="world-lab-connection-error"
        >
          {connectionError}
        </p>
      ) : null}
      {reconnecting ? (
        <p
          className="glass-text pointer-events-auto rounded-xl border border-warn/40 px-3 py-2 text-xs text-warn"
          data-testid="world-lab-reconnecting"
        >
          Connection lost — waiting for the host to come back. Your saved position, crops, inventory and energy will
          resync automatically.{" "}
          <button
            className="underline"
            data-testid="world-lab-reconnect-now"
            onClick={onRetry}
            type="button"
          >
            Retry now
          </button>
        </p>
      ) : null}
      {identityError ? (
        <p
          className="glass-text pointer-events-auto rounded-xl border border-danger/40 px-3 py-2 text-xs text-danger"
          data-testid="world-lab-identity-error"
        >
          {identityError}
        </p>
      ) : null}
      {viewError ? (
        <p
          className="glass-text pointer-events-auto rounded-xl border border-warn/40 px-3 py-2 text-xs text-warn"
          data-testid="world-lab-view-error"
        >
          WebGPU could not start: {viewError}. The HUD still works; try Chrome, Edge or Safari with WebGPU.
        </p>
      ) : null}
      {commandError ? (
        <p
          className="glass-text pointer-events-auto rounded-xl border border-warn/40 px-3 py-2 text-xs text-warn"
          data-testid="world-lab-command-error"
        >
          {commandError}
        </p>
      ) : null}
    </>
  );
}
