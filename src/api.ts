// Typed mirror of the Rust command surface. Keep in sync with src-tauri/src.
import { Channel, invoke as sendToRust } from "@tauri-apps/api/core";

// ------------------------------------------------------------- the logbook
//
// Every command in this file goes through the wrapper below, so the log gets a
// line per call without 58 call sites saying so.
//
// **The arguments are passed through and never read.** That is the whole
// discipline: three commands here take a password, and a wrapper that logged
// `args` would write one down the first time somebody connected. It logs the
// command *name*, how long it took, and — when it fails — the error.

type NoteLevel = "debug" | "info" | "warn" | "error";
type Note = { level: NoteLevel; area: string; message: string };

/** Queued notes, flushed together. One IPC call per log line would double the
 *  traffic across the boundary to say nothing new. */
let queued: Note[] = [];
let flushTimer: number | undefined;

function flush() {
  flushTimer = undefined;
  const entries = queued;
  queued = [];
  if (entries.length === 0) return;
  // A failure to log is not a failure worth surfacing, and re-logging it would
  // be a loop.
  void sendToRust("log_notes", { entries }).catch(() => {});
}

/**
 * Record something. Batched by default; `now` sends immediately, which is what
 * an error wants — the interesting line is usually the last one before things
 * stopped working, and a crash inside the flush window would lose it.
 */
export function note(level: NoteLevel, area: string, message: string, now = false) {
  queued.push({ level, area, message });
  if (now || level === "error") {
    if (flushTimer !== undefined) clearTimeout(flushTimer);
    flush();
    return;
  }
  if (flushTimer === undefined) flushTimer = window.setTimeout(flush, 200);
}

/**
 * Send a command, and tell the log what happened.
 *
 * Shadows the imported `invoke` deliberately: every call site below already
 * says `invoke(...)`, so instrumenting them is this one function rather than
 * 58 edits that can be forgotten one at a time.
 */
/**
 * Commands whose *success* is not news.
 *
 * Named rather than filtered by a duration, because a threshold makes the log
 * different on a fast machine than a slow one and different again in a test.
 * This list is short and the reason is the same for each: they run on a timer
 * or on every keystroke, and the ring is only 2000 entries — `save_session`
 * alone, debounced at one a second, would push a whole session's worth of
 * interesting lines out of the report while somebody typed.
 *
 * **A failure is always logged, including these.** What is suppressed is
 * "nothing happened, repeatedly".
 */
const ROUTINE = new Set(["save_session", "tab_status", "list_connections"]);

/**
 * An error as a person would want it in the log.
 *
 * Most commands reject with a string, but some reject with a structure — a
 * refused Flyway apply is `{ message, suggestsRepair }` — and `String()` of an
 * object is `[object Object]`, which is what the diagnostics report showed on
 * the one failure somebody needed to read.
 */
function describeError(err: unknown): string {
  if (typeof err === "string") return err;
  if (err && typeof err === "object" && typeof (err as { message?: unknown }).message === "string") {
    return (err as { message: string }).message;
  }
  try {
    return JSON.stringify(err);
  } catch {
    return String(err);
  }
}

async function invoke<T>(cmd: string, args?: Record<string, unknown>): Promise<T> {
  const started = performance.now();
  try {
    const out = await sendToRust<T>(cmd, args);
    const ms = Math.round(performance.now() - started);
    if (!ROUTINE.has(cmd)) note("debug", "ui", `${cmd} ok in ${ms}ms`);
    return out;
  } catch (err) {
    const ms = Math.round(performance.now() - started);
    note("error", "ui", `${cmd} failed after ${ms}ms: ${describeError(err)}`);
    throw err;
  }
}


/**
 * Everything about a connection except its secret. **This is exactly what is
 * written to the config file.**
 *
 * Deliberately holds no password, so keeping it secret-free by construction
 * means the config file cannot leak one even by accident. It also holds nothing
 * derived — see `ProfileView` for why that separation matters.
 */
/**
 * What an update check found. Mirrors Rust's `UpdateStatus`.
 *
 * `unsupported` is not an error: the Linux build ships as a `.deb`, which the
 * updater cannot replace in place, and saying so up front beats failing after
 * a download.
 */
export type UpdateStatus =
  | { type: "unsupported"; reason: string }
  | { type: "upToDate"; current: string }
  | {
      type: "available";
      current: string;
      version: string;
      notes: string | null;
      date: string | null;
    };

export interface ConnProfile {
  id: string;
  name: string;
  /** Identification, not decoration — answers "which server am I on". */
  colour: string;
  host: string;
  port: number;
  user: string;
  database: string | null;
  allowInvalidCerts: boolean;

  /**
   * Which engine this connects to. Optional in the type as it is in the file:
   * a profile written before Stage 11 has none and means MySQL.
   */
  kind?: EngineKind;
  /** Base URL, for engines addressed by one. MySQL uses host and port. */
  url?: string;
  auth?: HttpAuth;
  /** This account authenticates with no secret at all — a MySQL user whose
   *  password is empty. Distinct from "no password is stored", which cannot
   *  tell "there isn't one" from "we don't know it". */
  noPassword?: boolean;
  /** Refuse statements that change data or schema on this connection.
   *
   *  A guard rail, not a boundary: whoever can open the connection can clear
   *  it. Applied in Rust by narrowing the connection's capabilities at
   *  connect, so the whole app keeps asking `capabilities.writes`. */
  readOnly?: boolean;
  /**
   * Path to this connection's **AI dictionary** — what its tables and columns
   * mean, for the assistant and the MCP server to read beside the names and
   * types they already see.
   *
   * A path, never a copy: the file lives with the schema it describes, in a
   * repository, and is re-read every time it is used. Several connections may
   * hold the same path, which is the point — one edit reaches dev, UAT and
   * production. Optional in the type as it is in the file.
   */
  dictionary?: string | null;
}

export type EngineKind = "mysql" | "elasticsearch";

/** How to authenticate an HTTP engine. A local cluster usually wants nothing. */
export type HttpAuth =
  | { type: "none" }
  | { type: "basic"; user: string }
  | { type: "apiKey" };

/**
 * A profile as it comes *back* from the backend: the stored fields plus facts
 * derived at runtime.
 *
 * Mirrors Rust's `ProfileView`. The two shapes are kept apart because they had
 * opposite needs and once shared a type: `rememberPassword` had to stay out of
 * the config file and had to reach the UI, and the attribute that achieved the
 * first silently defeated the second. Every remembered password then looked
 * forgotten on the next launch.
 */
export type ProfileView = ConnProfile & {
  /** Derived from the keychain, never persisted — true when a password is stored. */
  rememberPassword: boolean;
  /** True when connecting needs a secret we do not already hold — i.e. when the
   *  UI has to ask. A cluster with no authentication never does; nor does an
   *  account whose password is empty and known to be. Derived in Rust so the
   *  two sides cannot disagree about the rule. */
  needsSecret: boolean;
};

/** Procedure or function. Mirrors Rust's `RoutineKind`. */
export type RoutineKind = "procedure" | "function";

export interface RoutineParam {
  name: string;
  /** "IN" | "OUT" | "INOUT". Functions report no mode; they are all IN. */
  mode: string;
  dataType: string;
}

export interface RoutineRef {
  name: string;
  kind: RoutineKind;
  /** Return type — set for functions, null for procedures. */
  returns: string | null;
  params: RoutineParam[];
}

/**
 * What a generated `DROP` targets.
 *
 * A discriminated union rather than a name plus a kind string: a half-specified
 * target — a column with no table, a routine with no kind — cannot be built.
 */
export type DropTarget =
  | { type: "schema"; db: string }
  | { type: "table"; db: string; name: string }
  | { type: "view"; db: string; name: string }
  | { type: "column"; db: string; table: string; name: string }
  | { type: "routine"; db: string; name: string; kind: RoutineKind };

export interface AppDefaults {
  /** Rows a generated SELECT asks for. */
  browseLimit: number;
  /** The executor's per-statement safety ceiling. A different thing entirely. */
  maxRows: number;
  /** Where the MCP server listens when nobody has chosen. From Rust, so the
   *  number Settings shows is the number that gets bound. */
  mcpPort: number;
}

/**
 * How a CSV should be written.
 *
 * Every field here is a decision the format forces and cannot make for us —
 * most of all `nullAs`, because CSV has no way to tell NULL from an empty
 * string and they are different values.
 */
export interface CsvOptions {
  delimiter: string;
  /** RFC 4180 and Excel want CRLF; Unix tools do not. */
  crlf: boolean;
  /** Without it Excel mangles non-ASCII; with it some Unix tools show a stray BOM. */
  bom: boolean;
  headers: boolean;
  /** What a NULL becomes. Empty by default — and warned about. */
  nullAs: string;
  /**
   * Prefix `'` to fields starting `=`, `+`, `-`, `@` so spreadsheets do not
   * execute them. Off by default: it changes the exported value.
   */
  formulaGuard: boolean;
}

