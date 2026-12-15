import { expect, test, type Page } from "@playwright/test";
import { CONN_INFO, READ_ONLY_CAPS, calls, connect, rowsResult } from "./harness";

/**
 * Stage 40 §4.4: the Chart view.
 *
 * What is actually worth guarding here is the *choice*. The marks themselves
 * are `charts.ts`, which Stage 33 already tested; what is new is a rule that
 * reads a result's column types and decides what the picture should be — and
 * that rule is wrong in a way nobody notices if it quietly picks the same chart
 * for everything.
 */

type Col = { name: string; sqlType?: string };

async function chartOf(
  page: Page,
  columns: Col[],
  rows: unknown[][],
  opts: { truncated?: boolean; elastic?: boolean } = {},
) {
  await connect(page, {
    statement_at_cursor: () => ({ sql: "SELECT 1", start: 0 }),
    run_script: () => rowsResult(columns, rows, { truncated: opts.truncated }),
    ...(opts.elastic
      ? { connect: () => ({ ...CONN_INFO, capabilities: READ_ONLY_CAPS }) }
      : {}),
  });
  await page.locator(".cm-content").click();
  await page.keyboard.type("SELECT 1");
  await page.keyboard.press("Control+Enter");
  await expect(page.locator("#grid tbody tr")).not.toHaveCount(0);
  await page.click("#res-view-chart");
  await expect(page.locator("#chart-pane")).toBeVisible();
}

/** The legend, as the reader sees it: name, figure and share per row. */
const legend = (page: Page) =>
  page.locator("#chart-pane .chart-key").evaluateAll((keys) =>
    keys.map((k) => ({
      name: k.querySelector(".chart-key-name")?.textContent ?? "",
      value: k.querySelector(".chart-key-val")?.textContent ?? "",
      share: k.querySelector(".chart-key-share")?.textContent ?? "",
    })),
  );

const STATUS = [
  ...Array.from({ length: 50 }, () => ["open"]),
  ...Array.from({ length: 30 }, () => ["closed"]),
  ...Array.from({ length: 20 }, () => ["pending"]),
];

/**
 * **One text column is a question about proportions, so it gets the donut.**
 *
 * The shares are computed by the chart from the values, never passed in, and
 * the legend repeats every slice's name beside its figure — which is both the
 * identity-is-never-colour-alone rule and the relief that lets the lighter
 * slots sit below 3:1 on the light surface.
 */
test("one text column is charted as a donut, with the shares worked out", async ({ page }) => {
  await chartOf(page, [{ name: "status" }], STATUS);

  await expect(page.locator("#chart-pane .chart-title")).toHaveText("Rows by status");
  await expect(page.locator("#chart-pane .chart-ring")).toBeVisible();
  // The total in the middle, and what it counts.
  await expect(page.locator("#chart-pane .chart-ring-total")).toHaveText("100");
  await expect(page.locator("#chart-pane .chart-ring-note")).toHaveText("rows");

  // Largest first, which is what makes a ring readable at all.
  expect(await legend(page)).toEqual([
    { name: "open", value: "50", share: "50%" },
    { name: "closed", value: "30", share: "30%" },
    { name: "pending", value: "20", share: "20%" },
  ]);
});

/**
 * **The arcs are the palette's slots, in order, and each one is separated from
 * its neighbour.** The 2px of surface between fills is the secondary encoding
 * the method requires; without it two adjacent hues that a colour-blind reader
 * cannot tell apart become one arc.
 */
test("the ring's slices take the categorical slots in fixed order", async ({ page }) => {
  await chartOf(page, [{ name: "status" }], STATUS);

  const arcs = page.locator("#chart-pane .chart-arc");
  await expect(arcs).toHaveCount(3);
  expect(await arcs.evaluateAll((a) => a.map((n) => n.getAttribute("class")))).toEqual([
    "chart-arc cat-1",
    "chart-arc cat-2",
    "chart-arc cat-3",
  ]);

  // Three distinct strokes, resolved from the tokens rather than asserted as
  // hex: the themes carry different values for the same slots.
  const strokes = await arcs.evaluateAll((a) => a.map((n) => getComputedStyle(n).stroke));
  expect(new Set(strokes).size, "two slices were drawn in the same colour").toBe(3);

  // Each slice is shorter than its own share by the gap, so no two touch.
  const dashes = await arcs.evaluateAll((a) =>
    a.map((n) => Number(n.getAttribute("stroke-dasharray")?.split(" ")[0] ?? 0)),
  );
  expect(dashes[0]).toBeLessThan(50);
  expect(dashes[0]).toBeGreaterThan(49);
  expect(dashes.reduce((x, y) => x + y, 0)).toBeLessThan(100);
});

/**
 * **Past the palette's eight slots the chart becomes bars, never a ninth hue.**
 *
 * Nine distinct values. A generated ninth colour is indistinguishable from one
 * of the eight under colour blindness, so the form changes instead — bars are
 * the one part-to-whole shape that reads a long tail honestly.
 */
