// A chart of the result you are looking at (Stage 40).
//
// # What this module decides, and what it refuses to decide
//
// It picks **one** chart from the shape of the result's columns and draws it,
// with no controls to set first. That is the whole design: somebody who has
// just run a query wants to see the proportions in it, and a blank panel with
// three dropdowns asks them to describe what they are looking at before it
// will show them anything.
//
// So the column types choose — `coltype.ts` already sorts a SQL type name into
// a family, and the families answer the only question that matters here: which
// column names the parts, and which one measures them.
//
// | The result holds | Chart | Measure |
// | --- | --- | --- |
// | one text column | donut, or bars past the slot ceiling | rows per value |
// | text + numeric | ranked bars | sum of the numeric |
// | temporal + numeric | bars in time order | sum per value |
// | numeric only | none — it says why | — |
//
// **It writes no SQL.** Everything here is arithmetic over rows that are
// already in the tab. Re-running the statement as a `GROUP BY` is E7, and it
// is a separate thing on purpose: this view must be free to draw a chart of a
// result nobody can re-run, including one from a connection that has since
// gone away.
//
// # What a chart of a truncated result is
//
// A lie, if it says nothing. A run carries an auto-LIMIT, so a donut over the
// first page of a large table shows the proportions of a sample while looking
// exactly like the proportions of the whole. Every chart drawn from a
// truncated result says so, in the chart's own note rather than in a tooltip.

import type { CellValue, ColumnMeta } from "./api";
import { cellText } from "./grid";
import { icon, type IconName } from "./icons";
import { typeFamily, type TypeFamily } from "./coltype";
import { donut, rankedBars, type Slice, type Slot, type BarRow } from "./charts";
import type { ChartForm, ChartMeasure, ChartState, PinnedChart } from "./tabs";
import { compact } from "./numbers";

/** How many named slices the validated palette has. The ninth is `Other`. */
const SLOTS = 8;
/** Rows on a bar chart before the tail is folded. Past this it is a list. */
const BARS = 14;

export interface ChartSource {
  columns: ColumnMeta[];
  rows: CellValue[][];
  truncated: boolean;
}

/** One group of rows: a label, and what the measure came to. */
interface Group {
  label: string;
  value: number;
}

/**
 * What a result can be charted as, decided from its columns alone.
 *
 * `none` carries the sentence the pane shows. It is a sentence rather than an
 * empty panel because "this result cannot be charted" is a fact about the
 * query, and the person reading it can act on it — adding a `GROUP BY`, or a
 * name column — only if they are told which part is missing.
 */
export type ChartPlan =
  | {
      form: "donut" | "bars";
      /** The column whose values name the parts. */
      by: string;
      /** The column being measured, or null when the measure is a row count. */
      of: string | null;
      measure: ChartMeasure;
      /** Time order rather than size order: a temporal axis has its own. */
      ordered: boolean;
      groups: Group[];
      /** Groups past the cap, folded into one. */
      folded: number;
      /**
       * Why the shape that was asked for is not the shape that was drawn.
       *
       * `null` when nobody asked, or when what they asked for was given. A
       * sentence rather than a flag, because a chart that quietly drew
       * something other than what it was told to is the failure this exists
       * to prevent.
       */
      refused: string | null;
    }
  | { form: "none"; why: string };

/**
 * What to chart, when something other than the column types is deciding.
 *
 * Every field is optional and every one of them has the same fallback: the
 * rule §4.4 states. The source strip fills them in; a result arriving with no
 * strip touched behaves exactly as it did before the strip existed.
 */
export interface ChartOptions {
  /** Group by this column, by name. */
  by?: string | null;
  /** `null` and absent both mean "let the column types decide". */
  measure?: ChartMeasure | null;
  /** The numeric column a sum or an average is over. */
  of?: string | null;
  /** The shape to draw. Absent or `auto` lets the column types decide. */
  form?: ChartForm;
  /**
   * The rows are already one per group — column 0 names it, column 1 measures
   * it. What the server sends back from a grouped re-run, where the grouping
   * and the measure have already happened and this side only draws.
   */
  preAggregated?: boolean;
}