export const defaultCsvOptions = (): CsvOptions => ({
  delimiter: ",",
  crlf: true,
  bom: true,
  headers: true,
  nullAs: "",
  formulaGuard: false,
});

export interface InsertOptions {
  table: string;
  db: string | null;
  createTable: boolean;
  /** Rows per statement. Multi-row inserts replay far faster than one each. */
  batchSize: number;
}

/** The table a result set came from, when it came from exactly one. */
export interface SourceTable {
  connectionId: string;
  db: string;
  table: string;
}

export type ExportFormat = "csv" | "inserts";

/**
 * A result set as the grid holds it.
 *
 * One object rather than three arguments because they are one thing: rows
 * without `truncated` is how a partial export gets presented as a whole one.
 */
export interface ResultSet {
  columns: ColumnMeta[];
  rows: CellValue[][];
  /** The row ceiling had already cut this short before it reached the grid. */
  truncated: boolean;
}

export interface ExportOptions {
  csv: CsvOptions;
  inserts: InsertOptions;
}

export interface ExportOutcome {
  path: string;
  rowsWritten: number;
  /**
   * The rows exported were already cut short by the row ceiling. The file is
   * complete for what was on screen and incomplete for the query — never
   * present it as the latter.
   */
  truncatedSource: boolean;
  bytesWritten: number;
  /** True and unwelcome: a binary column, a NULL CSV cannot express. */
  warnings: string[];
}

/**
 * What one engine supports.
 *
 * Read by the UI so a menu cannot offer what the engine will refuse. Branch on
 * these, **never** on `engine` — that field is for display and for telling the
 * assistant which dialect to write; anything behavioural belongs in a flag, or
 * a fourth engine has to be remembered in every place that guessed from a name.
 */
export interface Capabilities {
  engine: string;
  writes: boolean;
  transactions: boolean;
  multiStatement: boolean;
  delimiterBlocks: boolean;
  routines: boolean;
  cancellation: boolean;
  /** Flyway can drive this engine, so a project can be attached to a
   *  connection on it. A capability, never a check on the engine's name. */
  migrations: boolean;
  /** `writes` is false because the *connection* was marked read-only, not
   *  because the engine cannot write. Only the refusal wording depends on the
   *  difference — everything else asks `writes`. */
  readOnly: boolean;
  streamingExport: boolean;
  /** A whole schema can be written out as a script that recreates it.
   *  Separate from `streamingExport`, which is about one result set: an index
   *  with a mapping has no CREATE statement to dump at all. */
  schemaExport: boolean;
  /** A folder of `.sql` scripts can be run and its results written out. */
  scriptFiles: boolean;
  rowCap: "clientLimit" | "serverPageSize";
  /** What this engine calls the thing `USE` switches between. */
  namespaceLabel: string;
  /** Describing a whole namespace costs one round trip, so describing every
   *  namespace costs one each. The gate on autocomplete's prefetch: engines
   *  without it get table names prefetched and their columns on demand. */
  bulkColumns: boolean;
  /** The server keeps counters about its own workload that can be read as
   *  tables. The gate on the performance panel (Stage 31) — a capability, not
   *  a check on `engine`. */
  workloadDigests: boolean;
  /** The server will describe its own plan and count its own session. The gate
   *  on Diagnose mode (Stage 35). */
  diagnose: boolean;
  /** A `SELECT` may read from a parenthesised `SELECT`, with the outer query
   *  free to aggregate it. The gate on the Chart view's grouped re-run (Stage
   *  40), which wraps the statement that produced a result rather than parsing
   *  it. Elasticsearch SQL supports a sub-select only where it flattens into
   *  one `SELECT`, which an outer `GROUP BY` does not — see `engine.rs`. */
  derivedTables: boolean;
}

export interface ConnInfo {
  id: string;
  /** `null` when the server will not say — an Elasticsearch account without the
   *  `monitor` cluster privilege can run every query here and still not be
   *  allowed to read the cluster's version. Shown as `?`. */
  serverVersion: string | null;
  databases: string[];
  currentDatabase: string | null;
  capabilities: Capabilities;
}

/** A saved connection that a Flyway environment *is* — same host, port and
 *  user. Computed by Rust every time, never stored (Stage 17 §3.2). */
export interface FlywayMatch {
  connectionId: string;
  name: string;
  colour: string;
  readOnly: boolean;
}

/** One environment in a Flyway project. Carries no password: no type on the
 *  Rust side has a field for one. */
export interface FlywayEnvironment {
  id: string;
  displayName: string | null;
  /** Echoed back as `FlywayConfirmed` when a write is confirmed. */
  url: string;
  user: string | null;
  /** `host:port`, or the URL when Rust could not read it. */
  target: string;
  /** Saved connections this environment is, in rail order. */
  matches: FlywayMatch[];
}

/** One added project, as the file reads now. */
export interface FlywayProjectView {
  id: string;
  path: string;
  /** Last selected environment, else the file's own default. */
  selected: string | null;
  name: string | null;
  outOfOrder: boolean;
  environments: FlywayEnvironment[];
  /** Why the file could not be read; the project stays listed. */
  error: string | null;
}

export interface FlywayProjectList {
  projects: FlywayProjectView[];
  warning: string | null;
}

/** What the confirmation showed. Rust refuses the write if the file now says
 *  something else. */
export interface FlywayConfirmed {
  url: string;
  user: string | null;
}

/** One migration, in Flyway's own words. `state` is kept as Flyway sends it —
 *  an unknown state should reach the user as itself, not as "other". */
export interface FlywayMigration {
  version: string | null;
  description: string;
  state: string;
  category: string | null;
  kind: string | null;
  /** Absolute, which is why the app never reads `locations` itself. */
  filepath: string | null;
  installedOnUtc: string | null;
  installedBy: string | null;
  executionTimeMs: number | null;
  /** What the next apply would do with it. Derived in Rust from `state`, so
   *  the renderer never has to know what Flyway's dozen words mean. */
  group: FlywayGroup;
}

/**
 * The axis the pane groups on: not "has this run" but **"will this run"**.
 *
 * Most of Flyway's states — `Ignored`, `Superseded`, `Above Baseline`,
 * `Missing` — differ in *why* they will not run rather than in whether they
 * will, which is the only thing that matters before applying.
 */
export type FlywayGroup = "pending" | "failed" | "done";

/**
 * Why an apply did not happen.
 *
 * A structure rather than a string for one reason: `suggestsRepair` cannot be
 * worked out from the list. A migration edited after it ran is still reported
 * as `Success` by `info`, so the only sign of it is Flyway refusing the apply
 * and saying to run repair.
 */
export interface FlywayApplyFailed {
  message: string;
  suggestsRepair: boolean;
  /** How many steps of the plan finished before it failed. **An apply is a
   *  sequence since Stage 39, so a failure is not always "nothing happened"**:
   *  a plan that fails at step 3 of 5 has already written steps 1 and 2. */
  stepsRun: number;
  /** How many steps the plan held. 1 for an apply with nothing marked. */
  stepsPlanned: number;
}

/**
 * One `flyway info`, and enough to know later whether it is still true.
 *
 * `folders` are the folders Flyway read the migrations from — its own
 * `filepath`s, never `locations`. `fingerprint` digests those folders' contents
 * (Stage 24 §2.2): ask `flywayFingerprint` for the same folders later, and an
 * identical answer means the files have not moved, so this reading still
 * describes what an apply would do. Matching costs milliseconds where asking
 * Flyway costs seconds.
 */
/** How much a dictionary says about one database. */
export interface DictionaryCounts {
  tables: number;
  columns: number;
}

/** A note with nothing to attach to. `column` is null when the table is gone. */
export interface DictionaryUnmatched {
  table: string;
  column: string | null;
}

/**
 * What a dictionary says, and what is wrong with it — answered for the
 * **buffer**, so the tab's squiggles and its header describe what is on screen
 * rather than what was last saved.
 */
export interface DictionaryCheck {
  /** Parse errors, as byte offsets, exactly like `lintSql`'s. */
  diagnostics: Diagnostic[];
  counts: DictionaryCounts;
  /** Empty while the schema is unknown — "not loaded" is not "not there". */
  unmatched: DictionaryUnmatched[];
  warning: string | null;
}

/** One table's notes, as something outside the app proposes them. Mirrors
 *  `dictionary::NoteEdit`. */
export interface DictionaryNoteEdit {
  table: string;
  note?: string | null;
  join?: string | null;
  columns: Record<string, string>;
}

/** What one table's merge did: field labels written, and labels left alone
 *  because the user had already written them. Mirrors `dictionary::Applied`. */
export interface DictionaryApplied {
  table: string;
  wrote: string[];
  kept: string[];
}

/** A table whose notes were not written, and why. */
export interface DictionarySkipped {
  table: string;
  why: string;
}

