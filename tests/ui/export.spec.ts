import { expect, test, type Page } from "@playwright/test";
import { CONN_INFO, READ_ONLY_CAPS, calls, connect, openDatabase, rowsResult } from "./harness";

test.beforeEach(async ({ page }) => {
  page.on("pageerror", (e) => {
    throw new Error(`uncaught page error: ${e.message}`);
  });
});

const OUTCOME = {
  path: "/tmp/out.csv",
  rowsWritten: 2,
  truncatedSource: false,
  bytesWritten: 2048,
  warnings: [] as string[],
};

/** Connect, run something, and land with a grid full of rows. */
async function withRows(page: Page, result: unknown, extra = {}) {
  await connect(page, {
    run_script: () => result,
    export_csv: () => OUTCOME,
    export_inserts: () => OUTCOME,
    export_rerun: () => ({ ...OUTCOME, rowsWritten: 7500 }),
    ...extra,
  });
  await page.click("#btn-run-all");
  await page.locator("table.rs").waitFor();
}

const TWO_ROWS = rowsResult(
  [{ name: "id", sqlType: "INT" }, { name: "email" }],
  [[1, "ada@example.com"], [2, "grace@example.com"]],
);

// --------------------------------------------------------------------- E5

test("E5 — the CSV options reach the backend exactly as set", async ({ page }) => {
  await withRows(page, TWO_ROWS);
  await page.click("#btn-export");
  await expect(page.locator("#export-dialog")).toBeVisible();

  await page.fill("#csv-delim", ";");
  await page.fill("#csv-null", "\\N");
  await page.uncheck("#csv-crlf");
  await page.uncheck("#csv-bom");
  await page.check("#csv-guard");
  await page.click("#export-ok");

  const call = (await calls(page)).find((c) => c.cmd === "export_csv");
  expect(call?.args.options).toEqual({
    delimiter: ";",
    crlf: false,
    bom: false,
    headers: true,
    nullAs: "\\N",
    formulaGuard: true,
  });
  // And the rows that were on screen went with them.
  expect((call?.args.result as { rows: unknown[] }).rows).toHaveLength(2);
  await expect(page.locator("#export-dialog")).toBeHidden();
});

test("E5 — the format switch shows the right options and only those", async ({ page }) => {
  await withRows(page, TWO_ROWS);
  await page.click("#btn-export");

  await expect(page.locator("#export-csv-opts")).toBeVisible();
  await expect(page.locator("#export-sql-opts")).toBeHidden();

  await page.selectOption("#export-format", "inserts");
  await expect(page.locator("#export-csv-opts")).toBeHidden();
  await expect(page.locator("#export-sql-opts")).toBeVisible();
});

// --------------------------------------------------------------------- E6

test("E6 — SQL export sends the table, batch size and CREATE TABLE flag", async ({ page }) => {
  await withRows(page, TWO_ROWS);
  await page.click("#btn-export");
  await page.selectOption("#export-format", "inserts");
  await page.fill("#sql-table", "copy_of_users");
  await page.check("#sql-create");
  await page.fill("#sql-batch", "25");
  await page.click("#export-ok");

  const call = (await calls(page)).find((c) => c.cmd === "export_inserts");
  expect(call?.args.options).toMatchObject({
    table: "copy_of_users",
    createTable: true,
    batchSize: 25,
  });
});

/**
 * The source table decides whether `CREATE TABLE` is the server's exact DDL or a
 * widened guess, so it must only be set where it is actually known.
 */
