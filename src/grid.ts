// Virtualized result grid + one tab per statement result.
//
// Hand-rolled virtualization rather than a library: it is ~80 lines, it keeps
// the dependency surface (and the licence audit) small, and the only thing we
// need is "render the visible window of a flat row list".

import type { CellValue, ColumnMeta, ScriptResult, StatementResult } from "./api";
import { binaryPlaceholder, isBinaryCell } from "./api";
import { icon } from "./icons";
import { askNumber, showValue } from "./dialog";
import { contextMenu } from "./menu";

const ROW_H = 22;
const OVERSCAN = 12;
const DEFAULT_COL_W = 150;
/** The floor a drag and a typed width share, so one cannot go where the other cannot. */
const MIN_COL_W = 48;
/**
 * The ceiling a *fit* may reach. A JSON or TEXT column can hold a kilobyte in
 * one cell, and fitting to it would hand the result pane to one column and push
 * every other off the right edge — which is not what anyone means by "fit".
 * A width typed by hand is allowed past this, because that one was asked for.
 */
const MAX_FIT_W = 600;
/**
 * Longer than this and a value is not measured in full.
 *
 * At any font this pane uses, 300 characters is already wider than `MAX_FIT_W`,
 * so the clamp decides the answer and the rest of the string cannot change it.
 * It matters because a fit measures *every* row: without this, one 2 MB JSON
 * document makes the menu item take seconds.
 */
const FIT_SCAN_CHARS = 300;

/**
 * What the view needs to render one script tab's results.
 *
 * The view owns no result state of its own: everything lives on the tab, so
 * switching away and back restores the grid, the selected statement, the
 * column widths and the scroll position exactly as they were left.
 */
/**
 * Rows and columns, intersected.
 *
 * Two sets rather than a list of cells, because it makes every case the user
 * actually wants fall out of one rule — **empty means "all"**:
 *
 *   * columns set, rows empty  → whole columns
 *   * rows set, columns empty  → whole rows
 *   * both set                 → the block where they cross
 *   * both empty               → the entire result
 *
 * It cannot express a ragged, non-rectangular selection. That is a feature: a
 * copy of one is not pasteable into anything, so there is nothing to lose.
 */
export interface GridSelection {
  rows: Set<number>;
  cols: Set<number>;
}

export const emptySelection = (): GridSelection => ({ rows: new Set(), cols: new Set() });

export interface ResultsFor {
  result: ScriptResult;
  activeIndex: number;
  widths: Map<string, number>;
  scrollTop: number;
  /**
   * What is selected, owned by the tab so it survives a tab switch exactly as
   * widths and scroll position already do.
   */
  selection: GridSelection;
  onSelect: (index: number) => void;
  onScrolled: (scrollTop: number) => void;
  onSelectionChanged: () => void;
  /**
   * Discard one statement's result. The view reports the index and repaints
   * nothing itself — the tab owns the result, so the tab decides what closing
   * one means, including what happens when it was the last.
   */
  onCloseStatement: (index: number) => void;
  /** Show the caller which statement produced result `index`. */
  onRevealStatement: (index: number) => void;
  /**
   * Stage 29. What to say under the grid's message when **nothing in this run
   * returned rows** — a line naming what it did instead, and the way through
   * to the view that shows it.
   *
   * The caller composes the line, because it is the log that knows how many
   * statements changed how many rows. Nothing switches view on its own: a
   * count on the header is information, and this is the action beside it.
   */
  emptyHint?: { text: string; label: string; run: () => void } | null;
}

export class ResultView {
  private tabsEl: HTMLElement;
  private gridEl: HTMLElement;
  private statusEl: HTMLElement;
  private result: ScriptResult | null = null;
  private active = 0;
  private widths = new Map<string, number>();
  private onSelect: (index: number) => void = () => {};
  private onScrolled: (scrollTop: number) => void = () => {};
  private selection: GridSelection = emptySelection();
  private onSelectionChanged: () => void = () => {};
  private onCloseStatement: (index: number) => void = () => {};
  private onRevealStatement: (index: number) => void = () => {};
  private emptyHint: ResultsFor["emptyHint"] = null;
  /** Anchors for shift-click ranges. */
  private lastCol: number | null = null;
  private lastRow: number | null = null;
  /** True while a drag across row numbers is in progress. */
  private dragging = false;
  /** Watches the viewport so a pane that grows paints the rows it can now
   *  show. Absent only where `ResizeObserver` is (no browser we ship on). */
  private sizeWatch: ResizeObserver | null = null;
  private onScroll = () => {
    this.paintRows();
    this.onScrolled(this.gridEl.scrollTop);
  };

  /**
   * `onChanged` fires whenever what is displayed changes at all — a result
   * arriving, or a message replacing one. The per-call `onSelectionChanged`
   * cannot cover this: `setMessage` resets those hooks, so the one path that
   * turns exportable data into *no* exportable data was the one path that
   * reported nothing.
   */
  constructor(
    tabs: HTMLElement,
    grid: HTMLElement,
    status: HTMLElement,
    private onChanged: () => void = () => {},
    /** Copy the current selection. `headers` is the deliberate variant. */
    private onCopy: (headers: boolean) => void = () => {},
  ) {
    this.tabsEl = tabs;
    this.gridEl = grid;
    this.statusEl = status;
    this.gridEl.addEventListener("scroll", this.onScroll, { passive: true });
    // **Why an observer and not a call from whoever resizes.** Only the rows a
    // viewport can show exist in the DOM, and `paintRows` ran on scroll alone —
    // so a viewport that GREW painted nothing new. Measured: taking the pane
    // from 347px to 585px left the painted count at 42 either way, and the
    // overscan (12 rows above and below) is the only reason that was ever
    // invisible. Collapsing the pane takes the viewport to zero and back, which
    // the overscan cannot cover; a tall window dragged taller is the same bug
    // with fewer witnesses. Asking the element itself answers all of them —
    // the splitter, the collapse, the window, a future pane nobody has written.
    if (typeof ResizeObserver !== "undefined") {
      this.sizeWatch = new ResizeObserver(() => this.paintRows());
      this.sizeWatch.observe(this.gridEl);
    }
  }

