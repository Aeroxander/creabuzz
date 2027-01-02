import {
  PLAN_STALE_NOTICE,
  describeRevisionPlan,
  planCardModel,
  revisionPlanTitle,
  type PlanCardModel,
  type PlanUiState,
} from "./plan";
import {
  HUB_EMOTES,
  HUB_REACTIONS,
  describeRevision,
  formatRevisionTime,
  shortPubkey,
  type HubChatMessage,
  type HubEmote,
  type HubHistoryEntry,
  type HubPlan,
  type HubPortal,
  type HubPortalSummary,
  type HubReaction,
} from "./protocol";
import { emoteLabel, reactionLabel } from "./social";

export type ConnectionState =
  | "connecting"
  | "connected"
  | "disconnected"
  | "error";

export interface HudCallbacks {
  onSubmitPrompt(text: string): void;
  onPreviewPrompt(text: string): void;
  onApplyPlan(): void;
  onConfirmApply(): void;
  onDismissConfirm(): void;
  onCancelPlan(): void;
  onEditPlanPrompt(): void;
  onAskAgain(): void;
  onSuggestionChip(text: string): void;
  onDismissPlan(): void;
  onChat(text: string): void;
  onRollback(revision: number): void;
  onEnterPortal(portalId: string, source: "panel" | "key"): void;
  onCloseOverlay(): void;
  onRetry(): void;
  onReconnect(): void;
  onJoinWithoutInvite(): void;
  onCreateInvite(): void;
  onEmote(emote: HubEmote): void;
  onReact(emoji: HubReaction): void;
  onOpenForge(): void;
  onForgeKeep(): void;
  onForgeEdit(): void;
  onForgeNewPrompt(): void;
}

export interface PortalOverlayState {
  open: boolean;
  portalId: string | null;
  label: string | null;
  gameName: string | null;
  url: string | null;
  forge: boolean;
}

interface PromptResultSnapshot {
  kind: "idle" | "pending" | "ok" | "error";
  text: string;
}

const TEMPLATE = `
<div class="hud">
  <header class="topbar">
    <div class="brand">
      <span class="brand-mark" aria-hidden="true"></span>
      <div class="brand-text">
        <div class="brand-kicker">Creaton hub</div>
        <div class="brand-title" data-el="worldName">The Commons</div>
      </div>
    </div>
    <div class="status-group">
      <span class="chip status-chip" data-el="connectionChip"><i class="dot"></i><span data-el="connectionText">Connecting…</span></span>
      <span class="chip">rev <b data-el="revision">0</b></span>
      <span class="chip"><b data-el="playerCount">0</b> here</span>
    </div>
    <div class="identity" title="Dev identity (Nostr pubkey)">
      <span class="identity-name" data-el="identityName">…</span>
      <span class="identity-key" data-el="identityKey"></span>
    </div>
  </header>

  <aside class="panel revisions-panel" aria-label="World history">
    <div class="panel-head">
      <div>
        <h2>World history</h2>
        <p>Every edit is a revision. Restore any earlier one.</p>
      </div>
      <span class="rev-badge">r<span data-el="revisionPanel">0</span></span>
    </div>
    <div class="history-error" data-el="historyError" role="alert" hidden></div>
    <ol class="revision-list" data-el="history"></ol>
  </aside>

  <aside class="right-stack">
    <section class="panel plan-panel" data-el="planPanel" data-phase="idle" aria-label="Plan preview" hidden>
      <div class="panel-head">
        <div>
          <h2>Plan preview</h2>
          <p class="plan-prompt" data-el="planPromptText"></p>
        </div>
        <span class="plan-badge" data-el="planBadge" hidden></span>
      </div>
      <div class="plan-body" data-el="planBody" aria-live="polite"></div>
    </section>
    <section class="panel portals-panel" aria-label="Play portals">
      <div class="panel-head">
        <div>
          <h2>Play portals</h2>
          <p>Step through to a Play game.</p>
        </div>
        <div class="panel-actions">
          <button type="button" class="invite-open-btn" data-el="inviteButton" aria-label="Create an invite link" title="Invite a friend with a link">Invite</button>
          <button type="button" class="forge-open-btn" data-el="forgeButton" aria-label="Open the game forge" title="Open the game forge (F)">Forge <kbd>F</kbd></button>
        </div>
      </div>
      <div class="portal-list" data-el="portals"></div>
      <div class="invite-card" data-el="inviteCard" hidden>
        <div class="invite-head">
          <span class="invite-title">Invite a friend</span>
          <button type="button" class="invite-close" data-el="inviteClose" aria-label="Close invite link">×</button>
        </div>
        <div class="invite-status" data-el="inviteStatus" role="status"></div>
        <div class="invite-link-row" data-el="inviteLinkRow" hidden>
          <input data-el="inviteLink" type="text" readonly aria-label="Invite link" />
          <button type="button" class="invite-copy" data-el="inviteCopy">Copy</button>
        </div>
      </div>
    </section>
    <section class="panel chat-panel" aria-label="Chat">
      <div class="panel-head">
        <div>
          <h2>Chat</h2>
          <p>Press <kbd>Enter</kbd> to talk.</p>
        </div>
      </div>
      <div class="chat-messages" data-el="chat" aria-live="polite"></div>
      <form class="chat-form" data-el="chatForm">
        <input data-el="chatInput" type="text" maxlength="240" placeholder="Say something…" autocomplete="off" />
        <button type="submit">Send</button>
      </form>
    </section>
  </aside>

  <form class="prompt-bar" data-el="promptForm">
    <div class="prompt-row">
      <span class="prompt-icon" aria-hidden="true">✦</span>
      <input data-el="promptInput" type="text" maxlength="280" placeholder="Describe a change: make the benches blue" autocomplete="off" spellcheck="false" />
      <button type="submit" data-el="promptPreview" class="prompt-primary">Preview</button>
      <button type="button" data-el="promptSubmit" class="prompt-secondary">Apply directly</button>
    </div>
    <div class="prompt-foot">
      <span class="prompt-hint">Preview: “make the benches blue” · “remove all the trees” — Apply directly: place bench at 4 -3 · move &lt;id&gt; to &lt;x&gt; &lt;z&gt; · remove &lt;id&gt; · undo</span>
      <span class="prompt-result" data-el="promptResult"></span>
    </div>
  </form>

  <div class="social-bar" data-el="socialBar" role="toolbar" aria-label="Emotes and reactions">
    <div class="social-group" data-el="emoteButtons" role="group" aria-label="Emotes"></div>
    <span class="social-sep" aria-hidden="true"></span>
    <div class="social-group" data-el="reactButtons" role="group" aria-label="Reactions"></div>
  </div>

  <div class="portal-prompt" data-el="portalPrompt" hidden></div>
  <div class="toast-stack" data-el="toasts" aria-live="polite"></div>

  <div class="banner" data-el="banner" role="alert" hidden>
    <span data-el="bannerText"></span>
    <button type="button" data-el="bannerAction" hidden></button>
  </div>

  <div class="boot" data-el="boot">
    <div class="boot-card">
      <div class="spinner" aria-hidden="true"></div>
      <div class="boot-title">Entering the hub…</div>
      <div class="boot-sub" data-el="bootHost"></div>
    </div>
  </div>

  <div class="portal-overlay" data-el="portalOverlay" hidden>
    <div class="portal-frame" role="dialog" aria-modal="true" aria-label="Play portal">
      <header class="portal-header">
        <div>
          <div class="portal-kicker">Play portal</div>
          <div class="portal-title"><span data-el="overlayLabel"></span> <span class="arrow">→</span> <span data-el="overlayGame"></span></div>
          <div class="portal-url" data-el="overlayUrl"></div>
        </div>
        <div class="portal-actions">
          <a data-el="overlayLink" target="_blank" rel="noopener noreferrer" class="btn-link">Open in new tab ↗</a>
          <button type="button" data-el="overlayClose" class="btn-close">Close</button>
        </div>
      </header>
      <div class="overlay-forge-bar" data-el="overlayForgeBar" hidden>
        <span class="overlay-forge-text">Forged from your prompt</span>
        <div class="overlay-forge-actions">
          <button type="button" class="overlay-forge-keep" data-el="overlayForgeKeep">Keep this game</button>
          <button type="button" class="btn-close" data-el="overlayForgeEdit">Edit &amp; regenerate</button>
          <button type="button" class="btn-close" data-el="overlayForgeAgain">Try again</button>
        </div>
      </div>
      <div class="portal-load-warning" data-el="overlayWarning" role="alert" hidden>This game couldn't load inside the hub. Open it in a new tab instead.</div>
      <iframe data-el="overlayIframe" title="Play game" allow="fullscreen; autoplay; gamepad"></iframe>
    </div>
  </div>

  <aside class="forge-drawer" data-el="forgeDrawer" hidden></aside>
</div>
`;

