// Script tabs: several SQL buffers open at once, each with its own editor
// state, its own results, and its own backend connection.

import type { EditorState, Text } from "@codemirror/state";
import type { EditorView } from "@codemirror/view";

import type {
  CellValue,
  ColumnMeta,
  ScriptResult,
  SkippedStatement,
  SourceTable,
  StatementDiagnosis,
} from "./api";
import { createEditorState, STARTER_DOC } from "./editor";
import { icon, type IconName } from "./icons";
import { emptySelection, type GridSelection } from "./grid";
import type { ChartPlan } from "./chartview";
import { emptyLog, type SeqFilter, type SequenceLog } from "./sequence";

/**
 * What a tab *is*.
 *
 * `sql` is every tab there has ever been: an editor buffer with its own
 * results. `dictionary` is an **editor** tab that runs nothing: it holds the
 * TOML file saying what a database's tables and columns mean (Stage 25) — the
 * editor with the SQL controls off and TOML in place of SQL.
 *
 * There was a third, `migrations`: a view onto one Flyway project environment
 * shown in place of the editor (Stage 18). Since Stage 28 that view is a panel
 * docked on the right, so no tab is anything but an editor.
 */
export type TabKind = "sql" | "dictionary";

/**
 * Which of the output pane's views a tab is reading (Stage 29; Diagnosis added
 * in Stage 35).
 */
export type OutputView = "results" | "sequence" | "diagnosis" | "chart";

export interface ScriptTab {
  /** Stable for the tab's whole life; this is what the backend keys on. */
  id: string;
  /**
   * The connection this tab belongs to, for life. Tabs never migrate.
   *
   * **`null` means it belongs to none of them** and would be shown in every
   * strip. Only Stage 18's migrations tab ever was, and it is gone (Stage 28);
   * the case is still handled so a global tab can come back without surgery.
   */
  connectionId: string | null;
  kind: TabKind;
  /**
   * Which view of the output pane this tab is reading (Stage 29).
   *
   * **Per tab**, like `activeResultIndex` and unlike Ctrl+J's shut state: a tab
   * whose run returned no rows is worth leaving in Sequence while the tab
   * beside it shows its grid, and switching tabs must not change what you were
   * reading. Not persisted, like every other pane state here.
   */
  outputView: OutputView;
  /**
   * What has run in this tab, newest run first (Stage 29).
   *
   * Not part of `emptyResultState`: closing a result releases its rows, and
   * `closeStatement` does that by splicing the array the grid reads — so a log
   * living there would lose its own history. These records hold no rows.
   */
  sequence: SequenceLog;
  /** Where Sequence was scrolled to, so a repaint does not jump to the top. */
  seqScrollTop: number;
  /**
   * What Diagnose produced in this tab, one entry per statement it measured
   * (Stage 35).
   *
   * Beside `result` rather than inside it: a diagnosis is about a statement,
   * not about the rows it returned — and in diagnose mode there are no rows.
   */
  diagnoses: StatementDiagnosis[];
  /** Statements Diagnose would not touch, and why. Shown, never swallowed. */
  diagnoseSkipped: SkippedStatement[];
  /** Which statements Sequence is showing. Per tab, like the view itself. */
  seqFilter: SeqFilter;
  /**
   * How the Chart view is configured, and the grouped result it asked the
   * server for, if any (Stage 40).
   *
   * Part of `emptyResultState`, which is the whole point: a chart is a reading
   * of *this* result, and the next run may not have the same columns to group
   * by — the same reason `colWidths` is cleared there.
   */
  chart: ChartState;
  /**
   * Charts kept for comparison (Stage 40.1).
   *
   * Outside `emptyResultState` on purpose — see `PinnedChart`. Changing the
   * query is how the second chart gets made, so a run that cleared these would
   * destroy the comparison at the exact moment it was being set up.
   */
  chartPins: PinnedChart[];
  /**
   * What the run in flight was called, while `busy` — null otherwise.
   *
   * `busy` says that something is running; this says **which** run, which is
   * the part the grid's "Running…" cannot. A log of five runs needs to know
   * whether the sixth is a Run all or one statement.
   */
  runningWhat: string | null;
  title: string;
  filePath: string | null;
  dialect: string;
  /** "utf-8" | "utf-8-lossy". Lossy tabs must not Save over their source. */
  encoding: string;
  /** "lf" | "crlf" — what to write back. */
  lineEnding: string;
  /** The file began with a UTF-8 BOM, so a Save puts one back. */
  bom: boolean;
  /** Modification time when opened or last saved; seeds the conflict check. */
  mtimeMs: number | null;