/**
 * Which column names the parts, and which one measures them.
 *
 * **The first of each family, left to right.** Not the "best" one by some score
 * — a result's column order is the author's own order, and the first text
 * column in a `SELECT` is nearly always the thing the row is about. A guess
 * that tried to be cleverer would be wrong in a way nobody could predict.
 */
function pickColumns(columns: ColumnMeta[]): {
  by: ColumnMeta | null;
  byIndex: number;
  of: ColumnMeta | null;
  ofIndex: number;
  temporal: boolean;
} {
  const family = (c: ColumnMeta): TypeFamily => typeFamily(c.sqlType);
  let byIndex = columns.findIndex((c) => family(c) === "text" || family(c) === "bool");
  let temporal = false;
  if (byIndex < 0) {
    byIndex = columns.findIndex((c) => family(c) === "temporal");
    temporal = byIndex >= 0;
  }
  // A numeric column that is *also* the label is not a measure — a result of
  // one text column and nothing else counts rows instead.
  const ofIndex = columns.findIndex((c, i) => i !== byIndex && family(c) === "numeric");
  return {
    by: columns[byIndex] ?? null,
    byIndex,
    of: columns[ofIndex] ?? null,
    ofIndex,
    temporal,
  };
}

/**
 * A cell as a number, or `null` when it is not one.
 *
 * Strings are parsed because the numeric columns that matter most arrive as
 * strings: `DECIMAL` and a `BIGINT` past 2^53 are sent as text precisely so
 * that nothing rounds them on the way, and a chart that skipped them would
 * silently leave money out of the sum it is drawing.
 */
function asNumber(v: CellValue): number | null {
  if (typeof v === "number") return Number.isFinite(v) ? v : null;
  if (typeof v === "boolean") return v ? 1 : 0;
  if (typeof v === "string" && v.trim() !== "") {
    const n = Number(v);
    return Number.isFinite(n) ? n : null;
  }
  return null;
}

/**
 * Group the rows by the label column's *painted* text.
 *
 * Painted, via the grid's own `cellText`, so a NULL groups as the four
 * characters the table shows and a binary cell as its placeholder. Grouping on
 * the raw value instead would put `null` and the string `"NULL"` in the same
 * bucket in one view and different buckets in the other.
 */
function group(
  src: ChartSource,
  byIndex: number,
  ofIndex: number,
  measure: ChartMeasure,
  bucket: (label: string) => string = (l) => l,
): Group[] {
  // `n` counts the rows whose measure was a number, which is what an average
  // divides by — `AVG` ignores NULLs rather than treating them as zero, and a
  // chart that did otherwise would quietly report a different statistic from
  // the one the same query would give.
  const totals = new Map<string, { sum: number; rows: number; n: number }>();
  for (const row of src.rows) {
    const cell = row[byIndex];
    if (cell === undefined) continue;
    const label = bucket(cellText(cell) ?? "NULL");
    const at = totals.get(label) ?? { sum: 0, rows: 0, n: 0 };
    at.rows += 1;
    if (ofIndex >= 0) {
      const v = asNumber(row[ofIndex] ?? null);
      // A row whose measure is NULL contributes nothing to the sum, exactly as
      // `SUM` has it, and does not remove its group: the group still exists, at
      // zero, if every one of its rows is NULL.
      if (v !== null) {
        at.sum += v;
        at.n += 1;
      }
    }
    totals.set(label, at);
  }
  return Array.from(totals, ([label, t]) => ({
    label,
    value:
      measure === "count" || ofIndex < 0
        ? t.rows
        : measure === "avg"
          ? t.n > 0
            ? t.sum / t.n
            : 0
          : t.sum,
  }));
}

/**
 * `2026-03-04 11:58:02` → `2026-03-04`. Anything that is not an ISO-ish date
 * with something after it is handed back untouched, including a bare `DATE`,
 * a `TIME` and a `YEAR` — all three are already the bucket they would be
 * truncated to.
 */
function toDay(label: string): string {
  return /^\d{4}-\d{2}-\d{2}./.test(label) ? label.slice(0, 10) : label;
}

