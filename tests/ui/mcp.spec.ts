import { expect, test, type Page } from "@playwright/test";
import { calls, commandNames, editorText, fireEvent, installBackend, relaunch, rowsResult, schemaBackend, type Backend, visit } from "./harness";

/**
 * Queries arriving from an MCP client.
 *
 * **The assertion that matters is a negative one**: `run_script` is never
 * called. Everything else here — the tab, the mark, the message — exists to
 * make it obvious *where* a query came from, and none of it would matter if
 * something outside the app could run one.
 *
 * The event is fired directly rather than through a real server, because what
 * is under test is the frontend's half. The server, its refusals and its tool
 * list are proved over a real socket in `src-tauri/tests/mcp_http.rs`.
 */

const EVENT = "mcp://put-query";
const SQL = "SELECT id, email FROM users WHERE id = 1;";

test.beforeEach(async ({ page }) => {
  page.on("pageerror", (e) => {
    throw new Error(`uncaught page error: ${e.message}`);
  });
});

const SAVED = {
  id: "c1",
  name: "local",
  colour: "#3b82f6",
  host: "127.0.0.1",
  port: 3306,
  user: "root",
  database: null,
  allowInvalidCerts: false,
  rememberPassword: true,
};

const CONN = {
  id: SAVED.id,
  serverVersion: "8.4.0",
  databases: ["poc"],
  currentDatabase: "poc",
};

function storedTab(over: Record<string, unknown> = {}) {
  return {
    title: "Untitled-1",
    filePath: null,
    dialect: "mysql",
    encoding: "utf-8",
    lineEnding: "lf",
    mtimeMs: null,
    text: "SELECT 'remembered';",
    cursor: 0,
    activeDb: null,
    untitledNumber: 1,
    ...over,
  };
}

function session(tabs: unknown[], activeIndex = 0) {
  return {
    session: {
      version: 1,
      connections: [{ connectionId: SAVED.id, tabs, activeIndex }],
    },
    warning: null,
  };
}

/** Boot with a saved connection and click it — a workspace, in two lines. */
async function connected(page: Page, extra: Backend = {}) {
  await installBackend(page, {
    ...schemaBackend,
    list_profiles: () => ({ profiles: [SAVED], warning: null }),
    connect_saved: () => CONN,
    ...extra,
  });
  await visit(page);
  await expect(page.locator(".rail-item")).toHaveCount(1);
  await page.locator(".rail-item").click();
  await expect(page.locator(".rail-item.live")).toHaveCount(1);
}

async function saved(page: Page) {
  const all = (await calls(page)).filter((c) => c.cmd === "save_session");
  return all.length
    ? (all[all.length - 1].args.session as {
        connections: Array<{ tabs: Array<Record<string, unknown>> }>;
      })
    : null;
}

// --------------------------------------------------------------------- M3

test("M3 — a query from a client lands in a new tab, focused, and is not run", async ({
  page,
}) => {
  await connected(page);
  const before = await page.locator("#script-tabs .stab").count();

  await fireEvent(page, EVENT, { sql: SQL, connectionId: SAVED.id });

  await expect(page.locator("#script-tabs .stab")).toHaveCount(before + 1);
  await expect(page.locator("#script-tabs .stab.active")).toHaveCount(1);
  expect(await editorText(page)).toContain("FROM users");

  // The whole point. Nothing ran, and nothing was even asked to.
  expect(await commandNames(page)).not.toContain("run_script");
  await expect(page.locator("#grid .empty")).not.toContainText("row");
});

test("the tab that arrives is marked as coming from a client, and says so on hover", async ({ page }) => {
  await connected(page);
  await fireEvent(page, EVENT, { sql: SQL, connectionId: SAVED.id });

  const mark = page.locator("#script-tabs .stab.active .stab-origin");
  await expect(mark).toHaveCount(1);
  await expect(mark).toHaveAttribute("title", /MCP client/);
  await expect(mark).toHaveAttribute("title", /not been run/);
});

test("the tabs you opened yourself are not marked", async ({ page }) => {
  await connected(page);
  await expect(page.locator("#script-tabs .stab")).toHaveCount(1);
  await expect(page.locator("#script-tabs .stab-origin")).toHaveCount(0);

  await fireEvent(page, EVENT, { sql: SQL, connectionId: SAVED.id });
  // Exactly one of the two, not both.
  await expect(page.locator("#script-tabs .stab")).toHaveCount(2);
  await expect(page.locator("#script-tabs .stab-origin")).toHaveCount(1);
});

