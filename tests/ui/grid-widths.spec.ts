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