  /**
   * Text as last loaded or saved. Dirtiness is `doc !== baseline`, never a
   * "was edited" flag — typing a character and undoing it must leave the tab
   * clean, or people learn to dismiss the unsaved-changes prompt.
   *
   * Stored as CodeMirror `Text` so the comparison is a cheap tree compare
   * rather than an O(n) string build on every keystroke.
   */
  baseline: Text;

  /** Owns the doc, the cursor, and the undo history. */
  state: EditorState;

  // --- results, kept per tab so switching away and back restores them exactly
  result: ScriptResult | null;
  /** Last failure for this tab. Held as state so it survives a tab switch. */
  error: string | null;
  /**
   * Byte offset, within this tab's buffer, of the script that produced
   * `result`.
   *
   * Zero for "run everything"; the selection's start when a selection was run;
   * the statement's start when one statement was. With each statement's own
   * span, this is what lets a result point back at the SQL that made it.
   */
  resultBase: number;
  activeResultIndex: number;
  colWidths: Map<string, number>;
  /**
   * Selected rows and columns of the active statement's result. Lives on the
   * tab so a selection survives a tab switch, like widths and scroll position.
   */
  colSelection: GridSelection;
  /**
   * The table this tab's results came from, when they came from exactly one —
   * set by the schema tree's browse action, which is the only place we know it.
   * Per tab, not global: switching tabs must not carry another tab's source
   * into an export and claim a fidelity it does not have.
   */
  sourceTable: SourceTable | null;
  scrollTop: number;

  busy: boolean;
  activeDb: string | null;
  /** MySQL's own connection id for this tab, 0 until it first runs. */
  serverConnId: number;
  /** Set while the tab has never been saved, so the number can be reused. */
  untitledNumber: number | null;
  /**
   * Where this tab came from, when it was not opened by the person at the
   * keyboard.
   *
   * A tab that appears unbidden must not look like one you opened, so it is
   * marked in the strip and the mark survives a restart. It clears on Save:
   * once the buffer is a file you chose a name and a place for, the question
   * "where did this come from" has been answered.
   *
   * **This was a boolean called `external` and it should not have been.** The
   * mark said "Added by an MCP client" because MCP was the only thing that
   * could set it — so when Stage 15 opened migrations through the same door,
   * every migration claimed to have come from an MCP client. A fact with two
   * possible answers does not fit in a flag.
   */
  origin: TabOrigin;
}

/**
 * Who opened a tab. `own` is the ordinary case: you did.
 *
 * A closed set rather than a free string, because each value owes the strip a
 * mark and a sentence, and a value nobody wrote those for would show as
 * nothing at all.
 */
export type TabOrigin = "own" | "mcp" | "migration";

/** The mark each origin wears, and what it says on hover. */
const ORIGIN_MARKS: Record<Exclude<TabOrigin, "own">, { icon: IconName; title: string }> = {
  mcp: {
    icon: "inbound",
    title: "Added by an MCP client. It has not been run.",
  },
  migration: {
    icon: "migrations",
    title:
      "Read from a Flyway migration. This tab is not bound to that file \u2014 " +
      "saving will ask where to put it, and will not change the migration.",
  },
};

/**
 * One tab as `restore` wants it: already resolved, with the file read and the
 * baseline decided. Everything ambiguous — a missing file, a changed file — is
 * settled by the caller, so this stays a plain description of a tab that is
 * about to exist.
 */
export interface RestoredTab {
  title: string;
  filePath: string | null;
  dialect: string;
  encoding: string;
  lineEnding: string;
  bom?: boolean;
  mtimeMs: number | null;
  /** The buffer. */
  contents: string;
  /** What the buffer is compared against; equal to `contents` when clean. */
  baseline: string;
  cursor: number;
  activeDb: string | null;
  untitledNumber: number | null;
  origin: TabOrigin;
}

