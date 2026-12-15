import { expect, test, type Page } from "@playwright/test";
import { calls, connect, schemaBackend } from "./harness";

/**
 * Stage 40: what dropping a connection asks about.
 *
 * Until this stage, `canDrop` ran the Stage 1 per-tab prompt in a loop. Three
 * untitled tabs produced three modals, each naming only its own tab — and the
 * tab strip held four items before and four after, because disconnecting a
 * saved connection does not close anything. The prompt was asking what to do
 * with work that survived either answer, once per tab, with only a name
 * changing between the dialogs.
 *
 * `confirmQuit` had already settled the same question the other way, and said
 * why: "prompting about work that is provably safe is how people learn to
 * click through prompts."
 *
 * What is pinned here is both halves of that judgement. Quiet where the work
 * is safe, and **not** quiet where the same tabs are about to be destroyed.
 */

test.beforeEach(async ({ page }) => {
  page.on("pageerror", (e) => {
    throw new Error(`uncaught page error: ${e.message}`);
  });
});

/** Matches `OpenedFile`. A wrong shape here fails as a UI mystery. */
const file = (name: string) => ({
  path: `/home/u/queries/${name}`,
  name,
  contents: "SELECT 1;\n",
  sizeBytes: 10,
  dialect: "mysql",
  encoding: "utf-8",
  lineEnding: "lf",
  bom: false,
  mtimeMs: 1_700_000_000_000,
  large: false,
});

/** Open `n` files in turn, each one edited so it is dirty. */
async function openDirtyFiles(page: Page, names: string[]) {
  for (const name of names) {
    await page.keyboard.press("Control+o");
    await expect(
      page.locator(`#script-tabs .stab .stab-label:has-text("${name}")`),
    ).toBeVisible();
    await page.locator("#editor .cm-content").click();
    await page.keyboard.type(" -- edited");
  }
  await expect(page.locator("#script-tabs .stab.dirty")).toHaveCount(names.length);
}

const backend = (extra: Record<string, unknown> = {}) => ({
  ...schemaBackend,
  disconnect: () => null,
  supported_file_types: () => [{ label: "SQL", extensions: ["sql"] }],
  // The test says which file comes back, so one stub serves any number.
  open_file_dialog: () => file("report.sql"),
  ...extra,
});

const dialogs = (page: Page) => page.locator("dialog[open]");
const droppedCalls = async (page: Page) =>
  (await calls(page)).filter((c) => c.cmd === "disconnect").length;

/**
 * **Nothing is asked when nothing is at risk.**
 *
 * Three untitled buffers with text in them. They are held in the session file
 * (Stage 7) and they stay on screen, so there is no question to put.
 */
test("disconnecting a saved connection says nothing about untitled buffers", async ({ page }) => {
  await connect(page, backend());

  for (let i = 0; i < 3; i++) {
    if (i > 0) await page.click(".stab-add");
    await page.locator("#editor .cm-content").click();
    await page.keyboard.type(`SELECT ${i};`);
  }
  await expect(page.locator("#script-tabs .stab")).toHaveCount(3);

  await page.click("#btn-connect");

  await expect(dialogs(page), "an untitled buffer was prompted about").toHaveCount(0);
  await expect(page.locator("#btn-connect")).toHaveText("Connect");
  expect(await droppedCalls(page)).toBe(1);
  // And the work is where it was: the tabs were never going anywhere.
  await expect(page.locator("#script-tabs .stab")).toHaveCount(3);
});

/**
 * **A file is still asked about — once, and by name.**
 *
 * The buffer persists either way; the bytes on disk are what something else
 * will read. One dialog whatever the count, and it lists every file, because
 * naming the tab was the per-tab loop's one virtue.
 */
test("unsaved files get one dialog for the whole connection, listing each", async ({ page }) => {
  let n = 0;
  await connect(
    page,
    backend({ open_file_dialog: () => file(n++ === 0 ? "nightly.sql" : "backfill.sql") }),
  );
  await openDirtyFiles(page, ["nightly.sql", "backfill.sql"]);

  await page.click("#btn-connect");

  await expect(dialogs(page)).toHaveCount(1);
  const dlg = dialogs(page);
  await expect(dlg).toContainText("2 open files have unsaved changes");
  await expect(dlg).toContainText("keeps every tab open");
  await expect(dlg.locator("li")).toHaveText(["nightly.sql", "backfill.sql"]);

  await dlg.getByRole("button", { name: "Disconnect anyway" }).click();
  await expect(page.locator("#btn-connect")).toHaveText("Connect");
  expect(await droppedCalls(page)).toBe(1);
});

/** **Cancel means cancel**: the connection is still up and was never asked to go. */
test("cancelling the unsaved dialog keeps the connection", async ({ page }) => {
  await connect(page, backend());
  await openDirtyFiles(page, ["report.sql"]);

  await page.click("#btn-connect");
  await dialogs(page).getByRole("button", { name: "Cancel" }).click();

  await expect(page.locator("#btn-connect")).toHaveText("Disconnect");
  expect(await droppedCalls(page), "the backend was asked to disconnect anyway").toBe(0);
});

/** **Save all** writes every file in the list, then lets the drop happen. */
test("Save all writes each listed file before disconnecting", async ({ page }) => {
  let n = 0;
  await connect(
    page,
    backend({
      open_file_dialog: () => file(n++ === 0 ? "nightly.sql" : "backfill.sql"),
      save_file: () => ({ type: "saved", mtimeMs: 1_700_000_001_000 }),
    }),
  );
  await openDirtyFiles(page, ["nightly.sql", "backfill.sql"]);

  await page.click("#btn-connect");
  await dialogs(page).getByRole("button", { name: "Save all" }).click();

  await expect(page.locator("#btn-connect")).toHaveText("Connect");
  expect((await calls(page)).filter((c) => c.cmd === "save_file")).toHaveLength(2);
  await expect(page.locator("#script-tabs .stab.dirty")).toHaveCount(0);
});

/**
 * **The other half of the judgement.**
 *
 * Deleting a connection runs `onRemoved`, which discards its tabs *and* calls
 * `session.forget` on its stored workspace — so an untitled buffer is the only
 * copy there is, and it has to be listed. Staying quiet here is how "stop
 * prompting about untitled buffers" would have become a way to lose one.
 *
 * And cancelling has to stop the delete. It did not: `remove` ignored what
 * `disconnect` answered, so Cancel aborted the disconnect and the deletion
 * went ahead regardless, taking the tabs and the stored workspace with it.
 */
test("deleting a connection asks about untitled buffers, and Cancel stops it", async ({ page }) => {
  await connect(page, backend({ delete_profile: () => null }));
  await page.locator("#editor .cm-content").click();
  await page.keyboard.type("SELECT 1;");

  await page.locator(".rail-item").first().click({ button: "right" });
  await page.locator(".ctx-menu button", { hasText: "Delete" }).click();
  await dialogs(page).getByRole("button", { name: "Delete" }).click();

  const dlg = dialogs(page);
  await expect(dlg).toContainText("1 tab has unsaved changes");
  await expect(dlg).toContainText("closes with this connection");
  await expect(dlg.locator("li")).toHaveText(["Untitled-1"]);

  await dlg.getByRole("button", { name: "Cancel" }).click();

  await expect(page.locator(".rail-item"), "the connection was deleted anyway").toHaveCount(1);
  await expect(page.locator("#btn-connect")).toHaveText("Disconnect");
  expect((await calls(page)).filter((c) => c.cmd === "delete_profile")).toHaveLength(0);
  expect(await droppedCalls(page)).toBe(0);
});