/**
 * Which shape to draw, and why it is not the one that was asked for.
 *
 * **`auto` is a heuristic; `donut` and `bars` are instructions.** The heuristic
 * is a guess at what somebody wants to see — a count divides a whole into
 * parts, a sum of a column down a handful of rows is usually a comparison, a
 * time axis is always a sequence. A guess is the right default and the wrong
 * law, so it can be overruled.
 *
 * Two things overrule the overrule, because they are not taste:
 *
 *   * **An average is never a ring.** Averages do not add up to anything, so a
 *     ring of them would draw a whole that does not exist.
 *   * **A ring stops at the palette's slots.** Past eight, a ninth slice needs
 *     a generated hue that nobody with a colour vision deficiency can tell
 *     from one of the eight.
 *
 * Bars are never refused: bars can draw anything a ring can, and more.
 */
function shapeOf(
  want: ChartForm,
  auto: "donut" | "bars",
  ctx: { measure: ChartMeasure; of: string | null; groups: number },
): { form: "donut" | "bars"; refused: string | null } {
  if (want === "bars") return { form: "bars", refused: null };
  if (want === "auto") return { form: auto, refused: null };

  if (ctx.measure === "avg") {
    return {
      form: "bars",
      refused:
        "A donut cannot show an average: averages do not add up to a whole, so " +
        "a ring of them would draw one that does not exist. Drawn as bars.",
    };
  }
  if (ctx.groups > SLOTS) {
    return {
      form: "bars",
      refused:
        `A donut stops at ${SLOTS} parts and this has ${ctx.groups}. A ninth ` +
        "colour would be one nobody with a colour vision deficiency can tell " +
        "from one of the eight. Drawn as bars.",
    };
  }
  return { form: "donut", refused: null };
}