test("more parts than the palette has slots is drawn as bars", async ({ page }) => {
  const rows = Array.from({ length: 9 }, (_, i) =>
    Array.from({ length: i + 1 }, () => [`k${i}`]),
  ).flat();
  await chartOf(page, [{ name: "bucket" }], rows);

  await expect(page.locator("#chart-pane .chart-ring")).toHaveCount(0);
  await expect(page.locator("#chart-pane .chart-row")).toHaveCount(9);
  // One hue, and no row drained: nothing in this chart is "the finding".
  const fills = await page
    .locator("#chart-pane .chart-fill")
    .evaluateAll((f) => f.map((n) => n.className));
  expect(new Set(fills)).toEqual(new Set(["chart-fill tone-mark"]));
});

/**
 * **A numeric column beside the text one stops being a row count and becomes a
 * sum**, which is what anybody writing `SELECT country, total` meant.
 */
test("a numeric column is summed, and the title says so", async ({ page }) => {
  await chartOf(
    page,
    [{ name: "country" }, { name: "total", sqlType: "DECIMAL(12,2)" }],
    [
      ["PT", "10.50"],
      ["PT", "4.50"],
      ["IE", "20"],
      ["IE", null],
    ],
  );

  await expect(page.locator("#chart-pane .chart-title")).toHaveText("Sum of total by country");
  await expect(page.locator("#chart-pane .chart-ring")).toHaveCount(0);
  const names = await page
    .locator("#chart-pane .chart-name")
    .evaluateAll((n) => n.map((e) => e.textContent));
  const values = await page
    .locator("#chart-pane .chart-val")
    .evaluateAll((n) => n.map((e) => e.textContent));
  // IE's NULL contributes nothing but does not remove the group, exactly as
  // `SUM` has it. And a DECIMAL arrives as a string: parsed, not skipped.
  expect(names).toEqual(["IE", "PT"]);
  expect(values).toEqual(["20", "15"]);
});

/**
 * **A temporal column is time order, not size order — and it is bucketed.**
 *
 * `created_at` down a table of orders is distinct in nearly every row, so a
 * chart of it value by value draws one bar per row and says nothing. The day is
 * the bucket, and the bars stay chronological even though the middle day is the
 * biggest: a time axis that reordered itself by size would not be a time axis.
 */
test("a timestamp column is bucketed by day and kept in time order", async ({ page }) => {
  await chartOf(
    page,
    [
      { name: "placed_at", sqlType: "DATETIME" },
      { name: "units", sqlType: "INT" },
    ],
    [
      ["2026-03-04 09:12:41", 3],
      ["2026-03-04 17:55:02", 4],
      ["2026-03-05 08:01:00", 20],
      ["2026-03-06 23:59:59", 5],
    ],
  );

  await expect(page.locator("#chart-pane .chart-title")).toHaveText("Sum of units by placed_at");
  const names = await page
    .locator("#chart-pane .chart-name")
    .evaluateAll((n) => n.map((e) => e.textContent));
  const values = await page
    .locator("#chart-pane .chart-val")
    .evaluateAll((n) => n.map((e) => e.textContent));
  expect(names).toEqual(["2026-03-04", "2026-03-05", "2026-03-06"]);
  expect(values).toEqual(["7", "20", "5"]);
});

/**
 * And a result that turns out to span one day keeps its timestamps, because
 * there the detail is the shape rather than noise around it.
 */
test("a result inside one day is charted by its timestamps", async ({ page }) => {
  await chartOf(
    page,
    [
      { name: "placed_at", sqlType: "DATETIME" },
      { name: "units", sqlType: "INT" },
    ],
    [
      ["2026-03-04 09:12:41", 3],
      ["2026-03-04 17:55:02", 4],
    ],
  );
  const names = await page
    .locator("#chart-pane .chart-name")
    .evaluateAll((n) => n.map((e) => e.textContent));
  expect(names).toEqual(["2026-03-04 09:12:41", "2026-03-04 17:55:02"]);
});

/**
 * **A result with nothing to group by says which part is missing.**
 *
 * An empty panel would leave somebody guessing whether the view is broken. The
 * way back to the numbers is on the same screen, because the chart is a reading
 * of a table and the table is the thing they came from.
 */
test("a result of only numbers says why it cannot be charted", async ({ page }) => {
  await chartOf(
    page,
    [
      { name: "a", sqlType: "INT" },
      { name: "b", sqlType: "INT" },
    ],
    [
      [1, 2],
      [3, 4],
    ],
  );

  await expect(page.locator("#chart-pane .empty")).toContainText("all numbers");
  await expect(page.locator("#chart-pane .chart-ring")).toHaveCount(0);

  await page.locator("#chart-pane button", { hasText: "Show the rows" }).click();
  await expect(page.locator("#grid")).toBeVisible();
  await expect(page.locator("#res-view-results")).toHaveAttribute("aria-pressed", "true");
});

/**
 * **A chart of a truncated result says it is a chart of a sample.**
 *
 * This is the one that would otherwise be a lie: a run carries an auto-LIMIT,
 * so a donut over the first page of a large table looks exactly like a donut
 * over the whole of it.
 */
test("a truncated result is charted with a warning that it is a sample", async ({ page }) => {
  await chartOf(page, [{ name: "status" }], STATUS, { truncated: true });
  await expect(page.locator("#chart-pane .chart-note")).toContainText(
    "not of the whole table",
  );
});