test("the message names the tab and says nothing has run", async ({ page }) => {
  await connected(page);
  await fireEvent(page, EVENT, { sql: SQL, connectionId: SAVED.id });

  await expect(page.locator("#grid .empty")).toContainText("MCP client");
  await expect(page.locator("#grid .empty")).toContainText("Nothing has been run");
});

// ------------------------------------------------------------- provenance lasts

test("the mark is written to the session file", async ({ page }) => {
  await connected(page);
  await fireEvent(page, EVENT, { sql: SQL, connectionId: SAVED.id });

  await expect
    .poll(async () => {
      const s = await saved(page);
      return s?.connections[0]?.tabs.some((t) => t.origin === "mcp") ?? false;
    }, { timeout: 5000 })
    .toBe(true);

  // And the tab the user opened is written down as theirs.
  const s = await saved(page);
  expect(s!.connections[0].tabs.filter((t) => t.origin === "mcp")).toHaveLength(1);
});

test("the mark comes back after a restart", async ({ page }) => {
  await connected(page, {
    load_session: () =>
      session([
        storedTab({ title: "mine" }),
        storedTab({ title: "from-a-client", untitledNumber: 2, origin: "mcp" }),
      ]),
  });

  await expect(page.locator("#script-tabs .stab")).toHaveCount(2);
  await expect(page.locator("#script-tabs .stab-origin")).toHaveCount(1);
  await expect(
    page.locator("#script-tabs .stab:has(.stab-origin) .stab-label"),
  ).toHaveText("from-a-client");
});

/**
 * A session file written before Stage 13 has no `external` key. Every tab in it
 * was opened by the user, and marking them all would be a lie told to everyone
 * at once on the first launch of a new build.
 */
test("tabs stored before the mark existed are not marked", async ({ page }) => {
  await connected(page, {
    load_session: () => session([storedTab({ title: "old" })]),
  });

  await expect(page.locator("#script-tabs .stab")).toHaveCount(1);
  await expect(page.locator("#script-tabs .stab-origin")).toHaveCount(0);
});

// ------------------------------------------------------------- the awkward cases

/**
 * The client was told the query was placed, so dropping it silently would be
 * the one outcome nobody can see. The connection id travels with the payload
 * precisely so this case can be told apart from the ordinary one.
 */
test("a query for a connection that is gone is reported, not swallowed", async ({ page }) => {
  await connected(page);
  await fireEvent(page, EVENT, { sql: SQL, connectionId: "a-connection-that-closed" });

  await expect(page.locator("#script-tabs .stab")).toHaveCount(1);
  await expect(page.locator("#grid .empty")).toContainText("no longer open");
});

test("saving the tab clears the mark — it is your file now", async ({ page }) => {
  await connected(page, {
    save_file_dialog: () => ({
      path: "/home/u/queries/from-a-client.sql",
      name: "from-a-client.sql",
      mtimeMs: 1_700_000_000_000,
    }),
  });
  await fireEvent(page, EVENT, { sql: SQL, connectionId: SAVED.id });
  await expect(page.locator("#script-tabs .stab-origin")).toHaveCount(1);

  await page.keyboard.press("Control+Shift+S");

  await expect(page.locator("#script-tabs .stab.active .stab-label")).toHaveText(
    "from-a-client.sql",
  );
  await expect(page.locator("#script-tabs .stab-origin")).toHaveCount(0);
});

// ------------------------------------------------------- Settings > Integrations

const TOKEN = "a-token-from-the-keychain";
const URL_49731 = "http://127.0.0.1:49731/mcp";

/** Boot connected, with the MCP commands answering as a working server would. */
async function withServer(page: Page, extra: Backend = {}) {
  let running = false;
  let port = 0;
  await connected(page, {
    mcp_status: () => ({
      running,
      port: running ? port : null,
      url: running ? `http://127.0.0.1:${port}/mcp` : null,
    }),
    mcp_start: (a) => {
      running = true;
      port = Number(a.port);
      return { running: true, port, url: `http://127.0.0.1:${port}/mcp` };
    },
    mcp_stop: () => {
      running = false;
      return { running: false, port: null, url: null };
    },
    mcp_token: () => TOKEN,
    mcp_regenerate_token: () => TOKEN + "-2",
    ...extra,
  });
}

