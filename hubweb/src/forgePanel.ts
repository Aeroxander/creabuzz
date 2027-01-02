import {
  EXAMPLE_PROMPTS,
  FORGE_PROMPT_MAX_LENGTH,
  SPEC_CAPS,
  TICK_RATE_OPTIONS,
  addRecentPrompt,
  forgeErrorMessage,
  keepGame,
  loadForgeSession,
  loadMyGames,
  loadRecentPrompts,
  playUrlWithName,
  removeKeptGame,
  saveForgeSession,
  validateForgeSpec,
  type Archetype,
  type ForgeClient,
  type ForgeIssue,
  type ForgePlanner,
  type ForgeSpec,
  type KeptGame,
  type StorageLike,
} from "./forge";

/**
 * The right-side Forge drawer: prompt → editable spec card → built game → play in the hub.
 *
 * The drawer keeps the 3D hub visible behind it. Every spec field is editable with live validation mirroring
 * `validateForgeSpec`, build results are cleared whenever a field changes, and the in-progress prompt/spec/
 * packageId is saved to sessionStorage while kept games and recent prompts live in localStorage.
 */

export type ForgeStep = "prompt" | "spec" | "built";
export type ForgeHealthState = "unknown" | "checking" | "ok" | "down";

interface ForgePlayRequest {
  packageId: string;
  name: string;
  playUrl: string;
}

export interface ForgePanelOptions {
  root: HTMLElement;
  client: ForgeClient;
  forgeUrl: string;
  getDisplayName: () => string;
  onPlayInHub: (game: ForgePlayRequest) => void;
  onToast?: (text: string, tone: "info" | "good" | "warn") => void;
  onOpenChange?: (open: boolean) => void;
  localStorage?: StorageLike | null;
  sessionStorage?: StorageLike | null;
  now?: () => number;
}

export interface ForgeSnapshot {
  open: boolean;
  forgeUrl: string;
  health: ForgeHealthState;
  step: ForgeStep;
  prompt: string;
  planning: boolean;
  building: boolean;
  planner: ForgePlanner | null;
  notes: string[];
  spec: ForgeSpec | null;
  issues: ForgeIssue[];
  packageId: string | null;
  playUrl: string | null;
  built: {
    packageId: string;
    name: string;
    archetype: Archetype;
    playUrl: string;
    planner: ForgePlanner;
  } | null;
  error: string | null;
  promptError: string | null;
  buildError: string | null;
  kept: KeptGame[];
  recent: string[];
  banner: string | null;
  planElapsedSeconds: number;
  planSlow: boolean;
  copyState: "idle" | "copied";
}

interface SpecDraft {
  version: 1;
  archetype: Archetype;
  name: string;
  goal: string;
  arenaSize: number;
  objectCount: number;
  speed: number;
  colors: { background: string; accent: string; objects: string[] };
  maxPlayers: number;
  tickRate: number;
  duration: number;
}

interface BuiltGame {
  packageId: string;
  name: string;
  archetype: Archetype;
  playUrl: string;
  spec: ForgeSpec;
  prompt: string;
  planner: ForgePlanner;
}

const OBJECT_PALETTE = [
  "#22d3ee",
  "#ef4444",
  "#f59e0b",
  "#a78bfa",
  "#34d399",
  "#f472b6",
  "#60a5fa",
  "#fde047",
] as const;

const HEX_COLOR = /^#[0-9a-fA-F]{6}$/;

function validHex(value: string): string | null {
  return HEX_COLOR.test(value) ? value.toLowerCase() : null;
}

function draftFromSpec(spec: ForgeSpec): SpecDraft {
  return {
    version: 1,
    archetype: spec.archetype,
    name: spec.name,
    goal: spec.goal,
    arenaSize: spec.arenaSize,
    objectCount: spec.objectCount,
    speed: spec.speed,
    colors: {
      background: spec.colors.background,
      accent: spec.colors.accent,
      objects: [...spec.colors.objects],
    },
    maxPlayers: spec.maxPlayers,
    tickRate: spec.tickRate,
    duration: spec.duration,
  };
}

function readNumberInput(input: HTMLInputElement): number {
  const raw = input.value.trim();
  if (raw.length === 0) return Number.NaN;
  return Number(raw);
}

function clampNumber(
  value: number,
  min: number,
  max: number,
  fallback: number,
): number {
  if (!Number.isFinite(value)) return fallback;
  return Math.min(max, Math.max(min, value));
}

function isTextEntry(element: Element | null): boolean {
  if (element instanceof HTMLTextAreaElement) return true;
  if (element instanceof HTMLInputElement) {
    return [
      "text",
      "search",
      "url",
      "tel",
      "email",
      "password",
      "number",
    ].includes(element.type);
  }
  if (element instanceof HTMLSelectElement) return true;
  return element instanceof HTMLElement && element.isContentEditable;
}