/** Decide what to draw. Exported for the tests, which assert the table above. */
export function planChart(src: ChartSource, opts: ChartOptions = {}): ChartPlan {
  if (src.columns.length === 0) return { form: "none", why: "This result has no columns." };
  if (src.rows.length === 0) return { form: "none", why: "This result has no rows to chart." };

  // A grouped re-run's answer is already one row per group, so there is nothing
  // to aggregate here — only to read. Positional rather than by name: the
  // server owns what it calls a computed column, and the two columns the
  // generated statement asks for are the two it sends back, in that order.
  if (opts.preAggregated) {
    const measure = opts.measure ?? "count";
    if (src.columns.length < 2) {
      return { form: "none", why: "The grouped result did not come back with two columns." };
    }
    const groups = src.rows
      .filter((r) => r[0] !== undefined)
      .map((r) => ({
        label: cellText(r[0] ?? null) ?? "NULL",
        value: asNumber(r[1] ?? null) ?? 0,
      }));
    const ordered = typeFamily(src.columns[0].sqlType) === "temporal";
    if (ordered) groups.sort((a, b) => a.label.localeCompare(b.label));
    else groups.sort((a, b) => b.value - a.value || a.label.localeCompare(b.label));
    const folded = Math.max(0, groups.length - BARS);
    const kept = folded > 0 ? groups.slice(0, BARS) : groups;
    if (folded > 0) {
      kept.push({
        label: `Other (${folded})`,
        value: groups.slice(BARS).reduce((n, g) => n + g.value, 0),
      });
    }
    const ofName = measure === "count" ? null : (opts.of ?? src.columns[1].name);
    const shape = shapeOf(
      opts.form ?? "auto",
      // The same guess as below: a count divides a whole into parts, and a
      // time axis is a sequence whatever it is measuring.
      !ordered && measure === "count" && groups.length <= SLOTS ? "donut" : "bars",
      { measure, of: ofName, groups: groups.length },
    );
    return {
      form: shape.form,
      refused: shape.refused,
      by: opts.by ?? src.columns[0].name,
      of: ofName,
      measure,
      ordered,
      groups: kept,
      folded,
    };
  }

  const chosen = opts.by ? src.columns.findIndex((c) => c.name === opts.by) : -1;
  const auto = pickColumns(src.columns);
  const byIndex = chosen >= 0 ? chosen : auto.byIndex;
  const by = src.columns[byIndex] ?? null;
  const temporal = byIndex >= 0 && typeFamily(src.columns[byIndex].sqlType) === "temporal";
  // **What is measured is decided before what the measure is called.** With
  // nothing chosen, the first numeric column is summed — the rule §4.4 states,
  // and the reason `ChartState.measure` starts at null rather than "count".
  const ofIndex =
    opts.measure === "count"
      ? -1
      : opts.of
        ? src.columns.findIndex((c) => c.name === opts.of && c.name !== by?.name)
        : auto.ofIndex;
  const of = src.columns[ofIndex] ?? null;
  const measure: ChartMeasure = opts.measure ?? (ofIndex >= 0 ? "sum" : "count");

  if (!by) {
    return {
      form: "none",
      why:
        "Nothing here names the parts of a chart. This result is all numbers, so " +
        "there is no column to group by — add one, or group in the query itself.",
    };
  }

  // **A timestamp is bucketed by day, a date is left alone.** `created_at` down
  // a table of orders is distinct in nearly every row, so charting it value by
  // value draws one bar per row and says nothing. The day is the only bucket
  // that can be taken from the text itself, without knowing the range or the
  // server's idea of a week — and a result that turns out to span one day
  // falls back to the full timestamps, because there the detail *is* the shape.
  let groups = temporal
    ? group(src, byIndex, ofIndex, measure, toDay)
    : group(src, byIndex, ofIndex, measure);
  if (temporal && groups.length <= 1) groups = group(src, byIndex, ofIndex, measure);
  // Time order for a temporal label, size order for everything else. Sorted on
  // the painted text, which for every temporal format MySQL and Elasticsearch
  // send is already in chronological order when sorted as a string.
  if (temporal) groups.sort((a, b) => a.label.localeCompare(b.label));
  else groups.sort((a, b) => b.value - a.value || a.label.localeCompare(b.label));

  // Bars whenever there is something to measure, whenever the axis is time, or
  // whenever there are more parts than the palette has slots. A donut is only
  // ever the answer to "how do the rows divide up", which is the one question
  // the slot ceiling is a real limit on.
  const asBars = temporal || ofIndex >= 0 || groups.length > SLOTS;
  const ofName = ofIndex >= 0 ? (of?.name ?? null) : null;
  const shape = shapeOf(opts.form ?? "auto", asBars ? "bars" : "donut", {
    measure: ofName ? measure : "count",
    of: ofName,
    groups: groups.length,
  });
  // The cap follows the shape that will actually be drawn, not the guess: a
  // ring asked for over nine groups is refused, and refused means bars, and
  // bars hold more of them.
  const cap = shape.form === "bars" ? BARS : SLOTS;
  const folded = Math.max(0, groups.length - cap);
  const kept = folded > 0 ? groups.slice(0, cap) : groups;
  if (folded > 0) {
    // The tail as one part, never as a generated ninth hue. Its own value is
    // the sum of what it stands for, so the whole still adds up.
    const rest = groups.slice(cap).reduce((n, g) => n + g.value, 0);
    kept.push({ label: `Other (${folded})`, value: rest });
  }

  return {
    form: shape.form,
    refused: shape.refused,
    by: by.name,
    of: ofName,
    measure: ofName ? measure : "count",
    ordered: temporal,
    groups: kept,
    folded,
  };
}

function share(value: number, total: number): string {
  if (!(total > 0)) return "0%";
  const pct = (value / total) * 100;
  // Two significant figures below 10%, so a 0.4% slice does not print as 0%
  // beside a legend entry that gives its real count.
  return `${pct < 10 ? pct.toFixed(1) : Math.round(pct)}%`;
}

/** What the chart is of, as a sentence fragment: `Rows by status`. */
export function planTitle(plan: Extract<ChartPlan, { form: "donut" | "bars" }>): string {
  const what =
    !plan.of || plan.measure === "count"
      ? "Rows"
      : plan.measure === "avg"
        ? `Average ${plan.of}`
        : `Sum of ${plan.of}`;
  return `${what} by ${plan.by}`;
}

/**
 * A `.mini` control, built the way the editor head's are (Stage 38 D5).
 *
 * **A glyph leads and the word follows it**, inside a `.btn-label` the
 * `Show labels` preference may take away, with `.labelled` so the stylesheet
 * can tighten exactly the buttons that have a word to lose. A button built as
 * bare text is one the preference cannot reach and one that reads as nothing
 * with labels off — which is what these three were until it was pointed out.
 */
