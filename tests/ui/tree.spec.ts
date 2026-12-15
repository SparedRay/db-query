import { expect, test } from "@playwright/test";
import {
  CONN_INFO,
  READ_ONLY_CAPS,
  calls,
  commandNames,
  connect,
  editorText,
  openDatabase,
  openGroup,
} from "./harness";

test.beforeEach(async ({ page }) => {
  page.on("pageerror", (e) => {
    throw new Error(`uncaught page error: ${e.message}`);
  });
});

/**
 * The rule the whole of Stage 3 was built on: **nothing generated is ever
 * executed.** Half of what these menus produce is `DROP`, so this is asserted
 * after every single action rather than once.
 */
async function assertNothingRan(page: import("@playwright/test").Page) {
  expect(await commandNames(page)).not.toContain("run_script");
}

// --------------------------------------------------------------------- E3

test("E3 — tables, views, procedures and functions are separate groups", async ({ page }) => {
  await connect(page);
  await openDatabase(page);

  // Counted, so the separation is legible without expanding anything.
  await expect(page.locator(".node.group")).toHaveText([
    /Tables \(3\)/,
    /Views \(1\)/,
    /Procedures \(2\)/,
    /Functions \(1\)/,
  ]);
});

test("E3 — tables open by default; the common case costs no extra click", async ({ page }) => {
  await connect(page);
  await openDatabase(page);
  await expect(page.locator('.node.table:has-text("users")')).toBeVisible();
  // A view lives in its own group and is not shown until that group is opened.
  await expect(page.locator('.node.table:has-text("user_totals")')).toBeHidden();
});

test("E3 — a function shows its return type, a procedure does not", async ({ page }) => {
  await connect(page);
  await openDatabase(page);
  await openGroup(page, "Functions");
  await expect(page.locator('.node.routine:has-text("order_count") .meta')).toHaveText("(uid) → int");

  await openGroup(page, "Procedures");
  await expect(page.locator('.node.routine:has-text("top_spenders") .meta')).toHaveText(
    "(min_total, max_rows)",
  );
  // A no-argument routine must render empty parentheses, not a stray comma.
  await expect(page.locator('.node.routine:has-text("ping_poc") .meta')).toHaveText("()");
});

test("an empty group is not rendered at all", async ({ page }) => {
  await connect(page, { list_routines: () => [] });
  await openDatabase(page);
  await expect(page.locator('.node.group:has-text("Procedures")')).toHaveCount(0);
  await expect(page.locator('.node.group:has-text("Functions")')).toHaveCount(0);
});

/** An old server or a restricted account must not take the tables down with it. */
test("a server that will not list routines still shows its tables", async ({ page }) => {
  await connect(page, {
    list_routines: () => {
      throw new Error("command list_routines not allowed");
    },
  });
  await openDatabase(page);
  await expect(page.locator('.node.group:has-text("Tables")')).toBeVisible();
  await expect(page.locator('.node.table:has-text("users")')).toBeVisible();
});

// --------------------------------------------------------------------- E1

test("E1 — double-clicking a table opens a new tab with SELECT, and runs nothing", async ({ page }) => {
  await connect(page);
  await openDatabase(page);

  const before = await page.locator("#script-tabs .stab").count();
  await page.locator('.node.table:has-text("users")').dblclick();

  await expect(page.locator("#script-tabs .stab")).toHaveCount(before + 1);
  await expect(page.locator("#script-tabs .stab.active")).toHaveText(/users/);
  expect(await editorText(page)).toContain("SELECT *");
  expect(await editorText(page)).toContain("`poc`.`users`");

  // The browse limit is the backend's number, not one written down twice.
  const gen = (await calls(page)).find((c) => c.cmd === "generate_select");
  expect(gen?.args).toMatchObject({ db: "poc", table: "users", limit: 1000 });
  await assertNothingRan(page);
});