/** The view switch marks Chart, and the other three surfaces go away. */
test("the chart view is one of the four", async ({ page }) => {
  await chartOf(page, [{ name: "status" }], STATUS);
  await expect(page.locator("#res-view-chart")).toHaveAttribute("aria-pressed", "true");
  await expect(page.locator("#res-view-results")).toHaveAttribute("aria-pressed", "false");
  await expect(page.locator("#sequence-pane")).toBeHidden();
  await expect(page.locator("#diagnosis-pane")).toBeHidden();
  await expect(page.locator("#grid")).toBeHidden();
});

/**
 * **The result-set strip stays up in Chart, and it still chooses.**
 *
 * Which table you are charting and which view you are in are different
 * questions. A script that returned two tables can be charted one at a time
 * without going back to Results to pick — and the picture follows the strip,
 * which is the thing that would silently go stale if the chart read the tab's
 * remembered index instead of the one the grid clamped it to.
 *
 * (One result set draws no strip at all — the grid's own rule since Stage 29.1,
 * because tabs over a single table are noise. Hence two here.)
 */
test("the strip stays above the chart and picks which result it draws", async ({ page }) => {
  const first = rowsResult([{ name: "status" }], STATUS);
  const second = rowsResult([{ name: "country" }], [["PT"], ["PT"], ["IE"]], {
    sql: "SELECT country FROM t",
    start: 40,
  });
  await connect(page, {
    statement_at_cursor: () => ({ sql: "SELECT 1", start: 0 }),
    run_script: () => ({
      ...first,
      statements: [...first.statements, ...second.statements],
    }),
  });
  await page.locator(".cm-content").click();
  await page.keyboard.type("SELECT 1");
  await page.keyboard.press("Control+Enter");
  await expect(page.locator("#grid tbody tr")).not.toHaveCount(0);

  await page.click("#res-view-chart");
  await expect(page.locator("#tabs")).toBeVisible();
  const tabs = page.locator("#tabs .tab");
  await expect(tabs).toHaveCount(2);

  // The last result set is the one selected on arrival, as in Results.
  await expect(page.locator("#chart-pane .chart-title")).toHaveText("Rows by country");
  await tabs.first().click();
  await expect(page.locator("#chart-pane .chart-title")).toHaveText("Rows by status");
  await expect(page.locator("#chart-pane .chart-ring-total")).toHaveText("100");
});

/**
 * **Charting asks the server nothing.** Everything here is arithmetic over rows
 * already in the tab, which is why a result whose connection has gone away
 * still charts — and why E7's grouped re-run had to be a separate thing.
 */
test("switching to the chart runs no query", async ({ page }) => {
  await chartOf(page, [{ name: "status" }], STATUS);
  // Counted per command rather than in total: the editor's debounced `lint_sql`
  // lands whenever it lands and has nothing to do with the view switch.
  const asked = async () => {
    const cmds = (await calls(page)).map((c) => c.cmd);
    return ["run_script", "statement_at_cursor", "tab_status"].map(
      (want) => `${want}=${cmds.filter((c) => c === want).length}`,
    );
  };
  const before = await asked();
  await page.click("#res-view-results");
  await page.click("#res-view-chart");
  expect(await asked(), "the chart view asked the server for something").toEqual(before);
});

/**
 * **The same three charts, on Elasticsearch.**
 *
 * Nothing in the Chart view asks the server anything, so what could break on a
 * second engine is the *type names*: `coltype.ts` reads the type as the server
 * spells it, and Elasticsearch spells its own — `keyword` where MySQL says
 * `VARCHAR`, `long` where it says `BIGINT`, `datetime` where it says
 * `DATETIME`. A family table that only knew MySQL's vocabulary would quietly
 * decide an index has no column to group by.
 *
 * These are the names Elasticsearch's SQL API puts in `columns[].type`, which
 * is where `httpsql.rs` reads them from.
 */
