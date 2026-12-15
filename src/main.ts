import type { EditorView } from "@codemirror/view";
import type { SQLNamespace } from "@codemirror/lang-sql";

import {
  api,
  note,
  defaultCsvOptions,
  MCP_PUT_QUERY_EVENT,
  MCP_PUT_NOTES_EVENT,
  MCP_ASK_WORKSPACE_EVENT,
  type AppDefaults,
  type McpPutQuery,
  type McpPutNotes,
  type McpAskWorkspace,
  type McpTabInfo,
  type McpTabResult,
  type McpResultSet,
  type McpWorkspaceAnswer,
  type McpNotesOutcome,
  type DictionaryMerged,
  type DictionarySkipped,
  type McpStatus,
  type ConnProfile,
  type TableRef,
  type RoutineRef,
  type ColumnInfo,
  type CsvOptions,
  type InsertOptions,
  type ExportFormat,
  type ExportOutcome,
  type SourceTable,
  type UpdateStatus,
  type Capabilities,
  type EngineKind,
  type HttpAuth,
  type FlywayApplyFailed,
  type FlywayDecision,
  type FlywayStep,
  type FlywayGroup,
  type FlywayEnvironment,
  type FlywayMatch,
  type FlywayProjectView,
  type DictionaryCheck,
  type OpenedFile,
  type FlywayLastRun,
  type FlywayMigration,
  type FlywayReading,
  type Recipe,
  type CliStatus,
  type Provider,
  type ScriptResult,
  type Outcome,
  type ColumnMeta,
  type StatementResult,
} from "./api";
import { copyAndReport, copyText, wireCopyButton } from "./clipboard";
import { choose, showValue } from "./dialog";
import { createSqlFilesDialog, type SqlFilesPlan } from "./sqlfiles";
import { renderMarkdown } from "./markdown";
import { createTheme, type ThemePref } from "./theme";
import {
  AI_PRESETS, EDITOR_THEMES, FONTS, applyAppearance, load as loadSettings,
  type EditorTheme,
  save as saveSettings,
} from "./settings";
import { contextMenu } from "./menu";
import { busyOutline, icon, type IconName } from "./icons";
import { columnIcon, typeFamily } from "./coltype";
import { applyTreeFilter, type SchemaLookup } from "./treefilter";
import { ResultView, cellText, resultSets, type ResultsFor } from "./grid";
import {
  GROUP_LIMIT,
  groupedSql,
  paintChart,
  paintPins,
  paintSource,
  planChart,
  planTitle as chartTitle,
  type SourceStrip,
} from "./chartview";
import { paintDiagnoses } from "./diagnose";
import {
  TabManager,
  clearResult,
  emptyChartState,
  type ChartMeasure,
  type OutputView,
  type ScriptTab,
} from "./tabs";
import {
  SequenceView, emptyLog, entryCount, logText, pushRun, returnedRows, runFrom, runTotals,
  totals, type SeqFilter, type SequenceEntry, type SequenceRun,
} from "./sequence";
import {
  ConnectionManager, COLOURS, inkOn, newConnectionId, serverLabel, type ConnectionEntry,
} from "./connections";
import { createFileUx, type FileUx } from "./files";
import { createSessionPersistence } from "./session";
import { createHistory } from "./history";
import { createWorkload } from "./workload";
import { cliLabel, createAssistant } from "./assistant";
import { createExportDialog } from "./exportschema";
import { listen } from "@tauri-apps/api/event";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { getCurrentWebview } from "@tauri-apps/api/webview";
import {
  createEditor, cursorByteOffset, docText, insertAtCursor, refreshLint, replaceRange,
  selectedText,
  selectRange, setDialect, setEditorTheme, setLineWrapping, setLinting, setPlainToml, setSchema,
  refreshCompletionIfOpen,
  setSchemaLoader,
} from "./editor";

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;

const els = {
  sidebar: $("sidebar"), main: $("main"), tree: $("tree"),
  treeFilter: $<HTMLInputElement>("tree-filter"),
  treeFilterCount: $<HTMLSpanElement>("tree-filter-count"),
  connLabel: $<HTMLSpanElement>("conn-label"),
  connDot: $<HTMLSpanElement>("conn-dot"),
  btnConnect: $<HTMLButtonElement>("btn-connect"),
  blankConnect: $<HTMLButtonElement>("blank-connect"),
  blankTitle: $<HTMLElement>("blank-title"),
  blankBody: $<HTMLElement>("blank-body"),
  btnRun: $<HTMLButtonElement>("btn-run"),
  btnRunAll: $<HTMLButtonElement>("btn-run-all"),
  btnRunMore: $<HTMLButtonElement>("btn-run-more"),
  runPop: $<HTMLElement>("run-pop"),
  runSplit: $<HTMLElement>("run-split"),
  btnCopyMore: $<HTMLButtonElement>("btn-copy-more"),
  copyPop: $<HTMLElement>("copy-pop"),
  btnCancel: $<HTMLButtonElement>("btn-cancel"),
  btnSqlfiles: $<HTMLButtonElement>("btn-sqlfiles"),
  jobReport: $<HTMLElement>("job-report"),
  batchPane: $<HTMLElement>("batch-pane"),
  batchsplit: $<HTMLElement>("batchsplit"),
  batchBody: $<HTMLElement>("batch-body"),
  batchEmpty: $<HTMLElement>("batch-empty"),
  batchExpand: $<HTMLButtonElement>("batch-expand"),
  batchClose: $<HTMLButtonElement>("batch-close"),
  batchRun: $<HTMLButtonElement>("batch-run"),
  sfDialog: $<HTMLDialogElement>("sqlfiles-dialog"),
  sfConnection: $<HTMLSelectElement>("sf-connection"),
  sfDatabase: $<HTMLSelectElement>("sf-database"),
  sfPickSource: $<HTMLButtonElement>("sf-pick-source"),
  sfSource: $<HTMLElement>("sf-source"),
  sfRecursive: $<HTMLInputElement>("sf-recursive"),
  sfPreview: $<HTMLElement>("sf-preview"),
  sfSummary: $<HTMLElement>("sf-summary"),
  sfPickDest: $<HTMLButtonElement>("sf-pick-dest"),
  sfDest: $<HTMLElement>("sf-dest"),
  sfError: $<HTMLElement>("sf-error"),
  sfOk: $<HTMLButtonElement>("sf-ok"),
  sfCancel: $<HTMLButtonElement>("sf-cancel"),
  sfDelim: $<HTMLInputElement>("sf-delim"),
  sfHeaders: $<HTMLInputElement>("sf-headers"),
  sfNull: $<HTMLInputElement>("sf-null"),
  sfCrlf: $<HTMLInputElement>("sf-crlf"),
  sfBom: $<HTMLInputElement>("sf-bom"),
  sfGuard: $<HTMLInputElement>("sf-guard"),
  migPane: $<HTMLElement>("mig-pane"),
  migsplit: $<HTMLElement>("migsplit"),
  btnMigrations: $<HTMLButtonElement>("btn-migrations"),
  migClose: $<HTMLButtonElement>("mig-close"),
  migExpand: $<HTMLButtonElement>("mig-expand"),
  migPending: $("mig-pending"),
  migPicker: $<HTMLButtonElement>("mig-picker"),
  migPickerLabel: $("mig-picker-label"),
  migPickerCaret: $("mig-picker-caret"),
  migPickerPop: $("mig-picker-pop"),
  btnMigAdd: $<HTMLButtonElement>("btn-mig-add"),
  migReport: $("mig-report"),
  migReportToggle: $<HTMLButtonElement>("mig-report-toggle"),
  migReportCaret: $("mig-report-caret"),
  migReportOp: $("mig-report-op"),
  editorHead: $("editor-head"),
  migViewEnv: $("mig-view-env"),
  migViewList: $("mig-view-list"),
  migViewActions: $("mig-view-actions"),
  btnMigViewApply: $<HTMLButtonElement>("btn-mig-view-apply"),
  btnMigViewRepair: $<HTMLButtonElement>("btn-mig-view-repair"),
  btnMigViewRefresh: $<HTMLButtonElement>("btn-mig-view-refresh"),
  btnFormat: $<HTMLButtonElement>("btn-format"),
  autoLimit: $<HTMLInputElement>("chk-autolimit"),
  diagnoseToggle: $<HTMLInputElement>("chk-diagnose"),
  diagnoseLabel: $<HTMLElement>("lbl-diagnose"),
  lintOn: $<HTMLInputElement>("chk-lint"),
  wrapOn: $<HTMLInputElement>("chk-wrap"),
  timeout: $<HTMLInputElement>("num-timeout"),
  fileNote: $<HTMLSpanElement>("file-note"),
  dictBand: $<HTMLSpanElement>("dict-band"),
  rail: $("rail"),
  connTitle: $<HTMLHeadingElement>("conn-title"),
  connColours: $("conn-colours"),
  connSave: $<HTMLInputElement>("conn-save"),
  connRemember: $<HTMLInputElement>("conn-remember"),
  connReadOnly: $<HTMLInputElement>("conn-read-only"),
  resultNote: $<HTMLElement>("result-note"),
  btnCopy: $<HTMLButtonElement>("btn-copy"),
  btnCopyHead: $<HTMLButtonElement>("btn-copy-head"),
  btnExport: $<HTMLButtonElement>("btn-export"),
  btnCloseResults: $<HTMLButtonElement>("btn-close-results"),
  btnUpdate: $<HTMLButtonElement>("btn-update"),
  btnSettings: $<HTMLButtonElement>("btn-settings"),
  btnHistory: $<HTMLButtonElement>("btn-history"),
  btnWorkload: $<HTMLButtonElement>("btn-workload"),
  wlPane: $<HTMLElement>("wl-pane"),
  wlsplit: $<HTMLElement>("wlsplit"),
  wlScope: $<HTMLElement>("wl-scope"),
  wlRefresh: $<HTMLButtonElement>("wl-refresh"),
  wlClose: $<HTMLButtonElement>("wl-close"),
  wlDiagnosis: $<HTMLElement>("wl-diagnosis"),
  wlHeadline: $<HTMLElement>("wl-headline"),
  wlDetail: $<HTMLElement>("wl-detail"),
  wlBody: $<HTMLElement>("wl-body"),
  wlLead: $<HTMLElement>("wl-lead"),
  wlLeadSub: $<HTMLElement>("wl-lead-sub"),
  wlViews: $<HTMLElement>("wl-views"),
  wlNWorkload: $<HTMLElement>("wl-n-workload"),
  wlNIndexes: $<HTMLElement>("wl-n-indexes"),
  wlPanes: $<HTMLElement>("wl-panes"),
  wlExpand: $<HTMLButtonElement>("wl-expand"),
  wlClasses: $<HTMLElement>("wl-classes"),
  wlSort: $<HTMLSelectElement>("wl-sort"),
  wlCountApplication: $<HTMLElement>("wl-count-application"),
  wlCountChatter: $<HTMLElement>("wl-count-chatter"),
  wlCountPlatform: $<HTMLElement>("wl-count-platform"),
  wlList: $<HTMLElement>("wl-list"),
  wlSplit: $<HTMLElement>("wl-split"),
  wlChart: $<HTMLElement>("wl-chart"),
  wlChartViews: $<HTMLElement>("wl-chart-views"),
  wlChartBody: $<HTMLElement>("wl-chart-body"),
  wlChartTitle: $<HTMLElement>("wl-chart-title"),
  wlChartScale: $<HTMLElement>("wl-chart-scale"),
  wlWindows: $<HTMLElement>("wl-windows"),
  wlBaseline: $<HTMLButtonElement>("wl-baseline"),
  wlInvRun: $<HTMLButtonElement>("wl-inv-run"),
  wlInvNote: $<HTMLElement>("wl-inv-note"),
  wlInvSplit: $<HTMLElement>("wl-inv-split"),
  wlInv: $<HTMLElement>("wl-inv"),
  btnAssistant: $<HTMLButtonElement>("btn-assistant"),
  app: $<HTMLElement>("app"),
  chatPane: $<HTMLElement>("chat-pane"),
  msplit: $<HTMLElement>("msplit"),
  chatLog: $<HTMLElement>("chat-log"),
  chatInput: $<HTMLTextAreaElement>("chat-input"),
  chatSend: $<HTMLButtonElement>("chat-send"),
  chatClear: $<HTMLButtonElement>("chat-clear"),
  chatClose: $<HTMLButtonElement>("chat-close"),
  chatExpand: $<HTMLButtonElement>("chat-expand"),
  chatNote: $<HTMLElement>("chat-note"),
  setAiPreset: $<HTMLSelectElement>("set-ai-preset"),
  setAiBase: $<HTMLInputElement>("set-ai-base"),
  setAiModel: $<HTMLInputElement>("set-ai-model"),
  setAiKey: $<HTMLInputElement>("set-ai-key"),
  setAiSave: $<HTMLButtonElement>("set-ai-save"),
  setAiForget: $<HTMLButtonElement>("set-ai-forget"),
  setAiNote: $<HTMLElement>("set-ai-note"),
  aiHttpFields: $<HTMLElement>("ai-http-fields"),
  setIntegrations: $<HTMLElement>("set-integrations"),
  setFlywayRow: $<HTMLElement>("set-flyway-row"),
  setInsertBatch: $<HTMLInputElement>("set-insert-batch"),
  migProgress: $<HTMLElement>("mig-progress"),
  jobStrip: $<HTMLElement>("job-strip"),
  expDialog: $<HTMLDialogElement>("export-schema-dialog"),
  expTree: $<HTMLElement>("exp-tree"),
  expFilter: $<HTMLInputElement>("exp-filter"),
  expSummary: $<HTMLElement>("exp-summary"),
  expError: $<HTMLElement>("exp-error"),
  expAll: $<HTMLButtonElement>("exp-all"),
  expNone: $<HTMLButtonElement>("exp-none"),
  expOk: $<HTMLButtonElement>("exp-ok"),
  expCancel: $<HTMLButtonElement>("exp-cancel"),
  expBatch: $<HTMLInputElement>("exp-batch"),
  expDrop: $<HTMLInputElement>("exp-drop"),
  expCreateDb: $<HTMLInputElement>("exp-create-db"),
  expCreateDbNote: $<HTMLElement>("exp-create-db-note"),
  expOmitDefiner: $<HTMLInputElement>("exp-omit-definer"),
  flywayBody: $<HTMLElement>("flyway-body"),
  resHead: $<HTMLElement>("res-head"),
  resToggle: $<HTMLButtonElement>("res-toggle"),
  resViewResults: $<HTMLButtonElement>("res-view-results"),
  resViewSequence: $<HTMLButtonElement>("res-view-sequence"),
  resViewDiagnosis: $<HTMLButtonElement>("res-view-diagnosis"),
  resViewChart: $<HTMLButtonElement>("res-view-chart"),
  resCountResults: $<HTMLElement>("res-count-results"),
  resCountSequence: $<HTMLElement>("res-count-sequence"),
  resCountDiagnosis: $<HTMLElement>("res-count-diagnosis"),
  sequence: $<HTMLElement>("sequence"),
  sequencePane: $<HTMLElement>("sequence-pane"),
  diagnosisPane: $<HTMLElement>("diagnosis-pane"),
  chartPane: $<HTMLElement>("chart-pane"),
  chartSource: $<HTMLElement>("chart-source"),
  chartBody: $<HTMLElement>("chart-body"),
  chartLive: $<HTMLElement>("chart-live"),
  chartPins: $<HTMLElement>("chart-pins"),
  seqFilters: $<HTMLElement>("seq-filters"),
  seqAll: $<HTMLButtonElement>("seq-all"),
  seqChanges: $<HTMLButtonElement>("seq-changes"),
  seqErrors: $<HTMLButtonElement>("seq-errors"),
  seqScope: $<HTMLElement>("seq-scope"),
  seqFoot: $<HTMLElement>("seq-foot"),
  seqChips: $<HTMLElement>("seq-chips"),
  seqCopy: $<HTMLButtonElement>("seq-copy"),
  seqClear: $<HTMLButtonElement>("seq-clear"),
  resultBarRow: $<HTMLElement>("result-bar-row"),
  resCaret: $("res-caret"),
  resTitle: $("res-title"),
  resSummary: $("res-summary"),
  status: $("status"),
  grid: $("grid"),
  resultTabs: $<HTMLElement>("tabs"),
  histPane: $<HTMLElement>("hist-pane"),
  histsplit: $<HTMLElement>("histsplit"),
  histExpand: $<HTMLButtonElement>("hist-expand"),
  histSearch: $<HTMLInputElement>("hist-search"),
  histThisConn: $<HTMLInputElement>("hist-this-conn"),
  histList: $<HTMLElement>("hist-list"),
  histNote: $<HTMLElement>("hist-note"),
  histClear: $<HTMLButtonElement>("hist-clear"),
  histClose: $<HTMLButtonElement>("hist-close"),
  settingsDialog: $<HTMLDialogElement>("settings-dialog"),
  settingsNav: $<HTMLElement>("settings-nav"),
  setTheme: $<HTMLSelectElement>("set-theme"),
  setFont: $<HTMLSelectElement>("set-font"),
  setFontSize: $<HTMLInputElement>("set-font-size"),
  setEditorColours: $<HTMLSelectElement>("set-editor-colours"),
  setAutoLimit: $<HTMLInputElement>("set-autolimit"),
  setLabels: $<HTMLInputElement>("set-labels"),
  setLint: $<HTMLInputElement>("set-lint"),
  setTimeout: $<HTMLInputElement>("set-timeout"),
  setBrowse: $<HTMLInputElement>("set-browse"),
  setMcpOn: $<HTMLInputElement>("set-mcp-on"),
  setMcpPort: $<HTMLInputElement>("set-mcp-port"),
  setFlywayPath: $<HTMLInputElement>("set-flyway-path"),
  setFlywayNote: $("set-flyway-note"),
  setDiagnosticsNote: $("set-diagnostics-note"),
  btnDiagnostics: $<HTMLButtonElement>("btn-diagnostics"),
  setMcpStatus: $<HTMLElement>("set-mcp-status"),
  setMcpLive: $<HTMLElement>("set-mcp-live"),
  setMcpToken: $<HTMLInputElement>("set-mcp-token"),
  setMcpReveal: $<HTMLButtonElement>("set-mcp-reveal"),
  setMcpCopy: $<HTMLButtonElement>("set-mcp-copy"),
  setMcpRegen: $<HTMLButtonElement>("set-mcp-regen"),
  setMcpCli: $<HTMLElement>("set-mcp-cli"),
  setMcpJson: $<HTMLElement>("set-mcp-json"),
  setMcpCopyCli: $<HTMLButtonElement>("set-mcp-copy-cli"),
  setMcpCopyJson: $<HTMLButtonElement>("set-mcp-copy-json"),
  setVersion: $<HTMLElement>("set-version"),
  setCheckUpdate: $<HTMLButtonElement>("set-check-update"),
  setUpdateNote: $<HTMLElement>("set-update-note"),
  setLicences: $<HTMLButtonElement>("set-licences"),
  setClose: $<HTMLButtonElement>("set-close"),
  exportDialog: $<HTMLDialogElement>("export-dialog"),
  exportForm: $<HTMLFormElement>("export-form"),
  exportFormat: $<HTMLSelectElement>("export-format"),
  exportScope: $<HTMLSelectElement>("export-scope"),
  exportScopeNote: $<HTMLParagraphElement>("export-scope-note"),
  exportScopeRefusal: $<HTMLParagraphElement>("export-scope-refusal"),
  exportSets: $<HTMLSelectElement>("export-sets"),
  exportSetsRow: $<HTMLLabelElement>("export-sets-row"),
  exportSetsNote: $<HTMLParagraphElement>("export-sets-note"),
  exportCsvOpts: $<HTMLFieldSetElement>("export-csv-opts"),
  exportSqlOpts: $<HTMLFieldSetElement>("export-sql-opts"),
  exportError: $<HTMLParagraphElement>("export-error"),
  exportCancel: $<HTMLButtonElement>("export-cancel"),
  exportOk: $<HTMLButtonElement>("export-ok"),
  csvDelim: $<HTMLInputElement>("csv-delim"),
  csvHeaders: $<HTMLInputElement>("csv-headers"),
  csvNull: $<HTMLInputElement>("csv-null"),
  csvCrlf: $<HTMLInputElement>("csv-crlf"),
  csvBom: $<HTMLInputElement>("csv-bom"),
  csvGuard: $<HTMLInputElement>("csv-guard"),
  sqlTable: $<HTMLInputElement>("sql-table"),
  sqlCreate: $<HTMLInputElement>("sql-create"),
  sqlCreateNote: $<HTMLParagraphElement>("sql-create-note"),
  sqlBatch: $<HTMLInputElement>("sql-batch"),
  connRememberRow: $<HTMLLabelElement>("conn-remember-row"),
  dialog: $<HTMLDialogElement>("conn-dialog"),
  form: $<HTMLFormElement>("conn-form"),
  connKind: $<HTMLSelectElement>("conn-kind"),
  connAuth: $<HTMLSelectElement>("conn-auth"),
  connMysqlFields: $<HTMLElement>("conn-mysql-fields"),
  connEsFields: $<HTMLElement>("conn-es-fields"),
  connEsUserRow: $<HTMLElement>("conn-es-user-row"),
  connDbRow: $<HTMLElement>("conn-db-row"),
  connTlsRow: $<HTMLElement>("conn-tls-row"),
  connError: $<HTMLParagraphElement>("conn-error"),
  connCancel: $<HTMLButtonElement>("conn-cancel"),
  vsplit: $("vsplit"), hsplit: $("hsplit"),
};

// `refreshExportBar` is a hoisted function declaration, so it can be handed
// over here even though it is defined further down.
const results = new ResultView(
  $("tabs"),
  $("grid"),
  $("status"),
  () => refreshExportBar(),
  // Passed to the constructor, not through `show()`: `setMessage` resets the
  // per-result hooks, and a copy that silently stopped working after a message
  // is exactly the class of bug this project has already shipped once.
  (headers) => void copySelection(headers),
);

/** Stage 29's second view of the same runs. Its own host, beside the grid. */
const sequenceView = new SequenceView($("sequence"));

let view!: EditorView;
let tabs!: TabManager;
let files!: FileUx;

let conns!: ConnectionManager;

/**
 * Declared up here rather than where it is built, because the connection
 * label syncs the performance panel and the first of those syncs happens
 * while `ConnectionManager` is still in its constructor — long before the
 * panel exists. Same shape, and the same reason, as `tabs` and `conns`.
 */
let workload!: ReturnType<typeof createWorkload>;

/**
 * The open tabs, remembered across restarts. Restore happens per connection, on
 * connect — nothing connects at boot, so there is nowhere for a tab to be until
 * then.
 */
const session = createSessionPersistence({
  tabs: () => tabs,
  notify: (m) => results.setMessage(m),
});

/** Each connection keeps its own schema tree element, so expansion survives. */
const trees = new Map<string, HTMLElement>();

/** The tab every command in this module acts on. */
const activeTab = (): ScriptTab => {
  const t = tabs.active();
  if (!t) throw new Error("no active tab");
  return t;
};

let connected = false;
// Declared here rather than beside the rest of the migrations code at the foot
// of this file: `syncConnLabel` runs while the module is still initialising,
// and a `let` further down is in its temporal dead zone until then — which
// threw on every boot before this moved.
let schemaOpen = true;
let activeDb: string | null = null;

/**
 * Rows a generated `SELECT` asks for.
 *
 * Seeded from the backend at boot rather than written down here as well — it is
 * a different number from the executor's safety ceiling, and two places that
 * both "know" it is how they drift apart.
 */
let browseLimit = 1000;
/** Accumulated schema for CodeMirror autocomplete, grown as the tree loads. */
/**
 * What the editor completes against: table name to column names.
 *
 * **Loaded in bulk, not by clicking.** It used to be fed only from the tree
 * — table names when a database was expanded, columns when a *table* was
 * — so a freshly connected editor completed nothing but the dialect\'s own
 * keywords, and after some browsing it completed whichever subset happened to
 * have been opened. A partial list is worse than an empty one: it reads as
 * complete, so a missing table looks like a table that does not exist.
 *
 * Tree expansion still merges into this, which is what fills in the tables
 * beyond the backend\'s detail budget.
 *
 * **Nested by database since Stage 27**: `{database: {table: [columns]}}`,
 * which is the shape `@codemirror/lang-sql` walks a dotted name through. Flat,
 * it could only ever answer an unqualified name — so `FROM poc.orders`, with
 * the database already selected, completed nothing at all.
 */
const schemaMap: Record<string, Record<string, string[]>> = {};

/** One database\'s slot, created on first use. */
function dbSlot(db: string): Record<string, string[]> {
  const slot = schemaMap[db] ?? {};
  schemaMap[db] = slot;
  return slot;
}

/**
 * Hand the namespace to the editor, with `db` as the database an unqualified
 * name belongs to.
 *
 * **Keys are escaped**: `lang-sql` splits a namespace key on unescaped dots to
 * build its levels (`dist/index.js`, `addNamespaceObject`, read 2026-10-27),
 * so a database or table with a dot in its name would otherwise nest itself
 * one level deeper than it lives.
 */
function pushSchema(db: string | null) {
  const escaped: Record<string, Record<string, string[]>> = {};
  for (const [database, tables] of Object.entries(schemaMap)) {
    const inner: Record<string, string[]> = {};
    for (const [table, cols] of Object.entries(tables)) inner[esc(table)] = cols;
    escaped[esc(database)] = inner;
  }
  setSchema(view, escaped as SQLNamespace, db ? esc(db) : undefined);
  // A schema landing while the popup is open is the answer to a question
  // somebody has already asked, so ask the sources again rather than making
  // them type another character for it (Stage 38 E3).
  refreshCompletionIfOpen(view);
}

function esc(name: string) {
  return name.replace(/\./g, "\\.");
}

/**
 * Which `connection\u0000database` `schemaMap` currently describes.
 *
 * It is one map for the whole app, and nothing used to clear it: connecting to
 * staging after production left production\'s tables completing against a
 * database that had never heard of them. This is both the cache key and the
 * guard for a load that lands after the user has moved on.
 */
let schemaMapFor = "";

/**
 * Bumped whenever the map is thrown away, so a load that lands late can tell
 * it is answering a question nobody is asking any more.
 */
let prefetchRun = 0;

/** The connection whose prefetch is in flight, so two cannot run at once. */
let prefetching = "";

/**
 * `connection\u0000database` for every load in flight.
 *
 * **Not the same guard as `loaded()`**, which asks what has *arrived*. Two
 * things ask for a database — the current-database load and the prefetch —
 * and on connect both ran before either answered, so the same introspection
 * was requested twice. The catch-up loader is worse without this: it fires on
 * a keystroke, so every character typed after `other.` would ask again while
 * the first answer was still in flight. Its own test found the duplicate.
 */
const loadsInFlight = new Set<string>();

// ---------------------------------------------------------------- utilities

/**
 * Rust reports diagnostics as BYTE offsets; CodeMirror positions are UTF-16
 * code-unit indices. They agree only while the buffer is pure ASCII, so the
 * conversion is mandatory — one accented character otherwise slides every
 * squiggle to the wrong place.
 */
function makeByteToChar(text: string): (byteOffset: number) => number {
  const bytes = new TextEncoder().encode(text);
  if (bytes.length === text.length) {
    return (b) => Math.min(Math.max(b, 0), text.length); // ASCII fast path
  }
  const dec = new TextDecoder();
  return (b) => dec.decode(bytes.slice(0, Math.min(Math.max(b, 0), bytes.length))).length;
}

/**
 * Linting budget, chosen from measurements (Stage 1 Phase 7), not guesswork.
 *
 * A lint pass costs roughly `IPC(serialise the whole doc) + Rust(scan it)`:
 *
 *     64 KB → ~3 ms      256 KB → ~9 ms
 *      1 MB → ~29 ms       5 MB → ~158 ms
 *
 * At 5 MB with a 300 ms debounce that is over half a core spent re-linting
 * while you type. So: full linting up to the cap, with the debounce widening
 * as the buffer grows, and off entirely beyond it.
 */
const LINT_MAX_BYTES = 2 * 1024 * 1024;

/**
 * Debounce for the current buffer size, quantised to 100 ms so it only
 * reconfigures every ~100 KB typed rather than on every keystroke.
 * `null` means "do not lint this buffer at all".
 */
function lintDelayFor(docLength: number): number | null {
  if (docLength > LINT_MAX_BYTES) return null;
  const raw = 300 + docLength / 1024;
  return Math.min(1500, Math.round(raw / 100) * 100);
}

/** Advisory diagnostics. Never gates Run — see the tracker's Phase 5b rule. */
async function lintSource(v: EditorView) {
  if (!connected) return [];
  // Second guard: the compartment may not have been reconfigured yet if the
  // buffer just grew past the cap.
  if (lintDelayFor(v.state.doc.length) === null) return [];
  const text = v.state.doc.toString();
  let diags;
  try {
    diags = await api.lintSql(activeTab().id, text);
  } catch {
    // A linter failure must never surface as an error the user has to dismiss.
    return [];
  }
  // The `catch` above only covers a rejection. A response that *resolves* to
  // something other than a list would reach `.map` below and throw an uncaught
  // page error — which is exactly the outcome the comment above rules out.
  if (!Array.isArray(diags)) return [];
  const toChar = makeByteToChar(text);
  const len = v.state.doc.length;
  return diags.map((d) => {
    const from = Math.min(toChar(d.start), len);
    return {
      from,
      to: Math.min(Math.max(toChar(d.end), from + 1), len),
      severity: d.severity,
      message: d.message,
    };
  });
}

/** Delay currently configured, so we only reconfigure when the bucket changes. */
let appliedLintDelay: number | null | undefined;

function applyLintSetting(force = false) {
  // doc.length counts UTF-16 units, not bytes. Close enough for a size bucket,
  // and far cheaper than encoding the whole buffer on every keystroke.
  const delay = els.lintOn.checked ? lintDelayFor(view.state.doc.length) : null;
  if (!force && delay === appliedLintDelay) return;
  appliedLintDelay = delay;
  setLinting(view, delay === null ? null : lintSource, delay ?? 300);
  refreshFileNote();
}

/**
 * Wrapping, from the toolbar checkbox.
 *
 * A compartment is per-state, so this has to run after every state swap as
 * well as on every toggle — the same reason `applyLintSetting(true)` is
 * called from the tab-activated hook rather than once at boot. A tab that
 * came back wrapped when the box was unticked would be the whole bug.
 */
function applyWrapSetting() {
  setLineWrapping(view, els.wrapOn.checked);
}

/**
 * The dictionary chip, and nothing else.
 *
 * Split out of `refreshFileNote` because that function's other work — the
 * tree's dots and the band — costs a round trip each and must not run per
 * keystroke, while **"· unsaved" has to appear as you type**: it is the one
 * thing on screen saying that the assistant is still reading the old file.
 * Before Stage 30 it appeared only when the tab was next activated.
 */
function paintDictChip(tab: ScriptTab) {
  els.fileNote.hidden = false;
  els.fileNote.className = "chip";
  els.fileNote.textContent = tabs.isDirty(tab) ? "AI dictionary · unsaved" : "AI dictionary";
  els.fileNote.title = tab.filePath ?? "";
}

/** Reflect the ACTIVE tab's busy state. Other tabs keep running regardless. */
/**
 * Per-tab file indicator. Its whole job is to make "you cannot save this"
 * visible BEFORE the user tries, rather than only in the dialog afterwards.
 */
function refreshFileNote() {
  // Saving does not change the document, so `onDocChanged` never fires for it —
  // but the path, the title and the mtime all just moved.
  session.schedule();
  const tab = tabs?.active();
  if (!tab) {
    els.fileNote.hidden = true;
    return;
  }
  if (tab.kind === "dictionary") {
    // A dictionary that has just been saved is a different dictionary: the
    // tree's dots describe the **file**, and nothing else would notice. The
    // backend's own copy invalidates itself — it is keyed on the file's size
    // and modification time, both of which a save moves.
    paintDictChip(tab);
    void refreshDictMarks();
    void refreshDictBand();
    return;
  }
  if (tab.encoding === "utf-8-lossy") {
    els.fileNote.hidden = false;
    els.fileNote.className = "chip warn";
    els.fileNote.textContent = "invalid UTF-8 · Save disabled";
    els.fileNote.title =
      "This file was not valid UTF-8, so it opened with replacement characters. " +
      "Saving over it would discard the original bytes. Use Save As to write a copy.";
    return;
  }
  if (els.lintOn.checked && lintDelayFor(view.state.doc.length) === null) {
    els.fileNote.hidden = false;
    els.fileNote.className = "chip warn";
    els.fileNote.textContent = "large buffer · linting off";
    els.fileNote.title =
      `Buffers over ${LINT_MAX_BYTES / 1048576} MB are not linted: a pass would cost ` +
      "more than the debounce window and make typing sluggish. Running is unaffected.";
    return;
  }
  if (tab.lineEnding === "crlf") {
    els.fileNote.hidden = false;
    els.fileNote.className = "chip";
    els.fileNote.textContent = "CRLF";
    els.fileNote.title = "Line endings are preserved on save.";
    return;
  }
  els.fileNote.hidden = true;
}

function syncBusy() {
  const tab = tabs?.active();
  const busy = tab?.busy ?? false;
  const runnable = !!tab && tab.kind === "sql";
  const stop = busy || !connected || !runnable;
  els.btnRun.disabled = stop;
  els.btnRunAll.disabled = stop;
  // The caret can only offer what the face could do, so it goes with it.
  els.btnRunMore.disabled = stop;
  els.btnCancel.hidden = !busy;
  // Cancel stands in for the face, so the face and its caret step aside
  // rather than making room — which is what used to shift every control
  // after them the moment a query started. A class, because the face has to
  // keep its box: see the `.split.running` rules.
  els.runSplit.classList.toggle("running", busy);
  // A menu left open over a button that has just gone away.
  if (busy) setMenuOpen(els.btnRunMore, els.runPop, false);
  syncConnLabel();
}

/**
 * Everything that follows from one fact: whether the workspace on screen has a
 * live connection behind it.
 *
 * **Connected, not merely active.** The colour is stored on the profile, so it
 * is available whether or not we are talking to the server — which is why the
 * tab strip used to keep the last server's colour after a disconnect. A colour
 * on the chrome claims a live connection; the rail has said so since Stage 7
 * by draining an offline item, and this is the same rule applied to the rest
 * of the window.
 *
 * **The accent and the page are the same predicate**, deliberately, in one
 * function. They were split for an afternoon — the colour keyed off the
 * connection, the page off an empty tab strip — and the two states promptly
 * disagreed: a disconnect drained the colour but left an editor on screen for
 * a server that had gone, because the tabs were still there and the strip was
 * not empty. Computing it twice is what let it be computed differently.
 *
 * The token goes on `#app` so everything inside inherits it and `styles.css`
 * needs no per-element plumbing — the strip, the result tabs and the switches
 * each just read it. It replaced `TabHooks.colourFor`, which could only ever
 * reach the one element it was given.
 */
function paintConnectionState() {
  const active = conns?.active() ?? null;
  const live = !!active?.connected;

  if (live) {
    els.app.style.setProperty("--conn-colour", active.profile.colour);
    // Always together: a colour without its ink is how a pressed button ends
    // up white on amber. The pair is set here and nowhere else.
    els.app.style.setProperty("--on-conn", inkOn(active.profile.colour));
  } else {
    // Removed rather than set to the accent: the fallback belongs in one place,
    // `:root`, where it also applies before this ever runs.
    els.app.style.removeProperty("--conn-colour");
    els.app.style.removeProperty("--on-conn");
  }

  els.app.toggleAttribute("data-offline", !live);
  if (!live) paintBlankPage(active);
}

/**
 * What the connection screen says, which depends on how you got to it.
 *
 * Two states, and the difference is the whole point of writing the text from
 * here rather than leaving it in the HTML. Nothing connected yet is an
 * invitation; a connection you have just left is a thing to pick back up, and
 * offering "New connection…" there would answer a question nobody asked while
 * hiding the one action that is wanted. The button then does exactly what
 * clicking the rail icon does, including asking for a password it does not
 * remember.
 */
function paintBlankPage(active: ConnectionEntry | null) {
  if (active) {
    els.blankTitle.textContent = `${active.profile.name} is not connected`;
    els.blankBody.textContent =
      "Your tabs are kept — connect again to pick them up where you left " +
      "off, or choose another connection from the rail on the left.";
    els.blankConnect.textContent = `Connect to ${active.profile.name}`;
  } else {
    els.blankTitle.textContent = "No connection";
    els.blankBody.textContent =
      "Nothing is open. Pick a saved connection from the rail on the left, " +
      "or set up a new one.";
    els.blankConnect.textContent = "New connection…";
  }
}

/**
 * Connection label doubles as the cross-tab indicator: how many tabs are
 * running right now, and how many connections we hold.
 *
 * The count matters because tabs are not free on the server — the model is
 * one connection per tab that has run, plus a shared killer and meta.
 */
function syncConnLabel() {
  const active = conns?.active();
  // The performance panel is offered per connection, so it follows the same
  // signal as everything else here rather than being switched on at boot.
  syncWorkloadButton();
  // Same signal, same place. Every path that changes which connection is on
  // screen, or whether it is up, already ends here — connect, disconnect,
  // activate, remove — so hanging the accent and the connection screen off
  // this is what keeps them from needing a call site of their own in each.
  paintConnectionState();
  // The button has always disconnected when there was something to disconnect;
  // it just never said so. A control that does the opposite of its label is
  // worse than one that is missing.
  const isLive = !!active?.connected;
  // **Say what is happening, including on the way down.** Closing a
  // connection talks to the server like opening one does, and this button
  // said nothing while it did — so hanging up on a server that was not
  // answering looked exactly like a button that had stopped working. The
  // state comes from `inFlight`, so every slow path on a connection reaches
  // here without having to ask.
  const busy = !!active?.busy;
  els.btnConnect.replaceChildren(
    busy ? Object.assign(document.createElement("span"), { className: "spinner" }) : "",
    busy ? (isLive ? " Disconnecting\u2026" : " Connecting\u2026") : isLive ? "Disconnect" : "Connect",
  );
  els.btnConnect.disabled = busy;
  els.btnConnect.title = busy
    ? "Waiting for the server"
    : isLive
      ? `Disconnect from ${active.profile.name}`
      : "Open a connection";
  els.btnConnect.classList.toggle("danger", isLive && !busy);
  // Whether this connection can host a Flyway project is a property of the
  // connection, so the toggle follows it rather than being switched on once.

  if (!active) {
    els.connLabel.textContent = "No connection";
    els.connLabel.title = "";
    els.connDot.hidden = true;
    return;
  }

  // The colour dot is the cheap half of environment safety: it answers "which
  // server am I on" without reading anything. A ring rather than a disc when
  // the connection is down, by the same rule as the rest of the chrome: a
  // filled colour is a claim that we are connected to it.
  els.connDot.hidden = false;
  els.connDot.classList.toggle("offline", !isLive);
  els.connDot.style.background = isLive ? active.profile.colour : "";

  if (!active.connected) {
    els.connLabel.textContent = `${active.profile.name} — not connected`;
    els.connLabel.title = `${active.profile.user}@${active.profile.host}:${active.profile.port}`;
    return;
  }

  const mine = tabs?.forConnection(active.profile.id) ?? [];
  const running = mine.filter((t) => t.busy).length;

  // **No database here.** This line used to read `name · database`, where the
  // database was the *active tab's* `activeDb` — a fact about one tab, printed
  // on the header of the connection, as though it were a property of the
  // server. The schema tree directly underneath already marks that database
  // `.node.db-active`, in bold and in `--fg-strong`, which is both the
  // stronger statement and the true one. Two copies, and this was the weaker.
  const parts = [active.profile.name];
  if (running > 0) parts.push(`${running} running`);
  els.connLabel.textContent = parts.join(" · ");

  // The arithmetic across every live connection, because tabs are not free on
  // the server and the total is what a DBA would ask about.
  const live = conns.all().filter((c) => c.connected);
  const perConn = live.map((c) => {
    const t = tabs?.forConnection(c.profile.id) ?? [];
    return { name: c.profile.name, tabs: t.filter((x) => x.serverConnId > 0).length };
  });
  const total = perConn.reduce((n, c) => n + c.tabs + 2, 0);
  els.connLabel.title =
    `${active.profile.user}@${active.profile.host}:${active.profile.port}\n` +
    `MySQL ${active.serverVersion ?? "?"}\n\n` +
    perConn.map((c) => `${c.name}: ${c.tabs} tab + 2 shared`).join("\n") +
    `\n= ${total} server connection${total === 1 ? "" : "s"} in total.\n` +
    "Tab connections open on a tab's first query and close with the tab.";
}

function setBusy(tab: ScriptTab, busy: boolean) {
  tab.busy = busy;
  tabs.render();
  syncBusy();
}

/** True when `tab` is the one currently on screen. */
function isFocused(tab: ScriptTab): boolean {
  return tabs.active()?.id === tab.id;
}


// --------------------------------------------------------------- connections

/** The connection the editor dialog is currently editing, if any. */
let editing: ConnectionEntry | null = null;
let chosenColour = COLOURS[0];

function renderColourSwatches() {
  els.connColours.replaceChildren(
    ...COLOURS.map((c) => {
      const b = document.createElement("button");
      b.type = "button";
      b.className = "swatch" + (c === chosenColour ? " selected" : "");
      b.style.background = c;
      b.title = c;
      b.onclick = () => {
        chosenColour = c;
        renderColourSwatches();
      };
      return b;
    }),
  );
}

/**
 * Open the connection editor.
 *
 * With an entry: editing it, or supplying a password it has not remembered.
 * Without: a new connection, saved or one-off depending on the checkbox.
 */
function openConnectionEditor(existing?: ConnectionEntry) {
  editing = existing ?? null;
  const p = existing?.profile;
  els.connError.hidden = true;
  els.connTitle.textContent = existing ? `Edit ${p!.name}` : "New connection";
  chosenColour = p?.colour ?? COLOURS[0];
  renderColourSwatches();

  const f = els.form;
  const set = (name: string, value: string) => {
    (f.elements.namedItem(name) as HTMLInputElement).value = value;
  };
  set("name", p?.name ?? "");
  set("host", p?.host ?? "127.0.0.1");
  set("port", String(p?.port ?? 3306));
  set("user", p?.user ?? "root");
  set("password", "");
  set("database", p?.database ?? "");
  (f.elements.namedItem("allowInvalidCerts") as HTMLInputElement).checked =
    p?.allowInvalidCerts ?? false;
  els.connSave.checked = existing ? existing.saved : true;
  els.connRemember.checked = p?.rememberPassword ?? false;
  els.connReadOnly.checked = p?.readOnly ?? false;
  // A password can only be remembered against something that is saved.
  els.connRememberRow.hidden = !els.connSave.checked;

  const pw = f.elements.namedItem("password") as HTMLInputElement;
  pw.placeholder = p?.rememberPassword ? "(unchanged — stored in the keychain)" : "";

  els.connKind.value = p?.kind ?? "mysql";
  set("url", p?.url ?? "");
  els.connAuth.value = p?.auth?.type ?? "none";
  set("esUser", p?.auth?.type === "basic" ? p.auth.user : "");
  applyEngineFields();

  els.dialog.showModal();
}

/**
 * Show the fields the chosen engine actually has.
 *
 * MySQL is addressed by host and port, Elasticsearch by a URL; a form offering
 * both at once asks people to work out which half applies. The database field
 * stays for both — it is the catalog for a cluster, which is the same idea
 * under the engine's own word.
 */
function applyEngineFields() {
  const isEs = els.connKind.value === "elasticsearch";
  els.connMysqlFields.hidden = isEs;
  els.connEsFields.hidden = !isEs;
  // TLS verification is a MySQL option here; a cluster URL carries its own
  // scheme and an https one is verified by the platform.
  els.connTlsRow.hidden = isEs;
  els.connEsUserRow.hidden = !isEs || els.connAuth.value !== "basic";
}

els.connKind.onchange = applyEngineFields;
els.connAuth.onchange = applyEngineFields;

els.connSave.onchange = () => {
  els.connRememberRow.hidden = !els.connSave.checked;
  if (!els.connSave.checked) els.connRemember.checked = false;
};

els.btnConnect.onclick = () => {
  const active = conns.active();
  if (active?.connected) void conns.disconnect(active);
  else openConnectionEditor(active ?? undefined);
};

// The connection screen's one action, and it is the rail icon's, not the
// Connect button's: `btnConnect` is also the Disconnect button, so borrowing
// it would make this depend on a state the page it sits on rules out.
// `conns.connect` opens a saved connection whose password we hold and falls
// back to the editor when it needs one, which is what clicking the icon does.
els.blankConnect.onclick = () => {
  const active = conns.active();
  if (active) void conns.connect(active);
  else openConnectionEditor();
};

els.connCancel.onclick = () => els.dialog.close();

els.form.addEventListener("submit", async (e) => {
  e.preventDefault();
  const fd = new FormData(els.form);
  const host = String(fd.get("host") ?? "").trim();
  const wantSave = els.connSave.checked;

  const kind = (String(fd.get("kind") ?? "mysql") || "mysql") as EngineKind;
  const url = String(fd.get("url") ?? "").trim();
  const authKind = String(fd.get("auth") ?? "none");
  const auth: HttpAuth =
    authKind === "basic"
      ? { type: "basic", user: String(fd.get("esUser") ?? "").trim() }
      : authKind === "apiKey"
        ? { type: "apiKey" }
        : { type: "none" };

  const profile: ConnProfile = {
    id: editing?.profile.id ?? newConnectionId(),
    // A cluster has no host, so it is named after its URL instead of ending up
    // with a blank label in the rail.
    name: String(fd.get("name") ?? "").trim() || (kind === "mysql" ? host : url),
    colour: chosenColour,
    host,
    port: Number(fd.get("port") ?? 3306),
    user: String(fd.get("user") ?? "").trim(),
    database: String(fd.get("database") ?? "").trim() || null,
    allowInvalidCerts: fd.get("allowInvalidCerts") === "on",
    readOnly: els.connReadOnly.checked,
    kind,
    url,
    auth,
    // **Carried, not re-read from a field.** This dialog builds the profile
    // from its form, so anything the form has no control for is dropped on
    // every edit — and a connection whose dictionary vanished because
    // somebody changed its port would be a silent loss nobody could explain.
    // Stage 25 §3.3; the control for it lives elsewhere.
    dictionary: editing?.profile.dictionary ?? null,
  };
  // Kept out of the profile on purpose — see ConnProfile's doc comment.
  const typed = String(fd.get("password") ?? "");

  // "Remember" ticked, the box empty, and nothing stored to leave alone: the
  // only thing that can mean is *there is no password*. Recorded as a fact of
  // its own, because "nothing stored" cannot otherwise be told apart from
  // "we never asked" — and that ambiguity is what made a passwordless account
  // prompt on every connect.
  //
  // With something already stored, an empty box keeps its long-standing
  // meaning: leave the stored one alone, so a port can be edited without
  // retyping a password.
  profile.noPassword =
    els.connRemember.checked && !typed && !(editing?.profile.rememberPassword ?? false);

  const ok = $<HTMLButtonElement>("conn-ok");
  ok.disabled = true;
  ok.textContent = "Connecting…";
  try {
    const entry: ConnectionEntry = {
      // The best answer available before saving: what the keychain said when
      // this profile was loaded. Replaced below with what the save actually
      // achieved, which is the only claim worth keeping.
      profile: {
        ...profile,
        rememberPassword: editing?.profile.rememberPassword ?? false,
        // Provisional; `save_profile` returns the authoritative answer below.
        needsSecret: false,
      },
      saved: wantSave,
      connected: false,
      serverVersion: null,
      // Comes from the server on connect; a profile cannot claim capabilities.
      capabilities: null,
      databases: [],
      currentDatabase: null,
    };

    // An empty password box on a profile that already remembers one means "use
    // the stored one", not "connect with a blank password".
    const useStored = !typed && (editing?.profile.rememberPassword ?? false);

    const persist = async () => {
      // Three-way: a string remembers it, "" forgets it, null leaves it alone.
      // Leaving it alone is what lets someone edit a port without retyping.
      const password = els.connRemember.checked
        ? typed || null
        : editing?.profile.rememberPassword
          ? ""
          : null;
      const outcome = await api.saveProfile(profile, password);
      entry.profile.rememberPassword = outcome.passwordStored;
      // Rust decides this, from the profile it just wrote plus what the
      // keychain actually accepted. Recomputing it here would be a second
      // implementation of the same rule, free to disagree with the first.
      entry.profile.needsSecret = outcome.profile.needsSecret;
      entry.saved = true;
      conns.upsert(entry);
      // Editing the active connection's colour must repaint the tab strip;
      // setActiveConnection early-returns when the id has not changed.
      tabs.render();
      if (outcome.passwordWarning) results.setMessage(outcome.passwordWarning);
    };

    /**
     * **The one case where the profile is written before connecting.**
     *
     * `connect_saved` connects from the *file* — it has to, because the whole
     * point of it is that the stored password never reaches JavaScript, and
     * the id is what looks it up. So an edit that reuses the stored password
     * and connects first connects with the values it is replacing.
     *
     * Read-only is how that surfaced: clearing the box and pressing OK looked
     * like it did nothing, and — far worse — *ticking* it did nothing while
     * looking like protection. But it was never specific to this flag. Editing
     * the port of a connection with a remembered password had exactly the same
     * shape, and had since Stage 2.
     *
     * The usual order exists so a password is validated before it reaches the
     * keychain. On this path there is no new password: the box is empty, and
     * `password` below resolves to null, meaning "leave what is stored alone".
     * So nothing that order protects is at stake here.
     *
     * The cost is that an edit which then fails to connect stays written down.
     * That is the better failure: the connection was already saved, the user
     * changed it deliberately, and their edit surviving a bad port is what
     * lets them fix the port.
     */
    const writeBeforeConnecting = wantSave && useStored;
    if (writeBeforeConnecting) await persist();

    // Otherwise connect FIRST, and add nothing anywhere until it succeeds. A
    // failed attempt used to leave a dead icon in the rail for every typo, and
    // put its error in the results pane rather than next to the fields being
    // corrected.
    const res = useStored
      ? await conns.connectStored(entry)
      : await conns.connectWith(entry, typed);

    if (!res.ok) {
      els.connError.textContent = res.error ?? "Could not connect.";
      els.connError.hidden = false;
      return;
    }

    // Only a connection that actually works is worth writing down — and this
    // way the password is validated before it reaches the keychain.
    if (wantSave && !writeBeforeConnecting) await persist();

    els.dialog.close();
  } catch (err) {
    // Saving failures are shown here too; the dialog keeps its values so the
    // user can correct something rather than retyping everything.
    els.connError.textContent = String(err);
    els.connError.hidden = false;
  } finally {
    ok.disabled = false;
    ok.textContent = "Connect";
  }
});

// -------------------------------------------------------------- schema tree

function node(cls: string, label: string, twisty: string, name: IconName) {
  const n = document.createElement("div");
  n.className = `node ${cls}`;
  const t = document.createElement("span");
  t.className = "twisty";
  // Leaves pass "" and get no chevron at all — a column has nothing to open.
  if (twisty) t.append(icon("chevron"));
  const ic = document.createElement("span");
  ic.className = "icon";
  ic.append(icon(name));
  const lb = document.createElement("span");
  lb.className = "label";
  lb.textContent = label;
  n.append(t, ic, lb);
  return { n, twisty: t, label: lb };
}

/**
 * Single click and double click on the same element, without them fighting.
 *
 * The single action is deferred until the double-click window has passed and
 * cancelled if a second click arrives. Nothing here is instant anyway — expanding
 * a table fetches its columns — so the delay is invisible, whereas expanding on
 * the first click of a double-click makes the tree jump under the cursor.
 */
function clickOrDouble(el: HTMLElement, single: () => void, double: () => void) {
  let timer: number | undefined;
  el.onclick = (e) => {
    e.stopPropagation();
    window.clearTimeout(timer);
    timer = window.setTimeout(single, 220);
  };
  el.ondblclick = (e) => {
    e.stopPropagation();
    e.preventDefault();
    window.clearTimeout(timer);
    double();
  };
}

/**
 * Put generated SQL in front of the user.
 *
 * A **new tab**, always — generating into the script someone is working on
 * would edit their work to show them something. The one exception is the
 * routine "append", which is what was asked for and what a CALL is usually for.
 *
 * Nothing is ever run. That is the rule this whole stage obeys.
 */
async function showGenerated(
  title: string,
  produce: () => Promise<string>,
  sourceTable?: SourceTable,
) {
  try {
    tabs.create({ contents: await produce(), title, sourceTable: sourceTable ?? null });
    view.focus();
  } catch (err) {
    results.setMessage(String(err));
  }
}

/** Append generated SQL to the end of the current tab, leaving the cursor after it. */
async function appendGenerated(produce: () => Promise<string>) {
  try {
    const text = await produce();
    const end = view.state.doc.length;
    const needsBlankLine = end > 0 && !view.state.sliceDoc(Math.max(0, end - 2), end).endsWith("\n\n");
    const insert = (end > 0 ? (needsBlankLine ? "\n\n" : "") : "") + text;
    view.dispatch({
      changes: { from: end, insert },
      selection: { anchor: end + insert.length },
      scrollIntoView: true,
    });
    view.focus();
  } catch (err) {
    results.setMessage(String(err));
  }
}

/**
 * Build (or reveal) the schema tree for one connection.
 *
 * Each connection keeps its own tree element, so switching away and back does
 * not collapse everything the user had expanded.
 */
function renderDatabases(connId: string, dbs: string[]) {
  const host = document.createElement("div");
  host.replaceChildren(...dbs.map((db) => buildDbNode(connId, db)));
  trees.set(connId, host);
  showTree(connId);
}

/**
 * Which connection's tree `#tree` is showing.
 *
 * The prefetched columns belong to whichever connection the active *tab* is
 * on, and the tree to whichever connection is active — normally the same, but
 * connecting to staging after production once had production's tables
 * completing elsewhere for the same reason. The filter consults the schema
 * only while the two agree.
 */
let treeFor = "";

/**
 * What each opened database contains, by group label.
 *
 * Keyed `connection\u0000database`, filled where the tree fetches it. Cleared
 * with nothing: a refresh overwrites its own key, and a connection that goes
 * away takes its tree with it, so a stale entry can only be read through a
 * `treeFor` that no longer names it.
 */
const groupNames = new Map<string, Record<string, string[]>>();

function showTree(connId: string) {
  treeFor = connId;
  const host = trees.get(connId);
  els.tree.replaceChildren(...(host ? [host] : []));
  // Whatever is in the box applies to whatever tree is now on screen.
  refilterTree();
}

/**
 * Re-apply the filter to the tree as it currently stands.
 *
 * Called after anything that changes the tree's contents, because the filter
 * searches the DOM: a lazily-loaded group that arrived after the last keystroke
 * would otherwise appear unfiltered in the middle of a filtered tree.
 */
function refilterTree() {
  const q = els.treeFilter.value;
  const { matches, searched, partial } = applyTreeFilter(els.tree, q, schemaLookup());
  const on = q.trim() !== "";
  els.treeFilterCount.hidden = !on;
  els.treeFilterCount.classList.toggle("none", on && matches === 0);
  // **"loaded only" when something could not be searched.** An engine with no
  // bulk column query keeps its mappings until asked, and a prefetch in flight
  // has not arrived — either way a bare count would imply the whole server.
  const scope = partial ? " \u00b7 loaded only" : "";
  els.treeFilterCount.textContent = !on
    ? ""
    : matches === 0
      ? `none of ${searched}${scope}`
      : `${matches} of ${searched}${scope}`;
}

/**
 * The prefetched names, for the filter — or nothing, when they are another
 * server's.
 *
 * `null` from either method means *never fetched*, which is what the count
 * turns into "loaded only". An empty list would mean a database that really
 * has no tables, and the two must not read the same.
 */
function schemaLookup(): SchemaLookup | null {
  if (!treeFor || treeFor !== schemaMapFor) return null;
  // **An engine without a bulk column query has none of them.** `loadDatabase`
  // fills such a connection with `slot[name] ??= []` — table names, and an
  // empty list standing for "columns not fetched" rather than "no columns"
  // (Stage 27, decision 3). Returning that as an answer would report a
  // complete search of a server whose fields were never read, so it says null
  // and the count says "loaded only".
  const bulk = conns?.get(treeFor)?.capabilities?.bulkColumns ?? false;
  const groups = (db: string) => groupNames.get(`${treeFor}\u0000${db}`) ?? null;
  return {
    columns: (db, table) => (bulk ? (schemaMap[db]?.[table] ?? null) : null),
    tables: (db) => (schemaMap[db] ? Object.keys(schemaMap[db]) : null),
    group: (db, label) => groups(db)?.[label] ?? null,
    opened: (db) => groups(db) !== null,
  };
}

// The rail's own buttons, from the same set as the tree's. Markup in the HTML
// would put the same paths in two places and let them drift.
for (const [el, name] of [
  [els.btnAssistant, "assistant"],
  [els.btnMigrations, "migrations"],
  [els.btnHistory, "history"],
  [els.btnWorkload, "workload"],
  [els.btnSqlfiles, "run-files"],
  [els.btnSettings, "settings"],
] as const) {
  el.append(icon(name));
}

// And the editor head and the result bar (Stage 38 D5). Prepended rather than
// appended, because the glyph leads and the word — which a preference may take
// away — follows it.
for (const [el, name] of [
  [els.btnRun, "run"],
  [els.btnRunAll, "runAll"],
  [els.btnCancel, "cancel"],
  [els.btnFormat, "format"],
  [els.btnCopy, "copy"],
  [els.btnCopyHead, "copy"],
  [els.btnExport, "export"],
  [els.btnCloseResults, "close"],
  [els.btnRunMore, "chevron"],
  [els.btnCopyMore, "chevron"],
] as const) {
  el.prepend(icon(name));
  // Marks the buttons whose word the preference may take away, so the CSS can
  // tighten exactly those and nothing else.
  el.classList.add("labelled");
}

// The head's toggles. The glyph goes inside `.tgl`, which is the paint — not
// on the label, which is only a hit target — so it sits beside the word and
// inside the border.
for (const [id, name] of [
  ["chk-diagnose", "diagnose"],
  ["chk-autolimit", "autoLimit"],
  ["chk-lint", "lint"],
  ["chk-wrap", "wrap"],
  ["num-timeout", "timeout"],
] as const) {
  const paint = document.getElementById(id)?.closest("label")?.querySelector(".tgl");
  paint?.prepend(icon(name));
}

// And every control in a dock head (§6.16). The same table, for the same
// reason: the drawing lives in `icons.ts`, the markup is an empty button, and
// nothing here can drift from the rail above — a dock's close control and the
// result grid's are one `close`.
//
// `chevrons` is appended pointing right and rotated by CSS while the dock is
// collapsed, so "which way does it point" is one fact in one place rather
// than a drawing per state and a line of TypeScript choosing between them.
for (const [el, name] of [
  [els.migExpand, "chevrons"],
  [els.migClose, "close"],
  [els.chatClear, "trash"],
  [els.chatExpand, "chevrons"],
  [els.chatClose, "close"],
  [els.wlRefresh, "refresh"],
  [els.wlExpand, "chevrons"],
  [els.wlClose, "close"],
  [els.batchExpand, "chevrons"],
  [els.batchClose, "close"],
  [els.histExpand, "chevrons"],
  [els.histClose, "close"],
] as const) {
  el.append(icon(name));
}

els.treeFilter.addEventListener("input", refilterTree);
els.treeFilter.addEventListener("keydown", (e) => {
  if (e.key !== "Escape") return;
  // Escape clears rather than blurring: the filter is a mode, and leaving it on
  // while the box no longer has focus is how a tree comes to look half-empty
  // for no visible reason.
  e.stopPropagation();
  els.treeFilter.value = "";
  refilterTree();
});

/**
 * The tree loads lazily, so its contents change without the filter being
 * touched. One observer beats threading a call through every load site — and
 * beats missing one, which is what leaves an unfiltered group on screen.
 *
 * `childList` only: the filter's own work is class changes, so it cannot
 * trigger itself.
 */
new MutationObserver(() => refilterTree()).observe(els.tree, {
  childList: true,
  subtree: true,
});

function buildDbNode(connId: string, db: string): HTMLElement {
  const wrap = document.createElement("div");
  const { n, twisty } = node("db", db, "\u25b8", "database");
  // For the filter: which database this is, so it can search the columns
  // Stage 27 prefetched for tables nobody has expanded (Stage 29.2).
  n.dataset.db = db;
  const children = document.createElement("div");
  children.className = "children";
  children.hidden = true;

  const refresh = document.createElement("span");
  refresh.className = "meta icon-btn";
  refresh.append(icon("refresh"));
  refresh.title = "Refresh this database";
  refresh.onclick = async (e) => {
    e.stopPropagation();
    await api.refreshSchema(connId, db);
    children.replaceChildren();
    children.dataset.loaded = "";
    if (!children.hidden) await loadDbChildren(connId, db, children, n);
  };
  n.append(refresh);

  // Database nodes had no context menu at all — tables, columns and routines
  // all do, so this was the one gap in a pattern rather than a new idea.
  n.oncontextmenu = (e) => {
    const caps = conns?.get(connId)?.capabilities;
    contextMenu(e, [
      { label: db, run: () => {}, heading: true },
      {
        label: "Export schema\u2026",
        run: () => openSchemaExport(connId, db),
        // Offered everywhere it exists, so that an engine without it is a
        // missing item rather than a menu that behaves differently per row.
        disabled: !caps?.schemaExport,
      },
      {
        label: "Refresh",
        run: () => {
          void api.refreshSchema(connId, db).then(async () => {
            children.replaceChildren();
            children.dataset.loaded = "";
            if (!children.hidden) await loadDbChildren(connId, db, children, n);
          });
        },
      },
    ]);
  };

  n.onclick = async () => {
    // Clicking a database both expands it and makes it the active schema, so
    // unqualified table names in the editor resolve against it.
    // The spinner covers the whole gesture, not just the child fetch: clicking
    // a database is *two* round trips — USE first, then the listing — and the
    // first one is invisible work the user is still waiting through.
    n.classList.add("loading");
    try {
    const tab = activeTab();
    if (tab.activeDb !== db) {
      try {
        await api.useDatabase(tab.id, db);
        tab.activeDb = db;
        // Through the one funnel rather than repainting here: this used to set
        // `activeDb` and the classes itself, so anything else hung on changing
        // database — autocomplete, now — would have been missed by the most
        // common way of changing it.
        markActiveDb(db);
        syncConnLabel();
      } catch (err) {
        results.setMessage(String(err));
      }
    }
    children.hidden = !children.hidden;
    twisty.classList.toggle("open", !children.hidden);
    if (!children.hidden && !children.dataset.loaded) {
      await loadDbChildren(connId, db, children, n);
    }
    } finally {
      n.classList.remove("loading");
    }
  };

  wrap.append(n, children);
  return wrap;
}

/**
 * A database's children, grouped by kind.
 *
 * Tables and views were previously one flat list distinguished only by icon,
 * and routines were not shown at all. Grouping makes the separation structural
 * rather than a matter of noticing an emoji — and it is where procedures and
 * functions can live without being mistaken for tables.
 *
 * Tables open automatically: it is the common case and should not cost a click.
 */
async function loadDbChildren(
  connId: string,
  db: string,
  host: HTMLElement,
  dbNode: HTMLElement,
) {
  dbNode.classList.add("loading");
  try {
    // The dictionary's marks come with the table list rather than after it:
    // the nodes are built synchronously below and read the marks from memory.
    // A failure here costs the dots, never the tree.
    const [tables, routines] = await Promise.all([
      api.listTables(connId, db),
      // A server that will not report routines (no privilege, an old version)
      // must not stop the tables from appearing.
      api.listRoutines(connId, db).catch(() => [] as RoutineRef[]),
    ]);

    const marks = await api.dictionaryMarks(connId, db).catch(() => null);
    if (marks) dictMarks = { key: `${connId}\u0000${db}`, tables: marks.tables };

    const baseTables = tables.filter((t) => !t.kind.toUpperCase().includes("VIEW"));
    const views = tables.filter((t) => t.kind.toUpperCase().includes("VIEW"));
    const procs = routines.filter((r) => r.kind === "procedure");
    const funcs = routines.filter((r) => r.kind === "function");

    host.replaceChildren(
      buildGroup(db, "Tables", "relation", "table", baseTables.length, () =>
        baseTables.map((t) => buildTableNode(connId, db, t)),
      { open: true }),
      buildGroup(db, "Views", "relation", "view", views.length, () =>
        views.map((t) => buildTableNode(connId, db, t))),
      buildGroup(db, "Procedures", "routine", "procedure", procs.length, () =>
        procs.map((r) => buildRoutineNode(connId, db, r))),
      buildGroup(db, "Functions", "routine", "function", funcs.length, () =>
        funcs.map((r) => buildRoutineNode(connId, db, r))),
    );
    host.dataset.loaded = "1";

    // What this database turned out to contain, for the filter: a group nobody
    // has expanded has no nodes to search, and these lists cost nothing — the
    // two calls above fetched them to label the groups.
    groupNames.set(`${connId}\u0000${db}`, {
      Tables: baseTables.map((t) => t.name),
      Views: views.map((t) => t.name),
      Procedures: procs.map((r) => r.name),
      Functions: funcs.map((r) => r.name),
    });

    // Seed autocomplete with table names immediately; columns fill in lazily.
    const slot = dbSlot(db);
    for (const t of tables) slot[t.name] ??= [];
    pushSchema(activeDb);
    refreshLint(view);
  } catch (err) {
    host.replaceChildren(Object.assign(document.createElement("div"), {
      className: "empty", textContent: String(err),
    }));
  } finally {
    dbNode.classList.remove("loading");
  }
}

/** A collapsible "Tables (12)" style grouping. Empty groups are not rendered. */
function buildGroup(
  db: string,
  label: string,
  kind: "relation" | "routine",
  iconName: IconName,
  count: number,
  build: () => HTMLElement[],
  opts?: { open?: boolean },
): HTMLElement {
  const wrap = document.createElement("div");
  if (count === 0) return wrap;

  const { n, twisty } = node("group", `${label} (${count})`, "\u25b8", iconName);
  // For the filter: which database and which group, so a group nobody has
  // expanded can still be searched (Stage 29.2). `kind` says whether its names
  // have columns — a routine's parameters are not in the prefetch.
  n.dataset.db = db;
  n.dataset.group = label;
  n.dataset.groupKind = kind;
  const children = document.createElement("div");
  children.className = "children";
  children.hidden = true;

  const toggle = () => {
    children.hidden = !children.hidden;
    twisty.classList.toggle("open", !children.hidden);
    if (!children.hidden && !children.dataset.loaded) {
      children.replaceChildren(...build());
      children.dataset.loaded = "1";
    }
  };
  n.onclick = (e) => {
    e.stopPropagation();
    toggle();
  };

  wrap.append(n, children);
  if (opts?.open) toggle();
  return wrap;
}

/**
 * What the engine behind a connection can do.
 *
 * Falls back to "everything" only when the connection is not live, which is the
 * one case where no menu is reachable anyway. Every caller branches on a
 * capability rather than on `engine` — a name check has to be revisited for
 * each new engine, and one will be missed.
 */
function capsFor(connId: string): Capabilities | null {
  return conns?.get(connId)?.capabilities ?? null;
}

/** Does this connection accept statements that change data or schema? */
function allowsWrites(connId: string): boolean {
  // Unknown means "not yet connected"; offering the item is harmless there and
  // hiding it would make a reconnect look like a lost feature.
  return capsFor(connId)?.writes ?? true;
}

/**
 * What the dictionary describes, for the database the tree is showing.
 *
 * **One lookup for the whole tree.** Nodes are built synchronously and there
 * are hundreds of them, so this is fetched when a database is opened and read
 * from memory per row — not asked per node.
 *
 * Keyed lower-case on both sides: MySQL folds table names on some platforms
 * and people type them however they like (Stage 25 §3.5).
 */
let dictMarks: { key: string; tables: Record<string, string[]> } = { key: "", tables: {} };

/**
 * Re-read the marks and repaint the tree.
 *
 * Called after a dictionary is saved: the dots say what the *file* describes,
 * so they are stale the moment it changes and nothing else would notice.
 */
async function refreshDictMarks() {
  const [connId, db] = dictMarks.key.split("\u0000");
  if (!connId || !db) return;
  const marks = await api.dictionaryMarks(connId, db).catch(() => null);
  if (!marks) return;
  dictMarks = { key: dictMarks.key, tables: marks.tables };

  // In place, node by node: the tree's expanded state is the user's and a
  // rebuild would throw it away.
  for (const dot of els.tree.querySelectorAll<HTMLElement>(".dict-dot[data-dict-key]")) {
    const key = dot.dataset.dictKey ?? "";
    const dotIdx = key.indexOf(".");
    const described =
      dotIdx === -1
        ? key in marks.tables
        : (marks.tables[key.slice(0, dotIdx)] ?? []).includes(key.slice(dotIdx + 1));
    paintDictDot(dot, described);
  }
}

/**
 * The dot that says "the dictionary has something to say about this".
 *
 * **Presence and absence, not two colours.** An empty slot of the same width
 * keeps the names in one column, so a glance down the tree reads as a list of
 * what the assistant knows rather than as decoration — and it works for
 * anybody who cannot tell the colours apart.
 */
function dictDot(described: boolean, what: string, key: string): HTMLElement {
  const dot = document.createElement("span");
  // The key is what lets a save repaint the dots **in place**. Rebuilding the
  // tree would collapse everything the user had expanded, which is a high
  // price for a dot.
  dot.dataset.dictKey = key.toLowerCase();
  dot.dataset.dictWhat = what;
  paintDictDot(dot, described);
  return dot;
}

function paintDictDot(dot: HTMLElement, described: boolean) {
  dot.className = described ? "dict-dot on" : "dict-dot";
  dot.title = described
    ? `The AI dictionary describes this ${dot.dataset.dictWhat}`
    : "";
}

/** Does the dictionary describe this table, in the database on screen? */
function describesTable(connId: string, db: string, table: string): boolean {
  if (dictMarks.key !== `${connId}\u0000${db}`) return false;
  return table.toLowerCase() in dictMarks.tables;
}

function describesColumn(connId: string, db: string, table: string, column: string): boolean {
  if (dictMarks.key !== `${connId}\u0000${db}`) return false;
  return (dictMarks.tables[table.toLowerCase()] ?? []).includes(column.toLowerCase());
}

function buildTableNode(connId: string, db: string, t: TableRef): HTMLElement {
  const wrap = document.createElement("div");
  const isView = t.kind.toUpperCase().includes("VIEW");
  const { n, twisty, label } = node("table", t.name, "\u25b8", isView ? "view" : "table");
  n.dataset.db = db;
  n.dataset.table = t.name;
  // Before the label, after the icon: the dots then line up into a column.
  label.before(
    dictDot(describesTable(connId, db, t.name), isView ? "view" : "table", t.name),
  );
  const children = document.createElement("div");
  children.className = "children";
  children.hidden = true;

  const expand = async () => {
    children.hidden = !children.hidden;
    twisty.classList.toggle("open", !children.hidden);
    if (!children.hidden && !children.dataset.loaded) {
      n.classList.add("loading");
      try {
        const cols = await api.listColumns(connId, db, t.name);
        children.replaceChildren(...cols.map((c) => buildColumnNode(connId, db, t.name, c)));
        children.dataset.loaded = "1";
        dbSlot(db)[t.name] = cols.map((c) => c.name);
        pushSchema(activeDb);
        refreshLint(view);
      } catch (err) {
        children.replaceChildren(Object.assign(document.createElement("div"), {
          className: "empty", textContent: String(err),
        }));
      } finally {
        n.classList.remove("loading");
      }
    }
  };

  const browse = () =>
    void showGenerated(
      t.name,
      () => api.generateSelect(connId, db, t.name, browseLimit),
      // The one place the source table is known for certain, which is what lets
      // an exported CREATE TABLE be the server's own rather than a guess.
      { connectionId: connId, db, table: t.name },
    );

  // Single click expands, double click browses. The label used to insert the
  // table name on a plain click, which cannot coexist with a double-click
  // action — that action now lives in the context menu, where it is also
  // easier to find than "click the text but not the row".
  clickOrDouble(n, () => void expand(), browse);
  clickOrDouble(label, () => void expand(), browse);

  n.oncontextmenu = (e) =>
    contextMenu(e, [
      { label: `${isView ? "View" : "Table"} ${t.name}`, run: () => {}, heading: true },
      { label: `Select first ${browseLimit} rows`, run: browse },
      { label: "Insert name at cursor", run: () => insertAtCursor(view, t.name) },
      {
        label: describesTable(connId, db, t.name)
          ? "Edit the dictionary note…"
          : "Describe for the assistant…",
        run: () => void describeInDictionary(connId, t.name, null),
      },
      {
        // A view's definition is the only place its query lives, so this is
        // what "what does this actually select?" costs. Tables get the same
        // entry: it is the same command, and `SHOW CREATE TABLE` is the exact
        // answer to keys, defaults and collation that the tree cannot show.
        label: "Examine definition\u2026",
        run: () => void showGenerated(t.name, () => api.tableDdl(connId, db, t.name)),
      },
      // Offered only where the engine accepts writes. A read-only engine would
      // refuse it, and a menu item whose only outcome is an error is worse than
      // no menu item.
      ...(allowsWrites(connId)
        ? [
            {
              label: isView ? "Drop view…" : "Drop table…",
              danger: true,
              run: () =>
                void showGenerated(`drop ${t.name}`, () =>
                  api.generateDrop({ type: isView ? "view" : "table", db, name: t.name })),
            },
          ]
        : []),
    ]);

  wrap.append(n, children);
  return wrap;
}

function buildColumnNode(
  connId: string,
  db: string,
  table: string,
  c: ColumnInfo,
): HTMLElement {
  // The icon slot carries the *type* now, so a table can be read at a glance —
  // which of these is a number, which is text, which is a document. The key
  // moved to the meta side rather than losing to it: a primary key is also a
  // column of some type, and only one of the two can be the icon.
  const { n: cn, label: cl } = node("column", c.name, "", columnIcon(c.dataType));
  cl.before(
    dictDot(describesColumn(connId, db, table, c.name), "column", `${table}.${c.name}`),
  );
  const meta = document.createElement("span");
  meta.className = "meta";
  if (c.key === "PRI") {
    cn.classList.add("pk");
    const k = icon("key");
    k.classList.add("key-mark");
    meta.append(k);
  }
  meta.append(c.dataType + (c.nullable ? "" : " \u00b7"));
  cn.append(meta);
  // No double-click action on a column, so a plain click can still insert the
  // name — the fastest way to build a select list while writing.
  cn.onclick = (e) => {
    e.stopPropagation();
    insertAtCursor(view, c.name);
  };
  cn.oncontextmenu = (e) =>
    contextMenu(e, [
      { label: `Column ${table}.${c.name}`, run: () => {}, heading: true },
      { label: "Insert name at cursor", run: () => insertAtCursor(view, c.name) },
      {
        label: describesColumn(connId, db, table, c.name)
          ? "Edit the dictionary note…"
          : "Describe for the assistant…",
        run: () => void describeInDictionary(connId, table, c.name),
      },
      ...(allowsWrites(connId)
        ? [
            {
              label: "Drop column…",
              danger: true,
              run: () =>
                void showGenerated(`drop ${c.name}`, () =>
                  api.generateDrop({ type: "column", db, table, name: c.name })),
            },
          ]
        : []),
    ]);
  return cn;
}

function buildRoutineNode(connId: string, db: string, r: RoutineRef): HTMLElement {
  const isFn = r.kind === "function";
  const { n } = node("routine", r.name, "", isFn ? "function" : "procedure");

  const meta = document.createElement("span");
  meta.className = "meta";
  // The signature at a glance: a routine you cannot call without opening
  // something else is barely listed at all.
  const args = r.params.map((p) => p.name).join(", ");
  meta.textContent = isFn ? `(${args}) \u2192 ${r.returns ?? "?"}` : `(${args})`;
  n.append(meta);

  const append = () => void appendGenerated(() => api.generateCall(connId, db, r.name));

  // Double click appends the call to the tab in progress, as asked: calling a
  // routine is usually a step inside a script, not a fresh task the way
  // browsing a table is.
  n.ondblclick = (e) => {
    e.stopPropagation();
    e.preventDefault();
    append();
  };

  n.oncontextmenu = (e) =>
    contextMenu(e, [
      { label: `${isFn ? "Function" : "Procedure"} ${r.name}`, run: () => {}, heading: true },
      { label: "Append call to this tab", run: append },
      {
        label: "Examine definition\u2026",
        run: () =>
          void showGenerated(r.name, () => api.routineDdl(connId, db, r.name, r.kind)),
      },
      ...(allowsWrites(connId)
        ? [
            {
              label: `Drop ${isFn ? "function" : "procedure"}\u2026`,
              danger: true,
              run: () =>
                void showGenerated(`drop ${r.name}`, () =>
                  api.generateDrop({ type: "routine", db, name: r.name, kind: r.kind })),
            },
          ]
        : []),
    ]);

  return n;
}

// ------------------------------------------------------------------- export

/**
 * The table the active tab's results came from, when they came from one.
 *
 * Set only by the schema tree's browse action, which is the one place we *know*
 * the answer. Guessing it by parsing the SQL would be wrong for a join and would
 * make an exported `CREATE TABLE` claim a fidelity it does not have.
 */
const exportSourceOf = (): SourceTable | null => tabs.active()?.sourceTable ?? null;

/** "3 rows", "2 columns", "3 rows × 2 columns" — or nothing when all is selected. */
function describeSelection(): string {
  const { rows, cols } = results.selectionCounts();
  const parts: string[] = [];
  if (rows) parts.push(`${rows} row${rows === 1 ? "" : "s"}`);
  if (cols) parts.push(`${cols} column${cols === 1 ? "" : "s"}`);
  return parts.join(" \u00d7 ");
}

/**
 * Report what a copy or export did **without destroying the result**.
 *
 * `results.setMessage` replaces the grid — right for "no results yet" and an
 * error, catastrophic for "Copied 2 rows": copying your results used to delete
 * them from the screen and disable the button, so you could not copy twice
 * without re-running the query. Found by a UI test that had been passing,
 * because it asserted the clipboard and never looked at what was left behind.
 */
function showNote(text: string) {
  els.resultNote.textContent = text;
  // No `title`. It was there because the note shared a row with the status
  // chips and four buttons and was ellipsised after a few characters, so the
  // tooltip was the only way to read it. It has its own row now and wraps, and
  // a tooltip repeating text already on screen is noise.
  els.resultNote.hidden = !text;
}

function refreshExportBar() {
  const data = results.selectedData();
  const has = data !== null;
  els.btnCopy.disabled = !has;
  els.btnCopyMore.disabled = !has;
  els.btnCopyHead.disabled = !has;
  els.btnExport.disabled = !has;
  const what = describeSelection();
  // Into the label span, not the button. `btnCopy.textContent = ...` deleted
  // every child the button had — which cost nothing while it held one word,
  // and silently removed the glyph the moment it had one. The same mistake
  // `paintRunMode` was making; see `setIcon` there.
  const copyLabel = els.btnCopy.querySelector<HTMLElement>(".btn-label");
  if (copyLabel) copyLabel.textContent = what ? `Copy ${what}` : "Copy";
  els.btnCopy.title = what
    ? `Copy the selected ${what}, without headers (Ctrl+C)`
    : "Copy every row and column, without headers (Ctrl+C)";
  els.btnCopyHead.title = what
    ? `Copy the selected ${what} with headers (Ctrl+Shift+C)`
    : "Copy every row and column with headers (Ctrl+Shift+C)";

  // Driven by whether the *tab* is holding anything, not by the selection:
  // an errored run has no selectable data and is still something to dismiss.
  const tab = tabs?.active();
  els.btnCloseResults.disabled = !tab || (!tab.result && !tab.error);

  // One hook for "what the pane shows has changed", so the header cannot drift
  // from the bar underneath it.
  paintResultsHead();
}

async function copySelection(headers: boolean) {
  const data = results.selectedData();
  if (!data) return;
  try {
    const text = await api.clipboardText(
      { columns: data.columns, rows: data.rows, truncated: data.truncated },
      { ...defaultCsvOptions(), delimiter: "\t", headers, bom: false, crlf: false },
    );
    const how = await copyText(text);
    const what = describeSelection();
    const scope = what
      ? `the selected ${what}`
      : `all ${data.rows.length} row(s) \u00d7 ${data.columns.length} column(s)`;
    showNote(
      `Copied ${scope}${headers ? " with headers" : ""}.` +
        (data.truncated ? " The result was truncated, so this is not the whole query." : "") +
        (how === "exec-command" ? " (via the legacy clipboard path)" : ""),
    );
  } catch (err) {
    // Never a silent no-op — that is the whole lesson of the delete button.
    showNote(String(err));
  }
}

// Plain copy carries no headers. Pasting into another query, a spreadsheet
// column or a chat message is the common case, and a stray header row there is
// something you have to notice and delete. Headers are the deliberate act.
els.btnCopy.onclick = () => void copySelection(false);
els.btnCopyHead.onclick = () => {
  // Using a menu item closes the menu, which is what every menu does.
  setMenuOpen(els.btnCopyMore, els.copyPop, false);
  void copySelection(true);
};
els.btnExport.onclick = () => openExportDialog();

function openExportDialog() {
  const data = results.selectedData();
  if (!data) return;

  els.exportError.hidden = true;
  const sql = results.activeStatementSql();
  const what = describeSelection();
  els.exportScopeNote.textContent =
    (what ? `Selected: ${what}. ` : "") +
    `${data.rows.length} row(s), ${data.columns.length} column(s) will be written.` +
    (data.truncated
      ? ` This result was cut off at ${data.rows.length} rows — "re-run the query" fetches the rest.`
      : "");

  // The unbounded path re-executes the statement, so it is only offered when
  // that can be done safely. Disabling it with a reason beats offering it and
  // being wrong once.
  //
  // The engine gets a say. `streamingExport` has existed on `Capabilities`
  // since Stage 11 and was read by nothing, so a cluster — which has no
  // streaming path at all — was offered this and taken down a MySQL-only road.
  // A declared capability that nobody consults is decoration.
  const canStream = conns.active()?.capabilities?.streamingExport ?? true;

  // **A selection is not a reason to refuse this.** The re-run path calls
  // `exportRerun` with the statement and never reads `data`, so "every row"
  // is unambiguous whatever happens to be selected \u2014 asking for all of it is
  // an instruction, not a contradiction. That check was guarding a path that
  // does not consult the thing it was guarding, and it was the one refusal a
  // person could provoke by clicking a cell, which is the natural thing to do
  // before reaching for Export.
  const rerunOk = sql !== null && canStream;
  const refusal = canStream
    ? sql === null
      ? "This result did not come from a statement that can be re-run, so only the rows already fetched can be written."
      : ""
    : "This engine cannot stream a whole result, so only the rows already fetched can be written.";

  const allOption = els.exportScope.options[1];
  allOption.disabled = !rerunOk;
  // The reason is said **outside** the dropdown. Written into the option's own
  // label it only existed while the popup was open, and WebKitGTK greys a
  // disabled row so faintly that the option looks ordinary \u2014 so the click did
  // nothing and nothing on screen accounted for it.
  els.exportScopeRefusal.textContent = refusal;
  els.exportScopeRefusal.hidden = refusal === "";

  if (!rerunOk) els.exportScope.value = "shown";
  else if (data.truncated) els.exportScope.value = "all";

  const source = exportSourceOf();
  els.sqlTable.value = source?.table ?? "exported_rows";
  els.sqlCreateNote.textContent = source
    ? "Uses the server's own CREATE TABLE for this table, so it is exact."
    : "These rows are not from a single table, so the schema is derived from the result columns: types are widened, and there are no keys or defaults.";

  // Seeded from the setting every time, not only once: changing the default
  // in Settings and then exporting must use the new number, and the field is
  // still free to be overridden for this one export.
  els.sqlBatch.value = String(settings.insertBatch);

  // Stage 37. The sets control only exists when there is more than one set,
  // and it always opens on "just this one": exporting ten files is a thing to
  // ask for, never a thing to inherit from the last export.
  const sets = results.allSets();
  els.exportSetsRow.hidden = sets.length < 2;
  els.exportSets.options[1].textContent = `All ${sets.length}, one file each`;
  els.exportSets.value = "one";
  syncExportSets();

  syncExportFormat();
  els.exportDialog.showModal();
}

/** Whether the dialog is currently asking for every set. */
function exportingAllSets(): boolean {
  return !els.exportSetsRow.hidden && els.exportSets.value === "all";
}

/**
 * What exporting every set is about to do.
 *
 * The file count is the obvious half. The statement count is the half worth
 * stating: "every row" for ten sets is ten more round trips to a server
 * somebody else may also be using, and that is a thing to agree to rather than
 * to discover afterwards (D2).
 */
function syncExportSets() {
  if (!exportingAllSets()) {
    els.exportSetsNote.hidden = true;
    return;
  }
  const n = results.allSets().length;
  els.exportSetsNote.textContent =
    `${n} file${n === 1 ? "" : "s"}, one per result set, into a folder you choose.` +
    (els.exportScope.value === "all"
      ? ` Every row of each: ${n} statements will be re-run against the server.`
      : "");
  els.exportSetsNote.hidden = false;
}

function syncExportFormat() {
  const csv = els.exportFormat.value === "csv";
  els.exportCsvOpts.hidden = !csv;
  els.exportSqlOpts.hidden = csv;
}
els.exportFormat.onchange = syncExportFormat;
els.exportSets.onchange = syncExportSets;
// The row scope changes what the all-sets note has to say, so it is read
// by both. Previously nothing was listening to this one at all.
els.exportScope.onchange = syncExportSets;
els.exportCancel.onclick = () => els.exportDialog.close();

function csvOptionsFromForm(): CsvOptions {
  return {
    delimiter: els.csvDelim.value || ",",
    crlf: els.csvCrlf.checked,
    bom: els.csvBom.checked,
    headers: els.csvHeaders.checked,
    nullAs: els.csvNull.value,
    formulaGuard: els.csvGuard.checked,
  };
}

function insertOptionsFromForm(): InsertOptions {
  return {
    table: els.sqlTable.value.trim() || "exported_rows",
    db: exportSourceOf()?.db ?? null,
    createTable: els.sqlCreate.checked,
    batchSize: Math.max(1, Number(els.sqlBatch.value) || settings.insertBatch),
  };
}

/**
 * The Export button's two states, in one place.
 *
 * **Restoring it at each exit is what broke it.** Three paths leave an export
 * — it worked, the save dialog was cancelled, the backend refused — and two
 * of them put the button back. The successful one did not, which is invisible
 * at the time because the dialog closes over it, and waits until the next
 * export: a permanently disabled button still reading "Exporting…".
 *
 * So the restore is in a `finally` and the two states live here, the way the
 * connect dialog has done it since Stage 2. A button restored by hand is one
 * exit path away from being wrong, and the exit easiest to forget is the one
 * where nothing went wrong.
 */
function exportBusy(busy: boolean) {
  els.exportOk.disabled = busy;
  els.exportOk.textContent = busy ? "Exporting…" : "Export";
}

els.exportForm.addEventListener("submit", async (e) => {
  e.preventDefault();
  const data = results.selectedData();
  if (!data) return;

  const format = els.exportFormat.value as ExportFormat;
  const all = els.exportScope.value === "all";
  const csv = csvOptionsFromForm();
  const inserts = insertOptionsFromForm();
  const name = `${inserts.table}.${format === "csv" ? "csv" : "sql"}`;

  exportBusy(true);
  try {
    // Every set is a different destination flow — a folder, settled before
    // anything is written — so it branches here rather than threading a flag
    // through the single-file path. The `return` is inside the `try`, so the
    // `finally` still restores the button and a throw still reaches the catch.
    if (exportingAllSets()) {
      await exportAllSets(format, all, { csv, inserts });
      return;
    }

    const outcome = all
      ? await api.exportRerun(
          activeTab().id,
          results.activeStatementSql() ?? "",
          format,
          { csv, inserts },
          name,
        )
      : format === "csv"
        ? await api.exportCsv(
            { columns: data.columns, rows: data.rows, truncated: data.truncated },
            csv,
            name,
          )
        : await api.exportInserts(
            { columns: data.columns, rows: data.rows, truncated: data.truncated },
            inserts,
            exportSourceOf(),
            name,
          );

    // null means the user cancelled the save dialog, which is not a failure
    // and must not be reported as one.
    if (outcome) {
      showNote(describeExport(outcome, all));
      els.exportDialog.close();
    }
  } catch (err) {
    // Keeps the dialog open with its values, so a refusal can be corrected
    // rather than re-entered.
    els.exportError.textContent = String(err);
    els.exportError.hidden = false;
  } finally {
    exportBusy(false);
  }
});

/**
 * Export every result set in the run, one file each (Stage 37).
 *
 * The destination is settled first and separately, for the reason
 * `export_destination` was split out in Stage 22: a folder picker never asks
 * about overwriting, so the names that already exist come back with the folder
 * and the question is the app's own `choose()` rather than a native box the UI
 * tests cannot reach. Nothing is written until it is answered.
 */
async function exportAllSets(
  format: ExportFormat,
  everyRow: boolean,
  options: { csv: CsvOptions; inserts: InsertOptions },
) {
  const sets = results.allSets();
  const base = options.inserts.table;

  const dest = await api.exportSetsDestination(
    base,
    sets.map((s) => s.label),
    format,
  );
  // Dismissed. Not a failure, and not something to report as one.
  if (!dest) return;
  if (dest.existing.length && !(await confirmOverwrite(dest.folder, dest.existing))) return;

  const outcome = everyRow
    ? await api.exportRerunSets(
        activeTab().id,
        dest.folder,
        sets.map((s) => ({ label: s.label, sql: s.sql })),
        format,
        options,
        base,
      )
    : await api.exportSets(
        dest.folder,
        sets.map((s) => ({
          label: s.label,
          result: { columns: s.columns, rows: s.rows, truncated: s.truncated },
        })),
        format,
        options,
        base,
      );

  // A file that failed keeps the dialog open, where the report sits beside the
  // settings that produced it. Closing over a partial export and putting the
  // bad news in a note that fades is how you end up with eight files and no
  // memory of which two are missing.
  if (outcome.files.some((f) => f.error)) {
    els.exportError.textContent = describeAllSets(outcome);
    els.exportError.hidden = false;
    return;
  }
  showNote(describeAllSets(outcome));
  els.exportDialog.close();
}

/** What landed, where, and what did not. */
function describeAllSets(o: import("./api").AllSetsOutcome): string {
  const ok = o.files.filter((f) => !f.error);
  const bad = o.files.filter((f) => f.error);
  const rows = ok.reduce((n, f) => n + f.rowsWritten, 0);

  const lines = [
    `${ok.length} file${ok.length === 1 ? "" : "s"} written to ${o.folder} — ` +
      `${rows} row(s) in all.`,
  ];
  if (bad.length) {
    // Named, not counted. "2 failed" in a folder of ten is not something
    // anybody can act on.
    lines.push(`${bad.length} could not be written:`);
    lines.push(...bad.map((f) => `  ${f.name} — ${f.error}`));
  }
  if (ok.some((f) => f.truncatedSource)) {
    lines.push(
      "Some of these sets had already been cut short by the row ceiling, so " +
        "those files hold what was on screen rather than the whole query.",
    );
  }
  lines.push(...o.warnings);
  return lines.join("\n");
}

/**
 * Say what actually landed in the file.
 *
 * A truncated source is stated outright: writing 5000 rows and letting it look
 * like the whole table is the same silent-wrong-answer failure as Stage 0's
 * empty schema tree.
 */
function describeExport(o: ExportOutcome, wasRerun: boolean): string {
  const size = o.bytesWritten > 1024 * 1024
    ? `${(o.bytesWritten / 1024 / 1024).toFixed(1)} MB`
    : `${Math.max(1, Math.round(o.bytesWritten / 1024))} KB`;
  const parts = [`Exported ${o.rowsWritten} row(s), ${size}, to ${o.path}.`];
  if (o.truncatedSource) {
    parts.push(
      "These were the rows on screen, and the result had already been cut off — " +
        "the query has more. Use \u201cre-run the query\u201d to export all of them.",
    );
  } else if (wasRerun) {
    parts.push("The query was re-run with no row limit, so this is every row.");
  }
  parts.push(...o.warnings);
  return parts.join(" ");
}

// Grid keyboard: Ctrl+C copies the selection, Ctrl+A selects every column.
// Scoped to the grid so neither shadows the editor's own Ctrl+C / Ctrl+A —
// which is why the grid carries a tabindex and can hold focus at all.
$("grid").addEventListener("keydown", (e) => {
  const ev = e as KeyboardEvent;
  if (!(ev.ctrlKey || ev.metaKey)) return;
  if (ev.key === "c" || ev.key === "C") {
    ev.preventDefault();
    // Ctrl+C plain, Ctrl+Shift+C with headers.
    void copySelection(ev.shiftKey);
  } else if (ev.key === "a" || ev.key === "A") {
    ev.preventDefault();
    results.selectAll();
  }
});
$("grid").addEventListener("keydown", (e) => {
  if ((e as KeyboardEvent).key === "Escape") results.clearSelection();
});

// ---------------------------------------------------------------- execution

/**
 * Render whatever this tab should currently be showing.
 *
 * Busy is checked FIRST and deliberately. A running tab must not display the
 * result of its previous run: switching away and back would otherwise show
 * stale rows with no hint they are stale, while the real query is still in
 * flight. The running state belongs to the tab, not to whichever tab happened
 * to be focused when the run started.
 */
function showResults(tab: ScriptTab) {
  // A note describes what was done to the *previous* result, so it goes when
  // that result does.
  showNote("");
  // Every early return below ends in "no exportable data", so the bar is
  // refreshed on the way out rather than at each one.
  try {
    showResultsInner(tab);
  } finally {
    refreshExportBar();
    paintResultsHead();
  }
}

/**
 * Sequence: the log, or a sentence saying there is none.
 *
 * `scrollTop` comes back off the tab, as the grid's does — a repaint is what
 * every run and every tab switch causes, and a list that jumped to the top
 * each time would be unreadable while a script was being iterated on.
 */
function showSequence(tab: ScriptTab) {
  // Nothing has run: a sentence is the whole answer. A filter over an empty log
  // and a footer counting to zero would both be controls for a thing that is
  // not there.
  const empty = tab.sequence.runs.length === 0;
  els.seqFilters.hidden = empty;
  els.seqFoot.hidden = empty;
  // Painted whether or not it is on screen. A hidden control whose state
  // disagrees with the tab is a control that is wrong the moment it is shown.
  for (const [el, filter] of SEQ_FILTERS) {
    el.setAttribute("aria-pressed", String(tab.seqFilter === filter));
  }
  // Empty **and** idle. A first run in flight has a line of its own to show,
  // and "nothing has run in this tab yet" would be false while it ran.
  if (empty && !tab.busy) {
    sequenceView.setMessage(
      connected
        ? "Nothing has run in this tab yet. Ctrl+Enter runs the statement under the cursor."
        : "Not connected.",
    );
    return;
  }
  if (!empty) paintSequenceFoot(tab);
  sequenceView.show({
    running: tab.busy ? (tab.runningWhat ?? "Run") : null,
    log: tab.sequence,
    filter: tab.seqFilter,
    resultTabOf: (runIndex, entry) => resultTabOf(tab, runIndex, entry),
    onGoToResult: (i) => {
      tab.activeResultIndex = i;
      setOutputView(tab, "results");
    },
    onReveal: (run, entry) => revealSequenceEntry(run, entry),
    scrollTop: tab.seqScrollTop,
    onScrolled: (top) => { tab.seqScrollTop = top; },
  });
}

/**
 * The filter's state, what the log holds, and how much of it is on screen.
 *
 * **The chips count the whole log.** They are its summary the way the result
 * bar is a result set's; a filter changes what you look through, not what the
 * tab did. How much is hidden is said once, beside the control that hid it.
 */
function paintSequenceFoot(tab: ScriptTab) {
  const t = totals(tab.sequence, tab.seqFilter);
  const chips: HTMLElement[] = [chip(`${t.statements} statement${t.statements === 1 ? "" : "s"}`)];
  if (t.changes > 0) {
    chips.push(chip(`${t.changes} changed ${t.rowsChanged} row${t.rowsChanged === 1 ? "" : "s"}`));
  }
  if (t.errors > 0) chips.push(chip(`${t.errors} error${t.errors === 1 ? "" : "s"}`, "chip warn"));
  // What the cap took, said where the totals are said. As a row at the end of
  // the list it would sit two thousand rows below anybody who wanted it.
  if (tab.sequence.droppedRuns > 0) {
    const runs = tab.sequence.droppedRuns;
    const gone = tab.sequence.droppedEntries;
    chips.push(
      chip(
        `${runs} earlier run${runs === 1 ? "" : "s"} dropped ` +
          `(${gone} statement${gone === 1 ? "" : "s"})`,
      ),
    );
  }
  els.seqChips.replaceChildren(...chips);

  els.seqScope.textContent =
    tab.seqFilter === "all"
      ? "This tab, since it opened"
      : `Showing ${t.shown} of ${t.statements}`;
}

function chip(text: string, cls = "chip"): HTMLElement {
  return elem("span", cls, text);
}

const SEQ_FILTERS: [HTMLButtonElement, SeqFilter][] = [
  [els.seqAll, "all"],
  [els.seqChanges, "changes"],
  [els.seqErrors, "errors"],
];

/**
 * Which result tab this entry's statement has, as a label and a statement index.
 *
 * **Only the newest run can have one.** A run is recorded at the moment its
 * `ScriptResult` becomes `tab.result`, and the next run replaces that — so
 * every older run's results are gone, and offering a link to one would send
 * you to somebody else's rows.
 *
 * The label counts result sets, which is what the strip holds since Stage
 * 29.1; the index is the statement, which is what selecting one takes. Matched
 * on the offsets, not the text: `SequenceEntry.sql` is collapsed to one line
 * for the row, so comparing it to the statement's own SQL would never match.
 * Within one run the offsets are unique by construction.
 */
function resultTabOf(
  tab: ScriptTab,
  runIndex: number,
  entry: SequenceEntry,
): { label: number; index: number } | null {
  if (runIndex !== 0) return null;
  const statements = tab.result?.statements;
  if (!statements) return null;
  let label = 0;
  for (let i = 0; i < statements.length; i++) {
    if (statements[i].outcome.type !== "rows") continue;
    label += 1;
    if (statements[i].start === entry.start && statements[i].end === entry.end) {
      return { label, index: i };
    }
  }
  return null;
}

/** The same reveal a result tab's double-click does, from a Sequence row. */
function revealSequenceEntry(run: SequenceRun, entry: SequenceEntry) {
  // A statement this app wrote was never in the buffer, so there is nothing to
  // select. Saying "no longer in this tab" there would be false in a way that
  // sends somebody looking through their own undo history for it.
  if (run.generated) {
    showNote(
      "The Chart view generated this statement \u2014 it was never in this tab. " +
        "Its full text is on the row's tooltip.",
    );
    return;
  }
  // The note, not the grid: Sequence's grid is not on screen, and printing the
  // answer there would mean leaving the log to read it. The row's own title
  // already carries the whole statement, so a line is enough here.
  revealSql(run.base, entry.start, entry.end, entry.fullSql, () =>
    showNote("That statement is no longer in this tab. Its full text is on the row's tooltip."),
  );
}

/**
 * Stage 29. Which surface is in front, and the view switch above it.
 *
 * A swap rather than two regions side by side: Results and Sequence hold
 * different things about the same run, and either one at half height is worse
 * than either one whole. The note under them stays in both — "that statement is
 * no longer in this tab" is as true of a Sequence row as of a result tab.
 */
function showSurface(tab: ScriptTab) {
  const seq = tab.outputView === "sequence";
  const diag = tab.outputView === "diagnosis";
  const chart = tab.outputView === "chart";
  const grid = !seq && !diag && !chart;
  // **The result-set strip stays up in Chart.** Which result set you are
  // looking at and which view you are looking at it in are different
  // questions, and the strip answers the first one for both — so a script that
  // returned three tables can be charted one table at a time without going
  // back to Results to choose.
  els.resultTabs.hidden = !grid && !(chart && !!tab.result);
  els.grid.hidden = !grid;
  els.resultBarRow.hidden = !grid;
  els.sequencePane.hidden = !seq;
  els.diagnosisPane.hidden = !diag;
  els.chartPane.hidden = !chart;
  paintViewSwitch(tab);
}

function showResultsInner(tab: ScriptTab) {
  showSurface(tab);
  if (tab.outputView === "sequence") {
    showSequence(tab);
    return;
  }
  if (tab.outputView === "diagnosis") {
    paintDiagnoses(els.diagnosisPane, tab.diagnoses, tab.diagnoseSkipped, diagnoseDeps);
    return;
  }
  if (tab.outputView === "chart") {
    showChart(tab);
    return;
  }
  if (tab.busy) {
    results.setMessage(
      tab.result
        ? "Running… the previous result is superseded."
        : "Running…",
    );
    return;
  }
  if (tab.error) {
    results.setMessage(tab.error);
    return;
  }
  if (!tab.result) {
    results.setMessage(
      connected ? "No results yet. Ctrl+Enter to run." : "Not connected.",
    );
    return;
  }
  results.show(gridOptions(tab, tab.result));
}

/**
 * Everything the grid needs for this tab.
 *
 * Shared with the Chart view, which keeps this view's result-set strip alive
 * above its own picture — one call site, so the two cannot drift about which
 * set is selected or what a click on a tab does.
 */
function gridOptions(tab: ScriptTab, result: ScriptResult): ResultsFor {
  return {
    result,
    activeIndex: tab.activeResultIndex,
    widths: tab.colWidths,
    scrollTop: tab.scrollTop,
    selection: tab.colSelection,
    onSelect: (i) => {
      tab.activeResultIndex = i;
      // In Chart the result set *is* the picture, so choosing another one has
      // to redraw it. In Results the grid has already drawn it itself.
      if (tab.outputView === "chart") showChart(tab);
    },
    onScrolled: (top) => { tab.scrollTop = top; },
    onSelectionChanged: () => refreshExportBar(),
    onCloseStatement: (i) => closeStatement(tab, i),
    onRevealStatement: (i) => revealStatement(tab, i),
    emptyHint: emptyRunHint(tab),
  };
}

/**
 * The Chart view: one picture of the result set the strip has selected.
 *
 * It draws from the rows already in the tab and asks the server nothing, so a
 * result whose connection has since gone away still charts.
 */
function showChart(tab: ScriptTab) {
  const onShowResults = () => setOutputView(tab, "results");
  // The pins are drawn whatever the live chart has to say: they are kept
  // findings about statements of their own, and a tab that is between runs — or
  // whose run failed — is exactly when somebody wants to look at them.
  paintPins(els.chartPins, tab.chartPins, {
    onRefresh: (id) => void refreshPin(tab, id),
    onRemove: (id) => {
      tab.chartPins = tab.chartPins.filter((p) => p.id !== id);
      // Removing the pin that stands in for the live chart gives the live
      // chart back, rather than leaving the view with nothing in it.
      if (tab.chart.pinnedAs === id) tab.chart.pinnedAs = null;
      showChart(tab);
    },
  });
  const say = (message: string) => {
    paintSource(els.chartSource, null);
    els.chartLive.hidden = false;
    paintChart(els.chartLive, null, { message, onShowResults });
  };

  // The same three sentences Results gives, so the two views never disagree
  // about whether there is anything to look at.
  if (tab.busy) {
    say(tab.result ? "Running\u2026 the previous result is superseded." : "Running\u2026");
    return;
  }
  if (tab.error) return say(tab.error);
  if (!tab.result) {
    return say(connected ? "No results yet. Ctrl+Enter to run." : "Not connected.");
  }

  // Keeps the strip above the chart current, and makes a click on one of its
  // tabs redraw the picture.
  results.show(gridOptions(tab, tab.result));
  const outcome = tab.result.statements[results.activeIndex()]?.outcome;
  if (outcome?.type !== "rows") {
    return say(
      "That statement returned no rows. A chart needs a result set \u2014 the run's " +
        "other statements are in Sequence.",
    );
  }
  const statement = tab.result.statements[results.activeIndex()];
  const caps = tab.connectionId ? capsFor(tab.connectionId) : null;
  const grouped = tab.chart.grouped;
  // Deferred rather than captured: the plan is worked out again on the click,
  // which costs one grouping of rows already in memory and saves drawing the
  // chart twice on every repaint just to know whether there is one to pin.
  const onPin = () => pinChart(tab, statement?.sql ?? "");

  /**
   * **The live chart is not drawn while a pin already is it.**
   *
   * Pinning used to leave the same picture on screen twice, one above the
   * other, with a Pin button still offering to make a third. A pin *is* this
   * chart; what pinning changes is which buttons it carries. The live slot
   * fills again the moment the configuration would draw something else — a
   * different measure, a different group-by, the other source — which is the
   * gesture that puts a new chart on top of the kept one.
   */
  const pinned = tab.chartPins.find((p) => p.id === tab.chart.pinnedAs) ?? null;
  els.chartLive.hidden = pinned !== null;
  if (pinned) {
    els.chartLive.replaceChildren();
    paintSource(
      els.chartSource,
      sourceStrip(
        tab,
        outcome,
        statement,
        caps,
        { by: pinned.by, measure: pinned.measure, of: pinned.of },
        pinned.plan.form,
      ),
    );
    return;
  }

  // The chart first, because what it decided is what the strip has to show.
  const plan = paintChart(
    els.chartLive,
    grouped
      ? { columns: grouped.columns, rows: grouped.rows, truncated: grouped.truncated }
      : { columns: outcome.columns, rows: outcome.rows, truncated: outcome.truncated },
    grouped
      ? {
          // From the answer rather than from the controls: the strip can be
          // changed after a grouping ran, and the chart must describe what it
          // is drawing, not what the next Ask would draw.
          by: grouped.by,
          of: grouped.of,
          measure: grouped.measure,
          form: tab.chart.form,
          preAggregated: true,
          onShowResults,
          onPin,
        }
      : {
          by: tab.chart.by,
          of: tab.chart.of,
          measure: tab.chart.measure,
          form: tab.chart.form,
          onShowResults,
          onPin,
        },
  );


  const showing =
    plan.form === "none"
      ? {
          by: tab.chart.by ?? outcome.columns[0]?.name ?? "",
          measure: tab.chart.measure ?? ("count" as const),
          of: tab.chart.of,
        }
      : { by: plan.by, measure: plan.measure, of: plan.of };

  paintSource(
    els.chartSource,
    sourceStrip(tab, outcome, statement, caps, showing, plan.form === "none" ? null : plan.form),
  );
}

/**
 * The strip's arguments, in one place.
 *
 * Both paths through `showChart` need it — the one that draws a live chart and
 * the one that does not because a pin already is it — and the only thing that
 * differs between them is what the controls should read.
 */
function sourceStrip(
  tab: ScriptTab,
  outcome: Outcome & { type: "rows" },
  statement: StatementResult | undefined,
  caps: Capabilities | null,
  showing: { by: string; measure: ChartMeasure; of: string | null },
  drawn: "donut" | "bars" | null,
): SourceStrip {
  // **The strip always offers the result's own columns**, even while a grouped
  // answer is on screen: what you can group by is a fact about the query that
  // ran, not about the two columns the server sent back from the last grouping.
  return {
    showing,
    drawn,
    columns: outcome.columns,
    state: tab.chart,
    canGroup: (caps?.derivedTables ?? false) && !!statement,
    cannotGroupWhy: caps?.derivedTables
      ? "This result did not come from a statement that can be re-run."
      : // Not named, deliberately. The gate is a capability, and a sentence that
        // said "Elasticsearch cannot" would be a claim about an engine where
        // what is true is a claim about a feature — the next engine without
        // derived tables would make it a lie without changing a line.
        "This engine cannot group a result after the fact: its SQL takes a " +
        "sub-select only where it can flatten it into one query. Write the " +
        "GROUP BY into the statement itself.",
    busy: tab.busy,
    onChange: () => {
      // A change to Group by or Measure describes the chart, not its source —
      // so the picture already on screen is redrawn, and a grouped answer that
      // no longer matches the controls is dropped rather than left to look as
      // though it answered the new question.
      tab.chart.grouped = null;
      // And the kept chart stops standing in for the live one, because the
      // live one is now a different chart. This is what puts a new picture on
      // top of the pinned one.
      tab.chart.pinnedAs = null;
      showChart(tab);
    },
    onAskServer: () => void askServerGrouped(tab, outcome, statement?.sql ?? "", showing),
    onTheseRows: () => {
      tab.chart.grouped = null;
      tab.chart.pinnedAs = null;
      showChart(tab);
    },
  };
}

/**
 * Keep the chart that is on screen, so another can be built beside it.
 *
 * A pin is a **snapshot with the means to refresh itself**: the plan it draws,
 * and the statement that produced the numbers behind it. Not the rows — those
 * belong to a result the next run will replace, and a chart needs none of them
 * to be redrawn.
 *
 * The statement is why a pin survives editing the query, which is the whole
 * point of pinning one: the second chart in a comparison is usually the first
 * query with something changed, so a pin that followed the tab's result would
 * disappear at exactly the moment it was wanted.
 */
function pinChart(tab: ScriptTab, statementSql: string) {
  const outcome = tab.result?.statements[results.activeIndex()]?.outcome;
  if (!outcome || outcome.type !== "rows") return;
  const grouped = tab.chart.grouped;
  const src = grouped
    ? { columns: grouped.columns, rows: grouped.rows, truncated: grouped.truncated }
    : { columns: outcome.columns, rows: outcome.rows, truncated: outcome.truncated };
  const opts = grouped
    ? {
        by: grouped.by,
        of: grouped.of,
        measure: grouped.measure,
        form: tab.chart.form,
        preAggregated: true,
      }
    : { by: tab.chart.by, of: tab.chart.of, measure: tab.chart.measure, form: tab.chart.form };
  const plan = planChart(src, opts);
  if (plan.form === "none") return;

  const sql = grouped ? grouped.sql : statementSql;
  if (!sql.trim()) return;

  // Newest first, which is also where the eye is: the pin just made is the one
  // being compared against the chart above it.
  tab.chartPins.unshift({
    id: `pin${++pinSeq}`,
    sql,
    preAggregated: !!grouped,
    // A grouped statement carries its own LIMIT; an ordinary one was run
    // through the app's auto-LIMIT, and a refresh has to reproduce the run
    // that made the chart rather than a different one.
    autoLimit: !grouped && els.autoLimit.checked,
    by: plan.by,
    of: plan.of,
    measure: plan.measure,
    // The shape that was *asked for*, not the one drawn: a refresh must make
    // the same request again, and get refused again for the same reason, or a
    // pin would quietly change shape the day its data crossed a threshold.
    form: tab.chart.form,
    plan,
    rows: src.rows.length,
    truncated: src.truncated,
    at: Date.now(),
    busy: false,
    error: null,
  });
  // The live chart is now this pin. `showChart` draws one or the other, never
  // both — see the note there.
  tab.chart.pinnedAs = tab.chartPins[0].id;
  showChart(tab);
}

let pinSeq = 0;

/**
 * Run a pin's own statement again and redraw it from the answer.
 *
 * **The chart does not change — only its numbers.** The group-by and the
 * measure are the pin's, not the strip's, which is what makes a refresh an
 * update rather than a new chart wearing an old one's place.
 */
async function refreshPin(tab: ScriptTab, id: string) {
  const pin = tab.chartPins.find((p) => p.id === id);
  if (!pin || pin.busy || !connected) return;
  pin.busy = true;
  pin.error = null;
  showChart(tab);
  try {
    const secs = Number(els.timeout.value) || 0;
    const res = await api.runScript(tab.id, pin.sql, pin.autoLimit, secs > 0 ? secs : null);
    // Logged like every other statement this app sends. `generated` only when
    // the statement really is ours: a pin of the rows in hand re-runs the
    // user's own SQL, which may still be in the buffer to reveal.
    pushRun(tab.sequence, runFrom("Chart refresh", 0, res, { generated: pin.preAggregated }));
    tab.seqScrollTop = 0;
    const out = res.statements[0]?.outcome;
    if (!out || out.type !== "rows") {
      pin.error =
        out?.type === "error" ? out.message : "That statement no longer returns a result set.";
      return;
    }
    const rows = pin.preAggregated && out.rows.length > GROUP_LIMIT
      ? out.rows.slice(0, GROUP_LIMIT)
      : out.rows;
    const plan = planChart(
      { columns: out.columns, rows, truncated: out.truncated },
      {
        by: pin.by,
        of: pin.of,
        measure: pin.measure,
        form: pin.form,
        preAggregated: pin.preAggregated,
      },
    );
    if (plan.form === "none") {
      // The columns moved under it. Said rather than swallowed, and the chart
      // it had is left alone — a pin that silently emptied would be worse than
      // one that says its query no longer answers the same question.
      pin.error = plan.why;
      return;
    }
    pin.plan = plan;
    pin.rows = rows.length;
    pin.truncated = pin.preAggregated ? out.rows.length > GROUP_LIMIT : out.truncated;
    pin.at = Date.now();
  } catch (e) {
    pin.error = String(e);
  } finally {
    pin.busy = false;
    if (isFocused(tab)) showChart(tab);
  }
}

/**
 * Ask the server for the proportions of the whole table.
 *
 * **Shown before it runs**, which is the rule this stage took on the moment it
 * started generating SQL — the same one `showGenerated` obeys for a `DROP`.
 * The answer is kept beside the result rather than in it, exactly as Stage 35
 * keeps a diagnosis: this is the Chart view's question, not the user's run, and
 * putting it in `tab.result` would replace the grid under them.
 */
async function askServerGrouped(
  tab: ScriptTab,
  outcome: Outcome,
  sql: string,
  // What the chart on screen is doing — which is what "group this properly"
  // has to mean. Taking it from `tab.chart` would send a count where the
  // picture beside the button is showing a sum nobody had to ask for.
  showing: { by: string; measure: ChartMeasure; of: string | null },
) {
  if (outcome.type !== "rows" || !sql.trim()) return;
  const by = showing.by || firstGroupable(outcome.columns);
  if (!by) return;
  const column = outcome.columns.find((c) => c.name === by);
  const measure = showing.measure;
  const of = measure === "count" ? null : showing.of;
  const generated = groupedSql({
    sql,
    by,
    of,
    measure,
    temporal: !!column && typeFamily(column.sqlType) === "temporal",
  });

  const body = document.createElement("div");
  const lead = document.createElement("p");
  lead.textContent =
    "This groups the whole table rather than the rows that came back. It is a " +
    "SELECT, and it runs without the auto-LIMIT, so the statement below is " +
    "exactly what will be sent.";
  const pre = document.createElement("pre");
  pre.className = "chart-sql";
  pre.textContent = generated;
  body.append(lead, pre);

  const pick = await choose("Run this?", body, [
    { value: "run", label: "Run", primary: true },
    { value: "tab", label: "Open in a tab" },
    { value: "cancel", label: "Cancel" },
  ]);
  if (pick === "tab") {
    tabs.create({ contents: generated, title: "grouped", sourceTable: null });
    view.focus();
    return;
  }
  if (pick !== "run") return;

  setBusy(tab, true);
  tab.runningWhat = "Chart grouping";
  if (isFocused(tab)) showResults(tab);
  try {
    // No auto-LIMIT: the statement carries its own, and rewriting a statement
    // the user has just approved would send something other than what they saw.
    const res = await api.runScript(tab.id, generated, false, null);
    // **Logged like any other run.** A statement went to the server; a log that
    // showed only the ones somebody typed would be a log you cannot trust to be
    // complete, which is the one thing Sequence is for. Marked `generated`, so
    // a click on the row says what it is rather than hunting the buffer for it.
    pushRun(tab.sequence, runFrom("Chart grouping", 0, res, { generated: true }));
    tab.seqScrollTop = 0;
    const out = res.statements[0]?.outcome;
    if (!out || out.type !== "rows") {
      showNote(out?.type === "error" ? out.message : "The grouping returned nothing.");
      return;
    }
    // One more row than asked for means there were more groups — the only way
    // to know, since this statement carries its own LIMIT rather than the
    // run's, so nothing else sets `truncated`.
    const more = out.rows.length > GROUP_LIMIT;
    tab.chart.grouped = {
      sql: generated,
      columns: out.columns,
      rows: more ? out.rows.slice(0, GROUP_LIMIT) : out.rows,
      truncated: more,
      by,
      of,
      measure,
    };
  } catch (e) {
    showNote(String(e));
  } finally {
    tab.runningWhat = null;
    setBusy(tab, false);
    if (isFocused(tab)) showResults(tab);
  }
}

/** The column the strip shows as chosen before anybody chooses one. */
function firstGroupable(columns: ColumnMeta[]): string | null {
  const named = columns.find((c) => {
    const f = typeFamily(c.sqlType);
    return f === "text" || f === "bool" || f === "temporal";
  });
  return (named ?? columns[0])?.name ?? null;
}

/**
 * What to say when a run returned no rows at all — and the way through to the
 * view that does have something.
 *
 * **Results stays in front.** A view that switched itself would make the count
 * on the header unreadable as a fact, and would take the pane away from
 * somebody who ran a migration script on purpose and wants to see it finish.
 * So it says what the run did instead, and offers the move rather than making
 * it.
 */
function emptyRunHint(tab: ScriptTab): { text: string; label: string; run: () => void } | null {
  const run = tab.sequence.runs[0];
  if (!run || returnedRows(run)) return null;
  const t = runTotals(run);
  const bits = [`${t.statements} statement${t.statements === 1 ? "" : "s"}`];
  if (t.changes > 0) {
    bits.push(`${t.changes} changed ${t.rowsChanged} row${t.rowsChanged === 1 ? "" : "s"}`);
  }
  if (t.errors > 0) bits.push(`${t.errors} error${t.errors === 1 ? "" : "s"}`);
  return {
    text: `No result sets in this run \u2014 ${bits.join(", ")}.`,
    label: "Show in Sequence",
    run: () => setOutputView(tab, "sequence"),
  };
}

/** Byte offset of a character position in the current buffer. */
function byteOffsetOf(pos: number): number {
  return new TextEncoder().encode(view.state.sliceDoc(0, pos)).length;
}

/**
 * Select, in the editor, the statement that produced result `index`.
 *
 * **The buffer may have moved on.** The offsets were true when the script ran,
 * and the text has been editable ever since, so they are checked rather than
 * trusted: if what sits there is no longer that statement, its text is searched
 * for instead, and if that fails nothing is selected and the status line says
 * so. Selecting the wrong lines and calling it the source would be worse than
 * selecting nothing.
 */
function revealStatement(tab: ScriptTab, index: number) {
  const statement = tab.result?.statements[index];
  if (!statement) return;
  revealSql(tab.resultBase, statement.start, statement.end, statement.sql, (sql) =>
    // Into the grid, as it has been since Stage 12: the statement's whole text
    // is the useful half of this answer, and the grid is the only surface here
    // with room to print it.
    results.setMessage(
      `The statement behind result ${index + 1} is no longer in this tab. ` +
        "It ran as:\n\n" +
        sql,
    ),
  );
}

/**
 * Select `sql`, which ran at `start`–`end` bytes past `base`.
 *
 * Shared with Sequence since Stage 29, which asks the same question of a log
 * entry. The failure goes through `showNote` rather than the grid: a Sequence
 * row's grid is not on screen, and the note under both views is.
 */
function revealSql(
  base: number,
  start: number,
  end: number,
  sql: string,
  fail: (sql: string) => void,
) {
  const doc = view.state.doc.toString();
  const toChar = makeByteToChar(doc);
  const from = toChar(base + start);
  const to = toChar(base + end);
  const found = doc.slice(from, to) === sql ? { from, to } : locate(doc, sql);
  if (!found) {
    fail(sql);
    return;
  }
  selectRange(view, found.from, found.to);
}


/** Where `needle` sits in `haystack`, if it sits there exactly once. */
function locate(haystack: string, needle: string): { from: number; to: number } | null {
  const at = haystack.indexOf(needle);
  // Ambiguous is as good as missing: two identical statements give no reason
  // to prefer one, and highlighting the wrong one would be a confident lie.
  if (at === -1 || haystack.indexOf(needle, at + 1) !== -1) return null;
  return { from: at, to: at + needle.length };
}

/**
 * Discard one statement's result from a multi-statement run.
 *
 * Removing it from the array is what actually frees the rows — the view holds a
 * reference to this same object, not a copy. Closing the last one is a
 * `clearResult`, because a `ScriptResult` with no statements would render as an
 * empty grid with a live export bar rather than as "no results".
 */
function closeStatement(tab: ScriptTab, index: number) {
  const result = tab.result;
  if (!result || index < 0 || index >= result.statements.length) return;

  result.statements.splice(index, 1);
  if (result.statements.length === 0) {
    clearResult(tab);
  } else {
    // Shift *before* clamping, or closing an earlier statement moves the
    // active one twice and lands on a neighbour. Closing the active statement
    // keeps the index, which now addresses the one that followed it.
    let next = tab.activeResultIndex;
    if (index < next) next -= 1;
    tab.activeResultIndex = Math.min(Math.max(next, 0), result.statements.length - 1);
    // A different statement has different rows and columns, so indices from the
    // old one would highlight the wrong things.
    tab.colSelection.rows.clear();
    tab.colSelection.cols.clear();
  }
  showResults(tab);
}

/** Discard everything this tab is holding about its last run. */
function closeAllResults(tab: ScriptTab) {
  clearResult(tab);
  showResults(tab);
}

/**
 * Run `sql`, which came from `base` bytes into this tab's buffer.
 *
 * `base` is zero for the whole buffer, the selection's start for a selection,
 * and the statement's own start for one statement. Held on the tab because it
 * is what turns a result back into the SQL that produced it — see
 * `revealStatement`.
 */
async function run(sql: string, base = 0, what = "Run") {
  const tab = activeTab();
  // A view has no buffer to run, and its tab belongs to no connection.
  if (tab.kind !== "sql") return;
  if (!connected || tab.busy || !sql.trim()) return;
  tab.resultBase = base;
  tab.error = null;
  tab.runningWhat = what;
  setBusy(tab, true);
  if (isFocused(tab)) showResults(tab);

  try {
    const secs = Number(els.timeout.value) || 0;
    const res = await api.runScript(tab.id, sql, els.autoLimit.checked, secs > 0 ? secs : null);
    // A `USE db` inside the script may have moved THIS tab's database.
    const st = await api.tabStatus(tab.id);

    tab.result = res;
    tab.error = null;
    // Stage 29. The log is written here, beside `tab.result`, because this is
    // the one place a result lands — which is also what makes "the newest run
    // is the one with result tabs" true rather than hopeful.
    pushRun(tab.sequence, runFrom(what, base, res));
    tab.seqScrollTop = 0;
    tab.activeResultIndex = ResultView.initialIndex(res);
    tab.scrollTop = 0;
    tab.colWidths.clear();
    // **The chart's configuration belongs to the result it was made for**, and
    // this is a different result: the columns to group by may not even exist
    // in it. That clears the grouped answer, which was about the old
    // statement, and the stand-in that hides the live chart while a pin is it
    // — a new run is exactly when the live chart has to come back. The pins
    // themselves are untouched; they are why this feature exists.
    tab.chart = emptyChartState();
    tab.activeDb = st.currentDatabase;
    tab.serverConnId = st.connectionId;

    if (st.currentDatabase && st.currentDatabase !== activeDb && isFocused(tab)) {
      activeDb = st.currentDatabase;
      markActiveDb(st.currentDatabase);
    }
  } catch (err) {
    tab.result = null;
    tab.error = String(err);
  } finally {
    // Clear busy BEFORE painting: showResults renders the running state while
    // the flag is set, so painting first would leave "Running…" over the rows.
    tab.runningWhat = null;
    setBusy(tab, false);
    // The user may have switched tabs while this ran; only paint if still here.
    // Either way the outcome is on the tab, so switching back shows it.
    if (isFocused(tab)) {
      showResults(tab);
      syncConnLabel();
      noteResultsLanded();
    }
  }
}

function markActiveDb(db: string | null) {
  activeDb = db;
  els.tree.querySelectorAll(".node.db").forEach((n) => {
    n.classList.toggle("db-active", db !== null && n.querySelector(".label")?.textContent === db);
  });
  // The active database decides what an unqualified name means, so it is also
  // what autocomplete has to describe. One funnel: tab activation, a `USE` in a
  // script and a click in the tree all arrive here.
  void loadCompletionSchema();
}

/**
 * Load the active database\'s tables and columns for autocomplete.
 *
 * Runs the same introspection the tree runs, through the same cache on the
 * same meta connection — no user SQL, nothing executed that anybody typed.
 * Unawaited by every caller: completion getting better a moment after you
 * connect is right, blocking the connection on it is not.
 *
 * **Cleared before it is refilled.** A stale map completes names that are not
 * in this database, which is a confidently wrong answer rather than a missing
 * one.
 */
async function loadCompletionSchema() {
  const tab = tabs?.active();
  const db = tab?.activeDb ?? null;
  // A `migrations` tab has no connection and no editor to complete in.
  const connectionId = tab?.connectionId ?? null;

  // **Keyed by connection, not by database.** The map holds the whole server
  // now, so moving between databases keeps everything already loaded and only
  // changes which one an unqualified name means. A different *connection* is a
  // different server, and nothing in the map survives that: connecting to
  // staging after production once left production's tables completing against
  // a database that had never heard of them.
  if ((connectionId ?? "") !== schemaMapFor) {
    schemaMapFor = connectionId ?? "";
    prefetchRun += 1;
    for (const name of Object.keys(schemaMap)) delete schemaMap[name];
  }
  pushSchema(db);
  if (!tab || !connectionId) return;

  const run = prefetchRun;
  const entry = conns.get(connectionId);
  const bulk = entry?.capabilities?.bulkColumns ?? false;

  // The database in front of the user, first and on its own: it is the one
  // every unqualified name in the buffer refers to.
  if (db && !loaded(db)) {
    await loadDatabase(connectionId, db, bulk, run);
    refreshLint(view);
  }
  // Then the rest of the server, in the background. Deliberately not awaited:
  // nothing in the app waits for autocomplete to be complete.
  void prefetchSchemas(connectionId, run);
}

/** Does the map already describe this database? */
function loaded(db: string) {
  return Object.keys(schemaMap[db] ?? {}).length > 0;
}

/**
 * Load one database into the map.
 *
 * `bulk` is the engine capability, and it decides **what** is fetched rather
 * than whether: an engine that can describe a whole database in one query gets
 * its columns too, and one that would need a round trip per table gets the
 * table names only, with columns left until something refers to them. Measured
 * on a fixture of 12 databases, 1,920 tables and 26,880 columns: with the bulk
 * query a database costs ~26ms, so the whole server is ~0.3s; without it,
 * sixty tables on a distant server took twenty seconds.
 *
 * Returns false when the load was abandoned or refused, so a caller can tell
 * "nothing there" from "not asked yet".
 */
async function loadDatabase(
  connectionId: string,
  db: string,
  bulk: boolean,
  run: number,
): Promise<boolean> {
  const inFlight = `${connectionId}\u0000${db}`;
  if (loadsInFlight.has(inFlight)) return false;
  loadsInFlight.add(inFlight);
  try {
    if (bulk) {
      const names = await api.schemaNames(connectionId, db);
      if (!current(connectionId, run)) return false;
      Object.assign(dbSlot(db), names);
    } else {
      const tables = await api.listTables(connectionId, db);
      if (!current(connectionId, run)) return false;
      const slot = dbSlot(db);
      for (const t of tables) slot[t.name] ??= [];
    }
  } catch {
    // Being unable to describe a database must not break the editor, and on a
    // server with one database somebody cannot read it must not stop the
    // others being described either.
    return false;
  } finally {
    loadsInFlight.delete(inFlight);
  }
  pushSchema(tabs?.active()?.activeDb ?? null);
  return true;
}

/** Is this still the load the app is waiting on? */
function current(connectionId: string, run: number) {
  return prefetchRun === run && schemaMapFor === connectionId;
}

/**
 * Describe every other database on the connection, in the background.
 *
 * **One database at a time, and awaited between each.** The meta connection is
 * shared with the tree, the linter and the assistant, so the question is not
 * what the whole server costs but how long a click can be made to wait for it:
 * each step holds that connection for one database's query — ~26ms on the
 * fixture measured above — and releases it before the next. A single
 * server-wide query would be fewer round trips and would hold the connection
 * for all of them at once.
 *
 * Cancelled by a connection change rather than by a flag: `run` is captured
 * when it starts, and every step checks it is still the current one.
 */
async function prefetchSchemas(connectionId: string, run: number) {
  if (prefetching === connectionId) return;
  const entry = conns.get(connectionId);
  if (!entry) return;
  const bulk = entry.capabilities?.bulkColumns ?? false;

  prefetching = connectionId;
  try {
    for (const db of entry.databases) {
      if (!current(connectionId, run)) return;
      if (loaded(db)) continue;
      await loadDatabase(connectionId, db, bulk, run);
    }
  } finally {
    if (prefetching === connectionId) prefetching = "";
  }
}

/**
 * Something typed `<name>.` and the namespace had nothing under that name.
 *
 * The catch-up path, for the window between connecting and the prefetch
 * reaching that database — and the only path at all on an engine whose columns
 * are not prefetched. The keystroke that asked is too early to answer; the one
 * after it has the answer.
 */
setSchemaLoader((name, arrived) => {
  const connectionId = tabs?.active()?.connectionId ?? null;
  if (!connectionId || prefetchRun === 0) return;
  const entry = conns.get(connectionId);
  // Only a database this connection actually has: a typo must not become a
  // query, and neither must a table alias that happens to look like a name.
  const db = entry?.databases.find((d) => d.toLowerCase() === name.toLowerCase());
  if (!db || loaded(db)) return;
  // `loadDatabase` installs the schema before it resolves and answers whether
  // it did the loading. A false means another load was already in flight for
  // that database — the prefetch, usually — and that one's own `pushSchema`
  // calls `refreshCompletionIfOpen`, so the popup is still served.
  void loadDatabase(
    connectionId,
    db,
    entry?.capabilities?.bulkColumns ?? false,
    prefetchRun,
  ).then((ok) => {
    if (ok) arrived();
  });
});

/**
 * Stage 35. Diagnose mode: the same keys, a different job.
 *
 * **The control that acts changes with the mode.** A toggle that silently
 * repurposed Run would be Stage 34's bug again — a reason that exists only
 * somewhere the user is not looking. So Run reads *Diagnose*, wears the
 * warning colour, and Auto-LIMIT goes disabled with the reason on it, because
 * diagnosing a statement the app quietly rewrote measures a statement nobody
 * runs.
 */
function diagnoseMode(): boolean {
  return els.diagnoseToggle.checked && !els.diagnoseToggle.disabled;
}

/** Swap a control's glyph, leaving its word and its shortcut alone. */
function setIcon(el: HTMLElement, name: IconName) {
  const existing = el.querySelector("svg[data-icon]");
  if (existing) existing.replaceWith(icon(name));
  else el.prepend(icon(name));
}

/**
 * One run control's face, for the mode it is in (Stage 38).
 *
 * **Rebuilt, not overwritten.** This was `btnRun.textContent = "Diagnose "`,
 * which was fine while the button held nothing but a word — and silently
 * deleted the glyph and the label span the moment it held either. The kbd was
 * re-appended by hand afterwards, which is the tell: a function that has to
 * put a child back is clobbering the ones it did not mean to.
 *
 * **The mode's word is a `.btn-state`, never a `.btn-label`.** The Show labels
 * preference hides names and never states (D5), so "Diagnose" stays on the
 * button with labels off while "Run" goes. That is the whole reason the two
 * spans are separate rather than one span with its text rewritten.
 */
function paintRunFace(
  btn: HTMLButtonElement,
  on: boolean,
  glyph: IconName,
  mode: string,
) {
  setIcon(btn, on ? "diagnose" : glyph);
  const label = btn.querySelector<HTMLElement>(".btn-label");
  const state = btn.querySelector<HTMLElement>(".btn-state");
  if (label) label.hidden = on;
  if (state) {
    state.textContent = mode;
    state.hidden = !on;
  }
  btn.classList.toggle("diagnosing", on);
}

function paintRunMode() {
  const on = diagnoseMode();
  paintRunFace(els.btnRun, on, "run", "Diagnose");
  paintRunFace(els.btnRunAll, on, "runAll", "Diagnose all");
  els.diagnoseLabel.classList.toggle("on", on);

  // Suspended, not ignored: the checkbox stays where it was, keeps its state,
  // and says why it cannot be used.
  els.autoLimit.disabled = on;
  const limitLabel = els.autoLimit.closest("label");
  if (limitLabel) {
    limitLabel.classList.toggle("suspended", on);
    limitLabel.title = on
      ? "Suspended while diagnosing: measuring a statement the app rewrote measures the wrong statement"
      : "Append LIMIT 5000 to unbounded SELECTs";
  }
}

/** What the diagnosis view needs from the app around it. */
const diagnoseDeps = {
  openInEditor: (sql: string) => {
    if (!tabs.activeConnection()) {
      results.setMessage("Open a connection first — a script tab belongs to one.");
      return;
    }
    // Generated SQL goes to the editor and waits for the person. An index on a
    // large table is the last place to break that habit.
    tabs.create({ contents: sql });
  },
  ask: (question: string) => void assistant.prefill(question),
};

/**
 * Measure one or more statements instead of running them.
 *
 * The backend refuses anything that is not row-returning, because
 * `EXPLAIN ANALYZE` executes what it is given. A refusal is kept and shown
 * rather than thrown: the button said Diagnose, so something has to come back
 * saying why it did not.
 */
async function diagnose(sql: string, what: string) {
  const tab = activeTab();
  if (tab.kind !== "sql") return;
  if (!connected || tab.busy || !sql.trim()) return;

  tab.error = null;
  tab.runningWhat = what;
  tab.diagnoses = [];
  tab.diagnoseSkipped = [];
  tab.outputView = "diagnosis";
  setBusy(tab, true);
  if (isFocused(tab)) showResults(tab);

  try {
    const secs = Number(els.timeout.value) || 0;
    const timeout = secs > 0 ? secs : null;
    // One statement, or every statement in the buffer. The splitter is the
    // backend's, so what gets diagnosed is by construction what would run.
    const parts =
      what === "Diagnose all" ? await api.splitStatements(sql) : [{ sql, start: 0, end: sql.length }];

    for (const part of parts) {
      try {
        tab.diagnoses.push(await api.diagnoseStatement(tab.id, part.sql, timeout));
      } catch (e) {
        tab.diagnoseSkipped.push({ sql: part.sql, why: String(e) });
      }
      if (isFocused(tab)) showResults(tab);
    }
  } finally {
    tab.runningWhat = null;
    setBusy(tab, false);
    if (isFocused(tab)) showResults(tab);
  }
}

/** Ctrl+Enter: the selection if there is one, else the statement under the cursor. */
async function runStatementUnderCursor() {
  const sel = selectedText(view);
  if (sel) {
    if (diagnoseMode()) return diagnose(sel, "Diagnose");
    return run(sel, byteOffsetOf(view.state.selection.main.from), "Run selection");
  }

  // Boundary rules live in exactly one place — the Rust splitter. This asks
  // for the statement text rather than reimplementing the scan here, so the
  // statement we run is by construction the one execution would pick.
  const stmt = await api.statementAtCursor(docText(view), cursorByteOffset(view));
  if (!stmt) return;
  if (diagnoseMode()) return diagnose(stmt.sql, "Diagnose");
  await run(stmt.sql, stmt.start, "Run");
}

els.btnRun.onclick = () => void runStatementUnderCursor();
els.btnRunAll.onclick = () => {
  setMenuOpen(els.btnRunMore, els.runPop, false);
  void (diagnoseMode()
    ? diagnose(docText(view), "Diagnose all")
    : run(docText(view), 0, "Run all"));
};
els.diagnoseToggle.onchange = () => paintRunMode();
paintRunMode();
els.btnCancel.onclick = async () => {
  try {
    await api.cancelQuery(activeTab().id);
  } catch (err) {
    results.setMessage(String(err));
  }
};

// ---------------------------------------------------------------- splitters

/**
 * A drag handle.
 *
 * `x-end` is the mirror of `x`: the assistant dock grows from the right edge,
 * so its width is the pointer's distance from that edge rather than from the
 * origin. Measuring it the same way as the schema would make the panel shrink
 * as you dragged it wider.
 */
/**
 * One right-hand dock's seam: the pane it sizes, the variable it writes, how
 * narrow it may get, and how much it must leave to its left.
 *
 * **Measured from the pane's own right edge, never the window's** (§6.18).
 * There were four branches doing this, and three of them measured from the
 * window because each was the outermost dock on the day it was written. The
 * migrations seam already had the right version, and `migrations.spec.ts`
 * already had the test that says why: dragged rightwards from a window
 * measurement it grows instead of shrinking, "because the measurement would
 * be 387px too wide". A fifth dock makes that wrong for three seams at once.
 */
interface DockSeam {
  pane: () => HTMLElement;
  prop: string;
  min: number;
}

/**
 * How much editor a dock may never take, in px.
 *
 * The ceiling belongs to the **editor**, not to the dock. Each seam used to
 * carry its own version of it -- `window.innerWidth - 420` for three of them
 * and `right - 560` for migrations -- and both forms are the same wish
 * ("leave the editor usable") written as an arithmetic about whichever panes
 * happened to exist at the time. Measured off `#main` it is one number, it is
 * true wherever a dock sits and whatever is open beyond it, and a dock that is
 * already starving the editor can still be dragged *narrower* and not wider.
 */
const EDITOR_KEEPS = 420;

function draggable(handle: HTMLElement, axis: "x" | "x-dock" | "y", seam?: DockSeam) {
  handle.addEventListener("mousedown", (e) => {
    e.preventDefault();
    handle.classList.add("dragging");
    const move = (ev: MouseEvent) => {
      if (axis === "x") {
        const w = Math.min(Math.max(140, ev.clientX), window.innerWidth - 260);
        document.documentElement.style.setProperty("--sidebar-w", `${w}px`);
      } else if (axis === "x-dock" && seam) {
        // The pane's own right edge, because another dock may be open beyond
        // this one. Each seam brings its own floor -- what its narrowest row
        // needs to stay on one line -- and its own `keep`, which is how much
        // has to be left to its left for the editor to remain usable.
        const box = seam.pane().getBoundingClientRect();
        // How much the editor can spare, floored at zero: this is a licence to
        // **grow**, so an editor already narrower than `EDITOR_KEEPS` grants
        // none and still allows the pane to be dragged narrower. Without that
        // floor the ceiling drops below the pane's current width and the
        // panel jumps inwards on a drag that asked it to narrow by less --
        // which is the clamp two seam tests measured as "40px, not 60".
        const spare = Math.max(0, els.main.getBoundingClientRect().width - EDITOR_KEEPS);
        const w = Math.min(
          Math.max(seam.min, box.right - ev.clientX),
          Math.max(seam.min, box.width + spare),
        );
        document.documentElement.style.setProperty(seam.prop, `${w}px`);
      } else {
        // A seam dragged while the pane is shut opens it and sizes it in one
        // gesture. The alternative is a handle that looks draggable and does
        // nothing, which is the worst of the three states.
        setResultsShut(false);
        const rect = els.main.getBoundingClientRect();
        const h = Math.min(Math.max(80, ev.clientY - rect.top), rect.height - 120);
        document.documentElement.style.setProperty("--editor-h", `${h}px`);
      }
    };
    const up = () => {
      handle.classList.remove("dragging");
      document.removeEventListener("mousemove", move);
      document.removeEventListener("mouseup", up);
    };
    document.addEventListener("mousemove", move);
    document.addEventListener("mouseup", up);
  });
}

draggable(els.vsplit, "x");
draggable(els.hsplit, "y");
// The five docks' seams. The floors are what each panel's narrowest row needs:
// a SQL block's four buttons; Apply, Repair and Refresh; a verdict chip with
// its counters; a file name with three numbers; two lines of clamped SQL.
draggable(els.msplit, "x-dock", {
  pane: () => els.chatPane,
  prop: "--chat-w-set",
  min: 260,
});
draggable(els.migsplit, "x-dock", {
  pane: () => els.migPane,
  prop: "--mig-w-set",
  min: 300,
});
draggable(els.wlsplit, "x-dock", {
  pane: () => els.wlPane,
  prop: "--wl-w-set",
  min: 360,
});
draggable(els.batchsplit, "x-dock", {
  pane: () => els.batchPane,
  prop: "--batch-w-set",
  min: 360,
});
draggable(els.histsplit, "x-dock", {
  pane: () => els.histPane,
  prop: "--hist-w-set",
  min: 360,
});

// ------------------------------------------------- the result pane's header
//
// Stage 26. One header over both kinds of output — the SQL grid and Flyway's
// report are the same pane in two costumes — and one place to collapse it.

/** Shut, or not. Not persisted, like the splitter sizes beside it. */
let resultsShut = false;

/** A moment's highlight after something landed in a pane nobody can see. */
let landedTimer: number | null = null;

/**
 * Open or shut the pane.
 *
 * **The height is not written anywhere.** Collapsing switches `#main` to a
 * different row template and leaves `--editor-h` exactly as it was, so
 * reopening restores the size that was dragged to rather than a remembered
 * guess at it.
 */
function setResultsShut(shut: boolean) {
  if (resultsShut === shut) return;
  resultsShut = shut;
  els.main.classList.toggle("results-shut", shut);
  els.resCaret.classList.toggle("open", !shut);
  els.resToggle.setAttribute("aria-expanded", String(!shut));
  els.resToggle.title = shut
    ? "Show the results (Ctrl+J)"
    : "Collapse the results to a strip (Ctrl+J)";
  if (!shut) clearLanded();
  paintResultsHead();
  // Neither view paints more rows than its viewport can show, and the viewport
  // just went from nothing to full height. `relayout` is what makes them
  // appear.
  results.relayout();
  sequenceView.relayout();
}

function clearLanded() {
  if (landedTimer !== null) window.clearTimeout(landedTimer);
  landedTimer = null;
  els.resToggle.classList.remove("landed");
}

/**
 * Something arrived in a pane that is shut.
 *
 * **It does not open the pane.** Collapsing it was an explicit act, and a run
 * that reopened it would make the gesture useless to the one person who wants
 * it most — somebody iterating on a long script. The header says what landed
 * instead, which is an answer rather than a surprise.
 */
function noteResultsLanded() {
  paintResultsHead();
  if (!resultsShut) return;
  clearLanded();
  els.resToggle.classList.add("landed");
  landedTimer = window.setTimeout(() => {
    landedTimer = null;
    els.resToggle.classList.remove("landed");
  }, 1600);
}

/**
 * The title, and what the pane says about itself while it is shut.
 *
 * The summary is **read back off the status chips** rather than composed here:
 * one formatter, so the header and the result bar cannot disagree about how
 * many rows arrived.
 */
function paintResultsHead() {
  const tab = tabs?.active() ?? null;
  // "Output", not "Results", since Stage 29: Results is one of the two views
  // inside it, and the switch below the title is what names them.
  els.resTitle.textContent = "Output";
  paintViewSwitch(tab);
  els.resSummary.textContent =
    tab?.outputView === "sequence" ? sequenceSummary(tab) : statusSummary();
}

/**
 * Which view is pressed, and what each one holds.
 *
 * **Both counts, always.** The view you are not reading still says whether it
 * has anything — which is the whole reason a run with no result sets is not a
 * dead end: Results says nothing came back and the switch says six statements
 * did.
 */
function paintViewSwitch(tab: ScriptTab | null) {
  const showing: OutputView = tab?.outputView ?? "results";
  els.resViewResults.setAttribute("aria-pressed", String(showing === "results"));
  els.resViewSequence.setAttribute("aria-pressed", String(showing === "sequence"));
  els.resViewDiagnosis.setAttribute("aria-pressed", String(showing === "diagnosis"));
  els.resViewChart.setAttribute("aria-pressed", String(showing === "chart"));
  // **Result sets, not statements.** The strip holds one tab per result set
  // since Stage 29.1, and a count that said otherwise would be a figure the
  // view below it contradicts.
  paintCount(els.resCountResults, tab?.result ? resultSets(tab.result).length : 0);
  paintCount(els.resCountSequence, tab ? entryCount(tab.sequence) : 0);
  // Skipped statements count too: "two diagnosed, one refused" is three things
  // this view holds, and a count that hid the refusal would be the quiet
  // failure Stage 34 spent a whole stage on.
  paintCount(
    els.resCountDiagnosis,
    tab ? tab.diagnoses.length + tab.diagnoseSkipped.length : 0,
  );
}

function paintCount(el: HTMLElement, n: number) {
  el.textContent = n > 0 ? String(n) : "";
  el.hidden = n === 0;
}

/**
 * What a shut pane says while Sequence is the view in front.
 *
 * The newest run's last statement, because that is where a script stops — the
 * error, or the last thing it managed. Results reads the status chips for the
 * same purpose; neither composes a figure the view below it does not show.
 */
function sequenceSummary(tab: ScriptTab): string {
  // While a run is in flight the strip says so, as Results' does — but names
  // which run, which is what the grid's generic "Running…" cannot.
  if (tab.busy) return `Executing · ${tab.runningWhat ?? "Run"}`;
  const run = tab.sequence.runs[0];
  if (!run) return "Nothing has run in this tab yet.";
  const last = run.entries[run.entries.length - 1];
  if (!last) return `${run.what} ${run.summary}`;
  return `${last.verb} \u00b7 ${last.outcome} \u00b7 ${last.elapsedMs} ms`;
}

/**
 * Switch view, for this tab only.
 *
 * **It does not open a shut pane.** The switch is in the strip and stays usable
 * while the pane is shut — the summary follows the view you chose — and a
 * click that reopened the pane would make the strip's own control a way of
 * undoing Ctrl+J.
 */
function setOutputView(tab: ScriptTab, next: OutputView) {
  if (tab.outputView === next) return;
  tab.outputView = next;
  showResults(tab);
  // Both viewports just changed between nothing and full height, and both
  // paint only the rows theirs can show.
  results.relayout();
  sequenceView.relayout();
}

function statusSummary(): string {
  const chips = Array.from(els.status.children)
    .map((c) => c.textContent?.trim() ?? "")
    .filter((t) => t.length > 0);
  if (chips.length) return chips.join(" \u00b7 ");
  // No chips means a sentence rather than a result — "Not connected.", an
  // error, "Running…" — and that sentence is exactly what a shut pane should
  // be saying.
  return els.grid.querySelector(".empty")?.textContent?.trim() ?? "";
}

els.resToggle.onclick = () => setResultsShut(!resultsShut);
for (const [el, view] of [
  [els.resViewResults, "results"],
  [els.resViewSequence, "sequence"],
  [els.resViewDiagnosis, "diagnosis"],
  [els.resViewChart, "chart"],
] as [HTMLButtonElement, OutputView][]) {
  el.onclick = () => {
    const tab = tabs?.active();
    if (tab) setOutputView(tab, view);
  };
}

for (const [el, filter] of SEQ_FILTERS) {
  el.onclick = () => {
    const tab = tabs?.active();
    if (!tab || tab.seqFilter === filter) return;
    tab.seqFilter = filter;
    // Back to the top: the rows under the old scroll position are not the
    // rows that were there, so holding it would land somewhere arbitrary.
    tab.seqScrollTop = 0;
    showResults(tab);
  };
}

// Reports on itself and puts its own label back — the same button Stage 10's
// assistant uses, for the same reason: a copy that silently failed is the one
// outcome a clipboard must never have.
wireCopyButton(els.seqCopy, () => {
  const tab = tabs?.active();
  return tab ? logText(tab.sequence, tab.seqFilter) : "";
});

els.seqClear.onclick = () => {
  const tab = tabs?.active();
  if (!tab) return;
  // **The results are not touched.** Clearing the log is about the log; the
  // rows in the grid were asked for separately and "Close results" is how you
  // say you are done with them.
  tab.sequence = emptyLog();
  tab.seqFilter = "all";
  tab.seqScrollTop = 0;
  showResults(tab);
};
els.resCaret.append(icon("chevron"));
els.resToggle.title = "Collapse the results to a strip (Ctrl+J)";

/**
 * Lay the buffer out — the selection if there is one, otherwise the whole tab.
 *
 * Rust decides the shape and, more importantly, refuses any rewrite that would
 * change a token. So this replaces text without re-checking anything, and a
 * refusal is reported rather than swallowed: an explicit action that silently
 * does nothing is the worst of the three outcomes.
 *
 * **Nothing is run.** Formatting is a text edit, and one undo puts it back.
 */
async function formatBuffer() {
  // **"Is this SQL", not "is the migrations view up".** The old question was
  // the right answer to one other kind of tab and the wrong shape: a
  // dictionary tab is an editor, so it passed — and Ctrl+Shift+F would have
  // sent somebody's TOML to the SQL formatter and replaced the buffer with
  // whatever came back. `run()` had already generalised the same guard.
  if (tabs?.active()?.kind !== "sql") return;
  const sel = view.state.selection.main;
  const whole = sel.empty;
  const source = whole ? view.state.doc.toString() : view.state.sliceDoc(sel.from, sel.to);
  if (!source.trim()) return;

  let laid: string;
  try {
    laid = await api.formatSql(source);
  } catch (err) {
    results.setMessage(String(err));
    return;
  }
  const text = whole ? laid : laid.trimEnd();
  if (text === source) {
    results.setMessage("Already laid out.");
    return;
  }

  if (whole) {
    // Where the cursor lands is decided by counting the non-whitespace
    // characters in front of it, and finding the same count in the result.
    // That is exact rather than approximate, and it is exact *because* the
    // formatter only moves whitespace — the same rule that makes this safe at
    // all is what makes the cursor land where it was.
    const before = countCode(source.slice(0, sel.head));
    replaceRange(view, {
      from: 0,
      to: view.state.doc.length,
      insert: text,
      cursor: offsetAfterCode(text, before),
    });
  } else {
    replaceRange(view, {
      from: sel.from,
      to: sel.to,
      insert: text,
      cursor: sel.from + text.length,
    });
  }
}

/** Characters that are not whitespace — the part formatting cannot change. */
function countCode(text: string): number {
  let n = 0;
  for (const ch of text) if (!/\s/.test(ch)) n++;
  return n;
}

/** The offset just past the `n`th non-whitespace character. */
function offsetAfterCode(text: string, n: number): number {
  if (n === 0) return 0;
  let seen = 0;
  for (let i = 0; i < text.length; i++) {
    if (!/\s/.test(text[i])) {
      seen++;
      if (seen === n) return i + 1;
    }
  }
  return text.length;
}

els.btnFormat.onclick = () => void formatBuffer();

// ------------------------------------------------------------------- boot

view = createEditor($("editor"), {
  // No kind check here: `run` and `formatBuffer` each ask whether this is a
  // SQL buffer, which is where the question belongs — a guard in the key
  // binding would be a second place to forget it.
  onRunStatement: () => void runStatementUnderCursor(),
  onRunAll: () => void run(docText(view), 0, "Run all"),
  onFormat: () => void formatBuffer(),
  // Keeps the dirty dot honest without polling.
  onDocChanged: () => {
    tabs?.render();
    const dict = dictionaryTab();
    if (dict) {
      // The band counts what the buffer says, so it moves while you type.
      void refreshDictBand();
      // So does the chip, and so does the chat's standing promise: the
      // assistant reads the saved file, and an unsaved buffer means the notes
      // on screen are not the notes being sent. Both are text, neither is a
      // round trip.
      paintDictChip(dict);
      // `assistant` is declared further down; this only ever runs from a
      // keystroke, which is long after module init.
      assistant.refreshNote();
    } else {
      applyLintSetting();
    }
    session.schedule();
  },
});

conns = new ConnectionManager($("rail"), {
  onActivate: (entry) => {
    // Switching connection swaps the whole workspace: tabs, schema tree and
    // status. The connection being left keeps its sessions and running queries.
    //
    // **And the expanded view ends here**, before any of that paints. Expanded
    // is a study of one connection (§6.14), and every visible sign that the
    // switch happened — the tabs, the tree, the status line — is behind the
    // pane that has the window. Leaving it expanded made the rail's selection
    // move and nothing else, which reads as a click that did nothing.
    //
    // First, not last, so the repaints below land in the layout the user will
    // actually be looking at.
    collapseFullDock();
    // **And the schema comes with it.** Asking to look at another server is
    // asking to see what is on it, and the tree is per-connection: switching
    // with the pane folded away would move the selection and change nothing
    // anyone can see. The pane is also how `onReselect` below is discovered —
    // a toggle you have never seen open is not a toggle.
    toggleSchema(true);
    showTree(entry.profile.id);
    tabs.setActiveConnection(entry.profile.id);
    connected = entry.connected;
    setMcpFocus(entry.profile.id);
    markActiveDb(tabs.active()?.activeDb ?? null);
    syncBusy();
  },
  // Clicking the connection you are already on folds the schema away, and
  // again brings it back. The rail says which it is: see `.schema-closed
  // .rail-item.active::before` in the stylesheet.
  onReselect: () => toggleSchema(!schemaOpen),
  onConnected: async (entry, info) => {
    renderDatabases(entry.profile.id, info.databases);
    connected = true;

    // Before anything else, and awaited: `setActiveConnection` runs a moment
    // from now and creates an empty tab for a workspace it finds empty, which
    // would leave a stray Untitled-1 beside everything we just restored.
    const { warnings } = await session.restoreInto(entry.profile.id);

    // Register this connection's tabs with the backend; each is bound for life.
    for (const t of tabs.forConnection(entry.profile.id)) {
      void api.openTab(entry.profile.id, t.id);
      // Put each tab back on the schema it was left on. `open_tab` is already
      // issued unattended here; this is the same class of session setup, and
      // without it a restored script silently runs against a different schema
      // than the one it was written for. A failure is harmless — the tab simply
      // stays on the connection's default.
      if (t.activeDb && info.databases.includes(t.activeDb)) {
        void api.useDatabase(t.id, t.activeDb).catch(() => {});
      }
    }

    // Now that the tabs know their database, put the highlight and the
    // completions on the one in front of the user. Reconnecting to a
    // connection whose tabs already exist activates no tab, so this cannot be
    // left to tab activation — the same reason the status line below is not.
    markActiveDb(tabs.active()?.activeDb ?? null);

    // Named from the engine, not the word "MySQL", which is what this line
    // said on every connection including a cluster.
    //
    // Stage 12 first deleted this line on the grounds that the first tab
    // activation overwrites it. A test disagreed: reconnecting to a connection
    // whose tabs already exist activates nothing, so the line stands — and it
    // is the only confirmation the user gets that the reconnect worked.
    // `serverLabel` rather than the same two lines again: this said
    // `${info.serverVersion}` with no fallback, so a server that would not
    // report its version would have printed the word `null` here.
    results.setMessage(
      `Connected to ${entry.profile.name} — ` +
        `${serverLabel(info.capabilities?.engine, info.serverVersion)}.`,
    );

    // Restored tabs are their own evidence — they are on screen. A tab that did
    // *not* come back is the thing nothing on screen can tell you, so it gets a
    // dialog rather than a status line that the first tab activation overwrites.
    // Not awaited: the workspace should finish opening behind it.
    if (warnings.length) {
      void choose("Some tabs were not restored", warnings.join("\n\n"), [
        { value: "ok", label: "OK", primary: true },
      ]);
    }
    syncBusy();
    session.schedule();
  },
  // One dialog for the whole connection, rather than the Stage 1 prompt once
  // per tab. `keepsTabs` decides what it is allowed to stay quiet about; see
  // `confirmDrop`.
  canDrop: (entry, keepsTabs) =>
    files.confirmDrop(tabs.forConnection(entry.profile.id), keepsTabs),
  onDisconnected: (entry) => {
    trees.delete(entry.profile.id);
    // Discard the results before repainting, not after: `setMessage` is
    // view-only, so a disconnect used to leave `tab.result` in place and the
    // next tab switch repainted rows fetched from a server we had left —
    // with Copy and Export live on them.
    for (const t of tabs.forConnection(entry.profile.id)) {
      t.serverConnId = 0;
      clearResult(t);
    }
    if (conns.active()?.profile.id === entry.profile.id) {
      showTree(entry.profile.id);
      connected = false;
      results.setMessage(`Disconnected from ${entry.profile.name}.`);
      syncBusy();
    }
    session.schedule();
  },
  onRemoved: (entry) => {
    trees.delete(entry.profile.id);
    for (const t of tabs.forConnection(entry.profile.id)) tabs.discard(t.id);
    session.forget(entry.profile.id);
    if (conns.active()?.profile.id === entry.profile.id) setMcpFocus(null);
  },
  onBusyChanged: () => syncConnLabel(),
  exportSchema: (connectionId) => openSchemaExport(connectionId, null),
  dictionary: (entry) => void openDictionary(entry),
  notify: (m) => results.setMessage(m),
}, openConnectionEditor);

tabs = new TabManager($("script-tabs"), view, {
  // Capabilities come from the server on connect, so a tab opened before any
  // connection falls back to MySQL — which is also what the field used to say
  // unconditionally.
  dialectForActiveConnection: () => conns.active()?.capabilities?.engine ?? null,
  onCreated: (tab) => {
    // A tab belonging to no connection has no session to register. Stage 18's
    // migrations view was the only one there has ever been, and it is a panel
    // now (Stage 28) — but `create` still allows the case, so the guard stays.
    if (tab.connectionId === null) return;
    // Register with the backend so it can hold a session for this tab. Harmless
    // before a connection exists; connect() registers everything again.
    const registered = api.openTab(tab.connectionId, tab.id);
    void registered.catch(() => {});
    // **A new tab opens on the schema you were just in.**
    //
    // The connection's own database is where a tab's *session* starts (the
    // profile named one, or the server has a default), and that used to be all
    // a new tab knew. So opening a tab while working in another schema dropped
    // you back on the default one, and every unqualified name in the first
    // statement you wrote meant something else.
    //
    // `tabs.active()` is still the tab you were on: `create` calls this hook
    // before it activates the new one. A restored tab arrives with the database
    // it was left on, and `??=` lets that win over both.
    const startsOn = conns?.get(tab.connectionId)?.currentDatabase ?? null;
    tab.activeDb ??= tabs?.active()?.activeDb ?? startsOn;
    // The session has to agree. It starts on the connection's database, so
    // anything else is a `USE` — one round trip, and only when they differ.
    if (tab.activeDb && tab.activeDb !== startsOn) {
      const db = tab.activeDb;
      // After the tab exists, or the session it should switch does not yet.
      void registered.then(() => api.useDatabase(tab.id, db)).catch(() => {});
    }
    session.schedule();
  },
  onActivate: (tab) => {
    // Compartment contents live in the EditorState, so a swapped-in state has
    // whatever config it was born with. Re-apply both after every switch.
    //
    // **A dictionary tab is an editor tab that runs nothing** (Stage 25): it
    // keeps CodeMirror and the file chip, loses the SQL controls, and holds
    // TOML rather than SQL — so the two branches differ in language, lint and
    // which buttons exist, and in nothing else.
    showDictionaryTab(tab.kind === "dictionary");
    // Above the branch, because wrapping is the one editor setting that is
    // not SQL-only: a dictionary tab is TOML in the same CodeMirror and has
    // the same long-line problem. Below it, a dictionary tab came back
    // wrapped with the box unticked.
    applyWrapSetting();
    if (tab.kind === "dictionary") {
      setPlainToml(view);
      applyDictionaryLint();
      showResults(tab);
      syncBusy();
      refreshFileNote();
      void refreshDictBand();
      view.focus();
      session.schedule();
      return;
    }
    setDialect(view, tab.dialect);
    setSchema(view, schemaMap);
    applyLintSetting(true);
    showResults(tab);
    syncBusy();
    refreshFileNote();
    // Unconditional: a tab with no database of its own must clear the previous
    // tab's highlight and its completions, not inherit them. Guarding on
    // `tab.activeDb` left both belonging to whichever tab was open before.
    markActiveDb(tab.activeDb ?? null);
    view.focus();
    session.schedule();
  },
  canClose: (tab) => files.confirmClose(tab),
  onClosed: (tab) => {
    // Releases that tab's MySQL connection; leaving it would leak until
    // disconnect.
    void api.closeTab(tab.id);
    session.schedule();
  },
}, {
  left: $<HTMLButtonElement>("stab-left"),
  right: $<HTMLButtonElement>("stab-right"),
});

files = createFileUx({
  tabs,
  view,
  notify: (m) => results.setMessage(m),
  refreshNote: refreshFileNote,
});

// No tab is created here: a tab must belong to a connection, and at boot there
// is none. The first tab appears when a connection becomes active — restored
// from the session file if that connection had tabs when the app last closed.
//
// Read before anything can be written, or the first keystroke would save an
// empty session over the remembered one.
void session.boot().then((warning) => {
  // A preferences file that could not be read is said in the same slot, and
  // from inside the same step: `boot.ts` found it before this module existed,
  // and reporting it on the way past here would only have it painted over by
  // the empty state that boot draws a moment later.
  //
  // The session's own warning wins if both happened. That one is about
  // somebody's unsaved work; preferences can be chosen again.
  const message = warning ?? window.__PREFS_WARNING__;
  if (message) results.setMessage(message);
});

// The migrations panel's projects, read at boot. It reads the project files
// and the saved connections and asks Flyway nothing, so it costs a file read —
// and a project nobody can see is a project nobody remembers they added.
void renderMigrations();

// One source of truth for the numbers the backend owns, so the UI asks rather
// than repeating them.
let appDefaults: AppDefaults = { browseLimit: 1000, maxRows: 0, mcpPort: 0 };
/** Resolves once `appDefaults` holds real values. Anything that needs one of
 *  those numbers waits for this rather than racing it. */
const defaultsReady = api.appDefaults().then((d) => {
  appDefaults = d;
  browseLimit = d.browseLimit;
});

// Theme before anything else is drawn, so there is no flash of the wrong one.
// CodeMirror is told separately: its `dark` facet is not a CSS variable and
// decides how lint tooltips are drawn.
const theme = createTheme((dark) => setEditorTheme(view, dark));

// --- settings ---------------------------------------------------------------

const settings = loadSettings();

/**
 * Start the MCP server if it was left on.
 *
 * Two orderings matter, and this used to satisfy only one of them. It waits for
 * `appDefaults`, because that is where the port comes from when the user never
 * chose one. And it lives **after** `settings` is declared, which it previously
 * did not: it read a `const` from ten lines further down and worked only
 * because an IPC promise cannot resolve before module evaluation finishes. That
 * is not a guarantee, it is a coincidence — and the failure it would produce is
 * a `ReferenceError` inside a `void`ed promise, which is to say a server that
 * silently never starts.
 */
void defaultsReady.then(() => (settings.mcpEnabled ? applyMcp(true, "boot") : undefined));

/**
 * Apply everything at boot: appearance through CSS, and the session defaults
 * into the controls that own them. `browseLimit` is the one exception — the
 * backend still supplies the number, and this only overrides it.
 */
function applySettings() {
  applyAppearance(settings);
  theme.set(settings.theme);
  els.autoLimit.checked = settings.autoLimit;
  els.lintOn.checked = settings.lint;
  els.wrapOn.checked = settings.wrapText;
  els.timeout.value = String(settings.timeoutSecs);
  // Stage 38. An attribute, not a class per button: the CSS hides
  // `.btn-label` under it, so turning this on or off costs one write and
  // repaints nothing. A word that carries state is not a `.btn-label`, which
  // is what keeps "Diagnose" on the run button in either mode.
  els.app.dataset.labels = settings.showLabels ? "on" : "off";
  browseLimit = settings.browseLimit;
  // Via the existing helper, which owns the debounce bucket — reconfiguring
  // the linter behind its back would leave `appliedLintDelay` lying.
  applyLintSetting(true);
  applyWrapSetting();
}

for (const f of FONTS) {
  els.setFont.append(new Option(f.label, f.stack));
}
for (const t of EDITOR_THEMES) {
  els.setEditorColours.append(new Option(t.label, t.value));
}

/**
 * The settings dialog's vertical tabs.
 *
 * One pane is visible at a time, which is the whole point: the sections have
 * nothing to do with each other, and stacking them made every one of them as
 * tall as the tallest.
 *
 * The panes are hidden with `hidden` rather than removed, so the controls keep
 * their identity — `commit()` reads all of them on every change, and a pane
 * that had to be rebuilt would drop the value being typed into it.
 *
 * A **roving tabindex**: Tab reaches the strip once and arrows move within it,
 * which is how a tablist is expected to behave and, more practically, what
 * stops Tab from walking through five section buttons to reach a field.
 */
const settingsTabs = Array.from(
  els.settingsNav.querySelectorAll<HTMLButtonElement>('[role="tab"]'),
);
/** Remembered for the session, not persisted: reopening settings to change the
 *  same thing again is the common case, and a new launch is a new task. */
let settingsSection = settingsTabs[0]?.id ?? "";

function showSettingsSection(tabId: string) {
  const target = settingsTabs.find((t) => t.id === tabId) ?? settingsTabs[0];
  if (!target) return;
  settingsSection = target.id;
  // Only this pane pays for the answer, and only while it is the one on screen.
  if (target.id === "set-tab-migrations") void drawFlywayRow();
  for (const t of settingsTabs) {
    const on = t === target;
    t.setAttribute("aria-selected", String(on));
    t.tabIndex = on ? 0 : -1;
    const pane = document.getElementById(t.getAttribute("aria-controls") ?? "");
    if (pane) pane.hidden = !on;
  }
}

for (const t of settingsTabs) t.onclick = () => showSettingsSection(t.id);

els.settingsNav.addEventListener("keydown", (e) => {
  const at = settingsTabs.findIndex((t) => t.id === settingsSection);
  const to =
    e.key === "ArrowDown" || e.key === "ArrowRight"
      ? at + 1
      : e.key === "ArrowUp" || e.key === "ArrowLeft"
        ? at - 1
        : e.key === "Home"
          ? 0
          : e.key === "End"
            ? settingsTabs.length - 1
            : -1;
  if (to < 0 || to >= settingsTabs.length) return;
  e.preventDefault();
  showSettingsSection(settingsTabs[to].id);
  // Moving selection moves focus with it: a tablist where the highlight and
  // the focus ring are on different buttons is a tablist nobody can follow.
  settingsTabs[to].focus();
});

/**
 * The MCP server's half of Settings.
 *
 * Everything here is driven by the **backend's** notion of whether it is
 * running, never by the checkbox. A switch that says "on" while nothing is
 * listening — because the port was taken — is worse than no switch, so the
 * checkbox is corrected from the status after every attempt.
 */
let mcpToken: string | null = null;

/** The port to bind: what the user chose, or Rust's default. */
function mcpPort(): number {
  return settings.mcpPort || appDefaults.mcpPort;
}

function mcpConfigSnippets(url: string, token: string) {
  // Verified against Claude Code's own documentation rather than remembered:
  // `--transport http` on the command line, `"type": "http"` in JSON, and the
  // token as an ordinary Authorization header.
  els.setMcpCli.textContent =
    `claude mcp add --transport http db-query ${url} \\\n` +
    `  --header "Authorization: Bearer ${token}"`;
  els.setMcpJson.textContent = JSON.stringify(
    {
      mcpServers: {
        "db-query": {
          type: "http",
          url,
          headers: { Authorization: `Bearer ${token}` },
        },
      },
    },
    null,
    2,
  );
}

/**
 * Why the server is not running, when it was meant to be.
 *
 * Held because `openSettings` repaints from a fresh `mcp_status`, which reports
 * a plain "not running" and knows nothing about *why* — so without this the
 * reason survived exactly until you looked for it.
 */
let mcpFailure: string | null = null;

/** Paint the pane from a status the backend just gave us. */
async function showMcp(status: McpStatus, error?: string) {
  els.setMcpOn.checked = status.running;
  els.setMcpLive.hidden = !status.running;

  if (error) {
    mcpFailure = error;
    els.setMcpStatus.textContent = error;
    mcpToken = null;
    return;
  }
  if (!status.running || !status.url) {
    // A remembered failure outranks "off": the switch says off either way, and
    // only one of the two tells you there is something to fix.
    els.setMcpStatus.textContent = mcpFailure ?? "Off. Nothing is listening.";
    mcpToken = null;
    return;
  }
  mcpFailure = null;

  els.setMcpStatus.textContent = `Listening on ${status.url}`;
  els.setMcpPort.value = String(status.port ?? mcpPort());
  try {
    // Read only once it is running: minting a credential because somebody
    // opened a settings pane is a surprise nobody asked for.
    mcpToken = await api.mcpToken();
  } catch (err) {
    mcpToken = null;
    els.setMcpStatus.textContent = `Listening, but the token could not be read: ${String(err)}`;
    return;
  }
  els.setMcpToken.value = mcpToken;
  mcpConfigSnippets(status.url, mcpToken);
}

/**
 * Start or stop, then repaint from whatever actually happened.
 *
 * `intent` separates two cases that want opposite handling of the stored
 * preference. A **toggle** is the user saying what they want, so a failure they
 * just watched should leave the switch off for next time. A **boot** attempt is
 * acting on a decision made earlier, and a port that happens to be busy this
 * morning must not quietly turn the feature off forever — it retries next
 * launch, and says so now rather than failing in silence.
 */
async function applyMcp(on: boolean, intent: "toggle" | "boot" = "toggle") {
  try {
    const status = on ? await startMcp(intent) : await api.mcpStop();
    settings.mcpEnabled = status.running;
    saveSettings(settings);
    await showMcp(status);
    // The server reports the connection on screen, and it has been off until
    // now, so it does not know one yet.
    if (status.running) setMcpFocus(conns.active()?.profile.id ?? null);
  } catch (err) {
    if (intent === "toggle") {
      settings.mcpEnabled = false;
      saveSettings(settings);
    } else {
      results.setMessage(`The MCP server did not start: ${String(err)}`);
    }
    await showMcp({ running: false, port: null, url: null }, String(err));
  }
}

/**
 * Bind, retrying briefly at boot.
 *
 * Restarting the app races its own previous process for the port: the old one
 * has been told to quit but has not yet released the socket, so the new one
 * gets "address in use" and — because a boot failure deliberately does not
 * clear the preference — stayed down until somebody noticed and toggled it by
 * hand. That is a switch that says "on" while nothing listens, which is the one
 * outcome this whole pane is arranged to avoid.
 *
 * Three attempts over about a second, and only at boot. A **toggle** must not
 * retry: the user is watching, and a port genuinely held by another program
 * should say so at once rather than pausing first.
 */
async function startMcp(intent: "toggle" | "boot"): Promise<McpStatus> {
  const attempts = intent === "boot" ? 3 : 1;
  let last: unknown;
  for (let i = 0; i < attempts; i++) {
    try {
      return await api.mcpStart(mcpPort());
    } catch (err) {
      last = err;
      if (i + 1 < attempts) await new Promise((r) => setTimeout(r, 400));
    }
  }
  throw last;
}

els.setMcpOn.onchange = () => void applyMcp(els.setMcpOn.checked);
els.setMcpPort.onchange = () => {
  const n = Number(els.setMcpPort.value);
  settings.mcpPort = n >= 1024 && n <= 65535 ? Math.round(n) : 0;
  saveSettings(settings);
  // Only rebind if it is already listening — changing the port while off is a
  // preference, not an action.
  if (els.setMcpOn.checked) void applyMcp(true);
};

els.setMcpReveal.onclick = () => {
  const hidden = els.setMcpToken.type === "password";
  els.setMcpToken.type = hidden ? "text" : "password";
  els.setMcpReveal.textContent = hidden ? "Hide" : "Show";
};
// All three said nothing at all — success or failure. These are the buttons
// where silence is worst: somebody pastes into a config file, gets an empty
// string or yesterday's token, and the symptom appears in another program.
wireCopyButton(els.setMcpCopy, () => mcpToken ?? "");
wireCopyButton(els.setMcpCopyCli, () => els.setMcpCli.textContent ?? "");
wireCopyButton(els.setMcpCopyJson, () => els.setMcpJson.textContent ?? "");

els.setMcpRegen.onclick = async () => {
  const yes = await choose(
    "Regenerate the access token?",
    "Every client already configured with the current token stops working " +
      "until you give it the new one. This cannot be undone.",
    [
      { value: "no", label: "Cancel" },
      { value: "yes", label: "Regenerate", primary: true },
    ],
  );
  if (yes !== "yes") return;
  try {
    // Rust mints it and restarts the listener, so the token on screen is the
    // one being checked rather than merely the newest one stored.
    await api.mcpRegenerateToken();
    await showMcp(await api.mcpStatus());
    els.setMcpStatus.textContent += " — new token issued.";
  } catch (err) {
    els.setMcpStatus.textContent = `Could not regenerate the token: ${String(err)}`;
  }
};

function openSettings() {
  els.setTheme.value = theme.current();
  els.setFont.value = settings.fontFamily;
  els.setFontSize.value = String(settings.fontSize);
  els.setEditorColours.value = settings.editorTheme;
  els.setAutoLimit.checked = settings.autoLimit;
  els.setLabels.checked = settings.showLabels;
  els.setLint.checked = settings.lint;
  els.setTimeout.value = String(settings.timeoutSecs);
  els.setBrowse.value = String(settings.browseLimit);
  els.setInsertBatch.value = String(settings.insertBatch);
  els.setMcpPort.value = String(mcpPort());
  els.setFlywayPath.value = settings.flywayPath;
  els.setUpdateNote.hidden = true;
  // Ask the backend rather than trusting the stored preference: the server can
  // have failed to start, or been stopped, since this was last opened.
  void api.mcpStatus().then((st) => void showMcp(st)).catch(() => {});
  showSettingsSection(settingsSection);
  els.settingsDialog.showModal();
  void showVersion();
}

/** Every change takes effect immediately — a settings dialog with an OK button
 *  makes you guess what a font looks like before you can see it. */
function commit() {
  settings.flywayPath = els.setFlywayPath.value.trim();
  if (settings.flywayPath !== flywayAsked) void drawFlywayRow(true);
  settings.fontFamily = els.setFont.value;
  settings.fontSize = Number(els.setFontSize.value) || settings.fontSize;
  settings.editorTheme = els.setEditorColours.value as EditorTheme;
  settings.autoLimit = els.setAutoLimit.checked;
  settings.showLabels = els.setLabels.checked;
  settings.lint = els.setLint.checked;
  settings.timeoutSecs = Math.max(0, Number(els.setTimeout.value) || 0);
  settings.browseLimit = Math.max(1, Number(els.setBrowse.value) || 1);
  // Clamped to the control's own range rather than merely floored: a batch of
  // a million is a statement no server will accept, and the number is used by
  // the export days later, where the mistake is a failure far from its cause.
  settings.insertBatch = Math.min(
    10_000,
    Math.max(1, Number(els.setInsertBatch.value) || settings.insertBatch),
  );
  settings.theme = els.setTheme.value as ThemePref;
  saveSettings(settings);
  applySettings();
}

for (const el of [
  els.setFont, els.setFontSize, els.setEditorColours,
  els.setAutoLimit, els.setLabels, els.setLint, els.setTimeout, els.setBrowse,
  els.setFlywayPath, els.setInsertBatch,
]) {
  el.onchange = commit;
}
els.setTheme.onchange = commit;

/**
 * Build the diagnostics report and show it.
 *
 * It runs Flyway on the way past, which is why the Flyway path is committed
 * first: reporting on what is in the box beats reporting on what was saved
 * before you typed.
 *
 * The report goes through `showValue` because that dialog already scrolls,
 * already escapes what it shows, and already has a Copy button — and being
 * copied is the entire point: "Flyway was not found" is a sentence nobody can
 * act on from outside the machine it happened on.
 *
 */
els.btnDiagnostics.onclick = () => {
  commit();
  els.setDiagnosticsNote.textContent = "Running Flyway\u2026";
  els.btnDiagnostics.disabled = true;
  void api
    .diagnostics(settings.flywayPath)
    .then((report) => {
      els.setDiagnosticsNote.textContent = "";
      showValue("Diagnostics", report);
    })
    .catch((err: unknown) => {
      els.setDiagnosticsNote.textContent = String(err);
    })
    .finally(() => {
      els.btnDiagnostics.disabled = false;
    });
};

els.btnSettings.onclick = () => openSettings();
els.setClose.onclick = () => els.settingsDialog.close();

/**
 * The licence notices, in the viewer that already exists for long values.
 *
 * Shipping the file is the obligation; being able to read it from inside the
 * app is what makes shipping it mean anything. It goes through `showValue`
 * rather than a browser because that dialog is already scrollable, already
 * escapes its content, and already closes on Escape.
 */
/**
 * Query history. Reading only — choosing a statement puts it in the editor and
 * stops there, like every other generated-SQL path in this app.
 */
const history = createHistory({
  pane: els.histPane,
  search: els.histSearch,
  thisConnectionOnly: els.histThisConn,
  list: els.histList,
  clear: els.histClear,
  close: els.histClose,
  activeConnection: () => conns.active()?.profile.id ?? null,
  insert: (sql) => {
    insertAtCursor(view, sql);
    view.focus();
  },
  openInTab: (sql) => {
    // A tab must belong to a connection, so without one there is nowhere to put
    // it — say so rather than throwing.
    if (!tabs.activeConnection()) {
      results.setMessage("Open a connection first — a script tab belongs to one.");
      return;
    }
    tabs.create({ contents: sql });
  },
  copy: (sql) => sayCopied(sql),
  notify: (m) => results.setMessage(m),
  setOpen: setHistOpen,
  isOpen: () => histOpen,
});

/**
 * Open the query history dock, or shut it (§6.18).
 *
 * The fifth of these, and the same five lines as the other four: a class that
 * zeroes the track, `hidden` as well as zero-width so a shut pane cannot take
 * Tab or hold focus, a width in `--hist-w-set` that shutting leaves alone, and
 * no shut-and-expanded state.
 */
let histOpen = false;
function setHistOpen(open: boolean) {
  histOpen = open;
  els.app.classList.toggle("hist-shut", !open);
  if (!open) setDockFull("hist", false);
  els.histPane.hidden = !open;
  els.histsplit.hidden = !open;
  els.btnHistory.setAttribute("aria-pressed", String(open));
  els.btnHistory.classList.toggle("on", open);
}

/**
 * Copy from the history list, and say so **inside the dialog**.
 *
 * Not through `notify`: that is `results.setMessage`, which paints behind a
 * modal — the person would see nothing until they closed the dialog, and
 * would then find their result set replaced by it. The standing note is the
 * one surface they are already looking at, and `copyAndReport` puts it back.
 */
function sayCopied(sql: string) {
  const standing = els.histNote.textContent ?? "";
  copyAndReport(sql, (outcome) => {
    els.histNote.textContent =
      outcome === null ? standing : outcome.ok ? "Copied." : outcome.error;
    els.histNote.classList.toggle("copy-failed", outcome?.ok === false);
  });
}

els.btnHistory.onclick = () => void history.toggle();

workload = createWorkload({
  scope: els.wlScope,
  refresh: els.wlRefresh,
  close: els.wlClose,
  diagnosis: els.wlDiagnosis,
  headline: els.wlHeadline,
  detail: els.wlDetail,
  body: els.wlBody,
  lead: els.wlLead,
  leadSub: els.wlLeadSub,
  views: els.wlViews,
  viewCounts: { workload: els.wlNWorkload, indexes: els.wlNIndexes },
  panes: els.wlPanes,
  classes: els.wlClasses,
  sort: els.wlSort,
  counts: {
    application: els.wlCountApplication,
    chatter: els.wlCountChatter,
    platform: els.wlCountPlatform,
  },
  list: els.wlList,
  split: els.wlSplit,
  chart: els.wlChart,
  chartViews: els.wlChartViews,
  chartBody: els.wlChartBody,
  chartTitle: els.wlChartTitle,
  chartScale: els.wlChartScale,
  windows: els.wlWindows,
  baseline: els.wlBaseline,
  invRun: els.wlInvRun,
  invNote: els.wlInvNote,
  invSplit: els.wlInvSplit,
  inv: els.wlInv,
  activeConnection: () => conns.active()?.profile.id ?? null,
  connectionLabel: () => conns.active()?.profile.name ?? "No connection",
  openInTab: (sql) => {
    if (!tabs.activeConnection()) {
      results.setMessage("Open a connection first — a script tab belongs to one.");
      return;
    }
    // The panel **stays open**. That is the whole reason this is a dock: the
    // reading that produced the statement is what you compare the tab's
    // output against, and the first cut of this threw it away on every use.
    tabs.create({ contents: sql });
  },
  setOpen: setWorkloadOpen,
  isOpen: () => workloadOpen,
  // Composed here, sent by the assistant, pressed by the person. The panel
  // knows what is wrong with a shape and nothing about what to do with it,
  // which is the other panel's whole subject.
  ask: (question) => void assistant.prefill(question),
});

els.btnWorkload.onclick = () => void workload.toggle();

/**
 * Open the performance panel, or shut it (Stage 31).
 *
 * The fourth dock, and the same shape as `setMigOpen`: a class that zeroes the
 * track, `hidden` as well as zero-width so a shut pane cannot take Tab, and a
 * width in `--wl-w-set` that shutting leaves alone.
 */
let workloadOpen = false;
function setWorkloadOpen(open: boolean) {
  workloadOpen = open;
  // **It shares the side.** An earlier cut shut the assistant and migrations
  // when this opened, to stop three docks driving the main column to zero
  // width on a narrow window. That was the wrong fix twice over: explaining a
  // shape is the assistant's job, so the one pairing it forbade was the one
  // worth having — and the app already permits the editor to reach zero, since
  // the assistant and migrations together do it on anything under about
  // 1,100px. The width is the user's choice and `Ctrl+B` buys back 260px of
  // it.
  els.app.classList.toggle("wl-shut", !open);
  // The invariant, kept here rather than at each call site: there is no such
  // thing as a shut panel that is also expanded. That state hides the editor
  // behind a pane that is not on screen to bring it back.
  if (!open) setDockFull("wl", false);
  els.wlPane.hidden = !open;
  els.wlsplit.hidden = !open;
  els.btnWorkload.setAttribute("aria-pressed", String(open));
  els.btnWorkload.classList.toggle("on", open);
}

/**
 * The batch dock: open or shut, and one report per connection (§6.15).
 *
 * The report was a band in the output pane, outside the tab system so a tab
 * switch left it alone. That was right about tabs and silent about
 * connections — a run picks its own connection in its own dialog, so a report
 * from UAT sat on screen under QA with nothing saying which it came from.
 *
 * Kept in a `Map` rather than cleared on a switch, because "one batch per
 * connection" is what it is: switching away hides it, switching back brings it
 * back, and neither costs the run that produced it. The CSVs on disk are the
 * deliverable, and the report is how you find them.
 */
const batchReports = new Map<string, import("./api").SqlRunOutcome>();
let batchOpen = false;

function setBatchOpen(open: boolean) {
  batchOpen = open;
  els.app.classList.toggle("batch-shut", !open);
  // Same invariant as the performance dock: no shut-and-expanded state, which
  // would hide the editor behind a pane that cannot bring it back.
  if (!open) setDockFull("batch", false);
  els.batchPane.hidden = !open;
  els.batchsplit.hidden = !open;
  els.btnSqlfiles.setAttribute("aria-pressed", String(open));
  els.btnSqlfiles.classList.toggle("on", open);
  if (open) paintBatchReport();
}

/** Whose report is on screen, if anybody's. */
function paintBatchReport() {
  const id = conns?.active()?.profile.id ?? null;
  const outcome = id ? batchReports.get(id) : undefined;
  if (outcome) {
    showJobReport(outcome);
    els.batchEmpty.hidden = true;
    return;
  }
  els.jobReport.hidden = true;
  els.jobReport.replaceChildren();
  els.batchEmpty.hidden = false;
  els.batchEmpty.textContent = id
    ? "No folder has been run against this connection yet."
    : "No connection is open. A folder run belongs to one.";
}

/**
 * Which dock, if any, has the whole window (Stage 31 §6.14).
 *
 * The second tier of one design, not a second design: a dock is for a glance,
 * expanded is for the study. Generalised out of the performance panel, which
 * had it first, so a dock added later gets it by registering rather than by
 * growing another copy of these rules.
 *
 * **One value, not a flag per dock.** §6.5 settled that two docks may be open
 * at once, so "expanded" cannot be something each one holds independently —
 * exactly one can have the window, and the others go away while it does.
 *
 * It is deliberately not reachable by dragging. Each `draggable` arm clamps
 * its seam so the editor always keeps a column, which is the right rule for a
 * seam and the wrong one for a mode.
 *
 * The hidden panes keep their state. The editor is `display: none`, not
 * unmounted — its tabs, text, selection and undo history are all still there,
 * which is what each dock's head says in so many words, because a mode that
 * *looked* like it had closed your editor would be worth distrusting.
 */
type DockName = "mig" | "chat" | "wl" | "batch" | "hist";

/**
 * Every dock, with the pane to expand and the control that asks for it.
 *
 * All four, as of §6.16 — the mechanism was general from the start and only
 * two docks were wired to it, which is a different thing from being general.
 * Migrations and the assistant are the two that most want the width: a list of
 * versions with their descriptions, and a conversation.
 *
 * `isOpen` reads the pane rather than the module's own flag. Three of these
 * flags are declared further down this file than `setDockFull` is called from,
 * and a `let` read before its declaration runs throws; `hidden` is set by the
 * same four functions that set the flags and cannot disagree with them.
 */
const EXPANDABLE: Record<DockName, { pane: () => HTMLElement; expand: () => HTMLButtonElement }> = {
  mig: { pane: () => els.migPane, expand: () => els.migExpand },
  chat: { pane: () => els.chatPane, expand: () => els.chatExpand },
  wl: { pane: () => els.wlPane, expand: () => els.wlExpand },
  batch: { pane: () => els.batchPane, expand: () => els.batchExpand },
  hist: { pane: () => els.histPane, expand: () => els.histExpand },
};

const DOCKS = Object.keys(EXPANDABLE) as DockName[];

let fullDock: DockName | null = null;

/** The dock with the window, or null. Read by each dock's own control. */
function dockFull(dock: DockName): boolean {
  return fullDock === dock;
}

function setDockFull(dock: DockName, full: boolean) {
  // Nothing to expand into if the dock is shut, and no way back out of it.
  if (full && EXPANDABLE[dock].pane().hidden) return;
  if (!full && fullDock !== dock) return;

  // The class goes on exactly one pane, because the CSS selects "the expanded
  // pane" rather than "the pane named by the attribute" — which CSS cannot do.
  for (const name of DOCKS) {
    EXPANDABLE[name].pane().classList.toggle("dock-full", full && name === dock);
  }
  fullDock = full ? dock : null;
  if (fullDock) els.app.dataset.full = fullDock;
  else delete els.app.dataset.full;
  syncExpandControls();

  // Both viewports just changed between nothing and full height, and both
  // paint only the rows theirs can show — the same reason `setOutputView`
  // does this.
  results.relayout();
  sequenceView.relayout();
}

/**
 * Every dock's expand control agrees with the mode, whoever changed it.
 *
 * One function rather than one per dock. There were two, near-identical, and
 * `Esc` had to call both by name — which is how the third and fourth docks
 * would have arrived with controls that went out of step with the key that
 * undoes them.
 *
 * The chevrons point the way the pane is about to move: left, across the
 * editor, while it is collapsed; right, giving the editor back, while it has
 * the window. That turn is CSS reading `aria-pressed`, so the drawing cannot
 * disagree with the state. The words are in `aria-label`, which is also the
 * tooltip's subject, because an unlabelled glyph is a guess.
 */
function syncExpandControls() {
  for (const name of DOCKS) {
    const btn = EXPANDABLE[name].expand();
    const full = fullDock === name;
    // `aria-pressed` is the state, and it is also what the CSS reads to point
    // the chevrons at the edge the pane is about to move towards.
    btn.setAttribute("aria-pressed", String(full));
    btn.setAttribute("aria-label", full ? "Collapse" : "Expand");
    btn.title = full
      ? "Show the editor again (Esc)"
      : "Hide the editor and use the whole window (Esc comes back)";
  }
}

for (const name of DOCKS) {
  const dock = name;
  EXPANDABLE[dock].expand().onclick = () => setDockFull(dock, !dockFull(dock));
}

/**
 * Leave the expanded view, whichever dock is in it.
 *
 * Returns whether there was one to leave, so an `Esc` handler can tell a key
 * it consumed from one it should pass on.
 */
function collapseFullDock(): boolean {
  if (!fullDock) return false;
  setDockFull(fullDock, false);
  return true;
}

/**
 * Offer the panel only where the server keeps counters to read.
 *
 * A capability and not a check on the engine's name, so a third engine that
 * grows one is an addition here and nothing else. Hidden rather than disabled:
 * a disabled button invites a click and then explains itself, and there is
 * nothing to explain on a connection that was never going to have this.
 */
function syncWorkloadButton() {
  const caps = conns.active()?.capabilities ?? null;
  els.btnWorkload.hidden = !caps?.workloadDigests;
  // Stage 35, same rule: an engine with no plan to show and no session
  // counters to read is not offered the mode. Hidden rather than disabled —
  // there is nothing to explain on a connection that was never going to have
  // it — and the mode is turned off on the way out, so a toggle left on over
  // one connection cannot change what Run does on another.
  const canDiagnose = caps?.diagnose ?? false;
  els.diagnoseLabel.hidden = !canDiagnose;
  if (!canDiagnose && els.diagnoseToggle.checked) {
    els.diagnoseToggle.checked = false;
  }
  paintRunMode();
  // Shut it if the connection that could answer has gone: a dock left open
  // over a connection with no counters is a panel that can only apologise.
  if (els.btnWorkload.hidden && workloadOpen) setWorkloadOpen(false);
  // And re-read if the connection changed under an open one. Every number in
  // that panel belongs to one server, so the switch has to reach it — it
  // cannot be told apart from a repaint by looking at the DOM. The panel owns
  // the identity check, so calling this on every sync costs nothing.
  workload?.connectionChanged();
  // Same rule, same reason: a dock outlives the switch, and a list scoped
  // to "this connection" would go on showing the old one's statements.
  history.connectionChanged();
  // One report per connection: switching hides the other server's and brings
  // this one's back, rather than destroying either.
  if (batchOpen) paintBatchReport();
}

/**
 * Open and close the assistant dock.
 *
 * Same shape as `toggleSchema` on the other side, and for the same reasons:
 * the width lives in a variable the close does not touch, and the pane is
 * `hidden` as well as zero-width so a closed panel cannot take Tab or hold
 * focus.
 *
 * Not remembered across launches, which matches the schema pane and the two
 * splitters. The decision there — recorded at `toggleSchema` — is that
 * starting in a state you cannot remember choosing is a worse first second
 * than reopening something. A 380px column missing from the window on launch,
 * with no memory of having asked for it, is exactly that.
 */
let chatOpen = false;
function toggleChat(open: boolean) {
  chatOpen = open;
  els.app.classList.toggle("chat-closed", !open);
  // Same invariant as every other dock: see `setMigOpen`.
  if (!open) setDockFull("chat", false);
  els.chatPane.hidden = !open;
  els.msplit.hidden = !open;
  els.btnAssistant.setAttribute("aria-pressed", String(open));
  els.btnAssistant.classList.toggle("on", open);
}

const chatPanel = {
  isOpen: () => chatOpen,
  open: () => toggleChat(true),
  close: () => toggleChat(false),
};

/**
 * Where a proposed statement goes when Run is pressed.
 *
 * **The active tab if it is spare, otherwise a new one.** Spare means a buffer
 * nobody has touched: no file behind it, and not dirty — so it still holds
 * exactly the starter text `tabs.create` put there, or nothing. Anything
 * typed, and anything read from a file, is left alone and gets a new tab
 * instead. The rule errs towards a spare tab rather than towards overwriting,
 * because one of those costs a tab and the other costs somebody's work.
 *
 * Either way the SQL is in a buffer before it runs, so the editor shows what
 * ran, undo puts it back, and history records it like anything typed by hand.
 */
function tabForProposal(sql: string): ScriptTab | null {
  if (!tabs.activeConnection()) return null;
  const current = tabs.active();
  const spare =
    current !== null &&
    current.kind === "sql" &&
    current.filePath === null &&
    !tabs.isDirty(current);
  if (spare && current) {
    // One undo step, so the starter text — or whatever was there — comes back
    // with a single Ctrl+Z. `replaceRange` isolates history for exactly this.
    replaceRange(view, {
      from: 0,
      to: view.state.doc.length,
      insert: sql,
      cursor: sql.length,
    });
    return current;
  }
  return tabs.create({ contents: sql });
}

/**
 * The assistant. It writes SQL; you run it — see `assistant.ts` and
 * `assistant.rs` for why that is the design and not a limitation. Run is one
 * click rather than two, and still a click.
 */
const assistant = createAssistant({
  panel: chatPanel,
  log: els.chatLog,
  input: els.chatInput,
  send: els.chatSend,
  clear: els.chatClear,
  close: els.chatClose,
  note: els.chatNote,
  config: () => ({
    provider: settings.aiProvider,
    baseUrl: settings.aiBaseUrl,
    model: settings.aiModel,
    recipe: settings.aiRecipe,
  }),
  context: () => ({
    connectionId: conns.active()?.profile.id ?? null,
    db: tabs.active()?.activeDb ?? null,
  }),
  // Asked of the profile rather than of the backend: the question is "is one
  // attached", which the rail already knows, and a round trip to answer it
  // would make the header wait on the thing it is describing.
  hasDictionary: () => !!conns.active()?.profile.dictionary?.trim(),
  // Any open dictionary tab with unsaved edits, not only this connection's:
  // one file is shared by dev, UAT and production on purpose, so the tab that
  // is dirty may belong to a sibling connection pointing at the same path.
  dictionaryUnsaved: () =>
    tabs.all().some((t) => t.kind === "dictionary" && tabs.isDirty(t)),
  // **Ranks the schema, and goes nowhere else.** `relevance` reads it into a
  // set of words in Rust and drops it. A dictionary tab is not SQL and would
  // only add TOML keys to the ranking, so it is not offered.
  editorSql: () => {
    const tab = tabs.active();
    if (!tab || tab.kind !== "sql") return null;
    const text = view.state.doc.toString();
    return text.trim() ? text : null;
  },
  // None of these close the panel any more. Closing it was how a modal
  // apologised for being in the way; a dock is not, and shutting it after one
  // insert would throw away the conversation that produced the statement.
  insert: (sql) => {
    insertAtCursor(view, sql);
    view.focus();
  },
  openInTab: (sql) => {
    if (!tabs.activeConnection()) {
      results.setMessage("Open a connection first — a script tab belongs to one.");
      return;
    }
    tabs.create({ contents: sql });
  },
  run: (sql) => {
    const tab = tabForProposal(sql);
    if (!tab) {
      results.setMessage("Open a connection first — a statement runs against one.");
      return;
    }
    void run(sql, 0, "Assistant");
  },
  // Asked per block as it is drawn, so a statement proposed before you
  // connected is offered properly once you have.
  canRun: () => connected && tabs.activeConnection() !== null,
  // So history can say a statement came from the assistant rather than from you.
  remember: (sql) => void api.rememberProposal(sql).catch(() => {}),
});

els.btnAssistant.onclick = () => {
  if (chatPanel.isOpen()) chatPanel.close();
  else void assistant.open();
};

// ---------------------------------------------------- integrations, and warming
//
// An agent CLI is off until it is turned on. Turning one on is what makes it
// worth probing at startup: the answer is then already there when the person
// asks a question, and nothing at all is spawned for an integration that is
// off — which is the whole point of the switch.

/** The last probe result per CLI. Null while one is in flight. */
const cliStatus = new Map<Recipe, CliStatus | null>();

/** What to say about a CLI, from a probe that may have failed outright. */
function cliNote(recipe: Recipe, status: CliStatus | null): string {
  if (!status) return `Could not ask ${cliLabel(recipe)} whether it is ready.`;
  if (status.detail) return status.detail;
  return `${cliLabel(recipe)} is installed and signed in.`;
}

/** What the rail calls this feature, in one place: the markup has the same
 *  string, and `paintAssistantButton` puts it back after every probe. */
const ASSISTANT_TIP = "Ask the AI assistant (Ctrl+K)";

/**
 * The assistant button's state.
 *
 * Only a CLI provider can be "starting" or "not ready" before you click: an
 * HTTP provider has nothing to find out that a probe could tell us. The button
 * is never disabled — opening the panel is how you read *why* it is not ready,
 * and a dead button with a tooltip is worse than a live one that explains
 * itself.
 */
function paintAssistantButton() {
  const recipe = settings.aiProvider === "localCli" ? settings.aiRecipe : null;
  // Activity is the whole control tracing its outline, the same as a rail
  // connection — it was an 8px corner spinner, for the same fact (Stage 34 §7).
  const spinner = els.btnAssistant.querySelector(".busy-outline");
  if (!recipe) {
    spinner?.remove();
    els.btnAssistant.title = ASSISTANT_TIP;
    return;
  }

  const status = cliStatus.get(recipe);
  if (status === null) {
    // Probing. The same spinner the rail and the tree use.
    // 8 is `.rail-cog`'s own border-radius, which the outline traces.
    if (!spinner) els.btnAssistant.append(busyOutline(8));
    els.btnAssistant.title = `Checking ${cliLabel(recipe)}…`;
    return;
  }

  spinner?.remove();
  const ready = status?.installed === true && status?.signedIn === true;
  // **A CLI that is not ready carries no mark** (Stage 34 §7). The title
  // below says exactly what is wrong and the panel says it again with the
  // command to run, which is where a reason belongs; the amber dot that used
  // to sit in the corner was permanent, actionless, and in the corner the
  // other marks now use.
  // **The button is named for what it does, and the provider is the second
  // line.** It used to read "Ask Claude Code" or "Ask Copilot CLI", which
  // named the program we happen to shell out to rather than the feature the
  // rail is offering — and which disagreed with the same button's own
  // tooltip on an HTTP provider, with the dock head it opens ("Assistant"),
  // and with Ctrl+K's entry in the shortcut list. Which CLI answers is still
  // worth knowing with two of them installed, so it stays, below.
  els.btnAssistant.title = ready
    ? `${ASSISTANT_TIP}\nAnswered by ${cliLabel(recipe)}`
    : `${cliNote(recipe, status ?? null)} (Ctrl+K)`;
}

/** Probe one CLI and remember the answer. Costs nothing — no model call. */
async function warmCli(recipe: Recipe) {
  cliStatus.set(recipe, null);
  paintAssistantButton();
  // A failed probe is recorded as a failed probe, not as an exception: being
  // unable to ask is one of the states the button has to show.
  const status = await api.assistantCliProbe(recipe).catch(() => null);
  cliStatus.set(recipe, status);
  paintAssistantButton();
  drawIntegrations();
}

/**
 * One status row: a light, what it is, what it is for, and its control.
 *
 * Shared by the command-line agents and by Flyway, because they are the same
 * kind of thing — a program on this machine that we run — and each answers the
 * same three questions: is it installed, where is it, is it ready. They used to
 * be filed in different tabs under different headings, which is what made
 * Settings feel arbitrary.
 */
function toolRow(opts: {
  name: string;
  state: "ready" | "off" | "problem" | "checking";
  detail: string;
}): HTMLElement {
  const row = document.createElement("div");
  row.className = `tool-row state-${opts.state}`;

  const dot = document.createElement("span");
  dot.className = "tool-dot";
  // The state is in the text as well as the colour. A dot alone asks the
  // person to remember which colour meant what, and fails outright for anyone
  // who cannot tell two of them apart.
  dot.setAttribute("aria-hidden", "true");

  const who = document.createElement("span");
  who.className = "tool-who";
  const name = document.createElement("b");
  name.textContent = opts.name;
  const detail = document.createElement("span");
  detail.className = "tool-detail";
  detail.textContent = opts.detail;
  who.append(name, detail);

  row.append(dot, who);
  return row;
}

/**
 * Flyway's row, in Migrations: the same shape as an agent's.
 *
 * Asked **when the pane is opened**, and again when the command is edited,
 * because running Flyway costs a JVM start and no other pane needs the answer.
 * `flywaycli::resolve` cannot stand in for it: off Windows it leaves the search
 * to the operating system, so it reports "not found" either way.
 */
// `null`, not `""`: an empty path is a real setting — "whatever is on the
// PATH" — so using it as the "not asked yet" sentinel meant the row never drew
// for anyone who had not typed a custom path, which is nearly everyone. Found
// by the test that opens the pane on a default install.
let flywayAsked: string | null = null;
async function drawFlywayRow(force = false) {
  const program = settings.flywayPath;
  if (!force && flywayAsked === program) return;
  flywayAsked = program;

  els.setFlywayRow.replaceChildren(
    toolRow({ name: "Flyway", state: "checking", detail: "Checking…" }),
  );
  els.setFlywayRow
    .querySelector(".tool-detail")
    ?.append(Object.assign(document.createElement("span"), { className: "spinner" }));

  const found = await api.flywayVersion(program).catch((err) => String(err));
  // Resolved against what is configured *now*: editing the command twice in
  // quick succession must not let the slower answer win.
  if (flywayAsked !== program) return;
  const ok = found.startsWith("Flyway");
  els.setFlywayRow.replaceChildren(
    toolRow({ name: "Flyway", state: ok ? "ready" : "problem", detail: found }),
  );
}

/** The command-line agents: one row per CLI, off by default. */
function drawIntegrations() {
  const rows = ([ "claude", "copilot" ] as Recipe[]).map((recipe) => {
    const enabled = settings.cliEnabled.includes(recipe);
    const status = cliStatus.get(recipe);
    const state = !enabled
      ? "off"
      : status === null
        ? "checking"
        : status?.installed && status?.signedIn
          ? "ready"
          : "problem";
    const row = toolRow({
      name: cliLabel(recipe),
      state,
      detail: !enabled ? "Off." : status === null ? "Checking…" : cliNote(recipe, status ?? null),
    });
    row.classList.add("integration");
    row.dataset.recipe = recipe;

    const label = document.createElement("label");
    label.className = "toggle";
    const box = document.createElement("input");
    box.type = "checkbox";
    box.checked = enabled;
    box.onchange = () => {
      settings.cliEnabled = box.checked
        ? [...settings.cliEnabled, recipe]
        : settings.cliEnabled.filter((r) => r !== recipe);
      // Turning one off also stops it being where questions go. Leaving the
      // provider pointed at a disabled integration would be a setting that
      // contradicts itself.
      if (!box.checked && settings.aiRecipe === recipe) {
        settings.aiProvider = "anthropic";
        settings.aiRecipe = null;
        settings.aiBaseUrl = AI_PRESETS[0]!.baseUrl;
        settings.aiModel = AI_PRESETS[0]!.model;
      }
      saveSettings(settings);
      if (box.checked) void warmCli(recipe);
      else cliStatus.delete(recipe);
      drawIntegrations();
      // Unconditional, and both ways round: the provider list *is* the set of
      // enabled integrations plus the HTTP ones, so turning one on has to add
      // its option, not only change its note. Found by a test that enabled one
      // and then looked for it in the list.
      applyAiSettings();
      paintAssistantButton();
    };
    // The name is already the row's title, so the box is labelled by what it
    // does rather than repeating it.
    label.setAttribute("aria-label", `Use ${cliLabel(recipe)}`);
    label.append(box);

    if (state === "checking") {
      row
        .querySelector(".tool-detail")
        ?.append(Object.assign(document.createElement("span"), { className: "spinner" }));
    }

    row.append(label);
    return row;
  });
  els.setIntegrations.replaceChildren(...rows);
}

drawIntegrations();
// Warm whatever is already on, without blocking the window: an assistant that
// is not ready yet is not an app that cannot open.
for (const recipe of settings.cliEnabled) void warmCli(recipe);

// --- assistant configuration ------------------------------------------------

/**
 * Presets fill the fields; the fields are what actually count.
 *
 * "Other OpenAI-compatible" is a real entry rather than an escape hatch: the
 * two adapters cover every server that speaks one of the two shapes, and a
 * base URL is all that separates Ollama from Groq.
 */
/**
 * Fill the provider list, leaving out CLI presets whose integration is off.
 *
 * Rebuilt rather than hidden: an option that is present but unusable is a
 * question the person has to answer twice.
 */
function drawAiPresets() {
  els.setAiPreset.replaceChildren();
  for (const [i, preset] of AI_PRESETS.entries()) {
    if (preset.needsIntegration && !settings.cliEnabled.includes(preset.needsIntegration)) {
      continue;
    }
    els.setAiPreset.append(new Option(preset.label, String(i)));
  }
}

/** Which preset the current settings look like, for the select. */
function matchingPreset(): number {
  const i = AI_PRESETS.findIndex(
    (p) =>
      p.provider === settings.aiProvider &&
      // The CLI presets share an empty base URL, so the recipe is what tells
      // them apart; the HTTP ones have no recipe and are matched by URL.
      (p.provider === "localCli"
        ? p.recipe === settings.aiRecipe
        : p.baseUrl === settings.aiBaseUrl),
  );
  // Falls back to "Other", which is where a hand-edited base URL belongs.
  return i === -1 ? AI_PRESETS.length - 1 : i;
}

/** What is stored for the provider currently selected. */
async function refreshAiNote() {
  els.setAiModel.placeholder = AI_PRESETS[matchingPreset()]?.modelHint ?? "model name";

  // A CLI has no key and no URL to report on: what matters is whether it is
  // installed and signed in, which is a different question with a different
  // command. The key and base-URL fields are hidden rather than left there
  // looking optional.
  const cli = settings.aiProvider === "localCli" ? settings.aiRecipe : null;
  els.aiHttpFields.hidden = cli !== null;
  if (cli) {
    els.setAiNote.textContent = "Checking…";
    const status = await api.assistantCliProbe(cli).catch(() => null);
    els.setAiNote.textContent = cliNote(cli, status);
    return;
  }

  try {
    const s = await api.assistantStatus(settings.aiProvider as Provider, settings.aiBaseUrl);
    const parts = [s.hasKey ? "A key is stored." : "No key stored."];
    if (s.local) {
      // The genuinely better property of a local model, and the reason to
      // offer one at all.
      parts.push("This server is on your machine — nothing leaves it.");
    }
    if (!s.ready) parts.push("The assistant is off until a key is set.");
    els.setAiNote.textContent = parts.join(" ");
  } catch (err) {
    els.setAiNote.textContent = String(err);
  }
}

function applyAiSettings() {
  drawAiPresets();
  els.setAiPreset.value = String(matchingPreset());
  els.setAiBase.value = settings.aiBaseUrl;
  els.setAiModel.value = settings.aiModel;
  void refreshAiNote();
}

els.setAiPreset.onchange = () => {
  const preset = AI_PRESETS[Number(els.setAiPreset.value)];
  if (!preset) return;
  settings.aiProvider = preset.provider;
  settings.aiRecipe = preset.recipe ?? null;
  settings.aiBaseUrl = preset.baseUrl;
  // Only overwrite the model when the preset knows one. Clearing it for a local
  // server is deliberate: which models that machine has pulled is not knowable
  // from here, and a guess produces a confident 404.
  settings.aiModel = preset.model;
  saveSettings(settings);
  applyAiSettings();
  paintAssistantButton();
  if (preset.recipe && cliStatus.get(preset.recipe) === undefined) {
    void warmCli(preset.recipe);
  }
};

for (const el of [els.setAiBase, els.setAiModel]) {
  el.onchange = () => {
    settings.aiBaseUrl = els.setAiBase.value.trim();
    settings.aiModel = els.setAiModel.value.trim();
    saveSettings(settings);
    void refreshAiNote();
  };
}

els.setAiSave.onclick = async () => {
  if (settings.aiProvider === "localCli") return;
  try {
    await api.assistantSetKey(settings.aiProvider as Provider, els.setAiKey.value);
    // Cleared immediately: the field exists to hand the key over, not to hold it.
    els.setAiKey.value = "";
    await refreshAiNote();
  } catch (err) {
    els.setAiNote.textContent = String(err);
  }
};

els.setAiForget.onclick = async () => {
  if (settings.aiProvider === "localCli") return;
  try {
    await api.assistantSetKey(settings.aiProvider as Provider, null);
    els.setAiKey.value = "";
    await refreshAiNote();
  } catch (err) {
    els.setAiNote.textContent = String(err);
  }
};

// After the handlers, and after `settings` exists — this reads it.
applyAiSettings();

els.setLicences.onclick = async () => {
  els.setLicences.disabled = true;
  try {
    showValue("Third-party licences", await api.thirdPartyLicenses());
  } catch (err) {
    // A source build has no generated file, and the error says how to make one.
    showValue("Third-party licences", String(err));
  } finally {
    els.setLicences.disabled = false;
  }
};

/** The running version, which every check reports whatever else it finds. */
async function showVersion() {
  try {
    const s = await api.updateCheck();
    els.setVersion.textContent =
      s.type === "unsupported"
        ? `Version unknown \u2014 ${s.reason}`
        : `Running version ${s.current}.`;
  } catch {
    els.setVersion.textContent = "Version unavailable.";
  }
}

/**
 * The manual check. The boot check is silent by design, which leaves no way to
 * ask again after being offline — this is that way.
 */
els.setCheckUpdate.onclick = async () => {
  els.setCheckUpdate.disabled = true;
  els.setUpdateNote.hidden = false;
  els.setUpdateNote.textContent = "Checking\u2026";
  try {
    const s = await api.updateCheck();
    if (s.type === "available") {
      els.setUpdateNote.textContent = `Version ${s.version} is available.`;
      els.settingsDialog.close();
      await offerUpdate(s);
    } else if (s.type === "unsupported") {
      els.setUpdateNote.textContent = s.reason;
    } else {
      els.setUpdateNote.textContent = `You are on the latest version (${s.current}).`;
    }
  } catch (err) {
    els.setUpdateNote.textContent = String(err);
  } finally {
    els.setCheckUpdate.disabled = false;
  }
};

applySettings();

// Saved connections appear in the rail immediately, disconnected. Nothing is
// contacted until the user clicks one.
void conns.loadSaved();

// --- self-update -----------------------------------------------------------

/**
 * Ask once at boot whether there is anything newer, and *only* show a button.
 *
 * Checking is automatic; installing is not, and the two are deliberately
 * different in kind. Nothing is downloaded, nothing is applied, and nothing
 * interrupts: the app that greets you with a modal before you have opened it is
 * the one everybody learns to dismiss without reading.
 *
 * A failed check stays quiet. Being offline is the ordinary case, and it is not
 * news — the button simply does not appear.
 */
async function checkForUpdate() {
  let status;
  try {
    status = await api.updateCheck();
  } catch {
    return;
  }
  if (status.type !== "available") return;

  els.btnUpdate.hidden = false;
  els.btnUpdate.textContent = `Update to ${status.version}`;
  els.btnUpdate.title = `You are running ${status.current}.`;
  els.btnUpdate.onclick = () => void offerUpdate(status);
}

/**
 * Ask, then install only on a yes. Declining leaves the button where it was.
 *
 * **The release notes are a document, so they are drawn as one.** They are a
 * GitHub release body — Markdown — and were being shown as the characters
 * they are typed with: `## Install`, `**Windows**`, stray backticks. That reads
 * as the app failing to draw something rather than as a document.
 *
 * `renderMarkdown` builds nodes and never parses HTML, which matters here more
 * than anywhere else in the app: this text arrives from the network, and only
 * the *installer bytes* are signature-checked. Nothing verifies the notes.
 *
 * The app's own sentences stay separate paragraphs above and below, so nothing
 * the endpoint sends can be mistaken for something the app is telling you —
 * particularly the warning about unsaved work, which has to be ours.
 */
async function offerUpdate(status: Extract<UpdateStatus, { type: "available" }>) {
  const notes = status.notes?.trim();

  const body = document.createDocumentFragment();
  body.append(
    elem(
      "p",
      "",
      `You are running ${status.current}.` +
        (status.date ? ` ${status.version} was released ${status.date.slice(0, 10)}.` : ""),
    ),
  );
  if (notes) {
    const box = elem("div", "ask-notes");
    box.append(renderMarkdown(notes));
    body.append(box);
  }
  body.append(
    elem(
      "p",
      "",
      "The app will close while it installs, then reopen. " +
        "Unsaved scripts are not saved for you.",
    ),
  );

  const answer = await choose(`Update to ${status.version}?`, body, [
    { value: "install", label: "Download and install", primary: true },
    { value: "later", label: "Not now" },
  ]);
  if (answer !== "install") return;

  els.btnUpdate.disabled = true;
  els.btnUpdate.textContent = "Downloading\u2026";
  try {
    // On Windows this hands over to the installer and may never return.
    await api.updateInstall();
  } catch (err) {
    els.btnUpdate.disabled = false;
    els.btnUpdate.textContent = `Update to ${status.version}`;
    await choose("The update could not be installed", String(err), [
      { value: "ok", label: "Close", primary: true },
    ]);
  }
}

void checkForUpdate();

// Dropping a file onto the window opens it. Tauri intercepts drag-and-drop at
// the webview level, so the HTML5 drop events never fire — this is the only
// way to receive them.
void getCurrentWebview().onDragDropEvent((event) => {
  if (event.payload.type === "drop") {
    void files.openPaths(event.payload.paths);
  }
});

// Quitting with unsaved work must ask first. `preventDefault` keeps the window
// open while we do.
void getCurrentWindow().onCloseRequested(async (event) => {
  if (!(await files.confirmQuit())) {
    event.preventDefault();
    return;
  }
  // **And quitting mid-job.** A schema export or a batch run holds its own
  // connection and is writing files; quitting killed it silently until Stage
  // 23 §6.6. Asked after the unsaved-work question rather than before, because
  // losing edits is the worse of the two and should be the first thing read.
  if (!(await confirmQuitWithJob())) {
    event.preventDefault();
    return;
  }
  // Last chance: the debounce may still be holding the most recent keystrokes.
  await session.flush();
});

// --- tab keybindings, at window level so they work even when the tab bar has
// focus. Ctrl+W in particular must be intercepted or the webview may act on it.
/**
 * What the webview would otherwise swallow.
 *
 * **This is the gap the logbook exists to close.** In `mise dev` an uncaught
 * error lands in the dev server's runtime log, which is where three of the
 * bugs in `regressions.spec.ts` were found. In a packaged build there is no
 * such log and no console anybody will open: the error simply vanishes, and
 * the user reports "it did nothing".
 *
 * Both handlers only record. Neither swallows the event — `preventDefault` is
 * never called — because a logbook that changes what the app does is no
 * longer a logbook.
 */
window.addEventListener("error", (e) => {
  const where = e.filename ? ` at ${e.filename}:${e.lineno}:${e.colno}` : "";
  note("error", "ui", `uncaught ${String(e.message)}${where}`, true);
});

window.addEventListener("unhandledrejection", (e) => {
  const reason = e.reason as unknown;
  const text =
    reason instanceof Error ? `${reason.name}: ${reason.message}` : String(reason);
  note("error", "ui", `unhandled rejection: ${text}`, true);
});

/**
 * Escape leaves the expanded panel.
 *
 * A mode that hides your editor needs a way out that is not a button you have
 * to go and find, which is why `Expand`'s own tooltip names this key. It is a
 * separate listener from the shortcut map below because that one returns
 * immediately unless Ctrl or Meta is held.
 *
 * It cannot swallow an Escape meant for anything else: it answers only while
 * some dock is actually expanded, and says so by returning whether it acted.
 */
window.addEventListener("keydown", (e) => {
  if (e.key !== "Escape") return;
  if (e.ctrlKey || e.metaKey || e.altKey || e.shiftKey) return;
  if (els.dialog.open || els.settingsDialog.open) return;
  if (collapseFullDock()) e.preventDefault();
});

window.addEventListener("keydown", (e) => {
  if (!(e.ctrlKey || e.metaKey) || e.altKey) return;
  // Any open dialog owns the keyboard. Ctrl+T inside the connection form should
  // not open a tab behind it, and `showModal()` on an already-open dialog
  // throws — which is what Ctrl+H would otherwise do to the history list.
  // The assistant is deliberately absent from this list. It is a pane now, not
  // a modal, so it does not own the keyboard — Ctrl+B and Ctrl+T have to keep
  // working while you are reading a proposed query, which is the whole point
  // of it not being a modal. Its own textarea stops `Enter` from reaching
  // anything else, and that is the only key it needs.
  // Query history is absent from this list on purpose: it is a dock now, not
  // a dialog, and `Ctrl+T` while you are reading it should open a tab.
  if (els.dialog.open || els.settingsDialog.open) {
    return;
  }

  if (e.key === "p" || e.key === "P") {
    e.preventDefault();
    // Filtering a pane that is not on screen would do nothing visible, so the
    // shortcut opens it. Asking to filter is asking to see.
    if (!schemaOpen) toggleSchema(true);
    els.treeFilter.focus();
    els.treeFilter.select();
  } else if (e.key === "b" || e.key === "B") {
    e.preventDefault();
    // **Shift makes it the batch runner.** `Ctrl+B` has toggled the schema
    // since Stage 12, so Stage 23 took the modifier rather than the letter —
    // and this branch has to read `shiftKey`, because it matches both cases of
    // the letter and would otherwise answer both shortcuts.
    if (e.shiftKey) {
      // Asking to run a folder is asking to see the report it produces, so
      // the dock comes with it — the same move `Ctrl+P` makes for the schema.
      setBatchOpen(true);
      openSqlFiles();
    }
    else toggleSchema(!schemaOpen);
  } else if (e.key === "k" || e.key === "K") {
    e.preventDefault();
    // A toggle, like Ctrl+B. The panel takes width while it is open, so the
    // shortcut that opens it has to be the one that gives the width back.
    if (chatPanel.isOpen()) chatPanel.close();
    else void assistant.open();
  } else if (e.key === "j" || e.key === "J") {
    e.preventDefault();
    // The conventional key for the panel at the bottom, and the one thing
    // somebody reaching for vertical space in a hurry will try.
    setResultsShut(!resultsShut);
  } else if ((e.key === "m" || e.key === "M") && e.shiftKey) {
    // Stage 28: the migrations panel. **Shift is required**, read rather than
    // implied: plain Ctrl+M is CodeMirror's tab-focus toggle, and this branch
    // matches both cases of the letter.
    e.preventDefault();
    setMigOpen(!migOpen);
  } else if (e.key === "h" || e.key === "H") {
    e.preventDefault();
    // A toggle, like `Ctrl+K` and `Ctrl+Shift+M`: the panel takes width while
    // it is open, so the shortcut that opens it has to give the width back.
    void history.toggle();
  } else if (e.key === "t" || e.key === "T") {
    e.preventDefault();
    tabs.create();
  } else if (e.key === "w" || e.key === "W") {
    e.preventDefault();
    const t = tabs.active();
    if (t) void tabs.close(t.id);
  } else if (e.key === "Tab") {
    e.preventDefault();
    tabs.cycle(e.shiftKey ? -1 : 1);
  } else if (/^[1-9]$/.test(e.key)) {
    e.preventDefault();
    tabs.activateIndex(Number(e.key) - 1);
  } else if (e.key === "o" || e.key === "O") {
    e.preventDefault();
    void files.openViaDialog();
  } else if (e.key === "s" || e.key === "S") {
    e.preventDefault();
    void saveActive(e.shiftKey);
  }
});

/**
 * Save the active tab, whichever kind it is.
 *
 * # Why this is a function and not two lines in the keymap
 *
 * It used to be two lines in the keymap, and they read
 * `if (!t || t.kind !== "sql") return;`. **Ctrl+S is the only save path in
 * this app** — there is no File menu and no Save button — so a dictionary tab
 * could not be saved at all. Every note an MCP client wrote into it was
 * unreachable, and the assistant and MCP both read the *file*, so the whole
 * `put_notes` flow dead-ended one keystroke before the end.
 *
 * Stage 25 said it worked. Its §4 describes the dictionary as "an ordinary
 * file-backed tab — same `OpenedFile`, so Ctrl+S, the modification-time guard,
 * the line endings and the BOM are the ones `files.rs` already has", and
 * milestone D7 is "the file opens in a tab, **saves with Ctrl+S**". All of that
 * was true of `files.save`, which has never looked at a tab's kind; none of it
 * was true of the guard in front of it. Every Ctrl+S test in the suite is on a
 * SQL tab, so nothing held the claim. Stage 30 §8.
 */
async function saveActive(saveAs: boolean) {
  const tab = tabs.active();
  if (!tab) return;

  if (tab.kind === "dictionary" && saveAs) {
    // **Refused rather than allowed.** `markSaved` repoints the tab at
    // whatever was written, while the connection's profile still names the old
    // file — so a copy made to be safe would quietly become the file Ctrl+S
    // writes, and the dictionary the assistant reads would stop receiving
    // edits with nothing on screen saying so.
    showNote(
      "A dictionary is saved in place: its path belongs to the connection, not to this tab. " +
        "Copy the file outside db-query if you want one.",
    );
    return;
  }

  const saved = saveAs ? await files.saveAs(tab) : await files.save(tab);
  // A saved dictionary is a different dictionary. `refreshNote` already took
  // the tree's dots and the band — see `refreshFileNote` — and this is the one
  // thing outside the editor pane that was describing the buffer: the chat's
  // standing promise about what is sent.
  if (saved && tab.kind === "dictionary") assistant.refreshNote();
}

els.btnCloseResults.onclick = () => {
  const tab = tabs.active();
  if (tab) closeAllResults(tab);
};

els.lintOn.onchange = () => applyLintSetting(true);
els.wrapOn.onchange = () => {
  settings.wrapText = els.wrapOn.checked;
  saveSettings(settings);
  applyWrapSetting();
};
applyLintSetting(true);

results.setMessage("No connection. Use + in the left rail to add one.");
syncBusy();

// --------------------------------------------------------------- MCP server
//
// A tool outside this app can put a query in the editor, and write notes into
// the dictionary beside it. It cannot run one, and it cannot save either —
// see `src-tauri/src/mcp.rs`, where the absence of an execute tool is the
// design rather than a gap.

/**
 * Tell the backend which connection an MCP client sees.
 *
 * The backend deliberately holds no ambient "current connection" — a command
 * that resolves its own target can be raced onto the wrong server by a UI
 * switch. This is the exception, and it is narrow: nothing that executes reads
 * it, and it is pushed from here because the visible workspace is a fact only
 * the UI has.
 *
 * Fire and forget. The MCP server is off unless someone turned it on, so the
 * command failing means nothing was listening anyway.
 */
function setMcpFocus(connectionId: string | null) {
  void api.mcpSetFocus(connectionId).catch(() => {});
}

/**
 * A query arrived from an MCP client: a new tab, focused, **never run**.
 *
 * The connection id travels with the payload rather than being assumed, so a
 * query aimed at one server cannot land in another's workspace because the user
 * switched while the tool was thinking. If that connection is gone the query is
 * not silently dropped — it is reported, since the client has already been told
 * it was placed.
 */
void listen<McpPutQuery>(MCP_PUT_QUERY_EVENT, (event) => {
  const { sql, connectionId } = event.payload;
  const target = conns.get(connectionId);
  if (!target) {
    results.setMessage(
      "A query arrived from an MCP client for a connection that is no longer open.",
    );
    return;
  }

  const tab = tabs.create({ connectionId, contents: sql, origin: "mcp" });
  const visible = tabs.activeConnection() === connectionId;
  if (visible) {
    view.focus();
    results.setMessage(
      `${tab.title} was added by an MCP client. Nothing has been run — read it first.`,
    );
  } else {
    // Created on the right connection regardless, so switching there finds it.
    results.setMessage(
      `An MCP client added a query to ${target.profile.name}, which is not the ` +
        "workspace on screen.",
    );
  }
  session.schedule();
});

/**
 * An MCP client is asking about this window (Stage 36).
 *
 * **Why the window answers rather than Rust**: a tab's title and its rows live
 * here and nowhere else. Rust holds a `TabSession` per tab — a connection, a
 * database, a running flag — but never the result, which is decoded into the
 * grid and stays in the frontend.
 *
 * Every path answers, including the ones that give up: the tool is waiting on
 * a ten-second timeout, and an unanswered question is the one failure mode a
 * client cannot tell apart from a hung app.
 */
void listen<McpAskWorkspace>(MCP_ASK_WORKSPACE_EVENT, (event) => {
  const ask = event.payload;
  const answer = (a: McpWorkspaceAnswer) =>
    void api.mcpWorkspaceAnswered(ask.request, a).catch(() => {});
  try {
    if (ask.kind === "tabs") {
      answer({ tabs: openTabsForMcp() });
      return;
    }
    if (ask.kind === "chart") {
      answer(chartTabForMcp(ask));
      return;
    }
    answer(tabResultForMcp(ask.tabId, ask.maxRows));
  } catch (e) {
    // A thrown error here would leave the client waiting out its timeout for
    // no reason. Say what happened instead.
    answer({ problem: `db-query could not answer: ${String(e)}` });
  }
});

/**
 * Chart one tab's result on a client's behalf, and say what was drawn.
 *
 * **It runs nothing.** The rows are the ones the user already asked for; this
 * arranges them into a picture and switches that tab to the view that shows
 * it. The same line `put_query` draws, for the same reason — an agent does not
 * get to decide that a query against somebody's database is worth running.
 *
 * It writes to `tab.chart` exactly as the strip does, so what a client asked
 * for is afterwards sitting in the controls the user can see and change. A
 * configuration applied invisibly would be a chart nobody could account for.
 */
function chartTabForMcp(ask: {
  tabId: string;
  by?: string;
  measure?: string;
  of?: string;
  form?: string;
}): McpWorkspaceAnswer {
  const tab = tabs.all().find((t) => t.id === ask.tabId && t.kind === "sql");
  if (!tab) return { problem: "That tab is not open. Call list_tabs for what is." };
  if (!tab.result) return { problem: "Nothing has been run in that tab yet." };

  const sets = resultSets(tab.result);
  const index = sets.includes(tab.activeResultIndex) ? tab.activeResultIndex : sets[0];
  const outcome = index === undefined ? undefined : tab.result.statements[index]?.outcome;
  if (!outcome || outcome.type !== "rows") {
    return { problem: "That tab's run returned no result set to chart." };
  }

  // Only what was named. Leaving the rest alone is what makes a half-specified
  // request behave like a user who set one control and not the others.
  if (ask.by !== undefined) tab.chart.by = ask.by;
  if (ask.measure !== undefined) {
    tab.chart.measure = ask.measure === "sum" ? "sum" : ask.measure === "avg" ? "avg" : "count";
    tab.chart.of = ask.measure === "count" ? null : (ask.of ?? tab.chart.of);
  } else if (ask.of !== undefined) {
    tab.chart.of = ask.of;
  }
  if (ask.form !== undefined) {
    tab.chart.form = ask.form === "donut" ? "donut" : ask.form === "bars" ? "bars" : "auto";
  }
  // A chart configured from outside is a different chart, so it stops being
  // whatever pin was standing in for the live one.
  tab.chart.grouped = null;
  tab.chart.pinnedAs = null;
  tab.activeResultIndex = index;

  const plan = planChart(
    { columns: outcome.columns, rows: outcome.rows, truncated: outcome.truncated },
    { by: tab.chart.by, of: tab.chart.of, measure: tab.chart.measure, form: tab.chart.form },
  );
  if (plan.form === "none") return { problem: plan.why };

  // The view follows, so the user sees what was asked for rather than finding
  // it later. Only for the tab in front of them: switching somebody's screen
  // to a background tab would be a different and worse thing to do.
  tab.outputView = "chart";
  if (isFocused(tab)) {
    showResults(tab);
    results.relayout();
  }

  const total = plan.groups.reduce((n, g) => n + Math.max(0, g.value), 0);
  return {
    chart: {
      title: chartTitle(plan),
      form: plan.form,
      by: plan.by,
      of: plan.of,
      measure: plan.measure,
      groups: plan.groups.map((g) => ({
        label: g.label,
        value: g.value,
        share: total > 0 ? `${((g.value / total) * 100).toFixed(1)}%` : "0%",
      })),
      folded: plan.folded,
      truncated: outcome.truncated,
      refused: plan.refused,
    },
  };
}

/** Every open tab, with enough for a client to choose one. */
function openTabsForMcp(): McpTabInfo[] {
  const activeId = tabs.active()?.id ?? null;
  return tabs
    .all()
    .filter((tab) => tab.kind === "sql")
    .map((tab) => {
      const connection = tab.connectionId ? conns.get(tab.connectionId) : null;
      const sets = tab.result ? resultSets(tab.result) : [];
      const rows = sets.reduce((sum, i) => {
        const outcome = tab.result?.statements[i]?.outcome;
        return sum + (outcome?.type === "rows" ? outcome.rows.length : 0);
      }, 0);
      return {
        id: tab.id,
        title: tab.title,
        connectionId: tab.connectionId ?? "",
        connectionName: connection?.profile.name ?? "",
        database: tab.activeDb ?? null,
        active: tab.id === activeId,
        running: tab.busy,
        hasResult: sets.length > 0,
        rows,
        origin: tab.origin ?? null,
      };
    });
}

/**
 * One tab's result, capped.
 *
 * The cap is applied here, where the rows are, rather than after they have
 * crossed the IPC boundary — sending five thousand rows in order to drop
 * 4,800 of them would be the same mistake the grid's own budget exists to
 * avoid. `totalRows` says what was left behind, so a client is never quietly
 * reading part of an answer.
 */
function tabResultForMcp(tabId: string, maxRows: number): McpWorkspaceAnswer {
  const tab = tabs.all().find((t) => t.id === tabId);
  if (!tab) return { tab: null };

  const connection = tab.connectionId ? conns.get(tab.connectionId) : null;
  const out: McpTabResult = {
    id: tab.id,
    title: tab.title,
    connectionId: tab.connectionId ?? "",
    connectionName: connection?.profile.name ?? "",
    sets: [],
    error: null,
  };

  if (tab.busy) {
    out.error = "That tab is still running. Read it once it has finished.";
    return { tab: out };
  }
  if (tab.error) {
    out.error = tab.error;
    return { tab: out };
  }
  if (!tab.result) {
    out.error = "Nothing has been run in that tab yet. This server cannot run it \u2014 the user does.";
    return { tab: out };
  }

  // An error the statement itself returned is part of the answer, not a
  // failure of this call: "it ran and the server refused it" is exactly what a
  // client needs to know.
  const failed = tab.result.statements.find((st) => st.outcome.type === "error");
  if (failed && failed.outcome.type === "error") out.error = failed.outcome.message;

  for (const index of resultSets(tab.result)) {
    const statement = tab.result.statements[index];
    if (!statement || statement.outcome.type !== "rows") continue;
    const { columns, rows, truncated } = statement.outcome;
    const set: McpResultSet = {
      statement: statement.effectiveSql ?? statement.sql,
      columns: columns.map((c) => c.name),
      rows: rows.slice(0, maxRows).map((row) => row.map(cellText)),
      totalRows: rows.length,
      truncatedInApp: truncated,
    };
    out.sets.push(set);
  }
  return { tab: out };
}

/**
 * Notes arrived from an MCP client: merged into the dictionary **buffer**,
 * never into the file.
 *
 * The one tool that writes anything, and this is where its restraint lives.
 * The agent sends structure; Rust composes the TOML against the text as it
 * stands *this instant* — so notes that arrive mid-sentence land in front of
 * whatever is being typed rather than behind it — and the result is a dirty
 * tab somebody reads and saves. Ctrl+Z undoes the lot in one go.
 *
 * Unlike `put_query`, the client is **told what happened**. A tab that failed
 * to arrive is visible the moment you look at the window; a note that failed
 * to merge is not, and a note nobody notices is missing is the failure this
 * stage exists to prevent. The call is waiting on `mcpNotesLanded`, so every
 * path out of here answers it — including the ones that give up.
 */
void listen<McpPutNotes>(MCP_PUT_NOTES_EVENT, (event) => void notesFromMcp(event.payload));

async function notesFromMcp(payload: McpPutNotes) {
  const { request, connectionId, database, tables, replace } = payload;
  const answer = (outcome: McpNotesOutcome) =>
    void api.mcpNotesLanded(request, outcome).catch(() => {});
  const giveUp = (problem: string) => {
    results.setMessage(problem);
    answer({ applied: [], skipped: [], problem });
  };

  const entry = conns.get(connectionId);
  if (!entry) {
    giveUp("Notes arrived from an MCP client for a connection that is no longer open.");
    return;
  }

  let tab: ScriptTab;
  let merged: DictionaryMerged;
  try {
    tab = await dictionaryTabFor(entry, tabs.activeConnection() === connectionId);
    merged = await api.dictionaryMerge(tabs.textOf(tab), database, tables, replace);
  } catch (err) {
    giveUp(String(err));
    return;
  }

  const wrote = merged.applied.filter((a) => a.wrote.length).map((a) => a.table);
  if (wrote.length) {
    tabs.proposeDoc(tab, merged.text);
    void refreshDictBand();
  }
  results.setMessage(notesMessage(tab.title, entry.profile.name, wrote, merged.skipped));
  answer({ applied: merged.applied, skipped: merged.skipped, problem: null });
}

/** What the person is told. Names the tables, because the next thing they do
 *  is look for them. */
function notesMessage(
  title: string,
  connection: string,
  wrote: string[],
  skipped: DictionarySkipped[],
) {
  if (!wrote.length) {
    const why = skipped.length ? ` ${skipped[0].why}` : "";
    return (
      `An MCP client sent notes for ${connection} and nothing changed in ${title}.${why}`
    );
  }
  const named = wrote.slice(0, 4).join(", ");
  const more = wrote.length > 4 ? ` and ${wrote.length - 4} more` : "";
  const left = skipped.length
    ? ` ${skipped.length} ${skipped.length === 1 ? "was" : "were"} not written — see the tab.`
    : "";
  return (
    `An MCP client wrote notes for ${named}${more} into ${title}. ` +
    `Nothing is saved — read it and press Ctrl+S.${left}`
  );
}

// --------------------------------------------------------------- migrations
//
// Stage 15. A pane rather than a section of the schema tree, so the database
// structure stays visible while a migration is being read — which is the only
// reason to want both at once.
//
// Everything here **reads**. Applying and repairing are Phase 2 and 3, and the
// pane deliberately offers neither yet rather than offering a button that
// explains it is not finished.

/** A styled element — the same three-argument shape the grid uses privately. */
function elem(tag: string, cls: string, text?: string): HTMLElement {
  const e = document.createElement(tag);
  e.className = cls;
  if (text !== undefined) e.textContent = text;
  return e;
}

/**
 * Open the migrations panel, or shut it (Stage 28).
 *
 * The width lives in `--mig-w-set` and shutting leaves it alone, as the
 * assistant's does. Neither is remembered across launches: it starts shut, like
 * every other panel and splitter here starts where it was born.
 *
 * **Opening asks Flyway only when the list on screen is not already this
 * environment's** — the same rule switching back to the old migrations tab
 * followed. A JVM per glance at a list already showing is not a cost to pay.
 */
let migOpen = false;
function setMigOpen(open: boolean) {
  migOpen = open;
  els.app.classList.toggle("mig-shut", !open);
  // The invariant every dock keeps: nothing is shut and expanded at once, or
  // the editor stays hidden behind a pane that is not on screen to bring it
  // back.
  if (!open) setDockFull("mig", false);
  els.migPane.hidden = !open;
  els.migsplit.hidden = !open;
  els.btnMigrations.setAttribute("aria-pressed", String(open));
  els.btnMigrations.classList.toggle("on", open);
  if (!open) setPickerOpen(false);
  if (open && selectedTarget() && migViewShowing !== selectedKey()) void showSelected();
}

/** The environment picker's popover. Shut by choosing, Escape or a click away. */
function setPickerOpen(open: boolean) {
  els.migPickerPop.hidden = !open;
  els.migPicker.setAttribute("aria-expanded", String(open));
}

/**
 * Show or hide the schema pane.
 *
 * The width the splitter was dragged to lives in `--sidebar-w` and is left
 * alone; collapsing overrides the *track*, so reopening restores the width
 * rather than resetting it to the default.
 *
 * Not remembered across launches, deliberately — nor are the splitter
 * positions or the migrations pane. Starting with the schema hidden and no
 * memory of having hidden it is a worse first second than reopening it.
 */
function toggleSchema(open: boolean) {
  schemaOpen = open;
  els.app.classList.toggle("schema-closed", !open);
  // Zero-width is not gone: a collapsed pane that still holds the filter box
  // and the tree would still take Tab, and Ctrl+P would focus something
  // nobody can see.
  els.sidebar.hidden = !open;
  els.vsplit.hidden = !open;
  // Nothing else to keep in step. Since Stage 40 the state is shown by the
  // rail's own bar — `#app.schema-closed .rail-item.active::before`, one CSS
  // rule, no repaint — rather than by a button that had to be told.
}

// Carets from the app's own icon set, so each part reads as something that
// opens and shuts — like every group in the schema tree.
els.migPickerCaret.append(icon("chevron"));
els.migReportCaret.append(icon("chevron"));
els.btnMigrations.onclick = () => setMigOpen(!migOpen);
els.migClose.onclick = () => setMigOpen(false);
/**
 * A split button's menu (Stage 38).
 *
 * **Three ways out**, taken from the migrations picker rather than invented:
 * the caret itself, Escape from wherever focus ended up, and a click outside.
 * A popover that closes only on its own button is a trap, and the first one
 * written in this app learned that the hard way.
 *
 * Declared as a `function` and taking its elements as arguments rather than
 * being a `const` per menu: `syncBusy` closes the run menu and runs during
 * boot, before a `const` further down this file would be initialised — which
 * is the trap `setDockFull`'s comment already records for the dock flags.
 */
function setMenuOpen(caret: HTMLButtonElement, pop: HTMLElement, open: boolean) {
  pop.hidden = !open;
  caret.setAttribute("aria-expanded", String(open));
  if (!open) return;

  // Placed in viewport coordinates, because the menu is `position: fixed` —
  // see the `.run-pop` comment for why it has to be. Measured from the whole
  // split rather than from the caret, so the menu hangs under the control it
  // belongs to instead of under its right-hand sliver.
  const slot = (caret.parentElement ?? caret).getBoundingClientRect();
  pop.style.minWidth = `${Math.round(slot.width)}px`;
  pop.style.left = `${Math.round(slot.left)}px`;
  pop.style.top = `${Math.round(slot.bottom + 4)}px`;

  // Then pulled back inside the window. Measured after placing rather than
  // predicted, because the width depends on the longest item in it.
  const EDGE = 8;
  const box = pop.getBoundingClientRect();
  const over = box.right - (window.innerWidth - EDGE);
  if (over > 0) pop.style.left = `${Math.round(Math.max(EDGE, slot.left - over))}px`;
  // And flipped above when there is no room below, which is the result bar's
  // normal case: it sits at the bottom of the window.
  if (box.bottom > window.innerHeight - EDGE) {
    pop.style.top = `${Math.round(slot.top - box.height - 4)}px`;
  }
}

function wireSplitMenu(caret: HTMLButtonElement, pop: HTMLElement) {
  caret.onclick = () => setMenuOpen(caret, pop, pop.hidden);
  // Fixed coordinates stop being right the moment the window changes shape.
  // Closing rather than re-placing: the menu is one click from being reopened,
  // and a popover that follows a resize is a thing to get subtly wrong.
  window.addEventListener("resize", () => {
    if (!pop.hidden) setMenuOpen(caret, pop, false);
  });
  document.addEventListener("keydown", (e) => {
    if (e.key !== "Escape" || pop.hidden) return;
    setMenuOpen(caret, pop, false);
    caret.focus();
  });
  document.addEventListener("mousedown", (e) => {
    if (pop.hidden) return;
    const target = e.target as Node;
    if (!pop.contains(target) && !caret.contains(target)) setMenuOpen(caret, pop, false);
  });
}

wireSplitMenu(els.btnRunMore, els.runPop);
wireSplitMenu(els.btnCopyMore, els.copyPop);

els.migPicker.onclick = () => setPickerOpen(els.migPickerPop.hidden);
// Escape wherever focus is: after a click it is on the picker's own button,
// not inside the popover.
document.addEventListener("keydown", (e) => {
  if (e.key !== "Escape" || els.migPickerPop.hidden) return;
  setPickerOpen(false);
  els.migPicker.focus();
});
document.addEventListener("mousedown", (e) => {
  if (els.migPickerPop.hidden) return;
  const t = e.target as Node;
  if (!els.migPickerPop.contains(t) && !els.migPicker.contains(t)) setPickerOpen(false);
});
els.migReportToggle.onclick = () => {
  const open = els.migReport.classList.toggle("shut") === false;
  els.migReportCaret.classList.toggle("open", open);
  els.migReportToggle.setAttribute("aria-expanded", String(open));
};
els.btnMigAdd.onclick = () => void addFlywayProject();
els.btnMigViewRefresh.onclick = () => void renderMigrations();
els.btnMigViewApply.onclick = () => void applyMigrations();
els.btnMigViewRepair.onclick = () => void repairMigrations();

/**
 * Where the migrations UI draws.
 *
 * A function rather than four constants because the elements are read before
 * `els` is fully initialised in some paths, and because this was the seam
 * between two layouts while Stage 18's shape was compared against the pane it
 * replaced. The pane is gone; the seam is not worth keeping open any wider
 * than this.
 */
interface MigUi {
  /** Project and environment rows. */
  projects: HTMLElement;
  /** The selected environment: target, match, file. */
  detail: HTMLElement;
  /** Groups, rows and messages. */
  list: HTMLElement;
  apply: HTMLButtonElement;
  repair: HTMLButtonElement;
}

/**
 * Put a spinner in a button for as long as something is running.
 *
 * Returns the undo, so the caller restores it in a `finally` and a thrown error
 * cannot leave a button spinning forever.
 *
 * Apply and Repair already disabled themselves and wrote "Flyway is applying…"
 * next to the list, and on Windows that was invisible: spawning Flyway opened a
 * console window over the app, so the click looked like it had done nothing.
 * The window is gone now (see `proc.rs`), and the wait is on the button that
 * started it, which is where somebody is already looking.
 */
function buttonBusy(btn: HTMLButtonElement, label?: string): () => void {
  const kept = Array.from(btn.childNodes);
  const wasDisabled = btn.disabled;
  const text = label ?? btn.textContent ?? "";

  const spinner = document.createElement("span");
  spinner.className = "spinner";
  spinner.setAttribute("aria-hidden", "true");
  btn.replaceChildren(spinner, document.createTextNode(` ${text}`));
  btn.disabled = true;
  // Says it out loud for anyone who cannot see the spinner turn.
  btn.setAttribute("aria-busy", "true");

  return () => {
    // Always ours to clear: nobody else sets it.
    btn.removeAttribute("aria-busy");

    // **Put the old label back only if it is still the label.**
    //
    // This used to restore the snapshot unconditionally, on the reasoning
    // that "the caller may re-render between here and the undo, and restoring
    // the nodes it had is unambiguous". Unambiguous, and wrong: it is an undo
    // of somebody else's newer answer.
    //
    // Reported in use after Stage 24 moved the refresh into the wait — the
    // apply's `info` now arrives with the apply, so the button was re-synced
    // *before* this ran, and this put "Apply 2 pending" back over it. The
    // button then offered migrations that had just been applied until the
    // person pressed Refresh. Its `title` said "Nothing is pending." the whole
    // time, because an attribute is neither a child node nor `disabled`.
    //
    // Our spinner still being in there is the test: `replaceChildren` makes
    // new nodes, so a repaint by anyone else drops it. A button somebody else
    // has repainted has been given both its label and its `disabled` by
    // whoever knows what it should say, and neither is this function's to
    // overwrite.
    if (!btn.contains(spinner)) return;
    btn.replaceChildren(...kept);
    btn.disabled = wasDisabled;
  };
}

// ------------------------------------- Flyway's output, in the migrations panel
//
// Its answers are a sentence and a report, not rows. They were shown in place of
// the result grid while a migrations tab was in front (Stage 18); since Stage 28
// they are the panel's "Last run", and the result pane is about SQL only.

/**
 * What Flyway last did on each environment, keyed by `selKey`.
 *
 * **Per environment, not one global.** The backend keeps only the newest run,
 * and `uat` must not show the report of the apply just done on `development` —
 * the rule the migrations tab kept by holding it per tab.
 */
const flywayRuns = new Map<string, { outcome?: string; report?: FlywayLastRun | null }>();

function flywayRun(key: string) {
  let run = flywayRuns.get(key);
  if (!run) flywayRuns.set(key, (run = {}));
  return run;
}

/**
 * One migration's line in the report.
 *
 * **A migrate report has no `state`.** Measured against Flyway 13.5.0 on
 * 2026-10-02: a migrate's `migrations[]` entries carry `category`,
 * `description`, `executionTime`, `filepath`, `type` and `version` — and
 * nothing else. `state` belongs to an `info` report. So a listed migration in a
 * migrate is one that *ran*, and the row says so from `applied`, rather than
 * printing an empty column.
 */
function reportRow(m: Record<string, unknown>, applied: boolean): HTMLElement {
  const state = String(m.state ?? (applied ? "Applied" : ""));
  const row = elem("div", "fw-mig");
  if (/success|baseline|applied/i.test(state)) row.classList.add("ok");
  if (/fail|error|undone/i.test(state)) row.classList.add("bad");
  const ms = typeof m.executionTime === "number" ? `${m.executionTime} ms` : "";
  row.append(
    elem("span", "fw-ver", String(m.version ?? m.rawVersion ?? "\u2014")),
    elem("span", "fw-desc", String(m.description ?? "")),
    elem("span", "fw-state", [state, ms].filter(Boolean).join(" \u00b7 ")),
  );
  return row;
}

/**
 * Render what Flyway said.
 *
 * `stdout` is a **JSON document** — every operation is run with
 * `-outputType=json` — so printing it raw is not an option: a failed migrate's
 * document was **18,480 bytes**, of which the useful message was 527 and the
 * rest was a Java stack trace nested three deep. Measured against 13.5.0 on
 * 2026-10-02 with the `dev/flyway` fixture.
 *
 * Every field read here was in that run's output. Anything that will not parse
 * is shown verbatim, because a Flyway that printed something unexpected is
 * exactly when you want it unedited.
 */
function renderFlywayReport(host: HTMLElement, run: import("./api").FlywayLastRun) {
  let parsed: Record<string, unknown> | null = null;
  try {
    parsed = JSON.parse(run.stdout) as Record<string, unknown>;
  } catch {
    parsed = null;
  }

  if (!parsed) {
    if (run.stdout.trim()) host.append(elem("div", "fw-line", run.stdout.trim()));
    if (run.stderr.trim()) host.append(elem("div", "fw-line", run.stderr.trim()));
    if (!run.stdout.trim() && !run.stderr.trim()) {
      host.append(elem("div", "fw-note", `Flyway printed nothing (exit ${run.code ?? "?"}).`));
    }
    return;
  }

  const head = [
    parsed.flywayVersion ? `Flyway ${parsed.flywayVersion}` : null,
    parsed.operation ? String(parsed.operation) : run.op,
    parsed.database ? `database ${parsed.database}` : null,
  ]
    .filter(Boolean)
    .join("  \u00b7  ");
  if (head) host.append(elem("div", "fw-head", head));

  // The summary, from the fields a migrate actually carries.
  const executed = typeof parsed.migrationsExecuted === "number" ? parsed.migrationsExecuted : null;
  if (executed !== null) {
    const bits = [`${executed} executed`];
    if (parsed.targetSchemaVersion) bits.push(`now at ${parsed.targetSchemaVersion}`);
    if (typeof parsed.totalMigrationTime === "number") {
      bits.push(`${parsed.totalMigrationTime} ms in total`);
    }
    host.append(elem("div", "fw-note", bits.join(" \u00b7 ")));
  }

  // **A failed migrate still lists what succeeded first**, which is the part
  // somebody needs: three applied, then V4 failed because of this. So the rows
  // are rendered whether or not the run as a whole worked.
  const migrations = Array.isArray(parsed.migrations) ? parsed.migrations : [];
  const isMigrate = String(parsed.operation ?? run.op) === "migrate";
  for (const m of migrations) {
    host.append(reportRow(m as Record<string, unknown>, isMigrate));
  }

  const warnings = Array.isArray(parsed.warnings) ? parsed.warnings : [];
  for (const w of warnings) {
    host.append(elem("div", "fw-note", String(w)));
  }

  // `error.message` only. The document also carries `cause` nested three deep,
  // each with its own `stackTrace`, which is how one failure became 18 KB.
  const error = parsed.error as Record<string, unknown> | undefined;
  if (error) {
    host.append(
      elem("div", "fw-err", String(error.message ?? "Flyway refused and said nothing more.")),
    );
  }

  // Flyway's own stderr, verbatim underneath. Measured empty on every run of
  // the fixture — Flyway writes everything to stdout — but a JVM that
  // complains before Flyway starts writes here, and that is worth seeing.
  if (run.stderr.trim()) host.append(elem("div", "fw-line", run.stderr.trim()));

  if (!head && migrations.length === 0 && !error && !run.stderr.trim()) {
    host.append(elem("div", "fw-note", "Flyway reported nothing for this run."));
  }
}

/**
 * Paint the output pane for whichever migrations tab is in front.
 *
 * Collapsing it is the pane header's job since Stage 26, so there is nothing
 * here about hiding: this fills the body, and the header decides whether the
 * body is on screen.
 */
function showFlywayOutput() {
  const key = selectedKey();
  // No environment means nothing can have run here, and a "Last run" header
  // over an empty body is a section about nothing. With no projects at all,
  // that is the state the panel opens in.
  els.migReport.hidden = !key;
  const ref = flywayRuns.get(key) ?? null;
  els.flywayBody.replaceChildren();
  const op = ref?.report?.op;
  els.migReportOp.textContent = op ? `\u00b7 ${op}` : "";

  if (!ref?.report && !ref?.outcome) {
    els.flywayBody.append(
      elem("div", "fw-note", "Nothing has run here yet. Apply or Repair will report in full."),
    );
    return;
  }
  // Our sentence first — it is the answer — then Flyway's own account of it.
  if (ref.outcome) els.flywayBody.append(elem("div", "fw-outcome", ref.outcome));
  if (ref.report) renderFlywayReport(els.flywayBody, ref.report);
}

/**
 * Keep the report from the run that just finished.
 *
 * Fetched **immediately**, before anything re-reads the list: the backend keeps
 * only the newest run, and `showSelected` asks Flyway for `info`, which would
 * replace a migrate's report with that.
 */
async function captureFlywayRun() {
  const key = selectedKey();
  if (!key) return;
  flywayRun(key).report = await api.flywayLastRun().catch(() => null);
}

/**
 * L2: what is known while Flyway runs.
 *
 * Not a progress bar. With `-outputType=json` Flyway emits one document when
 * it finishes, so the app knows what it asked for and how long it has waited,
 * and does **not** know which migration is in flight. The note says so, rather
 * than animating over it.
 */
let migProgressTimer: number | null = null;
function migProgressShow(title: string, what: string) {
  const started = Date.now();
  els.migProgress.hidden = false;
  els.migProgress.replaceChildren();

  const spinner = elem("span", "spinner");
  spinner.setAttribute("aria-hidden", "true");
  const text = elem("div", "mig-progress-text");
  const line = elem("b", "", title);
  const detail = elem("div", "mig-progress-what", what);
  const note = elem("div", "mig-progress-note", "");
  text.append(line, detail, note);
  els.migProgress.append(spinner, text);
  els.migProgress.setAttribute("role", "status");

  const tick = () => {
    const secs = Math.round((Date.now() - started) / 1000);
    note.textContent =
      `Running for ${secs}s. Flyway reports when it finishes, not as it goes.`;
  };
  tick();
  if (migProgressTimer !== null) window.clearInterval(migProgressTimer);
  migProgressTimer = window.setInterval(tick, 1000);
}

// ------------------------------------------------------------- a long job
//
// The migrations strip generalised out of the migrations view, because the
// schema export needs the same thing and a dump is not a migration. It differs
// in one way that matters: Flyway reports only when it finishes, so that strip
// can say nothing but elapsed time, while a job we are running ourselves knows
// exactly where it is.

let jobTimer: number | null = null;

/**
 * Which job is running, by a name a sentence can use — or `null`.
 *
 * **One job at a time, across kinds.** There is one strip, and two jobs
 * reporting into it would make both illegible (§3.2). Naming it rather than
 * holding a boolean is what lets Run say *which* thing is in the way instead
 * of "a job is already running".
 */
let jobRunning: string | null = null;

/** What a running job says about itself. */
interface JobStrip {
  say(line: string, detail: string): void;
}

/** Raise the strip. Returns a handle for updating and taking it down. */
function jobShow(title: string, onStop?: () => void): JobStrip {
  const started = Date.now();
  els.jobStrip.hidden = false;
  els.jobStrip.replaceChildren();
  els.jobStrip.setAttribute("role", "status");

  const spinner = elem("span", "spinner");
  spinner.setAttribute("aria-hidden", "true");
  const text = elem("div", "mig-progress-text");
  const head = elem("b", "", title);
  const what = elem("div", "mig-progress-what", "");
  const note = elem("div", "mig-progress-note", "");
  text.append(head, what, note);
  els.jobStrip.append(spinner, text);

  if (onStop) {
    const stop = elem("button", "mini", "Stop") as HTMLButtonElement;
    stop.onclick = () => {
      stop.disabled = true;
      stop.textContent = "Stopping…";
      onStop();
    };
    els.jobStrip.append(stop);
  }

  const tick = () => {
    note.textContent = `Running for ${Math.round((Date.now() - started) / 1000)}s.`;
  };
  tick();
  if (jobTimer !== null) window.clearInterval(jobTimer);
  jobTimer = window.setInterval(tick, 1000);

  return {
    say(line: string, detail: string) {
      head.textContent = line;
      what.textContent = detail;
    },
  };
}

function jobHide() {
  if (jobTimer !== null) window.clearInterval(jobTimer);
  jobTimer = null;
  els.jobStrip.hidden = true;
  els.jobStrip.replaceChildren();
}

// ------------------------------------------------------------ schema export

/**
 * The export dialog, and what happens after it closes.
 *
 * The dialog chooses; the run reports **outside** it, into the job strip and
 * the results surface — so the app is usable while a dump that takes minutes
 * is running, which is the whole reason it is not a progress bar inside a
 * modal.
 */
const exportDialog = createExportDialog({
  dialog: els.expDialog,
  tree: els.expTree,
  filter: els.expFilter,
  summary: els.expSummary,
  error: els.expError,
  all: els.expAll,
  none: els.expNone,
  ok: els.expOk,
  cancel: els.expCancel,
  batch: els.expBatch,
  dropExisting: els.expDrop,
  createDatabase: els.expCreateDb,
  createDatabaseNote: els.expCreateDbNote,
  omitDefiner: els.expOmitDefiner,
  context: () => ({
    connectionId: exportConnection,
    databases: exportDatabases,
    name: conns.get(exportConnection ?? "")?.profile.name ?? "export",
  }),
  defaultBatch: () => settings.insertBatch,
  start: (picks, contents, layout, opts) => void runExport(picks, contents, layout, opts),
});

/** Which connection the open dialog belongs to, and what it can offer. */
let exportConnection: string | null = null;
let exportDatabases: string[] = [];

function openSchemaExport(connectionId: string, preselect: string | null) {
  const entry = conns.get(connectionId);
  if (!entry?.capabilities?.schemaExport) {
    results.setMessage("This connection's engine has no schema to write out as a script.");
    return;
  }
  exportConnection = connectionId;
  exportDatabases = entry.databases ?? [];
  exportDialog.open(preselect);
}

/** The id this run is stopped by. One at a time is enough: a second dump of
 *  the same server would only contend for the same disk. */
let exportRequest: string | null = null;

async function runExport(
  picks: import("./api").DbPick[],
  contents: import("./api").DumpContents,
  layout: import("./api").DumpLayout,
  opts: { dropExisting: boolean; createDatabase: boolean; omitDefiner: boolean; batchRows: number },
) {
  const connectionId = exportConnection;
  if (!connectionId) return;
  if (exportRequest) {
    results.setMessage("An export is already running.");
    return;
  }
  if (jobRunning !== null) {
    results.setMessage(`${jobRunning} is already running.`);
    return;
  }
  const id = `exp-${Date.now().toString(36)}`;
  exportRequest = id;

  const name = conns.get(connectionId)?.profile.name ?? "export";
  const stamp = new Date().toISOString().slice(0, 10);

  let strip: JobStrip | null = null;
  let objects = 0;
  try {
    // **Destination first, confirmation second, strip third.** Nothing is read
    // and nothing is written until this returns, so a strip raised any earlier
    // would sit over a file dialog claiming to export, with a Stop that
    // stopped nothing.
    const dest = await api.exportDestination(connectionId, picks, layout, `${name}-${stamp}.sql`);
    // Dismissed. Not an outcome to report.
    if (!dest) return;
    if (dest.existing.length && !(await confirmOverwrite(dest.path, dest.existing))) return;

    jobRunning = "A schema export";
    strip = jobShow("Exporting schema", () => void api.exportSchemaCancel(id));
    // `strip` is nullable so the `finally` can tell whether one went up at
    // all; the progress callback below needs the non-null one.
    const shown = strip;
    const outcome = await api.exportSchema(
      connectionId,
      id,
      picks,
      {
        contents,
        dropExisting: opts.dropExisting,
        createDatabase: opts.createDatabase,
        omitDefiner: opts.omitDefiner,
        batchRows: opts.batchRows,
        // The byte ceiling is not a setting: it is about the server the script
        // is loaded into, which nobody choosing it here can see. See
        // `dump::DEFAULT_BATCH_BYTES`.
        batchBytes: 1_046_528,
      },
      layout,
      dest.path,
      (p) => {
        if (p.type === "planned") {
          objects = p.objects;
          shown.say(`Exporting ${objects} object${objects === 1 ? "" : "s"}`, "");
        } else if (p.type === "object") {
          shown.say(
            `Exporting ${p.done} of ${p.total} · ${p.db}`,
            `${p.kind} ${p.name}`,
          );
        } else if (p.type === "rows") {
          shown.say(
            `Exporting ${p.rows.toLocaleString()} rows`,
            `${(p.bytes / 1_048_576).toFixed(1)} MB written`,
          );
        }
      },
    );
    showExportReport(outcome);
  } catch (err) {
    results.setMessage(String(err));
  } finally {
    exportRequest = null;
    jobRunning = null;
    if (strip) jobHide();
  }
}

/**
 * "These files are already there." Ours, not the platform's.
 *
 * The save dialog asks this itself for a single file; a folder picker cannot,
 * because it does not know what we are about to put in the folder (§5). So the
 * per-database layout asks here — and it **names** the files rather than
 * counting them, for the same reason the Flyway confirmation names versions:
 * `3 files will be overwritten` in a folder of forty is not something anyone
 * can check.
 */
async function confirmOverwrite(path: string, existing: string[]): Promise<boolean> {
  const n = existing.length;
  // Long enough to be unreadable as a list, and the names stop being the point.
  const shown = existing.slice(0, 12);
  const rest = n - shown.length;
  const answer = await choose(
    `Overwrite ${n} file${n === 1 ? "" : "s"}?`,
    [
      `${path} already contains:`,
      "",
      ...shown,
      ...(rest > 0 ? [`and ${rest} more`] : []),
      "",
      "Exporting replaces them.",
    ].join("\n"),
    [
      { value: "cancel", label: "Cancel" },
      { value: "overwrite", label: "Overwrite", primary: true, danger: true },
    ],
  );
  return answer === "overwrite";
}

/** What was written, where. */
function showExportReport(outcome: import("./api").DumpOutcome) {
  const mb = (outcome.bytesWritten / 1_048_576).toFixed(1);
  const lines = [
    outcome.cancelled
      ? `Export stopped after ${outcome.rows.toLocaleString()} rows.`
      : `Exported ${outcome.tables} table${outcome.tables === 1 ? "" : "s"}` +
        ` and ${outcome.rows.toLocaleString()} row${outcome.rows === 1 ? "" : "s"}.`,
    `${mb} MB in ${outcome.files.length} file${outcome.files.length === 1 ? "" : "s"}:`,
    ...outcome.files,
    ...outcome.warnings,
  ];
  results.setMessage(lines.join("\n"));
}

// ------------------------------------------------- running a folder of scripts

/**
 * The dialog, the run, and the report.
 *
 * The dialog owns the choice; the run reports **outside** it, into the job
 * strip and then the report band — so the app is usable while a folder of
 * scripts takes minutes, which is the whole reason it is not a progress bar in
 * a modal.
 */
const sqlFilesDialog = createSqlFilesDialog({
  dialog: els.sfDialog,
  connection: els.sfConnection,
  database: els.sfDatabase,
  pickSource: els.sfPickSource,
  source: els.sfSource,
  recursive: els.sfRecursive,
  preview: els.sfPreview,
  summary: els.sfSummary,
  pickDest: els.sfPickDest,
  dest: els.sfDest,
  error: els.sfError,
  ok: els.sfOk,
  cancel: els.sfCancel,
  csv: {
    delimiter: els.sfDelim,
    headers: els.sfHeaders,
    nullAs: els.sfNull,
    crlf: els.sfCrlf,
    bom: els.sfBom,
    guard: els.sfGuard,
  },
  context: () => ({
    connections: conns.all().map((e) => ({
      id: e.profile.id,
      name: e.profile.name,
      databases: e.databases ?? [],
      canRun: e.capabilities?.scriptFiles ?? false,
    })),
    activeConnectionId: conns.active()?.profile.id ?? null,
    currentDatabase: (id) => conns.get(id)?.currentDatabase ?? null,
  }),
  blockedBecause: () => (jobRunning === null ? null : `${jobRunning} is already running.`),
  start: (plan) => void runSqlFiles(plan),
});

function openSqlFiles(preselect: { connectionId?: string | null; database?: string | null } = {}) {
  sqlFilesDialog.open(preselect);
}

/**
 * The rail button opens the dock, not the dialog (§6.15).
 *
 * Every other rail button toggles a pane; this one jumped straight to a modal,
 * which meant a finished report had no home to go back to once the band had
 * been dismissed. Starting a run is a button inside the dock now, as
 * Migrations' actions are inside Migrations.
 */
els.btnSqlfiles.onclick = () => setBatchOpen(!batchOpen);
els.batchClose.onclick = () => setBatchOpen(false);
els.batchRun.onclick = () => openSqlFiles();
async function runSqlFiles(plan: SqlFilesPlan) {
  if (jobRunning !== null) {
    results.setMessage(`${jobRunning} is already running.`);
    return;
  }
  // **The confirmation is the last thing between the choice and the work**,
  // and it names the statements rather than counting them — the same reason
  // the Flyway confirmation names versions and Stage 22's names files. "9
  // statements will write" in a folder of forty is not something anybody can
  // check.
  if (plan.scan.writes > 0 && !(await confirmWrites(plan))) return;

  // Made up here and handed to both the run and its Stop, so the cancel
  // reaches *this* run rather than whichever was last.
  const id = `sfr-${Date.now().toString(36)}`;
  jobRunning = "A SQL file run";
  // This run's report replaces whatever the same connection had before it.
  batchReports.delete(plan.connectionId);
  paintBatchReport();
  const strip = jobShow("Running SQL files", () => void api.sqlfilesRunCancel(id));

  try {
    const outcome = await api.sqlfilesRun(
      plan.connectionId,
      id,
      plan.scan,
      plan.source,
      plan.dest,
      plan.database,
      plan.csv,
      (p) => {
        if (p.type === "planned") {
          strip.say(
            `Running ${p.files} file${p.files === 1 ? "" : "s"}`,
            `${p.statements} statements · ${p.outputs} CSVs`,
          );
        } else if (p.type === "file") {
          strip.say(`Running ${p.done} of ${p.total}`, p.path);
        } else if (p.type === "statement") {
          strip.say(`Running ${p.file}`, `statement ${p.index} of ${p.of} · ${p.preview}`);
        } else if (p.type === "rows") {
          strip.say(
            `${p.rows.toLocaleString()} rows`,
            `${(p.bytes / 1_048_576).toFixed(1)} MB written`,
          );
        }
      },
    );
    // Keyed by the connection the run was *given*, which its dialog chose and
    // which need not be the active one.
    batchReports.set(plan.connectionId, outcome);
    setBatchOpen(true);
    paintBatchReport();
  } catch (err) {
    results.setMessage(String(err));
  } finally {
    jobRunning = null;
    jobHide();
  }
}

/**
 * "These statements will write." Named, not counted.
 *
 * Built from the same `Scan` the run is given, so this cannot describe work
 * other than what happens — which is the point of the plan making a round trip
 * rather than being derived twice.
 */
async function confirmWrites(plan: SqlFilesPlan): Promise<boolean> {
  const writing: string[] = [];
  for (const f of plan.scan.files) {
    for (const st of f.statements) {
      if (st.writes) writing.push(`${f.path}:${st.line}  ${st.preview}`);
    }
  }
  const shown = writing.slice(0, 12);
  const rest = writing.length - shown.length;
  const n = writing.length;
  const answer = await choose(
    // The **verb** agrees too. "1 statement that write?" was what the first
    // draft said, and its test caught it.
    n === 1 ? "Run 1 statement that writes?" : `Run ${n} statements that write?`,
    [
      `${plan.source} contains statements that change data or schema:`,
      "",
      ...shown,
      ...(rest > 0 ? [`and ${rest} more`] : []),
      "",
      plan.database
        ? `They will run against ${plan.database}.`
        : "They will run against whatever database the connection is on.",
    ].join("\n"),
    [
      { value: "cancel", label: "Cancel" },
      { value: "run", label: "Run", primary: true, danger: true },
    ],
  );
  return answer === "run";
}

/**
 * Build the report into the batch dock.
 *
 * Not `results.setMessage`, which is how the schema export reports and which
 * `onActivate` repaints per tab — switch tabs and it is gone. For a batch run
 * the report *is* the deliverable, so it is not in the tab system at all
 * (§3.3). It was a band in the output pane until §6.15; the dock is the same
 * argument carried one step further, because a report also belongs to a
 * connection and a band had nowhere to say which.
 */
function showJobReport(outcome: import("./api").SqlRunOutcome) {
  const el = els.jobReport;
  el.replaceChildren();
  el.hidden = false;

  const head = elem("div", "job-report-head");
  const mb = (outcome.bytes / 1_048_576).toFixed(1);
  const title = elem(
    "b",
    "",
    [
      `SQL files · ${outcome.files.length} file${outcome.files.length === 1 ? "" : "s"}`,
      `${outcome.csvs} CSV${outcome.csvs === 1 ? "" : "s"}`,
      `${outcome.rows.toLocaleString()} row${outcome.rows === 1 ? "" : "s"}`,
      `${mb} MB`,
    ].join(" · "),
  );
  head.append(title);

  // Why it ended early, if it did — said in the head rather than only buried
  // in the list, because it is the first thing somebody needs.
  if (outcome.stoppedAt) {
    head.append(elem("span", "job-report-stop", `stopped at ${outcome.stoppedAt}`));
  } else if (outcome.cancelled) {
    head.append(elem("span", "job-report-stop", "stopped on request"));
  }

  const where = elem("div", "job-report-where");
  const path = elem("span", "job-report-path", outcome.dest);
  path.title = outcome.dest;
  const copyPath = elem("button", "mini", "Copy path") as HTMLButtonElement;
  // The folder is the real result and the app cannot open it — no opener
  // plugin, declined on purpose rather than added for one button (§3.3).
  wireCopyButton(copyPath, () => outcome.dest);
  const copyReport = elem("button", "mini", "Copy report") as HTMLButtonElement;
  wireCopyButton(copyReport, () => reportText(outcome));
  const hide = elem("button", "mini", "Hide") as HTMLButtonElement;
  hide.onclick = () => {
    // The dock has its own Close, so Hide can only sensibly mean "discard
    // this one" — otherwise the two controls would look like the same thing.
    const id = conns?.active()?.profile.id;
    if (id) batchReports.delete(id);
    paintBatchReport();
  };
  where.append(path, copyPath, copyReport, hide);

  const list = elem("div", "job-report-list");
  for (const f of outcome.files) {
    const row = elem("div", "job-report-file");
    row.dataset.path = f.path;
    row.dataset.status = f.status.type;
    const mark = elem("span", "job-report-mark");
    const name = elem("span", "job-report-name", f.path);
    const note = elem("span", "job-report-note");

    if (f.status.type === "ran") {
      mark.textContent = "✓";
      const bits: string[] = [];
      for (const c of f.csvs) {
        bits.push(`${c.name} · ${c.rows.toLocaleString()} rows${c.partial ? " (partial)" : ""}`);
      }
      if (f.rowsAffected > 0) bits.push(`${f.rowsAffected.toLocaleString()} rows changed`);
      if (bits.length === 0) {
        bits.push(`${f.statementsRun} statement${f.statementsRun === 1 ? "" : "s"}`);
      }
      note.textContent = bits.join(" · ");
    } else if (f.status.type === "skipped") {
      mark.textContent = "⊘";
      note.textContent = f.status.reason;
    } else if (f.status.type === "failed") {
      mark.textContent = "✗";
      name.textContent = `${f.path}:${f.status.line}`;
      note.textContent = f.status.message;
      row.classList.add("failed");
    } else {
      // **The row a report by omission leaves out.** Five successes and one
      // failure, silent about the two files never attempted, misleads.
      mark.textContent = "–";
      note.textContent = "not run (stopped)";
      row.classList.add("not-run");
    }
    row.append(mark, name, note);
    list.append(row);
  }

  el.append(head, where, list);
}

/**
 * Ask before quitting out from under a running job.
 *
 * Named rather than counted, like every other confirmation here: "a job is
 * running" leaves somebody guessing whether it is the thing they started a
 * minute ago or the thing they forgot about.
 */
async function confirmQuitWithJob(): Promise<boolean> {
  if (jobRunning === null) return true;
  const pick = await choose(
    "Still running",
    `${jobRunning}. Quitting stops it, and whatever it has already written stays on disk.`,
    [
      { value: "stay", label: "Keep waiting", primary: true },
      { value: "quit", label: "Quit anyway", danger: true },
    ],
  );
  return pick === "quit";
}



/** The report as text, for Copy. */
function reportText(outcome: import("./api").SqlRunOutcome): string {
  const lines = [
    `${outcome.files.length} files · ${outcome.csvs} CSVs · ${outcome.rows} rows`,
    outcome.dest,
    "",
  ];
  for (const f of outcome.files) {
    const what =
      f.status.type === "ran"
        ? f.csvs.map((c) => `${c.name} (${c.rows} rows${c.partial ? ", partial" : ""})`).join(", ") ||
          `${f.statementsRun} statements, ${f.rowsAffected} rows changed`
        : f.status.type === "skipped"
          ? `skipped: ${f.status.reason}`
          : f.status.type === "failed"
            ? `failed at line ${f.status.line}: ${f.status.message}`
            : "not run (stopped)";
    lines.push(`${f.path}  ${what}`);
  }
  return lines.join("\n");
}

function migProgressHide() {
  if (migProgressTimer !== null) window.clearInterval(migProgressTimer);
  migProgressTimer = null;
  els.migProgress.hidden = true;
  els.migProgress.replaceChildren();
}

/**
 * Run something with a spinner on the button that started it./**
 * Run something with a spinner on the button that started it.
 *
 * Preferred over using `buttonBusy` directly: the undo is in a `finally` here,
 * once, instead of in every caller.
 */
async function whileBusy<T>(
  btn: HTMLButtonElement,
  label: string,
  work: () => Promise<T>,
): Promise<T> {
  const done = buttonBusy(btn, label);
  try {
    return await work();
  } finally {
    done();
  }
}

/**
 * Report what Flyway did, and remember it on the tab.
 *
 * The grid is shared with the editor, so an outcome left only there is lost the
 * moment another tab paints over it. Recording it here means every caller keeps
 * it without having to remember to.
 */
function migrationsOutcome(text: string) {
  const key = selectedKey();
  if (key) flywayRun(key).outcome = text;
  showFlywayOutput();
}

function migUi(): MigUi {
  return {
    projects: els.migPickerPop,
    detail: els.migViewEnv,
    list: els.migViewList,
    apply: els.btnMigViewApply,
    repair: els.btnMigViewRepair,
  };
}

// --------------------------------------------------- Stage 25: the dictionary

/**
 * Turn a SQL buffer's controls off, or back on.
 *
 * **Marked in the markup, not listed here.** `sql-only` is on each control in
 * `index.html`, so a control added later is either marked or it is not — where
 * a list in this function would silently miss it and leave a Run button over a
 * TOML file.
 */
function showDictionaryTab(on: boolean) {
  for (const el of els.editorHead.querySelectorAll<HTMLElement>(".sql-only")) {
    el.hidden = on;
  }
  els.dictBand.hidden = !on;
}

/** The dictionary tab in front, if that is what is in front. */
function dictionaryTab(): ScriptTab | null {
  const tab = tabs?.active();
  return tab && tab.kind === "dictionary" ? tab : null;
}

/**
 * The lint for a dictionary tab: **TOML, not SQL**.
 *
 * The one lint that is right for this buffer. Without it a malformed file
 * silently stops feeding the assistant — the dictionary simply fails to load
 * and everything carries on looking fine.
 */
function applyDictionaryLint() {
  setLinting(view, dictionaryLintSource, 300);
}

async function dictionaryLintSource(v: EditorView) {
  const tab = dictionaryTab();
  const connectionId = tab?.connectionId ?? conns.active()?.profile.id ?? null;
  if (!tab || !connectionId) return [];
  const text = v.state.doc.toString();
  let check: DictionaryCheck | null;
  try {
    check = await api.dictionaryCheck(connectionId, tab.activeDb ?? "", text);
  } catch {
    // A failed check must never surface as an error to dismiss — same rule as
    // the SQL linter.
    return [];
  }
  if (!check || !Array.isArray(check.diagnostics)) return [];
  const toChar = makeByteToChar(text);
  const len = v.state.doc.length;
  return check.diagnostics.map((d) => {
    const from = Math.min(toChar(d.start), len);
    return {
      from,
      to: Math.min(Math.max(toChar(d.end), from + 1), len),
      severity: d.severity,
      message: d.message,
    };
  });
}

/**
 * The band above the buffer: which connections read this file, how much it
 * says, and what in it matches nothing.
 *
 * **Who else reads it is the point.** A dictionary is meant to be shared by
 * dev, UAT and production, and somebody about to rewrite a sentence should
 * know it is three environments' description, not one's.
 */
async function refreshDictBand() {
  const tab = dictionaryTab();
  if (!tab) return;
  const connectionId = tab.connectionId;
  const users = conns
    .all()
    .filter((c) => c.profile.dictionary && c.profile.dictionary === tab.filePath)
    .map((c) => c.profile.name);

  const parts: HTMLElement[] = [];
  const say = (cls: string, text: string) => {
    const el = elem("span", cls, text);
    parts.push(el);
    return el;
  };
  const sep = () => parts.push(elem("span", "sep", "·"));

  if (users.length) {
    const used = document.createElement("span");
    used.append(document.createTextNode("Used by "));
    users.forEach((name, i) => {
      if (i) used.append(document.createTextNode(", "));
      const b = document.createElement("b");
      b.textContent = name;
      used.append(b);
    });
    parts.push(used);
  } else {
    say("", "Not attached to any connection");
  }

  const check = connectionId
    ? await api
        .dictionaryCheck(connectionId, tab.activeDb ?? "", tabs.textOf(tab))
        .catch(() => null)
    : null;

  if (check) {
    sep();
    const { tables, columns } = check.counts;
    say(
      "",
      `${tables} table${tables === 1 ? "" : "s"}, ` +
        `${columns} column${columns === 1 ? "" : "s"}`,
    );
    if (check.unmatched.length) {
      sep();
      const label = check.unmatched
        .slice(0, 3)
        .map((u) => (u.column ? `${u.table}.${u.column}` : u.table))
        .join(", ");
      const more =
        check.unmatched.length > 3 ? ` and ${check.unmatched.length - 3} more` : "";
      const el = say("stale", `${check.unmatched.length} match nothing`);
      el.title = `These notes describe something this database does not have:\n${label}${more}`;
    }
    if (check.warning) {
      sep();
      say("stale", check.warning);
    }
  }

  // The tab in front may have changed while the check was in flight.
  if (dictionaryTab()?.id === tab.id) els.dictBand.replaceChildren(...parts);
}

/**
 * Describe a table or a column: open the dictionary and put the cursor where
 * the sentence goes.
 *
 * **It writes into the buffer, never into the file.** A tree action that saved
 * behind an open editor would fight whatever was being typed, and one that
 * refused while the tab was dirty would be a dead menu item. Inserting a stub
 * is the same answer `put_query` gives: the app proposes, the person saves.
 */
async function describeInDictionary(connId: string, table: string, column: string | null) {
  const entry = conns.get(connId);
  if (!entry) return;
  await openDictionary(entry);
  const tab = dictionaryTab();
  if (!tab) return;

  const text = tabs.textOf(tab);
  const header = `[tables.${table}]`;
  const at = text.indexOf(header);

  if (at === -1) {
    // No section yet: append a whole one, with the column's line in it when
    // that is what was asked for.
    const needsBlank = text.length > 0 && !text.endsWith("\n\n");
    const insert =
      (needsBlank ? (text.endsWith("\n") ? "\n" : "\n\n") : "") +
      `${header}\nnote = ""\n` +
      (column ? `columns.${column} = ""\n` : "");
    const cursor = text.length + insert.lastIndexOf('""') + 1;
    view.dispatch({
      changes: { from: text.length, insert },
      selection: { anchor: cursor },
      scrollIntoView: true,
    });
    view.focus();
    return;
  }

  // The section exists. For a column, add its line if it is not there; for the
  // table, put the cursor in the note it already has.
  const needle = column ? `columns.${column} = ` : "note = ";
  const from = text.indexOf(needle, at);
  // Only within this section, not in the next one.
  const nextSection = text.indexOf("\n[", at + 1);
  const inside = from !== -1 && (nextSection === -1 || from < nextSection);

  if (inside) {
    const quote = text.indexOf('"', from);
    const anchor = quote === -1 ? from + needle.length : quote + 1;
    view.dispatch({ selection: { anchor }, scrollIntoView: true });
    view.focus();
    return;
  }

  const lineEnd = text.indexOf("\n", at);
  const insertAt = lineEnd === -1 ? text.length : lineEnd + 1;
  const insert = `${needle}""\n`;
  view.dispatch({
    changes: { from: insertAt, insert },
    selection: { anchor: insertAt + insert.length - 2 },
    scrollIntoView: true,
  });
  view.focus();
}

/**
 * Open a connection's dictionary, attaching or creating one first if it has
 * none.
 *
 * **One tab per file, never two.** Two tabs on one dictionary would race each
 * other's saves and the last writer would win silently — the same rule
 * `files.ts` applies to any opened file.
 */
async function openDictionary(entry: ConnectionEntry) {
  if (!entry.profile.dictionary) {
    if (!(await attachDictionary(entry))) return;
  }
  try {
    await dictionaryTabFor(entry, true);
  } catch (err) {
    // **`showNote`, not `results.setMessage`.** This is how the menu item came
    // to "do nothing" in the field report: the backend was throwing (its
    // profile had not followed the save), and the message went to `#grid` —
    // which `showSurface` sets `hidden` whenever the tab is showing Sequence,
    // and `[hidden]` here is `display: none !important`. So a failure was not
    // merely easy to miss, it was not rendered. The note row sits outside
    // `#result-bar-row` and survives both views. Stage 30 §2.3.
    showNote(String(err));
  }
}

/**
 * The tab holding this connection's dictionary, reading the file in if it is
 * not already open.
 *
 * `activate` is false when something other than the person asked — notes from
 * an MCP client land in the buffer whether or not that workspace is the one on
 * screen, and pulling somebody's view across is not part of the deal. A tab
 * that has to be *created* is activated regardless, exactly as an arriving
 * query's is: a buffer nobody can see is worse than a switch nobody asked for.
 *
 * Throws rather than reporting, so the caller decides who hears about it.
 */
async function dictionaryTabFor(entry: ConnectionEntry, activate: boolean): Promise<ScriptTab> {
  const opened: OpenedFile = await api.dictionaryOpen(entry.profile.id);
  const existing = tabs.all().find((t) => t.filePath === opened.path);
  if (existing) {
    if (activate) tabs.activate(existing.id);
    return existing;
  }
  return tabs.create({
    connectionId: entry.profile.id,
    kind: "dictionary",
    contents: opened.contents,
    title: opened.name,
    filePath: opened.path,
    encoding: opened.encoding,
    lineEnding: opened.lineEnding,
    bom: opened.bom ?? false,
    mtimeMs: opened.mtimeMs,
    activeDb: entry.currentDatabase,
  });
}

/**
 * Choose or create the file, then remember it on the profile.
 *
 * Two routes on purpose. **Choose** is how a second connection joins a
 * dictionary somebody already wrote — the whole reason this is a path rather
 * than a copy. **Create** writes a starter with every real table in it as a
 * commented-out stub, because a blank file is a feature nobody uses.
 */
async function attachDictionary(entry: ConnectionEntry): Promise<boolean> {
  const db = entry.currentDatabase ?? "";
  const pick = await choose(
    `An AI dictionary for “${entry.profile.name}”`,
    "A TOML file saying what this database's tables and columns mean. The assistant " +
      "and the MCP server read it beside the names and types they already see.\n\n" +
      "It is a **path**, not a copy: point another connection at the same file and one " +
      "edit reaches both — which is how dev, UAT and production share one description.",
    [
      { value: "cancel", label: "Cancel", primary: true },
      { value: "choose", label: "Choose an existing file…" },
      { value: "create", label: db ? `Create one for ${db}…` : "Create one…", danger: false },
    ],
  );
  if (pick !== "choose" && pick !== "create") return false;

  const path = await api.dictionaryPick(pick === "create").catch(() => null);
  if (!path) return false;

  if (pick === "create") {
    if (!db) {
      showNote("Choose a database in the tree first — the starter is built from it.");
      return false;
    }
    try {
      await api.dictionaryCreate(entry.profile.id, path, db);
    } catch (err) {
      showNote(String(err));
      return false;
    }
  }

  // Remembered on the profile, which is what makes it survive a restart. The
  // editor dialog carries this field rather than rebuilding it, so editing the
  // connection later cannot drop it.
  try {
    const saved = await api.saveProfile({ ...entry.profile, dictionary: path }, null);
    entry.profile = saved.profile;
    conns.upsert(entry);
  } catch (err) {
    showNote(String(err));
    return false;
  }
  return true;
}

/** An empty list that says what to do next, rather than an empty list. */
function migrationsMessage(
  text: string,
  action?: { label: string; run: () => void },
  host: HTMLElement = migUi().list,
) {
  const box = elem("div", "mig-empty", text);
  if (action) {
    const b = elem("button", "mini", action.label) as HTMLButtonElement;
    b.onclick = action.run;
    box.append(document.createElement("br"), b);
  }
  host.replaceChildren(box);
}

/**
 * Which groups are collapsed. Not persisted — like the pane itself and the
 * splitters — but it does survive a refresh, which is the case that matters:
 * collapsing the done pile and then losing it on every Refresh would make the
 * button unusable.
 *
 * `done` starts collapsed because it is the long one and the least urgent: a
 * project with two hundred applied migrations should not need scrolling to
 * find the one that is pending.
 */
const migrationsCollapsed = new Set<FlywayGroup>(["done"]);

/**
 * Out-of-order, per project environment, for this session. Defaulted from each
 * project file.
 *
 * **Keyed by environment and not a single flag**, because it decides what an
 * apply will run. One variable would carry the choice made on dev onto UAT the
 * moment you clicked across — silently changing which migrations the next
 * confirmation would name. See `selKey`.
 */
const migrationsOutOfOrder = new Map<string, boolean>();

/**
 * Which migrations are marked to be **recorded without being run**, per
 * environment (Stage 39), by version.
 *
 * **Held here and not in the DOM** because the list is repainted by every
 * refresh, every apply and every environment change, and a mark that
 * disappeared when the list was redrawn would be a mark nobody could trust.
 * Pruned against each new reading by `pruneSkips`: a version that is no longer
 * pending cannot be skipped, and keeping it would let a stale tick change what
 * a later apply does.
 */
const migrationsSkip = new Map<string, Set<string>>();

function skipsFor(key: string): Set<string> {
  let set = migrationsSkip.get(key);
  if (!set) migrationsSkip.set(key, (set = new Set()));
  return set;
}

/**
 * Forget any mark that the newest reading no longer offers.
 *
 * Called with every reading that arrives. A migration that has been applied,
 * or that has left the folder, is not something an apply can be asked to mark.
 */
function pruneSkips(key: string, list: FlywayMigration[]) {
  const set = migrationsSkip.get(key);
  if (!set?.size) return;
  const markable = new Set(
    list.filter((m) => m.group === "pending" && m.version).map((m) => m.version as string),
  );
  for (const v of [...set]) if (!markable.has(v)) set.delete(v);
}

/**
 * **Check before every write**, per environment, for this session.
 *
 * Off by default, which is the whole of Stage 24: a stored reading is reused
 * when the migration files are provably unchanged, so clicking Repair after
 * looking at the environment costs no second `flyway info` — measured at 4.8s
 * each, almost all of it JVM start, whether the folder holds four migrations
 * or a thousand.
 *
 * Ticked, every write dialog asks Flyway first. Reported as the way the person
 * wants to decide it: *"if i know no one else is working I can work from cache
 * if in doubts i can force the check before running"*. A fingerprint sees the
 * files; it cannot see somebody else applying a migration to that database,
 * and this is the switch for when that is a real possibility.
 *
 * Beside `Out of order` and keyed like it, for the same reason: both change
 * what the button next to them does, and carrying either from dev onto UAT
 * would be deciding something about UAT that nobody looked at.
 */
const migrationsCheckFirst = new Map<string, boolean>();

/**
 * The last `info` per environment: its list, the folders it came from, the
 * fingerprint of those folders, and when it was read.
 *
 * `outOfOrder` is part of the entry rather than of the key because it is part
 * of the *answer*: `Ignored` becomes `Pending` with the flag on, so a reading
 * taken under one setting does not describe the other.
 */
const migrationsReading = new Map<
  string,
  { reading: FlywayReading; at: number; outOfOrder: boolean }
>();

/**
 * Environments where Flyway has asked for a repair but nothing is *failed*.
 *
 * The case is a migration edited after it ran: `info` still reports it as
 * `Success`, so the list looks healthy, and the only sign is `migrate`
 * refusing with a checksum mismatch and saying to run repair.
 *
 * Repair is now offered whether or not this is set, so it no longer decides
 * whether the button exists — it decides whether the button is *urging*,
 * and what its tooltip says. That is still worth carrying: it is the one
 * moment the app knows, from Flyway itself, that a repair is the way out.
 *
 * Set from Flyway's own words (decided in Rust, not matched here) and cleared
 * only by a repair — not by the render that follows the refused apply,
 * which would undo the emphasis in the same breath it appeared.
 */
const migrationsRepairAsked = new Set<string>();

/**
 * What each group is called.
 *
 * **Named for what happened, not for what an apply would do about it.** The
 * grouping axis is still the second one \u2014 that is the question worth
 * answering before applying \u2014 but the first pass put the axis in the
 * heading, and "Will not run" over a pile of applied migrations read as a
 * verdict: as though they had been rejected, when most of them are simply
 * done. Only the words changed here; nothing moved between groups.
 *
 * "Executed" is the loosest of the three, deliberately. A `Skipped`, `Ignored`
 * or `Missing` migration was never executed at all \u2014 but it is settled,
 * and the only thing a heading has to answer is whether the pile below it is
 * waiting for you. Each row still carries Flyway's own word for itself.
 */
const GROUP_LABELS: Record<FlywayGroup, { title: string; hint: string }> = {
  pending: { title: "Pending", hint: "Flyway will apply these, in this order." },
  failed: {
    title: "Failed",
    hint: "This blocks every other migration until it is repaired.",
  },
  done: {
    title: "Executed",
    hint:
      "Applied \u2014 or settled some other way: skipped, superseded, baselined. " +
      "An apply will not run these. Each row shows Flyway's own word for it.",
  },
};

/**
 * Every added project, as last read. Re-read when the pane opens and on
 * Refresh, never remembered across either: the files change with the branch.
 */
let flywayProjects: FlywayProjectView[] = [];

/**
 * Which project environment the list below is about. For this session; each
 * project's own `selected` seeds it.
 */
let migSelected: { projectId: string; environment: string } | null = null;

/**
 * Which environment the view last drew, so activating its tab does not start a
 * JVM to re-ask a question already on screen. Cleared by anything that makes
 * the list stale.
 */
let migViewShowing = "";

/** One key for everything held per environment. */
function selKey(projectId: string, environment: string): string {
  return `${projectId}\u0000${environment}`;
}

function selectedKey(): string {
  return migSelected ? selKey(migSelected.projectId, migSelected.environment) : "";
}

function selectedTarget(): { project: FlywayProjectView; env: FlywayEnvironment } | null {
  const sel = migSelected;
  if (!sel) return null;
  const project = flywayProjects.find((p) => p.id === sel.projectId);
  const env = project?.environments.find((e) => e.id === sel.environment);
  return project && env ? { project, env } : null;
}

/** Keep the selection if it still exists, else the first project's own. */
function validSelection(
  sel: { projectId: string; environment: string } | null,
): { projectId: string; environment: string } | null {
  const ok =
    sel &&
    flywayProjects.some(
      (p) => p.id === sel.projectId && p.environments.some((e) => e.id === sel.environment),
    );
  if (ok) return sel;
  for (const p of flywayProjects) {
    const env = p.selected ?? p.environments[0]?.id;
    if (env && p.environments.some((e) => e.id === env)) {
      return { projectId: p.id, environment: env };
    }
  }
  return null;
}

/** Re-read every project, and the matches, without asking Flyway anything. */
async function loadFlywayProjects(): Promise<boolean> {
  try {
    const listed = await api.flywayProjects();
    flywayProjects = listed.projects;
    if (listed.warning) results.setMessage(listed.warning);
    return true;
  } catch (err) {
    migrationsMessage(String(err));
    return false;
  }
}

/**
 * Draw the pane: the projects, then what Flyway says about the selected
 * environment.
 *
 * **Needs no connection.** Flyway connects with the project file's own
 * settings, so nothing here asks which connection is active (Stage 17 §2).
 */
async function renderMigrations() {
  const ui = migUi();
  ui.apply.hidden = true;
  ui.repair.hidden = true;
  if (!(await loadFlywayProjects())) return;

  if (!flywayProjects.length) {
    migSelected = null;
    ui.detail.hidden = true;
    drawProjects();
    paintPending(null);
    showFlywayOutput();
    return migrationsMessage(
      "No Flyway projects yet. Add the flyway.toml you open with Flyway Desktop " +
        "to see what each of its environments has applied and what is pending. " +
        "No connection needs to be open — Flyway connects by itself.",
      { label: "Add a project…", run: () => void addFlywayProject() },
    );
  }

  migSelected = validSelection(migSelected);
  drawProjects();
  // Only when the panel is open: a JVM start per launch, for a project nobody
  // looked at, is not a cost to pay on somebody's behalf.
  if (migOpen) await showSelected();
}

/** The project list: each file, and each of its environments. */
function drawProjects() {
  const t = selectedTarget();
  els.migPickerLabel.textContent = t
    ? `${t.project.name || (t.project.path.split(/[\\/]/).pop() ?? t.project.path)} \u00b7 ${t.env.id}`
    : flywayProjects.length
      ? "Choose an environment"
      : "No projects yet";
  migUi().projects.replaceChildren(
    ...flywayProjects.map((p) => {
      const box = elem("div", "mig-project");
      box.dataset.project = p.id;

      const file = p.path.split(/[\\/]/).pop() ?? p.path;
      const head = elem("div", "mig-project-head");
      const name = elem("span", "mig-project-name", p.name || file);
      name.title = p.path;
      const more = elem("button", "mini mig-project-more", "⋯") as HTMLButtonElement;
      more.title = "Remove this project from the list";
      more.onclick = () => void projectMenu(p);
      head.append(name, more);
      box.append(head);

      if (p.error) {
        // Listed, with the reason. A branch without the file is something to
        // say, not a reason to forget the project.
        box.append(elem("div", "mig-project-error", p.error));
        return box;
      }
      box.append(...p.environments.map((e) => environmentRow(p, e)));
      return box;
    }),
  );
}

function environmentRow(p: FlywayProjectView, e: FlywayEnvironment): HTMLElement {
  const row = elem("button", "mig-envrow") as HTMLButtonElement;
  row.dataset.env = e.id;
  const on = migSelected?.projectId === p.id && migSelected.environment === e.id;
  row.classList.toggle("selected", on);
  row.setAttribute("aria-pressed", String(on));
  row.append(
    elem("span", "mig-env-id", e.id),
    elem("span", "mig-env-target", e.target),
    matchBadge(e),
  );
  row.title =
    `${e.displayName ? `${e.displayName} (${e.id})` : e.id} — ${e.target}` +
    `${e.user ? ` as ${e.user}` : ""}\n${matchSentence(e)}`;
  row.onclick = () => void selectEnvironment(p, e);
  return row;
}

/**
 * Which of the user's connections this environment is: its colour and name,
 * or that it is none of them. This is what says "this is prod" before anybody
 * presses Apply (Stage 17 §3.2).
 */
function matchBadge(e: FlywayEnvironment): HTMLElement {
  const badge = elem("span", "mig-match");
  if (!e.matches.length) {
    badge.classList.add("none");
    badge.textContent = "no saved connection";
    return badge;
  }
  const dot = elem("span", "conn-dot");
  dot.style.background = e.matches[0].colour;
  badge.append(
    dot,
    elem(
      "span",
      "mig-match-name",
      e.matches[0].name + (e.matches.length > 1 ? ` +${e.matches.length - 1}` : ""),
    ),
  );
  if (readOnlyMatch(e)) badge.append(elem("span", "chip ro", "read-only"));
  return badge;
}

function matchSentence(e: FlywayEnvironment): string {
  if (!e.matches.length) return "This is not one of your saved connections.";
  const names = e.matches.map((m) => `“${m.name}”`).join(", ");
  return e.matches.length === 1
    ? `This is your connection ${names}.`
    : `This is your connections ${names}.`;
}

/** Any read-only match makes the environment read-only: two profiles for one
 *  database that disagree about writes get the safe answer. */
function readOnlyMatch(e: FlywayEnvironment): FlywayMatch | undefined {
  return e.matches.find((m) => m.readOnly);
}

async function selectEnvironment(p: FlywayProjectView, e: FlywayEnvironment) {
  const again = migSelected?.projectId === p.id && migSelected.environment === e.id;
  migSelected = { projectId: p.id, environment: e.id };
  drawProjects();
  // A preference, remembered for next launch. Losing it costs a click.
  void api.flywaySelectEnvironment(p.id, e.id).catch(() => {});

  setPickerOpen(false);
  if (!migOpen) setMigOpen(true);
  else if (!again || migViewShowing !== selectedKey()) await showSelected();
}

/**
 * Ask Flyway about the selected environment.
 *
 * **An answer for an environment you have since left is dropped.** Flyway
 * takes ten seconds on a real server, which is plenty of time to click
 * another environment — and a late answer drawn under the new one would put
 * the old one's migrations beside the new one's Apply button.
 */
async function showSelected() {
  const ui = migUi();
  ui.apply.hidden = true;
  ui.repair.hidden = true;
  const t = selectedTarget();
  if (!t) {
    ui.detail.hidden = true;
    migViewShowing = "";
    migProgressHide();
    paintPending(null);
    showFlywayOutput();
    return migrationsMessage("Choose an environment from the list above.");
  }
  const key = selKey(t.project.id, t.env.id);
  if (!migrationsOutOfOrder.has(key)) migrationsOutOfOrder.set(key, t.project.outOfOrder);
  const switched = migViewShowing !== key;
  migViewShowing = key;
  showEnvironmentDetail(t.project, t.env);
  showFlywayOutput();
  if (switched) paintPending(null);

  // **The same loader Apply and Repair use.** `info` starts a JVM and talks to
  // the server, so it is seconds of waiting like any other Flyway call, and it
  // used to announce itself with one grey line of text where the list goes —
  // which is how the first open of the tab came to look like a failed load.
  //
  // The list below is cleared only when it belonged to another environment.
  // Re-asking the one already on screen keeps its rows under the spinner,
  // because blanking them and painting them again is a flash that says
  // something changed when nothing did.
  if (switched) ui.list.replaceChildren();
  migProgressShow(`Asking Flyway about ${t.env.id}`, "flyway info");
  try {
    const reading = await api.flywayInfo(
      t.project.id,
      t.env.id,
      settings.flywayPath,
      outOfOrderFor(key),
    );
    if (selectedKey() !== key) return;
    // Kept, so the next write dialog can ask the disk instead of Flyway.
    paintReading(key, reading);
  } catch (err) {
    if (selectedKey() !== key) return;
    // Flyway's own words. It explains itself well, and paraphrasing would
    // replace an instruction with a summary.
    migrationsMessage(String(err));
  } finally {
    // Only the ask that is still the current one puts the panel away: a late
    // answer for an environment you have left would otherwise hide the spinner
    // belonging to the environment you are now waiting on.
    if (selectedKey() === key) migProgressHide();
  }
}

/**
 * What the rail button says: how many are waiting, or that one has failed.
 *
 * On the button rather than inside the panel, so a migration waiting is visible
 * while the panel is shut — and left showing while it is open, because a badge
 * that vanished on opening would read as "nothing pending". Only ever from a
 * reading — nothing asks Flyway to fill it — and cleared when the environment
 * changes, so it never describes the wrong one.
 */
function paintPending(list: FlywayMigration[] | null) {
  const failed = list?.filter((m) => m.group === "failed").length ?? 0;
  const pending = list?.filter((m) => m.group === "pending").length ?? 0;
  const count = failed || pending;
  const text = failed ? `${failed} failed` : pending ? `${pending} pending` : "";
  els.migPending.textContent = count ? String(count) : "";
  els.migPending.hidden = !count;
  els.migPending.classList.toggle("bad", failed > 0);
  els.btnMigrations.title = text
    ? `Migrations: ${text} (Ctrl+Shift+M)`
    : "Migrations (Ctrl+Shift+M)";
}

function outOfOrderFor(key: string): boolean {
  return migrationsOutOfOrder.get(key) ?? false;
}

/**
 * Paint a reading that has **just** arrived, and remember it.
 *
 * Split out of `showSelected` so the `info` that rides along with a repair or
 * an apply can be shown without asking Flyway a second time (Stage 24 §2.1).
 * Remembering comes first: a reading for an environment the user has since left
 * is still a true reading of it, and throwing it away would cost them the next
 * check.
 */
function paintReading(key: string, reading: FlywayReading) {
  migrationsReading.set(key, { reading, at: Date.now(), outOfOrder: outOfOrderFor(key) });
  // Before anything is drawn from it: the marks have to agree with the list
  // the person is about to look at.
  pruneSkips(key, reading.migrations);
  if (selectedKey() !== key) return;
  const t = selectedTarget();
  if (!t) return;
  paintPending(reading.migrations);
  if (!reading.migrations.length) {
    return migrationsMessage("This environment has no migrations.");
  }
  renderMigrationGroups(reading.migrations);
  showMigrationSource(reading.migrations);
  syncApplyButton(t.env, reading.migrations);
}

/**
 * The reading a confirmation will be built from, and how old it is.
 *
 * **The check is not dropped; it is asked of the disk first.** `flyway info`
 * costs ~4.8s because the cost is JVM start (Stage 24 §1); fingerprinting the
 * folders it read costs ~4ms for a thousand files. So the question "could this
 * answer have changed" is answered cheaply, and Flyway is asked again only
 * when it could have.
 *
 * Returns `null` when Flyway was asked and refused — the caller has already
 * had the message painted for it.
 */
async function readingForWrite(
  key: string,
  project: FlywayProjectView,
  env: FlywayEnvironment,
  button: HTMLButtonElement,
): Promise<{ reading: FlywayReading; readAt: number | null } | null> {
  const held = migrationsReading.get(key);
  const reusable =
    held &&
    !migrationsCheckFirst.get(key) &&
    held.outOfOrder === outOfOrderFor(key) &&
    // No folders means no way to tell whether anything moved — an environment
    // with no migrations at all. Nothing to reuse and nothing to confirm.
    held.reading.folders.length > 0;

  if (reusable) {
    // Cheap enough not to need a loader; `whileBusy` is still here because a
    // slow network share is somebody's migrations folder.
    const now = await whileBusy(button, "Checking…", () =>
      api.flywayFingerprint(held.reading.folders).catch(() => null),
    );
    if (now !== null && now === held.reading.fingerprint) {
      return { reading: held.reading, readAt: held.at };
    }
  }

  // **Before the confirmation, not after.** This is a Flyway run — a JVM
  // start, seconds — asked so the dialog can name what will actually happen.
  // It reported nothing at all once, so the click sat there: reported as "it
  // does not show any loader until we confirm".
  const fresh = await whileBusy(button, "Checking…", () =>
    api
      .flywayInfo(project.id, env.id, settings.flywayPath, outOfOrderFor(key))
      .catch(() => null),
  );
  if (!fresh) return null;
  paintReading(key, fresh);
  return { reading: fresh, readAt: null };
}

/**
 * How old the reading behind a confirmation is, as a sentence for the dialog.
 *
 * **The honest half of reusing one.** A fingerprint proves the files have not
 * moved; it proves nothing about somebody else writing to that database. So a
 * dialog built from a stored reading says so and says when, rather than
 * implying it just looked.
 */
function readingAge(readAt: number | null): string {
  if (readAt === null) return "Checked just now.";
  const secs = Math.max(0, Math.round((Date.now() - readAt) / 1000));
  const when =
    secs < 60
      ? `${secs} second${secs === 1 ? "" : "s"} ago`
      : `${Math.round(secs / 60)} minute${Math.round(secs / 60) === 1 ? "" : "s"} ago`;
  return `From the reading taken ${when} — the migration files have not changed since.`;
}

/**
 * The selected environment, said in full: where it points, as whom, which of
 * your connections that is, and where the files are read from.
 */
function showEnvironmentDetail(project: FlywayProjectView, env: FlywayEnvironment) {
  const host = migUi().detail;
  host.hidden = false;
  // **All of them.** There are two of these labels since Stage 24 — `Out of
  // order` and `Check first` — and removing only the first left one behind on
  // every redraw, which an existing test caught by finding two checkboxes
  // wearing the same id.
  for (const old of [...els.migViewActions.querySelectorAll(".mig-ooo")]) old.remove();
  const file = project.path.split(/[\\/]/).pop() ?? project.path;
  const folder = project.path.slice(0, project.path.length - file.length - 1);

  const target = elem("div", "mig-proj-env");
  target.append(
    Object.assign(document.createElement("b"), { textContent: env.id }),
    document.createTextNode(` · ${env.target}${env.user ? ` as ${env.user}` : ""}`),
  );

  const who = elem("div", "mig-proj-match", matchSentence(env));
  who.classList.toggle("none", env.matches.length === 0);

  const where = elem("div", "mig-proj-where", `Config · ${file} in ${folder || "—"}`);
  where.title = project.path;

  // Filled in by `showMigrationSource` once Flyway has answered, because the
  // answer is the only honest source for it.
  const from = elem("div", "mig-proj-from");
  from.hidden = true;

  host.replaceChildren(target, who, where, from);

  // Out-of-order changes which migrations Flyway will run, so it belongs where
  // the list is — toggling it re-asks and the answer visibly changes.
  const key = selKey(project.id, env.id);
  const label = document.createElement("label");
  label.className = "mig-ooo";
  label.title =
    "Apply a migration whose version is lower than one already applied. " +
    "The default comes from the project file.";
  const box = document.createElement("input");
  box.type = "checkbox";
  box.id = "mig-out-of-order";
  box.checked = outOfOrderFor(key);
  box.onchange = () => {
    migrationsOutOfOrder.set(key, box.checked);
    void showSelected();
  };
  label.append(box, document.createTextNode("Out of order"));
  // With the buttons: it changes what Apply will run.
  els.migViewActions.append(label);

  // **Check first**, beside it, because it decides the same kind of thing:
  // what the button next to it does before it does it.
  const check = document.createElement("label");
  check.className = "mig-ooo";
  check.title =
    "Ask Flyway again before every Apply or Repair, even when the migration " +
    "files have not changed.\n\nOff, the dialog is built from the last " +
    "reading whenever the files are provably untouched — which saves a " +
    "Flyway start, a few seconds, per click. Tick it when somebody else may " +
    "be applying migrations to this database.";
  const checkBox = document.createElement("input");
  checkBox.type = "checkbox";
  checkBox.id = "mig-check-first";
  checkBox.checked = migrationsCheckFirst.get(key) ?? false;
  // No re-ask on change: it decides what the *next* write dialog does, and
  // re-reading here would spend the very Flyway start it exists to control.
  checkBox.onchange = () => migrationsCheckFirst.set(key, checkBox.checked);
  check.append(checkBox, document.createTextNode("Check first"));
  els.migViewActions.append(check);
}

/**
 * Where the migrations are actually being read from.
 *
 * **Taken from the files Flyway reported, never from `locations`.** That
 * setting can be relative to the working directory, can be a list, can name a
 * classpath entry and can be overridden per environment; re-implementing its
 * resolution would produce a path that is merely plausible, which is worse
 * than none at all.
 */
function showMigrationSource(list: FlywayMigration[]) {
  const el = migUi().detail.querySelector(".mig-proj-from") as HTMLElement | null;
  if (!el) return;
  const folders = [
    ...new Set(
      list
        .map((m) => m.filepath)
        .filter((p): p is string => !!p)
        .map((p) => {
          const cut = Math.max(p.lastIndexOf("/"), p.lastIndexOf("\\"));
          return cut > 0 ? p.slice(0, cut) : p;
        }),
    ),
  ];
  el.hidden = folders.length === 0;
  if (!folders.length) return;
  el.textContent = `Migrations · ${folders.join("  ·  ")}`;
  el.title =
    folders.length === 1
      ? `Flyway is reading migrations from ${folders[0]}`
      : `Flyway is reading migrations from:\n${folders.join("\n")}`;
}

/** What can be done to a project from its row. The file is never touched. */
async function projectMenu(p: FlywayProjectView) {
  const what = await choose(p.name || "Flyway project", p.path, [
    { value: "cancel", label: "Cancel", primary: true },
    { value: "remove", label: "Remove from list", danger: true },
  ]);
  if (what !== "remove") return;
  try {
    await api.flywayRemoveProject(p.id);
    for (const key of [...migrationsOutOfOrder.keys()]) {
      if (key.startsWith(`${p.id}\u0000`)) migrationsOutOfOrder.delete(key);
    }
    // And the readings and the per-environment switch: a project that is gone
    // has no files to fingerprint, so holding its reading would be holding a
    // claim nothing can check.
    for (const key of [...migrationsReading.keys()]) {
      if (key.startsWith(`${p.id}\u0000`)) migrationsReading.delete(key);
    }
    for (const key of [...migrationsCheckFirst.keys()]) {
      if (key.startsWith(`${p.id}\u0000`)) migrationsCheckFirst.delete(key);
    }
    if (migSelected?.projectId === p.id) migSelected = null;
    await renderMigrations();
  } catch (err) {
    results.setMessage(String(err));
  }
}

/**
 * Add a project. **Asks nothing about connections**: which of them each
 * environment is gets worked out from the file, every time it is read.
 */
async function addFlywayProject() {
  try {
    const path = await api.flywayPickProject();
    if (!path) return;
    const added = await api.flywayAddProject(path);
    const env = added.selected ?? added.environments[0]?.id;
    await renderMigrations();
    // Land on it. Adding a project is asking to look at one, and the sidebar
    // row you would click next is the one the file already names.
    if (env) {
      const chosen = flywayProjects.find((p) => p.id === added.id);
      const row = chosen?.environments.find((e) => e.id === env);
      if (chosen && row) await selectEnvironment(chosen, row);
    }
  } catch (err) {
    results.setMessage(String(err));
  }
}

/**
 * Drop the cached schema of every open connection this environment is, so the
 * tree and autocomplete show what the apply just made (F6).
 *
 * Every database of the connection, not only the URL's: a migration names
 * whichever schemas it likes, and the URL's database is only Flyway's default.
 * Dropping a cache is free; the next expand fetches again.
 */
async function refreshMatchedSchemas(env: FlywayEnvironment): Promise<string[]> {
  const refreshed: string[] = [];
  for (const m of env.matches) {
    const entry = conns?.get(m.connectionId);
    if (!entry?.connected) continue;
    await Promise.all(
      entry.databases.map((db) => api.refreshSchema(entry.profile.id, db).catch(() => {})),
    );
    refreshed.push(m.name);
    if (conns?.active()?.profile.id === entry.profile.id) {
      renderDatabases(entry.profile.id, entry.databases);
      schemaMapFor = "";
      void loadCompletionSchema();
    }
  }
  return refreshed;
}

/** Draw the three groups, each collapsible, each counted. */
function renderMigrationGroups(list: FlywayMigration[]) {
  const order: FlywayGroup[] = ["failed", "pending", "done"];
  const boxes = order
    .map((g) => [g, list.filter((m) => m.group === g)] as const)
    .filter(([, rows]) => rows.length > 0)
    .map(([g, rows]) => migrationGroup(g, rows));
  migUi().list.replaceChildren(...boxes);
}

function migrationGroup(group: FlywayGroup, rows: FlywayMigration[]): HTMLElement {
  const box = elem("div", "mig-group");
  box.dataset.group = group;

  const open = !migrationsCollapsed.has(group);
  const head = elem("button", "mig-group-head") as HTMLButtonElement;
  head.setAttribute("aria-expanded", String(open));
  head.title = GROUP_LABELS[group].hint;
  head.append(
    icon("chevron"),
    elem("span", "mig-group-title", GROUP_LABELS[group].title),
    elem("span", "mig-group-count", String(rows.length)),
  );
  head.onclick = () => {
    if (migrationsCollapsed.has(group)) migrationsCollapsed.delete(group);
    else migrationsCollapsed.add(group);
    // Redrawn from what is already on screen: collapsing a group must not
    // start a JVM.
    box.classList.toggle("collapsed", migrationsCollapsed.has(group));
    head.setAttribute("aria-expanded", String(!migrationsCollapsed.has(group)));
  };

  const body = elem("div", "mig-group-body");
  body.append(...rows.map(migrationRow));

  box.classList.toggle("collapsed", !open);
  box.append(head, body);
  return box;
}

/**
 * One migration: a button that opens its SQL, and — where the width allows —
 * when it ran, or the one selection this edition of Flyway supports.
 *
 * **Two elements, not a button inside a button.** The row opens the file; the
 * action applies up to it. Nesting the second inside the first is invalid
 * markup and unreachable by keyboard, so the row is wrapped instead.
 */
function migrationRow(m: FlywayMigration): HTMLElement {
  const wrap = elem("div", "mig-row");
  const row = elem("button", "mig") as HTMLButtonElement;
  row.dataset.state = m.state.toLowerCase();
  row.dataset.group = m.group;
  row.append(
    elem("span", "v", m.version ?? "\u2014"),
    elem("span", "d", m.description),
    elem("span", "s", m.state),
  );
  const when = m.installedOnUtc ? ` \u00b7 applied ${m.installedOnUtc}` : "";
  row.title = `${m.version ?? "repeatable"} \u2014 ${m.description}\n${m.state}${when}\n${
    m.filepath ?? "(no file)"
  }`;
  row.onclick = () => void openMigration(m);

  // Shown only where there is width for it — see `.mig-when` in the stylesheet.
  // **Stage 39's cell, and it is first for two reasons.** It is row selection,
  // which is where people look for it — the ask was "select and then skip
  // them". And it is the only place it fits: put beside "Apply up to here" it
  // added ~32px to the action cell of a 380px pane, which squeezed the version
  // column down to its 56px minimum and spilled a 14-digit timestamp version
  // over the description. That is the exact failure the comment on
  // `.mig-view .mig` warns about, and a test caught it.
  //
  // Always present, even when empty, so every row's version starts at the same
  // x — the alignment the icons were introduced for in the first place.
  const pick = elem("span", "mig-pick");

  const cell = elem("span", "mig-when");

  // **Only a pending versioned migration can be marked.** An applied one has
  // its history row already, a failed one blocks everything until it is
  // repaired, and a repeatable has no version so it cannot be a `-target`.
  const key = selectedKey();
  const version = m.version ?? "";
  const markable = m.group === "pending" && !!m.version;
  const marked = markable && skipsFor(key).has(version);

  /**
   * Turn the mark on or off.
   *
   * A toggle rather than an action: nothing happens until Apply, because one
   * migration cannot be skipped on its own — `-target` is a ceiling, so
   * marking V4 while V2 and V3 are still pending would mark those too. The
   * decision per row and the apply that carries it out have to be the same
   * gesture.
   *
   * Redrawn from the reading already in hand, so toggling never starts a JVM.
   */
  const toggleMark = () => {
    const set = skipsFor(key);
    if (set.has(version)) set.delete(version);
    else set.add(version);
    const held = migrationsReading.get(key);
    const env = selectedTarget()?.env;
    if (held) {
      renderMigrationGroups(held.reading.migrations);
      if (env) syncApplyButton(env, held.reading.migrations);
    }
  };

  if (markable) {
    // **A checkbox, and it is always on screen.** The first draft was an icon
    // button at `opacity: 0` until the row was hovered, like `Apply up to
    // here` beside it. Two things were wrong with that, both reported from
    // use: a control nobody can see is a control nobody knows about, and the
    // 32px button overflowed its 22px cell by 7px — it drew *over* the version
    // beside it and 3px out of the pane's left edge. A box that is always
    // drawn has a fixed size and needs no hover to be found.
    const skip = elem("button", "mig-skip") as HTMLButtonElement;
    skip.append(icon("check"));
    skip.setAttribute("aria-pressed", marked ? "true" : "false");
    // Icon-only: the pane is 380px and the row already carries three columns.
    // D-002 asks for an icon on every control and allows the label to be
    // hidden; it does not allow the name to be unavailable, so it is here.
    skip.setAttribute("aria-label", `Mark V${version} as applied without running it`);
    skip.title =
      `Mark V${version} as applied without running it.\n` +
      "Flyway writes its schema history row and runs none of its SQL, so it " +
      "stops being reported as pending.\nUse this when it was applied by hand.";
    skip.onclick = (e) => {
      e.stopPropagation();
      toggleMark();
    };
    pick.append(skip);
  }

  if (markable) {
    // **A stopping point**: `-target=N` applies everything pending up to and
    // including N. Offered only on a versioned migration, because a repeatable
    // one cannot be a target.
    //
    // It used to be the *only* picking this edition allowed — `-cherryPick`
    // answers "not supported by Community", measured 2026-09-28 — and Stage 18
    // §7.2 concluded that a basket of checkboxes would therefore offer
    // something Flyway refuses. Stage 39 found the other route: the mark in
    // `.mig-pick` beside this row, which does not ask Flyway to pick at all.
    const upto = elem("button", "mini mig-uptohere", "Apply up to here") as HTMLButtonElement;
    upto.title = `Apply everything pending up to and including V${version}, in order`;
    upto.onclick = (e) => {
      e.stopPropagation();
      void applyMigrations(m.version ?? undefined);
    };
    cell.append(upto);

    if (marked) {
      // **What will happen, said over the button that would do the opposite.**
      // It was a line of its own below the row, which grew the row by 11px the
      // instant it appeared — moving the checkbox out from under the pointer
      // that had just pressed it, so unmarking meant chasing it. Putting it
      // *instead* of the button only inverted that: the row then shrank by 9.
      //
      // So the button stays in the layout and is hidden, and the note is laid
      // over it. The row's height is the button's in both states, in both
      // engines — which `renderMigrationGroups` relies on more than it looks,
      // since a mark redraws the whole list. A stopping point at the migration
      // being recorded is the one reading nobody means, so it is not offered.
      cell.append(elem("span", "mig-skip-note", "will be marked, not run"));
      // Drawn on the row rather than the button, so the version and the
      // description can be struck through together.
      wrap.classList.add("mig-skipping");
    }
  } else if (m.installedOnUtc) {
    cell.textContent = m.installedOnUtc.replace("T", " ").replace("Z", "");
  }

  // **And the same three things on right click.** The row carries one control
  // per cell and two of them are quiet until hovered, which is fine for a
  // shortcut and poor as the only way in. The menu names each action in words,
  // on the whole row rather than a 22px target, and is where this app already
  // puts a row's actions — the schema tree has done it since Stage 12.
  wrap.oncontextmenu = (e) =>
    contextMenu(e, [
      {
        label: `${m.version ? `V${m.version}` : "Repeatable"} \u00b7 ${m.description}`,
        run: () => {},
        heading: true,
      },
      { label: "Open the SQL", run: () => void openMigration(m) },
      ...(markable
        ? [
            {
              label: "Apply up to here",
              run: () => void applyMigrations(m.version ?? undefined),
            },
            {
              label: marked ? "Clear the mark" : "Mark as applied, do not run",
              run: toggleMark,
            },
          ]
        : []),
    ]);

  wrap.append(pick, row, cell);
  return wrap;
}

/**
 * Offer Apply, or say why not.
 *
 * **Three states, and the difference between them is the point.** Hidden when
 * nothing is selected. Disabled with a reason when there is nothing to run,
 * when a matching connection is read-only, or when a failure is blocking everything:
 * a button that is simply missing makes people wonder whether the feature
 * exists, and one that is enabled and then refuses wastes a confirmation.
 *
 * The refusal is repeated in Rust, which is where it counts \u2014 this is the
 * courtesy, not the guard.
 */
function syncApplyButton(env: FlywayEnvironment, list: FlywayMigration[]) {
  const { apply: btnApply, repair: btnRepair } = migUi();
  const ro = readOnlyMatch(env);
  const readOnly = !!ro;
  const pending = list.filter((m) => m.group === "pending");
  const failed = list.filter((m) => m.group === "failed");

  // **Repair is always offered.** It used to appear only when something was
  // `Failed`, on the reasoning that it rewrites the schema history and should
  // not be a button somebody presses to see what it does. That reasoning was
  // backwards: two of the three things repair fixes are invisible in this
  // list. A checksum that drifted when a migration was edited after it ran is
  // reported by `info` as `Success`, and so is an entry whose file has since
  // been deleted. A button that appears only when the list looks wrong is
  // missing in exactly the cases the list cannot see.
  //
  // What keeps it safe is the confirmation, not the hiding: it names what will
  // be rewritten and what will not be undone, and it differs between the two
  // situations.
  const asked = migrationsRepairAsked.has(selectedKey());
  btnRepair.hidden = false;
  btnRepair.disabled = readOnly;
  // Available always, urged only when something has actually asked for it \u2014
  // a failure blocking the list, or Flyway's own instruction after it refused
  // an apply.
  btnRepair.classList.toggle("urge", !readOnly && (failed.length > 0 || asked));
  btnRepair.title = readOnly
    ? `This is your connection “${ro.name}”, which is marked read-only. ` +
      "Editing the schema history is a write."
    : failed.length
      ? `Clear the failed entry for ${failed.map((m) => m.version ?? "?").join(", ")}`
      : asked
        ? "Flyway asked for a repair when the last apply was refused."
        : "Make the schema history agree with the migration files \u2014 after one " +
          "was edited, deleted, or failed.";

  btnApply.hidden = false;
  // Spelled out. The trailing "\u2026" is a convention for "this opens a
  // dialog", and it was read as a label cut short — which, in a 340px pane, is
  // exactly what a label often is.
  // How many of the pending rows are marked to be recorded rather than run
  // (Stage 39). The button has to say so: "Apply 5 pending" on a list where
  // two of them will not run is the one sentence this pane must not print.
  const marks = skipsFor(selectedKey());
  const willMark = pending.filter((m) => m.version && marks.has(m.version));
  const willRun = pending.filter((m) => !(m.version && marks.has(m.version)));
  btnApply.textContent = !pending.length
    ? "Apply"
    : willMark.length
      ? `Apply ${willRun.length}, mark ${willMark.length}`
      : `Apply ${pending.length} pending`;

  const reason = readOnly
    ? `This is your connection “${ro.name}”, which is marked read-only. ` +
      "Edit it and clear “Read-only” to allow writes."
    : failed.length
      ? `Version ${failed[0].version ?? "?"} failed, and Flyway will not apply anything until it is repaired.`
      : pending.length === 0
        ? "Nothing is pending."
        : "";

  btnApply.disabled = reason !== "";
  btnApply.title =
    reason ||
    (willMark.length
      ? `Run ${willRun.map((m) => m.version ?? "?").join(", ") || "nothing"}` +
        ` \u00b7 record ${willMark.map((m) => m.version).join(", ")} without running them`
      : `Apply ${pending.map((m) => m.version ?? "?").join(", ")}`);
}

/**
 * Apply the pending migrations, once the user has said so in front of the list.
 *
 * **This is the one place the app runs SQL nobody typed**, and the rule it
 * does not break is the one the user set: *"even when a query is auto executed
 * the user has full access to review the content of each before."* Every
 * migration named here can be opened and read, from this pane, before this
 * button is pressed.
 *
 * The confirmation names the versions rather than counting them. "Apply 3
 * migrations?" is a question about arithmetic; "V5, V6, V7" is a question
 * about which changes.
 */
/**
 * Apply, once the user has said so in front of the list.
 *
 * `upTo` is a version from a row's "Apply up to here": everything pending up
 * to and including it runs, which is what Flyway's `-target` does. Without it,
 * every pending migration runs — Flyway's own default.
 *
 * **The confirmation names what will run and nothing else.** An earlier draft
 * also listed what would be left behind; the list underneath the dialog
 * already says that, and a dialog that names migrations it will *not* touch
 * invites reading the list as the thing being applied.
 */
/**
 * One plan step, in the words of the person reading the dialog.
 *
 * Flyway's own vocabulary is not used here on purpose. `-target` and
 * `-skipExecutingMigrations` are what the step *is*; what it *does* is run
 * some SQL or decline to, and that is the thing being agreed to.
 */
function describeStep(step: FlywayStep): string {
  switch (step.kind) {
    case "repeatables":
      return "run the repeatable migrations, for real";
    case "skip":
      return `record everything up to V${step.upTo} without running it`;
    case "run":
      return step.upTo === null
        ? "run everything that is left"
        : `run up to and including V${step.upTo}`;
  }
}

async function applyMigrations(upTo?: string) {
  const target = await freshTarget();
  if (!target) return;
  const { project, env } = target;
  const key = selKey(project.id, env.id);
  const outOfOrder = outOfOrderFor(key);
  const read = await readingForWrite(key, project, env, migUi().apply);
  if (!read) return void showSelected();
  const list = read.reading.migrations;

  const pending = list.filter((m) => m.group === "pending");
  // Up to and including the row that asked, in the order Flyway reported.
  const stop = upTo ? pending.findIndex((m) => m.version === upTo) : -1;
  const running = stop === -1 ? pending : pending.slice(0, stop + 1);
  if (!running.length) return void showSelected();

  // **What the person decided, row by row** (Stage 39). Only versioned
  // migrations can carry a decision: a repeatable has no version, so it cannot
  // be a `-target` and the only thing a plan can do about one is run it.
  const marks = skipsFor(key);
  const decided: FlywayDecision[] = running
    .filter((m) => m.version)
    .map((m) => ({
      version: m.version as string,
      action: marks.has(m.version as string) ? "skip" : "run",
    }));
  const willMark = decided.filter((d) => d.action === "skip").map((d) => d.version);
  // Any repeatable still pending anywhere in the list, not merely in this
  // range: `-target` does not bound them, so one further down is still in
  // reach of a skip step.
  const pendingRepeatable = pending.some((m) => !m.version);
  const steps = await api.flywayPlan(decided, pendingRepeatable, stop === -1);

  const named = running
    .map((m) => {
      const mark = m.version && marks.has(m.version) ? "  \u2014 recorded, not run" : "";
      return `  ${m.version ? `V${m.version}` : "repeatable"}  ${m.description}${mark}`;
    })
    .join("\n");
  // The plan, when there is one worth showing. One step is what this app has
  // always done and needs no explaining; more than one is a thing the person
  // should see before they agree to wait for it.
  const plan =
    steps.length > 1
      ? `\nFlyway will be started ${steps.length} times, in this order:\n\n` +
        steps.map((st, i) => `  ${i + 1}. ${describeStep(st)}`).join("\n") +
        `\n\nAbout ${Math.round((steps.length * 4.6) / 5) * 5} seconds. ` +
        "**This is not one operation**: if a later run fails, the earlier ones " +
        "have already been written and will not be undone.\n"
      : "";
  const title = willMark.length
    ? `Apply ${decided.length - willMark.length}, record ${willMark.length} without running?`
    : `Apply ${running.length} migration${running.length === 1 ? "" : "s"}?`;
  const go = await choose(
    title,
    `Flyway will work against ${describeTarget(env)}` +
      `\n\nIn this order:\n\n${named}\n\n` +
      (willMark.length
        ? `V${willMark.join(", V")} ${willMark.length === 1 ? "gets" : "get"} a schema ` +
          "history row and none of its SQL runs. Afterwards Flyway reports it as " +
          "applied, and nothing in the database says it was not \u2014 so this is " +
          "only right if it really was applied another way.\n\n"
        : "") +
      // Keyed off the plan, not off the inputs: a plan that opens with a run
      // step applies the repeatables inside that step, in Flyway's own order,
      // and saying otherwise would describe a prologue that is not there.
      (steps[0]?.kind === "repeatables"
        ? "The repeatable migrations run first, for real. Flyway applies them in " +
          "every invocation and no target excludes them, so recording anything " +
          "before them would record them too \u2014 but it does mean they run " +
          "before the versioned migrations below, and one that reads a table " +
          "those create will fail here.\n\n"
        : "") +
      (outOfOrder ? "Out of order is on.\n\n" : "") +
      plan +
      "\nThis changes the database. It cannot be undone from here.\n\n" +
      readingAge(read.readAt),
    [
      { value: "cancel", label: "Cancel", primary: true },
      { value: "go", label: `Apply to ${env.id}`, danger: true },
    ],
  );
  if (go !== "go") return;

  const doneBusy = buttonBusy(migUi().apply, "Applying\u2026");
  // Whether the list on screen is already the list as it is now.
  let painted = false;
  // What we know: the operation, where, and which migrations were asked for.
  migProgressShow(
    steps.length > 1
      ? `Applying to ${env.id} in ${steps.length} Flyway runs`
      : `Applying ${running.length} migration${running.length === 1 ? "" : "s"} to ${env.id}`,
    running.map((m) => (m.version ? `V${m.version}` : m.description)).join(", "),
  );
  try {
    const out = await api.flywayMigrate(
      project.id,
      env.id,
      { url: env.url, user: env.user },
      settings.flywayPath,
      outOfOrder,
      // Only when a row asked for it: no target means every pending migration,
      // which is what Flyway does on its own. It is also what tells Rust
      // whether the plan's trailing step reaches the end of the list.
      stop === -1 ? null : (upTo ?? null),
      decided,
      pendingRepeatable,
    );
    // The list Flyway reported in the same invocation, free (Stage 24 §2.1).
    // A targeted apply has none — `-target` would have made its `info` call
    // everything above the target `Above Target`, so that one is not batched —
    // and `showSelected` below asks for it.
    if (out.info) {
      paintReading(key, out.info);
      painted = true;
    }
    const refreshed = await refreshMatchedSchemas(env);
    migrationsOutcome(
      `Flyway applied ${out.executed} migration${out.executed === 1 ? "" : "s"} to ${env.id}` +
        // **Counted and named separately, never folded into "applied".** The
        // database keeps no record that these did not run, so the report of the
        // run that wrote them is the only place anybody will read it.
        (out.skipped
          ? ` · recorded ${out.skipped} without running ${out.skipped === 1 ? "it" : "them"}` +
            (willMark.length ? ` (V${willMark.join(", V")})` : "")
          : "") +
        (out.steps > 1 ? ` · ${out.steps} Flyway runs` : "") +
        (out.target ? ` · now at ${out.target}` : "") +
        (refreshed.length
          ? ` · refreshed the schema of ${refreshed.join(", ")}.`
          : ". The schema tree may need a refresh."),
    );
    // The marks have done their job. Leaving them set would re-arm them for
    // the next apply, against migrations that are no longer pending — and
    // `pruneSkips` would drop them anyway at the next reading, which would be
    // the same thing happening silently and later.
    marks.clear();
  } catch (err) {
    // Flyway's own words, verbatim. It names the file, the line and the SQL
    // error, and a paraphrase would throw all three away.
    const failure = err as Partial<FlywayApplyFailed>;
    // **How far it got, before Flyway's words.** An apply is a sequence since
    // Stage 39, so "it failed" no longer implies "nothing happened": the steps
    // before the one that failed are written and will not be undone.
    const got =
      (failure.stepsPlanned ?? 1) > 1 && (failure.stepsRun ?? 0) > 0
        ? `Flyway run ${(failure.stepsRun ?? 0) + 1} of ${failure.stepsPlanned} failed. ` +
          `The first ${failure.stepsRun} ${failure.stepsRun === 1 ? "has" : "have"} already ` +
          "been written — refresh the list to see where it stopped. "
        : "";
    migrationsOutcome(got + (failure.message ?? String(err)));
    // And if Flyway said the way out is a repair, make one reachable. It is
    // the only signal for a checksum mismatch, which shows up nowhere in the
    // list.
    if (failure.suggestsRepair) migrationsRepairAsked.add(key);
  } finally {
    // Before `showSelected` below, which asks Flyway for `info` and would
    // replace this run's report with that one.
    await captureFlywayRun();
    // After the capture: the outcome sentence was already painted, and the
    // report arrives a moment later.
    showFlywayOutput();
    migProgressHide();
    doneBusy();
  }
  // Only when the run did not bring a list with it: a batched `info` has
  // already been painted, and asking again would spend the Flyway start this
  // stage exists to save.
  if (!painted) await showSelected();
}

/**
 * The selected environment as the file reads **now**.
 *
 * A confirmation is a description of a database, and it must describe the one
 * that will be written to. So the projects are re-read before every dialog —
 * and Rust checks the same URL and user again when the button is pressed.
 */
async function freshTarget(): Promise<{ project: FlywayProjectView; env: FlywayEnvironment } | null> {
  const before = selectedKey();
  if (!before || !(await loadFlywayProjects())) return null;
  const t = selectedTarget();
  if (!t || selectedKey() !== before) {
    await renderMigrations();
    return null;
  }
  drawProjects();
  return t;
}

/**
 * `"uat" — uat.example.com:3306 as svc_uat.` and which of the user's
 * connections that is. Every write dialog opens with it.
 */
function describeTarget(env: FlywayEnvironment): string {
  return (
    `“${env.id}” — ${env.target}${env.user ? ` as ${env.user}` : ""}.\n` +
    matchSentence(env)
  );
}

/**
 * Repair the schema history, once the user has agreed to what that means.
 *
 * **The confirmation is the feature.** `repair` sounds like it fixes the
 * database and it does not: measured against the fixture on 2026-09-16, it
 * removed the failed row and left every column exactly as it was. Flyway's own
 * refusal says it too — *"Please remove any half-completed changes then run
 * repair"* — and that instruction is worthless to somebody who thinks repair
 * is what removes them.
 *
 * So the dialog says three things, in this order: what it removes, what it
 * does **not** undo, and what happens next.
 *
 * **Two situations, two dialogs**, because repair does two different jobs and
 * agreeing to one is not agreeing to the other. With something failed it
 * clears that entry and the migration becomes pending again. With nothing
 * failed it realigns checksums — which leaves an edited migration applied
 * in its *original* form while the history now claims the edited file ran.
 * Somebody told only the first sentence would reasonably expect the edit to
 * have been applied.
 */
async function repairMigrations() {
  const target = await freshTarget();
  if (!target) return;
  const { project, env } = target;
  const key = selKey(project.id, env.id);

  const read = await readingForWrite(key, project, env, migUi().repair);
  if (!read) return void showSelected();
  const failed = read.reading.migrations.filter((m) => m.group === "failed");

  const named = failed
    .map((m) => `  ${m.version ? `V${m.version}` : "repeatable"}  ${m.description}`)
    .join("\n");
  const go = await choose(
    `Repair the schema history of “${env.id}”?`,
    `${describeTarget(env)}\n\n` +
    (failed.length
      ? `Flyway will remove the failed entry from this environment's schema ` +
        `history:\n\n${named}\n\n` +
        "It does not undo anything the migration already did. If it ran some of " +
        "its statements before it failed, those changes are still in the " +
        "database \u2014 check them yourself first.\n\n" +
        "Afterwards the migration counts as pending again, and the next apply " +
        "will run it from the start."
      : // Nothing is failed, so this is repair's other half \u2014 the half that
        // answers a checksum mismatch. Measured against Flyway 13.5.0 on
        // 2026-09-16: it reported `Aligned applied migration checksums`, and
        // the history row kept its original `installed_on` and
        // `execution_time`. Only the checksum column was rewritten; nothing
        // re-ran.
        "Nothing here is failed, so this is repair's other half: making the " +
        "schema history agree with the migration files as they are now.\n\n" +
        "Flyway will realign the checksum of any migration whose file was " +
        "edited after it ran, and mark as deleted any entry whose file is " +
        "gone.\n\n" +
        "It does not run, re-run or undo anything, and it does not touch your " +
        "tables. An edited migration stays applied exactly as it was first " +
        "executed \u2014 the edit is recorded as though it had always been " +
        "there, not applied to the database.\n\n" +
        "You will be told what it changed.") +
      `\n\n${readingAge(read.readAt)}`,
    [
      { value: "cancel", label: "Cancel", primary: true },
      { value: "go", label: `Repair ${env.id}`, danger: true },
    ],
  );
  if (go !== "go") return;

  const doneBusy = buttonBusy(migUi().repair, "Repairing\u2026");
  let painted = false;
  migProgressShow(
    `Repairing the schema history of ${env.id}`,
    failed.length
      ? failed.map((m) => (m.version ? `V${m.version}` : m.description)).join(", ")
      : "realigning checksums",
  );
  try {
    const out = await api.flywayRepair(
      project.id,
      env.id,
      { url: env.url, user: env.user },
      settings.flywayPath,
      outOfOrderFor(key),
    );
    // The refreshed list came back with the repair, in the same JVM.
    if (out.info) {
      paintReading(key, out.info);
      painted = true;
    }
    migrationsRepairAsked.delete(key);
    const touched = [...out.removed, ...out.deleted, ...out.aligned];
    migrationsOutcome(
      touched.length === 0
        ? // Success and "nothing needed doing" are different answers, and
          // reporting the second as the first tells somebody their problem is
          // fixed when nothing was touched.
          "Flyway found nothing to repair. The schema history is already consistent."
        : `${out.actions.join(". ") || "Repaired"}: ` +
            touched.map((m) => (m.version ? `V${m.version}` : m.description)).join(", ") +
            ". The database itself is unchanged.",
    );
  } catch (err) {
    // Flyway's own words, verbatim.
    migrationsOutcome(String(err));
  } finally {
    await captureFlywayRun();
    // After the capture: the outcome sentence was already painted, and the
    // report arrives a moment later.
    showFlywayOutput();
    migProgressHide();
    doneBusy();
  }
  if (!painted) await showSelected();
}

/**
 * Open a migration's SQL in a tab.
 *
 * **Not bound to the file.** This stage reads migrations and does not write
 * them: a tab carrying the path would make Ctrl+S overwrite a migration, and
 * editing one that has already been applied changes its checksum and breaks
 * the next validation. So the contents arrive in an ordinary untitled tab.
 */
async function openMigration(m: import("./api").FlywayMigration) {
  if (!m.filepath) {
    results.setMessage(`Flyway gave no file for ${m.description}.`);
    return;
  }
  try {
    const f = await api.readFile(m.filepath);
    const title = `${m.version ? `V${m.version}` : ""} ${m.description}`.trim();
    // A tab belongs to a connection, and projects no longer need one open
    // (Stage 17). With nothing connected there is still something to read, so
    // it opens in the viewer, which never runs or saves anything either.
    if (!conns?.active()) return showValue(title, f.contents);
    const tab = tabs.create({
      contents: f.contents,
      title,
      origin: "migration",
    });
    tabs.activate(tab.id);
  } catch (err) {
    results.setMessage(String(err));
  }
}

/**
 * **Wired up.**
 *
 * Everything above is module evaluation, and `boot.ts` imports this module only
 * once the preferences are in place — so between the window being painted from
 * `index.html` and this line, the controls are on screen with no handlers on
 * them. In the app that gap is one local file read; for the tests it is the
 * difference between clicking a button and clicking a picture of one, so it is
 * marked rather than left to timing.
 *
 * Nothing in the app reads it.
 */
document.documentElement.dataset.ready = "1";