function miniButton(name: IconName, label: string, title: string): HTMLButtonElement {
  const b = document.createElement("button");
  b.type = "button";
  b.className = "mini labelled";
  b.title = title;
  b.append(icon(name));
  const word = document.createElement("span");
  word.className = "btn-label";
  word.textContent = label;
  b.append(word);
  return b;
}

function el(tag: string, cls: string, text?: string): HTMLElement {
  const node = document.createElement(tag);
  node.className = cls;
  if (text !== undefined) node.textContent = text;
  return node;
}

/**
 * Draw `src` into `host`, replacing whatever was there.
 *
 * `onShowResults` is the way back to the numbers. Every chart here is a
 * *reading* of a table that is one click away in the same control, which is
 * also what satisfies the method's table-view requirement without building a
 * second table: Results is the table view.
 */
export function paintChart(
  host: HTMLElement,
  src: ChartSource | null,
  opts: ChartOptions & {
    message?: string;
    onShowResults: () => void;
    /** Offered on the chart's own head when there is something to pin. */
    onPin?: () => void;
  },
): ChartPlan {
  host.replaceChildren();

  if (opts.message !== undefined || !src) {
    host.append(el("div", "empty", opts.message ?? "Nothing to chart yet."));
    return { form: "none", why: opts.message ?? "" };
  }

  const plan = planChart(src, opts);
  if (plan.form === "none") {
    const box = el("div", "empty");
    box.append(el("p", "", plan.why));
    const back = miniButton("table", "Show the rows", "Back to the result this chart is of.");
    back.onclick = opts.onShowResults;
    box.append(back);
    host.append(box);
    return plan;
  }

  const rows = `${src.rows.length.toLocaleString("en-US")} row${src.rows.length === 1 ? "" : "s"}`;
  renderPlan(host, plan, {
    sub: `${rows} \u00b7 ${groupCount(plan)}`,
    truncated: src.truncated,
    onPin: opts.onPin,
  });
  // Handed back so the strip above can show what the chart is *actually*
  // doing, which is not the same as what anybody chose: with nothing chosen
  // the column types decide, and the controls still have to say so.
  return plan;
}

/** `5 groups`, with the folded tail not counted as one of them. */
function groupCount(plan: Extract<ChartPlan, { form: "donut" | "bars" }>): string {
  const n = plan.groups.length - (plan.folded > 0 ? 1 : 0);
  return `${n} group${n === 1 ? "" : "s"}`;
}

/**
 * Draw a plan. **No rows needed** — which is the whole reason this is separate
 * from `paintChart`.
 *
 * A pinned chart keeps its plan and not the rows behind it: the rows belong to
 * a result that may be long gone, they are the expensive half by orders of
 * magnitude, and nothing about redrawing a chart needs them. Everything a pin
 * does — redraw, retitle, refresh — happens here or produces a new plan.
 */
