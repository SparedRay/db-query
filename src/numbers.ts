// Numbers, short enough to read in a narrow column.
//
// # Why this is its own module
//
// `compact` existed twice — once in `workload.ts` and once in `diagnose.ts` —
// and the two disagreed: `1.2 K` against `1.2k`, `108.41 B` against `108B`,
// one keeping decimals below ten thousand and the other rounding them away.
// The same number was printed two ways in two panels of one app, and neither
// copy was wrong on its own, which is exactly how that survives.
//
// One function now, with one rule, and no module that draws anything owns it:
// `charts.ts` cannot, because it formats nothing by charter, and a panel
// cannot, because the next panel borrows from it and the pair drift again.
//
// # The rule, and what it gave up
//
// **Three significant figures above ten thousand**, with the unit spaced and
// capitalised; everything below that printed in full with separators.
//
// Three rather than the two decimal places `workload.ts` used, because what
// these numbers are is a count of rows a server walked — `108,410,167,913` —
// and the fourth and fifth digits of that are noise in an 86px column. The
// panel that used to print `108.41 B` now prints `108 B`; the one that printed
// `119k` now prints `119 K`. Both were changed on purpose, and the two agree.

/**
 * A count a person can hold in their head.
 *
 * `108410167913` → `108 B`, `40700000` → `40.7 M`, `119000` → `119 K`,
 * `1234.56` → `1,234.56`. Negatives keep their sign; a value that is not a
 * number is an em dash rather than `NaN`.
 */
export function compact(n: number): string {
  if (!Number.isFinite(n)) return "—";
  const size = Math.abs(n);
  // Below the first unit nothing is abbreviated: a four-figure number is
  // already readable, and rounding it would be a loss with no gain in width.
  if (size < 1e4) return n.toLocaleString("en-US", { maximumFractionDigits: 2 });

  const [scale, unit] =
    size >= 1e12 ? [1e12, "T"] : size >= 1e9 ? [1e9, "B"] : size >= 1e6 ? [1e6, "M"] : [1e3, "K"];
  const v = n / scale;
  // Three significant figures, trailing zeros dropped: 108.4 reads as `108`,
  // 40.70 as `40.7`, 1.50 as `1.5`. `toFixed` then `Number` rather than
  // `toPrecision`, which switches to exponent notation on its own terms.
  const digits = Math.abs(v) >= 100 ? 0 : Math.abs(v) >= 10 ? 1 : 2;
  return `${Number(v.toFixed(digits))} ${unit}`;
}