const TEMPLATE = `
<header class="forge-head">
  <div>
    <div class="forge-kicker">Game forge</div>
    <h2 class="forge-title">Make a game from a prompt</h2>
  </div>
  <button type="button" class="forge-close" data-el="forgeClose" aria-label="Close the game forge">Close</button>
</header>

<div class="forge-banner" data-el="forgeBanner" role="alert" hidden>
  <span class="forge-banner-text" data-el="forgeBannerText"></span>
  <button type="button" class="forge-btn forge-btn-small" data-el="forgeRetryHealth">Retry</button>
</div>

<div class="forge-scroll">
  <ol class="forge-steps" aria-label="Forge steps">
    <li class="forge-step-mark" data-el="markPrompt">1 Prompt</li>
    <li class="forge-step-mark" data-el="markSpec">2 Spec</li>
    <li class="forge-step-mark" data-el="markBuilt">3 Play</li>
  </ol>

  <section class="forge-step" data-el="stepPrompt" aria-label="Describe your game">
    <label class="forge-label" for="forge-prompt">Prompt</label>
    <textarea id="forge-prompt" class="forge-textarea" data-el="forgePrompt" rows="4" maxlength="1000" placeholder="A game where players collect glowing orbs in a neon arena…" spellcheck="false"></textarea>
    <div class="forge-meta-row">
      <span class="forge-counter" data-el="forgePromptCount">0 / 1000</span>
      <span class="forge-status" data-el="forgePlanStatus" role="status" aria-live="polite"></span>
    </div>
    <p class="forge-error" data-el="forgePromptError" role="alert" hidden></p>
    <div class="forge-chips" data-el="forgeExampleChips" role="group" aria-label="Example prompts"></div>
    <div class="forge-chips" data-el="forgeRecentChips" role="group" aria-label="Recent prompts" hidden></div>
    <div class="forge-actions">
      <button type="button" class="forge-btn forge-btn-primary" data-el="forgePlan">Plan game</button>
      <button type="button" class="forge-btn" data-el="forgeCancelPlan" hidden>Cancel</button>
    </div>
  </section>

  <section class="forge-step" data-el="stepSpec" aria-label="Game spec" hidden>
    <div class="forge-badge-row">
      <span class="forge-badge" data-el="forgePlannerBadge" hidden></span>
      <span class="forge-prompt-echo" data-el="forgePromptEcho"></span>
    </div>
    <div class="forge-notes" data-el="forgeNotes" hidden>
      <h4>How I read your prompt</h4>
      <ul class="forge-notes-list" data-el="forgeNotesList"></ul>
    </div>
    <p class="forge-summary" data-el="forgeSpecSummary" role="alert" tabindex="-1" hidden></p>

    <div class="forge-field" data-field="name">
      <label class="forge-label" for="forge-name">Name</label>
      <input id="forge-name" class="forge-input" type="text" data-el="fieldName" autocomplete="off" aria-describedby="forge-name-hint forge-name-error" />
      <p class="forge-hint" id="forge-name-hint">Give your game a name (up to 48 characters).</p>
      <p class="forge-field-error" id="forge-name-error" data-for="name" hidden></p>
    </div>

    <div class="forge-field" data-field="goal">
      <label class="forge-label" for="forge-goal">Goal</label>
      <textarea id="forge-goal" class="forge-textarea forge-textarea-short" rows="2" data-el="fieldGoal" aria-describedby="forge-goal-hint forge-goal-error"></textarea>
      <p class="forge-hint" id="forge-goal-hint">One sentence players will read at the start.</p>
      <p class="forge-field-error" id="forge-goal-error" data-for="goal" hidden></p>
    </div>

    <div class="forge-field" data-field="archetype">
      <fieldset class="forge-segmented">
        <legend class="forge-label">Archetype</legend>
        <label class="forge-segment"><input type="radio" name="forge-archetype" value="collect" data-el="fieldArchetypeCollect" aria-describedby="forge-archetype-hint forge-archetype-error" /><span>Collect</span></label>
        <label class="forge-segment"><input type="radio" name="forge-archetype" value="tag" data-el="fieldArchetypeTag" aria-describedby="forge-archetype-hint forge-archetype-error" /><span>Tag</span></label>
      </fieldset>
      <p class="forge-hint" id="forge-archetype-hint">Collect: grab glowing orbs. Tag: pass the glow by tagging.</p>
      <p class="forge-field-error" id="forge-archetype-error" data-for="archetype" hidden></p>
    </div>

    <div class="forge-field" data-field="arenaSize">
      <label class="forge-label" for="forge-arenaSize">Arena size</label>
      <div class="forge-range-row">
        <input id="forge-arenaSize" type="range" min="12" max="48" step="1" data-el="fieldArenaRange" aria-describedby="forge-arenaSize-hint forge-arenaSize-error" />
        <input class="forge-input forge-number" type="number" min="12" max="48" step="1" data-el="fieldArenaNumber" aria-label="Arena size in metres" aria-describedby="forge-arenaSize-hint forge-arenaSize-error" />
        <span class="forge-unit">m</span>
      </div>
      <p class="forge-hint" id="forge-arenaSize-hint">Arena side in metres.</p>
      <p class="forge-field-error" id="forge-arenaSize-error" data-for="arenaSize" hidden></p>
    </div>

    <div class="forge-field" data-field="objectCount">
      <label class="forge-label" for="forge-objectCount">Orbs in play</label>
      <div class="forge-stepper">
        <button type="button" class="forge-step-btn" data-el="objectDec" aria-label="Fewer orbs">−</button>
        <input id="forge-objectCount" class="forge-input forge-number" type="number" min="1" max="24" step="1" data-el="fieldObjectCount" aria-describedby="forge-objectCount-hint forge-objectCount-error" />
        <button type="button" class="forge-step-btn" data-el="objectInc" aria-label="More orbs">+</button>
      </div>
      <p class="forge-hint" id="forge-objectCount-hint">Orbs in play at once.</p>
      <p class="forge-field-error" id="forge-objectCount-error" data-for="objectCount" hidden></p>
    </div>

    <div class="forge-field" data-field="speed">
      <label class="forge-label" for="forge-speed">Speed</label>
      <div class="forge-range-row">
        <input id="forge-speed" type="range" min="2" max="12" step="0.5" data-el="fieldSpeedRange" aria-describedby="forge-speed-hint forge-speed-error" />
        <input class="forge-input forge-number" type="number" min="2" max="12" step="0.1" data-el="fieldSpeedNumber" aria-label="Player speed in metres per second" aria-describedby="forge-speed-hint forge-speed-error" />
        <span class="forge-unit">m/s</span>
      </div>
      <p class="forge-hint" id="forge-speed-hint">Player speed in metres per second.</p>
      <p class="forge-field-error" id="forge-speed-error" data-for="speed" hidden></p>
    </div>

    <div class="forge-field" data-field="maxPlayers">
      <label class="forge-label" for="forge-maxPlayers">Max players</label>
      <div class="forge-stepper">
        <button type="button" class="forge-step-btn" data-el="maxPlayersDec" aria-label="Fewer players">−</button>
        <input id="forge-maxPlayers" class="forge-input forge-number" type="number" min="2" max="16" step="1" data-el="fieldMaxPlayers" aria-describedby="forge-maxPlayers-hint forge-maxPlayers-error" />
        <button type="button" class="forge-step-btn" data-el="maxPlayersInc" aria-label="More players">+</button>
      </div>
      <p class="forge-hint" id="forge-maxPlayers-hint">How many players can join one match.</p>
      <p class="forge-field-error" id="forge-maxPlayers-error" data-for="maxPlayers" hidden></p>
    </div>

    <div class="forge-field" data-field="tickRate">
      <label class="forge-label" for="forge-tickRate">Updates per second</label>
      <select id="forge-tickRate" class="forge-input" data-el="fieldTickRate" aria-describedby="forge-tickRate-hint forge-tickRate-error"></select>
      <p class="forge-hint" id="forge-tickRate-hint">Server updates per second.</p>
      <p class="forge-field-error" id="forge-tickRate-error" data-for="tickRate" hidden></p>
    </div>

    <div class="forge-field" data-field="duration">
      <label class="forge-label" for="forge-duration">Round length</label>
      <div class="forge-range-row">
        <input id="forge-duration" type="range" min="30" max="300" step="1" data-el="fieldDurationRange" aria-describedby="forge-duration-hint forge-duration-error" />
        <input class="forge-input forge-number" type="number" min="30" max="300" step="1" data-el="fieldDurationNumber" aria-label="Round length in seconds" aria-describedby="forge-duration-hint forge-duration-error" />
        <span class="forge-unit">s</span>
      </div>
      <p class="forge-hint" id="forge-duration-hint">Round length in seconds.</p>
      <p class="forge-field-error" id="forge-duration-error" data-for="duration" hidden></p>
    </div>

    <div class="forge-field" data-field="colors.background">
      <label class="forge-label" for="forge-bgHex">Background</label>
      <div class="forge-color-row">
        <input type="color" data-el="fieldBgColor" aria-label="Background colour picker" />
        <input id="forge-bgHex" class="forge-input forge-hex-input" type="text" maxlength="7" spellcheck="false" autocomplete="off" data-el="fieldBgHex" aria-describedby="forge-bgHint forge-colors.background-error" />
      </div>
      <p class="forge-hint" id="forge-bgHint">Arena background.</p>
      <p class="forge-field-error" id="forge-colors.background-error" data-for="colors.background" hidden></p>
    </div>

    <div class="forge-field" data-field="colors.accent">
      <label class="forge-label" for="forge-accentHex">Accent</label>
      <div class="forge-color-row">
        <input type="color" data-el="fieldAccentColor" aria-label="Accent colour picker" />
        <input id="forge-accentHex" class="forge-input forge-hex-input" type="text" maxlength="7" spellcheck="false" autocomplete="off" data-el="fieldAccentHex" aria-describedby="forge-accentHint forge-colors.accent-error" />
      </div>
      <p class="forge-hint" id="forge-accentHint">Edges and highlights.</p>
      <p class="forge-field-error" id="forge-colors.accent-error" data-for="colors.accent" hidden></p>
    </div>

    <div class="forge-field" data-field="colors.objects">
      <span class="forge-label" id="forge-objects-label">Orb and player colours</span>
      <div class="forge-objects" data-el="fieldObjects" role="group" aria-labelledby="forge-objects-label"></div>
      <button type="button" class="forge-btn forge-btn-small" data-el="addObjectColor">Add colour</button>
      <p class="forge-hint">Orb and player colours.</p>
      <p class="forge-field-error" data-for="colors.objects" hidden></p>
    </div>

    <div class="forge-actions">
      <button type="button" class="forge-btn forge-btn-primary" data-el="forgeBuild">Build game</button>
      <button type="button" class="forge-btn" data-el="forgeReplan">Re-plan</button>
      <button type="button" class="forge-btn" data-el="forgeEditPrompt">Edit prompt</button>
    </div>
    <p class="forge-error" data-el="forgeBuildError" role="alert" hidden></p>
  </section>

  <section class="forge-step" data-el="stepBuilt" aria-label="Built game" hidden>
    <div class="forge-built-card">
      <div class="forge-built-kicker">Built game</div>
      <div class="forge-built-name" data-el="forgeBuiltName"></div>
      <div class="forge-built-meta"><span data-el="forgeBuiltArchetype"></span> · <span data-el="forgeBuiltId"></span></div>
      <div class="forge-built-prov" data-el="forgeBuiltProvenance"></div>
      <div class="forge-built-actions">
        <button type="button" class="forge-btn forge-btn-primary" data-el="forgePlayHub">Play in hub</button>
        <a class="forge-btn forge-link" data-el="forgeOpenTab" target="_blank" rel="noopener noreferrer">Open in new tab ↗</a>
        <button type="button" class="forge-btn" data-el="forgeCopyLink">Copy link</button>
      </div>
      <p class="forge-status" data-el="forgeCopyStatus" role="status" aria-live="polite"></p>
    </div>
    <div class="forge-actions">
      <button type="button" class="forge-btn forge-btn-primary" data-el="forgeKeep">Keep this game</button>
      <button type="button" class="forge-btn" data-el="forgeEditSpec">Edit &amp; regenerate</button>
      <button type="button" class="forge-btn" data-el="forgeTryAgain">Try again</button>
    </div>
    <p class="forge-status" data-el="forgeKeepStatus" role="status" aria-live="polite"></p>
  </section>

  <section class="forge-mygames" aria-labelledby="forge-mygames-title">
    <h3 id="forge-mygames-title">My games</h3>
    <ul class="forge-games" data-el="forgeMyGames"></ul>
  </section>
</div>
`;