test.describe("on Elasticsearch", () => {
  test("a keyword column is charted as a donut", async ({ page }) => {
    await chartOf(page, [{ name: "shipment_status", sqlType: "keyword" }], STATUS, {
      elastic: true,
    });
    await expect(page.locator("#chart-pane .chart-title")).toHaveText(
      "Rows by shipment_status",
    );
    await expect(page.locator("#chart-pane .chart-ring-total")).toHaveText("100");
    expect(await legend(page)).toEqual([
      { name: "open", value: "50", share: "50%" },
      { name: "closed", value: "30", share: "30%" },
      { name: "pending", value: "20", share: "20%" },
    ]);
  });

  test("a long column is summed, not treated as a label", async ({ page }) => {
    await chartOf(
      page,
      [
        { name: "region", sqlType: "keyword" },
        { name: "units", sqlType: "long" },
      ],
      [
        ["emea", 40],
        ["emea", 2],
        ["apac", 7],
      ],
      { elastic: true },
    );
    await expect(page.locator("#chart-pane .chart-title")).toHaveText("Sum of units by region");
    const values = await page
      .locator("#chart-pane .chart-val")
      .evaluateAll((n) => n.map((e) => e.textContent));
    expect(values).toEqual(["42", "7"]);
  });

  test("a datetime column is bucketed by day, as on MySQL", async ({ page }) => {
    await chartOf(
      page,
      [
        { name: "@timestamp", sqlType: "datetime" },
        { name: "bytes", sqlType: "long" },
      ],
      [
        ["2026-03-04 09:12:41", 3],
        ["2026-03-04 17:55:02", 4],
        ["2026-03-05 08:01:00", 20],
      ],
      { elastic: true },
    );
    const names = await page
      .locator("#chart-pane .chart-name")
      .evaluateAll((n) => n.map((e) => e.textContent));
    expect(names).toEqual(["2026-03-04", "2026-03-05"]);
  });

  test("a text column still names the parts", async ({ page }) => {
    await chartOf(page, [{ name: "level", sqlType: "text" }], [["warn"], ["warn"], ["info"]], {
      elastic: true,
    });
    await expect(page.locator("#chart-pane .chart-ring")).toBeVisible();
    await expect(page.locator("#chart-pane .chart-title")).toHaveText("Rows by level");
  });

  test("a boolean column names the parts too", async ({ page }) => {
    await chartOf(
      page,
      [{ name: "acknowledged", sqlType: "boolean" }],
      [[true], [true], [false]],
      { elastic: true },
    );
    await expect(page.locator("#chart-pane .chart-title")).toHaveText("Rows by acknowledged");
    expect(await legend(page)).toEqual([
      { name: "1", value: "2", share: "67%" },
      { name: "0", value: "1", share: "33%" },
    ]);
  });
});

// ------------------------------------------------------ the source strip (E7)

/**
 * Stage 40 §4.4, the second half: the strip that configures the chart, and the
 * one control in it that costs a query.
 *
 * The thing worth guarding hardest is the **gate**. A grouped re-run wraps the
 * user's statement in a derived table, and Elasticsearch SQL cannot read from
 * one when the enclosing query aggregates it — so on that engine the control
 * must be absent rather than present and refused by the server. A capability,
 * never a check on the engine's name.
 */

const SALES: unknown[][] = [
  ["PT", "10.00"],
  ["PT", "20.00"],
  ["IE", "6.00"],
];
const SALES_COLS = [{ name: "country" }, { name: "amount", sqlType: "DECIMAL(12,2)" }];

test("Group by and Measure redraw the rows in hand, without asking the server", async ({
  page,
}) => {
  await chartOf(page, SALES_COLS, SALES);
  const before = (await calls(page)).filter((c) => c.cmd === "run_script").length;

  // Count, rather than the sum the column types picked on their own.
  await page.selectOption("#chart-source .chart-measure", "count");
  await expect(page.locator("#chart-pane .chart-title")).toHaveText("Rows by country");
  // Two groups and a count: a donut, because a count divides a whole into parts.
  await expect(page.locator("#chart-pane .chart-ring")).toBeVisible();
  expect(await legend(page)).toEqual([
    { name: "PT", value: "2", share: "67%" },
    { name: "IE", value: "1", share: "33%" },
  ]);

  // An average is never part of a whole, so it is never a ring.
  await page.selectOption("#chart-source .chart-measure", "avg:amount");
  await expect(page.locator("#chart-pane .chart-title")).toHaveText("Average amount by country");
  await expect(page.locator("#chart-pane .chart-ring")).toHaveCount(0);
  const values = await page
    .locator("#chart-pane .chart-val")
    .evaluateAll((n) => n.map((e) => e.textContent));
  // 30/2 and 6/1 — the mean of the rows in the group, not the sum.
  expect(values).toEqual(["15", "6"]);

  expect(
    (await calls(page)).filter((c) => c.cmd === "run_script").length,
    "changing the chart's controls ran a query",
  ).toBe(before);
});

/**
 * **The statement is shown before it runs, and Cancel sends nothing.**
 *
 * This is the only place in the app where SQL nobody typed goes to a server,
 * so the rule `showGenerated` obeys for a `DROP` applies here too.
 */
test("asking the server shows the statement first, and Cancel sends nothing", async ({ page }) => {
  await chartOf(page, SALES_COLS, SALES);
  const before = (await calls(page)).filter((c) => c.cmd === "run_script").length;

  await page.click("#chart-src-server");
  const sql = page.locator("dialog.ask .chart-sql");
  await expect(sql).toBeVisible();
  const text = (await sql.textContent()) ?? "";
  // The user's own statement, wrapped — not parsed and not rewritten.
  expect(text).toContain("FROM (\nSELECT 1\n) AS `chart_source`");
  expect(text).toContain("SELECT `country`, SUM(`amount`)");
  expect(text).toContain("GROUP BY 1");
  // One more than the cap it asks for, which is how "there were more" is known.
  expect(text).toContain("LIMIT 51");

  await page.locator("dialog.ask menu button", { hasText: "Cancel" }).click();
  await expect(page.locator("dialog.ask")).toHaveCount(0);
  expect(
    (await calls(page)).filter((c) => c.cmd === "run_script").length,
    "Cancel ran the statement anyway",
  ).toBe(before);
  await expect(page.locator("#chart-src-rows")).toHaveAttribute("aria-pressed", "true");
});