export interface TabHooks {
  /** A different tab became active. */
  onActivate: (tab: ScriptTab) => void;
  /** About to close — return false to keep it open (unsaved-changes prompt). */
  canClose?: (tab: ScriptTab) => Promise<boolean>;
  /** Closed for good; release the backend session. */
  onClosed: (tab: ScriptTab) => void;
  /** A tab was created; register it with the backend. */
  onCreated: (tab: ScriptTab) => void;
  /**
   * Which SQL dialect a new tab should be written in — the active connection's
   * engine. Optional, so a `TabManager` in a test needs no connection at all.
   */
  dialectForActiveConnection?: () => string | null;
}

let idSeq = 0;

/**
 * The result-shaped half of a tab, in its empty state.
 *
 * One definition because three places need it — creating a tab, restoring one,
 * and closing its results — and three hand-written copies of the same six
 * fields is how one of them ends up forgetting `colWidths` and a closed result
 * comes back wearing the old column widths.
 *
 * `sourceTable` is deliberately **not** here. It describes where this tab's SQL
 * came from, not what the last run returned, so closing a result must not throw
 * away the fidelity a browse action gave the next export.
 */
/** What a measure does to the rows in a group. */
export type ChartMeasure = "count" | "sum" | "avg";

/**
 * Which shape to draw, when somebody has an opinion about it.
 *
 * `auto` is the column types deciding, which is what they do for everybody who
 * never touches this. The other two are an instruction, honoured unless it
 * would produce a picture that is not true — see `planChart`, which is the one
 * place that may refuse and has to say so when it does.
 */
export type ChartForm = "auto" | "donut" | "bars";

/**
 * The grouped re-run's answer, with the statement that produced it.
 *
 * Beside `result` rather than in it, for the reason Stage 35's diagnoses are:
 * this is the Chart view's own question to the server, not the user's run, and
 * putting it in `result` would replace the grid under them.
 */
export interface GroupedChart {
  /** Exactly what was sent — the thing they approved before it ran. */
  sql: string;
  columns: ColumnMeta[];
  rows: CellValue[][];
  truncated: boolean;
  by: string;
  of: string | null;
  measure: ChartMeasure;
}

/**
 * A chart kept on screen while another is built beside it (Stage 40.1).
 *
 * **It holds its plan, not its rows.** The rows belong to a result that may be
 * gone by the time anybody looks at the pin, they are the expensive half by
 * orders of magnitude, and redrawing a chart needs none of them. What it keeps
 * instead is the statement that produced them, so it can go and get them again.
 *
 * **It is not part of `emptyResultState`**, and that is the whole point: the
 * next run clears the live chart's configuration, because the next result may
 * not have the same columns — but a pin is a finding somebody chose to keep,
 * and editing the query is how you produce the thing to compare it against.
 */
export interface PinnedChart {
  id: string;
  /** Exactly what to send to refresh it. */
  sql: string;
  /** `sql` already returns one row per group, so refreshing only redraws. */
  preAggregated: boolean;
  /** Whether the run that made it went through the app's auto-LIMIT. */
  autoLimit: boolean;
  by: string;
  of: string | null;
  measure: ChartMeasure;
  /** The shape that was asked for, so a refresh redraws the same chart. */
  form: ChartForm;
  /** What to draw. A plan needs no rows, which is why this is what is kept. */
  plan: Extract<ChartPlan, { form: "donut" | "bars" }>;
  /** How many rows went into it, for the line under the title. */
  rows: number;
  truncated: boolean;
  /** When it last ran. A pin that is an hour old must be able to say so. */
  at: number;
  /** A refresh is in flight. */
  busy: boolean;
  /** The refresh failed, and why. Shown on the pin rather than swallowed. */
  error: string | null;
}

export interface ChartState {
  /** Column to group by; null means "let the column types choose". */
  by: string | null;
  /**
   * What the measure is — **null until somebody says**, which is not the same
   * as `"count"`. A result of a name and a number charts the sum of the number
   * without anyone asking for it (§4.4), and a state that started at `"count"`
   * would quietly overrule that rule the moment this field existed.
   */
  measure: ChartMeasure | null;
  /** The numeric column a sum or an average is over. */
  of: string | null;
  /** The shape asked for. `auto` means the column types decide. */
  form: ChartForm;
  grouped: GroupedChart | null;
  /**
   * The pin that *is* the chart this configuration would draw.
   *
   * Set by pinning, cleared by anything that changes what the live chart would
   * be. While it is set the live chart is not drawn at all: a pin is the same
   * chart, and showing both put the identical picture on screen twice with a
   * Pin button still offering to do it again.
   */
  pinnedAs: string | null;
}