/** The merged text, and what became of each table. */
export interface DictionaryMerged {
  text: string;
  applied: DictionaryApplied[];
  skipped: DictionarySkipped[];
}

/**
 * What the dictionary describes in one database, keyed lower-case so the tree
 * can compare against whatever case the server reported.
 */
export interface DictionaryMarks {
  /** table → the columns it describes. */
  tables: Record<string, string[]>;
  unmatched: DictionaryUnmatched[];
}

export interface FlywayReading {
  migrations: FlywayMigration[];
  folders: string[];
  fingerprint: string;
}

/** What an apply did. `executed` is Flyway's own count. */
export interface FlywayApplied {
  /** How many Flyway ran, summed over the plan's steps. */
  executed: number;
  /** How many it wrote a schema history row for **without running** — the
   *  Stage 39 count. Flyway reports these as `migrationsExecuted` too, which
   *  is the one place that number is not a count of SQL that ran. */
  skipped: number;
  target: string | null;
  /** The list as it is now, from an `info` that ran in the same invocation —
   *  free. `null` for a targeted apply (not batched), a plan that ends in a
   *  skip, or a failed one, and the caller then asks for itself. */
  info: FlywayReading | null;
  /** How many Flyway invocations the plan was. 1 when nothing was marked. */
  steps: number;
}

/** What to do with one migration: run its SQL, or write its history row and
 *  run nothing. */
export type FlywayAction = "run" | "skip";

/**
 * One Flyway invocation in an apply plan.
 *
 * **An apply is a sequence, not one call.** `-skipExecutingMigrations` is
 * invocation-wide while `-target` is a ceiling, so running V1, recording V2 and
 * running V3 cannot be one invocation. Each step is a JVM start, ~4.6s measured
 * against 13.5.0 on 2026-12-09, which is why the confirmation shows the list
 * rather than hiding it.
 *
 * `repeatables` is the prologue: `-target` does not exclude repeatable
 * migrations, so without it a skip step marks every pending repeatable as
 * applied without running it.
 */
export type FlywayStep =
  | { kind: "repeatables" }
  | { kind: "run"; upTo: string | null }
  | { kind: "skip"; upTo: string };

/** One row's decision, as the person left it in front of the list. */
export interface FlywayDecision {
  version: string;
  action: FlywayAction;
}

/** One migration a repair touched. Enough to name it; the row it describes is
 *  gone, so there is no state to report. */
export interface FlywayTouched {
  version: string | null;
  description: string;
}

/**
 * What a repair did.
 *
 * Three lists rather than a count, because they are three different things
 * happening to a schema history — and `aligned` in particular is a different
 * problem wearing the same button: it rewrites checksums to match migrations
 * that were **edited after they ran**.
 */
export interface FlywayRepaired {
  /** Flyway's own sentences, e.g. "Removed failed migrations". */
  actions: string[];
  removed: FlywayTouched[];
  deleted: FlywayTouched[];
  aligned: FlywayTouched[];
  /** As `FlywayApplied.info`: the refreshed list, from the same invocation. */
  info: FlywayReading | null;
}

export interface ProfileList {
  profiles: ProfileView[];
  /** Set when the config file could not be read and was moved aside. */
  warning: string | null;
}

export interface SaveProfileOutcome {
  profile: ProfileView;
  /** Profile saved but the password did not — show it and fall back to prompting. */
  passwordWarning: string | null;
  passwordStored: boolean;
}

export interface ConnectionStatus {
  id: string;
  name: string;
  colour: string;
  hostLabel: string;
  connected: boolean;
  serverVersion: string | null;
  openTabs: number;
  runningTabs: number;
}

/** Per-tab status. Each tab has its own connection and active database. */
export interface TabStatus {
  connected: boolean;
  running: boolean;
  currentDatabase: string | null;
  connectionId: number;
}

export interface TableRef { name: string; kind: string; }
export interface ColumnInfo { name: string; dataType: string; nullable: boolean; key: string | null; }

export type TypeHint = "numeric" | "text" | "temporal" | "binary" | "bool";
export interface ColumnMeta { name: string; typeHint: TypeHint; sqlType: string; }

/** Untagged on the Rust side: null stays null, numbers stay numbers. */
/**
 * Mirrors Rust's `CellValue`, which is `#[serde(untagged)]`.
 *
 * `BinaryCell` is the odd one: the bytes of a BLOB never cross the IPC boundary
 * — only the fact that they were binary, and how many. It used to arrive as the
 * *string* `"<binary, 12 bytes>"`, which made a real string of those characters
 * indistinguishable from real bytes and forced the SQL export to guess from the
 * column type instead. `bytes` is null when even the length is unknown.
 */
export interface BinaryCell {
  bytes: number | null;
}

export type CellValue = null | number | boolean | string | BinaryCell;

/** Narrow a cell to the binary case. */
export function isBinaryCell(v: CellValue): v is BinaryCell {
  return typeof v === "object" && v !== null && "bytes" in v;
}

/** How a binary cell reads. Mirrors `CellValue::binary_placeholder` in Rust. */
export function binaryPlaceholder(v: BinaryCell): string {
  return v.bytes === null ? "<binary>" : `<binary, ${v.bytes} bytes>`;
}

/**
 * Mirrors Rust's `StatementKind`. `session` covers SET / USE / COMMIT and
 * friends: statements for which a row count was never the point.
 */
export type StatementKind = "select" | "rowReturning" | "modify" | "session" | "other";

export type Outcome =
  | { type: "rows"; columns: ColumnMeta[]; rows: CellValue[][]; truncated: boolean }
  | { type: "affected"; rows: number }
  | { type: "error"; message: string };

/** Where a multi-set export will write, and what it would replace. */
export interface SetsDestination {
  folder: string;
  /** Every file the export will write, in set order. */
  names: string[];
  /** Those of them the folder already holds. */
  existing: string[];
}

/** One result set, carrying the number the strip shows beside it. */
export interface NumberedSet {
  label: number;
  result: ResultSet;
}

/** What one file in a multi-set export came to. `error` is set when that one
 *  file failed; the others may still have been written. */
export interface SetOutcome {
  label: number;
  name: string;
  rowsWritten: number;
  truncatedSource: boolean;
  bytesWritten: number;
  error: string | null;
}

export interface AllSetsOutcome {
  folder: string;
  files: SetOutcome[];
  warnings: string[];
}

export interface StatementResult {
  /** Byte offsets of this statement inside the script that was submitted. Add
   *  the script's own offset in the buffer to find it in the editor. */
  start: number;
  end: number;
  sql: string;
  effectiveSql: string | null;
  kind: StatementKind;
  outcome: Outcome;
  elapsedMs: number;
}

/** What `statement_at_cursor` answers. */
export interface StatementAt {
  sql: string;
  /** Byte offset of `sql` within the buffer that was sent. */
  start: number;
}

/** One line of a plan, as `diagnose.rs` parsed it (Stage 35). */
export interface PlanNode {
  depth: number;
  op: string;
  detail: string;
  estRows: number | null;
  cost: number | null;
  actualRows: number | null;
  loops: number | null;
  timeMs: number | null;
  /** `timeMs × loops`, children included. */
  totalMs: number | null;
  /** That, minus the children's totals. What this node itself cost. */
  selfMs: number | null;
  neverExecuted: boolean;
  unparsed: boolean;
}

/** A session counter that moved while the statement ran. */
export interface DiagCounter {
  name: string;
  delta: number;
  /** A non-zero value is itself the finding. */
  notable: boolean;
}

export type DiagSeverity = "high" | "medium" | "note";

/** A verdict, its evidence, and SQL to try where the evidence supports one. */
export interface Finding {
  code: string;
  title: string;
  severity: DiagSeverity;
  evidence: string;
  suggestion: string | null;
}

/** Where a plan came from, so the view never implies a measurement it lacks. */
export type PlanSource = "tree" | "analyze" | "classic";

/** Everything one diagnosis produced (Stage 35). */
export interface StatementDiagnosis {
  statement: string;
  /** Literals replaced. What goes to the assistant unless asked otherwise. */
  normalised: string;
  source: PlanSource;
  plan: PlanNode[];
  classic: (string | null)[][];
  classicColumns: string[];
  counters: DiagCounter[];
  findings: Finding[];
  measuredMs: number | null;
  rowsSent: number | null;
  notes: string[];
}

/** A statement Diagnose would not touch, and why. */
export interface SkippedStatement {
  sql: string;
  why: string;
}

export interface ScriptResult {
  statements: StatementResult[];
  totalElapsedMs: number;
  abortedAt: number | null;
  delimiterDetected: boolean;
  cancelled: boolean;
  timedOut: boolean;
  /**
   * The tab's connection had died and was replaced before this ran.
   *
   * A reconnect is the right behaviour — a connection the server reaped while
   * you were away should heal, not break. But a new connection is a new
   * session, so temporary tables, session variables and any open transaction
   * are gone, and that is not something to discover from a later error.
   */
  reconnected: boolean;
}