export class ForgePanel {
  private readonly root: HTMLElement;
  private readonly client: ForgeClient;
  private readonly options: ForgePanelOptions;
  private readonly local: StorageLike | null;
  private readonly session: StorageLike | null;
  private readonly now: () => number;

  private openState = false;
  private health: ForgeHealthState = "unknown";
  private step: ForgeStep = "prompt";
  private prompt = "";
  private planning = false;
  private planElapsed = 0;
  private planSlow = false;
  private planStartedAt = 0;
  private planGeneration = 0;
  private planController: AbortController | null = null;
  private planTickTimer: number | null = null;
  private promptError: string | null = null;
  private planner: ForgePlanner | null = null;
  private notes: string[] = [];
  private draft: SpecDraft | null = null;
  private serverIssues: ForgeIssue[] = [];
  private liveIssues: ForgeIssue[] = [];
  private building = false;
  private buildGeneration = 0;
  private buildController: AbortController | null = null;
  private buildError: string | null = null;
  private built: BuiltGame | null = null;
  private keepStatus = "";
  private copyState: "idle" | "copied" = "idle";
  private myGames: KeptGame[] = [];
  private recent: string[] = [];
  private healthGeneration = 0;
  private lastFocused: HTMLElement | null = null;

  private readonly closeBtn: HTMLButtonElement;
  private readonly banner: HTMLElement;
  private readonly bannerText: HTMLElement;
  private readonly retryHealthBtn: HTMLButtonElement;
  private readonly markPrompt: HTMLElement;
  private readonly markSpec: HTMLElement;
  private readonly markBuilt: HTMLElement;
  private readonly stepPrompt: HTMLElement;
  private readonly stepSpec: HTMLElement;
  private readonly stepBuilt: HTMLElement;
  private readonly promptInput: HTMLTextAreaElement;
  private readonly promptCount: HTMLElement;
  private readonly planStatus: HTMLElement;
  private readonly promptErrorEl: HTMLElement;
  private readonly exampleChips: HTMLElement;
  private readonly recentChips: HTMLElement;
  private readonly planBtn: HTMLButtonElement;
  private readonly cancelPlanBtn: HTMLButtonElement;
  private readonly plannerBadge: HTMLElement;
  private readonly promptEcho: HTMLElement;
  private readonly notesBox: HTMLElement;
  private readonly notesList: HTMLElement;
  private readonly specSummary: HTMLElement;
  private readonly fieldName: HTMLInputElement;
  private readonly fieldGoal: HTMLTextAreaElement;
  private readonly archetypeCollect: HTMLInputElement;
  private readonly archetypeTag: HTMLInputElement;
  private readonly arenaRange: HTMLInputElement;
  private readonly arenaNumber: HTMLInputElement;
  private readonly objectDec: HTMLButtonElement;
  private readonly objectCountInput: HTMLInputElement;
  private readonly objectInc: HTMLButtonElement;
  private readonly speedRange: HTMLInputElement;
  private readonly speedNumber: HTMLInputElement;
  private readonly maxPlayersDec: HTMLButtonElement;
  private readonly maxPlayersInput: HTMLInputElement;
  private readonly maxPlayersInc: HTMLButtonElement;
  private readonly tickRateSelect: HTMLSelectElement;
  private readonly durationRange: HTMLInputElement;
  private readonly durationNumber: HTMLInputElement;
  private readonly bgColor: HTMLInputElement;
  private readonly bgHex: HTMLInputElement;
  private readonly accentColor: HTMLInputElement;
  private readonly accentHex: HTMLInputElement;
  private readonly objectsList: HTMLElement;
  private readonly addObjectBtn: HTMLButtonElement;
  private readonly buildBtn: HTMLButtonElement;
  private readonly replanBtn: HTMLButtonElement;
  private readonly editPromptBtn: HTMLButtonElement;
  private readonly buildErrorEl: HTMLElement;
  private readonly builtName: HTMLElement;
  private readonly builtArchetype: HTMLElement;
  private readonly builtId: HTMLElement;
  private readonly builtProvenance: HTMLElement;
  private readonly playHubBtn: HTMLButtonElement;
  private readonly openTabLink: HTMLAnchorElement;
  private readonly copyLinkBtn: HTMLButtonElement;
  private readonly copyStatus: HTMLElement;
  private readonly keepBtn: HTMLButtonElement;
  private readonly editSpecBtn: HTMLButtonElement;
  private readonly tryAgainBtn: HTMLButtonElement;
  private readonly keepStatusEl: HTMLElement;
  private readonly myGamesList: HTMLElement;

