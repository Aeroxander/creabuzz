import {
  MAX_AMMO,
  MAX_HEALTH,
  SCORE_LIMIT,
  TEAM_NAMES,
} from "../shared/constants.js";
import type { ArenaPlayer, ArenaState } from "../shared/schema.js";

function element<T extends HTMLElement = HTMLElement>(id: string): T {
  const found = document.getElementById(id);
  if (!found) throw new Error(`missing #${id}`);
  return found as T;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function teamName(team: number): string {
  return TEAM_NAMES[team] ?? "Team";
}

function formatTime(ms: number): string {
  const seconds = Math.max(0, Math.ceil(ms / 1000));
  const minutes = Math.floor(seconds / 60);
  return `${minutes}:${String(seconds % 60).padStart(2, "0")}`;
}

export interface KillNotice {
  killer: string;
  victim: string;
  killerName: string;
  victimName: string;
  killerTeam: number;
  victimTeam: number;
}

/** All DOM readouts. The 3D view never touches this; events and the frame loop feed it. */
export class Hud {
  private readonly score0 = element("score-0");
  private readonly score1 = element("score-1");
  private readonly roundTime = element("round-time");
  private readonly roundLabel = element("round-label");
  private readonly health = element("health");
  private readonly healthFill = element("health-fill");
  private readonly ammo = element("ammo");
  private readonly kills = element("kills");
  private readonly deaths = element("deaths");
  private readonly deadNote = element("dead-note");
  private readonly killfeed = element("killfeed");
  private readonly roster = element("roster");
  private readonly hitmarkerEl = element("hitmarker");
  private readonly banner = element("banner");
  private readonly netStatus = element("net-status");
  private readonly hud = element("hud");
  private lastPhase = -1;
  private lastRosterAt = 0;
  private hitTimer: number | undefined;
  private bannerTimer: number | undefined;

  setVisible(visible: boolean): void {
    this.hud.hidden = !visible;
  }

  showNetStatus(text: string | null): void {
    this.netStatus.hidden = text === null;
    this.netStatus.textContent = text ?? "";
  }

  showBanner(text: string, durationMs = 2_400): void {
    this.banner.textContent = text;
    this.banner.hidden = false;
    if (this.bannerTimer !== undefined) window.clearTimeout(this.bannerTimer);
    this.bannerTimer = window.setTimeout(() => {
      this.banner.hidden = true;
      this.bannerTimer = undefined;
    }, durationMs);
  }

  hitmarker(killed: boolean): void {
    this.hitmarkerEl.classList.remove("show", "kill");
    void this.hitmarkerEl.offsetWidth;
    this.hitmarkerEl.classList.add("show");
    if (killed) this.hitmarkerEl.classList.add("kill");
    if (this.hitTimer !== undefined) window.clearTimeout(this.hitTimer);
    this.hitTimer = window.setTimeout(() => {
      this.hitmarkerEl.classList.remove("show", "kill");
      this.hitTimer = undefined;
    }, 210);
  }

  addKill(payload: unknown, selfId: string): void {
    if (!isRecord(payload)) return;
    const notice: KillNotice = {
      killer: typeof payload.killer === "string" ? payload.killer : "",
      victim: typeof payload.victim === "string" ? payload.victim : "",
      killerName:
        typeof payload.killerName === "string" ? payload.killerName : "Player",
      victimName:
        typeof payload.victimName === "string" ? payload.victimName : "Player",
      killerTeam:
        typeof payload.killerTeam === "number" ? payload.killerTeam : 0,
      victimTeam:
        typeof payload.victimTeam === "number" ? payload.victimTeam : 0,
    };
    const row = document.createElement("div");
    row.className = "kill-row";
    const killer = document.createElement("span");
    killer.className = "name";
    killer.style.color = notice.killerTeam === 1 ? "#ff9a55" : "#54e6ff";
    killer.textContent = notice.killer === selfId ? "You" : notice.killerName;
    const verb = document.createElement("span");
    verb.className = "weapon";
    verb.textContent = "eliminated";
    const victim = document.createElement("span");
    victim.className = "name";
    victim.style.color = notice.victimTeam === 1 ? "#ff9a55" : "#54e6ff";
    victim.textContent = notice.victim === selfId ? "You" : notice.victimName;
    row.append(killer, verb, victim);
    this.killfeed.appendChild(row);
    while (this.killfeed.children.length > 5) {
      this.killfeed.firstElementChild?.remove();
    }
    window.setTimeout(() => row.remove(), 5_500);
  }

  update(state: ArenaState, selfId: string, now: number): void {
    this.score0.textContent = String(state.team0Score);
    this.score1.textContent = String(state.team1Score);
    if (state.phase === 1) {
      this.roundTime.textContent = formatTime(state.roundTimeMs);
      this.roundLabel.textContent =
        state.winner === -1 ? "Round over" : `${teamName(state.winner)} wins`;
      if (this.lastPhase === 0) {
        this.showBanner(
          state.winner === -1
            ? "Round drawn — next round soon"
            : `${teamName(state.winner)} wins the round`,
        );
      }
    } else {
      this.roundTime.textContent = formatTime(state.roundTimeMs);
      this.roundLabel.textContent = `First to ${SCORE_LIMIT}`;
      if (this.lastPhase === 1) this.showBanner("New round");
    }
    this.lastPhase = state.phase;

    const self = state.players.get(selfId);
    if (!self) return;
    const hp = Math.max(0, Math.min(MAX_HEALTH, self.hp));
    this.health.textContent = String(Math.ceil(hp));
    this.healthFill.style.width = `${(hp / MAX_HEALTH) * 100}%`;
    this.healthFill.style.background =
      hp > 55
        ? "linear-gradient(90deg, #5cf0b0, #54e6ff)"
        : hp > 25
          ? "linear-gradient(90deg, #f4d35e, #ff9a55)"
          : "linear-gradient(90deg, #ff8a95, #ff5e6c)";
    if (!self.alive) {
      this.ammo.textContent = "—";
      this.deadNote.hidden = state.phase === 1;
      this.deadNote.textContent =
        state.phase === 1
          ? "Round over"
          : `Eliminated — respawning in ${Math.max(0, self.respawnTimer).toFixed(1)}s`;
    } else {
      this.deadNote.hidden = true;
      this.ammo.textContent =
        self.reloadTimer > 0 ? "Reloading…" : `${self.ammo} / ${MAX_AMMO}`;
    }
    this.kills.textContent = String(self.kills);
    this.deaths.textContent = String(self.deaths);

    if (now - this.lastRosterAt > 250) {
      this.lastRosterAt = now;
      this.renderRoster(state, selfId);
    }
  }

  private renderRoster(state: ArenaState, selfId: string): void {
    const rows: Array<{ id: string; player: ArenaPlayer }> = [];
    state.players.forEach((player, id) => {
      rows.push({ id, player });
    });
    rows.sort(
      (a, b) =>
        a.player.team - b.player.team || b.player.kills - a.player.kills,
    );
    this.roster.replaceChildren();
    for (const { id, player } of rows) {
      const row = document.createElement("div");
      row.className = `roster-row ${player.team === 1 ? "orange" : "cyan"}${
        player.alive ? "" : " dead"
      }`;
      const dot = document.createElement("span");
      dot.className = "dot";
      const name = document.createElement("strong");
      name.textContent = player.name || "Player";
      const score = document.createElement("span");
      score.textContent = `${player.kills}–${player.deaths}${id === selfId ? " · you" : ""}`;
      row.append(dot, name, score);
      this.roster.appendChild(row);
    }
  }
}