/**
 * **A grouped answer is charted, and it does not replace the grid.**
 *
 * It is the Chart view's own question, kept beside the result exactly as Stage
 * 35 keeps a diagnosis — putting it in `tab.result` would swap the table out
 * from under somebody who only wanted to look at a picture.
 */
test("a grouped answer is charted and the result itself is untouched", async ({ page }) => {
  await connect(page, {
    statement_at_cursor: () => ({ sql: "SELECT country, amount FROM sales", start: 0 }),
    run_script: (args: Record<string, unknown>) =>
      String(args.sql).includes("chart_source")
        ? rowsResult([{ name: "country" }, { name: "n", sqlType: "INT" }], [
            ["PT", 900],
            ["IE", 100],
          ])
        : rowsResult(SALES_COLS, SALES, { truncated: true }),
  });
  await page.locator(".cm-content").click();
  await page.keyboard.type("SELECT 1");
  await page.keyboard.press("Control+Enter");
  await expect(page.locator("#grid tbody tr[data-row]")).toHaveCount(3);
  await page.click("#res-view-chart");

  await page.selectOption("#chart-source .chart-measure", "count");
  await page.click("#chart-src-server");
  await page.locator("dialog.ask menu button", { hasText: /^Run$/ }).click();

  await expect(page.locator("#chart-src-server")).toHaveAttribute("aria-pressed", "true");
  // The server's numbers, not the three rows in hand.
  expect(await legend(page)).toEqual([
    { name: "PT", value: "900", share: "90%" },
    { name: "IE", value: "100", share: "10%" },
  ]);
  // And it says what it sent.
  await expect(page.locator("#chart-source .chart-ran")).toContainText("chart_source");
  // The sample warning is gone, because this is no longer a chart of a sample.
  await expect(page.locator("#chart-pane .chart-note")).toHaveCount(0);

  // The grid still holds the user's own three rows.
  await page.click("#res-view-results");
  await expect(page.locator("#grid tbody tr[data-row]")).toHaveCount(3);

  // And "These rows" goes back without asking anything.
  await page.click("#res-view-chart");
  const ran = (await calls(page)).filter((c) => c.cmd === "run_script").length;
  await page.click("#chart-src-rows");
  await expect(page.locator("#chart-src-rows")).toHaveAttribute("aria-pressed", "true");
  expect(await legend(page)).toEqual([
    { name: "PT", value: "2", share: "67%" },
    { name: "IE", value: "1", share: "33%" },
  ]);
  expect((await calls(page)).filter((c) => c.cmd === "run_script").length).toBe(ran);
});

/**
 * **Elasticsearch gets the chart and not the re-run, and is told why.**
 *
 * Its own SQL limitations page supports a sub-select only where it flattens
 * into one `SELECT`; an outer `GROUP BY` is the case it names as unsupported.
 * So the control is absent rather than present and refused — the Stage 11 rule,
 * read from `derivedTables` and never from the engine's name.
 */
test("Elasticsearch charts the rows but is not offered the grouped re-run", async ({ page }) => {
  await chartOf(page, [{ name: "level", sqlType: "keyword" }], [["warn"], ["warn"], ["info"]], {
    elastic: true,
  });

  // The chart is there.
  await expect(page.locator("#chart-pane .chart-ring")).toBeVisible();
  // So are the controls that cost nothing.
  await expect(page.locator("#chart-source .chart-by")).toBeVisible();
  await expect(page.locator("#chart-source .chart-measure")).toBeVisible();
  // The one that would ask the server is not.
  await expect(page.locator("#chart-src-server")).toHaveCount(0);
  // The sentence says what the *feature* needs, and does not name the engine:
  // the gate is a capability, so a message about "Elasticsearch" would be a
  // claim that goes stale the moment a third engine arrives.
  await expect(page.locator("#chart-source .chart-src-no")).toContainText(
    "This engine cannot group a result after the fact",
  );
  await expect(page.locator("#chart-source .chart-src-no")).not.toContainText("lasticsearch");
});

/** And MySQL, the same fixture, does get it — so the gate is the capability. */
test("MySQL is offered the grouped re-run on the same result", async ({ page }) => {
  await chartOf(page, [{ name: "level" }], [["warn"], ["warn"], ["info"]]);
  await expect(page.locator("#chart-src-server")).toBeVisible();
  await expect(page.locator("#chart-source .chart-src-no")).toHaveCount(0);
});

/**
 * **A statement the app wrote is in the log like any other.**
 *
 * The grouped re-run is the first SQL this app sends that nobody typed. A log
 * that showed only the statements somebody typed would be a log you cannot
 * trust to be complete, which is the one thing Sequence is for — and clicking
 * the row has to say what the statement is rather than hunt the buffer for it
 * and report it missing.
 */