  /** Repaint for the viewport as it is now. The observer calls it; so may
   *  anyone who knows the height changed without the element resizing. */
  relayout() {
    this.paintRows();
  }

  /**
   * Replace the results with a sentence.
   *
   * **Text, not markup** — this once took a parameter called `html`, which was
   * a standing invitation to "fix" it with `innerHTML`. What arrives here is
   * a server's error message, and Flyway's carries the SQL that failed.
   */
  setMessage(text: string) {
    this.result = null;
    this.onSelect = () => {};
    this.onScrolled = () => {};
    this.onCloseStatement = () => {};
    this.onRevealStatement = () => {};
    this.selection = emptySelection();
    this.tabsEl.replaceChildren();
    this.gridEl.replaceChildren(el("div", "empty", text));
    this.statusEl.replaceChildren();
    this.onChanged();
  }

  /** Render one tab's results, restoring exactly what it had before. */
  show(opts: ResultsFor) {
    this.onSelect = opts.onSelect;
    this.onScrolled = opts.onScrolled;
    this.onSelectionChanged = opts.onSelectionChanged;
    this.onCloseStatement = opts.onCloseStatement;
    this.onRevealStatement = opts.onRevealStatement;
    this.emptyHint = opts.emptyHint ?? null;
    this.widths = opts.widths;
    this.selection = opts.selection;

    this.result = opts.result;
    // **Clamped to a statement that returned rows**, because only those have a
    // tab since Stage 29.1. `closeStatement` can leave the tab's remembered
    // index on a statement that has none, and an index with no tab is an index
    // nothing can take you back to.
    const sets = resultSets(opts.result);
    this.active = sets.includes(opts.activeIndex)
      ? opts.activeIndex
      : sets.length > 0
        ? sets[sets.length - 1]
        : Math.min(Math.max(0, opts.activeIndex), Math.max(0, opts.result.statements.length - 1));
    this.renderTabs();
    this.renderActive();
    // Restore scroll after layout exists.
    this.gridEl.scrollTop = opts.scrollTop;
    this.paintRows();
    this.onChanged();
  }

  /**
   * Which result set is actually on screen, after `show`'s clamp.
   *
   * Exposed for the Chart view, which hangs under this view's own result-set
   * strip and must draw the set the strip has highlighted. Asking here rather
   * than re-deriving it is the point: `show` clamps a stale index onto a set
   * that has a tab, and a second copy of that rule is a second chance for the
   * picture and the strip to disagree about which table they are showing.
   */
  activeIndex(): number {
    return this.active;
  }

  /**
   * Index the UI should select for a freshly-arrived result.
   *
   * **Only the no-result-set case is decided here.** `show` clamps to a result
   * set whenever the run has one, because `closeStatement` can leave a tab's
   * remembered index on a statement that has no tab — so choosing "the last
   * statement that returned rows" here as well was asking the same question
   * twice, and a falsification proved it: reversing this function's order
   * changed nothing the suite could see.
   *
   * What is genuinely left is what the pane falls back to when *nothing*
   * returned rows: the failure, so its message is what fills the grid, or the
   * last statement. A failure used to win outright, including over a result
   * set; it has no tab to be selected into now, and the status bar's `aborted
   * at N` chip carries its message instead.
   */
  static initialIndex(result: ScriptResult): number {
    if (result.abortedAt !== null) return result.abortedAt;
    return Math.max(0, result.statements.length - 1);
  }

  private renderTabs() {
    const r = this.result;
    if (!r) return;
    // **One tab per result set, not per statement** (Stage 29.1). A SET, an
    // UPDATE and a failure are things that happened, not tables to look at;
    // they were tabs holding a sentence each, and Sequence is where a list of
    // things that happened belongs. One result set is the common case, and
    // tabs over it would be noise.
    const sets = resultSets(r);
    if (sets.length <= 1) {
      this.tabsEl.replaceChildren();
      return;
    }
    const nodes = sets.map((i, nth) => {
      const s = r.statements[i];
      const t = el("button", "tab");
      // **Numbered, not quoted.** The label used to be the statement's first
      // line, which is the same forty characters for every result of a script
      // that selects from the same table — and unreadable once truncated. The
      // SQL is a keystroke away (double-click) and on the tooltip.
      // Numbered among the result sets, which is what the strip now holds: a
      // script whose second and fourth statements returned rows has a Result 1
      // and a Result 2, and Sequence's links say the same.
      t.textContent = `Result ${nth + 1}`;
      t.title = `${firstLine(s.sql)}\nDouble-click to select this statement in the editor`;
      const badge = el("span", "badge");
      if (s.outcome.type === "rows") {
        badge.textContent = `${s.outcome.rows.length}`;
        if (s.outcome.truncated) t.classList.add("truncated");
      }
      t.append(badge);

      // Its own element rather than a click zone inside the tab: closing is
      // destructive and selecting is not, and the two must not be a few pixels
      // apart with nothing to tell them apart.
      const close = el("span", "tab-close");
      close.append(icon("close"));
      close.title = `Close result ${nth + 1}`;
      close.setAttribute("role", "button");
      close.onclick = (e) => {
        // Or selecting the tab we are closing repaints it on the way out.
        e.stopPropagation();
        this.onCloseStatement(i);
      };
      t.append(close);

      if (i === this.active) t.classList.add("active");
      // Double-click reveals the statement that produced this result. Its own
      // gesture rather than a second control, because selecting the tab is
      // what a single click already means.
      t.ondblclick = () => this.onRevealStatement(i);
      t.onclick = () => {
        this.active = i;
        // A different statement has different rows and columns, so indices from
        // the old one would highlight the wrong things.
        this.selection.rows.clear();
        this.selection.cols.clear();
        this.lastRow = null;
        this.lastCol = null;
        // Render *before* telling anyone, or the listeners read a grid that
        // still belongs to the statement we just left.
        this.renderTabs();
        this.renderActive();
        this.onSelect(i);
        this.onSelectionChanged();
      };
      return t;
    });
    this.tabsEl.replaceChildren(...nodes);
  }

