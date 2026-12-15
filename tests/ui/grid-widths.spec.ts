import { expect, test, type Page } from "@playwright/test";
import { connect, rowsResult } from "./harness";

/**
 * Stage 40: the result grid's column widths.
 *
 * Both claims here were reported from use and reproduced before anything was
 * changed, and the measurements in the assertions are the ones that were taken
 * — see §2.1 and §2.2 of the Stage 40 tracker.
 *
 * **Nothing tested the widths at all before this file.** Which is how
 * `table-layout: fixed` sat in the stylesheet for four stages without ever
 * being in effect, and how a resize handle spent the same four stages dragging
 * its neighbour.
 */

/**
 * A result whose rows get much wider further down, so that a layout computed
 * from the rows in view gives a different answer at the top and the bottom.
 * The grid is virtualised: only the visible slice of rows exists in the DOM,
 * which is what made the widths a function of the scroll position.
 */
const ROWS = Array.from({ length: 600 }, (_, i) => [
  String(i + 1),
  i < 50 ? "a" : "a-very-much-longer-value-than-the-first-fifty-rows-carried",
  i < 50 ? "x" : "yyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyy",
]);

async function runQuery(page: Page) {
  await connect(page, {
    statement_at_cursor: () => ({ sql: "SELECT 1", start: 0 }),
    run_script: () =>
      rowsResult([{ name: "id", sqlType: "INT" }, { name: "name" }, { name: "note" }], ROWS),
  });
  await page.locator(".cm-content").click();
  await page.keyboard.type("SELECT 1");
  await page.keyboard.press("Control+Enter");
  await expect(page.locator("#grid tbody tr")).not.toHaveCount(0);
}

/** Every header's rendered width, plus the table's — all of them rounded. */
const widths = (page: Page) =>
  page.evaluate(() => ({
    headers: Array.from(document.querySelectorAll("#grid table.rs thead th")).map((th) =>
      Math.round(th.getBoundingClientRect().width),
    ),
    table: Math.round(document.querySelector("#grid table.rs")!.getBoundingClientRect().width),
  }));

/**
 * **A column is as wide as it was set, not as wide as what you can see.**
 *
 * Measured before the fix, on this exact fixture: `49 · 150 · 150 · 150` at the
 * top of the result and `49 · 150 · 436 · 277` at the bottom, with the
 * `<colgroup>` saying 150px the whole time and the table 413px wider at the
 * bottom. The cause was not the colgroup: `table.rs` declares
 * `table-layout: fixed`, but a table whose own width is `auto` falls back to
 * the automatic algorithm, where the cells decide and the colgroup is a
 * suggestion.
 */
test("a column's width does not depend on where the result is scrolled", async ({ page }) => {
  await runQuery(page);
  const top = await widths(page);

  await page.locator("#grid").evaluate((g) => (g.scrollTop = 9000));
  await expect
    .poll(async () => (await widths(page)).headers.join(","))
    .toBe(top.headers.join(","));

  const bottom = await widths(page);
  expect(bottom.headers, "the headers changed width when the result was scrolled").toEqual(
    top.headers,
  );
  expect(bottom.table, "the table changed width when the result was scrolled").toBe(top.table);

  // And the widths are the ones that were asked for, rather than any stable
  // pair of numbers: the gutter sized to its digits, then the default.
  expect(top.headers.slice(1)).toEqual([150, 150, 150]);
});

/**
 * **A grip resizes the column it is attached to.**
 *
 * `startResize` indexed `colgroup.children` with the result's column index,
 * but `children[0]` is the row-number gutter, so the two were never the same
 * list. Measured before the fix: pulling `name`'s grip 80px to the right took
 * `id` from 150px to 230px and never touched `name`.
 */