test("the grouped re-run is logged in Sequence, and says it was generated", async ({ page }) => {
  await connect(page, {
    statement_at_cursor: () => ({ sql: "SELECT country, amount FROM sales", start: 0 }),
    run_script: (args: Record<string, unknown>) =>
      String(args.sql).includes("chart_source")
        ? // Echoing the statement back, which is what the backend does: the
          // log reads `statements[].sql`, so a fixture that returned a
          // different one would be testing the fixture.
          rowsResult([{ name: "country" }, { name: "n", sqlType: "INT" }], [["PT", 9]], {
            sql: String(args.sql),
          })
        : rowsResult(SALES_COLS, SALES),
  });
  await page.locator(".cm-content").click();
  await page.keyboard.type("SELECT 1");
  await page.keyboard.press("Control+Enter");
  await expect(page.locator("#grid tbody tr[data-row]")).toHaveCount(3);

  await page.click("#res-view-chart");
  await page.click("#chart-src-server");
  await page.locator("dialog.ask menu button", { hasText: /^Run$/ }).click();
  await expect(page.locator("#chart-source .chart-ran")).toContainText("chart_source");

  await page.click("#res-view-sequence");
  // Newest first: the grouping heads the log, above the run that produced the
  // result it was derived from.
  await expect(page.locator("#sequence .seq-run").first()).toContainText("Chart grouping");
  const row = page.locator("#sequence .seq-row").first();
  await expect(row).toContainText("chart_source");

  // Double-clicking it says what it is. It was never in the buffer, so "no
  // longer in this tab" would send somebody through their own undo history
  // looking for a statement they never wrote.
  await row.dblclick();
  await expect(page.locator("#result-note")).toContainText("was never in this tab");
});

// ------------------------------------------------------------- pinned charts

/**
 * Stage 40.1: a chart kept on screen while the next one is built.
 *
 * The requirement that shapes all of this: **changing the query must not
 * change a pinned chart.** The second chart in a comparison is nearly always
 * the first query with something altered, so a pin that followed the tab's
 * result would vanish at the exact moment it was wanted.
 */

const pins = (page: Page) => page.locator("#chart-pins .chart-pin");
const pinTitles = (page: Page) =>
  page.locator("#chart-pins .chart-pin .chart-title").evaluateAll((n) =>
    n.map((e) => e.textContent),
  );

test("a pinned chart survives a new query, and the two can be compared", async ({ page }) => {
  let which = "status";
  await connect(page, {
    statement_at_cursor: () => ({ sql: `SELECT ${which} FROM orders`, start: 0 }),
    // Echoing the statement back, which is what the backend does — the pin
    // records `statements[].sql`, so a fixture that answered with something
    // else would be testing the fixture.
    run_script: (args: Record<string, unknown>) =>
      which === "status"
        ? rowsResult([{ name: "status" }], STATUS, { sql: String(args.sql) })
        : rowsResult([{ name: "region" }], [["emea"], ["emea"], ["apac"]], {
            sql: String(args.sql),
          }),
  });
  await page.locator(".cm-content").click();
  await page.keyboard.type("SELECT 1");
  await page.keyboard.press("Control+Enter");
  await page.click("#res-view-chart");
  await expect(page.locator("#chart-live .chart-title")).toHaveText("Rows by status");

  await page.locator("#chart-live .chart-pin-btn").click();
  await expect(pins(page)).toHaveCount(1);
  expect(await pinTitles(page)).toEqual(["Rows by status"]);
  // **Pinning does not leave the same chart on screen twice.** The live slot
  // empties, because a pin *is* this chart — what changed is its buttons.
  await expect(page.locator("#chart-live")).toBeHidden();
  await expect(page.locator("#chart-live .chart-title")).toHaveCount(0);
  // The statement that produced it is on the card: two pins of the same shape
  // from different queries carry the same title, so this is what tells them
  // apart.
  await expect(pins(page).first().locator(".chart-pin-sql")).toContainText(
    "SELECT status FROM orders",
  );

  // Now the other query, in the same tab. This is the gesture the whole
  // feature exists for.
  which = "region";
  await page.locator(".cm-content").click();
  await page.keyboard.press("Control+Enter");
  await page.click("#res-view-chart");
  await expect(page.locator("#chart-live .chart-title")).toHaveText("Rows by region");

  // The pin is untouched — still the old question, still the old numbers.
  await expect(pins(page)).toHaveCount(1);
  expect(await pinTitles(page)).toEqual(["Rows by status"]);
  await expect(pins(page).first().locator(".chart-ring-total")).toHaveText("100");
});

/**
 * **Changing the measure is what puts a new chart on top of a kept one.**
 *
 * Pinning alone cannot, because a pin is the chart that was there — asking for
 * something else is what makes a second chart exist to compare.
 */