function safePortalUrl(raw: string): string | null {
  const value = raw.trim();
  if (value.length === 0) return null;
  if (value.startsWith("/")) return value;
  try {
    const parsed = new URL(value);
    return parsed.protocol === "http:" || parsed.protocol === "https:"
      ? parsed.toString()
      : null;
  } catch {
    return null;
  }
}

export class Hud {
  private readonly root: HTMLElement;
  private readonly callbacks: HudCallbacks;
  private readonly chatMessages: HubChatMessage[] = [];
  private readonly seenChat = new Set<string>();
  private portals: HubPortal[] = [];
  private currentRevision = 0;
  private overlayPortal: HubPortalSummary | null = null;
  private overlayUrl: string | null = null;
  private overlayIsForge = false;
  private overlayLoaded = false;
  private overlayLoadTimer: number | null = null;
  private promptResult: PromptResultSnapshot = { kind: "idle", text: "" };
  private historyBusy = false;
  private historySignature = "";
  private historyErrorText: string | null = null;
  private bannerAction: "retry" | "reconnect" | "no-invite" | null = null;
  private bannerMessage: string | null = null;
  private promptBusy = false;
  private previewBusy = false;
  private readonly activity: Array<{ text: string; at: number }> = [];

  private readonly worldName: HTMLElement;
  private readonly connectionChip: HTMLElement;
  private readonly connectionText: HTMLElement;
  private readonly revisionText: HTMLElement;
  private readonly playerCountText: HTMLElement;
  private readonly identityName: HTMLElement;
  private readonly identityKey: HTMLElement;
  private readonly revisionPanel: HTMLElement;
  private readonly historyErrorEl: HTMLElement;
  private readonly historyList: HTMLElement;
  private readonly portalList: HTMLElement;
  private readonly chatList: HTMLElement;
  private readonly chatForm: HTMLFormElement;
  private readonly chatInput: HTMLInputElement;
  private readonly promptForm: HTMLFormElement;
  private readonly promptInput: HTMLInputElement;
  private readonly promptPreview: HTMLButtonElement;
  private readonly promptSubmit: HTMLButtonElement;
  private readonly promptResultEl: HTMLElement;
  private readonly planPanel: HTMLElement;
  private readonly planPromptText: HTMLElement;
  private readonly planBadge: HTMLElement;
  private readonly planBody: HTMLElement;
  private readonly portalPrompt: HTMLElement;
  private readonly toastStack: HTMLElement;
  private readonly banner: HTMLElement;
  private readonly bannerText: HTMLElement;
  private readonly bannerActionEl: HTMLButtonElement;
  private readonly boot: HTMLElement;
  private readonly bootHost: HTMLElement;
  private readonly overlay: HTMLElement;
  private readonly overlayLabel: HTMLElement;
  private readonly overlayGame: HTMLElement;
  private readonly overlayUrlEl: HTMLElement;
  private readonly overlayLink: HTMLAnchorElement;
  private readonly overlayIframe: HTMLIFrameElement;
  private readonly overlayWarning: HTMLElement;
  private readonly overlayForgeBar: HTMLElement;
  private readonly overlayForgeKeep: HTMLButtonElement;
  private readonly overlayForgeEdit: HTMLButtonElement;
  private readonly overlayForgeAgain: HTMLButtonElement;
  private readonly forgeButton: HTMLButtonElement;
  private readonly forgeDrawer: HTMLElement;
  private readonly inviteButton: HTMLButtonElement;
  private readonly inviteCard: HTMLElement;
  private readonly inviteStatus: HTMLElement;
  private readonly inviteLink: HTMLInputElement;
  private readonly inviteLinkRow: HTMLElement;
  private readonly inviteCopy: HTMLButtonElement;

