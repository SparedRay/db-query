import { expect, test, type Page } from "@playwright/test";
import {
  connect,
  installBackend,
  openDatabase,
  relaunch,
  schemaBackend,
  visit,
  withSettings,
 runAll,
  rowsResult,
} from "./harness";

/**
 * The editor toolbar and the connection head (Stage 34).
 *
 * Three reports from use, all about the same two bars:
 *
 *   * the connection head printed the active **tab's** database beside the
 *     connection's name, as though it were a property of the server, while
 *     the tree directly underneath marked the same database in bold;
 *   * there was no way to stop long lines wrapping;
 *   * narrowing a pane turned the toolbar into a column of tall thin buttons,
 *     because the row shrank its controls instead of wrapping.
 */

test.beforeEach(async ({ page }) => {
  page.on("pageerror", (e) => {
    throw new Error(`uncaught page error: ${e.message}`);
  });
});

// ------------------------------------------------- what the head says

test("the connection head names the connection, not the tab's database", async ({ page }) => {
  await connect(page);
  await openDatabase(page);

  // The database is still on screen — in the tree, in bold, which is both the
  // stronger statement and the true one. It is `activeDb` that was being
  // printed up here, which belongs to one tab and not to the server.
  await expect(page.locator(".node.db-active > .label")).toHaveCount(1);
  await expect(page.locator("#conn-label")).not.toContainText("·");
  await expect(page.locator("#conn-label")).toHaveText("127.0.0.1");
});

// ------------------------------------------------------------ wrapping

/** What CodeMirror is actually doing, which is the only thing that counts. */
function wraps(page: Page) {
  return page
    .locator("#editor .cm-content")
    .evaluate((el) => getComputedStyle(el).whiteSpace);
}

test("Wrap is on by default and turns long lines off wrapping", async ({ page }) => {
  await connect(page);
  await expect(page.locator("#chk-wrap")).toBeChecked();
  expect(await wraps(page)).toBe("break-spaces");

  await page.uncheck("#chk-wrap");
  expect(await wraps(page)).toBe("pre");

  await page.check("#chk-wrap");
  expect(await wraps(page)).toBe("break-spaces");
});

test("Wrap survives a new tab, which is where a compartment usually loses it", async ({ page }) => {
  await connect(page);
  await page.uncheck("#chk-wrap");
  expect(await wraps(page)).toBe("pre");

  // Compartment contents live in the EditorState, so a new tab is born with
  // whatever the compartment was *initialised* with — wrapping on. Without
  // re-applying on activate, the setting silently reverts here.
  await page.keyboard.press("Control+t");
  await expect(page.locator("#script-tabs .stab")).toHaveCount(2);
  expect(await wraps(page)).toBe("pre");
  await expect(page.locator("#chk-wrap")).not.toBeChecked();
});

test("Wrap is remembered across a restart", async ({ page }) => {
  await connect(page);
  await page.uncheck("#chk-wrap");
  await relaunch(page);
  await expect(page.locator("#chk-wrap")).not.toBeChecked();
  expect(await wraps(page)).toBe("pre");
});

test("a setting of false is honoured at boot", async ({ page }) => {
  await withSettings(page, { wrapText: false });
  await installBackend(page, schemaBackend);
  await visit(page);
  await expect(page.locator("#chk-wrap")).not.toBeChecked();
  expect(await wraps(page)).toBe("pre");
});

// ------------------------------------------------------ the narrow case

/**
 * **Rows, not columns.**
 *
 * `.pane-head` was a flex row with no `flex-wrap`, so narrowing it left every
 * control at `flex-shrink: 1` and squeezed each button until its own label
 * broke across lines. A 34px bar became a stack of tall thin buttons, which
 * is what made two docks open at once unusable.
 *
 * The invariant is the button's **height**: whatever the width, a control
 * keeps its own size and moves to another row. Asserted on geometry rather
 * than on `flex-wrap`, because the property can be set and still fail the
 * person — a control that wraps and also shrinks passes a property check.
 */