  private renderActive() {
    const r = this.result;
    const s = r?.statements[this.active];
    if (!r || !s) { this.setMessage("No results."); return; }

    // Only a result set has a tab now, so this is the one case where the pane
    // renders a statement that is not one: the run returned no rows at all,
    // and what it *did* do is the only answer there is. The statement chosen
    // is `initialIndex`'s fallback — the failure, or the last one.
    if (s.outcome.type === "error") {
      this.gridEl.replaceChildren(el("div", "err-box", s.outcome.message));
      this.addEmptyHint();
    } else if (s.outcome.type === "affected") {
      // "0 rows affected" is true of a SET and tells you nothing — it reads as
      // a query that matched nothing rather than as a statement that never had
      // rows to report. An UPDATE that matched nothing keeps its count, because
      // there zero *is* the answer.
      this.gridEl.replaceChildren(
        el(
          "div",
          "empty",
          s.kind === "session" ? "Statement executed." : `${s.outcome.rows} row(s) affected.`,
        ),
      );
      this.addEmptyHint();
    } else {
      this.buildTable(s.outcome.columns, s.outcome.rows);
    }
    this.renderStatus(r, s);
  }

  /**
   * The hint, under whichever message this statement has.
   *
   * **Whether there should be one at all is the caller's question**, not this
   * view's. It was asked in both places at first, and the copy here read
   * `this.result` — the live array, which `closeStatement` splices. So closing
   * the one result a run returned would have made this say "no result sets in
   * this run" about a run that returned one and had it discarded. The caller
   * asks the log, which remembers what the run did.
   *
   * **Beside the message, never inside it.** It went inside at first, and two
   * Stage 12 tests caught it: `#grid .empty` is asserted by its exact text,
   * and a sentence Stage 29 appended made "Statement executed." read as
   * "Statement executed.No result sets in this run — 1 statement.Show in
   * Sequence". Results is unchanged means its text too.
   */
  private addEmptyHint() {
    const hint = this.emptyHint;
    if (!hint) return;
    const line = el("div", "empty-hint");
    line.append(el("span", "empty-hint-text", hint.text));
    const button = document.createElement("button");
    button.type = "button";
    button.className = "mini";
    button.textContent = hint.label;
    button.onclick = hint.run;
    line.append(button);
    this.gridEl.append(line);
  }

  private cols: ColumnMeta[] = [];
  private rows: CellValue[][] = [];
  private bodyEl: HTMLElement | null = null;
  private headEl: HTMLElement | null = null;
  private tableEl: HTMLTableElement | null = null;
  private colgroupEl: HTMLElement | null = null;

  /**
   * Give the table a width of its own, which is what makes
   * `table-layout: fixed` apply.
   *
   * **The declaration was inert for four stages.** `table.rs` has carried
   * `table-layout: fixed` since the grid was written, but a table whose own
   * `width` is `auto` falls back to the automatic algorithm, where the
   * `<colgroup>` is a suggestion and the real widths are computed from the
   * cells. The grid is virtualised, so those cells are only the rows you can
   * see — which made a column's width a function of the scroll position.
   * Measured on a 600-row result whose later rows are wider: `49 · 150 · 150 ·
   * 150` at the top and `49 · 150 · 436 · 277` at the bottom, with the
   * `<colgroup>` saying 150px throughout and the table 413px wider at the
   * bottom than at the top.
   *
   * Summing the columns here rather than naming a width in the stylesheet,
   * because the sum is the only width that is right: anything smaller and the
   * fixed algorithm shrinks the columns the drag just set, anything larger and
   * it hands the slack out proportionally, which is the same bug with a
   * smaller number.
   */
  private sizeTable() {
    const table = this.tableEl;
    const colgroup = this.colgroupEl;
    if (!table || !colgroup) return;
    let total = 0;
    for (const col of Array.from(colgroup.children)) {
      total += parseFloat((col as HTMLElement).style.width) || 0;
    }
    table.style.width = `${total}px`;
  }

  /**
   * Set one column's width, in the `<colgroup>` and on the tab.
   *
   * Both, always: the `<colgroup>` is what the fixed layout reads now, the tab's
   * map is what `buildTable` reads on the next render. Writing one and not the
   * other is the shape the resize bug had — a width that showed up on screen and
   * then moved somewhere else the moment the table was rebuilt.
   *
   * `+ 1` for the row-number gutter, which is `children[0]`.
   */
  private setColWidth(idx: number, w: number) {
    const col = this.colgroupEl?.children[idx + 1] as HTMLElement | undefined;
    const name = this.cols[idx]?.name;
    if (!col || name === undefined) return;
    col.style.width = `${w}px`;
    this.widths.set(name, w);
  }