  constructor(options: ForgePanelOptions) {
    this.options = options;
    this.root = options.root;
    this.client = options.client;
    this.local =
      options.localStorage !== undefined
        ? options.localStorage
        : safeLocalStorage();
    this.session =
      options.sessionStorage !== undefined
        ? options.sessionStorage
        : safeSessionStorage();
    this.now = options.now ?? (() => Date.now());

    this.root.innerHTML = TEMPLATE;
    this.root.setAttribute("role", "dialog");
    this.root.setAttribute("aria-label", "Game forge");
    this.root.setAttribute("tabindex", "-1");
    this.root.hidden = true;

    const find = <T extends HTMLElement>(name: string): T => {
      const node = this.root.querySelector<T>(`[data-el="${name}"]`);
      if (!node) throw new Error(`hubweb: forge element "${name}" is missing`);
      return node;
    };

    this.closeBtn = find<HTMLButtonElement>("forgeClose");
    this.banner = find("forgeBanner");
    this.bannerText = find("forgeBannerText");
    this.retryHealthBtn = find<HTMLButtonElement>("forgeRetryHealth");
    this.markPrompt = find("markPrompt");
    this.markSpec = find("markSpec");
    this.markBuilt = find("markBuilt");
    this.stepPrompt = find("stepPrompt");
    this.stepSpec = find("stepSpec");
    this.stepBuilt = find("stepBuilt");
    this.promptInput = find<HTMLTextAreaElement>("forgePrompt");
    this.promptCount = find("forgePromptCount");
    this.planStatus = find("forgePlanStatus");
    this.promptErrorEl = find("forgePromptError");
    this.exampleChips = find("forgeExampleChips");
    this.recentChips = find("forgeRecentChips");
    this.planBtn = find<HTMLButtonElement>("forgePlan");
    this.cancelPlanBtn = find<HTMLButtonElement>("forgeCancelPlan");
    this.plannerBadge = find("forgePlannerBadge");
    this.promptEcho = find("forgePromptEcho");
    this.notesBox = find("forgeNotes");
    this.notesList = find("forgeNotesList");
    this.specSummary = find("forgeSpecSummary");
    this.fieldName = find<HTMLInputElement>("fieldName");
    this.fieldGoal = find<HTMLTextAreaElement>("fieldGoal");
    this.archetypeCollect = find<HTMLInputElement>("fieldArchetypeCollect");
    this.archetypeTag = find<HTMLInputElement>("fieldArchetypeTag");
    this.arenaRange = find<HTMLInputElement>("fieldArenaRange");
    this.arenaNumber = find<HTMLInputElement>("fieldArenaNumber");
    this.objectDec = find<HTMLButtonElement>("objectDec");
    this.objectCountInput = find<HTMLInputElement>("fieldObjectCount");
    this.objectInc = find<HTMLButtonElement>("objectInc");
    this.speedRange = find<HTMLInputElement>("fieldSpeedRange");
    this.speedNumber = find<HTMLInputElement>("fieldSpeedNumber");
    this.maxPlayersDec = find<HTMLButtonElement>("maxPlayersDec");
    this.maxPlayersInput = find<HTMLInputElement>("fieldMaxPlayers");
    this.maxPlayersInc = find<HTMLButtonElement>("maxPlayersInc");
    this.tickRateSelect = find<HTMLSelectElement>("fieldTickRate");
    this.durationRange = find<HTMLInputElement>("fieldDurationRange");
    this.durationNumber = find<HTMLInputElement>("fieldDurationNumber");
    this.bgColor = find<HTMLInputElement>("fieldBgColor");
    this.bgHex = find<HTMLInputElement>("fieldBgHex");
    this.accentColor = find<HTMLInputElement>("fieldAccentColor");
    this.accentHex = find<HTMLInputElement>("fieldAccentHex");
    this.objectsList = find("fieldObjects");
    this.addObjectBtn = find<HTMLButtonElement>("addObjectColor");
    this.buildBtn = find<HTMLButtonElement>("forgeBuild");
    this.replanBtn = find<HTMLButtonElement>("forgeReplan");
    this.editPromptBtn = find<HTMLButtonElement>("forgeEditPrompt");
    this.buildErrorEl = find("forgeBuildError");
    this.builtName = find("forgeBuiltName");
    this.builtArchetype = find("forgeBuiltArchetype");
    this.builtId = find("forgeBuiltId");
    this.builtProvenance = find("forgeBuiltProvenance");
    this.playHubBtn = find<HTMLButtonElement>("forgePlayHub");
    this.openTabLink = find<HTMLAnchorElement>("forgeOpenTab");
    this.copyLinkBtn = find<HTMLButtonElement>("forgeCopyLink");
    this.copyStatus = find("forgeCopyStatus");
    this.keepBtn = find<HTMLButtonElement>("forgeKeep");
    this.editSpecBtn = find<HTMLButtonElement>("forgeEditSpec");
    this.tryAgainBtn = find<HTMLButtonElement>("forgeTryAgain");
    this.keepStatusEl = find("forgeKeepStatus");
    this.myGamesList = find("forgeMyGames");

    for (const value of TICK_RATE_OPTIONS) {
      const option = document.createElement("option");
      option.value = String(value);
      option.textContent = `${value} / second`;
      this.tickRateSelect.append(option);
    }
    this.restoreState();
    this.buildChips();
    this.bindEvents();
    this.renderAll();
  }

  private restoreState(): void {
    const saved = loadForgeSession(this.session);
    if (saved) {
      this.prompt = saved.prompt;
      this.notes = saved.notes;
      this.planner = saved.planner;
      if (saved.spec) {
        this.draft = draftFromSpec(saved.spec);
        if (saved.packageId && saved.playUrl) {
          this.built = {
            packageId: saved.packageId,
            name: saved.spec.name,
            archetype: saved.spec.archetype,
            playUrl: saved.playUrl,
            spec: saved.spec,
            prompt: saved.prompt,
            planner: saved.planner ?? "deterministic",
          };
        }
        if (saved.step === "prompt") {
          this.step = "prompt";
        } else if (this.built) {
          this.step = "built";
        } else if (saved.step !== "built") {
          this.step = "spec";
        }
      }
    }
    this.myGames = loadMyGames(this.local);
    this.recent = loadRecentPrompts(this.local);
  }

  private buildChips(): void {
    this.exampleChips.replaceChildren();
    const label = document.createElement("span");
    label.className = "forge-chips-label";
    label.textContent = "Try";
    this.exampleChips.append(label);
    for (const prompt of EXAMPLE_PROMPTS) {
      const chip = document.createElement("button");
      chip.type = "button";
      chip.className = "forge-chip";
      chip.textContent = prompt;
      chip.addEventListener("click", () => this.setPromptValue(prompt, true));
      this.exampleChips.append(chip);
    }
  }

  private bindEvents(): void {
    this.closeBtn.addEventListener("click", () => this.close());
    this.retryHealthBtn.addEventListener("click", () => {
      void this.checkHealth();
    });
    this.planBtn.addEventListener("click", () => {
      void this.startPlan();
    });
    this.cancelPlanBtn.addEventListener("click", () => this.cancelPlan());
    this.promptInput.addEventListener("input", () => {
      this.prompt = this.promptInput.value;
      this.promptError = null;
      this.renderPrompt();
      this.renderPromptError();
      this.saveSession();
    });
    this.promptInput.addEventListener("keydown", (event) => {
      if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) {
        event.preventDefault();
        void this.startPlan();
      }
    });
    this.replanBtn.addEventListener("click", () => {
      void this.startPlan();
    });
    this.editPromptBtn.addEventListener("click", () => {
      this.setStep("prompt");
    });
    this.buildBtn.addEventListener("click", () => {
      void this.startBuild();
    });

    this.fieldName.addEventListener("input", () => {
      if (!this.draft) return;
      this.draft.name = this.fieldName.value;
      this.onDraftEdited();
    });
    this.fieldGoal.addEventListener("input", () => {
      if (!this.draft) return;
      this.draft.goal = this.fieldGoal.value;
      this.onDraftEdited();
    });
    const onArchetype = (event: Event) => {
      if (!this.draft) return;
      const target = event.target;
      if (!(target instanceof HTMLInputElement) || !target.checked) return;
      if (target.value !== "collect" && target.value !== "tag") return;
      this.draft.archetype = target.value;
      this.onDraftEdited();
    };
    this.archetypeCollect.addEventListener("change", onArchetype);
    this.archetypeTag.addEventListener("change", onArchetype);