async function openIntegrations(page: Page) {
  await page.click("#btn-settings");
  await page.locator("#settings-dialog").waitFor({ state: "visible" });
  await page.click("#set-tab-mcp");
  await expect(page.locator("#set-pane-mcp")).toBeVisible();
}

test("the server is off until it is turned on", async ({ page }) => {
  await withServer(page);
  await openIntegrations(page);

  await expect(page.locator("#set-mcp-on")).not.toBeChecked();
  await expect(page.locator("#set-mcp-status")).toContainText("Nothing is listening");
  // No token, no snippets, nothing to copy — there is nothing to connect to.
  await expect(page.locator("#set-mcp-live")).toBeHidden();
  expect(await commandNames(page)).not.toContain("mcp_start");
  // And no credential was minted just because someone looked at the pane.
  expect(await commandNames(page)).not.toContain("mcp_token");
});

test("turning it on binds the default port and shows how to connect", async ({ page }) => {
  await withServer(page);
  await openIntegrations(page);
  await page.locator("#set-mcp-on").check();

  await expect(page.locator("#set-mcp-status")).toContainText(URL_49731);
  await expect(page.locator("#set-mcp-live")).toBeVisible();

  // The port came from the backend rather than being written down twice.
  const start = (await calls(page)).find((c) => c.cmd === "mcp_start");
  expect(start!.args.port).toBe(49731);
});

test("the snippets are the ones a client actually takes", async ({ page }) => {
  await withServer(page);
  await openIntegrations(page);
  await page.locator("#set-mcp-on").check();

  const cli = await page.locator("#set-mcp-cli").textContent();
  expect(cli).toContain("claude mcp add --transport http");
  expect(cli).toContain(URL_49731);
  expect(cli).toContain(`Authorization: Bearer ${TOKEN}`);

  const json = JSON.parse((await page.locator("#set-mcp-json").textContent())!);
  expect(json.mcpServers["db-query"]).toEqual({
    type: "http",
    url: URL_49731,
    headers: { Authorization: `Bearer ${TOKEN}` },
  });
});

test("the token is masked until you ask for it", async ({ page }) => {
  await withServer(page);
  await openIntegrations(page);
  await page.locator("#set-mcp-on").check();

  const field = page.locator("#set-mcp-token");
  await expect(field).toHaveAttribute("type", "password");
  await page.click("#set-mcp-reveal");
  await expect(field).toHaveAttribute("type", "text");
  await expect(field).toHaveValue(TOKEN);
});

/**
 * The failure that matters. A switch reading "on" while nothing is listening is
 * worse than no switch at all, so the checkbox is corrected from what the
 * backend reports rather than from what was clicked.
 */
test("a port that will not bind leaves the switch off and says why", async ({ page }) => {
  await withServer(page, {
    mcp_start: () => {
      throw new Error("Could not listen on 127.0.0.1:49731 (address in use). Choose another port.");
    },
  });
  await openIntegrations(page);
  // `click`, not `check`: Playwright's `check` asserts the box ends up ticked,
  // and the behaviour under test is precisely that it does not.
  await page.locator("#set-mcp-on").click();

  await expect(page.locator("#set-mcp-on")).not.toBeChecked();
  await expect(page.locator("#set-mcp-status")).toContainText("address in use");
  await expect(page.locator("#set-mcp-live")).toBeHidden();
});

test("turning it off stops the server and takes the token off screen", async ({ page }) => {
  await withServer(page);
  await openIntegrations(page);
  await page.locator("#set-mcp-on").check();
  await expect(page.locator("#set-mcp-live")).toBeVisible();

  await page.locator("#set-mcp-on").uncheck();
  await expect(page.locator("#set-mcp-live")).toBeHidden();
  await expect(page.locator("#set-mcp-status")).toContainText("Nothing is listening");
  expect(await commandNames(page)).toContain("mcp_stop");
});

test("regenerating asks first, and cancelling changes nothing", async ({ page }) => {
  await withServer(page);
  await openIntegrations(page);
  await page.locator("#set-mcp-on").check();

  await page.click("#set-mcp-regen");
  await expect(page.locator("dialog.ask")).toBeVisible();
  await expect(page.locator("dialog.ask p")).toContainText(/stops working/i);
  await page.locator('dialog.ask button:has-text("Cancel")').click();

  expect(await commandNames(page)).not.toContain("mcp_regenerate_token");
});