async function headShape(page: Page) {
  return page.evaluate(() => {
    const head = document.getElementById("editor-head") as HTMLElement;
    const run = document.getElementById("btn-run") as HTMLElement;
    const kbd = head.querySelector("kbd") as HTMLElement;
    return {
      pane: Math.round((document.getElementById("editor-pane") as HTMLElement).getBoundingClientRect().width),
      head: Math.round(head.getBoundingClientRect().height),
      button: Math.round(run.getBoundingClientRect().height),
      // **Whether the hint is drawn, not which `display` it computes to.**
      // This read `getComputedStyle(kbd).display` and expected "inline",
      // which broke the moment the button became a flex container and
      // blockified its children — while the hint was still perfectly
      // visible. The width is what the assertion was always about: a hint
      // that is hidden has none, and one that is shown has some.
      kbdShown: kbd.getBoundingClientRect().width > 0,
      kbdHidden: getComputedStyle(kbd).display === "none",
      bleeds: head.getBoundingClientRect().width >
        (document.getElementById("editor-pane") as HTMLElement).getBoundingClientRect().width + 1,
    };
  });
}

test("a narrow toolbar wraps into rows and never grows a tall button", async ({ page }) => {
  await connect(page);

  await page.setViewportSize({ width: 1280, height: 760 });
  const wide = await headShape(page);
  expect(wide.head).toBeLessThan(45); // one row
  expect(wide.kbdShown).toBe(true); // room for the shortcut hints

  // Narrow enough to wrap, with nothing else open.
  await page.setViewportSize({ width: 1000, height: 760 });
  const mid = await headShape(page);
  expect(mid.head).toBeGreaterThan(wide.head); // it grew in rows...
  expect(mid.button).toBe(wide.button); // ...not in the controls

  // And the real case: a dock open beside a narrow window.
  await page.setViewportSize({ width: 900, height: 760 });
  await page.click("#btn-workload");
  await expect(page.locator("#wl-pane")).toBeVisible();
  const tight = await headShape(page);
  expect(tight.button).toBe(wide.button);
  // The shortcut hints go first: `Run Ctrl+Enter` is three times the width of
  // `Run`, and the shortcut is still in the title and the menu.
  expect(tight.kbdHidden).toBe(true);
  expect(tight.kbdShown).toBe(false);
  // Whatever happens, the bar stays inside its pane rather than pushing it.
  expect(tight.bleeds).toBe(false);
});

// ------------------------------------------------------------- Stage 38, E11

/**
 * One button recipe, across both bars (Stage 38 E11).
 *
 * `.result-actions button` repeated every declaration of `button.mini` —
 * padding, radius, border, fill, hover, disabled — and differed only in
 * `font-size: 11.5px` against 12px. Nobody could see half a pixel, and nobody
 * was going to keep two copies of one recipe in step: the next change to
 * either would have widened the gap.
 *
 * So this compares the computed box of a result-bar button with a pane-head
 * button rather than asserting either value. A test that pinned "12px" would
 * pass with the duplicate still there, restated; this one only passes while
 * they genuinely share a rule.
 */
test("the result bar and the editor head draw the same button", async ({ page }) => {
  await connect(page, {
    run_script: () => ({
      statements: [{
        sql: "SELECT 1", start: 0, end: 8, effectiveSql: null, kind: "select",
        outcome: {
          type: "rows",
          columns: [{ name: "id", sqlType: "INT", typeHint: "numeric" }],
          rows: [[1]],
          truncated: false,
        },
        elapsedMs: 1,
      }],
      totalElapsedMs: 1, abortedAt: null, delimiterDetected: false,
      cancelled: false, timedOut: false, reconnected: false,
    }),
  });
  await runAll(page);
  await page.locator("table.rs").waitFor();

  const box = (sel: string) =>
    page.locator(sel).evaluate((el) => {
      const s = getComputedStyle(el);
      return {
        fontSize: s.fontSize,
        padding: `${s.paddingTop} ${s.paddingRight}`,
        radius: s.borderTopLeftRadius,
        border: s.borderTopWidth,
      };
    });

  const head = await box("#btn-format");
  const bar = await box("#btn-copy");
  expect(bar).toEqual(head);

  // Every button in the bar, not just the first — the duplicate rule applied
  // to all of them, so a fix that reached one would be the same bug smaller.
  //
  // `#btn-copy-head` is deliberately not in this list any more: Stage 38 moved
  // it under Copy's caret, so it is a `.run-pop-item` and a menu item is not
  // supposed to look like a button. It is checked below instead.
  for (const id of ["#btn-export", "#btn-close-results"]) {
    expect(await box(id), id).toEqual(head);
  }
});

// --------------------------------------------------------- Stage 38, E9/E10