test("dragging a column's grip resizes that column, and no other", async ({ page }) => {
  await runQuery(page);
  const before = await widths(page);

  // Header 0 is the select-everything corner, so `name` is header 2.
  const grip = page.locator("#grid table.rs thead th").nth(2).locator(".resize");
  const box = (await grip.boundingBox())!;
  await page.mouse.move(box.x + 2, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(box.x + 82, box.y + box.height / 2, { steps: 8 });
  await page.mouse.up();

  const after = await widths(page);
  expect(after.headers[2] - before.headers[2], "the dragged column did not grow").toBeGreaterThan(
    60,
  );
  expect(after.headers[1], "the column to the left of the grip was resized instead").toBe(
    before.headers[1],
  );
  expect(after.headers[3], "the column to the right of the grip was resized too").toBe(
    before.headers[3],
  );
  // The table is the sum of its columns, so it grows with the one that grew.
  expect(after.table - before.table).toBe(after.headers[2] - before.headers[2]);
});

/**
 * **And the width is recorded against that column.**
 *
 * The second half of the same defect: the drag moved one column and stored the
 * number under another column's name, so the next render applied it somewhere
 * else again. A tab switch is where that shows, because `show()` rebuilds the
 * table from the tab's own `colWidths` — which is the thing `buildTable`'s
 * comment promises when it says a drag survives one.
 *
 * A re-*run* is not the place to look: `tab.colWidths.clear()` is deliberate,
 * because the next result may not have these columns at all.
 */
test("a dragged width is remembered for the column that was dragged", async ({ page }) => {
  await runQuery(page);
  const grip = page.locator("#grid table.rs thead th").nth(2).locator(".resize");
  const box = (await grip.boundingBox())!;
  await page.mouse.move(box.x + 2, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(box.x + 82, box.y + box.height / 2, { steps: 8 });
  await page.mouse.up();
  const dragged = await widths(page);
  expect(dragged.headers[2]).toBeGreaterThan(200);

  // Away to a second script tab and back, which is the round trip through the
  // tab's stored widths.
  await page.keyboard.press("Control+t");
  await expect(page.locator("#script-tabs .stab")).toHaveCount(2);
  await page.locator("#script-tabs .stab").first().click();
  await expect(page.locator("#grid tbody tr")).not.toHaveCount(0);

  expect(await widths(page), "the widths moved when the tab came back").toEqual(dragged);
});

/**
 * Stage 40 §4.2, the addition: the header's width menu.
 *
 * The fit is the part worth guarding. It is the one place where "what the grid
 * shows" and "what the result holds" come apart — the grid is virtualised, so a
 * fit measured from the DOM would answer differently depending on where you had
 * scrolled to, which is the defect the two tests above exist for wearing a
 * different hat.
 */

/** Open the width menu on a data column. Header 0 is the corner. */
async function headerMenu(page: Page, header: number) {
  await page.locator("#grid table.rs thead th").nth(header).click({ button: "right" });
  await expect(page.locator(".ctx-menu")).toBeVisible();
}

test("a column header's menu offers the widths and names the column", async ({ page }) => {
  await runQuery(page);
  await headerMenu(page, 2);

  // The heading says which column this is about, and its type, because a menu
  // that opened over a grid of look-alike headers otherwise cannot say.
  await expect(page.locator(".ctx-menu .ctx-heading")).toHaveText("name \u00b7 VARCHAR");
  await expect(page.locator(".ctx-menu button")).toHaveText([
    "Fit to the widest value",
    "Fit every column",
    "Set width…",
    "Reset to default",
  ]);
});

/**
 * **A fit is an answer about the result, not about the viewport.**
 *
 * `name` holds `a` for the first fifty rows and a 57-character value for the
 * other 550. Fitted from the top of the result — where every rendered cell holds
 * one character — the column must still come out wide enough for the long value,
 * and it must come out the same width when fitted from the bottom.
 */
test("fit measures every value in the result, not the rows on screen", async ({ page }) => {
  await runQuery(page);

  await headerMenu(page, 2);
  await page.locator(".ctx-menu button", { hasText: "Fit to the widest value" }).click();
  const fromTop = (await widths(page)).headers[2];

  // Wide enough for the 57-character value that is nowhere near the screen,
  // rather than the ~25px that fitting the visible `a` cells would give.
  expect(fromTop, "the fit used the rows in view instead of the result").toBeGreaterThan(300);
  expect(fromTop, "the fit was not clamped").toBeLessThanOrEqual(600);

  // Back to the default, then the same gesture from the far end of the result.
  await headerMenu(page, 2);
  await page.locator(".ctx-menu button", { hasText: "Reset to default" }).click();
  expect((await widths(page)).headers[2]).toBe(150);

  await page.locator("#grid").evaluate((g) => (g.scrollTop = 9000));
  await headerMenu(page, 2);
  await page.locator(".ctx-menu button", { hasText: "Fit to the widest value" }).click();
  expect((await widths(page)).headers[2], "the fit depended on the scroll position").toBe(fromTop);

  // And the column it fitted is the only one that moved — the `+ 1` gutter
  // offset again, on a second code path.
  const after = await widths(page);
  expect(after.headers[1]).toBe(150);
  expect(after.headers[3]).toBe(150);
});

/**
 * A fit is never narrower than the column's own name.
 *
 * `id` holds nothing longer than three digits, so a fit to the values alone
 * would be ~45px: under the floor, and under the width of the header that says
 * what the column is.
 */
test("fit does not cut off the column's own name", async ({ page }) => {
  await connect(page, {
    statement_at_cursor: () => ({ sql: "SELECT 1", start: 0 }),
    run_script: () =>
      rowsResult([{ name: "a_rather_long_column_name", sqlType: "INT" }], [["1"], ["2"]]),
  });
  await page.locator(".cm-content").click();
  await page.keyboard.type("SELECT 1");
  await page.keyboard.press("Control+Enter");
  await expect(page.locator("#grid tbody tr")).not.toHaveCount(0);

  const th = page.locator("#grid table.rs thead th").nth(1);
  await headerMenu(page, 1);
  await page.locator(".ctx-menu button", { hasText: "Fit to the widest value" }).click();

  // The header's text is not ellipsised: its content box holds the whole name.
  const fits = await th.evaluate(
    (e) => e.scrollWidth <= e.clientWidth,
  );
  expect(fits, "the header's own name was cut off by the fit").toBe(true);
});

test("fit every column fits all of them at once", async ({ page }) => {
  await runQuery(page);
  await headerMenu(page, 1);
  await page.locator(".ctx-menu button", { hasText: "Fit every column" }).click();

  const w = await widths(page);
  // `id` holds at most three digits, so it shrinks; `name` and `note` both hold
  // values far wider than the default, so they grow.
  expect(w.headers[1], "the narrow column was not fitted").toBeLessThan(150);
  expect(w.headers[2], "the wide column was not fitted").toBeGreaterThan(300);
  expect(w.headers[3], "the third column was not fitted").toBeGreaterThan(200);
  // The table is still the sum of its columns.
  expect(w.table).toBe(w.headers.reduce((a, b) => a + b, 0));
});

test("double-clicking the grip fits the column it belongs to", async ({ page }) => {
  await runQuery(page);
  const grip = page.locator("#grid table.rs thead th").nth(2).locator(".resize");
  const box = (await grip.boundingBox())!;
  await page.mouse.dblclick(box.x + 2, box.y + box.height / 2);

  await expect.poll(async () => (await widths(page)).headers[2]).toBeGreaterThan(300);
  // The double-click must not also leave the column selected, which is what the
  // header's own click handler would have done.
  await expect(page.locator("#grid table.rs thead th.sel")).toHaveCount(0);
});

test("a typed width is applied and survives a tab switch", async ({ page }) => {
  await runQuery(page);
  await headerMenu(page, 2);
  await page.locator(".ctx-menu button", { hasText: "Set width…" }).click();

  const input = page.locator("dialog.ask .ask-field input");
  await expect(input).toBeFocused();
  // Prefilled with what the column is now, so the dialog is an adjustment
  // rather than a guess.
  await expect(input).toHaveValue("150");
  await input.fill("320");
  await page.keyboard.press("Enter");
  await expect(page.locator("dialog.ask")).toHaveCount(0);
  expect((await widths(page)).headers[2]).toBe(320);

  await page.keyboard.press("Control+t");
  await expect(page.locator("#script-tabs .stab")).toHaveCount(2);
  await page.locator("#script-tabs .stab").first().click();
  await expect(page.locator("#grid tbody tr")).not.toHaveCount(0);
  expect((await widths(page)).headers[2], "the typed width was forgotten").toBe(320);
});

test("cancelling the width dialog changes nothing", async ({ page }) => {
  await runQuery(page);
  const before = await widths(page);
  await headerMenu(page, 2);
  await page.locator(".ctx-menu button", { hasText: "Set width…" }).click();
  await page.locator("dialog.ask .ask-field input").fill("400");
  await page.keyboard.press("Escape");
  await expect(page.locator("dialog.ask")).toHaveCount(0);
  expect(await widths(page)).toEqual(before);
});