  /** Back to the default, by forgetting the column rather than by storing 150. */
  private resetColWidth(idx: number) {
    const col = this.colgroupEl?.children[idx + 1] as HTMLElement | undefined;
    const name = this.cols[idx]?.name;
    if (!col || name === undefined) return;
    col.style.width = `${DEFAULT_COL_W}px`;
    // Deleted, not set: the default belongs to this file, and a column carrying
    // the old number by value would keep it the day the default changes.
    this.widths.delete(name);
  }

  /**
   * Reused across fits: `measureText` is cheap, a fresh canvas per call is not,
   * and a fit on a large result asks for one measurement per row.
   */
  private fitCanvas: HTMLCanvasElement | null = null;

  /**
   * How wide `idx` must be for its widest value to fit.
   *
   * **Every value in the result, not the cells on screen.** The grid is
   * virtualised, so the cells that exist are the ones you happen to be scrolled
   * to; fitting to those is §2.1 again, one gesture later — the same column
   * would come out at two widths depending on where you were when you asked.
   * So the text is measured off-DOM with `measureText`, in the font read back
   * from the real header and the real cells rather than one named here, and the
   * grid is not touched until the answer is known.
   *
   * The header name is a floor rather than one more candidate. A column fitted
   * narrower than its own name is unreadable in the one place that says what it
   * is, which is not a fit anybody asked for.
   */
  private fitWidth(idx: number): number | null {
    const th = this.headEl?.querySelector<HTMLElement>(`th[data-col="${idx}"]`);
    const name = this.cols[idx]?.name;
    if (!th || name === undefined) return null;
    this.fitCanvas ??= document.createElement("canvas");
    const ctx = this.fitCanvas.getContext("2d");
    if (!ctx) return null;

    const head = getComputedStyle(th);
    // What a cell spends on something other than the text: its padding, its
    // right border, and one pixel of slack — a content box exactly as wide as
    // the string is where subpixel rounding puts an ellipsis on the very value
    // the fit was computed from.
    const chrome =
      parseFloat(head.paddingLeft) +
      parseFloat(head.paddingRight) +
      parseFloat(head.borderRightWidth) +
      1;

    // Read back rather than written down, so a stylesheet change cannot leave
    // the fit measuring a font the grid stopped using. The header is bold and
    // the cells are not, which is why they are measured separately.
    const font = (cs: CSSStyleDeclaration) =>
      `${cs.fontStyle} ${cs.fontWeight} ${cs.fontSize} ${cs.fontFamily}`;
    const cellEl = this.bodyEl?.querySelector<HTMLElement>("td[data-col]");
    ctx.font = font(head);
    let widest = ctx.measureText(name).width;
    ctx.font = cellEl ? font(getComputedStyle(cellEl)) : `normal 400 ${head.fontSize} ${head.fontFamily}`;

    for (const row of this.rows) {
      const v = row[idx];
      if (v === undefined) continue;
      // The *painted* text, via the same function the cells use: a NULL is four
      // characters on screen and a binary cell is a placeholder, so measuring
      // the raw value would fit the column to something nobody can see.
      const text = cellText(v) ?? "NULL";
      const w = ctx.measureText(
        text.length > FIT_SCAN_CHARS ? text.slice(0, FIT_SCAN_CHARS) : text,
      ).width;
      if (w > widest) widest = w;
    }

    return Math.min(MAX_FIT_W, Math.max(MIN_COL_W, Math.ceil(widest + chrome)));
  }

  private fitColumn(idx: number) {
    const w = this.fitWidth(idx);
    if (w === null) return;
    this.setColWidth(idx, w);
    this.sizeTable();
  }

  /** Every column, with one `sizeTable()` at the end rather than one per column. */
  private fitAll() {
    const fits = this.cols.map((_, i) => this.fitWidth(i));
    fits.forEach((w, i) => {
      if (w !== null) this.setColWidth(i, w);
    });
    this.sizeTable();
  }

  private async promptWidth(idx: number) {
    const name = this.cols[idx]?.name;
    const col = this.colgroupEl?.children[idx + 1] as HTMLElement | undefined;
    if (!col || name === undefined) return;
    const current = parseFloat(col.style.width) || DEFAULT_COL_W;
    const w = await askNumber(
      `Width of ${name}`,
      "In pixels. The column keeps this until the next run, and comes back with it after a tab switch.",
      // Past `MAX_FIT_W` on purpose: that ceiling is there to stop a *fit* from
      // handing the pane to one column, and this width was asked for by name.
      { value: current, min: MIN_COL_W, max: 2000, unit: "px" },
    );
    if (w === null) return;
    this.setColWidth(idx, w);
    this.sizeTable();
  }

  /**
   * Right-click a column header.
   *
   * Width only. Everything else a column can do — select it, copy it — already
   * has a gesture, and the two things this menu exists for are the ones that had
   * none: a width you cannot reach by dragging accurately, and a way back.
   */
  private headerMenu(e: MouseEvent, idx: number) {
    const c = this.cols[idx];
    if (!c) return;
    contextMenu(e, [
      { label: c.sqlType ? `${c.name} \u00b7 ${c.sqlType}` : c.name, heading: true, run: () => {} },
      { label: "Fit to the widest value", run: () => this.fitColumn(idx) },
      { label: "Fit every column", run: () => this.fitAll() },
      { label: "Set width\u2026", run: () => void this.promptWidth(idx) },
      {
        label: "Reset to default",
        run: () => {
          this.resetColWidth(idx);
          this.sizeTable();
        },
      },
    ]);
  }

