// Preferences that outlive a session.
//
// # Two stores, one of them authoritative
//
// `localStorage` is read here because it is the only store available
// synchronously, and these values are needed before the first frame — a font
// size fetched over IPC is a font size applied after the editor has already
// been drawn in the wrong one.
//
// But it is a **cache, not the record**. The record is a file in the app
// config directory, beside `connections.json` and `session.json`, written
// through on every save and copied into `localStorage` by `src/boot.ts`
// before this module is ever read. It had to be: a webview's storage belongs
// to its *origin*, and this app has two — `http://localhost:1420` when run
// with `mise run dev`, `tauri://localhost` when installed — so a preference
// chosen in one build was invisible to the other, and an installer that
// resets the webview's data directory took the lot. That is what was behind
// "enabling the CLI integration never sticks". See `src-tauri/src/prefs.rs`.
//
// Reads stay defensive either way — storage throws outright in some
// embeddings, and a value written by a future version must not break this one.

import { api } from "./api";
import type { AiProvider, Recipe } from "./api";
import type { ThemePref } from "./theme";

export interface Settings {
  theme: ThemePref;
  /** A font stack, not a single family: an uninstalled font must fall back. */
  fontFamily: string;
  fontSize: number;
  /** Which syntax palette the editor uses. Composes with `theme` rather than
   *  replacing it: each preset is written for both grounds. */
  editorTheme: EditorTheme;
  /**
   * Whether the chrome's buttons show their names beside their icons
   * (Stage 38 D5).
   *
   * **The icon is never optional; the word is.** And the preference hides what
   * a control is *called*, never a word that says what it will *do*: with this
   * off and Diagnose on, the run button still reads "Diagnose" in the warning
   * colour, because Stage 35 decided the mode must be legible on the control
   * that acts. The output view segments keep their words too — they are a tab
   * set carrying counts, not named buttons.
   */
  showLabels: boolean;
  /** Defaults applied at boot to the controls in the editor header. */
  autoLimit: boolean;
  lint: boolean;
  /** Whether long lines wrap. Persisted but deliberately **not** mirrored
   *  in the Settings dialog: it is one click away in the editor header,
   *  and a second control for it is a second thing that can disagree. */
  wrapText: boolean;
  timeoutSecs: number;
  /** Rows for the generated "SELECT ... LIMIT n" browse query. */
  browseLimit: number;

  // --- export.
  /**
   * Rows per `INSERT` in an exported SQL script.
   *
   * **1,000 because it was measured, not because it looked reasonable.**
   * Batching barely changes how fast an export *runs* — the fetch dominates at
   * ~317k rows/s whatever the batch — but it decides how long the script takes
   * to **load**, which is the wait that belongs to whoever restores it. On
   * 100,000 rows: 274s at 1, 4.7s at 100, 1.3s at 1,000, 1.1s at 10,000.
   *
   * Capped at 10,000: past a thousand the gain is about 1% and each statement
   * grows tenfold, which is how a script meets the target server's
   * `max_allowed_packet`. See `docs/stage-22-schema-export.md` §9.5.
   */
  insertBatch: number;

  // --- assistant. Where questions go; the key lives in the keychain.
  aiProvider: AiProvider;
  /** Base URL, so any OpenAI-compatible server — including a local one — works. */
  aiBaseUrl: string;
  aiModel: string;
  /** Which CLI, when `aiProvider` is `localCli`. */
  aiRecipe: Recipe | null;

  // --- integrations. Which agent CLIs this app may run at all.
  //
  // Off by default, like the MCP server: an integration that is off is not
  // probed at startup, is not offered as a place to send questions, and spawns
  // nothing. Enabling one is what makes it worth warming.
  cliEnabled: Recipe[];

  // --- the MCP server. Off unless turned on; the token is in the keychain and
  // is deliberately not here — this file is localStorage, which is not where
  // credentials go.
  mcpEnabled: boolean;
  /** 0 means "whatever Rust's default is", resolved at boot from app_defaults. */
  mcpPort: number;

  /** Where the Flyway command line is. Empty means "whatever is on the PATH",
   *  which is right for anyone who installed it normally and useless for
   *  anyone who did not — hence the setting. */
  flywayPath: string;
}

/** The editor colour presets. `default` sets no attribute. */
export type EditorTheme = "default" | "muted" | "contrast";

export const EDITOR_THEMES: Array<{ value: EditorTheme; label: string }> = [
  { value: "default", label: "Default" },
  { value: "muted", label: "Muted" },
  { value: "contrast", label: "High contrast" },
];

export const DEFAULT_MONO =
  'ui-monospace, "SF Mono", "JetBrains Mono", Menlo, Consolas, monospace';