test("regenerating, when confirmed, issues a new token", async ({ page }) => {
  await withServer(page);
  await openIntegrations(page);
  await page.locator("#set-mcp-on").check();

  await page.click("#set-mcp-regen");
  await page.locator('dialog.ask button:has-text("Regenerate")').click();

  expect(await commandNames(page)).toContain("mcp_regenerate_token");
  await expect(page.locator("#set-mcp-status")).toContainText("new token issued");
});

test("the server comes back on at boot when it was left on", async ({ page }) => {
  await withServer(page);
  await openIntegrations(page);
  await page.locator("#set-mcp-on").check();
  await expect(page.locator("#set-mcp-live")).toBeVisible();

  await relaunch(page);
  await expect
    .poll(async () => (await commandNames(page)).filter((c) => c === "mcp_start").length, {
      timeout: 5000,
    })
    .toBeGreaterThan(0);
});

/**
 * A busy port this morning must not turn the feature off forever. The
 * preference is the user's decision, made earlier; a boot that could not act on
 * it says so and tries again next launch.
 */
test("a boot that cannot bind reports it and keeps the preference", async ({ page }) => {
  await withServer(page);
  await openIntegrations(page);
  await page.locator("#set-mcp-on").check();
  await page.click("#set-close");

  // Reload with the port taken by something else.
  await installBackend(page, {
    ...schemaBackend,
    list_profiles: () => ({ profiles: [SAVED], warning: null }),
    connect_saved: () => CONN,
    mcp_status: () => ({ running: false, port: null, url: null }),
    mcp_start: () => {
      throw new Error("Could not listen on 127.0.0.1:49731 (address in use).");
    },
    mcp_stop: () => ({ running: false, port: null, url: null }),
  });
  await relaunch(page);

  await expect(page.locator("#grid .empty")).toContainText("did not start");
  await expect(page.locator("#grid .empty")).toContainText("address in use");

  // And it still tried, which is the half that would be lost by writing the
  // preference off on a failure nobody was watching.
  expect(await commandNames(page)).toContain("mcp_start");
});

/**
 * Restarting the app races its own previous process for the port. The old one
 * has been told to quit and has not yet released the socket, so the first bind
 * fails — and because a boot failure keeps the preference rather than clearing
 * it, nothing retried and the server stayed down until somebody toggled it by
 * hand. Reported from real use, which is where it was found.
 */
test("a boot retries a port that is busy for a moment", async ({ page }) => {
  let attempts = 0;
  let running = false;
  await withServer(page, {
    mcp_status: () => ({
      running,
      port: running ? 49731 : null,
      url: running ? URL_49731 : null,
    }),
    mcp_start: (a) => {
      attempts++;
      // 1 is the user turning it on, which has to succeed or the preference
      // would be cleared and there would be no boot to test. 2 is the boot
      // losing the race with the process that has not let go of the port yet;
      // 3 is the retry finding it free — the shape of the race.
      if (attempts === 2) throw new Error("address in use");
      running = true;
      return { running: true, port: Number(a.port), url: `http://127.0.0.1:${a.port}/mcp` };
    },
  });
  await openIntegrations(page);
  await page.locator("#set-mcp-on").check();
  await expect(page.locator("#set-mcp-status")).toContainText("49731");
  await page.click("#set-close");

  // A restart is a fresh process: nothing is listening until boot binds again.
  running = false;
  await relaunch(page);

  await expect.poll(async () => attempts, { timeout: 5000 }).toBeGreaterThanOrEqual(3);
  await openIntegrations(page);
  await expect(page.locator("#set-mcp-on")).toBeChecked();
  await expect(page.locator("#set-mcp-status")).toContainText("49731");
});

/** A toggle must not pause: the user is watching it. */
test("turning it on by hand fails at once rather than retrying", async ({ page }) => {
  let attempts = 0;
  await withServer(page, {
    mcp_start: () => {
      attempts++;
      throw new Error("address in use");
    },
  });
  await openIntegrations(page);
  await page.locator("#set-mcp-on").click();

  await expect(page.locator("#set-mcp-status")).toContainText("address in use");
  expect(attempts).toBe(1);
});

/** The reason has to outlive the moment it happened. */
test("reopening Settings still says why it did not start", async ({ page }) => {
  await withServer(page, {
    mcp_start: () => {
      throw new Error("Could not listen on 127.0.0.1:49731 (address in use).");
    },
  });
  await openIntegrations(page);
  await page.locator("#set-mcp-on").click();
  await expect(page.locator("#set-mcp-status")).toContainText("address in use");
  await page.click("#set-close");

  // Reopening repaints from a fresh mcp_status, which knows only "not running".
  await openIntegrations(page);
  await expect(page.locator("#set-mcp-status")).toContainText("address in use");
});