  private buildTable(cols: ColumnMeta[], rows: CellValue[][]) {
    this.cols = cols;
    this.rows = rows;
    if (!cols.length) {
      this.gridEl.replaceChildren(el("div", "empty", "Query returned no columns."));
      return;
    }

    const table = document.createElement("table");
    table.className = "rs";

    const colgroup = document.createElement("colgroup");
    // The row-number gutter. Its width scales with the digits it has to hold,
    // so a 7500-row result does not clip its own numbers.
    const gutter = document.createElement("col");
    gutter.style.width = `${28 + String(rows.length).length * 7}px`;
    colgroup.append(gutter);
    cols.forEach((c) => {
      const cg = document.createElement("col");
      // Widths come from the tab, so a drag survives a tab switch.
      cg.style.width = `${this.widths.get(c.name) ?? DEFAULT_COL_W}px`;
      colgroup.append(cg);
    });
    table.append(colgroup);
    this.tableEl = table;
    this.colgroupEl = colgroup;
    this.sizeTable();

    const thead = document.createElement("thead");
    const tr = document.createElement("tr");

    // The corner cell selects everything, the way a spreadsheet's does.
    const corner = document.createElement("th");
    corner.className = "rownum-h";
    corner.title = "Select every row and column";
    corner.onclick = () => this.selectAll();
    tr.append(corner);

    cols.forEach((c, i) => {
      const th = document.createElement("th");
      th.textContent = c.name;
      th.title =
        `${c.name} — ${c.sqlType}\n` +
        "Click to select the column; shift-click for a range, ctrl-click to toggle.\n" +
        "Right-click for widths; double-click the grip to fit this column.";
      th.style.position = "sticky";
      th.dataset.col = String(i);
      th.onclick = (e) => this.clickColumn(e, i);
      th.oncontextmenu = (e) => this.headerMenu(e, i);
      const handle = el("span", "resize");
      // The resize grip lives inside the header, so without this a drag also
      // selects the column.
      handle.onclick = (e) => e.stopPropagation();
      handle.onmousedown = (e) => this.startResize(e, colgroup, i, c.name);
      // The spreadsheet gesture. It is on the grip rather than the header
      // because double-clicking the header is how you select a column twice,
      // and resizing on that would be a resize nobody asked for.
      handle.ondblclick = (e) => {
        e.stopPropagation();
        this.fitColumn(i);
      };
      th.append(handle);
      tr.append(th);
    });
    thead.append(tr);
    table.append(thead);
    this.headEl = tr;
    this.paintSelection();

    const tbody = document.createElement("tbody");
    table.append(tbody);
    this.bodyEl = tbody;

    // Spacer rows above and below the window hold the full scroll height,
    // so only the visible slice of <tr>s ever exists in the DOM.
    this.gridEl.replaceChildren(table);
    this.paintRows();
  }

  private paintRows() {
    const tbody = this.bodyEl;
    if (!tbody || !this.cols.length) return;
    const total = this.rows.length;
    const viewport = this.gridEl.clientHeight;
    const first = Math.max(0, Math.floor(this.gridEl.scrollTop / ROW_H) - OVERSCAN);
    const visible = Math.ceil(viewport / ROW_H) + OVERSCAN * 2;
    const last = Math.min(total, first + visible);

    const frag = document.createDocumentFragment();
    frag.append(spacer(first * ROW_H, this.cols.length));
    for (let i = first; i < last; i++) {
      const tr = document.createElement("tr");
      tr.style.height = `${ROW_H}px`;
      tr.dataset.row = String(i);

      // The row-number gutter is the affordance for selecting rows at all —
      // without something to aim at, "select these five rows" has no gesture.
      const num = document.createElement("th");
      num.className = "rownum";
      num.textContent = String(i + 1);
      num.title = "Click to select the row; shift-click for a range, ctrl-click to toggle.";
      num.onmousedown = (e) => this.startRowDrag(e, i);
      num.onmouseenter = () => this.dragOverRow(i);
      tr.append(num);

      const row = this.rows[i];
      for (let c = 0; c < this.cols.length; c++) {
        const td = document.createElement("td");
        td.dataset.col = String(c);
        td.onclick = (e) => this.clickCell(e, i, c);
        td.oncontextmenu = (e) => this.cellMenu(e, i, c);
        const v = row[c];
        if (v === null) {
          td.className = "null";
          td.textContent = "NULL";
        } else if (typeof v === "number") {
          td.className = "numeric";
          td.textContent = String(v);
        } else if (typeof v === "boolean") {
          td.className = "numeric";
          td.textContent = v ? "1" : "0";
        } else if (isBinaryCell(v)) {
          // Styled like NULL: neither is a value you can read, and both are
          // the app speaking rather than the server.
          td.className = "null";
          td.textContent = binaryPlaceholder(v);
        } else {
          // Numeric-hinted columns arrive as strings when precision matters
          // (DECIMAL, BIGINT beyond 2^53). Align them like numbers anyway.
          if (this.cols[c].typeHint === "numeric") td.className = "numeric";
          td.textContent = v;
          td.title = v.length > 40 ? v : "";
        }
        tr.append(td);
      }
      frag.append(tr);
    }
    frag.append(spacer((total - last) * ROW_H, this.cols.length));
    tbody.replaceChildren(frag);
    // Rows are recreated on every scroll, so the highlight has to be reapplied
    // rather than set once when the column was clicked.
    this.paintSelection();
  }

  /**
   * Right-click a cell.
   *
   * Acts on the cell under the pointer and deliberately leaves the selection
   * alone: right-clicking to inspect one value should not throw away a
   * selection someone just built up in order to copy it.
   */
  private cellMenu(e: MouseEvent, row: number, col: number) {
    const v = this.rows[row]?.[col];
    if (v === undefined) return;
    const name = this.cols[col]?.name ?? `column ${col + 1}`;
    contextMenu(e, [
      {
        label: "Open in full view",
        run: () => showValue(`${name} \u00b7 row ${row + 1}`, cellText(v)),
      },
      // These act on the *selection*, not on the cell under the pointer — the
      // same thing the toolbar buttons do, and why right-click leaves the
      // selection alone.
      { label: "Copy", run: () => this.onCopy(false) },
      { label: "Copy with headers", run: () => this.onCopy(true) },
      // Last, and flagged: the only item here that destroys something.
      {
        label: "Close this result",
        danger: true,
        run: () => this.onCloseStatement(this.active),
      },
    ]);
  }