export function renderPlan(
  host: HTMLElement,
  plan: Extract<ChartPlan, { form: "donut" | "bars" }>,
  opts: {
    sub?: string;
    truncated?: boolean;
    onPin?: () => void;
    /** Controls for this chart's own head — a pin's Refresh and Remove. */
    actions?: HTMLElement[];
  },
) {
  const total = plan.groups.reduce((n, g) => n + Math.max(0, g.value), 0);

  const head = el("div", "chart-head");
  head.append(el("h3", "chart-title", planTitle(plan)));
  if (opts.sub !== undefined) head.append(el("span", "chart-sub", opts.sub));
  for (const a of opts.actions ?? []) head.append(a);
  if (opts.onPin) {
    const pin = miniButton(
      "pin",
      "Pin",
      "Keep this chart on screen while you build another, so the two can be " +
        "compared. A pinned chart does not change when the query does.",
    );
    pin.classList.add("chart-pin-btn");
    pin.onclick = opts.onPin;
    head.append(pin);
  }
  host.append(head);

  if (plan.form === "donut") {
    const slices: Slice[] = plan.groups.map((g, i) => ({
      label: g.label,
      value: g.value,
      text: compact(g.value),
      share: share(g.value, total),
      // Fixed order, never cycled. A donut is only drawn when every group fits
      // in a slot — past that the plan is bars — so there is no ninth hue to
      // generate and no tail to fold here.
      slot: (i + 1) as Slot,
    }));
    host.append(
      donut(slices, {
        centre: compact(total),
        centreNote: plan.of ?? "rows",
        label: `${planTitle(plan)}: ${slices.map((s) => `${s.label} ${s.share}`).join(", ")}`,
      }),
    );
  } else {
    const rows: BarRow[] = plan.groups.map((g) => ({
      label: g.label,
      value: g.value,
      text: compact(g.value),
      title: `${g.label} \u2014 ${compact(g.value)} (${share(g.value, total)})`,
    }));
    // One hue and no lead row: nothing in this chart is "the finding", so
    // draining all but one bar would be emphasis with nothing to emphasise.
    host.append(rankedBars(rows, { tone: "mark" }));
  }

  const notes: string[] = [];
  if (opts.truncated) {
    notes.push(
      plan.measure !== "count" || plan.of
        ? "The rows behind this were cut off by the row limit, so it describes " +
          "what came back rather than the whole table."
        : "This was drawn from a truncated result, so these are the proportions " +
          "of the rows that came back \u2014 not of the whole table.",
    );
  }
  if (plan.folded > 0) {
    notes.push(
      `${plan.folded} smaller group${plan.folded === 1 ? "" : "s"} are folded into Other.`,
    );
  }
  // First, and in its own line: a chart that was told to be something else has
  // to say so before it says anything about the numbers.
  if (plan.refused) notes.unshift(plan.refused);
  if (notes.length) host.append(el("p", "chart-note", notes.join(" ")));
}


// --------------------------------------------------------- the grouped re-run

/**
 * How many groups the generated statement asks for.
 *
 * One more than this is actually requested, so that "there were more" can be
 * told from "there were exactly this many" without a second query — the same
 * trick a paginator uses, and the only way to know, since the statement
 * carries its own `LIMIT` rather than the run's auto-LIMIT.
 */
export const GROUP_LIMIT = 50;