  constructor(root: HTMLElement, callbacks: HudCallbacks) {
    this.root = root;
    this.callbacks = callbacks;
    root.innerHTML = TEMPLATE;
    const find = <T extends HTMLElement>(name: string): T => {
      const node = root.querySelector<T>(`[data-el="${name}"]`);
      if (!node) throw new Error(`hubweb: HUD element "${name}" is missing`);
      return node;
    };
    this.worldName = find("worldName");
    this.connectionChip = find("connectionChip");
    this.connectionText = find("connectionText");
    this.revisionText = find("revision");
    this.playerCountText = find("playerCount");
    this.identityName = find("identityName");
    this.identityKey = find("identityKey");
    this.revisionPanel = find("revisionPanel");
    this.historyErrorEl = find("historyError");
    this.historyList = find("history");
    this.portalList = find("portals");
    this.chatList = find("chat");
    this.chatForm = find<HTMLFormElement>("chatForm");
    this.chatInput = find<HTMLInputElement>("chatInput");
    this.promptForm = find<HTMLFormElement>("promptForm");
    this.promptInput = find<HTMLInputElement>("promptInput");
    this.promptPreview = find<HTMLButtonElement>("promptPreview");
    this.promptSubmit = find<HTMLButtonElement>("promptSubmit");
    this.promptResultEl = find("promptResult");
    this.planPanel = find("planPanel");
    this.planPromptText = find("planPromptText");
    this.planBadge = find("planBadge");
    this.planBody = find("planBody");
    this.portalPrompt = find("portalPrompt");
    this.toastStack = find("toasts");
    this.banner = find("banner");
    this.bannerText = find("bannerText");
    this.bannerActionEl = find<HTMLButtonElement>("bannerAction");
    this.boot = find("boot");
    this.bootHost = find("bootHost");
    this.overlay = find("portalOverlay");
    this.overlayLabel = find("overlayLabel");
    this.overlayGame = find("overlayGame");
    this.overlayUrlEl = find("overlayUrl");
    this.overlayLink = find<HTMLAnchorElement>("overlayLink");
    this.overlayIframe = find<HTMLIFrameElement>("overlayIframe");
    this.overlayWarning = find("overlayWarning");
    this.overlayForgeBar = find("overlayForgeBar");
    this.overlayForgeKeep = find<HTMLButtonElement>("overlayForgeKeep");
    this.overlayForgeEdit = find<HTMLButtonElement>("overlayForgeEdit");
    this.overlayForgeAgain = find<HTMLButtonElement>("overlayForgeAgain");
    this.forgeButton = find<HTMLButtonElement>("forgeButton");
    this.forgeDrawer = find("forgeDrawer");
    this.inviteButton = find<HTMLButtonElement>("inviteButton");
    this.inviteCard = find("inviteCard");
    this.inviteStatus = find("inviteStatus");
    this.inviteLink = find<HTMLInputElement>("inviteLink");
    this.inviteLinkRow = find("inviteLinkRow");
    this.inviteCopy = find<HTMLButtonElement>("inviteCopy");

    this.promptForm.addEventListener("submit", (event) => {
      event.preventDefault();
      this.callbacks.onPreviewPrompt(this.promptInput.value);
    });
    this.promptSubmit.addEventListener("click", () => {
      this.callbacks.onSubmitPrompt(this.promptInput.value);
    });
    this.chatForm.addEventListener("submit", (event) => {
      event.preventDefault();
      this.callbacks.onChat(this.chatInput.value);
    });
    this.bannerActionEl.addEventListener("click", () => {
      if (this.bannerAction === "retry") this.callbacks.onRetry();
      if (this.bannerAction === "reconnect") this.callbacks.onReconnect();
      if (this.bannerAction === "no-invite")
        this.callbacks.onJoinWithoutInvite();
    });
    find("overlayClose").addEventListener("click", () =>
      this.callbacks.onCloseOverlay(),
    );
    this.forgeButton.addEventListener("click", () =>
      this.callbacks.onOpenForge(),
    );
    this.inviteButton.addEventListener("click", () =>
      this.callbacks.onCreateInvite(),
    );
    this.inviteCopy.addEventListener("click", () => {
      void this.copyInviteLink();
    });
    find("inviteClose").addEventListener("click", () => {
      this.inviteCard.hidden = true;
    });
    this.buildSocialBar(find("emoteButtons"), find("reactButtons"));
    this.overlayForgeKeep.addEventListener("click", () =>
      this.callbacks.onForgeKeep(),
    );
    this.overlayForgeEdit.addEventListener("click", () =>
      this.callbacks.onForgeEdit(),
    );
    this.overlayForgeAgain.addEventListener("click", () =>
      this.callbacks.onForgeNewPrompt(),
    );
    this.overlayIframe.addEventListener("load", () => {
      this.overlayLoaded = true;
      this.clearOverlayLoadTimer();
      this.overlayWarning.hidden = true;
    });
    document.addEventListener("keydown", (event) => {
      if (event.key !== "Escape") return;
      if (this.isOverlayOpen()) {
        event.preventDefault();
        this.callbacks.onCloseOverlay();
      } else if (document.activeElement === this.chatInput) {
        this.chatInput.blur();
      } else if (document.activeElement === this.promptInput) {
        this.promptInput.blur();
      }
    });
  }

  setWorldName(name: string, hostUrl?: string): void {
    this.worldName.textContent = name;
    document.title = `${name} — Creaton Hub`;
    if (hostUrl) this.bootHost.textContent = hostUrl;
  }

  setIdentity(name: string, pubkey: string): void {
    this.identityName.textContent = name;
    this.identityKey.textContent = shortPubkey(pubkey);
    this.identityKey.title = pubkey;
  }