test("a new measure draws a new chart above the pinned one", async ({ page }) => {
  await chartOf(page, [{ name: "status" }, { name: "cost", sqlType: "INT" }], [
    ["open", 10],
    ["open", 4],
    ["closed", 6],
  ]);
  // The types chose the sum; pin that.
  await expect(page.locator("#chart-live .chart-title")).toHaveText("Sum of cost by status");
  await page.locator("#chart-live .chart-pin-btn").click();
  await expect(page.locator("#chart-live")).toBeHidden();
  await expect(pins(page)).toHaveCount(1);

  // Asking a different question brings the live chart back, above the pin.
  await page.selectOption("#chart-source .chart-measure", "count");
  await expect(page.locator("#chart-live")).toBeVisible();
  await expect(page.locator("#chart-live .chart-title")).toHaveText("Rows by status");
  expect(await pinTitles(page)).toEqual(["Sum of cost by status"]);

  const live = (await page.locator("#chart-live").boundingBox())!;
  const first = (await pins(page).first().boundingBox())!;
  expect(first.y, "the kept chart is not under the live one").toBeGreaterThan(live.y);

  // Pin the second one too: now there are two kept charts and no live one.
  await page.locator("#chart-live .chart-pin-btn").click();
  await expect(pins(page)).toHaveCount(2);
  expect(await pinTitles(page)).toEqual(["Rows by status", "Sum of cost by status"]);
  await expect(page.locator("#chart-live")).toBeHidden();

  // Removing the pin that stands in for the live chart gives it back rather
  // than leaving the view empty.
  await pins(page).first().locator("button", { hasText: "Remove" }).click();
  await expect(pins(page)).toHaveCount(1);
  await expect(page.locator("#chart-live")).toBeVisible();
  await expect(page.locator("#chart-live .chart-title")).toHaveText("Rows by status");
});

/**
 * **A refresh re-runs the pin's own statement and keeps the pin's own chart.**
 *
 * The group-by and measure belong to the pin, not to the strip — otherwise a
 * refresh would be a new chart wearing an old one's place.
 */
test("refreshing a pin re-runs its statement and updates only its numbers", async ({ page }) => {
  let total = 3;
  await connect(page, {
    statement_at_cursor: () => ({ sql: "SELECT status FROM orders", start: 0 }),
    run_script: () =>
      rowsResult(
        [{ name: "status" }],
        Array.from({ length: total }, (_, i) => [i === 0 ? "open" : "closed"]),
      ),
  });
  await page.locator(".cm-content").click();
  await page.keyboard.type("SELECT 1");
  await page.keyboard.press("Control+Enter");
  await page.click("#res-view-chart");
  await page.locator("#chart-live .chart-pin-btn").click();
  await expect(pins(page).first().locator(".chart-ring-total")).toHaveText("3");

  // The table moved on underneath it.
  total = 11;
  await pins(page).first().locator("button", { hasText: "Refresh" }).click();
  await expect(pins(page).first().locator(".chart-ring-total")).toHaveText("11");
  // Same chart, same question — only the numbers changed.
  expect(await pinTitles(page)).toEqual(["Rows by status"]);
  // And it is logged, because a statement went to the server.
  await page.click("#res-view-sequence");
  await expect(page.locator("#sequence .seq-run").first()).toContainText("Chart refresh");
});

/** A refresh that no longer answers the question says so and keeps the chart. */
test("a pin whose columns moved says so rather than emptying", async ({ page }) => {
  let good = true;
  await connect(page, {
    statement_at_cursor: () => ({ sql: "SELECT status FROM orders", start: 0 }),
    run_script: () =>
      good
        ? rowsResult([{ name: "status" }], STATUS)
        : rowsResult([{ name: "n", sqlType: "INT" }], [[1], [2]]),
  });
  await page.locator(".cm-content").click();
  await page.keyboard.type("SELECT 1");
  await page.keyboard.press("Control+Enter");
  await page.click("#res-view-chart");
  await page.locator("#chart-live .chart-pin-btn").click();

  good = false;
  await pins(page).first().locator("button", { hasText: "Refresh" }).click();
  await expect(pins(page).first().locator(".chart-pin-error")).toContainText("all numbers");
  // The chart it had is still there: a pin that silently emptied would be
  // worse than one that says its query stopped answering the same question.
  await expect(pins(page).first().locator(".chart-ring-total")).toHaveText("100");
});

/**
 * **Stage 38 D5: an icon on every control, and `Show labels` hides the name.**
 *
 * These three were built as bare text, which breaks the rule two ways — the
 * preference cannot reach a word that is not a `.btn-label`, and with labels
 * off they would have been three empty boxes. Guarded here because the rule
 * lives in a stage doc and a new button is exactly where it gets forgotten.
 */
test("the chart's controls carry a glyph and a hideable word", async ({ page }) => {
  await chartOf(page, [{ name: "status" }, { name: "cost", sqlType: "INT" }], [
    ["open", 10],
    ["closed", 6],
  ]);
  await page.locator("#chart-live .chart-pin-btn").click();
  // Back to a live chart beside the pinned one, so all three controls exist.
  await page.selectOption("#chart-source .chart-measure", "count");

  const controls = page.locator(
    "#chart-live .chart-pin-btn, #chart-pins .chart-pin .chart-head button",
  );
  await expect(controls).toHaveCount(3);
  for (let i = 0; i < 3; i++) {
    const b = controls.nth(i);
    await expect(b.locator("svg")).toHaveCount(1);
    await expect(b.locator(".btn-label")).toHaveCount(1);
    // `.labelled` is what lets the stylesheet tighten exactly the buttons with
    // a word to lose, and nothing else.
    await expect(b).toHaveClass(/labelled/);
  }
  await expect(controls.nth(0)).toContainText("Pin");
  await expect(controls.nth(1)).toContainText("Refresh");
  await expect(controls.nth(2)).toContainText("Remove");

  // With the preference off the word goes and the glyph stays.
  await page.click("#btn-settings");
  await page.uncheck("#set-labels");
  await page.click("#set-close");
  await expect(controls.nth(0).locator("svg")).toBeVisible();
  await expect(controls.nth(0).locator(".btn-label")).toBeHidden();
});