test("E1 — double-click does not also expand the table", async ({ page }) => {
  await connect(page);
  await openDatabase(page);
  await page.locator('.node.table:has-text("users")').dblclick();
  // The deferred single-click must have been cancelled: no columns appeared.
  await expect(page.locator('.node.column:has-text("email")')).toHaveCount(0);
  expect(await commandNames(page)).not.toContain("list_columns");
});

test("a single click still expands the table's columns", async ({ page }) => {
  await connect(page);
  await openDatabase(page);
  await page.locator('.node.table:has-text("users")').click();
  await expect(page.locator('.node.column:has-text("email")')).toBeVisible();
  // The primary key is marked, which is the point of showing keys at all.
  // By icon identity rather than by glyph: these are SVG now, and a test that
  // pinned the emoji was pinning the bug — it rendered in colour and ignored
  // the theme, unlike every other icon in the tree.
  //
  // The key sits beside the type rather than in the icon slot: that slot now
  // says what the column *holds*, and a primary key holds something too.
  await expect(
    page.locator('.node.column:has-text("id") .meta svg'),
  ).toHaveAttribute("data-icon", "key");
  await expect(
    page.locator('.node.column:has-text("id") .icon svg'),
  ).toHaveAttribute("data-icon", "type-numeric");
  await expect(
    page.locator('.node.column:has-text("email") .meta svg'),
  ).toHaveCount(0);
});

/**
 * The icon says what the column holds.
 *
 * It is a guess made from the type's *name*, so what is worth pinning is the
 * mapping itself — including the fall-back, which is the one that must not
 * quietly start claiming to know something.
 */
test("each column's icon says what kind of value it holds", async ({ page }) => {
  await connect(page, {
    list_columns: () => [
      { name: "id", dataType: "bigint unsigned", nullable: false, key: "PRI" },
      { name: "label", dataType: "varchar(80)", nullable: false, key: null },
      { name: "payload", dataType: "json", nullable: true, key: null },
      { name: "created_at", dataType: "datetime", nullable: false, key: null },
      { name: "active", dataType: "tinyint(1)", nullable: false, key: null },
      { name: "enabled", dataType: "boolean", nullable: false, key: null },
      { name: "thumb", dataType: "mediumblob", nullable: true, key: null },
      { name: "shape", dataType: "some_future_type", nullable: true, key: null },
    ],
  });
  await openDatabase(page);
  await page.locator('.node.table:has-text("users")').click();
  await expect(page.locator('.node.column:has-text("payload")')).toBeVisible();

  const iconOf = (name: string) =>
    page.locator(`.node.column:has-text("${name}") > .icon svg`);

  await expect(iconOf("id")).toHaveAttribute("data-icon", "type-numeric");
  await expect(iconOf("label")).toHaveAttribute("data-icon", "type-text");
  await expect(iconOf("payload")).toHaveAttribute("data-icon", "type-object");
  await expect(iconOf("created_at")).toHaveAttribute("data-icon", "type-temporal");
  // MySQL's boolean is a tinyint and says so; only a type that spells it out
  // gets the switch. Claiming otherwise would mislabel every small integer.
  await expect(iconOf("active")).toHaveAttribute("data-icon", "type-numeric");
  await expect(iconOf("enabled")).toHaveAttribute("data-icon", "type-bool");
  await expect(iconOf("thumb")).toHaveAttribute("data-icon", "type-binary");
  // An unknown type keeps the plain dot rather than guessing.
  await expect(iconOf("shape")).toHaveAttribute("data-icon", "column");
});

// --------------------------------------------------------------------- E2

test("E2 — a table's menu generates a DROP and executes nothing", async ({ page }) => {
  await connect(page);
  await openDatabase(page);
  await page.locator('.node.table:has-text("users")').click({ button: "right" });

  await expect(page.locator(".ctx-heading")).toHaveText("Table users");
  await page.locator('.ctx-menu button:has-text("Drop table")').click();

  const drop = (await calls(page)).find((c) => c.cmd === "generate_drop");
  expect(drop?.args.target).toEqual({ type: "table", db: "poc", name: "users" });
  expect(await editorText(page)).toContain("DROP");
  await assertNothingRan(page);
});

