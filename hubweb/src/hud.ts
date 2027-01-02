import {
  describeRevision,
  formatRevisionTime,
  shortPubkey,
  type HubChatMessage,
  type HubHistoryEntry,
  type HubPortal,
  type HubPortalSummary,
} from "./protocol";

export type ConnectionState =
  | "connecting"
  | "connected"
  | "disconnected"
  | "error";

export interface HudCallbacks {
  onSubmitPrompt(text: string): void;
  onChat(text: string): void;
  onRollback(revision: number): void;
  onEnterPortal(portalId: string, source: "panel" | "key"): void;
  onCloseOverlay(): void;
  onRetry(): void;
  onReconnect(): void;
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
    <section class="panel portals-panel" aria-label="Play portals">
      <div class="panel-head">
        <div>
          <h2>Play portals</h2>
          <p>Step through to a Play game.</p>
        </div>
        <button type="button" class="forge-open-btn" data-el="forgeButton" aria-label="Open the game forge" title="Open the game forge (F)">Forge <kbd>F</kbd></button>
      </div>
      <div class="portal-list" data-el="portals"></div>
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
      <input data-el="promptInput" type="text" maxlength="280" placeholder="Describe an edit: place bench at 4 -3" autocomplete="off" spellcheck="false" />
      <button type="submit" data-el="promptSubmit">Apply edit</button>
    </div>
    <div class="prompt-foot">
      <span class="prompt-hint">place bench at 4 -3 · move &lt;id&gt; to &lt;x&gt; &lt;z&gt; · remove &lt;id&gt; · rollback to &lt;n&gt; · undo</span>
      <span class="prompt-result" data-el="promptResult"></span>
    </div>
  </form>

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
  private bannerAction: "retry" | "reconnect" | null = null;
  private bannerMessage: string | null = null;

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
  private readonly promptSubmit: HTMLButtonElement;
  private readonly promptResultEl: HTMLElement;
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
    this.promptSubmit = find<HTMLButtonElement>("promptSubmit");
    this.promptResultEl = find("promptResult");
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

    this.promptForm.addEventListener("submit", (event) => {
      event.preventDefault();
      this.callbacks.onSubmitPrompt(this.promptInput.value);
    });
    this.chatForm.addEventListener("submit", (event) => {
      event.preventDefault();
      this.callbacks.onChat(this.chatInput.value);
    });
    this.bannerActionEl.addEventListener("click", () => {
      if (this.bannerAction === "retry") this.callbacks.onRetry();
      if (this.bannerAction === "reconnect") this.callbacks.onReconnect();
    });
    find("overlayClose").addEventListener("click", () =>
      this.callbacks.onCloseOverlay(),
    );
    this.forgeButton.addEventListener("click", () =>
      this.callbacks.onOpenForge(),
    );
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
          `${entry.revision}|${entry.at}|${entry.authorPubkey}|${entry.authorName}|${entry.prompt ?? ""}|${entry.rollbackOf ?? ""}|${entry.opCount}`,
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

  setPromptResult(kind: PromptResultSnapshot["kind"], text: string): void {
    this.promptResult = { kind, text };
    this.promptResultEl.dataset.kind = kind;
    this.promptResultEl.textContent = text;
  }

  setPromptBusy(busy: boolean): void {
    this.promptSubmit.disabled = busy;
    this.promptSubmit.textContent = busy ? "Applying…" : "Apply edit";
  }

  clearPromptInput(): void {
    this.promptInput.value = "";
  }

  blurPromptInput(): void {
    this.promptInput.blur();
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
    action?: { label: string; kind: "retry" | "reconnect" },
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