/** One entry per engine we can open files for. The dialog filters and the
 *  editor's syntax mode both derive from this, so adding an engine later means
 *  editing one list in Rust. */
export interface FileTypeSpec {
  label: string;
  extensions: string[];
  dialect: string;
}

// ---------------------------------------------------------------- assistant

/**
 * Which wire format to speak. Two, not five: Ollama, LM Studio, llama.cpp,
 * vLLM, OpenRouter, Groq and Azure all expose the OpenAI Chat Completions
 * shape, so "openAiCompatible plus a base URL" reaches every one of them.
 */
export type Provider = "anthropic" | "openAiCompatible";

/**
 * Which agent CLI. A closed list, mirroring Rust's `agentcli::Recipe` — the
 * thing a person configures is *which of these*, never a command line.
 */
export type Recipe = "claude" | "copilot";

/**
 * Where answers come from. `localCli` is not a Rust `Provider`: the CLI path
 * has its own command and needs no key or URL, so widening the Rust enum would
 * have added a variant whose `key_id` and `endpoint` mean nothing.
 */
export type AiProvider = Provider | "localCli";

/** Where to send questions. Not a secret — the key is separate. */
/**
 * What one Flyway run printed.
 *
 * `stdout` is a JSON document, because every operation is run with
 * `-outputType=json` — so the pane renders it rather than printing it.
 */
export interface FlywayLastRun {
  op: string;
  code: number | null;
  stdout: string;
  stderr: string;
}

export interface AssistantConfig {
  provider: AiProvider;
  baseUrl: string;
  model: string;
  /** Set when `provider` is `localCli`; ignored otherwise. */
  recipe: Recipe | null;
}

/**
 * What a readiness probe found. Costs nothing to ask — no model call, no
 * billable request — which is what lets it run at startup.
 */
export interface CliStatus {
  installed: boolean;
  signedIn: boolean;
  /** What to tell the person. Empty when it is simply ready. */
  detail: string;
}

export interface AssistantStatus {
  /** A key is stored for this provider. It never comes back out. */
  hasKey: boolean;
  /** Usable — a local model needs no key. */
  ready: boolean;
  /** Nothing leaves the machine. Worth saying out loud. */
  local: boolean;
}

export interface ChatMessage {
  role: "user" | "assistant";
  content: string;
}

/** What arrives while a reply is being written. */
export type AssistantEvent =
  /**
   * The provider is up and about to answer. **Only a CLI sends this**: Copilot
   * CLI is silent for its first couple of seconds while it starts and refreshes
   * its token, and an empty bubble for that long reads as broken.
   */
  | { type: "started" }
  /**
   * What the prompt could carry of the schema — **for the person, not the
   * model.** Sent once, before the answer.
   *
   * The prompt has always told the model that columns were listed for only
   * some tables. The one who can do something about it heard nothing, and in
   * the Stage 30 field report that is exactly where the failure went
   * unexplained: the assistant said it was guessing and there was no way to
   * see why. `elided` is most relevant first, and empty when everything
   * fitted.
   */
  | { type: "context"; described: number; elided: string[] }
  | { type: "thinking"; delta: string }
  | { type: "text"; delta: string }
  | { type: "done"; stopReason: string | null }
  | { type: "failed"; message: string };

// ------------------------------------------------------------------ history

/**
 * One statement in the history list — the newest run of it, plus how often it
 * has been run. `sql` is always what the user wrote, never a rewritten form.
 */
export interface HistoryHit {
  /** Unix milliseconds. */
  at: number;
  connectionId: string;
  database: string | null;
  sql: string;
  kind: StatementKind;
  /** "ok" | "error" — a failed statement is often the one worth finding. */
  status: string;
  rows: number | null;
  elapsedMs: number;
  error: string | null;
  /** "user" or "assistant" — where the statement came from. */
  source: string;
  runs: number;
}

// ------------------------------------------------------------------ session

/**
 * One tab as it is written down. Nothing describing a *result* is here: results
 * are unbounded and stale by definition, so a restored tab shows its script and
 * an empty results pane.
 */
export interface StoredTab {
  title: string;
  filePath: string | null;
  dialect: string;
  encoding: string;
  lineEnding: string;
  /** The file began with a UTF-8 BOM, so a Save puts one back. */
  bom?: boolean;
  /** The mtime the baseline came from, so the save-time conflict check
   *  still has something to compare against after a restart. */
  mtimeMs: number | null;
  /** Present only when this is the only copy: an untitled tab, or a
   *  file-backed tab with unsaved edits. */
  text: string | null;
  cursor: number;
  activeDb: string | null;
  untitledNumber: number | null;
  /** Arrived through the MCP server rather than being opened by the user.
   *  Stored, because provenance that lasts only until you quit is provenance
   *  you cannot rely on. Absent in files written before Stage 13. */
  /** Where the tab came from. Absent in a session written before Stage 17,
   *  which had only `external` and meant MCP by it. */
  origin?: "own" | "mcp" | "migration";
  /** @deprecated Read for sessions written before Stage 17; never written. */
  external?: boolean;
}

export interface StoredWorkspace {
  connectionId: string;
  tabs: StoredTab[];
  /** An index, not an id: restored tabs are minted fresh ids. */
  activeIndex: number;
}

export interface SessionStore {
  version: number;
  connections: StoredWorkspace[];
}

export interface McpStatus {
  running: boolean;
  port: number | null;
  /** The full URL a client is configured with, when running. */
  url: string | null;
}

/**
 * What `put_query` sends. Mirrors `mcp::PutQuery` in Rust.
 *
 * The connection id travels with it so a tab that arrives after the user has
 * switched connection can say so, rather than quietly attaching to whichever
 * workspace happens to be in front.
 */
export interface McpPutQuery {
  sql: string;
  connectionId: string;
}

/** Mirrors `mcp::PUT_QUERY_EVENT`. */
export const MCP_PUT_QUERY_EVENT = "mcp://put-query";

/**
 * What `put_notes` sends: notes for one or more tables, **structured**, to be
 * merged into whatever the dictionary buffer says right now.
 *
 * Mirrors `mcp::PutNotes`. The TOML is composed in Rust against the buffer's
 * text, not here and not by the client — the file's grammar lives in one
 * place.
 */
export interface McpPutNotes {
  /** Which call this answers. It goes back with the outcome. */
  request: string;
  connectionId: string;
  database: string;
  replace: boolean;
  tables: DictionaryNoteEdit[];
}

/** Mirrors `mcp::PUT_NOTES_EVENT`. */
export const MCP_PUT_NOTES_EVENT = "mcp://put-notes";

/** Stage 36. One question from the MCP server to this window. */
export const MCP_ASK_WORKSPACE_EVENT = "mcp://ask-workspace";

/** What is being asked. Mirrors `mcp::WorkspaceQuestion`. */
export type McpAskWorkspace =
  | { request: string; kind: "tabs" }
  | { request: string; kind: "tab"; tabId: string; maxRows: number }
  | {
      request: string;
      kind: "chart";
      tabId: string;
      by?: string;
      measure?: string;
      of?: string;
      form?: string;
    };

/** One part of a chart, as this window drew it. Mirrors `mcp::ChartGroup`. */
export interface McpChartGroup {
  label: string;
  value: number;
  share: string;
}

/** What the Chart view drew. Mirrors `mcp::ChartDrawn`. */
export interface McpChartDrawn {
  title: string;
  form: string;
  by: string;
  of: string | null;
  measure: string;
  groups: McpChartGroup[];
  folded: number;
  truncated: boolean;
  refused: string | null;
}

/** One open tab, as this window describes it. Mirrors `mcp::TabInfo`. */
export interface McpTabInfo {
  id: string;
  title: string;
  connectionId: string;
  connectionName: string;
  database: string | null;
  active: boolean;
  running: boolean;
  hasResult: boolean;
  rows: number;
  origin: string | null;
}

/** One result set inside a tab. Mirrors `mcp::ResultSet`. */
export interface McpResultSet {
  statement: string;
  columns: string[];
  /** `null` is SQL NULL, which is not the empty string. */
  rows: (string | null)[][];
  totalRows: number;
  truncatedInApp: boolean;
}

/** One tab's result. Mirrors `mcp::TabResult`. */
export interface McpTabResult {
  id: string;
  title: string;
  connectionId: string;
  connectionName: string;
  sets: McpResultSet[];
  error: string | null;
}

/** What this window answers. Mirrors `mcp::WorkspaceAnswer`. */
export interface McpWorkspaceAnswer {
  tabs?: McpTabInfo[];
  tab?: McpTabResult | null;
  chart?: McpChartDrawn | null;
  problem?: string | null;
}

/**
 * What the editor did with them. Mirrors `mcp::NotesOutcome`.
 *
 * `problem` is for "could not take them at all" — a connection that closed, a
 * dictionary that no longer parses. The client is told, because a note nobody
 * notices is missing is the failure this whole stage exists to prevent.
 */