test("E2 — a view drops as a VIEW, not as a table", async ({ page }) => {
  await connect(page);
  await openDatabase(page);
  await openGroup(page, "Views");
  await page.locator('.node.table:has-text("user_totals")').click({ button: "right" });

  await expect(page.locator(".ctx-heading")).toHaveText("View user_totals");
  await page.locator('.ctx-menu button:has-text("Drop view")').click();
  const drop = (await calls(page)).find((c) => c.cmd === "generate_drop");
  expect(drop?.args.target).toEqual({ type: "view", db: "poc", name: "user_totals" });
  await assertNothingRan(page);
});

test("E2 — a column's menu drops the column, naming its table", async ({ page }) => {
  await connect(page);
  await openDatabase(page);
  await page.locator('.node.table:has-text("users")').click();
  await page.locator('.node.column:has-text("email")').click({ button: "right" });

  await expect(page.locator(".ctx-heading")).toHaveText("Column users.email");
  await page.locator('.ctx-menu button:has-text("Drop column")').click();
  const drop = (await calls(page)).find((c) => c.cmd === "generate_drop");
  expect(drop?.args.target).toEqual({
    type: "column",
    db: "poc",
    table: "users",
    name: "email",
  });
  await assertNothingRan(page);
});

test("E2 — Select first N rows from the menu matches the double-click", async ({ page }) => {
  await connect(page);
  await openDatabase(page);
  await page.locator('.node.table:has-text("orders")').click({ button: "right" });
  await page.locator('.ctx-menu button:has-text("Select first")').click();

  const gen = (await calls(page)).find((c) => c.cmd === "generate_select");
  expect(gen?.args).toMatchObject({ db: "poc", table: "orders", limit: 1000 });
  await assertNothingRan(page);
});

test("Insert name at cursor puts the name in the editor, not a new tab", async ({ page }) => {
  await connect(page);
  await openDatabase(page);
  const before = await page.locator("#script-tabs .stab").count();

  await page.locator('.node.table:has-text("orders")').click({ button: "right" });
  await page.locator('.ctx-menu button:has-text("Insert name")').click();

  await expect(page.locator("#script-tabs .stab")).toHaveCount(before);
  expect(await editorText(page)).toContain("orders");
});

// --------------------------------------------------------------------- E4

test("E4 — Examine generates the DROP + DELIMITER re-creation script", async ({ page }) => {
  await connect(page);
  await openDatabase(page);
  await openGroup(page, "Procedures");
  await page.locator('.node.routine:has-text("top_spenders")').click({ button: "right" });
  await page.locator('.ctx-menu button:has-text("Examine")').click();

  const ddl = (await calls(page)).find((c) => c.cmd === "routine_ddl");
  expect(ddl?.args).toMatchObject({ db: "poc", name: "top_spenders", kind: "procedure" });

  const text = await editorText(page);
  // Order is the substance: creating before dropping deletes what was made.
  expect(text.indexOf("DROP PROCEDURE")).toBeLessThan(text.indexOf("CREATE"));
  expect(text).toContain("DELIMITER $$");
  await assertNothingRan(page);
});

test("E4 — a function is examined as a FUNCTION", async ({ page }) => {
  await connect(page);
  await openDatabase(page);
  await openGroup(page, "Functions");
  await page.locator('.node.routine:has-text("order_count")').click({ button: "right" });
  await page.locator('.ctx-menu button:has-text("Examine")').click();

  const ddl = (await calls(page)).find((c) => c.cmd === "routine_ddl");
  expect(ddl?.args.kind).toBe("function");
  await assertNothingRan(page);
});

/**
 * Views had no way to show their own query at all — the one thing a view *is*
 * lived only on the server. The definition entry now sits on tables too: it is
 * the same `SHOW CREATE TABLE` either way, and MySQL simply answers a view with
 * a "Create View" column instead.
 */