  setConnection(state: ConnectionState, text?: string): void {
    this.connectionChip.dataset.state = state;
    const labels: Record<ConnectionState, string> = {
      connecting: "Connecting…",
      connected: "Connected",
      disconnected: "Disconnected",
      error: "Offline",
    };
    this.connectionText.textContent = text ?? labels[state];
  }

  setStats(revision: number, playerCount: number): void {
    this.currentRevision = revision;
    this.revisionText.textContent = String(revision);
    this.revisionPanel.textContent = String(revision);
    this.playerCountText.textContent = String(playerCount);
  }

  setPortals(portals: HubPortal[]): void {
    const signature = portals
      .map(
        (portal) =>
          `${portal.id}|${portal.label}|${portal.target.gameName}|${portal.target.url}`,
      )
      .join(";");
    const previous = this.portals
      .map(
        (portal) =>
          `${portal.id}|${portal.label}|${portal.target.gameName}|${portal.target.url}`,
      )
      .join(";");
    this.portals = portals;
    if (signature === previous && this.portalList.childElementCount > 0) return;
    this.portalList.replaceChildren();
    if (portals.length === 0) {
      const empty = document.createElement("p");
      empty.className = "empty-note";
      empty.textContent = "No portals configured on this host.";
      this.portalList.append(empty);
      return;
    }
    for (const portal of portals) {
      const button = document.createElement("button");
      button.type = "button";
      button.className = "portal-button";
      button.dataset.portalId = portal.id;
      const dot = document.createElement("span");
      dot.className = "portal-dot";
      const text = document.createElement("span");
      text.className = "portal-button-text";
      const label = document.createElement("span");
      label.className = "portal-button-label";
      label.textContent = portal.label;
      const game = document.createElement("span");
      game.className = "portal-button-game";
      game.textContent = portal.target.gameName;
      text.append(label, game);
      const arrow = document.createElement("span");
      arrow.className = "portal-button-arrow";
      arrow.textContent = "Enter →";
      button.append(dot, text, arrow);
      button.addEventListener("click", () =>
        this.callbacks.onEnterPortal(portal.id, "panel"),
      );
      this.portalList.append(button);
    }
  }

  setHistory(
    history: HubHistoryEntry[],
    currentRevision: number,
    selfPubkey: string,
  ): void {
    this.currentRevision = currentRevision;
    this.revisionPanel.textContent = String(currentRevision);
    const signature = `${currentRevision}|${selfPubkey}|${history
      .map(
        (entry) =>
          `${entry.revision}|${entry.at}|${entry.authorPubkey}|${entry.authorName}|${entry.prompt ?? ""}|${entry.rollbackOf ?? ""}|${entry.opCount}|${entry.plan?.planId ?? ""}|${entry.plan?.provider ?? ""}|${entry.plan?.model ?? ""}|${entry.plan?.confidence ?? ""}`,
      )
      .join(";")}`;
    if (
      history.length > 0 &&
      signature === this.historySignature &&
      this.historyList.childElementCount > 0
    )
      return;
    this.historySignature = signature;
    this.historyList.replaceChildren();
    if (history.length === 0) {
      const empty = document.createElement("li");
      empty.className = "empty-note";
      empty.textContent = "No revisions yet.";
      this.historyList.append(empty);
      return;
    }
    const ordered = [...history].sort((a, b) => b.revision - a.revision);
    for (const entry of ordered) {
      const isCurrent = entry.revision === currentRevision;
      const item = document.createElement("li");
      item.className = `rev-item${isCurrent ? " is-current" : ""}`;
      item.dataset.revision = String(entry.revision);

      const number = document.createElement("span");
      number.className = "rev-number";
      number.textContent = `r${entry.revision}`;

      const body = document.createElement("div");
      body.className = "rev-body";
      const meta = document.createElement("div");
      meta.className = "rev-meta";
      const author = document.createElement("span");
      author.className = "rev-author";
      author.textContent =
        entry.authorPubkey === selfPubkey
          ? `${entry.authorName} (you)`
          : entry.authorName;
      const time = document.createElement("time");
      time.className = "rev-time";
      const formatted = formatRevisionTime(entry.at);
      if (formatted) time.textContent = formatted;
      meta.append(author);
      if (entry.plan) {
        const planBadge = document.createElement("span");
        planBadge.className = "rev-plan";
        planBadge.dataset.provider = entry.plan.provider;
        planBadge.textContent = describeRevisionPlan(entry.plan);
        planBadge.title = revisionPlanTitle(entry.plan);
        meta.append(planBadge);
      }
      if (formatted) meta.append(time);
      const description = document.createElement("div");
      description.className = "rev-desc";
      description.textContent = describeRevision(entry);
      body.append(meta, description);
      if (entry.rollbackOf !== undefined && entry.prompt) {
        const extra = document.createElement("div");
        extra.className = "rev-extra";
        extra.textContent = `Restored r${entry.rollbackOf}`;
        body.append(extra);
      }

      item.append(number, body);
      if (isCurrent) {
        const badge = document.createElement("span");
        badge.className = "rev-current";
        badge.textContent = "Current";
        item.append(badge);
      } else {
        const restore = document.createElement("button");
        restore.type = "button";
        restore.className = "rev-restore";
        restore.textContent = this.historyBusy ? "Restoring…" : "Restore";
        restore.title = `Restore the world to revision r${entry.revision}`;
        restore.disabled = this.historyBusy || entry.revision > currentRevision;
        restore.addEventListener("click", () =>
          this.callbacks.onRollback(entry.revision),
        );
        item.append(restore);
      }
      this.historyList.append(item);
    }
  }

  setHistoryBusy(busy: boolean): void {
    this.historyBusy = busy;
    for (const button of this.historyList.querySelectorAll<HTMLButtonElement>(
      ".rev-restore",
    )) {
      button.disabled = busy;
      button.textContent = busy ? "Restoring…" : "Restore";
    }
  }