export interface McpNotesOutcome {
  applied: DictionaryApplied[];
  skipped: DictionarySkipped[];
  problem: string | null;
}

export interface SessionLoad {
  session: SessionStore;
  /** Set when the file was unreadable and moved aside. */
  warning: string | null;
}

/**
 * What the preferences file held.
 *
 * `settings` is null when there is nothing stored yet, which is the signal to
 * hand up whatever the webview's own storage still holds — that is how an
 * existing installation's choices move into the file instead of being reset
 * by the change that introduced it.
 *
 * Deliberately not typed as `Settings`: this comes off disk and may have been
 * written by another version, so it is an unknown object until
 * `settings.load` has had a look at every field.
 */
export interface PrefsLoad {
  settings: Record<string, unknown> | null;
  /** Set when the file was unreadable and moved aside. */
  warning: string | null;
}

// --- the schema export (Stage 22). Shapes mirrored from `dump.rs` and
// `dumprun.rs`; see `docs/stage-22-schema-export.md`.

export interface ExportCatalogue {
  tables: Array<{ name: string; estimatedRows: number }>;
  views: string[];
  routines: RoutineRef[];
  triggers: Array<{
    name: string;
    table: string;
    timing: string;
    event: string;
    actionOrder: number;
  }>;
  events: Array<{ name: string }>;
}

/**
 * What to export from one database.
 *
 * **`null` means "everything of that kind, resolved when the export runs".**
 * That is what ticking a database has to mean: the tree lazy-loads, and
 * recording a tick must not fetch every table in a warehouse.
 */
export interface DbPick {
  db: string;
  tables: string[] | null;
  views: string[] | null;
  routines: string[] | null;
  triggers: string[] | null;
  events: string[] | null;
}

export type DumpContents = "schemaOnly" | "schemaAndData" | "dataOnly";
export type DumpLayout = "singleFile" | "filePerDatabase";

export interface DumpOptions {
  contents: DumpContents;
  dropExisting: boolean;
  createDatabase: boolean;
  omitDefiner: boolean;
  batchRows: number;
  batchBytes: number;
}

export type DumpProgress =
  | { type: "planned"; objects: number }
  | { type: "object"; kind: string; db: string; name: string; done: number; total: number }
  | { type: "rows"; rows: number; bytes: number }
  | { type: "finished" };

/** Stage 23: what running a folder of `.sql` files would do. */
export type SqlStatementKind = "select" | "rowReturning" | "modify" | "session" | "other";

export type SqlFileVerdict =
  | { type: "ready" }
  /** Comments and whitespace: listed, because somebody put it in the folder. */
  | { type: "nothingToRun" }
  /** A DELIMITER block, which cannot be split per statement. */
  | { type: "cannotSplit" }
  | { type: "cannotRead"; reason: string };

export interface SqlFileStatement {
  start: number;
  end: number;
  /** 1-based line of the statement's **code**, not of the comment above it. */
  line: number;
  kind: SqlStatementKind;
  returnsRows: boolean;
  /** It writes, so the confirmation names it. */
  writes: boolean;
  /** The statement's first line, for the confirmation. */
  preview: string;
  /** Where its CSV goes, relative to the destination. */
  output: string | null;
}

export interface SqlFileScanned {
  /** Relative to the source folder, `/`-separated on every platform. */
  path: string;
  verdict: SqlFileVerdict;
  statements: SqlFileStatement[];
}

export interface SqlFilesScan {
  files: SqlFileScanned[];
  /** Files that will actually run — not `files.length`. */
  runnableFiles: number;
  statements: number;
  /** CSVs this run would write. */
  outputs: number;
  /** Statements that write. The number the confirmation is about. */
  writes: number;
}

/** One CSV that was written. */
export interface CsvWritten {
  /** Relative to the destination, `/`-separated. */
  name: string;
  rows: number;
  bytes: number;
  /** Stop was pressed mid-stream, so it holds the rows it had and not the
   *  rest. Said out loud: a silently truncated CSV is one somebody opens in a
   *  spreadsheet and believes. */
  partial: boolean;
}

export type SqlFileStatus =
  | { type: "ran" }
  | { type: "skipped"; reason: string }
  | { type: "failed"; statement: number; line: number; message: string }
  /** The run had already stopped before this file was reached. */
  | { type: "notRun" };

export interface SqlFileReport {
  path: string;
  /** Where it actually ran — a `USE` in an earlier file can have moved it. */
  database: string | null;
  status: SqlFileStatus;
  csvs: CsvWritten[];
  statementsRun: number;
  rowsAffected: number;
}

export interface SqlRunOutcome {
  files: SqlFileReport[];
  dest: string;
  csvs: number;
  rows: number;
  bytes: number;
  cancelled: boolean;
  /** `05-bad.sql:12`, when a statement failed. */
  stoppedAt: string | null;
}

export type SqlRunProgress =
  | { type: "planned"; files: number; statements: number; outputs: number }
  | { type: "file"; path: string; done: number; total: number }
  | { type: "statement"; file: string; index: number; of: number; preview: string }
  | { type: "rows"; rows: number; bytes: number };

/** Where an export will go, and what it would land on top of. */
export interface ExportDestination {
  /** Carried straight back to `exportSchema`. We never build one. */
  path: string;
  /** File names that already exist there. Empty for a single file — the save
   *  dialog asked. */
  existing: string[];
}

export interface DumpOutcome {
  files: string[];
  bytesWritten: number;
  tables: number;
  rows: number;
  cancelled: boolean;
  warnings: string[];
}

export interface OpenedFile {
  path: string;
  name: string;
  /** Always LF-normalised; `lineEnding` records what to write back. */
  contents: string;
  sizeBytes: number;
  dialect: string;
  /** "utf-8" | "utf-8-lossy". Lossy means Save must be disabled — writing back
   *  would replace the original bytes with U+FFFD. */
  encoding: string;
  /** "lf" | "crlf" */
  lineEnding: string;
  /** The file began with a UTF-8 BOM, which `contents` has had removed —
   *  MySQL refuses a statement that starts with one. Recorded so a Save
   *  writes the file back the way its owner had it. */
  bom: boolean;
  mtimeMs: number;
  /** Large enough that the UI should warn and ease off linting. */
  large: boolean;
}

export interface SavedFile {
  path: string;
  name: string;
  mtimeMs: number;
}

export type SaveOutcome =
  | { type: "saved"; mtimeMs: number }
  | { type: "conflict"; diskMtimeMs: number };

export type Severity = "error" | "warning" | "info";

/** Byte offsets into the buffer — convert before handing to CodeMirror. */
export interface Diagnostic {
  start: number;
  end: number;
  severity: Severity;
  message: string;
}


/**
 * What kind of problem a query shape is (Stage 31).
 *
 * Only `missingIndex` leads to a proposed statement. The rest are refusals,
 * and four of them exist because an advisor that offers an index for every
 * slow query gets the expensive cases exactly wrong.
 */
export type WorkloadVerdict =
  | "missingIndex"
  | "predicateNotIndexable"
  | "noIndexWillHelp"
  | "viewBlocksFilter"
  | "rowByRowLoop"
  | "waitingNotReading"
  | "driverChatter"
  | "platformInternal"
  | "unclassified";

/** Which of the three lists a shape belongs to. */
export type WorkloadClass = "application" | "chatter" | "platform";

export interface WorkloadShape {
  digest: string;
  /** The normalised statement. Holds no literal values — see `workload.rs`. */
  text: string;
  database: string | null;
  verdict: WorkloadVerdict;
  class: WorkloadClass;
  /** Only names the connected schema has. Safe to show. */
  tables: string[];
  execs: number;
  totalSecs: number;
  avgMillis: number;
  /** MySQL 8.0 only. */
  p95Millis: number | null;
  rowsSent: number;
  rowsExamined: number;
  /** `null` when nothing was returned, which is every write. */
  ratio: number | null;
  noIndex: number;
  scans: number;
  sortScans: number;
  tmpDisk: number;
  errors: number;
  lockSecs: number;
  firstSeen: string;
  lastSeen: string;
}

export interface WorkloadLoop {
  table: string;
  digests: string[];
  execsLow: number;
  execsHigh: number;
  spread: number;
  firstSeenSpreadUs: number;
  totalSecs: number;
}

export interface WorkloadReport {
  shapes: WorkloadShape[];
  loops: WorkloadLoop[];
  /** Table name to writes over the window — what prices an index. */
  writes: Record<string, number>;
  totalShapes: number;
  applicationShapes: number;
  chatterShapes: number;
  platformShapes: number;
  applicationSecs: number;
  chatterSecs: number;
  platformSecs: number;
  hasQuantiles: boolean;
}

/** What the six diagnostic queries said. Every one can fail separately. */
export interface WorkloadReadings {
  enabled: boolean | null;
  digestConsumer: boolean | null;
  statementInstruments: number | null;
  uptimeSecs: number | null;
  digestsLost: number | null;
  digestsPresent: number | null;
}