  /**
   * Apply the three standard gestures to a set: plain click replaces,
   * ctrl/cmd-click toggles, shift-click extends from the anchor.
   *
   * Shared by rows and columns because they behave identically — and because
   * two copies of this is how the two drift apart.
   */
  /**
   * `alone` is whether `set` was the *whole* selection before the click, and
   * it is what the plain-click deselect below is allowed to act on.
   *
   * Asking only "is this the one entry in my own set" was wrong across
   * gestures. Click cell b2 and the columns are `{b}`; click b's header next
   * and that rule read as "you clicked the only selected column, so deselect
   * it" — clearing everything. Empty means *all*, so the copy silently widened
   * from one cell to the entire result, which is what a user reported after
   * clicking a column and getting far more than they had selected.
   */
  private applyGesture(
    set: Set<number>,
    i: number,
    anchor: number | null,
    e: { shiftKey: boolean; ctrlKey: boolean; metaKey: boolean },
    alone: boolean,
  ): number | null {
    if (e.shiftKey && anchor !== null) {
      const [a, b] = [anchor, i].sort((x, y) => x - y);
      for (let k = a; k <= b; k++) set.add(k);
      return anchor;
    }
    if (e.ctrlKey || e.metaKey) {
      if (set.has(i)) set.delete(i);
      else set.add(i);
      return i;
    }
    // Clicking the only selected entry clears it, so there is a way back to
    // "nothing selected" without hunting for one.
    const onlyThis = alone && set.size === 1 && set.has(i);
    set.clear();
    if (!onlyThis) set.add(i);
    return i;
  }

  /** A column header: selects whole columns, across every row. */
  private clickColumn(e: MouseEvent, i: number) {
    // Asked before the rows are cleared: see `applyGesture`.
    const wasOnlyColumns = this.selection.rows.size === 0;
    this.selection.rows.clear();
    this.lastCol = this.applyGesture(this.selection.cols, i, this.lastCol, e, wasOnlyColumns);
    this.settle();
  }

  /** A row number: selects whole rows, across every column. */
  private clickRow(e: { shiftKey: boolean; ctrlKey: boolean; metaKey: boolean }, i: number) {
    // Asked before the columns are cleared: see `applyGesture`.
    const wasOnlyRows = this.selection.cols.size === 0;
    this.selection.cols.clear();
    this.lastRow = this.applyGesture(this.selection.rows, i, this.lastRow, e, wasOnlyRows);
    this.settle();
  }

  /**
   * A cell: one row and one column, so the intersection is that cell.
   * Shift-click extends both, which is how a block gets selected.
   */
  private clickCell(e: MouseEvent, row: number, col: number) {
    e.stopPropagation();
    if (e.shiftKey && this.lastRow !== null && this.lastCol !== null) {
      const [r1, r2] = [this.lastRow, row].sort((a, b) => a - b);
      const [c1, c2] = [this.lastCol, col].sort((a, b) => a - b);
      this.selection.rows.clear();
      this.selection.cols.clear();
      for (let r = r1; r <= r2; r++) this.selection.rows.add(r);
      for (let c = c1; c <= c2; c++) this.selection.cols.add(c);
    } else if (e.ctrlKey || e.metaKey) {
      // Adding one more row to a growing set is far more common than adding one
      // more cell, so ctrl-click on a cell extends the row set.
      this.selection.cols.clear();
      if (this.selection.rows.has(row)) this.selection.rows.delete(row);
      else this.selection.rows.add(row);
      this.lastRow = row;
    } else {
      this.selection.rows.clear();
      this.selection.cols.clear();
      this.selection.rows.add(row);
      this.selection.cols.add(col);
      this.lastRow = row;
      this.lastCol = col;
    }
    this.settle();
  }

  /**
   * Dragging down the row numbers, which is how anyone selects a contiguous
   * block without counting to shift-click the end of it.
   */
  private startRowDrag(e: MouseEvent, i: number) {
    // Let ctrl and shift keep their meanings; a drag is the plain gesture.
    if (e.button !== 0) return;
    e.preventDefault();
    this.clickRow(e, i);
    if (e.shiftKey || e.ctrlKey || e.metaKey) return;
    this.dragging = true;
    const stop = () => {
      this.dragging = false;
      document.removeEventListener("mouseup", stop);
    };
    document.addEventListener("mouseup", stop);
  }

  private dragOverRow(i: number) {
    if (!this.dragging || this.lastRow === null) return;
    const [a, b] = [this.lastRow, i].sort((x, y) => x - y);
    this.selection.rows.clear();
    for (let k = a; k <= b; k++) this.selection.rows.add(k);
    this.settle();
  }

  private settle() {
    this.paintSelection();
    this.onSelectionChanged();
  }

  /**
   * Fills both sets rather than clearing them.
   *
   * "Empty means all" is right for the *data* but wrong as feedback: clearing
   * would answer Ctrl+A by highlighting nothing. Filling means select-all looks
   * like what it did, and `isEverything` keeps the two states equivalent
   * everywhere it matters.
   */
  selectAll() {
    const g = this.activeGrid();
    if (!g) return;
    g.rows.forEach((_, i) => this.selection.rows.add(i));
    g.columns.forEach((_, i) => this.selection.cols.add(i));
    this.settle();
  }

  clearSelection() {
    this.selection.rows.clear();
    this.selection.cols.clear();
    this.lastRow = null;
    this.lastCol = null;
    this.settle();
  }