test("E6 — a browsed table carries its source; an ad-hoc query does not", async ({ page }) => {
  await connect(page, {
    run_script: () => TWO_ROWS,
    export_inserts: () => OUTCOME,
  });

  // An ad-hoc run: no source table.
  await page.click("#btn-run-all");
  await page.locator("table.rs").waitFor();
  await page.click("#btn-export");
  await page.selectOption("#export-format", "inserts");
  await expect(page.locator("#sql-create-note")).toHaveText(/derived from the result columns/);
  await page.click("#export-cancel");

  // Browsed from the tree: the source is known, so the DDL can be exact.
  await openDatabase(page);
  await page.locator('.node.table:has-text("users")').dblclick();
  await page.click("#btn-run-all");
  await page.locator("table.rs").waitFor();
  await page.click("#btn-export");
  await page.selectOption("#export-format", "inserts");
  await expect(page.locator("#sql-create-note")).toHaveText(/server's own CREATE TABLE/);
  await expect(page.locator("#sql-table")).toHaveValue("users");

  await page.check("#sql-create");
  await page.click("#export-ok");
  const call = (await calls(page)).find((c) => c.cmd === "export_inserts");
  // `connectionId` is the profile id, minted in the browser, so only its shape
  // is knowable here. What matters is that db and table are the browsed ones.
  expect(call?.args.source).toMatchObject({ db: "poc", table: "users" });
  expect(typeof (call?.args.source as { connectionId: string }).connectionId).toBe("string");
});

// --------------------------------------------------------------------- E8

test("E8 — a truncated result says so and pre-selects the unbounded re-run", async ({ page }) => {
  await withRows(
    page,
    rowsResult([{ name: "id", sqlType: "INT" }], [[1], [2]], { truncated: true }),
  );
  await page.click("#btn-export");

  await expect(page.locator("#export-scope-note")).toHaveText(/cut off/);
  await expect(page.locator("#export-scope")).toHaveValue("all");
});

test("E8 — the unbounded re-run goes back to the server for every row", async ({ page }) => {
  await withRows(
    page,
    rowsResult([{ name: "id", sqlType: "INT" }], [[1], [2]], {
      truncated: true,
      sql: "SELECT id FROM big",
    }),
  );
  await page.click("#btn-export");
  await page.click("#export-ok");

  const call = (await calls(page)).find((c) => c.cmd === "export_rerun");
  expect(call?.args).toMatchObject({ sql: "SELECT id FROM big", format: "csv" });
  // The note, not the grid: an export must not cost the user their results.
  await expect(page.locator("#result-note")).toContainText(/7500/);
  await expect(page.locator("table.rs")).toBeVisible();
});

/**
 * The re-run returns the query's own columns, so it cannot honour a subset —
 * and it must say why rather than vanishing.
 */
/**
 * **E8 is inverted, and the thing it used to pin was the reported bug.**
 *
 * It asserted that selecting a row disabled the unbounded re-run, "with a
 * reason". The reason was written into the option's own label — text that
 * only exists while the popup is open — and WebKitGTK greys a disabled row
 * so faintly that the option looked ordinary. So the dropdown appeared to
 * refuse a perfectly normal click and never said why.
 *
 * The refusal was also guarding nothing: choosing "every row" calls
 * `export_rerun` with the statement and never reads the selection. The test
 * is inverted rather than deleted, and its second half now proves that.
 */
test("E8 — a selected subset does not take the unbounded re-run away", async ({ page }) => {
  await withRows(page, TWO_ROWS);
  await page.click('tr[data-row="0"] .rownum');
  await page.click("#btn-export");

  const all = page.locator("#export-scope option").nth(1);
  await expect(all).toHaveJSProperty("disabled", false);
  await expect(all).toHaveText("Re-run the query and export every row");
  await expect(page.locator("#export-scope-refusal")).toBeHidden();

  // Still the default, because the selection is what you most likely meant;
  // "every row" is there to be chosen, not forced.
  await expect(page.locator("#export-scope")).toHaveValue("shown");

  // ...and choosing it really does ignore the selection, which is why the
  // refusal was protecting nothing.
  await page.selectOption("#export-scope", "all");
  await page.click("#export-ok");
  const names = (await calls(page)).map((c) => c.cmd);
  expect(names).toContain("export_rerun");
  expect(names).not.toContain("export_csv");
});

test("selecting everything is not a subset, so the re-run stays available", async ({ page }) => {
  await withRows(page, TWO_ROWS);
  await page.locator("#grid").click();
  await page.keyboard.press("Control+a");
  await page.click("#btn-export");
  await expect(page.locator("#export-scope option").nth(1)).not.toHaveAttribute("disabled", "");
});

test("only the selected rows are exported", async ({ page }) => {
  await withRows(
    page,
    rowsResult([{ name: "id", sqlType: "INT" }], [[1], [2], [3]]),
  );
  await page.click('tr[data-row="2"] .rownum');
  await page.click("#btn-export");
  await page.click("#export-ok");

  const call = (await calls(page)).find((c) => c.cmd === "export_csv");
  expect((call?.args.result as { rows: unknown[][] }).rows).toEqual([[3]]);
  // A hand-picked subset was never the whole query, so it is not "truncated".
  expect((call?.args.result as { truncated: boolean }).truncated).toBe(false);
});

// ----------------------------------------------------------- dialog behaviour

/** Cancelling the native save dialog returns null. That is not a failure. */
/**
 * **Three ways out of an export, and the one that worked was the one that
 * forgot to put the button back.**
 *
 * Invisible at the time, because the dialog closes over it. It waited for the
 * *next* export and presented as "stuck on Exporting…" — the button was
 * disabled before the dialog had even been opened again. The cancelled and
 * refused exits both had tests; this one did not, which is why the restore
 * now lives in a `finally` rather than at each exit.
 */
test("a successful export leaves the button ready for the next one", async ({ page }) => {
  await withRows(page, TWO_ROWS);
  await page.click("#btn-export");
  await page.click("#export-ok");
  await expect(page.locator("#export-dialog")).toBeHidden();

  await page.click("#btn-export");
  await expect(page.locator("#export-ok")).toBeEnabled();
  await expect(page.locator("#export-ok")).toHaveText("Export");

  // Not merely enabled: pressing it exports again. A button that looks right
  // and does nothing is the same bug wearing a different face.
  await page.click("#export-ok");
  await expect(page.locator("#export-dialog")).toBeHidden();
  expect((await calls(page)).filter((c) => c.cmd === "export_csv")).toHaveLength(2);
});

test("cancelling the save dialog leaves the export dialog usable", async ({ page }) => {
  await withRows(page, TWO_ROWS, { export_csv: () => null });
  await page.click("#btn-export");
  await page.click("#export-ok");

  await expect(page.locator("#export-dialog")).toBeVisible();
  await expect(page.locator("#export-error")).toBeHidden();
  await expect(page.locator("#export-ok")).toBeEnabled();
  await expect(page.locator("#export-ok")).toHaveText("Export");
});

/** A refusal keeps the values, so it can be corrected rather than re-entered. */
test("a backend refusal is shown in the dialog, which stays open", async ({ page }) => {
  await withRows(page, TWO_ROWS, {
    export_inserts: () => {
      throw new Error("Binary columns cannot be written as literals");
    },
  });
  await page.click("#btn-export");
  await page.selectOption("#export-format", "inserts");
  await page.fill("#sql-table", "keep_me");
  await page.click("#export-ok");

  await expect(page.locator("#export-dialog")).toBeVisible();
  await expect(page.locator("#export-error")).toContainText(/Binary columns/);
  await expect(page.locator("#sql-table")).toHaveValue("keep_me");
});

/**
 * **A sentence needs a row of its own.**
 *
 * The note used to sit between the status chips and the four buttons, which
 * left it a few characters wide. Three things went wrong at once: the chips
 * wrapped into a vertical stack to make room, the bar grew to three times its
 * height, and the message was ellipsised after its first clause — so the
 * warning that the export came from a *truncated* result was present on screen
 * and impossible to read, which is the one part that must not be missed.
 */
test("a long export note is readable, and leaves the status row alone", async ({ page }) => {
  await withRows(page, TWO_ROWS, {
    export_csv: () => ({
      ...OUTCOME,
      rowsWritten: 5000,
      truncatedSource: true,
      path: "/home/someone/Documents/exports/widgets_2026_09_17.csv",
      warnings: ["Two columns had the same name; the second was renamed."],
    }),
  });
  await page.click("#btn-export");
  await page.click("#export-ok");

  const note = page.locator("#result-note");
  await expect(note).toBeVisible();
  // Every part of it, not only the first clause.
  await expect(note).toContainText("widgets_2026_09_17.csv");
  await expect(note).toContainText("already been cut off");
  await expect(note).toContainText("the second was renamed");

  // Nothing is clipped: it wraps rather than ellipsising. This is the
  // assertion that fails if the note is ever put back in the button row.
  const clipped = await note.evaluate(
    (el) => el.scrollWidth > el.clientWidth || el.scrollHeight > el.clientHeight,
  );
  expect(clipped).toBe(false);

  // And the status chips are still side by side on one line.
  const tops = await page
    .locator("#status .chip")
    .evaluateAll((els) => els.map((el) => el.getBoundingClientRect().top));
  expect(tops.length).toBeGreaterThan(1);
  expect(new Set(tops).size).toBe(1);
});

test("warnings from the backend are surfaced, not swallowed", async ({ page }) => {
  await withRows(page, TWO_ROWS, {
    export_csv: () => ({
      ...OUTCOME,
      warnings: ["NULLs were written as empty fields; CSV cannot tell the two apart."],
    }),
  });
  await page.click("#btn-export");
  await page.click("#export-ok");
  await expect(page.locator("#result-note")).toContainText(/CSV cannot tell the two apart/);
});

/**
 * A capability that nobody reads is decoration.
 *
 * `streamingExport` has been on `Capabilities` since Stage 11 and was consulted
 * by nothing, so an Elasticsearch connection — which has no streaming path at
 * all — was offered "re-run and export every row" and sent down a MySQL-only
 * road when it took it.
 */
test("an engine that cannot stream is not offered the unbounded re-run", async ({ page }) => {
  await connect(page, {
    connect: () => ({ ...CONN_INFO, capabilities: READ_ONLY_CAPS }),
    run_script: () => rowsResult([{ name: "a" }], [["1"]], { truncated: true }),
  });
  await page.locator("#editor .cm-content").click();
  await page.keyboard.press("Control+Shift+Enter");
  await page.waitForTimeout(150);

  await page.click("#btn-export");
  // toBeDisabled() does not cover <option>; the property is the fact.
  const all = page.locator("#export-scope option").nth(1);
  await expect(all).toHaveJSProperty("disabled", true);
  // The reason is in the dialog now, not in the option's own label, where
  // it only existed while the popup was open.
  await expect(all).toHaveText("Re-run the query and export every row");
  await expect(page.locator("#export-scope-refusal")).toContainText("cannot stream");
  // And it must not have been *selected* by the truncation branch either.
  await expect(page.locator("#export-scope")).toHaveValue("shown");
});

test("an engine that can stream is still offered it", async ({ page }) => {
  await connect(page, {
    run_script: () => rowsResult([{ name: "a" }], [["1"]], { truncated: true }),
  });
  await page.locator("#editor .cm-content").click();
  await page.keyboard.press("Control+Shift+Enter");
  await page.waitForTimeout(150);

  await page.click("#btn-export");
  const all = page.locator("#export-scope option").nth(1);
  await expect(all).toHaveJSProperty("disabled", false);
  await expect(page.locator("#export-scope")).toHaveValue("all");
});

// ------------------------------------------------- the batch-size default

/**
 * **The default is a measured number, and it is a setting.**
 *
 * Batching barely changes how fast an export runs — the fetch dominates. What
 * it decides is how long the script takes to *load*: on 100,000 rows, 274s at
 * one row per statement against 1.3s at a thousand. The old hard-coded 100 was
 * 3.6× slower to load than it needed to be, for nothing. See
 * `docs/stage-22-schema-export.md` §9.5.
 */
test("the export dialog opens on the batch size from Settings", async ({ page }) => {
  await withRows(page, TWO_ROWS);

  await page.click("#btn-export");
  await expect(page.locator("#sql-batch")).toHaveValue("1000");
  await page.click("#export-cancel");

  await page.click("#btn-settings");
  await page.click("#set-tab-export");
  await page.fill("#set-insert-batch", "2500");
  await page.locator("#set-insert-batch").blur();
  await page.click("#set-close");

  // Seeded every time it opens, not only on the first: changing the default
  // and then exporting has to use the new number.
  await page.click("#btn-export");
  await expect(page.locator("#sql-batch")).toHaveValue("2500");
  await page.selectOption("#export-format", "inserts");
  await page.fill("#sql-table", "t");
  await page.click("#export-ok");

  const call = (await calls(page)).find((c) => c.cmd === "export_inserts");
  expect(call?.args.options).toMatchObject({ batchSize: 2500 });
});

/** And it outlives the window, like every other preference. */
test("the batch size is remembered", async ({ page }) => {
  await withRows(page, TWO_ROWS);
  await page.click("#btn-settings");
  await page.click("#set-tab-export");
  await page.fill("#set-insert-batch", "4000");
  await page.locator("#set-insert-batch").blur();

  await expect
    .poll(async () =>
      (await calls(page))
        .filter((c) => c.cmd === "prefs_save")
        .map((c) => (c.args as { settings: { insertBatch?: number } }).settings.insertBatch)
        .pop(),
    )
    .toBe(4000);
});

/**
 * A statement no server will accept is a failure days later, in another
 * program, far from the field that caused it — so the number is clamped where
 * it is typed rather than where it is used.
 */
test("a batch size beyond what a server will take is clamped", async ({ page }) => {
  await withRows(page, TWO_ROWS);
  await page.click("#btn-settings");
  await page.click("#set-tab-export");
  await page.fill("#set-insert-batch", "999999");
  await page.locator("#set-insert-batch").blur();
  await page.click("#set-close");

  await page.click("#btn-export");
  await expect(page.locator("#sql-batch")).toHaveValue("10000");
});

// ------------------------------------------- the scope control (Stage 34)

/**
 * A refusal that is real is said **outside** the dropdown.
 *
 * An engine that cannot stream a whole result genuinely cannot do this, and
 * that is a different claim from "your selection is in the way". The reason
 * now sits in the dialog where it can be read without opening anything.
 */
test("an engine that cannot stream says so in the dialog, not in the option", async ({ page }) => {
  await withRows(page, TWO_ROWS, {
    connect: () => ({ ...CONN_INFO, capabilities: { ...READ_ONLY_CAPS, streamingExport: false } }),
  });
  await page.click("#btn-export");
  await expect(page.locator("#export-dialog")).toBeVisible();

  await expect(page.locator("#export-scope option[value='all']")).toHaveJSProperty(
    "disabled",
    true,
  );
  const why = page.locator("#export-scope-refusal");
  await expect(why).toBeVisible();
  await expect(why).toContainText("cannot stream");
  await expect(page.locator("#export-scope")).toHaveValue("shown");
});

// --------------------------------------------------- Stage 37: every set

const DEST = { folder: "/tmp/out", names: ["t-1.csv", "t-2.csv", "t-3.csv"], existing: [] as string[] };

function allSetsOutcome(n: number) {
  return {
    folder: "/tmp/out",
    files: Array.from({ length: n }, (_, i) => ({
      label: i + 1,
      name: `t-${i + 1}.csv`,
      rowsWritten: 2,
      truncatedSource: false,
      bytesWritten: 64,
      error: null as string | null,
    })),
    warnings: [] as string[],
  };
}

/** Three statements, all returning rows. */
function threeSets() {
  const a = rowsResult([{ name: "id", sqlType: "INT" }], [[1], [2]], { sql: "SELECT 1" });
  const b = rowsResult([{ name: "n", sqlType: "INT" }], [[7], [8]], { sql: "SELECT 2" });
  const c = rowsResult([{ name: "s" }], [["x"], ["y"]], { sql: "SELECT 3" });
  return { ...a, statements: [...a.statements, ...b.statements, ...c.statements] };
}

/**
 * Two result sets with a statement between them that returned none.
 *
 * The fixture that pins what `label` means: statements 1 and 3 returned rows,
 * so the labels are 1 and 2 — the numbers the strip shows — and not 1 and 3.
 */
function setsAcrossANonResult() {
  const a = rowsResult([{ name: "id", sqlType: "INT" }], [[1]], { sql: "SELECT 1" });
  const b = rowsResult([{ name: "n", sqlType: "INT" }], [[7]], { sql: "SELECT 3" });
  const middle = {
    ...a.statements[0],
    sql: "UPDATE t SET x = 1",
    kind: "modify",
    outcome: { type: "affected", rows: 3 },
  };
  return { ...a, statements: [a.statements[0], middle, b.statements[0]] };
}

async function withSets(page: Page, result: unknown, extra = {}) {
  await withRows(page, result, {
    export_sets_destination: () => DEST,
    export_sets: () => allSetsOutcome(3),
    export_rerun_sets: () => allSetsOutcome(3),
    ...extra,
  });
  await page.click("#btn-export");
  await expect(page.locator("#export-dialog")).toBeVisible();
}

test("S1 — one result set is not offered a choice of sets", async ({ page }) => {
  await withSets(page, TWO_ROWS);
  // A dropdown whose only honest answer is "this one" is furniture.
  await expect(page.locator("#export-sets-row")).toBeHidden();
});

test("S1 — three result sets are, and it opens on just this one", async ({ page }) => {
  await withSets(page, threeSets());
  await expect(page.locator("#export-sets-row")).toBeVisible();
  await expect(page.locator("#export-sets")).toHaveValue("one");
  // Exporting ten files is asked for, never inherited.
  await expect(page.locator("#export-sets option").nth(1)).toHaveText("All 3, one file each");
});

test("S5 — every set goes to one folder, asked for once", async ({ page }) => {
  await withSets(page, threeSets());
  await page.selectOption("#export-sets", "all");
  await page.click("#export-ok");

  const sent = (await calls(page)).filter((c) => c.cmd === "export_sets");
  expect(sent).toHaveLength(1);
  const sets = sent[0].args.sets as Array<{ label: number; result: { rows: unknown[][] } }>;
  expect(sets.map((s) => s.label)).toEqual([1, 2, 3]);
  // Each file gets its own set's rows, not the focused set's three times over.
  expect(sets.map((s) => s.result.rows.length)).toEqual([2, 2, 2]);
  expect(sent[0].args.folder).toBe("/tmp/out");

  // One folder dialog. A second would be the whole complaint, back again.
  expect((await calls(page)).filter((c) => c.cmd === "export_sets_destination")).toHaveLength(1);
  await expect(page.locator("#export-dialog")).toBeHidden();
});

test("S5 — the label is the set's number, not the statement's", async ({ page }) => {
  await withSets(page, setsAcrossANonResult(), { export_sets: () => allSetsOutcome(2) });
  await page.selectOption("#export-sets", "all");
  await page.click("#export-ok");

  const sent = (await calls(page)).filter((c) => c.cmd === "export_sets");
  const labels = (sent[0].args.sets as Array<{ label: number }>).map((s) => s.label);
  // Statements 1 and 3 returned rows. The strip calls them 1 and 2.
  expect(labels).toEqual([1, 2]);

  // And the destination was asked for those same two names, so the folder it
  // checked for clashes is the folder these files land in.
  const dest = (await calls(page)).filter((c) => c.cmd === "export_sets_destination");
  expect(dest[0].args.labels).toEqual([1, 2]);
});

test("S6 — choosing every row says how many statements it will re-run", async ({ page }) => {
  await withSets(page, threeSets());
  await page.selectOption("#export-sets", "all");
  const note = page.locator("#export-sets-note");
  await expect(note).toBeVisible();
  await expect(note).toContainText("3 files");
  await expect(note).not.toContainText("re-run");

  // The cost of the unbounded scope, stated before it is agreed to.
  await page.selectOption("#export-scope", "all");
  await expect(note).toContainText("3 statements will be re-run");

  await page.click("#export-ok");
  const sent = (await calls(page)).filter((c) => c.cmd === "export_rerun_sets");
  expect(sent).toHaveLength(1);
  expect((sent[0].args.statements as Array<{ sql: string }>).map((s) => s.sql)).toEqual([
    "SELECT 1",
    "SELECT 2",
    "SELECT 3",
  ]);
});

test("S7 — files already in the folder are confirmed before anything is written", async ({
  page,
}) => {
  await withSets(page, threeSets(), {
    export_sets_destination: () => ({ ...DEST, existing: ["t-1.csv", "t-3.csv"] }),
  });
  await page.selectOption("#export-sets", "all");
  await page.click("#export-ok");

  const ask = page.locator("dialog.ask");
  await expect(ask).toContainText("Overwrite 2 files?");
  await expect(ask).toContainText("t-1.csv");
  await expect(ask).toContainText("/tmp/out");

  await ask.locator('button:has-text("Cancel")').click();
  // Nothing written, and the export dialog is still there to retry from.
  expect((await calls(page)).some((c) => c.cmd === "export_sets")).toBe(false);
  await expect(page.locator("#export-dialog")).toBeVisible();
});

test("S8 — a set that could not be written is named, and the dialog stays open", async ({
  page,
}) => {
  const partial = allSetsOutcome(3);
  partial.files[1].error = "Permission denied";
  partial.files[1].rowsWritten = 0;
  await withSets(page, threeSets(), { export_sets: () => partial });

  await page.selectOption("#export-sets", "all");
  await page.click("#export-ok");

  // Named, not counted: "1 failed" among ten is not something to act on.
  const err = page.locator("#export-error");
  await expect(err).toBeVisible();
  await expect(err).toContainText("t-2.csv");
  await expect(err).toContainText("Permission denied");
  // Closing over a partial export is how you end up not knowing which is missing.
  await expect(page.locator("#export-dialog")).toBeVisible();
});