    this.arenaRange.addEventListener("input", () => {
      if (!this.draft) return;
      this.draft.arenaSize = Number(this.arenaRange.value);
      this.arenaNumber.value = this.arenaRange.value;
      this.onDraftEdited();
    });
    this.arenaNumber.addEventListener("input", () => {
      if (!this.draft) return;
      const value = readNumberInput(this.arenaNumber);
      this.draft.arenaSize = value;
      if (Number.isFinite(value)) {
        this.arenaRange.value = String(
          clampNumber(
            value,
            SPEC_CAPS.arenaSize.min,
            SPEC_CAPS.arenaSize.max,
            24,
          ),
        );
      }
      this.onDraftEdited();
    });
    this.objectCountInput.addEventListener("input", () => {
      if (!this.draft) return;
      this.draft.objectCount = readNumberInput(this.objectCountInput);
      this.onDraftEdited();
    });
    this.objectDec.addEventListener("click", () =>
      this.stepField("objectCount", -1),
    );
    this.objectInc.addEventListener("click", () =>
      this.stepField("objectCount", 1),
    );
    this.speedRange.addEventListener("input", () => {
      if (!this.draft) return;
      this.draft.speed = Number(this.speedRange.value);
      this.speedNumber.value = this.speedRange.value;
      this.onDraftEdited();
    });
    this.speedNumber.addEventListener("input", () => {
      if (!this.draft) return;
      const value = readNumberInput(this.speedNumber);
      this.draft.speed = value;
      if (Number.isFinite(value)) {
        this.speedRange.value = String(
          clampNumber(value, SPEC_CAPS.speed.min, SPEC_CAPS.speed.max, 6.5),
        );
      }
      this.onDraftEdited();
    });
    this.maxPlayersInput.addEventListener("input", () => {
      if (!this.draft) return;
      this.draft.maxPlayers = readNumberInput(this.maxPlayersInput);
      this.onDraftEdited();
    });
    this.maxPlayersDec.addEventListener("click", () =>
      this.stepField("maxPlayers", -1),
    );
    this.maxPlayersInc.addEventListener("click", () =>
      this.stepField("maxPlayers", 1),
    );
    this.tickRateSelect.addEventListener("change", () => {
      if (!this.draft) return;
      this.draft.tickRate = Number(this.tickRateSelect.value);
      this.onDraftEdited();
    });
    this.durationRange.addEventListener("input", () => {
      if (!this.draft) return;
      this.draft.duration = Number(this.durationRange.value);
      this.durationNumber.value = this.durationRange.value;
      this.onDraftEdited();
    });
    this.durationNumber.addEventListener("input", () => {
      if (!this.draft) return;
      const value = readNumberInput(this.durationNumber);
      this.draft.duration = value;
      if (Number.isFinite(value)) {
        this.durationRange.value = String(
          clampNumber(
            value,
            SPEC_CAPS.duration.min,
            SPEC_CAPS.duration.max,
            90,
          ),
        );
      }
      this.onDraftEdited();
    });
    this.bgHex.addEventListener("input", () => {
      if (!this.draft) return;
      this.draft.colors.background = this.bgHex.value;
      const valid = validHex(this.bgHex.value);
      if (valid) this.bgColor.value = valid;
      this.onDraftEdited();
    });
    this.bgColor.addEventListener("input", () => {
      if (!this.draft) return;
      this.draft.colors.background = this.bgColor.value.toLowerCase();
      this.bgHex.value = this.bgColor.value.toLowerCase();
      this.onDraftEdited();
    });
    this.accentHex.addEventListener("input", () => {
      if (!this.draft) return;
      this.draft.colors.accent = this.accentHex.value;
      const valid = validHex(this.accentHex.value);
      if (valid) this.accentColor.value = valid;
      this.onDraftEdited();
    });
    this.accentColor.addEventListener("input", () => {
      if (!this.draft) return;
      this.draft.colors.accent = this.accentColor.value.toLowerCase();
      this.accentHex.value = this.accentColor.value.toLowerCase();
      this.onDraftEdited();
    });
    this.addObjectBtn.addEventListener("click", () => {
      if (!this.draft) return;
      if (this.draft.colors.objects.length >= SPEC_CAPS.colors.max) return;
      const index = this.draft.colors.objects.length;
      this.draft.colors.objects.push(
        OBJECT_PALETTE[index % OBJECT_PALETTE.length] ?? "#22d3ee",
      );
      this.rebuildObjectRows();
      this.onDraftEdited();
    });

    this.playHubBtn.addEventListener("click", () => {
      if (!this.built) return;
      this.playGame(this.built);
    });
    this.copyLinkBtn.addEventListener("click", () => {
      void this.copyLink();
    });
    this.keepBtn.addEventListener("click", () => {
      this.keepCurrent();
    });
    this.editSpecBtn.addEventListener("click", () => {
      this.setStep("spec");
    });
    this.tryAgainBtn.addEventListener("click", () => {
      this.setStep("prompt");
    });