  /**
   * The active statement's grid — the source of truth for what the selection
   * can refer to.
   *
   * `this.cols` / `this.rows` are a *render* cache, and they lag: switching
   * statements clears the selection and notifies before the new table is
   * built. Sizing "everything is selected" from the cache therefore produced
   * indices into the previous statement, which threw on the way back to a
   * shorter result and left the tab click dead.
   */
  private activeGrid(): { columns: ColumnMeta[]; rows: CellValue[][] } | null {
    const o = this.result?.statements[this.active]?.outcome;
    return o?.type === "rows" ? o : null;
  }

  /** Selection indices in order, clamped to what the statement actually has. */
  private indices(sel: Set<number>, count: number): number[] {
    if (!sel.size) return Array.from({ length: count }, (_, i) => i);
    return [...sel].filter((i) => i < count).sort((a, b) => a - b);
  }

  /** Selected column indices in display order, or every column when none are. */
  selectedColumns(): number[] {
    return this.indices(this.selection.cols, this.activeGrid()?.columns.length ?? 0);
  }

  /** Selected row indices in display order, or every row when none are. */
  selectedRows(): number[] {
    return this.indices(this.selection.rows, this.activeGrid()?.rows.length ?? 0);
  }

  hasSelection(): boolean {
    return this.selection.rows.size > 0 || this.selection.cols.size > 0;
  }

  /**
   * Is the selection equivalent to the whole result?
   *
   * True both when nothing is selected and when everything is, because those
   * mean the same thing — and the difference must not decide whether the
   * unbounded re-run is offered.
   */
  isEverything(): boolean {
    const g = this.activeGrid();
    const r = this.selection.rows;
    const c = this.selection.cols;
    return (
      (r.size === 0 || r.size === (g?.rows.length ?? 0)) &&
      (c.size === 0 || c.size === (g?.columns.length ?? 0))
    );
  }

  /** What is selected, for the status line: `null` where "all" applies. */
  selectionCounts(): { rows: number | null; cols: number | null } {
    if (this.isEverything()) return { rows: null, cols: null };
    return {
      rows: this.selection.rows.size || null,
      cols: this.selection.cols.size || null,
    };
  }

  /** The active statement's data, narrowed to the selection. */
  selectedData(): { columns: ColumnMeta[]; rows: CellValue[][]; truncated: boolean } | null {
    const s = this.result?.statements[this.active];
    if (!s) return null;
    const o = s.outcome;
    if (o.type !== "rows") return null;
    const cols = this.selectedColumns();
    const rows = this.selectedRows();
    return {
      columns: cols.map((i) => o.columns[i]),
      rows: rows.map((r) => cols.map((c) => o.rows[r][c])),
      // Only meaningful when every row is being exported. A hand-picked subset
      // was never going to be "the query" anyway, so calling it truncated would
      // be a warning about the wrong thing.
      truncated: o.truncated && rows.length === o.rows.length,
    };
  }

  /**
   * Every result set in this run, whole, with the number the strip shows.
   *
   * **The selection does not apply.** It belongs to one set — you cannot
   * hand-pick cells across ten of them — so exporting all of them exports all
   * of each. `selectedData` is the narrowing one, and the two are deliberately
   * separate rather than one function with a flag.
   *
   * `label` is 1-based and counts result sets, not statements: a script whose
   * third statement is the second thing to return rows gives that set label 2,
   * which is what the strip beside it says.
   */
  allSets(): Array<{
    label: number;
    sql: string;
    columns: ColumnMeta[];
    rows: CellValue[][];
    truncated: boolean;
  }> {
    const r = this.result;
    if (!r) return [];
    return resultSets(r).map((i, nth) => {
      const s = r.statements[i];
      const o = s.outcome;
      // `resultSets` returned it, so it is a rows outcome; narrowing here
      // rather than asserting keeps the compiler in the loop.
      if (o.type !== "rows") throw new Error("resultSets returned a non-rows statement");
      return {
        label: nth + 1,
        sql: s.sql,
        columns: o.columns,
        rows: o.rows,
        truncated: o.truncated,
      };
    });
  }

  /** The SQL behind the active statement, for the unbounded re-run. */
  activeStatementSql(): string | null {
    return this.result?.statements[this.active]?.sql ?? null;
  }

  /**
   * Repaint the highlight from the sets.
   *
   * Driven by `data-col` / `data-row` rather than DOM position, because the
   * row-number gutter makes those two disagree — and reapplied on every
   * repaint, because virtualised rows are recreated on each scroll.
   */
  private paintSelection() {
    const { rows, cols } = this.selection;
    const allRows = rows.size === 0;
    const allCols = cols.size === 0;

    this.headEl?.querySelectorAll<HTMLElement>("th[data-col]").forEach((th) => {
      th.classList.toggle("sel", cols.has(Number(th.dataset.col)));
    });
    this.bodyEl?.querySelectorAll<HTMLElement>("tr[data-row]").forEach((tr) => {
      const r = Number(tr.dataset.row);
      const rowSel = rows.has(r);
      tr.querySelector(".rownum")?.classList.toggle("sel", rowSel);
      tr.querySelectorAll<HTMLElement>("td[data-col]").forEach((td) => {
        const c = Number(td.dataset.col);
        // The intersection rule, applied one cell at a time.
        const on = (allRows || rowSel) && (allCols || cols.has(c));
        td.classList.toggle("sel", on && this.hasSelection());
      });
    });
  }