  setHistoryError(text: string | null): void {
    this.historyErrorText = text;
    if (text === null || text.length === 0) {
      this.historyErrorEl.hidden = true;
      this.historyErrorEl.textContent = "";
      return;
    }
    this.historyErrorEl.hidden = false;
    this.historyErrorEl.textContent = text;
  }

  getHistoryError(): string | null {
    return this.historyErrorText;
  }

  appendChat(message: HubChatMessage, own: boolean): void {
    const key = `${message.from}|${message.at}|${message.text}`;
    if (this.seenChat.has(key)) return;
    this.seenChat.add(key);
    this.chatMessages.push(message);
    if (this.chatMessages.length > 120) {
      const dropped = this.chatMessages.shift();
      if (dropped)
        this.seenChat.delete(`${dropped.from}|${dropped.at}|${dropped.text}`);
    }
    const row = document.createElement("div");
    row.className = `chat-msg${own ? " is-own" : ""}`;
    const head = document.createElement("div");
    head.className = "chat-head";
    const name = document.createElement("span");
    name.className = "chat-name";
    name.textContent = own ? `${message.name} (you)` : message.name;
    const time = document.createElement("time");
    time.className = "chat-time";
    time.textContent = formatRevisionTime(message.at);
    head.append(name, time);
    const text = document.createElement("div");
    text.className = "chat-text";
    text.textContent = message.text;
    row.append(head, text);
    this.chatList.append(row);
    while (this.chatList.childElementCount > 80)
      this.chatList.firstElementChild?.remove();
    this.chatList.scrollTop = this.chatList.scrollHeight;
  }

  clearChat(): void {
    this.chatMessages.length = 0;
    this.seenChat.clear();
    this.chatList.replaceChildren();
  }

  /** Add a join/leave line to the chat/activity feed. */
  appendPresence(text: string, at?: number): void {
    const entryAt = at ?? Math.floor(Date.now() / 1000);
    this.activity.push({ text, at: entryAt });
    if (this.activity.length > 80) this.activity.shift();
    const row = document.createElement("div");
    row.className = "chat-presence";
    const label = document.createElement("span");
    label.textContent = text;
    const time = document.createElement("time");
    time.className = "chat-time";
    const formatted = formatRevisionTime(entryAt);
    if (formatted) time.textContent = formatted;
    row.append(label, time);
    this.chatList.append(row);
    while (this.chatList.childElementCount > 80)
      this.chatList.firstElementChild?.remove();
    this.chatList.scrollTop = this.chatList.scrollHeight;
  }

  getActivitySnapshot(): Array<{ text: string; at: number }> {
    return this.activity.map((entry) => ({ ...entry }));
  }

  private buildSocialBar(emotes: HTMLElement, reacts: HTMLElement): void {
    for (const emote of HUB_EMOTES) {
      const button = document.createElement("button");
      button.type = "button";
      button.className = "social-btn emote-btn";
      button.dataset.emote = emote;
      button.textContent = emoteLabel(emote);
      button.setAttribute("aria-label", `Emote: ${emoteLabel(emote)}`);
      button.addEventListener("click", () => {
        this.callbacks.onEmote(emote);
        button.blur();
      });
      emotes.append(button);
    }
    for (const emoji of HUB_REACTIONS) {
      const button = document.createElement("button");
      button.type = "button";
      button.className = "social-btn react-btn";
      button.dataset.emoji = emoji;
      button.textContent = emoji;
      button.setAttribute("aria-label", reactionLabel(emoji));
      button.title = reactionLabel(emoji);
      button.addEventListener("click", () => {
        this.callbacks.onReact(emoji);
        button.blur();
      });
      reacts.append(button);
    }
  }

  setInviteBusy(busy: boolean): void {
    this.inviteButton.disabled = busy;
    this.inviteButton.textContent = busy ? "Inviting…" : "Invite";
  }

  async showInviteLink(link: string): Promise<boolean> {
    this.inviteCard.hidden = false;
    this.inviteLinkRow.hidden = false;
    this.inviteLink.value = link;
    this.inviteStatus.dataset.kind = "pending";
    this.inviteStatus.textContent = "Creating invite link…";
    let copied = false;
    try {
      if (typeof navigator.clipboard?.writeText === "function") {
        await navigator.clipboard.writeText(link);
        copied = true;
      }
    } catch {
      copied = false;
    }
    if (!copied) {
      try {
        this.inviteLink.focus();
        this.inviteLink.select();
        copied = document.execCommand("copy");
      } catch {
        copied = false;
      }
    }
    this.inviteStatus.dataset.kind = copied ? "ok" : "warn";
    this.inviteStatus.textContent = copied
      ? "Invite link copied — share it with a friend."
      : "Copy failed — select and copy this link.";
    return copied;
  }

  async copyInviteLink(): Promise<boolean> {
    const link = this.inviteLink.value;
    if (link.length === 0) return false;
    let copied = false;
    try {
      if (typeof navigator.clipboard?.writeText === "function") {
        await navigator.clipboard.writeText(link);
        copied = true;
      }
    } catch {
      copied = false;
    }
    if (!copied) {
      try {
        this.inviteLink.focus();
        this.inviteLink.select();
        copied = document.execCommand("copy");
      } catch {
        copied = false;
      }
    }
    this.inviteStatus.dataset.kind = copied ? "ok" : "warn";
    this.inviteStatus.textContent = copied
      ? "Invite link copied — share it with a friend."
      : "Copy failed — select and copy this link.";
    return copied;
  }

  setInviteError(text: string): void {
    this.inviteCard.hidden = false;
    if (this.inviteLink.value.length === 0) this.inviteLinkRow.hidden = true;
    this.inviteStatus.dataset.kind = "error";
    this.inviteStatus.textContent = text;
  }

  getInviteSnapshot(): {
    visible: boolean;
    link: string;
    status: string;
    statusKind: string;
  } {
    return {
      visible: !this.inviteCard.hidden,
      link: this.inviteLink.value,
      status: this.inviteStatus.textContent ?? "",
      statusKind: this.inviteStatus.dataset.kind ?? "",
    };
  }