/** MySQL identifier quoting: a backtick inside a name is doubled. */
function q(name: string): string {
  return "`" + name.replace(/`/g, "``") + "`";
}

/**
 * The statement that answers "what are the proportions in the whole table".
 *
 * **The user's SQL is wrapped, not parsed.** A derived table makes this work
 * for any statement they could have written — a join, a CTE, a union — without
 * this app understanding a line of it, and without rewriting what they typed.
 * It is also why the feature is gated: see `derived_tables` in `engine.rs`.
 *
 * **`sql`, not `effectiveSql`.** The statement that *ran* carries the run's
 * auto-LIMIT, and wrapping that would group the same truncated page the chart
 * is trying to escape — the proportions of a sample, computed more expensively.
 *
 * `GROUP BY 1` / `ORDER BY 2` are positional on purpose: the alternative is
 * repeating the grouping expression in three places, where two of them can
 * drift. A temporal grouping orders by the day instead, descending, because
 * the window worth having there is the most recent one rather than the biggest.
 */
export function groupedSql(opts: {
  sql: string;
  by: string;
  of: string | null;
  measure: ChartMeasure;
  temporal: boolean;
}): string {
  const inner = opts.sql.trim().replace(/;+\s*$/, "");
  const key = opts.temporal ? `DATE(${q(opts.by)})` : q(opts.by);
  const value =
    opts.measure === "count" || !opts.of
      ? "COUNT(*)"
      : `${opts.measure === "avg" ? "AVG" : "SUM"}(${q(opts.of)})`;
  const order = opts.temporal ? "ORDER BY 1 DESC" : "ORDER BY 2 DESC";
  return (
    `SELECT ${key}, ${value}\n` +
    `FROM (\n${inner}\n) AS ${q("chart_source")}\n` +
    `GROUP BY 1\n${order}\n` +
    `LIMIT ${GROUP_LIMIT + 1}`
  );
}

// ------------------------------------------------------------- the source strip

/** What the strip above the chart needs to draw itself. */
export interface SourceStrip {
  columns: ColumnMeta[];
  state: ChartState;
  /**
   * What the chart on screen is actually doing, for the selects to show.
   *
   * Read back from the plan rather than from `state`, because `state` is null
   * until somebody touches a control and the controls must still show the
   * truth — "Group by status, count the rows" is the answer whether a person
   * chose it or the column types did.
   */
  showing: { by: string; measure: ChartMeasure; of: string | null };
  /**
   * What the chart on screen actually is, as opposed to what was asked for.
   *
   * The select shows the *request* — `Auto` stays `Auto` even when the types
   * chose bars — because a control that silently rewrote itself to the answer
   * would make the question unaskable. The shape that came out is on the
   * chart's own title, and a refusal is a line under it.
   */
  drawn: "donut" | "bars" | null;
  /**
   * Whether this connection's engine can answer a grouped re-run at all.
   *
   * A capability, never a check on the engine's name — see `derived_tables` in
   * `engine.rs`. Where it is false the control is absent rather than present
   * and refused, and a sentence says what the engine cannot do.
   */
  canGroup: boolean;
  /** Why not, when it cannot. Shown in place of the control. */
  cannotGroupWhy: string;
  busy: boolean;
  /** Group-by or measure changed: redraw from the rows in hand. */
  onChange: () => void;
  /** Generate the statement, show it, and run it if they say so. */
  onAskServer: () => void;
  /** Back to the rows in hand, dropping the grouped answer. */
  onTheseRows: () => void;
}

/**
 * The strip above the chart.
 *
 * **Group by and Measure apply to both sources.** They describe the chart, not
 * where its numbers came from — so changing them redraws the rows in hand at
 * once, and asking the server sends whatever they currently say. Source is the
 * separate question of *which rows*, and it is the only control here that
 * costs a round trip.
 */
export function paintSource(host: HTMLElement, s: SourceStrip | null) {
  host.replaceChildren();
  host.hidden = s === null;
  if (!s) return;

  const grouped = s.state.grouped;

  const field = (label: string, control: HTMLElement) => {
    const wrap = el("label", "chart-field");
    wrap.append(el("span", "chart-field-name", label), control);
    return wrap;
  };

  const by = document.createElement("select");
  by.className = "chart-by";
  for (const c of s.columns) {
    const o = document.createElement("option");
    o.value = c.name;
    o.textContent = c.name;
    o.selected = c.name === s.showing.by;
    by.append(o);
  }
  by.onchange = () => {
    s.state.by = by.value;
    s.onChange();
  };

  // One control for the measure rather than two, because "Sum of" with no
  // column chosen is not a measure and a disabled second select beside it is
  // one more thing to explain. Only numeric columns can be summed, so they are
  // the only ones offered.
  const measure = document.createElement("select");
  measure.className = "chart-measure";
  const options: Array<{ value: string; label: string }> = [
    { value: "count", label: "Count of rows" },
  ];
  for (const c of s.columns.filter((c) => typeFamily(c.sqlType) === "numeric")) {
    options.push({ value: `sum:${c.name}`, label: `Sum of ${c.name}` });
    options.push({ value: `avg:${c.name}`, label: `Average ${c.name}` });
  }
  const current =
    s.showing.measure === "count" || !s.showing.of
      ? "count"
      : `${s.showing.measure}:${s.showing.of}`;
  for (const o of options) {
    const node = document.createElement("option");
    node.value = o.value;
    node.textContent = o.label;
    node.selected = o.value === current;
    measure.append(node);
  }
  measure.onchange = () => {
    const [kind, name] = measure.value.split(":");
    s.state.measure = kind === "avg" ? "avg" : kind === "sum" ? "sum" : "count";
    s.state.of = kind === "count" ? null : (name ?? null);
    s.onChange();
  };

  // Third, and after the two that say *what* is charted, because this one is
  // about how it looks and the other two are about what it means.
  const form = document.createElement("select");
  form.className = "chart-form";
  for (const [value, label] of [
    ["auto", s.drawn ? `Auto (${s.drawn === "donut" ? "donut" : "bars"})` : "Auto"],
    ["donut", "Donut"],
    ["bars", "Bars"],
  ] as const) {
    const node = document.createElement("option");
    node.value = value;
    node.textContent = label;
    node.selected = value === s.state.form;
    form.append(node);
  }
  form.title =
    "Auto lets the column types choose. A donut is refused only where it would " +
    "draw a whole that does not exist \u2014 an average, or more parts than the " +
    "palette has colours \u2014 and the chart says so when that happens.";
  form.onchange = () => {
    s.state.form = form.value === "donut" ? "donut" : form.value === "bars" ? "bars" : "auto";
    s.onChange();
  };

  host.append(field("Group by", by), field("Measure", measure), field("Chart", form));

  if (s.canGroup) {
    const seg = el("div", "seg chart-src");
    seg.setAttribute("role", "group");
    seg.setAttribute("aria-label", "Where the chart's numbers come from");

    const rows = el("button", "seg-btn", "These rows") as HTMLButtonElement;
    rows.type = "button";
    rows.id = "chart-src-rows";
    rows.setAttribute("aria-pressed", String(grouped === null));
    rows.disabled = s.busy;
    rows.title = "Chart the rows this tab already has.";
    rows.onclick = () => {
      if (grouped !== null) s.onTheseRows();
    };

    const server = el("button", "seg-btn", "Ask the server") as HTMLButtonElement;
    server.type = "button";
    server.id = "chart-src-server";
    server.setAttribute("aria-pressed", String(grouped !== null));
    server.disabled = s.busy;
    server.title =
      "Group the whole table rather than the rows that came back. " +
      "The statement is shown before it runs.";
    server.onclick = s.onAskServer;

    seg.append(rows, server);
    host.append(field("Source", seg));
  } else {
    host.append(field("Source", el("span", "chart-src-no", s.cannotGroupWhy)));
  }

  if (grouped) {
    // What ran, in full on hover. Not a paraphrase: this is the one place in
    // the app where a statement nobody typed is sent on their behalf, and the
    // statement itself is the only honest account of it.
    const ran = el("code", "chart-ran", grouped.sql);
    ran.title = grouped.sql;
    host.append(ran);
  }
}

// ---------------------------------------------------------------- pinned charts

export interface PinHandlers {
  onRefresh: (id: string) => void;
  onRemove: (id: string) => void;
}

/** `14:22` — when a pin last ran, so a stale one can say that it is. */
function clock(at: number): string {
  const d = new Date(at);
  return `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
}

/**
 * The kept charts, under the live one.
 *
 * **Under, and newest first.** The live chart is where the work is happening
 * and must not move as pins accumulate; the pin you just made is the one you
 * are comparing against, so it sits closest to it.
 *
 * Each card says what produced it. Two charts of the same shape from different
 * queries carry the same title — `Rows by status` twice — so the statement is
 * the only thing that tells them apart, and it goes on the card rather than in
 * a tooltip.
 */
export function paintPins(host: HTMLElement, pins: PinnedChart[], h: PinHandlers) {
  host.replaceChildren();
  host.hidden = pins.length === 0;
  if (!pins.length) return;

  for (const pin of pins) {
    const card = el("div", "chart-pin");

    const refresh = miniButton(
      "refresh",
      pin.busy ? "Refreshing\u2026" : "Refresh",
      "Run this chart's own statement again and redraw it. The chart stays as " +
        "it is \u2014 only its numbers change.",
    );
    refresh.disabled = pin.busy;
    refresh.onclick = () => h.onRefresh(pin.id);

    // `close`, not `trash`: this stops keeping a chart on screen. Nothing is
    // deleted, and a bin would say something was.
    const remove = miniButton("close", "Remove", "Stop keeping this chart.");
    remove.onclick = () => h.onRemove(pin.id);

    renderPlan(card, pin.plan, {
      sub:
        `${pin.rows.toLocaleString("en-US")} row${pin.rows === 1 ? "" : "s"} · ` +
        `${pin.preAggregated ? "from the server" : "these rows"} · ${clock(pin.at)}`,
      truncated: pin.truncated,
      actions: [refresh, remove],
    });

    // The statement, on the card. Not a paraphrase and not only a tooltip:
    // this is what tells two pins with the same title apart.
    const sql = el("code", "chart-pin-sql", oneLine(pin.sql));
    sql.title = pin.sql;
    card.append(sql);

    if (pin.error) card.append(el("p", "chart-pin-error", pin.error));

    host.append(card);
  }
}

/** A statement on one line, for a card that is a list rather than a reader. */
function oneLine(sql: string): string {
  const t = sql.replace(/\s+/g, " ").trim();
  return t.length > 120 ? `${t.slice(0, 120)}…` : t;
}