/** Offered families, each ending in the default stack so a miss falls back. */
export const FONTS: Array<{ label: string; stack: string }> = [
  { label: "System monospace", stack: DEFAULT_MONO },
  { label: "JetBrains Mono", stack: `"JetBrains Mono", ${DEFAULT_MONO}` },
  { label: "Fira Code", stack: `"Fira Code", ${DEFAULT_MONO}` },
  { label: "Cascadia Code", stack: `"Cascadia Code", "Cascadia Mono", ${DEFAULT_MONO}` },
  { label: "Consolas", stack: `Consolas, ${DEFAULT_MONO}` },
  { label: "Courier New", stack: `"Courier New", ${DEFAULT_MONO}` },
];

export const DEFAULTS: Settings = {
  theme: "system",
  fontFamily: DEFAULT_MONO,
  fontSize: 12,
  editorTheme: "default",
  showLabels: true,
  autoLimit: true,
  lint: true,
  wrapText: true,
  timeoutSecs: 0,
  browseLimit: 1000,
  insertBatch: 1000,
  aiProvider: "anthropic",
  aiBaseUrl: "https://api.anthropic.com",
  aiModel: "claude-opus-5",
  aiRecipe: null,
  cliEnabled: [],
  mcpEnabled: false,
  // Not a number: the default lives in Rust, and repeating it here is how the
  // two drift. `app_defaults` fills it in before Settings can be opened.
  mcpPort: 0,
  flywayPath: "",
};

/**
 * One-click starting points. Every entry but the first speaks the OpenAI
 * shape — which is why a second provider was cheap and a fifth is free.
 *
 * The model is left to the user wherever we cannot know it: which models a
 * local server has pulled is a property of that machine, and guessing produces
 * a confident 404.
 */
export const AI_PRESETS: Array<{
  label: string;
  provider: AiProvider;
  baseUrl: string;
  model: string;
  /** Placeholder when `model` is blank, so the field is not a mystery. */
  modelHint: string;
  /** Set on the CLI presets; the model is the CLI's own business. */
  recipe?: Recipe;
  /** Shown only while its integration is enabled in Settings. */
  needsIntegration?: Recipe;
}> = [
  {
    label: "Anthropic",
    provider: "anthropic",
    baseUrl: "https://api.anthropic.com",
    model: "claude-opus-5",
    modelHint: "claude-opus-5",
  },
  // The CLI presets. No base URL and no model: the CLI chose a model when the
  // person signed into it, and asking them to name one here would be asking
  // them to repeat a choice they already made somewhere else.
  {
    label: "Claude Code (CLI)",
    provider: "localCli",
    baseUrl: "",
    model: "",
    modelHint: "chosen by the CLI",
    recipe: "claude",
    needsIntegration: "claude",
  },
  {
    label: "Copilot CLI",
    provider: "localCli",
    baseUrl: "",
    model: "",
    modelHint: "chosen by the CLI",
    recipe: "copilot",
    needsIntegration: "copilot",
  },
  {
    label: "OpenAI",
    provider: "openAiCompatible",
    baseUrl: "https://api.openai.com/v1",
    model: "",
    modelHint: "the model name from your account",
  },
  {
    // Google's own OpenAI-compatibility layer, so this costs a preset rather
    // than an adapter: the key travels as `Authorization: Bearer`, which is
    // what the OpenAI path already sends. Google calls it beta and silently
    // ignores parameters it does not support — which for us is none, since we
    // send a model, messages and `stream`.
    label: "Google Gemini",
    provider: "openAiCompatible",
    baseUrl: "https://generativelanguage.googleapis.com/v1beta/openai/",
    model: "",
    modelHint: "a model from your account, e.g. gemini-2.5-pro",
  },
  {
    label: "Ollama (local)",
    provider: "openAiCompatible",
    baseUrl: "http://localhost:11434/v1",
    model: "",
    modelHint: "a model you have pulled, e.g. llama3.1",
  },
  {
    label: "LM Studio (local)",
    provider: "openAiCompatible",
    baseUrl: "http://localhost:1234/v1",
    model: "",
    modelHint: "the model loaded in LM Studio",
  },
  {
    label: "Other OpenAI-compatible",
    provider: "openAiCompatible",
    baseUrl: "",
    model: "",
    modelHint: "the model name your server expects",
  },
];

/** Exported for `src/boot.ts`, which seeds this key from the file. */
export const KEY = "db-query.settings";

/**
 * A number inside the range the UI can actually produce, or the default.
 *
 * Deliberately not a clamp. These values only ever come from our own controls
 * or from corruption, and 900 pinned to 22 is a size nobody chose — a reset is
 * more honest than an approximation of a value that was never meant.
 */
/** A string field, taken only when it really is a string. */
const text = (v: unknown, fallback: string): string =>
  typeof v === "string" ? v : fallback;

const provider = (v: unknown): AiProvider =>
  v === "openAiCompatible" || v === "anthropic" || v === "localCli"
    ? v
    : DEFAULTS.aiProvider;

/** One of the known recipes, or null. An unknown name is not a recipe. */
const recipe = (v: unknown): Recipe | null =>
  v === "claude" || v === "copilot" ? v : null;