  setPromptResult(kind: PromptResultSnapshot["kind"], text: string): void {
    this.promptResult = { kind, text };
    this.promptResultEl.dataset.kind = kind;
    this.promptResultEl.textContent = text;
  }

  setPromptBusy(busy: boolean): void {
    this.promptBusy = busy;
    this.promptSubmit.disabled = busy || this.previewBusy;
    this.promptSubmit.textContent = busy ? "Applying…" : "Apply directly";
    this.promptPreview.disabled = busy || this.previewBusy;
  }

  setPreviewBusy(busy: boolean): void {
    this.previewBusy = busy;
    this.promptPreview.disabled = busy || this.promptBusy;
    this.promptPreview.textContent = busy ? "Thinking…" : "Preview";
  }

  setPromptValue(text: string): void {
    this.promptInput.value = text;
  }

  fillPromptInput(text: string): void {
    this.promptInput.value = text;
    this.promptInput.focus();
    this.promptInput.select();
  }

  clearPromptInput(): void {
    this.promptInput.value = "";
  }

  blurPromptInput(): void {
    this.promptInput.blur();
  }

  private planNode(
    tag: "p" | "div" | "span" | "li" | "ul",
    className: string,
    text?: string,
  ): HTMLElement {
    const node = document.createElement(tag);
    node.className = className;
    if (text !== undefined) node.textContent = text;
    return node;
  }

  private planButton(
    label: string,
    action: string,
    variant: "primary" | "secondary" | "danger",
    onClick: () => void,
    disabled = false,
  ): HTMLButtonElement {
    const button = document.createElement("button");
    button.type = "button";
    button.className = `plan-btn plan-btn-${variant}`;
    button.dataset.planAction = action;
    button.textContent = label;
    button.disabled = disabled;
    button.addEventListener("click", onClick);
    return button;
  }

  private renderPlanNotes(notes: string[]): HTMLElement {
    const wrap = this.planNode("div", "plan-notes");
    wrap.append(this.planNode("div", "plan-section-title", "How I read it"));
    const list = this.planNode("ul", "plan-note-list");
    for (const note of notes)
      list.append(this.planNode("li", "plan-note", note));
    wrap.append(list);
    return wrap;
  }

  private renderPlanBadge(
    plan: HubPlan | null,
    model: PlanCardModel | null,
  ): void {
    if (!plan || !model) {
      this.planBadge.hidden = true;
      this.planBadge.textContent = "";
      this.planBadge.removeAttribute("data-provider");
      return;
    }
    this.planBadge.hidden = false;
    this.planBadge.textContent = model.badge;
    this.planBadge.dataset.provider = plan.provider;
    this.planBadge.title = plan.model
      ? `${model.badge} · ${plan.model}`
      : model.badge;
  }

  /** Render the plan card: thinking, notice, error, clarification, ready or stale. */
  setPlan(state: PlanUiState | null): void {
    const phase = state?.phase ?? "idle";
    this.planPanel.dataset.phase = phase;
    if (state === null || phase === "idle") {
      this.planPanel.hidden = true;
      this.planPromptText.textContent = "";
      this.planBadge.hidden = true;
      this.planBadge.textContent = "";
      this.planBody.replaceChildren();
      return;
    }
    this.planPanel.hidden = false;
    this.planPromptText.textContent = state.prompt ? `“${state.prompt}”` : "";
    this.planBody.replaceChildren();
    const plan = state.plan;
    const model = plan ? planCardModel(plan, this.currentRevision) : null;
    this.renderPlanBadge(plan, model);
    if (phase === "thinking") {
      this.renderPlanThinking(state);
      return;
    }
    if (phase === "notice") {
      this.renderPlanNoticeOnly(state);
      return;
    }
    if (phase === "error") {
      this.renderPlanErrorOnly(state);
      return;
    }
    if (!plan || !model) return;
    if (model.isClarify) {
      this.renderPlanClarify(model, state);
      return;
    }
    this.renderPlanReady(model, state);
  }

  private renderPlanThinking(state: PlanUiState): void {
    const status = this.planNode("div", "plan-thinking");
    status.setAttribute("role", "status");
    const spinner = this.planNode("span", "plan-spinner");
    spinner.setAttribute("aria-hidden", "true");
    status.append(
      spinner,
      this.planNode("span", "plan-thinking-text", "Thinking…"),
    );
    this.planBody.append(status);
    this.planBody.append(
      this.planNode(
        "p",
        "plan-sub",
        state.prompt
          ? `Working out a plan for “${state.prompt}”.`
          : "Working out a plan.",
      ),
    );
    const actions = this.planNode("div", "plan-actions");
    actions.append(
      this.planButton("Cancel", "cancel", "secondary", () =>
        this.callbacks.onCancelPlan(),
      ),
    );
    this.planBody.append(actions);
  }

  private renderPlanNoticeOnly(state: PlanUiState): void {
    const notice = this.planNode(
      "p",
      "plan-notice",
      state.notice ?? PLAN_STALE_NOTICE,
    );
    notice.setAttribute("role", "status");
    this.planBody.append(notice);
    const actions = this.planNode("div", "plan-actions");
    if (state.canAskAgain) {
      actions.append(
        this.planButton("Ask again", "ask-again", "primary", () =>
          this.callbacks.onAskAgain(),
        ),
      );
    }
    actions.append(
      this.planButton("Dismiss", "dismiss", "secondary", () =>
        this.callbacks.onDismissPlan(),
      ),
    );
    this.planBody.append(actions);
  }

  private renderPlanErrorOnly(state: PlanUiState): void {
    const error = this.planNode(
      "p",
      "plan-error",
      state.error ?? "The plan failed. Try again.",
    );
    error.setAttribute("role", "alert");
    this.planBody.append(error);
    const actions = this.planNode("div", "plan-actions");
    if (state.canAskAgain) {
      actions.append(
        this.planButton("Ask again", "ask-again", "primary", () =>
          this.callbacks.onAskAgain(),
        ),
      );
    }
    actions.append(
      this.planButton("Dismiss", "dismiss", "secondary", () =>
        this.callbacks.onDismissPlan(),
      ),
    );
    this.planBody.append(actions);
  }