export function emptyChartState(): ChartState {
  return { by: null, measure: null, of: null, form: "auto", grouped: null, pinnedAs: null };
}

export function emptyResultState() {
  return {
    chart: emptyChartState(),
    result: null as ScriptResult | null,
    error: null as string | null,
    resultBase: 0,
    activeResultIndex: 0,
    colWidths: new Map<string, number>(),
    colSelection: emptySelection(),
    scrollTop: 0,
  };
}

/**
 * Discard everything a tab is holding about its last run.
 *
 * The rows are the reason this exists rather than tidiness: every statement's
 * `CellValue[][]` is retained in full, for every tab, until the tab closes.
 * Before this there was no way to release that memory except by closing the
 * tab, which also threw away the script the user was writing.
 */
export function clearResult(tab: ScriptTab) {
  Object.assign(tab, emptyResultState());
}

export class TabManager {
  private tabs: ScriptTab[] = [];
  private activeId: string | null = null;
  /** Only this connection's tabs are shown; the rest stay live in memory. */
  private activeConnectionId: string | null = null;
  /** Where each connection was left, so switching back returns you there. */
  private lastActive = new Map<string, string>();

  /** Which tab was last scrolled into view, and with how many tabs. */
  private revealed = "";

  constructor(
    private bar: HTMLElement,
    private view: EditorView,
    private hooks: TabHooks,
    /**
     * The ‹ › buttons either side of the strip. Optional so a strip without
     * them still works — but the strip hides its own scrollbar to stay one
     * line tall, so without them the only way past the edge was a wheel or a
     * trackpad gesture nobody could see was available.
     */
    private scrollers?: { left: HTMLButtonElement; right: HTMLButtonElement },
  ) {
    this.bar.addEventListener("wheel", (e) => {
      // Horizontal scroll with a plain wheel, so an overflowing bar is usable
      // without a horizontal trackpad gesture.
      if (e.deltaY !== 0 && e.deltaX === 0) {
        this.bar.scrollLeft += e.deltaY;
        e.preventDefault();
      }
    });
    if (scrollers) {
      // Most of a strip's width per click, so each press shows tabs that were
      // hidden without skipping any.
      const step = (dir: number) => () => {
        this.bar.scrollBy({ left: dir * this.bar.clientWidth * 0.8, behavior: "smooth" });
      };
      scrollers.left.onclick = step(-1);
      scrollers.right.onclick = step(1);
      this.bar.addEventListener("scroll", () => this.syncScrollers(), { passive: true });
      new ResizeObserver(() => this.syncScrollers()).observe(this.bar);
    }
  }

  /** Arrows only while the tabs overflow; each disabled at its own end. */
  private syncScrollers() {
    if (!this.scrollers) return;
    const { left, right } = this.scrollers;
    const max = this.bar.scrollWidth - this.bar.clientWidth;
    const overflowing = max > 1;
    left.hidden = !overflowing;
    right.hidden = !overflowing;
    left.disabled = this.bar.scrollLeft <= 0;
    right.disabled = this.bar.scrollLeft >= max - 1;
  }

  /**
   * Scroll the active tab into view — **only when it changes**, or a tab is
   * added or closed. On every render it would snap the strip back to the
   * active tab while somebody was scrolling to look at the others, because a
   * tab elsewhere finishing its query re-renders the strip.
   *
   * By hand rather than `scrollIntoView`, which knows nothing about the `+`
   * pinned over the right edge and would park the tab underneath it.
   */
  private reveal() {
    const key = `${this.activeId}:${this.visible().length}`;
    if (key === this.revealed) return;
    this.revealed = key;
    const el = this.bar.querySelector<HTMLElement>(".stab.active");
    if (!el) return;
    const pinned = this.bar.querySelector<HTMLElement>(".stab-add")?.offsetWidth ?? 0;
    const visible = this.bar.clientWidth - pinned;
    if (el.offsetLeft < this.bar.scrollLeft) {
      this.bar.scrollLeft = el.offsetLeft;
    } else if (el.offsetLeft + el.offsetWidth > this.bar.scrollLeft + visible) {
      this.bar.scrollLeft = el.offsetLeft + el.offsetWidth - visible;
    }
  }