/** A fresh install listens on nothing, which is the only acceptable default. */
test("a fresh install starts nothing", async ({ page }) => {
  await withServer(page);
  await expect
    .poll(async () => (await commandNames(page)).includes("app_defaults"), { timeout: 5000 })
    .toBe(true);
  expect(await commandNames(page)).not.toContain("mcp_start");
});

// --------------------------------------------------------------- the copies

/**
 * **The three buttons where silence is worst.**
 *
 * All three were `void copyText(…)`: the promise dropped, so nothing was said
 * whether it worked or not. These are pasted into another program's config
 * file, so a failed copy shows up as that program not connecting — a symptom
 * arbitrarily far from the cause.
 */
test("each copy button says it copied, then goes back to being a button", async ({ page }) => {
  await withServer(page);
  await openIntegrations(page);
  await page.locator("#set-mcp-on").check();
  await expect(page.locator("#set-mcp-live")).toBeVisible();

  for (const id of ["#set-mcp-copy", "#set-mcp-copy-cli", "#set-mcp-copy-json"]) {
    const button = page.locator(id);
    const label = await button.textContent();
    await button.click();
    await expect(button, `${id} should report the copy`).toHaveText("Copied");
    await expect(button, `${id} should go back`).toHaveText(label ?? "", { timeout: 6000 });
  }
});

/** The token is the one worth reading back: pasting the wrong bytes into a
 *  client config is a failure somebody debugs in another program. */
test("the token button copies the token itself", async ({ page, browserName }) => {
  test.skip(browserName !== "chromium", "only Chromium grants clipboard-read");
  await withServer(page);
  await openIntegrations(page);
  await page.locator("#set-mcp-on").check();
  await expect(page.locator("#set-mcp-live")).toBeVisible();

  await page.click("#set-mcp-copy");
  await expect(page.locator("#set-mcp-copy")).toHaveText("Copied");
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(TOKEN);
});

test("a clipboard that refuses leaves the button saying so", async ({ page }) => {
  await withServer(page);
  await openIntegrations(page);
  await page.locator("#set-mcp-on").check();
  await expect(page.locator("#set-mcp-live")).toBeVisible();

  await page.evaluate(() => {
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: { writeText: () => Promise.reject(new Error("denied by the test")) },
    });
    document.execCommand = () => false;
  });

  await page.click("#set-mcp-copy");
  const button = page.locator("#set-mcp-copy");
  await expect(button).toHaveText("Copy failed");
  // The error itself is kept where it can be read, rather than thrown away.
  await expect(button).toHaveAttribute("title", /Could not copy to the clipboard/);
});

// ------------------------------------------------------------- Stage 36

/**
 * The window answering an MCP client's questions about itself.
 *
 * Tab titles and results live only here, so `list_tabs` and `read_tab` are
 * answered by this half and the tool merely waits. What is under test is that
 * every path answers — a tool is holding a ten-second timeout, and an
 * unanswered question is the one failure a client cannot tell from a hung app.
 */
const ASK = "mcp://ask-workspace";

/**
 * The active tab's id, asked for the way a client would.
 *
 * There is no tab id in the DOM — the strip renders titles, not identifiers —
 * and inventing an attribute so a test could read one would be testing a thing
 * the feature does not have. A client lists the tabs and then reads one, so
 * that is what these do.
 */
async function activeTabId(page: Page, request: string) {
  await fireEvent(page, ASK, { request, kind: "tabs" });
  const answer = await answered(page, request);
  const active = answer.tabs?.find((t) => t.active === true);
  expect(active, "one tab is always active").toBeTruthy();
  return String(active?.id);
}

/** What the window sent back for `request`. */
async function answered(page: Page, request: string) {
  const all = (await calls(page)).filter(
    (c) => c.cmd === "mcp_workspace_answered" && c.args.request === request,
  );
  expect(all.length, "the window must answer every question").toBe(1);
  return all[0].args.answer as {
    tabs?: Array<Record<string, unknown>>;
    tab?: Record<string, unknown> | null;
    chart?: {
      title: string;
      form: string;
      by: string;
      of: string | null;
      measure: string;
      groups: Array<{ label: string; value: number; share: string }>;
      folded: number;
      truncated: boolean;
      refused: string | null;
    } | null;
    problem?: string | null;
  };
}

