/**
 * A momentary on-screen control for touch/small screens. Pointer capture keeps the press active while a finger
 * drifts, and pointerup/cancel/lost-capture always release the held movement key so the avatar cannot get stuck.
 */
function HoldButton({
  label,
  testId,
  onPress,
  onRelease,
  children,
}: {
  label: string;
  testId: string;
  onPress: () => void;
  onRelease: () => void;
  children: string;
}) {
  return (
    <button
      aria-label={label}
      className="flex size-12 touch-none items-center justify-center rounded-full border border-white/20 bg-black/55 text-lg font-semibold text-ink backdrop-blur select-none active:bg-white/20"
      data-testid={testId}
      onContextMenu={(event) => event.preventDefault()}
      onLostPointerCapture={onRelease}
      onPointerCancel={onRelease}
      onPointerDown={(event) => {
        event.preventDefault();
        try {
          event.currentTarget.setPointerCapture(event.pointerId);
        } catch {
          // Synthetic pointers may not be capturable; pointerup still releases.
        }
        onPress();
      }}
      onPointerUp={(event) => {
        event.preventDefault();
        onRelease();
      }}
      type="button"
    >
      {children}
    </button>
  );
}

/** On-screen movement pad plus Jump and E buttons for touch and narrow viewports. */
export function TouchControls({
  onPressKey,
  onReleaseKey,
  onJump,
  onInteract,
}: {
  onPressKey: (code: string) => void;
  onReleaseKey: (code: string) => void;
  onJump: () => void;
  onInteract: () => void;
}) {
  return (
    <div
      className="pointer-events-none fixed inset-x-0 z-30 flex items-end justify-between gap-3 px-4 pb-2"
      data-testid="world-touch-controls"
      style={{ bottom: "calc(env(safe-area-inset-bottom, 0px) + 8px)" }}
    >
      <div className="pointer-events-auto grid grid-cols-3 gap-1.5" data-testid="world-touch-dpad">
        <span aria-hidden="true" />
        <HoldButton
          label="Move forward"
          onPress={() => onPressKey("KeyW")}
          onRelease={() => onReleaseKey("KeyW")}
          testId="world-touch-forward"
        >
          ↑
        </HoldButton>
        <span aria-hidden="true" />
        <HoldButton
          label="Move left"
          onPress={() => onPressKey("KeyA")}
          onRelease={() => onReleaseKey("KeyA")}
          testId="world-touch-left"
        >
          ←
        </HoldButton>
        <span aria-hidden="true" className="flex size-12 items-center justify-center text-2xs text-muted select-none">
          Move
        </span>
        <HoldButton
          label="Move right"
          onPress={() => onPressKey("KeyD")}
          onRelease={() => onReleaseKey("KeyD")}
          testId="world-touch-right"
        >
          →
        </HoldButton>
        <span aria-hidden="true" />
        <HoldButton
          label="Move back"
          onPress={() => onPressKey("KeyS")}
          onRelease={() => onReleaseKey("KeyS")}
          testId="world-touch-back"
        >
          ↓
        </HoldButton>
        <span aria-hidden="true" />
      </div>
      <div className="pointer-events-auto flex items-end gap-2">
        <button
          aria-label="Jump"
          className="flex size-14 touch-none items-center justify-center rounded-full border border-white/20 bg-black/55 text-xs font-semibold text-ink backdrop-blur select-none active:bg-white/20"
          data-testid="world-touch-jump"
          onClick={onJump}
          type="button"
        >
          Jump
        </button>
        <button
          aria-label="Interact"
          className="flex size-16 touch-none items-center justify-center rounded-full border border-mint-ink/50 bg-mint-ink/20 text-lg font-semibold text-mint-ink backdrop-blur select-none active:bg-mint-ink/35"
          data-testid="world-touch-interact"
          onClick={onInteract}
          type="button"
        >
          E
        </button>
      </div>
    </div>
  );
}