test("E4 — a view's definition is examinable, like a routine's", async ({ page }) => {
  await connect(page);
  await openDatabase(page);
  await openGroup(page, "Views");
  await page.locator('.node.table:has-text("user_totals")').click({ button: "right" });
  await page.locator('.ctx-menu button:has-text("Examine")').click();

  const ddl = (await calls(page)).find((c) => c.cmd === "table_ddl");
  expect(ddl?.args).toMatchObject({ db: "poc", table: "user_totals" });
  expect(await editorText(page)).toContain("user_totals");
  await assertNothingRan(page);
});

test("E4 — a table's definition is examinable too", async ({ page }) => {
  await connect(page);
  await openDatabase(page);
  await page.locator('.node.table:has-text("orders")').click({ button: "right" });
  await page.locator('.ctx-menu button:has-text("Examine")').click();

  const ddl = (await calls(page)).find((c) => c.cmd === "table_ddl");
  expect(ddl?.args).toMatchObject({ db: "poc", table: "orders" });
  await assertNothingRan(page);
});

/**
 * Routines append to the tab in progress rather than opening a new one —
 * calling a procedure is usually a step inside a script. Recorded in Stage 3 as
 * a deliberate inconsistency with tables, so it is pinned here.
 */
test("double-clicking a routine appends to the current tab", async ({ page }) => {
  await connect(page);
  await openDatabase(page);
  await page.locator('.node.table:has-text("users")').dblclick();
  const tabs = await page.locator("#script-tabs .stab").count();

  await openGroup(page, "Procedures");
  await page.locator('.node.routine:has-text("ping_poc")').dblclick();

  await expect(page.locator("#script-tabs .stab")).toHaveCount(tabs);
  const text = await editorText(page);
  expect(text).toContain("SELECT *");  // the browse query is still there
  expect(text).toContain("CALL");      // and the call was added after it
  await assertNothingRan(page);
});

test("a routine's menu drops it with the right keyword", async ({ page }) => {
  await connect(page);
  await openDatabase(page);
  await openGroup(page, "Functions");
  await page.locator('.node.routine:has-text("order_count")').click({ button: "right" });
  await page.locator('.ctx-menu button:has-text("Drop function")').click();

  const drop = (await calls(page)).find((c) => c.cmd === "generate_drop");
  expect(drop?.args.target).toEqual({
    type: "routine",
    db: "poc",
    name: "order_count",
    kind: "function",
  });
  await assertNothingRan(page);
});

// -------------------------------------------------- capabilities (Stage 11)

/**
 * The menus were unconditional when there was only one engine.
 *
 * An engine that accepts no writes must not be offered `DROP` — a menu item
 * whose only possible outcome is an error is worse than no menu item. Every
 * check reads a **capability**, never the engine's name, so a future engine
 * that does accept writes needs no change here.
 */
test("a read-only engine is not offered DROP anywhere in the tree", async ({ page }) => {
  await connect(page, { connect: () => ({ ...CONN_INFO, capabilities: READ_ONLY_CAPS }) });
  await openDatabase(page);

  await page.locator('.node.table:has-text("orders")').click({ button: "right" });
  await expect(page.locator(".ctx-menu")).toBeVisible();
  await expect(page.locator('.ctx-menu button:has-text("Drop")')).toHaveCount(0);
  // The reads it does support are still there.
  await expect(page.locator('.ctx-menu button:has-text("Select first")')).toHaveCount(1);
  await page.keyboard.press("Escape");

  await page.locator('.node.table:has-text("users")').click();
  await page.locator('.node.column:has-text("email")').click({ button: "right" });
  await expect(page.locator('.ctx-menu button:has-text("Drop")')).toHaveCount(0);
  await page.keyboard.press("Escape");

  await openGroup(page, "Procedures");
  await page.locator('.node.routine:has-text("top_spenders")').click({ button: "right" });
  await expect(page.locator('.ctx-menu button:has-text("Drop")')).toHaveCount(0);
  // Examining a definition reads; it stays.
  await expect(page.locator('.ctx-menu button:has-text("Examine")')).toHaveCount(1);
});