  private renderPlanClarify(model: PlanCardModel, state: PlanUiState): void {
    if (state.notice) {
      const notice = this.planNode("p", "plan-notice", state.notice);
      notice.setAttribute("role", "status");
      this.planBody.append(notice);
    }
    if (state.error) {
      const error = this.planNode("p", "plan-error", state.error);
      error.setAttribute("role", "alert");
      this.planBody.append(error);
    }
    const question =
      model.question ??
      (model.summary.length > 0
        ? model.summary
        : "Can you describe the change more specifically?");
    const questionEl = this.planNode("p", "plan-question", question);
    questionEl.setAttribute("role", "status");
    this.planBody.append(questionEl);
    if (model.summary.length > 0 && model.summary !== question) {
      this.planBody.append(this.planNode("p", "plan-sub", model.summary));
    }
    if (model.notes.length > 0) {
      this.planBody.append(this.renderPlanNotes(model.notes));
    }
    if (model.suggestions.length > 0) {
      const chips = this.planNode("div", "plan-chips");
      chips.setAttribute("role", "group");
      chips.setAttribute("aria-label", "Suggested prompts");
      for (const suggestion of model.suggestions) {
        const chip = document.createElement("button");
        chip.type = "button";
        chip.className = "plan-chip";
        chip.dataset.planAction = "suggestion";
        chip.textContent = suggestion;
        chip.addEventListener("click", () =>
          this.callbacks.onSuggestionChip(suggestion),
        );
        chips.append(chip);
      }
      this.planBody.append(chips);
    }
    const busy = state.busy !== null;
    const actions = this.planNode("div", "plan-actions");
    actions.append(
      this.planButton(
        "Edit prompt",
        "edit-prompt",
        "secondary",
        () => this.callbacks.onEditPlanPrompt(),
        busy,
      ),
      this.planButton(
        state.busy === "cancel" ? "Cancelling…" : "Cancel",
        "cancel",
        "secondary",
        () => this.callbacks.onCancelPlan(),
        busy,
      ),
    );
    this.planBody.append(actions);
  }

  private renderPlanReady(model: PlanCardModel, state: PlanUiState): void {
    const stale = state.phase === "stale" || model.stale;
    if (stale || state.notice) {
      const notice = this.planNode(
        "p",
        "plan-notice",
        state.notice ?? PLAN_STALE_NOTICE,
      );
      notice.setAttribute("role", "status");
      this.planBody.append(notice);
    }
    if (state.error) {
      const error = this.planNode("p", "plan-error", state.error);
      error.setAttribute("role", "alert");
      this.planBody.append(error);
    }
    if (model.summary.length > 0) {
      this.planBody.append(this.planNode("p", "plan-summary", model.summary));
    }
    const meta = this.planNode("div", "plan-meta");
    meta.append(this.planNode("span", "plan-count", model.countLine));
    this.planBody.append(meta);
    if (model.notes.length > 0) {
      this.planBody.append(this.renderPlanNotes(model.notes));
    }
    if (model.diffLines.length > 0) {
      const list = this.planNode("ul", "plan-diff");
      list.setAttribute("aria-label", "Planned changes");
      for (const line of model.diffLines) {
        list.append(
          this.planNode("li", `plan-diff-line is-${line.kind}`, line.text),
        );
      }
      this.planBody.append(list);
    }
    if (model.warnings.length > 0) {
      const list = this.planNode("ul", "plan-warnings");
      list.setAttribute("aria-label", "Warnings");
      for (const warning of model.warnings) {
        list.append(this.planNode("li", "plan-warning", warning));
      }
      this.planBody.append(list);
    }
    const busy = state.busy;
    const blocked = busy !== null;
    if (stale) {
      const actions = this.planNode("div", "plan-actions");
      actions.append(
        this.planButton(
          "Ask again",
          "ask-again",
          "primary",
          () => this.callbacks.onAskAgain(),
          blocked,
        ),
        this.planButton(
          "Edit prompt",
          "edit-prompt",
          "secondary",
          () => this.callbacks.onEditPlanPrompt(),
          blocked,
        ),
        this.planButton(
          busy === "cancel" ? "Cancelling…" : "Cancel",
          "cancel",
          "secondary",
          () => this.callbacks.onCancelPlan(),
          blocked,
        ),
      );
      this.planBody.append(actions);
      return;
    }
    if (model.requiresConfirm && state.confirming && model.confirmText) {
      const confirm = this.planNode("div", "plan-confirm");
      confirm.setAttribute("role", "alert");
      confirm.append(
        this.planNode("p", "plan-confirm-text", model.confirmText),
      );
      const confirmActions = this.planNode("div", "plan-actions");
      confirmActions.append(
        this.planButton(
          busy === "apply" ? "Applying…" : "Apply anyway",
          "confirm-apply",
          "danger",
          () => this.callbacks.onConfirmApply(),
          blocked,
        ),
        this.planButton(
          "Back",
          "back",
          "secondary",
          () => this.callbacks.onDismissConfirm(),
          blocked,
        ),
      );
      confirm.append(confirmActions);
      this.planBody.append(confirm);
      const extra = this.planNode("div", "plan-actions");
      extra.append(
        this.planButton(
          "Edit prompt",
          "edit-prompt",
          "secondary",
          () => this.callbacks.onEditPlanPrompt(),
          blocked,
        ),
        this.planButton(
          busy === "cancel" ? "Cancelling…" : "Cancel plan",
          "cancel",
          "secondary",
          () => this.callbacks.onCancelPlan(),
          blocked,
        ),
      );
      this.planBody.append(extra);
      return;
    }
    if (model.requiresConfirm) {
      this.planBody.append(
        this.planNode(
          "p",
          "plan-confirm-hint",
          "This plan removes props — you'll confirm before it applies.",
        ),
      );
    }
    const actions = this.planNode("div", "plan-actions");
    actions.append(
      this.planButton(
        busy === "apply"
          ? "Applying…"
          : model.requiresConfirm
            ? "Apply…"
            : "Apply",
        "apply",
        model.requiresConfirm ? "danger" : "primary",
        () => this.callbacks.onApplyPlan(),
        blocked,
      ),
      this.planButton(
        "Edit prompt",
        "edit-prompt",
        "secondary",
        () => this.callbacks.onEditPlanPrompt(),
        blocked,
      ),
      this.planButton(
        busy === "cancel" ? "Cancelling…" : "Cancel",
        "cancel",
        "secondary",
        () => this.callbacks.onCancelPlan(),
        blocked,
      ),
    );
    this.planBody.append(actions);
  }