  /** Every tab across every connection. */
  all(): ScriptTab[] {
    return this.tabs;
  }

  /** Tabs belonging to the connection currently on screen. */
  visible(): ScriptTab[] {
    // A global tab (`connectionId: null`) is in every strip, and is the only
    // thing in it when nothing is connected.
    return this.tabs.filter(
      (t) => t.connectionId === null || t.connectionId === this.activeConnectionId,
    );
  }

  forConnection(connectionId: string): ScriptTab[] {
    return this.tabs.filter((t) => t.connectionId === connectionId);
  }

  activeConnection(): string | null {
    return this.activeConnectionId;
  }

  /**
   * Show a different connection's workspace.
   *
   * Returns to wherever that connection was last left, or opens an empty tab if
   * it has never been used. The outgoing connection's tabs keep their editor
   * state, their results and their running queries — switching is a change of
   * view, not of session.
   */
  setActiveConnection(connectionId: string) {
    if (connectionId === this.activeConnectionId) return;
    this.stash();
    if (this.activeId) {
      const current = this.tabs.find((t) => t.id === this.activeId);
      if (current?.connectionId != null) this.lastActive.set(current.connectionId, current.id);
    }
    this.activeConnectionId = connectionId;

    // **This connection's own tabs**, not everything the strip shows. Global
    // tabs (the migrations view) are in `visible()`, and using that here meant
    // switching to a connection could land on the view instead of its SQL —
    // and a connection with no tabs of its own would never get one, because
    // the global tab made the list look non-empty.
    const mine = this.forConnection(connectionId);
    if (mine.length === 0) {
      this.activeId = null;
      this.create({ connectionId });
      return;
    }
    const remembered = this.lastActive.get(connectionId);
    const target = mine.find((t) => t.id === remembered) ?? mine[0];
    this.activeId = null; // force activate() past its early return
    this.activate(target.id);
  }

  active(): ScriptTab | null {
    return this.tabs.find((t) => t.id === this.activeId) ?? null;
  }

  /** Dirty = the buffer differs from what was last loaded or saved. */
  isDirty(tab: ScriptTab): boolean {
    const doc = tab.id === this.activeId ? this.view.state.doc : tab.state.doc;
    return !doc.eq(tab.baseline);
  }

  /** Numbering is per connection: each workspace counts from Untitled-1. */
  private nextUntitledNumber(): number {
    const taken = new Set(
      this.visible()
        .map((t) => t.untitledNumber)
        .filter((n): n is number => n !== null),
    );
    let n = 1;
    while (taken.has(n)) n++;
    return n;
  }

  create(opts?: {
    connectionId?: string;
    contents?: string;
    title?: string;
    sourceTable?: SourceTable | null;
    filePath?: string | null;
    dialect?: string;
    encoding?: string;
    lineEnding?: string;
    bom?: boolean;
    mtimeMs?: number | null;
    /** Opened by something other than the person at the keyboard. */
    origin?: TabOrigin;
    /** What sort of buffer this is. `sql` unless something says otherwise. */
    kind?: TabKind;
    /** The database to start on, when the caller knows it and `onCreated`
     *  cannot — see `close`. Otherwise left to that hook. */
    activeDb?: string | null;
  }): ScriptTab {
    const connectionId = opts?.connectionId ?? this.activeConnectionId;
    if (!connectionId) {
      throw new Error("a tab must belong to a connection");
    }
    const isUntitled = !opts?.filePath;
    const untitledNumber = isUntitled ? this.nextUntitledNumber() : null;
    const contents =
      opts?.contents ?? (this.forConnection(connectionId).length === 0 ? STARTER_DOC : "");
    const state = createEditorState(contents);

    const tab: ScriptTab = {
      id: `t${++idSeq}`,
      connectionId,
      chartPins: [],
      kind: opts?.kind ?? "sql",
      outputView: "results",
      diagnoses: [],
      diagnoseSkipped: [],
      sequence: emptyLog(),
      seqScrollTop: 0,
      seqFilter: "all",
      runningWhat: null,
      title: opts?.title ?? `Untitled-${untitledNumber}`,
      filePath: opts?.filePath ?? null,
      // From the connection, not a constant. This field has been written to
      // the session file since Stage 1 and said "mysql" for every tab on every
      // engine — and nothing read it, so nobody noticed.
      dialect: opts?.dialect ?? this.hooks.dialectForActiveConnection?.() ?? "mysql",
      encoding: opts?.encoding ?? "utf-8",
      lineEnding: opts?.lineEnding ?? "lf",
      bom: opts?.bom ?? false,
      mtimeMs: opts?.mtimeMs ?? null,
      baseline: state.doc,
      state,
      ...emptyResultState(),
      sourceTable: opts?.sourceTable ?? null,
      busy: false,
      activeDb: opts?.activeDb ?? null,
      serverConnId: 0,
      untitledNumber,
      origin: opts?.origin ?? "own",
    };

    this.tabs.push(tab);
    this.hooks.onCreated(tab);
    this.activate(tab.id);
    return tab;
  }