/** MySQL declares writes, so nothing is taken away from the engine we have. */
test("an engine that accepts writes still offers DROP", async ({ page }) => {
  await connect(page);
  await openDatabase(page);

  await page.locator('.node.table:has-text("orders")').click({ button: "right" });
  await expect(page.locator('.ctx-menu button:has-text("Drop table")')).toHaveCount(1);
});

/** The rail names the engine the server reported, not a hardcoded "MySQL". */
test("the rail names the engine it is actually connected to", async ({ page }) => {
  await connect(page, { connect: () => ({ ...CONN_INFO, capabilities: READ_ONLY_CAPS }) });
  await expect(page.locator(".rail-item")).toHaveAttribute("title", /elasticsearch 8\.4\.0/);
});

// ------------------------------------------------- collapsing the whole pane

/**
 * The schema pane can be dragged narrower but never got out of the way. These
 * cover the rail toggle that hides it.
 *
 * The width test is the one that matters, and not for tidiness: the first
 * attempt hid the pane with `hidden`, and because every panel was
 * auto-placed, removing two grid items slid the editor two columns left into
 * the zero-width track the schema had just vacated. The pane collapsed and
 * took the editor with it. So what is asserted is where the *editor* ends up.
 */
test("collapsing the schema gives the width to the editor", async ({ page }) => {
  await connect(page);
  await openDatabase(page);

  const before = (await page.locator("#main").boundingBox())!.width;
  await expect(page.locator("#sidebar")).toBeVisible();

  // Stage 40: the standalone button is gone. `Ctrl+B` and the connection you
  // are already on are the two ways in, and `schema-toggle.spec.ts` holds the
  // second. What this test is about is the *layout*, either way.
  await page.keyboard.press("Control+b");

  await expect(page.locator("#sidebar")).toBeHidden();
  await expect(page.locator("#vsplit")).toBeHidden();
  const after = (await page.locator("#main").boundingBox())!.width;
  expect(after).toBeGreaterThan(before + 200);
  // The rail stays, carrying the state on the connection's own bar.
  await expect(page.locator(".rail-item.active")).toBeVisible();
  await expect(page.locator("#app")).toHaveClass(/schema-closed/);
});

/** Collapsing is not a reset: the width you dragged to is still yours. */
test("reopening restores the width the splitter was dragged to", async ({ page }) => {
  await connect(page);
  await page.evaluate(() =>
    document.documentElement.style.setProperty("--sidebar-w", "410px"),
  );
  const dragged = (await page.locator("#sidebar").boundingBox())!.width;
  expect(Math.round(dragged)).toBe(410);

  await page.keyboard.press("Control+b");
  await page.keyboard.press("Control+b");

  const back = (await page.locator("#sidebar").boundingBox())!.width;
  expect(Math.round(back)).toBe(410);
});

/** The tree does not forget what was open while it was off screen. */
test("the tree comes back as it was left", async ({ page }) => {
  await connect(page);
  await openDatabase(page);
  await openGroup(page, "Views");
  await expect(page.locator('.node.table:has-text("user_totals")')).toBeVisible();

  await page.keyboard.press("Control+b");
  await page.keyboard.press("Control+b");

  // Views is not open by default, so seeing it open is the tree's own state
  // surviving rather than the tree having been rebuilt from scratch.
  await expect(page.locator('.node.table:has-text("user_totals")')).toBeVisible();
});

test("Ctrl+B toggles the pane, and Ctrl+P opens it to filter in", async ({ page }) => {
  await connect(page);

  await page.keyboard.press("Control+b");
  await expect(page.locator("#sidebar")).toBeHidden();

  // Asking to filter is asking to see: focusing a box inside a hidden pane
  // would swallow every keystroke that followed.
  await page.keyboard.press("Control+p");
  await expect(page.locator("#sidebar")).toBeVisible();
  await expect(page.locator("#tree-filter")).toBeFocused();

  await page.keyboard.press("Control+b");
  await expect(page.locator("#sidebar")).toBeHidden();
});