export interface WorkloadDiagnosis {
  usable: boolean;
  /** One sentence, and never "no data". */
  headline: string;
  detail: string;
  readings: WorkloadReadings;
}

/** Why an index is being questioned (Stage 31). */
export type IndexFault = "neverRead" | "redundant" | "unindexedForeignKey";

export interface IndexFinding {
  fault: IndexFault;
  database: string;
  table: string;
  name: string;
  columns: string[];
  /** For `redundant`: the index that already covers this one. */
  coveredBy: string | null;
  /** Writes on this table over the window — what the index costs. `null`
   *  when the workload never mentioned the table. */
  writes: number | null;
  /** The statement to run. Nothing here runs it. */
  statement: string;
}

/**
 * How the indexes on this connection divide (Stage 33).
 *
 * The inventory lists what is worth questioning and never says what that is a
 * fraction *of*: 245 findings reads as a long list, and 245 of 1,025 reads as
 * a quarter of every index on the instance. The three parts are counted from
 * the **usage rows**, not from the catalogue, so `seen` is the denominator the
 * split is actually true of — the two agreed exactly on UAT, and that is a
 * measurement rather than a guarantee.
 *
 * `primaryKeys` is its own part rather than folded into `read`, because those
 * are excluded by the rule and not by the data. A third category the list
 * makes invisible by simply not showing it.
 */
export interface IndexUsage {
  seen: number;
  read: number;
  unread: number;
  primaryKeys: number;
}

export interface IndexInventory {
  findings: IndexFinding[];
  /** `false` when the usage read did not answer, so the never-read list is
   *  **absent rather than empty** — a different claim. */
  usageAvailable: boolean;
  /** Why it did not answer. The panel used to assert "performance_schema
   *  refused" for every cause, including a malformed query of its own. */
  usageRefusal: string | null;
  /** The split, or `null` when the usage read did not answer — the same
   *  absent-rather-than-empty claim `usageAvailable` makes, in a shape that
   *  cannot be mistaken for three zeroes. */
  usage: IndexUsage | null;
  indexesSeen: number;
  databases: string[];
}

export interface WorkloadPanel {
  /** `null` whenever `diagnosis.usable` is false. */
  report: WorkloadReport | null;
  diagnosis: WorkloadDiagnosis;
  knownTables: number;
  databases: string[];
  /** Unix seconds when a baseline was taken, if one was. */
  baselineAt: number | null;
  /** `true` when this report is a window rather than the whole lifetime. */
  windowed: boolean;
  /** Digests absent from the baseline — the one attribution that survives a
   *  server shared with other traffic. */
  newShapes: string[];
  /** A counter went backwards, so the baseline describes a different
   *  lifetime and the lifetime view is being shown instead. */
  baselineVoid: boolean;
}