    document.addEventListener("keydown", (event) => {
      if (!this.openState) return;
      if (event.key === "Escape") {
        if (this.isPortalOverlayOpen()) return;
        if (isTextEntry(document.activeElement)) return;
        event.preventDefault();
        this.close();
        return;
      }
      if (event.key === "Tab") this.trapTab(event);
    });
  }

  isOpen(): boolean {
    return this.openState;
  }

  open(step?: ForgeStep): void {
    if (!this.openState) {
      this.lastFocused =
        document.activeElement instanceof HTMLElement
          ? document.activeElement
          : null;
      this.openState = true;
      this.root.hidden = false;
    }
    if (step) this.step = step;
    this.renderAll();
    this.options.onOpenChange?.(true);
    void this.checkHealth();
    if (this.step === "prompt") {
      this.promptInput.focus();
      const length = this.promptInput.value.length;
      this.promptInput.setSelectionRange(length, length);
    } else if (this.step === "spec") {
      this.fieldName.focus();
    } else {
      this.playHubBtn.focus();
    }
  }

  close(): void {
    if (!this.openState) return;
    this.cancelPlan();
    this.planGeneration += 1;
    this.buildGeneration += 1;
    this.buildController?.abort();
    this.buildController = null;
    this.building = false;
    this.healthGeneration += 1;
    this.openState = false;
    this.root.hidden = true;
    this.saveSession();
    this.options.onOpenChange?.(false);
    const target = this.lastFocused;
    this.lastFocused = null;
    if (target?.isConnected) target.focus();
  }

  notifyOverlayClosed(): void {
    if (!this.openState || this.step !== "built" || !this.built) return;
    if (this.root.contains(document.activeElement)) return;
    this.keepBtn.focus();
  }

  keepCurrent(): boolean {
    if (!this.built) return false;
    const built = this.built;
    this.myGames = keepGame(this.local, {
      packageId: built.packageId,
      name: built.name,
      archetype: built.archetype,
      playUrl: built.playUrl,
      spec: built.spec,
      prompt: built.prompt,
      createdAt: this.now(),
    });
    this.keepStatus = "Saved to My games.";
    this.renderBuiltCard();
    this.renderMyGames();
    this.options.onToast?.("Saved to My games.", "good");
    return true;
  }

  getSnapshot(): ForgeSnapshot {
    const validation = this.draft ? validateForgeSpec(this.draft) : null;
    return {
      open: this.openState,
      forgeUrl: this.options.forgeUrl,
      health: this.health,
      step: this.step,
      prompt: this.prompt,
      planning: this.planning,
      building: this.building,
      planner: this.planner,
      notes: [...this.notes],
      spec: validation?.ok ? validation.spec : null,
      issues: this.displayedIssues().map((issue) => ({ ...issue })),
      packageId: this.built?.packageId ?? null,
      playUrl: this.built?.playUrl ?? null,
      built: this.built
        ? {
            packageId: this.built.packageId,
            name: this.built.name,
            archetype: this.built.archetype,
            playUrl: this.built.playUrl,
            planner: this.built.planner,
          }
        : null,
      error: this.promptError ?? this.buildError ?? null,
      promptError: this.promptError,
      buildError: this.buildError,
      kept: this.myGames.map((game) => ({ ...game })),
      recent: [...this.recent],
      banner: this.health === "down" ? forgeErrorMessage("network") : null,
      planElapsedSeconds: this.planElapsed,
      planSlow: this.planSlow,
      copyState: this.copyState,
    };
  }

  private safeFocusText(): void {
    this.promptInput.focus();
    const length = this.promptInput.value.length;
    this.promptInput.setSelectionRange(length, length);
  }

  private setStep(step: ForgeStep): void {
    this.step = step;
    this.saveSession();
    this.renderAll();
    if (step === "prompt") this.safeFocusText();
    else if (step === "spec") this.fieldName.focus();
    else this.playHubBtn.focus();
  }

  private setPromptValue(value: string, focus: boolean): void {
    this.prompt = value;
    this.promptInput.value = value;
    this.promptError = null;
    this.renderPrompt();
    this.renderPromptError();
    this.saveSession();
    if (focus) this.safeFocusText();
  }

  private async checkHealth(): Promise<void> {
    const generation = ++this.healthGeneration;
    this.health = "checking";
    this.renderBanner();
    const result = await this.client.health();
    if (generation !== this.healthGeneration) return;
    this.health = result.ok ? "ok" : "down";
    this.renderBanner();
  }

  private async startPlan(): Promise<void> {
    if (this.planning) return;
    this.prompt = this.promptInput.value;
    const prompt = this.prompt.trim();
    if (prompt.length === 0) {
      this.promptError =
        "Type a prompt first, for example “Fast tag game for 4 players”.";
      this.renderPromptError();
      this.promptInput.focus();
      return;
    }
    if ([...prompt].length > FORGE_PROMPT_MAX_LENGTH) {
      this.promptError = forgeErrorMessage("prompt_too_long");
      this.renderPromptError();
      this.promptInput.focus();
      return;
    }
    this.promptError = null;
    this.renderPromptError();
    this.planning = true;
    this.planStartedAt = this.now();
    this.planElapsed = 0;
    this.planSlow = false;
    const generation = ++this.planGeneration;
    this.planController = new AbortController();
    this.planTickTimer = window.setInterval(() => this.tickPlanElapsed(), 250);
    this.step = "prompt";
    this.renderAll();
    const result = await this.client.plan(prompt, {
      signal: this.planController.signal,
    });
    if (generation !== this.planGeneration) return;
    this.stopPlanTimers();
    this.planning = false;
    this.planController = null;
    this.planElapsed = 0;
    this.planSlow = false;
    this.renderPlanState();
    if (result.ok) {
      this.planner = result.planner;
      this.notes = result.notes;
      this.draft = draftFromSpec(result.spec);
      this.serverIssues = [];
      this.liveIssues = [];
      this.built = null;
      this.buildError = null;
      this.keepStatus = "";
      this.copyState = "idle";
      this.step = "spec";
      this.recent = addRecentPrompt(this.local, prompt);
      this.saveSession();
      this.renderAll();
      this.fieldName.focus();
      this.fieldName.select();
      return;
    }
    if (result.code === "cancelled") return;
    if (result.code === "network") {
      this.health = "down";
      this.renderBanner();
      this.promptError = forgeErrorMessage("network");
    } else if (result.code === "timeout") {
      this.promptError =
        "The planner is taking too long. Try a simpler prompt, or press Plan game to retry.";
    } else if (
      result.code === "prompt_required" ||
      result.code === "prompt_too_long"
    ) {
      this.promptError = forgeErrorMessage(result.code);
    } else {
      this.promptError = result.message || forgeErrorMessage(result.code);
    }
    this.renderPromptError();
    this.promptInput.focus();
  }

  private tickPlanElapsed(): void {
    if (!this.planning) return;
    const elapsed = Math.max(
      0,
      Math.floor((this.now() - this.planStartedAt) / 1000),
    );
    const slow = elapsed >= 3;
    if (elapsed === this.planElapsed && slow === this.planSlow) return;
    this.planElapsed = elapsed;
    this.planSlow = slow;
    this.renderPlanState();
  }

  private stopPlanTimers(): void {
    if (this.planTickTimer !== null) {
      window.clearInterval(this.planTickTimer);
      this.planTickTimer = null;
    }
  }

  private cancelPlan(): void {
    if (!this.planning) return;
    this.planGeneration += 1;
    this.planController?.abort();
    this.planController = null;
    this.stopPlanTimers();
    this.planning = false;
    this.planElapsed = 0;
    this.planSlow = false;
    this.renderPlanState();
    this.safeFocusText();
  }

  private async startBuild(): Promise<void> {
    if (this.building || !this.draft) return;
    const validation = validateForgeSpec(this.draft);
    if (!validation.ok) {
      this.serverIssues = [];
      this.liveIssues = validation.issues;
      this.renderIssues();
      this.focusFirstIssue(validation.issues);
      return;
    }
    this.serverIssues = [];
    this.liveIssues = [];
    this.buildError = null;
    this.renderIssues();
    this.renderBuildError();
    this.building = true;
    const generation = ++this.buildGeneration;
    this.buildController = new AbortController();
    this.renderBuildState();
    const result = await this.client.build(validation.spec, {
      signal: this.buildController.signal,
    });
    if (generation !== this.buildGeneration) return;
    this.building = false;
    this.buildController = null;
    this.renderBuildState();
    if (result.ok) {
      this.built = {
        packageId: result.packageId,
        name: validation.spec.name,
        archetype: validation.spec.archetype,
        playUrl: result.playUrl,
        spec: validation.spec,
        prompt: this.prompt.trim(),
        planner: this.planner ?? "deterministic",
      };
      this.keepStatus = "";
      this.copyState = "idle";
      this.step = "built";
      this.saveSession();
      this.renderAll();
      this.playHubBtn.focus();
      return;
    }
    if (result.code === "cancelled") return;
    if (
      result.code === "invalid_spec" &&
      result.issues &&
      result.issues.length > 0
    ) {
      this.serverIssues = result.issues;
      this.renderIssues();
      this.focusFirstIssue(result.issues);
      return;
    }
    if (result.code === "network") {
      this.buildError =
        "The forge isn't answering. Check that it's running with pnpm --filter @creaton/game-forge start, then retry. Nothing was lost.";
    } else if (result.code === "timeout") {
      this.buildError =
        "The forge couldn't build this game in time. Nothing was lost. Try Build game again.";
    } else if (result.code === "server_error" || /^http_5/.test(result.code)) {
      this.buildError =
        "The forge couldn't build this game. Nothing was lost. Try Build game again.";
    } else {
      this.buildError = result.message || forgeErrorMessage(result.code);
    }
    this.renderBuildError();
    this.buildBtn.focus();
  }

  private onDraftEdited(): void {
    this.built = null;
    this.buildError = null;
    this.keepStatus = "";
    this.copyState = "idle";
    this.serverIssues = [];
    this.renderBuildError();
    this.renderBuiltCard();
    this.saveSession();
    this.updateValidation();
  }

  private stepField(field: "objectCount" | "maxPlayers", delta: number): void {
    if (!this.draft) return;
    const caps =
      field === "objectCount" ? SPEC_CAPS.objectCount : SPEC_CAPS.maxPlayers;
    const currentRaw = this.draft[field];
    const current = Number.isFinite(currentRaw)
      ? Math.round(currentRaw)
      : caps.default;
    const next = Math.min(caps.max, Math.max(caps.min, current + delta));
    this.draft[field] = next;
    const input =
      field === "objectCount" ? this.objectCountInput : this.maxPlayersInput;
    input.value = String(next);
    this.onDraftEdited();
  }

  private rebuildObjectRows(): void {
    this.objectsList.replaceChildren();
    const objects = this.draft?.colors.objects ?? [];
    objects.forEach((hex, index) => {
      const item = document.createElement("div");
      item.className = "forge-object-item";
      item.dataset.objectIndex = String(index);
      const row = document.createElement("div");
      row.className = "forge-object-row";

      const color = document.createElement("input");
      color.type = "color";
      color.value = validHex(hex) ?? "#000000";
      color.dataset.el = "objectColor";
      color.setAttribute("aria-label", `Colour ${index + 1} picker`);

      const hexInput = document.createElement("input");
      hexInput.type = "text";
      hexInput.className = "forge-input forge-hex-input";
      hexInput.value = hex;
      hexInput.maxLength = 7;
      hexInput.spellcheck = false;
      hexInput.autocomplete = "off";
      hexInput.dataset.el = "objectHex";
      hexInput.setAttribute("aria-label", `Colour ${index + 1} hex value`);
      hexInput.setAttribute("aria-describedby", `forge-object-error-${index}`);

      color.addEventListener("input", () => {
        if (!this.draft) return;
        const value = color.value.toLowerCase();
        this.draft.colors.objects[index] = value;
        hexInput.value = value;
        this.onDraftEdited();
      });
      hexInput.addEventListener("input", () => {
        if (!this.draft) return;
        this.draft.colors.objects[index] = hexInput.value;
        const valid = validHex(hexInput.value);
        if (valid) color.value = valid;
        this.onDraftEdited();
      });

      const remove = document.createElement("button");
      remove.type = "button";
      remove.className = "forge-btn forge-btn-small";
      remove.textContent = "Remove";
      remove.dataset.el = "objectRemove";
      remove.setAttribute("aria-label", `Remove colour ${index + 1}`);
      remove.addEventListener("click", () => {
        if (!this.draft) return;
        this.draft.colors.objects.splice(index, 1);
        this.rebuildObjectRows();
        this.onDraftEdited();
      });

      row.append(color, hexInput, remove);
      const error = document.createElement("p");
      error.className = "forge-field-error";
      error.id = `forge-object-error-${index}`;
      error.dataset.for = `colors.objects[${index}]`;
      error.hidden = true;
      item.append(row, error);
      this.objectsList.append(item);
    });
    this.addObjectBtn.disabled =
      objects.length >= SPEC_CAPS.colors.max || !this.draft;
  }

  private syncSpecFields(): void {
    const draft = this.draft;
    if (!draft) return;
    this.fieldName.value = draft.name;
    this.fieldGoal.value = draft.goal;
    this.archetypeCollect.checked = draft.archetype === "collect";
    this.archetypeTag.checked = draft.archetype === "tag";

    this.arenaRange.value = String(
      clampNumber(
        draft.arenaSize,
        SPEC_CAPS.arenaSize.min,
        SPEC_CAPS.arenaSize.max,
        24,
      ),
    );
    this.arenaNumber.value = Number.isFinite(draft.arenaSize)
      ? String(draft.arenaSize)
      : "";
    this.objectCountInput.value = Number.isFinite(draft.objectCount)
      ? String(draft.objectCount)
      : "";
    this.speedRange.value = String(
      clampNumber(draft.speed, SPEC_CAPS.speed.min, SPEC_CAPS.speed.max, 6.5),
    );
    this.speedNumber.value = Number.isFinite(draft.speed)
      ? String(draft.speed)
      : "";
    this.maxPlayersInput.value = Number.isFinite(draft.maxPlayers)
      ? String(draft.maxPlayers)
      : "";
    this.syncTickRateSelect(draft.tickRate);
    this.durationRange.value = String(
      clampNumber(
        draft.duration,
        SPEC_CAPS.duration.min,
        SPEC_CAPS.duration.max,
        90,
      ),
    );
    this.durationNumber.value = Number.isFinite(draft.duration)
      ? String(draft.duration)
      : "";

    this.bgColor.value = validHex(draft.colors.background) ?? "#000000";
    this.bgHex.value = draft.colors.background;
    this.accentColor.value = validHex(draft.colors.accent) ?? "#000000";
    this.accentHex.value = draft.colors.accent;
    this.rebuildObjectRows();
  }

  private syncTickRateSelect(value: number): void {
    for (const option of Array.from(
      this.tickRateSelect.querySelectorAll<HTMLOptionElement>(
        "option[data-custom]",
      ),
    )) {
      option.remove();
    }
    const text = String(value);
    const has = Array.from(this.tickRateSelect.options).some(
      (option) => option.value === text,
    );
    if (!has && Number.isFinite(value)) {
      const option = document.createElement("option");
      option.value = text;
      option.textContent = `${value} / second`;
      option.dataset.custom = "true";
      this.tickRateSelect.append(option);
    }
    this.tickRateSelect.value = Number.isFinite(value) ? text : "";
  }

  private displayedIssues(): ForgeIssue[] {
    return this.serverIssues.length > 0 ? this.serverIssues : this.liveIssues;
  }

  private updateValidation(): void {
    if (this.draft) {
      const result = validateForgeSpec(this.draft);
      this.liveIssues = result.ok ? [] : result.issues;
    } else {
      this.liveIssues = [];
    }
    this.renderIssues();
  }

  private errorSlot(path: string): HTMLElement | null {
    const slots = Array.from(
      this.root.querySelectorAll<HTMLElement>("[data-for]"),
    );
    return slots.find((slot) => slot.dataset.for === path) ?? null;
  }

  private controlsForPath(path: string): HTMLElement[] {
    const wrapper = Array.from(
      this.root.querySelectorAll<HTMLElement>("[data-field]"),
    ).find((element) => element.dataset.field === path);
    if (wrapper) {
      return Array.from(
        wrapper.querySelectorAll<HTMLElement>("input, select, textarea"),
      );
    }
    const objectMatch = /^colors\.objects\[(\d+)\]$/.exec(path);
    if (objectMatch) {
      const index = objectMatch[1];
      const item = Array.from(
        this.objectsList.querySelectorAll<HTMLElement>(".forge-object-item"),
      ).find((element) => element.dataset.objectIndex === index);
      return item
        ? Array.from(item.querySelectorAll<HTMLElement>("input"))
        : [];
    }
    if (path === "colors.objects") {
      return Array.from(
        this.objectsList.querySelectorAll<HTMLElement>("input"),
      );
    }
    if (path === "colors") {
      return [
        this.bgColor,
        this.bgHex,
        this.accentColor,
        this.accentHex,
        ...Array.from(this.objectsList.querySelectorAll<HTMLElement>("input")),
      ];
    }
    return [];
  }

  private renderIssues(): void {
    const issues = this.displayedIssues();
    for (const slot of Array.from(
      this.root.querySelectorAll<HTMLElement>("[data-for]"),
    )) {
      slot.hidden = true;
      slot.textContent = "";
    }
    for (const control of Array.from(
      this.root.querySelectorAll<HTMLElement>(
        "[data-field] input, [data-field] select, [data-field] textarea",
      ),
    )) {
      control.removeAttribute("aria-invalid");
    }
    const distinct = new Set<string>();
    const unplaced: string[] = [];
    for (const issue of issues) {
      distinct.add(issue.path.length > 0 ? issue.path : "(spec)");
      const slot = this.errorSlot(issue.path);
      if (slot) {
        slot.hidden = false;
        slot.textContent = issue.message;
      } else {
        unplaced.push(issue.message);
      }
      for (const control of this.controlsForPath(issue.path)) {
        control.setAttribute("aria-invalid", "true");
      }
    }
    if (issues.length > 0) {
      const count = distinct.size;
      this.specSummary.textContent = `Fix ${count} field${count === 1 ? "" : "s"} to build.${unplaced.length > 0 ? ` ${unplaced.join(" ")}` : ""}`;
      this.specSummary.hidden = false;
    } else {
      this.specSummary.hidden = true;
      this.specSummary.textContent = "";
    }
    this.updateBuildButton();
  }

  private focusFirstIssue(issues: ForgeIssue[]): void {
    const first = issues[0];
    if (!first) return;
    const controls = this.controlsForPath(first.path);
    const target = controls[0] ?? this.specSummary;
    target.focus();
  }

  private updateBuildButton(): void {
    const issues = this.displayedIssues();
    this.buildBtn.disabled = this.building || !this.draft || issues.length > 0;
    this.buildBtn.textContent = this.building ? "Building…" : "Build game";
  }

  private renderBuildState(): void {
    this.replanBtn.disabled = this.building;
    this.editPromptBtn.disabled = this.building;
    this.updateBuildButton();
  }

  private renderBanner(): void {
    if (this.health === "down") {
      this.banner.hidden = false;
      this.bannerText.textContent = forgeErrorMessage("network");
    } else {
      this.banner.hidden = true;
      this.bannerText.textContent = "";
    }
  }

  private renderPrompt(): void {
    if (this.promptInput.value !== this.prompt) {
      this.promptInput.value = this.prompt;
    }
    this.promptCount.textContent = `${[...this.prompt].length} / ${FORGE_PROMPT_MAX_LENGTH}`;
  }

  private renderPromptError(): void {
    if (this.promptError) {
      this.promptErrorEl.hidden = false;
      this.promptErrorEl.textContent = this.promptError;
    } else {
      this.promptErrorEl.hidden = true;
      this.promptErrorEl.textContent = "";
    }
  }

  private renderBuildError(): void {
    if (this.buildError) {
      this.buildErrorEl.hidden = false;
      this.buildErrorEl.textContent = this.buildError;
    } else {
      this.buildErrorEl.hidden = true;
      this.buildErrorEl.textContent = "";
    }
  }

  private renderPlanState(): void {
    this.planBtn.disabled = this.planning;
    this.planBtn.textContent = this.planning ? "Designing…" : "Plan game";
    this.cancelPlanBtn.hidden = !this.planning;
    this.promptInput.disabled = this.planning;
    for (const chip of Array.from(
      this.root.querySelectorAll<HTMLButtonElement>(".forge-chip"),
    )) {
      chip.disabled = this.planning;
    }
    if (this.planning) {
      const base = `Designing your game… ${this.planElapsed}s`;
      this.planStatus.textContent = this.planSlow
        ? `${base} Still thinking — you can cancel and try a simpler prompt.`
        : base;
    } else if (this.planStatus.textContent !== "") {
      this.planStatus.textContent = "";
    }
  }

  private renderRecentChips(): void {
    this.recentChips.replaceChildren();
    if (this.recent.length === 0) {
      this.recentChips.hidden = true;
      return;
    }
    this.recentChips.hidden = false;
    const label = document.createElement("span");
    label.className = "forge-chips-label";
    label.textContent = "Recent";
    this.recentChips.append(label);
    for (const prompt of this.recent) {
      const chip = document.createElement("button");
      chip.type = "button";
      chip.className = "forge-chip";
      chip.textContent = prompt;
      chip.disabled = this.planning;
      chip.addEventListener("click", () => this.setPromptValue(prompt, true));
      this.recentChips.append(chip);
    }
  }

  private renderPlanner(): void {
    if (this.planner === null) {
      this.plannerBadge.hidden = true;
      this.plannerBadge.textContent = "";
      delete this.plannerBadge.dataset.planner;
    } else {
      this.plannerBadge.hidden = false;
      this.plannerBadge.dataset.planner = this.planner;
      this.plannerBadge.textContent =
        this.planner === "llm" ? "AI-assisted plan" : "Template plan";
    }
    this.promptEcho.textContent = this.prompt.trim()
      ? `“${this.prompt.trim()}”`
      : "";
    this.notesList.replaceChildren();
    if (this.notes.length === 0) {
      this.notesBox.hidden = true;
      return;
    }
    this.notesBox.hidden = false;
    for (const note of this.notes) {
      const item = document.createElement("li");
      item.textContent = note;
      this.notesList.append(item);
    }
  }

  private renderBuiltCard(): void {
    const built = this.built;
    if (!built) {
      this.builtName.textContent = "";
      this.openTabLink.removeAttribute("href");
      this.keepStatusEl.textContent = "";
      return;
    }
    this.builtName.textContent = built.name;
    this.builtArchetype.textContent =
      built.archetype === "tag" ? "Tag" : "Collect";
    this.builtId.textContent = `Package ${built.packageId.slice(0, 8)}`;
    this.builtProvenance.textContent =
      built.planner === "llm"
        ? "Built from your prompt with AI assistance"
        : "Built from the template planner";
    const named =
      playUrlWithName(built.playUrl, this.options.getDisplayName()) ??
      built.playUrl;
    this.openTabLink.href = named;
    this.copyStatus.textContent =
      this.copyState === "copied" ? "Link copied." : "";
    const alreadyKept = this.myGames.some(
      (game) => game.packageId === built.packageId,
    );
    this.keepBtn.textContent = alreadyKept ? "Kept ✓" : "Keep this game";
    this.keepBtn.disabled = alreadyKept;
    this.keepStatusEl.textContent = this.keepStatus;
  }

  private renderMyGames(): void {
    this.myGamesList.replaceChildren();
    if (this.myGames.length === 0) {
      const empty = document.createElement("li");
      empty.className = "forge-empty";
      empty.textContent = "Games you keep show up here.";
      this.myGamesList.append(empty);
      return;
    }
    for (const game of this.myGames) {
      const item = document.createElement("li");
      item.className = "forge-game";
      item.dataset.packageId = game.packageId;
      const info = document.createElement("div");
      info.className = "forge-game-info";
      const name = document.createElement("span");
      name.className = "forge-game-name";
      name.textContent = game.name;
      const meta = document.createElement("span");
      meta.className = "forge-game-meta";
      meta.textContent = `${game.archetype === "tag" ? "Tag" : "Collect"} · ${game.packageId.slice(0, 8)}`;
      info.append(name, meta);
      const actions = document.createElement("div");
      actions.className = "forge-game-actions";
      const play = document.createElement("button");
      play.type = "button";
      play.className = "forge-btn forge-btn-small";
      play.textContent = "Play";
      play.setAttribute("aria-label", `Play ${game.name}`);
      play.addEventListener("click", () => this.playGame(game));
      const remove = document.createElement("button");
      remove.type = "button";
      remove.className = "forge-btn forge-btn-small";
      remove.textContent = "Delete";
      remove.setAttribute("aria-label", `Delete ${game.name}`);
      remove.addEventListener("click", () => this.deleteGame(game.packageId));
      actions.append(play, remove);
      item.append(info, actions);
      this.myGamesList.append(item);
    }
  }

  private renderStep(): void {
    const steps: Array<[ForgeStep, HTMLElement, HTMLElement]> = [
      ["prompt", this.stepPrompt, this.markPrompt],
      ["spec", this.stepSpec, this.markSpec],
      ["built", this.stepBuilt, this.markBuilt],
    ];
    for (const [name, section, mark] of steps) {
      const active = this.step === name;
      section.hidden = !active;
      mark.dataset.active = active ? "true" : "false";
      if (active) mark.setAttribute("aria-current", "step");
      else mark.removeAttribute("aria-current");
    }
  }

  private renderAll(): void {
    this.renderStep();
    this.renderPrompt();
    this.renderPromptError();
    this.renderBanner();
    this.renderPlanState();
    this.renderRecentChips();
    this.renderPlanner();
    if (this.draft) this.syncSpecFields();
    this.updateValidation();
    this.renderBuildState();
    this.renderBuildError();
    this.renderBuiltCard();
    this.renderMyGames();
  }

  private saveSession(): void {
    const validation = this.draft ? validateForgeSpec(this.draft) : null;
    saveForgeSession(this.session, {
      prompt: this.prompt,
      spec: validation?.ok ? validation.spec : null,
      packageId: this.built?.packageId ?? null,
      playUrl: this.built?.playUrl ?? null,
      planner: this.planner,
      notes: this.notes,
      step: this.step,
    });
  }

  private playGame(game: {
    packageId: string;
    name: string;
    playUrl: string;
  }): void {
    this.options.onPlayInHub({
      packageId: game.packageId,
      name: game.name,
      playUrl: game.playUrl,
    });
  }

  private deleteGame(packageId: string): void {
    this.myGames = removeKeptGame(this.local, packageId);
    if (this.built?.packageId === packageId) this.keepStatus = "";
    this.renderBuiltCard();
    this.renderMyGames();
    this.options.onToast?.("Removed from My games.", "info");
  }

  private async copyLink(): Promise<void> {
    if (!this.built) return;
    const url = this.built.playUrl;
    try {
      if (!navigator.clipboard?.writeText) {
        throw new Error("clipboard unavailable");
      }
      await navigator.clipboard.writeText(url);
      this.copyState = "copied";
      this.renderBuiltCard();
    } catch {
      this.copyState = "idle";
      this.copyStatus.textContent =
        "Couldn't copy — open the link in a new tab instead.";
    }
  }

  private isPortalOverlayOpen(): boolean {
    const overlay = document.querySelector<HTMLElement>(".portal-overlay");
    return overlay !== null && !overlay.hidden;
  }

  private focusableElements(): HTMLElement[] {
    return Array.from(
      this.root.querySelectorAll<HTMLElement>(
        "button, [href], input, select, textarea, [tabindex]",
      ),
    ).filter(
      (element) =>
        element.tabIndex >= 0 &&
        !element.matches(":disabled") &&
        element.closest("[hidden]") === null &&
        element.getAttribute("aria-hidden") !== "true",
    );
  }

  private trapTab(event: KeyboardEvent): void {
    const focusables = this.focusableElements();
    if (focusables.length === 0) {
      event.preventDefault();
      return;
    }
    const first = focusables[0];
    const last = focusables[focusables.length - 1];
    if (!first || !last) {
      event.preventDefault();
      return;
    }
    const active = document.activeElement;
    if (!(active instanceof HTMLElement) || !this.root.contains(active)) {
      event.preventDefault();
      (event.shiftKey ? last : first).focus();
      return;
    }
    if (event.shiftKey) {
      if (active === first || active === this.root) {
        event.preventDefault();
        last.focus();
      }
    } else if (active === last) {
      event.preventDefault();
      first.focus();
    }
  }
}

function safeLocalStorage(): StorageLike | null {
  try {
    return typeof window !== "undefined" ? window.localStorage : null;
  } catch {
    return null;
  }
}

function safeSessionStorage(): StorageLike | null {
  try {
    return typeof window !== "undefined" ? window.sessionStorage : null;
  } catch {
    return null;
  }
}