test("W1 — list_tabs names every tab and which connection it belongs to", async ({ page }) => {
  await connected(page);
  await fireEvent(page, EVENT, { sql: SQL, connectionId: SAVED.id });
  await expect(page.locator("#script-tabs .stab")).toHaveCount(2);

  await fireEvent(page, ASK, { request: "r1", kind: "tabs" });
  const answer = await answered(page, "r1");

  expect(answer.tabs).toHaveLength(2);
  const mcpTab = answer.tabs?.find((t) => t.origin === "mcp");
  expect(mcpTab, "the tab this client opened is in the list").toBeTruthy();
  expect(mcpTab?.connectionId).toBe(SAVED.id);
  expect(mcpTab?.connectionName).toBe(SAVED.name);
  // Nothing has been run in either, and the list says so rather than leaving
  // a client to infer it from an absent result.
  expect(answer.tabs?.every((t) => t.hasResult === false)).toBe(true);
});

test("W2 — read_tab returns the rows of a tab this client never opened", async ({ page }) => {
  await connected(page, {
    statement_at_cursor: () => ({ sql: "SELECT id, email FROM users", start: 0 }),
    run_script: () => ({
      statements: [
        {
          sql: "SELECT id, email FROM users",
          start: 0,
          end: 26,
          effectiveSql: null,
          kind: "rowReturning",
          elapsedMs: 3,
          outcome: {
            type: "rows",
            columns: [{ name: "id" }, { name: "email" }],
            rows: [
              [1, "ada@example.com"],
              [2, null],
            ],
            truncated: false,
          },
        },
      ],
      totalElapsedMs: 3,
      abortedAt: null,
      delimiterDetected: false,
      cancelled: false,
      timedOut: false,
    }),
  });

  // The user runs it. That is the whole shape of this feature: the client
  // hands over a query, a person presses Run, the client reads the answer.
  await page.click("#btn-run");
  await expect(page.locator("#grid")).toContainText("ada@example.com");

  const id = await activeTabId(page, "r2-list");
  await fireEvent(page, ASK, { request: "r2", kind: "tab", tabId: id, maxRows: 200 });
  const answer = await answered(page, "r2");

  const sets = answer.tab?.sets as Array<Record<string, unknown>>;
  expect(sets).toHaveLength(1);
  expect(sets[0].columns).toEqual(["id", "email"]);
  expect(sets[0].rows).toEqual([
    ["1", "ada@example.com"],
    ["2", null],
  ]);
  // NULL is not the empty string, and a client that cannot tell them apart
  // will report a value nobody has.
  expect(sets[0].totalRows).toBe(2);
  expect(answer.tab?.error).toBeNull();
});

test("W3 — the cap is applied where the rows are", async ({ page }) => {
  const rows = Array.from({ length: 500 }, (_, i) => [i + 1]);
  await connected(page, {
    statement_at_cursor: () => ({ sql: "SELECT n FROM numbers", start: 0 }),
    run_script: () => ({
      statements: [
        {
          sql: "SELECT n FROM numbers",
          start: 0,
          end: 21,
          effectiveSql: null,
          kind: "rowReturning",
          elapsedMs: 9,
          outcome: { type: "rows", columns: [{ name: "n" }], rows, truncated: false },
        },
      ],
      totalElapsedMs: 9,
      abortedAt: null,
      delimiterDetected: false,
      cancelled: false,
      timedOut: false,
    }),
  });
  await page.click("#btn-run");
  // The grid is virtualised, so row 500 is never in the DOM — waiting for it
  // would be waiting for something this app deliberately does not render.
  await expect(page.locator("#grid .empty")).toHaveCount(0);

  const id = await activeTabId(page, "r3-list");
  await fireEvent(page, ASK, { request: "r3", kind: "tab", tabId: id, maxRows: 10 });
  const answer = await answered(page, "r3");

  const sets = answer.tab?.sets as Array<Record<string, unknown>>;
  expect((sets[0].rows as unknown[]).length).toBe(10);
  // What was left behind is said, so a client is never quietly reading part of
  // an answer and reporting it as the whole.
  expect(sets[0].totalRows).toBe(500);
});