// --------------------------------------------------------- asking for a shape

/**
 * **`Auto` is a heuristic; `Donut` and `Bars` are instructions.**
 *
 * The heuristic guesses what somebody wants to see. A guess is the right
 * default and the wrong law, so it can be overruled — and the two things that
 * overrule the overrule are not taste, which is what these tests pin.
 */
test("asking for a donut gets a donut where the types chose bars", async ({ page }) => {
  await chartOf(page, [{ name: "region" }, { name: "cost", sqlType: "INT" }], [
    ["emea", 40],
    ["emea", 2],
    ["apac", 7],
  ]);
  // The types sum the numeric column, and a sum is drawn as bars.
  await expect(page.locator("#chart-live .chart-title")).toHaveText("Sum of cost by region");
  await expect(page.locator("#chart-live .chart-ring")).toHaveCount(0);
  // The select says which way Auto went, so the question stays askable.
  await expect(page.locator("#chart-source .chart-form")).toHaveValue("auto");
  await expect(page.locator("#chart-source .chart-form option:checked")).toHaveText("Auto (bars)");

  await page.selectOption("#chart-source .chart-form", "donut");
  await expect(page.locator("#chart-live .chart-ring")).toBeVisible();
  // A sum of a column IS part-to-whole, so nothing is refused.
  await expect(page.locator("#chart-live .chart-note")).toHaveCount(0);
  expect(await legend(page)).toEqual([
    { name: "emea", value: "42", share: "86%" },
    { name: "apac", value: "7", share: "14%" },
  ]);

  // And Bars takes it back, on a result the types would have drawn as a ring.
  await page.selectOption("#chart-source .chart-measure", "count");
  await page.selectOption("#chart-source .chart-form", "bars");
  await expect(page.locator("#chart-live .chart-ring")).toHaveCount(0);
  await expect(page.locator("#chart-live .chart-row")).toHaveCount(2);
});

/**
 * **An average is never a ring, however it is asked for.** Averages do not add
 * up to anything, so a ring of them draws a whole that does not exist — and
 * the chart says why rather than quietly drawing something else.
 */
test("a donut of an average is refused, in words", async ({ page }) => {
  await chartOf(page, [{ name: "region" }, { name: "cost", sqlType: "INT" }], [
    ["emea", 40],
    ["emea", 2],
    ["apac", 7],
  ]);
  await page.selectOption("#chart-source .chart-measure", "avg:cost");
  await page.selectOption("#chart-source .chart-form", "donut");

  await expect(page.locator("#chart-live .chart-ring")).toHaveCount(0);
  await expect(page.locator("#chart-live .chart-note")).toContainText(
    "averages do not add up to a whole",
  );
  // The control still says what was asked for: a request that rewrote itself
  // to the answer could not be asked a second time.
  await expect(page.locator("#chart-source .chart-form")).toHaveValue("donut");
});

/** And a ring stops at the palette's slots, for the reason the palette has. */
test("a donut of more parts than there are colours is refused", async ({ page }) => {
  const rows = Array.from({ length: 9 }, (_, i) =>
    Array.from({ length: i + 1 }, () => [`k${i}`]),
  ).flat();
  await chartOf(page, [{ name: "bucket" }], rows);
  await page.selectOption("#chart-source .chart-form", "donut");

  await expect(page.locator("#chart-live .chart-ring")).toHaveCount(0);
  await expect(page.locator("#chart-live .chart-note")).toContainText("stops at 8 parts");
  // Refused means bars, and bars hold more groups than a ring would have.
  await expect(page.locator("#chart-live .chart-row")).toHaveCount(9);
});

/** A pin keeps the shape that was asked for, not the one that came out. */
test("a pinned chart refreshes into the shape it was asked for", async ({ page }) => {
  let rows: unknown[][] = [["a"], ["a"], ["b"]];
  await connect(page, {
    statement_at_cursor: () => ({ sql: "SELECT bucket FROM t", start: 0 }),
    run_script: (args: Record<string, unknown>) =>
      rowsResult([{ name: "bucket" }], rows, { sql: String(args.sql) }),
  });
  await page.locator(".cm-content").click();
  await page.keyboard.type("SELECT 1");
  await page.keyboard.press("Control+Enter");
  await page.click("#res-view-chart");
  await page.selectOption("#chart-source .chart-form", "bars");
  await page.locator("#chart-live .chart-pin-btn").click();
  await expect(pins(page).first().locator(".chart-row")).toHaveCount(2);

  // More data, same request: still bars, because Bars is what it was told.
  rows = [["a"], ["b"], ["c"], ["d"]];
  await pins(page).first().locator("button", { hasText: "Refresh" }).click();
  await expect(pins(page).first().locator(".chart-row")).toHaveCount(4);
  await expect(pins(page).first().locator(".chart-ring")).toHaveCount(0);
});