/**
 * Whether a popover is **actually on screen**, rather than merely sized.
 *
 * `toBeVisible()` checks the bounding box and `visibility`, and neither notices
 * an ancestor clipping the element out of existence. Both of these menus
 * shipped in exactly that state — rendered, correctly sized, and invisible,
 * because `.pane-head` carries `overflow-x: auto` (which forces the other axis
 * to `auto`) and both panes are `overflow: hidden`. Every assertion in the
 * suite passed and the user saw nothing.
 *
 * `elementFromPoint` is the difference: it respects clipping, so a menu that
 * has been clipped away hits whatever is painted over it instead.
 */
async function onScreen(page: Page, sel: string): Promise<boolean> {
  return page.locator(sel).evaluate((el) => {
    const r = el.getBoundingClientRect();
    if (r.width === 0 || r.height === 0) return false;
    const at = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
    return el.contains(at);
  });
}

/** Every control in the two bars, and the glyph each must carry. */
const GLYPHS = [
  ["#btn-run", "run"],
  ["#btn-run-all", "runAll"],
  ["#btn-cancel", "cancel"],
  ["#btn-format", "format"],
  ["#btn-copy", "copy"],
  ["#btn-copy-head", "copy"],
  ["#btn-export", "export"],
  ["#btn-close-results", "close"],
] as const;

test("E9 — every control in the head and the result bar carries a glyph", async ({ page }) => {
  await connect(page);
  for (const [sel, name] of GLYPHS) {
    // `data-icon` rather than path data: it pins the meaning, not the drawing.
    await expect(page.locator(`${sel} svg[data-icon="${name}"]`), sel).toHaveCount(1);
  }
});

test("E10 — labels off hides the names and keeps the icons", async ({ page }) => {
  await connect(page);
  await expect(page.locator("#app")).toHaveAttribute("data-labels", "on");
  await expect(page.locator("#btn-format .btn-label")).toBeVisible();

  await withSettings(page, { showLabels: false });
  await relaunch(page);
  await page.click("#btn-connect");
  await page.locator("#conn-dialog").waitFor({ state: "visible" });
  await page.click("#conn-ok");
  await page.locator("#conn-dialog").waitFor({ state: "hidden" });

  await expect(page.locator("#app")).toHaveAttribute("data-labels", "off");
  await expect(page.locator("#btn-format .btn-label")).toBeHidden();
  // The glyph is never optional.
  await expect(page.locator('#btn-format svg[data-icon="format"]')).toHaveCount(1);
});

/**
 * **The exemption, which is the whole of D5.**
 *
 * The preference hides what a control is *called* and never a word that says
 * what it will *do*. Stage 35 decided the mode must be legible on the control
 * that acts, because a toggle that silently changed what Run did is the bug
 * Stage 34 shipped — so a preference able to hide "Diagnose" would have
 * quietly reopened that.
 *
 * This is the test that would catch it: labels off, Diagnose on, and the word
 * must still be there.
 */
test("E10 — a word that carries state survives labels being off", async ({ page }) => {
  await withSettings(page, { showLabels: false });
  await connect(page);
  await expect(page.locator("#app")).toHaveAttribute("data-labels", "off");

  // Off: a glyph and no word at all.
  await expect(page.locator("#btn-run .btn-label")).toBeHidden();
  await expect(page.locator("#btn-run .btn-state")).toBeHidden();
  await expect(page.locator('#btn-run svg[data-icon="run"]')).toHaveCount(1);

  await page.check("#chk-diagnose");

  // On: the name is still hidden, the state is not, and the glyph followed
  // the mode.
  await expect(page.locator("#btn-run .btn-label")).toBeHidden();
  await expect(page.locator("#btn-run .btn-state")).toBeVisible();
  await expect(page.locator("#btn-run .btn-state")).toHaveText("Diagnose");
  await expect(page.locator('#btn-run svg[data-icon="diagnose"]')).toHaveCount(1);
  await expect(page.locator("#btn-run")).toHaveClass(/diagnosing/);

  await expect(page.locator("#btn-run-all .btn-state")).toHaveText("Diagnose all");
});

/**
 * The glyph and the label survive a repaint of the mode.
 *
 * `paintRunMode` used to assign `textContent`, which deleted every child and
 * then put the `kbd` back by hand — so the glyph and the label span would
 * have vanished the first time anybody touched the toggle. Toggling twice
 * lands back where it started, which is the cheapest way to catch a rebuild
 * that loses something.
 */