test("W5 — a tab that is not open is said so, not answered with an empty table", async ({
  page,
}) => {
  await connected(page);
  await fireEvent(page, ASK, { request: "r4", kind: "tab", tabId: "no-such-tab", maxRows: 200 });
  const answer = await answered(page, "r4");
  expect(answer.tab).toBeNull();
});

test("W5 — a tab with nothing run in it says that, rather than returning no rows", async ({
  page,
}) => {
  await connected(page);
  const id = await activeTabId(page, "r5-list");
  await fireEvent(page, ASK, { request: "r5", kind: "tab", tabId: id, maxRows: 200 });
  const answer = await answered(page, "r5");

  expect(answer.tab?.sets).toEqual([]);
  expect(String(answer.tab?.error)).toContain("Nothing has been run");
});

test("W6 — answering questions runs nothing", async ({ page }) => {
  await connected(page);
  await fireEvent(page, ASK, { request: "r6", kind: "tabs" });
  await answered(page, "r6");
  expect(await commandNames(page)).not.toContain("run_script");
});

test("W4 — a query can be put on a connection that is open but not on screen", async ({
  page,
}) => {
  const other = { ...SAVED, id: "c2", name: "uat" };
  let connects = 0;
  await installBackend(page, {
    ...schemaBackend,
    list_profiles: () => ({ profiles: [SAVED, other], warning: null }),
    connect_saved: (a: Record<string, unknown>) => {
      connects += 1;
      return { ...CONN, id: String(a.profileId ?? a.id ?? SAVED.id) };
    },
  });
  await visit(page);
  await expect(page.locator(".rail-item")).toHaveCount(2);
  await page.locator(".rail-item").nth(0).click();
  await expect(page.locator(".rail-item.live")).toHaveCount(1);
  await page.locator(".rail-item").nth(1).click();
  await expect(page.locator(".rail-item.live")).toHaveCount(2);
  expect(connects).toBe(2);

  // Looking at the second; the client aims at the first.
  const before = await page.locator("#script-tabs .stab").count();
  await fireEvent(page, EVENT, { sql: SQL, connectionId: SAVED.id });

  // **The user is not switched.** A client that could move the window out from
  // under somebody mid-sentence would be a worse tool than one that cannot
  // reach the other connection at all.
  await expect(page.locator(".rail-item.active")).toHaveCount(1);
  await expect(page.locator("#grid .empty")).toContainText("not the workspace on screen");
  expect(await page.locator("#script-tabs .stab").count()).toBe(before);

  // It is there on the other connection, and switching finds it.
  await page.locator(".rail-item").nth(0).click();
  await expect(page.locator("#script-tabs .stab.external")).toHaveCount(1);
  expect(await editorText(page)).toContain("FROM users");
  expect(await commandNames(page)).not.toContain("run_script");
});

// ------------------------------------------------------- W: chart_tab (Stage 40.2)

/**
 * `chart_tab` is the first tool that changes what the user is looking at
 * without handing them text to read first. What makes that acceptable is the
 * line every other tool here holds: **it runs nothing.** It arranges rows the
 * user already asked for, in a view they can switch away from, and every
 * figure it reports is one that is on their screen.
 */
const CHART_ROWS = [
  ["delivered"],
  ["delivered"],
  ["delivered"],
  ["in transit"],
];

async function withResult(page: Page) {
  await connected(page, {
    statement_at_cursor: () => ({ sql: "SELECT shipment_status FROM shipments", start: 0 }),
    run_script: (args: Record<string, unknown>) =>
      rowsResult([{ name: "shipment_status" }], CHART_ROWS, { sql: String(args.sql) }),
  });
  await page.locator(".cm-content").click();
  await page.keyboard.type("SELECT 1");
  await page.keyboard.press("Control+Enter");
  await expect(page.locator("#grid tbody tr[data-row]")).toHaveCount(4);
}

test("W8 — chart_tab charts what is already there and reports the groups", async ({ page }) => {
  await withResult(page);
  const id = await activeTabId(page, "r-chart-1");

  const before = (await calls(page)).filter((c) => c.cmd === "run_script").length;
  await fireEvent(page, ASK, { request: "r-chart-2", kind: "chart", tabId: id });
  const answer = await answered(page, "r-chart-2");

  expect(answer.chart?.title).toBe("Rows by shipment_status");
  expect(answer.chart?.form).toBe("donut");
  expect(answer.chart?.measure).toBe("count");
  expect(answer.chart?.groups).toEqual([
    { label: "delivered", value: 3, share: "75.0%" },
    { label: "in transit", value: 1, share: "25.0%" },
  ]);

  // It ran nothing. This is the whole of what makes the tool acceptable.
  expect(
    (await calls(page)).filter((c) => c.cmd === "run_script").length,
    "chart_tab ran a query",
  ).toBe(before);

  // And the user can see what was done to their tab: the view switched, and
  // the request is sitting in the controls they can change.
  await expect(page.locator("#res-view-chart")).toHaveAttribute("aria-pressed", "true");
  await expect(page.locator("#chart-live .chart-title")).toHaveText("Rows by shipment_status");
});

