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
import { typeFamily, type TypeFamily } from "./coltype";
import { donut, rankedBars, type Slice, type Slot, type BarRow } from "./charts";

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
      by: ColumnMeta;
      /** The column being measured, or null when the measure is a row count. */
      of: ColumnMeta | null;
      /** Time order rather than size order: a temporal axis has its own. */
      ordered: boolean;
      groups: Group[];
      /** Groups past the cap, folded into one. */
      folded: number;
    }
  | { form: "none"; why: string };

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
  bucket: (label: string) => string = (l) => l,
): Group[] {
  const totals = new Map<string, number>();
  for (const row of src.rows) {
    const cell = row[byIndex];
    if (cell === undefined) continue;
    const label = bucket(cellText(cell) ?? "NULL");
    if (ofIndex < 0) {
      totals.set(label, (totals.get(label) ?? 0) + 1);
      continue;
    }
    const n = asNumber(row[ofIndex] ?? null);
    // A row whose measure is NULL contributes nothing, exactly as `SUM` has it.
    // It is not dropped from the group: the group still exists, at zero, if
    // every one of its rows is NULL.
    totals.set(label, (totals.get(label) ?? 0) + (n ?? 0));
  }
  return Array.from(totals, ([label, value]) => ({ label, value }));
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

/** Decide what to draw. Exported for the tests, which assert the table above. */
export function planChart(src: ChartSource): ChartPlan {
  if (src.columns.length === 0) return { form: "none", why: "This result has no columns." };
  if (src.rows.length === 0) return { form: "none", why: "This result has no rows to chart." };

  const { by, byIndex, of, ofIndex, temporal } = pickColumns(src.columns);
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
  let groups = temporal ? group(src, byIndex, ofIndex, toDay) : group(src, byIndex, ofIndex);
  if (temporal && groups.length <= 1) groups = group(src, byIndex, ofIndex);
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
  const cap = asBars ? BARS : SLOTS;
  const folded = Math.max(0, groups.length - cap);
  const kept = folded > 0 ? groups.slice(0, cap) : groups;
  if (folded > 0) {
    // The tail as one part, never as a generated ninth hue. Its own value is
    // the sum of what it stands for, so the whole still adds up.
    const rest = groups.slice(cap).reduce((n, g) => n + g.value, 0);
    kept.push({ label: `Other (${folded})`, value: rest });
  }

  return { form: asBars ? "bars" : "donut", by, of, ordered: temporal, groups: kept, folded };
}

/**
 * A figure for a chart.
 *
 * Not `workload.ts`'s `compact` nor `diagnose.ts`'s — both round to an integer
 * and both assume a count, and this one sums an arbitrary numeric column, so
 * it has to keep a negative sign and two decimal places of money. (That those
 * two exist and disagree with each other is noted in the stage doc; unifying
 * them would change two panels that are not this one.)
 */
export function figure(n: number): string {
  if (!Number.isFinite(n)) return "—";
  const size = Math.abs(n);
  if (size >= 1e9) return `${(n / 1e9).toFixed(2)} B`;
  if (size >= 1e6) return `${(n / 1e6).toFixed(2)} M`;
  if (size >= 1e4) return Math.round(n).toLocaleString("en-US");
  if (Number.isInteger(n)) return n.toLocaleString("en-US");
  return n.toLocaleString("en-US", { maximumFractionDigits: 2 });
}

function share(value: number, total: number): string {
  if (!(total > 0)) return "0%";
  const pct = (value / total) * 100;
  // Two significant figures below 10%, so a 0.4% slice does not print as 0%
  // beside a legend entry that gives its real count.
  return `${pct < 10 ? pct.toFixed(1) : Math.round(pct)}%`;
}

/** What the chart is of, as a sentence fragment: `Rows by status`. */
function heading(plan: Extract<ChartPlan, { form: "donut" | "bars" }>): string {
  const measure = plan.of ? `Sum of ${plan.of.name}` : "Rows";
  return `${measure} by ${plan.by.name}`;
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
  opts: { message?: string; onShowResults: () => void },
) {
  host.replaceChildren();

  if (opts.message !== undefined || !src) {
    host.append(el("div", "empty", opts.message ?? "Nothing to chart yet."));
    return;
  }

  const plan = planChart(src);
  if (plan.form === "none") {
    const box = el("div", "empty");
    box.append(el("p", "", plan.why));
    const back = el("button", "mini", "Show the rows") as HTMLButtonElement;
    back.onclick = opts.onShowResults;
    box.append(back);
    host.append(box);
    return;
  }

  const total = plan.groups.reduce((n, g) => n + Math.max(0, g.value), 0);
  const head = el("div", "chart-head");
  head.append(el("h3", "chart-title", heading(plan)));
  head.append(
    el(
      "span",
      "chart-sub",
      `${src.rows.length.toLocaleString("en-US")} row${src.rows.length === 1 ? "" : "s"} · ` +
        `${plan.groups.length - (plan.folded > 0 ? 1 : 0)} group${plan.groups.length === 1 ? "" : "s"}`,
    ),
  );
  host.append(head);

  if (plan.form === "donut") {
    const slices: Slice[] = plan.groups.map((g, i) => ({
      label: g.label,
      value: g.value,
      text: figure(g.value),
      share: share(g.value, total),
      // Fixed order, never cycled. A donut is only drawn when every group fits
      // in a slot — past that the plan is bars — so there is no ninth hue to
      // generate and no tail to fold here.
      slot: (i + 1) as Slot,
    }));
    host.append(
      donut(slices, {
        centre: figure(total),
        centreNote: plan.of ? plan.of.name : "rows",
        label: `${heading(plan)}: ${slices.map((s) => `${s.label} ${s.share}`).join(", ")}`,
      }),
    );
  } else {
    const rows: BarRow[] = plan.groups.map((g) => ({
      label: g.label,
      value: g.value,
      text: figure(g.value),
      title: `${g.label} — ${figure(g.value)} (${share(g.value, total)})`,
    }));
    // One hue and no lead row: nothing in this chart is "the finding", so
    // draining all but one bar would be emphasis with nothing to emphasise.
    host.append(rankedBars(rows, { tone: "mark" }));
  }

  const notes: string[] = [];
  if (src.truncated) {
    notes.push(
      "This result was truncated by the row limit, so these are the proportions " +
        "of the rows that came back — not of the whole table.",
    );
  }
  if (plan.folded > 0) {
    notes.push(
      `${plan.folded} smaller group${plan.folded === 1 ? "" : "s"} are folded into Other.`,
    );
  }
  if (notes.length) host.append(el("p", "chart-note", notes.join(" ")));
}