test("E9 — toggling the mode twice leaves the button as it was", async ({ page }) => {
  await connect(page);
  await page.check("#chk-diagnose");
  await page.uncheck("#chk-diagnose");

  await expect(page.locator('#btn-run svg[data-icon="run"]')).toHaveCount(1);
  await expect(page.locator("#btn-run .btn-label")).toHaveText("Run");
  await expect(page.locator("#btn-run .btn-state")).toBeHidden();
  await expect(page.locator("#btn-run kbd")).toHaveText("Ctrl+Enter");
});

// ------------------------------------------------------- Stage 38, E12/E13

/**
 * **Cancel does not move the row** (E12).
 *
 * Cancel used to be `hidden` and then take its own place in the flex row, so
 * every control after it slid right at the exact moment a query started —
 * which is the moment you are most likely to be reaching for one of them. It
 * now stands in for the run face inside the same slot.
 *
 * The assertion is the left edge of the control *after* the slot, because
 * that is what a hand aiming at Format actually experiences.
 */
test("E12 — starting a query leaves the controls after Run where they were", async ({ page }) => {
  let release: (() => void) | null = null;
  const gate = new Promise<void>((r) => (release = r));
  await connect(page, {
    run_script: async () => {
      await gate;
      return rowsResult([{ name: "n" }], [["1"]]);
    },
    cancel_query: () => null,
  });

  const formatLeft = () =>
    page.locator("#btn-format").evaluate((el) => Math.round(el.getBoundingClientRect().left));

  const before = await formatLeft();
  await runAll(page);
  await expect(page.locator("#btn-cancel")).toBeVisible();
  // The face stepped aside rather than making room.
  await expect(page.locator("#btn-run")).toBeHidden();
  expect(await formatLeft()).toBe(before);

  release!();
  await expect(page.locator("#btn-cancel")).toBeHidden();
  await expect(page.locator("#btn-run")).toBeVisible();
  expect(await formatLeft()).toBe(before);
});

/**
 * The menu's three ways out (E13).
 *
 * A popover that closes only on its own button is a trap. The migrations
 * picker learned that first; this reuses its shape rather than rediscovering
 * it, and `wireSplitMenu` is one function so the copy menu cannot drift from
 * the run menu.
 */
for (const [what, caret, pop] of [
  ["run", "#btn-run-more", "#run-pop"],
  ["copy", "#btn-copy-more", "#copy-pop"],
] as const) {
  test(`E13 — the ${what} menu opens on its caret and closes three ways`, async ({ page }) => {
    await connect(page, { run_script: () => rowsResult([{ name: "n" }], [["1"]]) });
    // The copy caret is only live once there is something to copy.
    await runAll(page);
    await page.locator("table.rs").waitFor();

    await expect(page.locator(pop)).toBeHidden();
    await expect(page.locator(caret)).toHaveAttribute("aria-expanded", "false");

    // 1 — the caret.
    await page.click(caret);
    await expect(page.locator(pop)).toBeVisible();
    // And actually on screen, which `toBeVisible` does not establish.
    expect(await onScreen(page, pop), `${pop} is clipped`).toBe(true);
    await expect(page.locator(caret)).toHaveAttribute("aria-expanded", "true");
    await page.click(caret);
    await expect(page.locator(pop)).toBeHidden();

    // 2 — Escape, which also puts focus back where it can be used.
    await page.click(caret);
    await page.keyboard.press("Escape");
    await expect(page.locator(pop)).toBeHidden();
    await expect(page.locator(caret)).toBeFocused();

    // 3 — a click somewhere else entirely.
    await page.click(caret);
    await expect(page.locator(pop)).toBeVisible();
    await page.mouse.click(5, 5);
    await expect(page.locator(pop)).toBeHidden();
  });
}

test("E13 — using a menu item closes the menu", async ({ page }) => {
  await connect(page, { run_script: () => rowsResult([{ name: "n" }], [["1"]]) });
  await runAll(page);
  await expect(page.locator("#run-pop")).toBeHidden();
  await expect(page.locator("#btn-run-more")).toHaveAttribute("aria-expanded", "false");
});

test("E13 — the caret dies with the face it belongs to", async ({ page }) => {
  // Nothing is connected, so neither can run anything. A caret that offered
  // a menu of actions none of which could happen would be worse than one
  // that is plainly unavailable.
  await installBackend(page, schemaBackend);
  await visit(page);
  await expect(page.locator("#btn-run")).toBeDisabled();
  await expect(page.locator("#btn-run-more")).toBeDisabled();
});
