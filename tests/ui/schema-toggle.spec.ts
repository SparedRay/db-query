import { expect, test, type Page } from "@playwright/test";
import { CONN_INFO, MYSQL_CAPS, connect, installBackend, schemaBackend, visit } from "./harness";

/**
 * Stage 40: the schema pane follows the connection.
 *
 * Clicking the connection you are already on used to be the one button in the
 * app that reliably did nothing — `activate` returns early when the id is
 * already active. It now folds the schema pane away and back, and the rail
 * bar it already draws says which of the two states you are in.
 *
 * `Ctrl+B` is untouched, and is now the *only* other way in: the standalone
 * rail button went with it, because two controls for one piece of state had to
 * be kept in step with each other where the state is visible either way. A
 * window with no connection has the keyboard and nothing else, which is the
 * one case that lost something.
 */

test.beforeEach(async ({ page }) => {
  page.on("pageerror", (e) => {
    throw new Error(`uncaught page error: ${e.message}`);
  });
});

/**
 * What the rail is actually painting, rather than which classes it carries.
 * The class stays `active` through all of this — only the paint changes, so a
 * class check would pass either way. Stage 32's test of the offline bar made
 * the same decision for the same reason.
 */
async function bar(page: Page, nth = 0) {
  return page.evaluate((i) => {
    const el = document.querySelectorAll(".rail-item")[i];
    if (!el) return null;
    const style = getComputedStyle(el, "::before");
    return {
      drawn: style.content !== "none",
      height: parseFloat(style.height) || 0,
      opacity: Number(style.opacity),
    };
  }, nth);
}

/** A saved MySQL profile, as `list_profiles` answers with one. */
const PROFILE = {
  id: "p-a",
  name: "Alpha",
  colour: "#ef4444",
  host: "a.example.com",
  port: 3306,
  user: "reporting",
  database: null,
  allowInvalidCerts: false,
  kind: "mysql",
  url: "",
  auth: { type: "none" },
  noPassword: false,
  rememberPassword: false,
  needsSecret: false,
};

const open = (page: Page) => page.locator("#sidebar").isVisible();

test("clicking the connection you are on hides the schema, and again shows it", async ({
  page,
}) => {
  await connect(page, schemaBackend);
  expect(await open(page), "the pane starts open").toBe(true);
  const shown = await bar(page);

  await page.locator(".rail-item").first().click();
  expect(await open(page), "the second click did not fold the pane").toBe(false);

  await page.locator(".rail-item").first().click();
  expect(await open(page), "the third click did not bring it back").toBe(true);
  expect(await bar(page), "the bar did not come back to where it was").toEqual(shown);
});

/**
 * **The same mark, saying less.** A full-height bar in the connection's colour
 * means "on this one, looking at it"; a short faint one means "still on this
 * one, nothing on screen". Not a second mark: a new shape would have to be
 * learned, and this is the same statement made more quietly.
 */
test("the rail bar goes short and faint while the pane is hidden", async ({ page }) => {
  await connect(page, schemaBackend);
  const shown = (await bar(page))!;
  expect(shown.drawn).toBe(true);

  await page.locator(".rail-item").first().click();
  const hidden = (await bar(page))!;

  expect(hidden.drawn, "the bar vanished instead of quietening").toBe(true);
  expect(hidden.height).toBeLessThan(shown.height);
  expect(hidden.opacity).toBeLessThan(shown.opacity);
});

/**
 * **`Ctrl+B` and the rail describe the same state.** Two ways into one toggle
 * that disagreed about whether it was on would be worse than one way in.
 */
test("the keyboard and the rail agree about the pane", async ({ page }) => {
  await connect(page, schemaBackend);

  await page.keyboard.press("Control+b");
  expect(await open(page)).toBe(false);
  expect((await bar(page))!.opacity).toBeLessThan(1);

  // The rail brings back what the keyboard put away.
  await page.locator(".rail-item").first().click();
  expect(await open(page)).toBe(true);
  expect((await bar(page))!.opacity).toBe(1);
});

/**
 * **An offline connection has no bar to quieten**, and is not meant to:
 * whether a pane is open is not a question about a server you are not on.
 * Stage 32 stopped drawing the bar there because a disconnected connection
 * looked like the one you were working on; this must not put it back.
 */
test("a disconnected connection draws no bar, pane hidden or not", async ({ page }) => {
  await connect(page, { ...schemaBackend, disconnect: () => null });
  await page.click("#btn-connect");
  await expect(page.locator(".rail-item.offline")).toHaveCount(1);

  expect((await bar(page))!.drawn).toBe(false);
  await page.keyboard.press("Control+b");
  expect((await bar(page))!.drawn, "hiding the pane drew a bar on an offline row").toBe(false);
});

/**
 * **Switching connection shows the pane.** Asking to look at another server is
 * asking to see what is on it, and the tree is per-connection — switching with
 * the pane folded would move the rail's selection and change nothing else
 * visible, which is the click-that-did-nothing this stage set out to remove.
 */
test("switching to another connection brings the schema back", async ({ page }) => {
  await installBackend(page, {
    ...schemaBackend,
    list_profiles: () => ({
      profiles: [
        { ...PROFILE, id: "p-a", name: "Alpha", colour: "#ef4444" },
        { ...PROFILE, id: "p-b", name: "Bravo", colour: "#2f6f8f" },
      ],
      warning: null,
    }),
    connect_saved: () => CONN_INFO,
    capabilities: () => MYSQL_CAPS,
  });
  await visit(page);
  await expect(page.locator(".rail-item")).toHaveCount(2);

  // Both up, so the click under test is a switch rather than a connect.
  await page.locator(".rail-item").nth(0).click();
  await expect(page.locator("#btn-connect")).toHaveText("Disconnect");
  await page.locator(".rail-item").nth(1).click();
  await expect(page.locator("#btn-connect")).toHaveText("Disconnect");

  // Fold it away on this one, then go back to the other.
  await page.locator(".rail-item").nth(1).click();
  expect(await open(page)).toBe(false);

  await page.locator(".rail-item").nth(0).click();
  expect(await open(page), "switching connection left the schema folded away").toBe(true);
});