export const api = {
  // --- saved profiles. No password ever comes back out of these.
  listProfiles: () => invoke<ProfileList>("list_profiles"),
  /**
   * `password` is a three-way instruction, not just a value:
   *   a string     — remember this password
   *   ""           — forget any stored password
   *   null         — leave whatever is stored alone
   */
  saveProfile: (profile: ConnProfile, password: string | null) =>
    invoke<SaveProfileOutcome>("save_profile", { profile, password }),
  /** Returns a warning if the keychain entry could not be removed. */
  deleteProfile: (id: string) => invoke<string | null>("delete_profile", { id }),
  /**
   * Persist the rail's order. Ids only — the order is the only thing this may
   * change — and a profile the list does not mention keeps its place rather
   * than being dropped.
   */
  reorderProfiles: (ids: string[]) => invoke<void>("reorder_profiles", { ids }),

  // --- Flyway (Stage 15, reshaped by Stage 17). Projects stand on their own;
  // no connection needs to be open. Only migrate and repair change a database.
  /** The chosen path, or null if the picker was dismissed. */
  flywayPickProject: () => invoke<string | null>("flyway_pick_project"),
  /** Every added project, re-read and matched against saved connections. */
  flywayProjects: () => invoke<FlywayProjectList>("flyway_projects"),
  /** Refuses a file that is not a readable project; the same file twice
   *  returns the one already there. */
  flywayAddProject: (path: string) => invoke<FlywayProjectView>("flyway_add_project", { path }),
  /** Forget a project. The file is not touched. */
  flywayRemoveProject: (id: string) => invoke<void>("flyway_remove_project", { id }),
  /** Remember the selected environment. A preference only. */
  flywaySelectEnvironment: (id: string, environment: string) =>
    invoke<void>("flyway_select_environment", { id, environment }),
  /** What Flyway says about one environment. `program` empty means whatever
   *  is on the PATH. `outOfOrder` is asked with the same flag an apply would
   *  use, so what is reported as pending is what Flyway would actually run. */
  flywayInfo: (projectId: string, environment: string, program: string, outOfOrder: boolean) =>
    invoke<FlywayReading>("flyway_info", { projectId, environment, program, outOfOrder }),

  // --- the AI dictionary (Stage 25). The file opens as an ordinary file-backed
  // tab, so `dictionaryOpen` answers the same `OpenedFile` the Open dialog
  // does — Ctrl+S, the mtime guard, the line endings and the BOM come free.
  /** Open the file this connection is bound to. Fails when it has none. */
  dictionaryOpen: (connectionId: string) =>
    invoke<OpenedFile>("dictionary_open", { connectionId }),
  /** Write a starter dictionary for this database — every real table as a
   *  commented-out stub — and open it. Refuses to overwrite. */
  dictionaryCreate: (connectionId: string, path: string, database: string) =>
    invoke<OpenedFile>("dictionary_create", { connectionId, path, database }),
  /** Which tables and columns the dictionary describes, for the tree's dots.
   *  One call per database — the tree builds hundreds of nodes. */
  dictionaryMarks: (connectionId: string, database: string) =>
    invoke<DictionaryMarks>("dictionary_marks", { connectionId, database }),
  /** Pick a `.toml`: an existing one to attach, or a name to create. */
  dictionaryPick: (create: boolean) => invoke<string | null>("dictionary_pick", { create }),
  /** Check the buffer **as typed**: does it parse, what does it say, and what
   *  does it say about things that are not in the schema? */
  dictionaryCheck: (connectionId: string, database: string, text: string) =>
    invoke<DictionaryCheck>("dictionary_check", { connectionId, database, text }),
  /** Merge notes into the buffer's text. Writes no file: the answer is text
   *  for the editor, and the person presses Ctrl+S. */
  dictionaryMerge: (
    text: string,
    database: string,
    edits: DictionaryNoteEdit[],
    replace: boolean,
  ) => invoke<DictionaryMerged>("dictionary_merge", { text, database, edits, replace }),

  /** Has anything in these folders changed? The cheap half of Stage 24: ~4ms
   *  for a thousand files, against ~4.8s for a `flyway info`. Compare the
   *  answer with the `fingerprint` of the reading those folders came from. */
  flywayFingerprint: (folders: string[]) => invoke<string>("flyway_fingerprint", { folders }),

  /** Apply the pending migrations. Rust refuses if the target moved since
   *  `confirmed` was shown, or if any matching connection is read-only. */
  /** `target` is a version from "Apply up to here": everything pending up to
   *  and including it runs. `null` runs every pending migration, which is
   *  Flyway's own default.
   *
   *  `decided` says what to do with each versioned migration in play, and is
   *  what makes arbitrary selection possible. `-cherryPick` is still a paid
   *  feature, but `-skipExecutingMigrations` is not — measured against 13.5.0
   *  Community on 2026-12-09 — so Rust reaches any subset by alternating
   *  bounded invocations. An empty `decided` is the pre-Stage-39 call and
   *  still runs as exactly one invocation.
   *
   *  `pendingRepeatable` is not a nicety: `-target` does not exclude
   *  repeatable migrations, so a skip step would mark every pending one as
   *  applied without running it. Rust runs them first when it is true. */
  /** The invocations an apply would be, run none of them. Pure and instant —
   *  no process, no database — and it exists so the dialog describes the plan
   *  the app will actually run rather than a second implementation of the
   *  grouping rule. */
  flywayPlan: (decided: FlywayDecision[], pendingRepeatable: boolean, toEnd: boolean) =>
    invoke<FlywayStep[]>("flyway_plan", { decided, pendingRepeatable, toEnd }),

  flywayMigrate: (
    projectId: string,
    environment: string,
    confirmed: FlywayConfirmed,
    program: string,
    outOfOrder: boolean,
    target: string | null,
    decided: FlywayDecision[],
    pendingRepeatable: boolean,
  ) =>
    invoke<FlywayApplied>("flyway_migrate", {
      projectId,
      environment,
      confirmed,
      program,
      outOfOrder,
      target,
      decided,
      pendingRepeatable,
    }),

  /** Rewrite the schema history so a failed migration stops blocking the rest.
   *  **Changes no data and undoes nothing** — same guards as an apply. */
  flywayRepair: (
    projectId: string,
    environment: string,
    confirmed: FlywayConfirmed,
    program: string,
    // Not repair's own business: it steers the `info` that runs in the same
    // invocation, so the refreshed list matches what the pane was showing.
    outOfOrder: boolean,
  ) =>
    invoke<FlywayRepaired>("flyway_repair", {
      projectId,
      environment,
      confirmed,
      program,
      outOfOrder,
    }),

  /** The whole diagnostic report — build, Flyway probe, log tail — as text
   *  meant to be pasted where somebody can read it. */
  diagnostics: (program: string) => invoke<string>("diagnostics", { program }),

  // --- connections. Several can be live at once; every call names one.
  listRoutines: (connectionId: string, db: string) =>
    invoke<RoutineRef[]>("list_routines", { connectionId, db }),
  /** The re-runnable creation script for a routine. Text only — never executed. */
  routineDdl: (connectionId: string, db: string, name: string, kind: RoutineKind) =>
    invoke<string>("routine_ddl", { connectionId, db, name, kind }),
  /**
   * The server's own `CREATE` for a table or a view. Text only — never executed.
   *
   * Views go through the same command as tables: `SHOW CREATE TABLE` is what
   * MySQL answers a view with, and Rust unwraps whichever column comes back.
   */
  tableDdl: (connectionId: string, db: string, table: string) =>
    invoke<string>("table_ddl", { connectionId, db, table }),

  // --- the remembered session. Rust owns the file; the shape is ours.
  loadSession: () => invoke<SessionLoad>("load_session"),
  saveSession: (session: SessionStore) => invoke<void>("save_session", { session }),

  // --- the remembered preferences. Same division of labour, and for the same
  // reason the session is kept this side of the webview: a store that belongs
  // to an origin is lost the moment the app is run a different way. See
  // `prefs.rs` and `src/boot.ts`.
  prefsLoad: () => invoke<PrefsLoad>("prefs_load"),
  prefsSave: (settings: Record<string, unknown>) => invoke<void>("prefs_save", { settings }),

  // --- the assistant. It has no tools and no connection: it writes SQL into
  // the editor and the user runs it, like every other generated-SQL path here.
  assistantStatus: (provider: Provider, baseUrl: string) =>
    invoke<AssistantStatus>("assistant_status", { provider, baseUrl }),
  /** `null` or "" forgets the key. Keys are stored per provider. */
  assistantSetKey: (provider: Provider, key: string | null) =>
    invoke<boolean>("assistant_set_key", { provider, key }),
  /**
   * Stream one reply. Rejects only if the request never started; anything that
   * goes wrong afterwards arrives as a `failed` event, so a partial answer
   * already on screen is kept.
   */
  assistantSend: (
    config: AssistantConfig,
    connectionId: string | null,
    db: string | null,
    messages: ChatMessage[],
    /**
     * The SQL in the editor, for ranking which tables are worth describing.
     * **It is never sent to a provider** — Rust reads it into a set of words
     * and drops it; see `relevance`'s header.
     */
    editor: string | null,
    onEvent: (e: AssistantEvent) => void,
  ) => {
    const channel = new Channel<AssistantEvent>();
    channel.onmessage = onEvent;
    return invoke<void>("assistant_send", {
      provider: config.provider,
      baseUrl: config.baseUrl,
      model: config.model,
      connectionId,
      db,
      messages,
      editor,
      onEvent: channel,
    });
  },

  /**
   * Which Flyway the configured command runs, or why it does not.
   *
   * Runs `flyway -v`, so it costs a JVM start — asked when the Migrations pane
   * is opened, not on every settings dialog.
   */
  flywayVersion: (program: string) => invoke<string>("flyway_version", { program }),

  /**
   * What Flyway printed on its last run, for the migrations tab's output pane.
   * `null` before anything has run. Free — it is already in memory.
   */
  flywayLastRun: () => invoke<FlywayLastRun | null>("flyway_last_run"),

  /** Is this CLI installed and signed in? Free — see `agentcli::probe`. */
  assistantCliProbe: (recipe: Recipe) =>
    invoke<CliStatus>("assistant_cli_probe", { recipe }),

  /**
   * Stream one reply out of a CLI.
   *
   * `requestId` is the handle for stopping it. The HTTP path needs none —
   * dropping the request ends it — but a child process keeps talking to a
   * server, and spending the person's quota, until it is killed.
   */
  assistantCliSend: (
    recipe: Recipe,
    requestId: string,
    connectionId: string | null,
    db: string | null,
    messages: ChatMessage[],
    /** As `assistantSend`'s: ranks the schema, never leaves the machine. */
    editor: string | null,
    onEvent: (e: AssistantEvent) => void,
  ) => {
    const channel = new Channel<AssistantEvent>();
    channel.onmessage = onEvent;
    return invoke<void>("assistant_cli_send", {
      recipe,
      requestId,
      connectionId,
      db,
      messages,
      editor,
      onEvent: channel,
    });
  },

  /** Stop a CLI reply, killing the process behind it. */
  assistantCliCancel: (requestId: string) =>
    invoke<void>("assistant_cli_cancel", { requestId }),

  /** Record that the assistant proposed this SQL, for history provenance. */
  rememberProposal: (sql: string) => invoke<void>("remember_proposal", { sql }),

  // --- query history. Recorded in Rust at the one point every execution
  // passes through; never run from here, only inserted for the user to run.
  historySearch: (query: string, connectionId: string | null, limit = 200) =>
    invoke<HistoryHit[]>("history_search", { query, connectionId, limit }),
  historyClear: (connectionId: string | null) =>
    invoke<void>("history_clear", { connectionId }),

  /**
   * The licence notices this build ships. Generated per target at package time;
   * a source build gets an error explaining how to generate one.
   */
  thirdPartyLicenses: () => invoke<string>("third_party_licenses"),

  // --- self-update. `updateCheck` is safe to call unattended; `updateInstall`
  // must only ever follow an explicit yes from the user.
  updateCheck: () => invoke<UpdateStatus>("update_check"),
  updateInstall: () => invoke<void>("update_install"),

  // --- generated SQL. Every one of these returns text for the user to read
  // and run themselves; nothing here executes anything.
  appDefaults: () => invoke<AppDefaults>("app_defaults"),
  generateSelect: (connectionId: string, db: string, table: string, limit: number) =>
    invoke<string>("generate_select", { connectionId, db, table, limit }),
  generateDrop: (target: DropTarget) => invoke<string>("generate_drop", { target }),
  generateCall: (connectionId: string, db: string, name: string) =>
    invoke<string>("generate_call", { connectionId, db, name }),

  // --- export. The save dialog and the file write both live in Rust; these
  // return null when the user cancels the dialog.
  exportCsv: (result: ResultSet, options: CsvOptions, suggestedName: string) =>
    invoke<ExportOutcome | null>("export_csv", { result, options, suggestedName }),
  exportInserts: (
    result: ResultSet,
    options: InsertOptions,
    source: SourceTable | null,
    suggestedName: string,
  ) =>
    invoke<ExportOutcome | null>("export_inserts", {
      result, options, source, suggestedName,
    }),
  /** Re-run the statement with no row ceiling and stream every row to a file. */
  exportRerun: (
    tabId: string,
    sql: string,
    format: ExportFormat,
    options: ExportOptions,
    suggestedName: string,
  ) =>
    invoke<ExportOutcome | null>("export_rerun", {
      tabId, sql, format, options, suggestedName,
    }),
  /** Where a multi-set export will write. `null` when the folder dialog was
   *  dismissed. The names come back so the overwrite question can be ours. */
  exportSetsDestination: (baseName: string, labels: number[], format: ExportFormat) =>
    invoke<SetsDestination | null>("export_sets_destination", { baseName, labels, format }),
  /** Write every set the grid holds, one file each, into a settled folder. */
  exportSets: (
    folder: string,
    sets: NumberedSet[],
    format: ExportFormat,
    options: ExportOptions,
    baseName: string,
  ) => invoke<AllSetsOutcome>("export_sets", { folder, sets, format, options, baseName }),
  /** Re-run every set's statement with no row ceiling, one file each. */
  exportRerunSets: (
    tabId: string,
    folder: string,
    statements: Array<{ label: number; sql: string }>,
    format: ExportFormat,
    options: ExportOptions,
    baseName: string,
  ) =>
    invoke<AllSetsOutcome>("export_rerun_sets", {
      tabId, folder, statements, format, options, baseName,
    }),
  // --- the schema export (Stage 22).

  /** Everything in one database that can be selected, in one round trip. */
  exportCatalogue: (connectionId: string, db: string) =>
    invoke<ExportCatalogue>("export_catalogue", { connectionId, db }),

  /**
   * Ask where the export should go. `null` means the dialog was dismissed.
   *
   * Separate from `exportSchema` so the overwrite confirmation is ours and
   * happens before any work starts — see `runExport`.
   */
  exportDestination: (
    connectionId: string,
    picks: DbPick[],
    layout: DumpLayout,
    suggestedName: string,
  ) =>
    invoke<ExportDestination | null>("export_destination", {
      connectionId,
      picks,
      layout,
      suggestedName,
    }),

  /**
   * Write the selected schema out, to a `target` from `exportDestination`.
   *
   * `requestId` is the handle Stop uses — a dump runs for minutes, so the
   * cancel has to reach it while it is inside a table.
   */
  exportSchema: (
    connectionId: string,
    requestId: string,
    picks: DbPick[],
    options: DumpOptions,
    layout: DumpLayout,
    target: string,
    onProgress: (p: DumpProgress) => void,
  ) => {
    const channel = new Channel<DumpProgress>();
    channel.onmessage = onProgress;
    return invoke<DumpOutcome>("export_schema", {
      connectionId,
      requestId,
      picks,
      options,
      layout,
      target,
      onProgress: channel,
    });
  },

  exportSchemaCancel: (requestId: string) =>
    invoke<void>("export_schema_cancel", { requestId }),

  // --- running a folder of SQL files (Stage 23).

  /** A folder, for the scripts or for the CSVs. `null` if dismissed. */
  sqlfilesPickFolder: () => invoke<string | null>("sqlfiles_pick_folder"),

  /**
   * What running `dir` would do, without running any of it.
   *
   * The preview and the write confirmation are both this answer, and the run
   * uses the same plan — so a confirmation cannot describe a different run
   * from the one that happens.
   */
  sqlfilesScan: (connectionId: string, dir: string, recursive: boolean) =>
    invoke<SqlFilesScan>("sqlfiles_scan", { connectionId, dir, recursive }),

  /**
   * Run the plan the dialog showed.
   *
   * `scan` goes back exactly as it came: the confirmation named statements out
   * of it, so the run must be that same plan rather than a second derivation.
   */
  sqlfilesRun: (
    connectionId: string,
    requestId: string,
    scan: SqlFilesScan,
    source: string,
    dest: string,
    database: string | null,
    csv: CsvOptions,
    onProgress: (p: SqlRunProgress) => void,
  ) => {
    const channel = new Channel<SqlRunProgress>();
    channel.onmessage = onProgress;
    return invoke<SqlRunOutcome>("sqlfiles_run", {
      connectionId,
      requestId,
      scan,
      source,
      dest,
      database,
      csv,
      onProgress: channel,
    });
  },

  sqlfilesRunCancel: (requestId: string) =>
    invoke<void>("sqlfiles_run_cancel", { requestId }),

  /** Delimited text for the clipboard. The frontend owns the clipboard call. */
  clipboardText: (result: ResultSet, options: CsvOptions) =>
    invoke<string>("clipboard_text", { result, options }),

  connect: (profile: ConnProfile, password: string) =>
    invoke<ConnInfo>("connect", { profile, password }),
  /** Connect using a profile's remembered password; errors if none is stored. */
  connectSaved: (id: string) => invoke<ConnInfo>("connect_saved", { id }),
  disconnect: (connectionId: string) => invoke<void>("disconnect", { connectionId }),
  listConnections: () => invoke<ConnectionStatus[]>("list_connections"),

  // --- tab lifecycle. A tab is bound to one connection for life.
  openTab: (connectionId: string, tabId: string) =>
    invoke<void>("open_tab", { connectionId, tabId }),
  closeTab: (tabId: string) => invoke<void>("close_tab", { tabId }),

  // --- per tab: each has its own connection, active database and cancel
  useDatabase: (tabId: string, db: string) => invoke<void>("use_database", { tabId, db }),
  tabStatus: (tabId: string) => invoke<TabStatus>("tab_status", { tabId }),
  runScript: (tabId: string, sql: string, autoLimit: boolean, timeoutSecs: number | null) =>
    invoke<ScriptResult>("run_script", { tabId, sql, autoLimit, timeoutSecs }),
  cancelQuery: (tabId: string) => invoke<void>("cancel_query", { tabId }),
  /**
   * Measure one row-returning statement (Stage 35).
   *
   * Rejects anything that writes **in the backend**, before a connection is
   * touched: `EXPLAIN ANALYZE` executes what it is given, including multi-table
   * UPDATE and DELETE.
   */
  diagnoseStatement: (tabId: string, sql: string, timeoutSecs: number | null) =>
    invoke<StatementDiagnosis>("diagnose_statement", { tabId, sql, timeoutSecs }),
  lintSql: (tabId: string, sql: string) => invoke<Diagnostic[]>("lint_sql", { tabId, sql }),

  // --- schema cache, per connection, served over that connection's meta link
  listTables: (connectionId: string, db: string) =>
    invoke<TableRef[]>("list_tables", { connectionId, db }),
  /**
   * Every table in `db` with its column names, in one call.
   *
   * What autocomplete is fed. `listColumns` is per table and is what the tree
   * uses on expand; asking for a whole database that way is what left the
   * editor knowing only the tables somebody had clicked open.
   */
  schemaNames: (connectionId: string, db: string) =>
    invoke<Record<string, string[]>>("schema_names", { connectionId, db }),
  listColumns: (connectionId: string, db: string, table: string) =>
    invoke<ColumnInfo[]>("list_columns", { connectionId, db, table }),
  refreshSchema: (connectionId: string, db: string) =>
    invoke<void>("refresh_schema", { connectionId, db }),

  // --- files
  supportedFileTypes: () => invoke<FileTypeSpec[]>("supported_file_types"),
  openFileDialog: () => invoke<OpenedFile | null>("open_file_dialog"),
  readFile: (path: string) => invoke<OpenedFile>("read_file", { path }),
  saveFile: (
    path: string,
    contents: string,
    expectMtime: number | null,
    lineEnding: string,
    bom: boolean,
  ) => invoke<SaveOutcome>("save_file", { path, contents, expectMtime, lineEnding, bom }),
  saveFileDialog: (
    suggestedName: string,
    contents: string,
    lineEnding: string,
    bom: boolean,
  ) => invoke<SavedFile | null>("save_file_dialog", { suggestedName, contents, lineEnding, bom }),

  // --- stateless
  /** The statement under the cursor, and where it starts in `sql`. */
  statementAtCursor: (sql: string, cursor: number) =>
    invoke<StatementAt | null>("statement_at_cursor", { sql, cursor }),
  /** Every statement in the buffer, by the same rules execution uses. */
  splitStatements: (sql: string) => invoke<StatementAt[]>("split_statements", { sql }),
  /** Lay SQL out. Rejects rather than returning something that means
   *  something else, so a failure is worth showing. */
  formatSql: (sql: string) => invoke<string>("format_sql", { sql }),

  // --- the MCP server. Off unless started; see src-tauri/src/mcp.rs for why a
  // listening socket is acceptable in an app where nothing runs unattended.
  mcpStart: (port: number) => invoke<McpStatus>("mcp_start", { port }),
  mcpStop: () => invoke<McpStatus>("mcp_stop"),
  mcpStatus: () => invoke<McpStatus>("mcp_status"),
  /** Which connection an MCP client sees. Only the UI knows this. */
  mcpSetFocus: (connectionId: string | null) =>
    invoke<void>("mcp_set_focus", { connectionId }),
  /** What the editor did with a `put_notes`. The call is waiting on it, so a
   *  refusal has to travel too — see `McpNotesOutcome.problem`. */
  /** Answer a Stage 36 workspace question. */
  mcpWorkspaceAnswered: (request: string, answer: McpWorkspaceAnswer) =>
    invoke<void>("mcp_workspace_answered", { request, answer }),
  mcpNotesLanded: (request: string, outcome: McpNotesOutcome) =>
    invoke<void>("mcp_notes_landed", { request, outcome }),
  /** Minted on first read and kept in the OS keychain. */
  mcpToken: () => invoke<string>("mcp_token"),
  mcpRegenerateToken: () => invoke<string>("mcp_regenerate_token"),

  // --- the server's own workload counters (Stage 31). One query against
  // performance_schema, plus the six-query diagnosis that explains an empty
  // one. Never runs DDL: everything it finds ends in a statement you execute.
  workloadRead: (connectionId: string, sinceBaseline = false) =>
    invoke<WorkloadPanel>("workload_read", { connectionId, sinceBaseline }),
  /** Take a reading and keep it. Returns when it was taken, in unix seconds. */
  workloadBaselineSet: (connectionId: string) =>
    invoke<number>("workload_baseline_set", { connectionId }),
  workloadBaselineClear: (connectionId: string) =>
    invoke<void>("workload_baseline_clear", { connectionId }),
  /** Three more queries, so it is asked for rather than assumed. */
  workloadIndexes: (connectionId: string, databases: string[]) =>
    invoke<IndexInventory>("workload_indexes", { connectionId, databases }),
};