  private startResize(e: MouseEvent, colgroup: HTMLElement, idx: number, name: string) {
    e.preventDefault();
    e.stopPropagation();
    // **`+ 1` for the row-number gutter.** `idx` counts the result's columns;
    // `colgroup.children` starts with the gutter, so the two have never lined
    // up and every drag landed on the column to the left of the grip. Measured
    // before the fix: pulling `name`'s grip 80px right took `id` from 150px to
    // 230px and never touched `name` — and because the new width was then
    // recorded under `name`, the next re-render moved a second column too.
    const col = colgroup.children[idx + 1] as HTMLElement | undefined;
    if (!col) return;
    const startX = e.clientX;
    // From the `<col>`'s own style rather than its box: with the fixed layout
    // the two agree, and reading the style is what keeps a drag that starts
    // before the first paint from measuring zero.
    const startW = parseFloat(col.style.width) || col.getBoundingClientRect().width;
    const move = (ev: MouseEvent) => {
      const w = Math.max(MIN_COL_W, startW + ev.clientX - startX);
      col.style.width = `${w}px`;
      this.widths.set(name, w);
      // The table's width is the sum of its columns, so it moves with them.
      this.sizeTable();
    };
    const up = () => {
      document.removeEventListener("mousemove", move);
      document.removeEventListener("mouseup", up);
    };
    document.addEventListener("mousemove", move);
    document.addEventListener("mouseup", up);
  }

  private renderStatus(r: ScriptResult, s: StatementResult) {
    const chips: HTMLElement[] = [];

    if (s.outcome.type === "rows") {
      const n = s.outcome.rows.length;
      chips.push(el("span", "chip", `${n} row${n === 1 ? "" : "s"}`));
      if (s.outcome.truncated) {
        chips.push(el("span", "chip warn", `truncated at ${n}`));
      }
    } else if (s.outcome.type === "affected") {
      chips.push(
        el("span", "chip", s.kind === "session" ? "executed" : `${s.outcome.rows} affected`),
      );
    } else {
      chips.push(el("span", "chip err", "error"));
    }

    chips.push(el("span", "chip", `${s.elapsedMs} ms`));

    if (r.reconnected) {
      const chip = el("span", "chip warn", "reconnected");
      chip.title =
        "This tab's connection had been closed by the server, so a new one was " +
        "opened. Temporary tables, session variables and any open transaction " +
        "were lost with the old session.";
      chips.push(chip);
    }

    // Auto-LIMIT rewrote the SQL. Saying so is the whole mitigation for
    // "why doesn't this count match?" — never render results without it.
    if (s.effectiveSql) {
      const chip = el("span", "chip warn", "LIMIT 5000 applied");
      chip.title = `Sent to the server:\n${s.effectiveSql}`;
      chips.push(chip);
    }

    if (r.delimiterDetected) {
      const chip = el("span", "chip warn", "DELIMITER — no row cap");
      chip.title = "The buffer was sent verbatim as one statement; auto-LIMIT does not apply.";
      chips.push(chip);
    }
    // A timeout and a user cancel both KILL the query, but they mean very
    // different things to whoever is reading the status bar.
    if (r.timedOut) {
      const chip = el("span", "chip err", "timed out");
      chip.title = "The safety-net timeout fired and the query was killed.";
      chips.push(chip);
    } else if (r.cancelled) {
      chips.push(el("span", "chip err", "cancelled"));
    }

    if (r.statements.length > 1) {
      const failed = r.abortedAt !== null ? `, aborted at ${r.abortedAt + 1}` : "";
      const chip = el(
        "span",
        "chip",
        `${r.statements.length} statements · ${r.totalElapsedMs} ms${failed}`,
      );
      // **The message, on the chip.** Since Stage 29.1 a failure has no tab of
      // its own, so a run that returned rows *and* failed would otherwise say
      // only "aborted at 4" here, with the reason a view away. Sequence still
      // has it in full; this is so it can be read without going there.
      if (r.abortedAt !== null) {
        const stopped = r.statements[r.abortedAt]?.outcome;
        if (stopped?.type === "error") chip.title = stopped.message;
      }
      chips.push(chip);
    }
    this.statusEl.replaceChildren(...chips);
  }
}

function spacer(height: number, cols: number): HTMLElement {
  const tr = document.createElement("tr");
  tr.style.height = `${Math.max(0, height)}px`;
  const td = document.createElement("td");
  // +1 for the row-number gutter, or the spacer pulls the columns out of line.
  td.colSpan = cols + 1;
  td.style.padding = "0";
  td.style.border = "none";
  tr.append(td);
  return tr;
}

/**
 * A cell as text, or `null` for a real SQL NULL.
 *
 * Matches what the grid paints, so the viewer never shows something the table
 * disagrees with. Exported since Stage 36: what an MCP client reads out of a
 * tab has to be what the person reading the grid sees, or the two are looking
 * at different answers.
 */
export function cellText(v: CellValue): string | null {
  if (v === null) return null;
  if (typeof v === "boolean") return v ? "1" : "0";
  // Before `String(v)`, which would render the binary cell as [object Object].
  if (isBinaryCell(v)) return binaryPlaceholder(v);
  return String(v);
}

/**
 * Which statements returned a table, by index.
 *
 * The strip, the clamp, the initial selection and Sequence's links all turn on
 * this one question, so it is asked in one place.
 */
export function resultSets(result: ScriptResult): number[] {
  const out: number[] = [];
  result.statements.forEach((s, i) => {
    if (s.outcome.type === "rows") out.push(i);
  });
  return out;
}

function el(tag: string, cls: string, text?: string): HTMLElement {
  const n = document.createElement(tag);
  n.className = cls;
  if (text !== undefined) n.textContent = text;
  return n;
}

function firstLine(sql: string): string {
  const line = sql.split("\n").find((l) => l.trim().length) ?? sql;
  const t = line.trim();
  return t.length > 28 ? `${t.slice(0, 28)}…` : t;
}