  /** Capture live editor state back into the tab before we swap away from it. */
  private stash() {
    const current = this.active();
    if (current) current.state = this.view.state;
  }

  activate(id: string) {
    if (id === this.activeId) return;
    const next = this.tabs.find((t) => t.id === id);
    if (!next) return;

    this.stash();
    this.activeId = id;
    // A global tab is not where any one connection was left, so it is not
    // recorded as such: switching away and back would otherwise land on the
    // migrations view instead of the SQL you were writing.
    if (next.connectionId !== null) this.lastActive.set(next.connectionId, next.id);
    this.view.setState(next.state);
    this.render();
    this.hooks.onActivate(next);
  }

  async close(id: string) {
    const idx = this.tabs.findIndex((t) => t.id === id);
    if (idx === -1) return;
    const tab = this.tabs[idx];

    if (this.hooks.canClose && !(await this.hooks.canClose(tab))) return;

    // Stash first: if we are closing a background tab, the active tab's live
    // state must not be lost when we re-render.
    this.stash();
    this.tabs.splice(idx, 1);
    this.hooks.onClosed(tab);

    // Closing the global tab leaves the connection's own tabs alone; there is
    // no workspace to keep non-empty.
    const siblings =
      tab.connectionId === null ? this.visible() : this.forConnection(tab.connectionId);
    if (siblings.length === 0 && tab.connectionId !== null) {
      // Never zero tabs on a connection — its workspace would have nowhere to
      // type, and switching to it would show an empty pane.
      //
      // **The replacement starts on the database the closed tab was on.**
      // `onCreated` means to carry it over, but it cannot: it reads
      // `active()`, and the closed tab is already out of `this.tabs` by the
      // time it runs — so the fallback took the *connection's* database
      // instead, moving the tree's highlight and the completions off the
      // schema somebody was working in (or clearing them, for a connection
      // with no database of its own). Closing an empty buffer therefore
      // changed what an unqualified table name meant.
      this.activeId = null;
      this.create({ connectionId: tab.connectionId, activeDb: tab.activeDb });
      return;
    }
    if (this.activeId === id) {
      // There may be nothing to fall back to: closing the migrations view with
      // no connection open leaves the strip empty, and `siblings[-1]` was
      // `undefined` — a crash on the way to reading its id.
      const neighbour = siblings[Math.min(idx, siblings.length - 1)];
      this.activeId = null; // force activate() past its early return
      if (neighbour) this.activate(neighbour.id);
      else this.render();
    } else {
      this.render();
    }
  }

  /**
   * Remove a tab without prompting.
   *
   * Used when its connection has gone away: the unsaved-changes prompt already
   * ran once at the connection level, and asking again per tab after the user
   * confirmed would be nagging.
   */
  discard(id: string) {
    const idx = this.tabs.findIndex((t) => t.id === id);
    if (idx === -1) return;
    this.stash();
    this.tabs.splice(idx, 1);
    if (this.activeId === id) this.activeId = null;
    this.render();
  }

  cycle(delta: number) {
    const mine = this.visible();
    if (mine.length < 2) return;
    const i = mine.findIndex((t) => t.id === this.activeId);
    const next = (i + delta + mine.length) % mine.length;
    this.activate(mine[next].id);
  }

