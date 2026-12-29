import { KBD_CLASS } from "./styles";

/** Read-only "How to play" menu tab: controls and suggested activities. */
export function HowToPlayTab() {
  return (
    <div className="flex flex-col gap-3">
      <section className="rounded-2xl border border-white/10 bg-black/20 p-3">
        <h3 className="text-2xs font-semibold tracking-wide text-muted uppercase">Controls</h3>
        <dl className="mt-2 grid grid-cols-[auto_1fr] items-center gap-x-3 gap-y-1.5 text-xs text-muted">
          <dt>
            <span className={KBD_CLASS}>W A S D</span>
          </dt>
          <dd>Move (camera-relative)</dd>
          <dt>
            <span className={KBD_CLASS}>Shift</span>
          </dt>
          <dd>Run</dd>
          <dt>
            <span className={KBD_CLASS}>Space</span>
          </dt>
          <dd>Jump</dd>
          <dt>
            <span className={KBD_CLASS}>E</span>
          </dt>
          <dd>Talk, interact or tend the focused plot</dd>
          <dt>
            <span className={KBD_CLASS}>Drag</span>
          </dt>
          <dd>Orbit the camera — wheel zooms</dd>
        </dl>
        <p className="mt-2 text-2xs text-muted">
          On phones and tablets an on-screen pad, Jump and E buttons appear automatically.
        </p>
      </section>
      <section className="rounded-2xl border border-white/10 bg-black/20 p-3">
        <h3 className="text-2xs font-semibold tracking-wide text-muted uppercase">What to do</h3>
        <ul className="mt-2 flex list-disc flex-col gap-1 pl-4 text-xs text-muted">
          <li>Talk to villagers — they hand out errands, trades and directions.</li>
          <li>
            Garden: walk to a plot and press <span className={KBD_CLASS}>E</span> to claim, plant, water and harvest; rest
            at the bench to recover energy.
          </li>
          <li>
            Cookbook: open the Cookbook tab in this menu to cook crops into dishes, eat dishes for stamina or
            ship them for coins.
          </li>
          <li>Chat and emote from the bottom-right panel; invite a friend from the Friends button.</li>
          <li>Travel to another world from the World &amp; travel tab in this menu.</li>
        </ul>
      </section>
    </div>
  );
}