  showPortalPrompt(label: string | null): void {
    if (label === null) {
      this.portalPrompt.hidden = true;
      this.portalPrompt.textContent = "";
      return;
    }
    this.portalPrompt.hidden = false;
    this.portalPrompt.replaceChildren();
    const key = document.createElement("kbd");
    key.textContent = "E";
    const text = document.createElement("span");
    text.textContent = `enter ${label}`;
    this.portalPrompt.append(key, text);
  }

  getForgeDrawer(): HTMLElement {
    return this.forgeDrawer;
  }

  openPortalOverlay(
    portal: HubPortalSummary,
    options?: { forge?: boolean },
  ): void {
    const url = safePortalUrl(portal.target.url);
    this.overlayPortal = portal;
    this.overlayUrl = url;
    this.overlayIsForge = options?.forge === true;
    this.overlayLoaded = false;
    this.clearOverlayLoadTimer();
    this.overlayWarning.hidden = true;
    this.overlayForgeBar.hidden = !this.overlayIsForge;
    this.overlayForgeKeep.textContent = "Keep this game";
    this.overlayForgeKeep.disabled = false;
    this.overlayLabel.textContent = portal.label;
    this.overlayGame.textContent = portal.target.gameName;
    this.overlayUrlEl.textContent = portal.target.url;
    if (url) {
      this.overlayLink.href = url;
      this.overlayLink.hidden = false;
      this.overlayIframe.src = url;
      this.overlayLoadTimer = window.setTimeout(() => {
        this.overlayLoadTimer = null;
        if (!this.overlayLoaded && !this.overlay.hidden) {
          this.overlayWarning.hidden = false;
        }
      }, 12_000);
    } else {
      this.overlayLink.hidden = true;
      this.overlayIframe.src = "about:blank";
      this.overlayWarning.hidden = false;
    }
    this.overlay.hidden = false;
    if (document.activeElement instanceof HTMLElement)
      document.activeElement.blur();
  }

  closePortalOverlay(): void {
    this.overlay.hidden = true;
    this.overlayIframe.src = "about:blank";
    this.clearOverlayLoadTimer();
    this.overlayWarning.hidden = true;
    this.overlayForgeBar.hidden = true;
    this.overlayPortal = null;
    this.overlayUrl = null;
    this.overlayIsForge = false;
  }

  markOverlayForgeKept(): void {
    this.overlayForgeKeep.textContent = "Kept ✓";
    this.overlayForgeKeep.disabled = true;
  }

  private clearOverlayLoadTimer(): void {
    if (this.overlayLoadTimer !== null) {
      window.clearTimeout(this.overlayLoadTimer);
      this.overlayLoadTimer = null;
    }
  }

  isOverlayOpen(): boolean {
    return !this.overlay.hidden;
  }

  getOverlayPortal(): HubPortalSummary | null {
    return this.overlayPortal;
  }

  getOverlaySnapshot(): PortalOverlayState {
    if (!this.overlayPortal)
      return {
        open: false,
        portalId: null,
        label: null,
        gameName: null,
        url: null,
        forge: false,
      };
    return {
      open: true,
      portalId: this.overlayPortal.id,
      label: this.overlayPortal.label,
      gameName: this.overlayPortal.target.gameName,
      url: this.overlayUrl ?? this.overlayPortal.target.url,
      forge: this.overlayIsForge,
    };
  }

  getPortalById(id: string): HubPortal | undefined {
    return this.portals.find((portal) => portal.id === id);
  }

  setBanner(
    text: string | null,
    action?: { label: string; kind: "retry" | "reconnect" | "no-invite" },
  ): void {
    this.bannerMessage = text;
    if (text === null) {
      this.banner.hidden = true;
      this.bannerText.textContent = "";
      this.bannerAction = null;
      this.bannerActionEl.hidden = true;
      return;
    }
    this.banner.hidden = false;
    this.bannerText.textContent = text;
    if (action) {
      this.bannerAction = action.kind;
      this.bannerActionEl.textContent = action.label;
      this.bannerActionEl.hidden = false;
    } else {
      this.bannerAction = null;
      this.bannerActionEl.hidden = true;
    }
  }

  getBannerMessage(): string | null {
    return this.bannerMessage;
  }

  hideBoot(): void {
    this.boot.hidden = true;
  }

  toast(text: string, tone: "info" | "good" | "warn" = "info"): void {
    const node = document.createElement("div");
    node.className = `toast toast-${tone}`;
    node.textContent = text;
    this.toastStack.append(node);
    while (this.toastStack.childElementCount > 4)
      this.toastStack.firstElementChild?.remove();
    window.setTimeout(() => {
      node.classList.add("is-leaving");
      window.setTimeout(() => node.remove(), 320);
    }, 3800);
  }

  focusChat(): void {
    this.chatInput.focus();
    this.chatInput.select();
  }

  focusPrompt(): void {
    this.promptInput.focus();
  }

  clearChatInput(): void {
    this.chatInput.value = "";
  }

  isTyping(): boolean {
    const active = document.activeElement;
    return (
      active instanceof HTMLInputElement ||
      active instanceof HTMLTextAreaElement ||
      active instanceof HTMLSelectElement
    );
  }

  getChatSnapshot(): HubChatMessage[] {
    return this.chatMessages.map((message) => ({ ...message }));
  }

  getPromptResultSnapshot(): PromptResultSnapshot {
    return { ...this.promptResult };
  }

  getPromptValue(): string {
    return this.promptInput.value;
  }

  getCurrentRevision(): number {
    return this.currentRevision;
  }

  destroy(): void {
    this.root.replaceChildren();
  }
}