  activateIndex(n: number) {
    const tab = this.visible()[n];
    if (tab) this.activate(tab.id);
  }

  /**
   * Rebuild a connection's tabs from a stored session.
   *
   * **Deliberately does not activate anything.** This runs from `onConnected`,
   * which fires before the connection becomes the visible workspace — calling
   * `activate` here would swap the editor to a tab that `visible()` does not
   * yet include, and render the wrong strip. Instead it records which tab
   * should come to the front, and `setActiveConnection` picks it up a moment
   * later through the same path it uses for any other workspace switch.
   *
   * Ids are minted fresh. Nothing outside the session file refers to the old
   * ones, the backend session is new regardless, and reusing them would collide
   * with `idSeq`, which counts from zero every launch.
   */
  restore(connectionId: string, specs: RestoredTab[], activeIndex: number): ScriptTab[] {
    const made: ScriptTab[] = [];
    for (const spec of specs) {
      const state = createEditorState(spec.contents, spec.cursor);
      const tab: ScriptTab = {
        id: `t${++idSeq}`,
        connectionId,
        // Not restored from disk, like the log above it: a pin is a comparison
        // somebody is in the middle of, not a document.
        chartPins: [],
        kind: "sql",
        // Deliberately not restored: a log of statements is the same category
        // of thing as a result, and the session has never written one down
        // (Stage 7, S6).
        outputView: "results",
        diagnoses: [],
        diagnoseSkipped: [],
        sequence: emptyLog(),
        seqScrollTop: 0,
        seqFilter: "all",
        runningWhat: null,
        title: spec.title,
        filePath: spec.filePath,
        dialect: spec.dialect,
        encoding: spec.encoding,
        lineEnding: spec.lineEnding,
        bom: spec.bom ?? false,
        mtimeMs: spec.mtimeMs,
        // The whole point of restoring a dirty tab: the baseline is what was on
        // disk, so `isDirty` still answers the question it always answered.
        baseline: createEditorState(spec.baseline).doc,
        state,
        ...emptyResultState(),
        sourceTable: null,
        busy: false,
        activeDb: spec.activeDb,
        serverConnId: 0,
        untitledNumber: spec.untitledNumber,
        origin: spec.origin,
      };
      this.tabs.push(tab);
      this.hooks.onCreated(tab);
      made.push(tab);
    }

    const front = made[activeIndex] ?? made[0];
    if (front) this.lastActive.set(connectionId, front.id);
    return made;
  }

  /**
   * Which tab is in front for a connection, on screen or not.
   *
   * The session file has to record where each workspace was left, not just the
   * one currently visible — every other connection's tabs are still live in
   * memory and are still going to be written down.
   */
  frontOf(connectionId: string): ScriptTab | null {
    const mine = this.forConnection(connectionId);
    if (mine.length === 0) return null;
    const id =
      this.activeConnectionId === connectionId
        ? this.activeId
        : this.lastActive.get(connectionId);
    return mine.find((t) => t.id === id) ?? mine[0];
  }

  /** Where the cursor is, whether or not this is the active tab. */
  cursorOf(tab: ScriptTab): number {
    const state = tab.id === this.activeId ? this.view.state : tab.state;
    return state.selection.main.head;
  }

  /** The tab's current text, whether or not it is the active one. */
  textOf(tab: ScriptTab): string {
    return this.docOf(tab).toString();
  }

  docOf(tab: ScriptTab): Text {
    return tab.id === this.activeId ? this.view.state.doc : tab.state.doc;
  }

  /** Replace a tab's content wholesale — used by Reload-from-disk. */
  replaceDoc(tab: ScriptTab, text: string) {
    if (tab.id === this.activeId) {
      this.view.dispatch({
        changes: { from: 0, to: this.view.state.doc.length, insert: text },
      });
      tab.baseline = this.view.state.doc;
    } else {
      tab.state = createEditorState(text);
      tab.baseline = tab.state.doc;
    }
    this.render();
  }