/**
 * The enabled integrations, deduplicated and filtered to names we know.
 *
 * Filtered rather than trusted because this comes back from localStorage: a
 * value written by a future version — or by hand — must not end up being
 * passed to a process spawn as though it were a recipe.
 */
const recipes = (v: unknown): Recipe[] => {
  if (!Array.isArray(v)) return [];
  const out: Recipe[] = [];
  for (const item of v) {
    const r = recipe(item);
    if (r && !out.includes(r)) out.push(r);
  }
  return out;
};

const bounded = (n: number, lo: number, hi: number, fallback: number) =>
  Number.isFinite(n) && n >= lo && n <= hi ? Math.round(n) : fallback;

/**
 * Read what is stored, field by field.
 *
 * Deliberately not `{...DEFAULTS, ...parsed}`: that trusts every value in
 * storage, and one bad number — a font size of 400, a negative timeout — would
 * make the app unusable with no way back through the UI it broke.
 */
export function load(): Settings {
  let raw: unknown;
  try {
    raw = JSON.parse(localStorage.getItem(KEY) ?? "null");
  } catch {
    return { ...DEFAULTS };
  }
  if (!raw || typeof raw !== "object") return { ...DEFAULTS };
  const o = raw as Record<string, unknown>;
  const known = FONTS.some((f) => f.stack === o.fontFamily);
  return {
    // The theme has its own key and its own module; this field is only here so
    // the settings dialog can show it in one place.
    theme:
      o.theme === "light" || o.theme === "dark" || o.theme === "system"
        ? o.theme
        : DEFAULTS.theme,
    fontFamily: known ? (o.fontFamily as string) : DEFAULTS.fontFamily,
    fontSize: bounded(Number(o.fontSize), 9, 22, DEFAULTS.fontSize),
    editorTheme: EDITOR_THEMES.some((t) => t.value === o.editorTheme)
      ? (o.editorTheme as EditorTheme)
      : DEFAULTS.editorTheme,
    showLabels: typeof o.showLabels === "boolean" ? o.showLabels : DEFAULTS.showLabels,
    autoLimit: typeof o.autoLimit === "boolean" ? o.autoLimit : DEFAULTS.autoLimit,
    lint: typeof o.lint === "boolean" ? o.lint : DEFAULTS.lint,
    wrapText: typeof o.wrapText === "boolean" ? o.wrapText : DEFAULTS.wrapText,
    timeoutSecs: bounded(Number(o.timeoutSecs), 0, 3600, DEFAULTS.timeoutSecs),
    browseLimit: bounded(Number(o.browseLimit), 1, 1_000_000, DEFAULTS.browseLimit),
    insertBatch: bounded(Number(o.insertBatch), 1, 10_000, DEFAULTS.insertBatch),
    aiProvider: provider(o.aiProvider),
    aiBaseUrl: text(o.aiBaseUrl, DEFAULTS.aiBaseUrl),
    aiModel: text(o.aiModel, DEFAULTS.aiModel),
    aiRecipe: recipe(o.aiRecipe),
    cliEnabled: recipes(o.cliEnabled),
    mcpEnabled: typeof o.mcpEnabled === "boolean" ? o.mcpEnabled : DEFAULTS.mcpEnabled,
    // Unprivileged ports only: a stored 80 would fail to bind on every
    // platform and read as the feature being broken. Anything outside the
    // range — including a stored 0 — falls back to the 0 sentinel, which means
    // "use whatever Rust says", so a nonsense value self-heals.
    mcpPort: bounded(Number(o.mcpPort), 1024, 65535, DEFAULTS.mcpPort),
    flywayPath: text(o.flywayPath, DEFAULTS.flywayPath),
  };
}

export function save(s: Settings) {
  try {
    localStorage.setItem(KEY, JSON.stringify(s));
  } catch {
    // Unavailable storage means the change applies to this session only, which
    // is better than refusing to apply it at all.
  }
  // And through to the file, which is what makes the change outlive this
  // origin. Unawaited and swallowed on purpose: a preference that has already
  // been applied and cached must not raise a dialog because a disk was full,
  // and the next save will try again.
  void api.prefsSave(s as unknown as Record<string, unknown>).catch(() => {});
}

/**
 * Push the visual settings into CSS, where the editor and the grid both read
 * them. Everything else is applied by whoever owns that control.
 */
export function applyAppearance(s: Settings) {
  const root = document.documentElement;
  root.style.setProperty("--mono", s.fontFamily);
  root.style.setProperty("--code-size", `${s.fontSize}px`);
  // An attribute rather than inline properties, so the palettes stay in the
  // stylesheet where they can be read next to the theme they belong to.
  // Default sets nothing, so its block is the plain `:root` one.
  if (s.editorTheme === "default") delete root.dataset.editorTheme;
  else root.dataset.editorTheme = s.editorTheme;
}