test("W9 — chart_tab takes a shape, and the request lands in the user's controls", async ({
  page,
}) => {
  await withResult(page);
  const id = await activeTabId(page, "r-chart-3");

  await fireEvent(page, ASK, { request: "r-chart-4", kind: "chart", tabId: id, form: "bars" });
  expect((await answered(page, "r-chart-4")).chart?.form).toBe("bars");
  // Written into the strip, not applied invisibly: a chart configured from
  // outside has to be one the user can account for and change.
  await expect(page.locator("#chart-source .chart-form")).toHaveValue("bars");
  await expect(page.locator("#chart-live .chart-ring")).toHaveCount(0);
});

/**
 * **A refusal reaches the client as a sentence, not as a surprise.**
 *
 * Nine distinct values: a ring would need a ninth colour that nobody with a
 * colour vision deficiency can tell from one of the eight. The tool draws bars
 * and says why, rather than drawing a ring that lies or failing the call.
 */
test("W9.1 — a donut the palette cannot hold comes back refused, with the reason", async ({
  page,
}) => {
  const nine = Array.from({ length: 9 }, (_, i) =>
    Array.from({ length: i + 1 }, () => [`bucket-${i}`]),
  ).flat();
  await connected(page, {
    statement_at_cursor: () => ({ sql: "SELECT bucket FROM t", start: 0 }),
    run_script: (args: Record<string, unknown>) =>
      rowsResult([{ name: "bucket" }], nine, { sql: String(args.sql) }),
  });
  await page.locator(".cm-content").click();
  await page.keyboard.type("SELECT 1");
  await page.keyboard.press("Control+Enter");
  // Not a count: the grid is virtualised, so only the visible slice exists.
  await expect(page.locator("#grid tbody tr[data-row]")).not.toHaveCount(0);
  const id = await activeTabId(page, "r-chart-11");

  await fireEvent(page, ASK, { request: "r-chart-12", kind: "chart", tabId: id, form: "donut" });
  const answer = await answered(page, "r-chart-12");
  expect(answer.chart?.form, "a ring was drawn over nine parts").toBe("bars");
  expect(answer.chart?.refused).toContain("stops at 8 parts");
  expect(answer.chart?.groups).toHaveLength(9);
});

test("W10 — chart_tab says why rather than guessing when it cannot chart", async ({ page }) => {
  await connected(page, {
    statement_at_cursor: () => ({ sql: "SELECT a, b FROM t", start: 0 }),
    run_script: (args: Record<string, unknown>) =>
      rowsResult(
        [
          { name: "a", sqlType: "INT" },
          { name: "b", sqlType: "INT" },
        ],
        [[1, 2]],
        { sql: String(args.sql) },
      ),
  });
  await page.locator(".cm-content").click();
  await page.keyboard.type("SELECT 1");
  await page.keyboard.press("Control+Enter");
  await expect(page.locator("#grid tbody tr[data-row]")).toHaveCount(1);
  const id = await activeTabId(page, "r-chart-6");

  await fireEvent(page, ASK, { request: "r-chart-7", kind: "chart", tabId: id });
  const answer = await answered(page, "r-chart-7");
  expect(answer.chart ?? null).toBeNull();
  expect(answer.problem).toContain("all numbers");
});

test("W11 — chart_tab refuses a tab that is not open, and one with no run", async ({ page }) => {
  await connected(page);
  await fireEvent(page, ASK, { request: "r-chart-8", kind: "chart", tabId: "t-nope" });
  expect((await answered(page, "r-chart-8")).problem).toContain("not open");

  const id = await activeTabId(page, "r-chart-9");
  await fireEvent(page, ASK, { request: "r-chart-10", kind: "chart", tabId: id });
  expect((await answered(page, "r-chart-10")).problem).toContain("Nothing has been run");
});