  /**
   * Replace a tab's content with a **proposal**: the baseline does not move,
   * so the tab goes dirty and the person decides whether it is saved.
   *
   * The twin of `replaceDoc`, and the difference is the whole point. That one
   * writes what the file already says, so it resets the baseline; this one
   * writes what something else suggests — an MCP client's notes — and a
   * proposal that arrived looking saved would be a proposal nobody reviews.
   *
   * One transaction, so one Ctrl+Z puts it back — and **no**
   * `isolateHistory`, which `replaceRange` needs and this does not: measured,
   * an arrival landing 50ms after a keystroke is already its own undo step,
   * because a change spanning the whole document is never grouped with the
   * typing inside it. The annotation would have been a line claiming to
   * prevent something that cannot happen.
   */
  proposeDoc(tab: ScriptTab, text: string) {
    if (tab.id === this.activeId) {
      this.view.dispatch({
        changes: { from: 0, to: this.view.state.doc.length, insert: text },
      });
    } else {
      tab.state = createEditorState(text);
    }
    this.render();
  }

  /**
   * After a save, the buffer becomes the new clean baseline.
   *
   * `baseline` is the document as it was when the save STARTED, not now:
   * anything typed while the write was in flight is a genuine unsaved change
   * and must keep the tab dirty.
   */
  markSaved(
    tab: ScriptTab,
    opts: { path: string; name: string; mtimeMs: number; baseline: Text },
  ) {
    tab.filePath = opts.path;
    tab.title = opts.name;
    tab.untitledNumber = null;
    // Saved to a place you chose, under a name you chose: it is your file now,
    // and the provenance question has an answer that is no longer "unbidden".
    tab.origin = "own";
    tab.mtimeMs = opts.mtimeMs;
    tab.baseline = opts.baseline;
    this.render();
  }

  render() {
    // The connection's colour is **not** set here any more. It was read from
    // the profile, which says what colour a connection *is* and nothing about
    // whether it is up, so a disconnected workspace kept wearing the last
    // server's accent. It is one property on `#app` now, painted from the
    // live connection, and this strip inherits it along with everything else
    // that marks which server is on screen. See `paintConnectionAccent`.
    const nodes = this.visible().map((tab) => {
      const el = document.createElement("div");
      el.className =
        "stab" +
        (tab.id === this.activeId ? " active" : "") +
        (this.isDirty(tab) ? " dirty" : "") +
        (tab.origin === "own" ? "" : " external");
      el.title = tab.filePath ?? tab.title;

      if (tab.origin !== "own") {
        // Before the label, so it reads as a prefix on the tab rather than as
        // decoration after the name. It is not a button: provenance is a fact,
        // not a control.
        const { icon: name, title } = ORIGIN_MARKS[tab.origin];
        const mark = document.createElement("span");
        mark.className = "stab-origin";
        mark.dataset.origin = tab.origin;
        mark.title = title;
        mark.append(icon(name));
        el.append(mark);
      }

      if (tab.busy) {
        const spin = document.createElement("span");
        // The app's own spinner, not `◴` — a glyph with thin font coverage
        // that renders as a hollow box wherever it is missing, and cannot be
        // sized or coloured like the rest of the chrome.
        spin.className = "stab-busy spinner";
        spin.title = "A query is running in this tab";
        el.append(spin);
      }

      const label = document.createElement("span");
      label.className = "stab-label";
      label.textContent = tab.title;
      el.append(label);

      const close = document.createElement("span");
      close.className = "stab-mark";
      // Glyph comes from CSS: × normally, • when dirty, × again on hover — so
      // the unsaved marker never hides the close affordance.
      close.title = this.isDirty(tab) ? "Unsaved changes — click to close" : "Close";
      close.onclick = (e) => {
        e.stopPropagation();
        void this.close(tab.id);
      };
      el.append(close);

      el.onclick = () => this.activate(tab.id);
      el.onauxclick = (e) => {
        if (e.button === 1) {
          e.preventDefault();
          void this.close(tab.id);
        }
      };
      return el;
    });

    // No active connection means no workspace to add a tab to, so the button
    // is absent rather than present-and-throwing.
    const extras: HTMLElement[] = [];
    if (this.activeConnectionId) {
      const add = document.createElement("button");
      add.className = "stab-add";
      add.textContent = "+";
      add.title = "New tab (Ctrl+T)";
      add.onclick = () => this.create();
      extras.push(add);
    }

    this.bar.replaceChildren(...nodes, ...extras);
    this.reveal();
    this.syncScrollers();
  }
}
