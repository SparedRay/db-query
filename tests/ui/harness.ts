/**
 * Running the real frontend in a real browser, against a fake backend.
 *
 * # Why this works at all
 *
 * `@tauri-apps/api`'s `invoke` is one line: `window.__TAURI_INTERNALS__.invoke(
 * cmd, args, options)`. So the entire Rust boundary is a single object on
 * `window`. Replace it before the page loads and the whole app — CodeMirror,
 * the schema tree, the grid, the dialogs — runs in Chromium or WebKit with no
 * changes to `src/` at all.
 *
 * # Why not drive the real app
 *
 * `tauri-driver` exists and is the official route, but it needs
 * `WebKitWebDriver` (an apt package) on Linux, has **no macOS support at all**,
 * and boots a native window per test. It is the right tool for a handful of
 * "does the shell work" smoke tests and the wrong one for the fifty
 * interaction tests this app actually needs.
 *
 * Nearly every frontend bug this project has shipped — the running-tab result,
 * the dead context menu, the silent delete, the inert Copy button — was a DOM
 * and event-ordering bug. Those need a real browser and real events, not a real
 * webview.
 */
import type { Page } from "@playwright/test";

/** A command handler: return the value the Rust command would have returned. */
export type Backend = Record<string, (args: Record<string, unknown>) => unknown>;

/**
 * A stand-in for the Rust `clipboard_text` command.
 *
 * **The seam this reveals is worth naming.** The delimited text is built in
 * Rust, so a browser test can never exercise the real formatting — quoting,
 * NULL policy, the lot. That is correct layering, not a gap: `export.rs` owns
 * the format and has unit tests for it, and these tests own the question Rust
 * cannot answer — *did the right rows and columns get that far, and did the
 * clipboard actually receive the answer?*
 *
 * So this mirrors the shape faithfully enough for that, and deliberately no
 * more. If it and `export::to_csv` ever disagree about something a test
 * asserts, the test is asking the wrong layer.
 */
function tsv(args: Record<string, unknown>): string {
  const result = args.result as {
    columns: Array<{ name: string }>;
    rows: Array<Array<unknown>>;
  };
  const opts = args.options as { headers: boolean; nullAs: string };
  const cell = (v: unknown) =>
    v === null ? opts.nullAs : typeof v === "boolean" ? (v ? "1" : "0") : String(v);
  const lines: string[] = [];
  if (opts.headers) lines.push(result.columns.map((c) => c.name).join("\t"));
  for (const r of result.rows) lines.push(r.map(cell).join("\t"));
  return lines.join("\n") + "\n";
}

/** Commands every boot needs, so a test only declares what it cares about. */
export const baseBackend: Backend = {
  // Every command the frontend sends is logged, so every test sends these.
  // Stubbed here rather than in each spec, and `calls()` filters them out so a
  // test asking "what did the UI invoke" is not answered with its own logging.
  log_notes: () => null,
  clipboard_text: (args) => tsv(args),
  app_defaults: () => ({ browseLimit: 1000, maxRows: 5000, mcpPort: 49731 }),
  // Every boot asks, and the answer is "off" unless a test says otherwise. The
  // server itself is proved over a real socket in src-tauri/tests/mcp_http.rs.
  mcp_status: () => ({ running: false, port: null, url: null }),
  // Every boot checks for an update. Stubbed as "nothing new" so no other test
  // has to think about it, and overridden by the ones that do.
  update_check: () => ({ type: "upToDate", current: "0.0.0-test" }),
  list_profiles: () => ({ profiles: [], warning: null }),
  // Every boot reads the session file. Stubbed as "nothing remembered" so no
  // other test has to think about it, and overridden by the ones that do.
  load_session: () => ({ session: { version: 1, connections: [] }, warning: null }),
  // Stage 22. Stubbed empty so no other test has to think about it; the
  // export specs override them.
  export_catalogue: () => ({
    tables: [],
    views: [],
    routines: [],
    triggers: [],
    events: [],
  }),
  // "Dismissed", so a stray Export in an unrelated test writes nothing and
  // asks nothing. The export specs override it.
  export_destination: () => null,
  // Stage 23. "Dismissed" and "an empty folder", so a stray click in an
  // unrelated test runs nothing; the sqlfiles specs override them.
  sqlfiles_pick_folder: () => null,
  sqlfiles_scan: () => ({
    files: [],
    runnableFiles: 0,
    statements: 0,
    outputs: 0,
    writes: 0,
  }),
  sqlfiles_run_cancel: () => null,
  export_schema: () => null,
  export_schema_cancel: () => null,
  // And the preferences file, before anything else — `src/boot.ts`. "Nothing
  // stored" by default, which is what leaves `withSettings` in charge of the
  // localStorage cache for every test that does not care about the file.
  prefs_load: () => ({ settings: null, warning: null }),
  prefs_save: () => null,
  save_session: () => null,
  open_tab: () => null,
  close_tab: () => null,
  lint_sql: () => [],
  tab_status: () => ({ connected: false, running: false, currentDatabase: null, connectionId: 0 }),
  list_connections: () => [],
  // Every run records history; every boot may open the dialog. Stubbed empty so
  // no other test has to think about it.
  history_search: () => [],
  assistant_status: () => ({ hasKey: false, ready: false, local: false }),
  remember_proposal: () => null,
  history_clear: () => null,
};

/**
 * Install the fake bridge. Must run before any app code, which is what
 * `addInitScript` guarantees.
 *
 * Every call is recorded on `window.__CALLS__` so a test can assert what the UI
 * *asked the backend to do* — which is the only way to check that a menu item
 * generated the right SQL without also running it.
 */
/**
 * Handlers per page. `exposeFunction` can only register a name once, so a test
 * that installs a backend twice — swapping one command for another mid-test —
 * would otherwise fail on the second call rather than on anything real.
 */
const handlers = new WeakMap<Page, Backend>();

/**
 * Pin a preference before the app boots.
 *
 * Settings live in localStorage and are read once, at module evaluation, so a
 * test that wants a non-default one has to write it before `goto`. Stage 18's
 * two migrations layouts are the first thing to need it.
 */
export async function withSettings(page: Page, settings: Record<string, unknown>) {
  await page.addInitScript((s) => {
    try {
      const key = "db-query.settings";
      const raw = window.localStorage.getItem(key);
      const current = raw ? (JSON.parse(raw) as Record<string, unknown>) : {};
      window.localStorage.setItem(key, JSON.stringify({ ...current, ...s }));
    } catch {
      // Storage can be unavailable; the test then runs on the defaults and
      // fails on its own assertion rather than here.
    }
  }, settings);
}

export async function installBackend(page: Page, backend: Backend = {}) {
  const merged = { ...baseBackend, ...backend };
  const names = Object.keys(merged);

  // Second and later calls just swap the handlers behind the already-exposed
  // function. The init scripts have run; re-adding them would do nothing.
  if (handlers.has(page)) {
    handlers.set(page, merged);
    return;
  }
  handlers.set(page, merged);

  await page.addInitScript(
    ([names]: [string[]]) => {
      const calls: Array<{ cmd: string; args: unknown }> = [];
      (window as unknown as Record<string, unknown>).__CALLS__ = calls;

      // Every callback the app hands to Tauri, by id.
      //
      // The real runtime returns an integer from `transformCallback` and calls
      // back by id. Returning the function itself was simpler, but it made
      // streaming untestable: `Channel` is built entirely on that id, and a
      // function cannot travel through invoke args — Playwright cannot
      // serialise one.
      let callbackSeq = 0;
      const callbacks: Record<number, (arg: unknown) => unknown> = {};
      const listeners: Array<{ event: string; id: number }> = [];

      // Dispatch without awaiting the handler. A close-requested handler that
      // opens a dialog does not settle until someone answers it — awaiting here
      // would deadlock the very test that wants to see the dialog.
      (window as unknown as Record<string, unknown>).__FIRE__ = (
        event: string,
        payload: unknown,
      ) => {
        for (const l of listeners) {
          if (l.event === event) void callbacks[l.id]?.({ event, id: 0, payload });
        }
      };

      // Push one message into a `Channel`.
      //
      // The index is kept here, per channel, rather than asked of the caller.
      // `Channel` buffers out-of-order messages and silently holds anything
      // arriving before the index it is waiting for — so a test that sent a
      // second batch starting from zero would simply see nothing, with no
      // error. Counting here makes that impossible, and matches the runtime,
      // where Rust owns the counter.
      const channelIndex: Record<number, number> = {};
      (window as unknown as Record<string, unknown>).__CHANNEL_SEND__ = (
        id: number,
        message: unknown,
      ) => {
        const index = channelIndex[id] ?? 0;
        channelIndex[id] = index + 1;
        callbacks[id]?.({ index, message });
      };
      (window as unknown as Record<string, unknown>).__TAURI_INTERNALS__ = {
        // The shape `@tauri-apps/api/mocks` installs. Without it,
        // `getCurrentWebview()` throws during boot and — because it is a
        // top-level call — silently aborts the rest of the startup script.
        metadata: {
          currentWindow: { label: "main" },
          currentWebview: { windowLabel: "main", label: "main" },
        },
        transformCallback: (cb: unknown) => {
          const id = ++callbackSeq;
          callbacks[id] = cb as (arg: unknown) => unknown;
          return id;
        },
        unregisterCallback: () => {},
        convertFileSrc: (p: string) => p,
        invoke: async (cmd: string, args: Record<string, unknown>) => {
          calls.push({ cmd, args });
          if (!names.includes(cmd)) {
            // `listen` is the one plugin channel worth modelling: window events
            // are how quitting reaches the app, and the close handler is where
            // unsaved work is decided. Everything else is inert.
            if (cmd === "plugin:event|listen") {
              listeners.push({ event: String(args.event), id: Number(args.handler) });
              return 0;
            }
            if (cmd.startsWith("plugin:")) return 0;
            throw new Error(`unstubbed command: ${cmd}`);
          }
          const fn = (window as unknown as Record<string, Record<string, unknown>>)
            .__BACKEND__[cmd] as (a: unknown) => unknown;
          return fn(args);
        },
      };
    },
    [names] as [string[]],
  );

  // The handlers themselves are exposed separately: they are real functions and
  // cannot be serialised into an init script.
  await page.exposeFunction("__dispatch__", (cmd: string, args: Record<string, unknown>) => {
    const current = handlers.get(page)!;
    const fn = current[cmd];
    if (!fn) throw new Error(`unstubbed command: ${cmd}`);
    return fn(args);
  });
  await page.addInitScript(
    ([names]: [string[]]) => {
      const backend: Record<string, unknown> = {};
      for (const n of names) {
        backend[n] = (args: Record<string, unknown>) =>
          (window as unknown as Record<string, (c: string, a: unknown) => unknown>).__dispatch__(
            n,
            args,
          );
      }
      (window as unknown as Record<string, unknown>).__BACKEND__ = backend;
    },
    [names] as [string[]],
  );
}

/**
 * Commands the UI invoked, in order.
 *
 * `log_notes` is filtered out. Every command the frontend sends is logged, so
 * leaving it in would answer "what did the UI do" with the UI's own account of
 * what it did — and would put a `log_notes` between every pair of commands a
 * test is actually asking about. A test that wants to check the logging itself
 * uses `logNotes` below.
 */
export async function calls(page: Page): Promise<Array<{ cmd: string; args: Record<string, unknown> }>> {
  const all = await page.evaluate(
    () => (window as unknown as { __CALLS__: Array<{ cmd: string; args: Record<string, unknown> }> }).__CALLS__,
  );
  return all.filter((c) => c.cmd !== "log_notes");
}

/** Every log entry the frontend has sent to Rust, flattened out of its batches. */
export async function logNotes(
  page: Page,
): Promise<Array<{ level: string; area: string; message: string }>> {
  const all = await page.evaluate(
    () => (window as unknown as { __CALLS__: Array<{ cmd: string; args: Record<string, unknown> }> }).__CALLS__,
  );
  return all
    .filter((c) => c.cmd === "log_notes")
    .flatMap(
      (c) => (c.args.entries ?? []) as Array<{ level: string; area: string; message: string }>,
    );
}

/** A result set shaped the way `run_script` returns one. */
export function rowsResult(
  columns: Array<{ name: string; sqlType?: string }>,
  rows: unknown[][],
  opts?: { truncated?: boolean; sql?: string; start?: number },
) {
  const sql = opts?.sql ?? "SELECT 1";
  return {
    statements: [
      {
        sql,
        // Byte offsets within the submitted script, as Rust reports them. The
        // default suits a one-statement run; a multi-statement fixture sets
        // `start` so the offsets describe where each one really sits.
        start: opts?.start ?? 0,
        end: (opts?.start ?? 0) + sql.length,
        // `string | null`: a test that pins the auto-LIMIT chip sets this.
        effectiveSql: null as string | null,
        kind: "select",
        outcome: {
          type: "rows",
          columns: columns.map((c) => ({
            name: c.name,
            sqlType: c.sqlType ?? "VARCHAR",
            typeHint: (c.sqlType ?? "VARCHAR").match(/INT|DECIMAL|DOUBLE|FLOAT/i)
              ? "numeric"
              : "text",
          })),
          rows,
          truncated: opts?.truncated ?? false,
        },
        elapsedMs: 1,
      },
    ],
    totalElapsedMs: 1,
    abortedAt: null,
    delimiterDetected: false,
    cancelled: false,
    timedOut: false,
    reconnected: false,
  };
}

// ---------------------------------------------------------------- fixtures

/** The seeded fixture, mirrored so tree tests read like the real thing. */
export const SCHEMA = {
  tables: [
    { name: "users", kind: "BASE TABLE" },
    { name: "orders", kind: "BASE TABLE" },
    { name: "big", kind: "BASE TABLE" },
    { name: "user_totals", kind: "VIEW" },
  ],
  columns: {
    users: [
      { name: "id", dataType: "int", nullable: false, key: "PRI" },
      { name: "email", dataType: "varchar(190)", nullable: false, key: "UNI" },
      { name: "display_name", dataType: "varchar(80)", nullable: true, key: null },
    ],
    orders: [
      { name: "id", dataType: "int", nullable: false, key: "PRI" },
      { name: "user_id", dataType: "int", nullable: false, key: "MUL" },
      { name: "total", dataType: "decimal(12,2)", nullable: false, key: null },
    ],
  } as Record<string, unknown[]>,
  routines: [
    {
      name: "top_spenders",
      kind: "procedure",
      returns: null,
      params: [
        { name: "min_total", mode: "IN", dataType: "decimal(12,2)" },
        { name: "max_rows", mode: "IN", dataType: "int" },
      ],
    },
    { name: "ping_poc", kind: "procedure", returns: null, params: [] },
    {
      name: "order_count",
      kind: "function",
      returns: "int",
      params: [{ name: "uid", mode: "IN", dataType: "int" }],
    },
  ],
};

/** MySQL's capabilities: everything this app has ever been able to do. */
export const MYSQL_CAPS = {
  engine: "mysql",
  writes: true,
  transactions: true,
  multiStatement: true,
  delimiterBlocks: true,
  routines: true,
  cancellation: true,
  migrations: true,
  streamingExport: true,
  schemaExport: true,
  scriptFiles: true,
  rowCap: "clientLimit",
  namespaceLabel: "database",
  bulkColumns: true,
  workloadDigests: true,
  diagnose: true,
  derivedTables: true,
};

/** A read-only engine, for testing what the UI must not offer. */
export const READ_ONLY_CAPS = {
  ...MYSQL_CAPS,
  engine: "elasticsearch",
  writes: false,
  // Flyway has no Elasticsearch support, so there is nothing to attach.
  migrations: false,
  transactions: false,
  delimiterBlocks: false,
  routines: false,
  streamingExport: false,
  // An index has a mapping, not a CREATE statement: there is no script that
  // recreates it, so the export must not be offered.
  schemaExport: false,
  scriptFiles: false,
  rowCap: "serverPageSize",
  namespaceLabel: "catalog",
  // No cross-index column query, so autocomplete prefetches names only.
  bulkColumns: false,
  // `POST /_sql` is the only endpoint this engine speaks, and node stats are
  // not behind it — so the performance panel must not be offered (Stage 31).
  workloadDigests: false,
  // Elasticsearch SQL flattens a sub-select or refuses it; an outer GROUP BY
  // is the case its own limitations page names as unsupported.
  derivedTables: false,
};

export const CONN_INFO = {
  id: "c1",
  serverVersion: "8.4.0",
  databases: ["poc"],
  currentDatabase: "poc",
  capabilities: MYSQL_CAPS,
};

/** The schema-side commands, so a tree test declares only what it changes. */
export const schemaBackend: Backend = {
  connect: () => CONN_INFO,
  save_profile: (a) => ({
    profile: { ...(a.profile as object), rememberPassword: false },
    passwordWarning: null,
    passwordStored: false,
  }),
  list_tables: () => SCHEMA.tables,
  list_columns: (a) => SCHEMA.columns[a.table as string] ?? [],
  // What autocomplete asks for: a whole database in one call. Derived from the
  // same fixture the tree is served from, so the two cannot disagree about
  // what this database contains.
  schema_names: () =>
    Object.fromEntries(
      SCHEMA.tables.map((t) => [
        t.name,
        (SCHEMA.columns[t.name] ?? []).map((c) => (c as { name: string }).name),
      ]),
    ),
  list_routines: () => SCHEMA.routines,
  refresh_schema: () => null,
  use_database: () => null,
  // Pushed on every connection switch. Inert unless the MCP server is running,
  // which it never is in a test — but it is a real command, so an unstubbed one
  // would make every connect log a rejected promise.
  mcp_set_focus: () => null,
  // Text generation lives in Rust and is tested there. What these stubs make
  // checkable is the *arguments* — that the tree asked for the right thing.
  generate_select: (a) =>
    `SELECT *\nFROM \`${a.db}\`.\`${a.table}\`\nLIMIT ${a.limit};\n`,
  generate_drop: (a) => `-- generated\nDROP <${JSON.stringify(a.target)}>;\n`,
  generate_call: (a) => `-- PROCEDURE\nCALL \`${a.db}\`.\`${a.name}\`();\n`,
  table_ddl: (a) =>
    `CREATE TABLE \`${a.table}\` (\n  \`id\` int NOT NULL\n);\n`,
  routine_ddl: (a) =>
    `USE \`${a.db}\`;\nDROP ${String(a.kind).toUpperCase()} IF EXISTS \`${a.name}\`;\nDELIMITER $$\nCREATE ...END$$\nDELIMITER ;\n`,
};

/** Boot, connect through the real dialog, and land with a schema tree. */
/**
 * Wait until the app has wired the window up.
 *
 * `index.html` is a complete static shell, so the buttons exist before any
 * handler is on them — and since `src/boot.ts` fetches the preferences before
 * importing `src/main.ts`, that gap is now an IPC round trip wide rather than
 * nothing. A click inside it lands on a control that does nothing, which shows
 * up as a dialog that never opens.
 *
 * `main.ts` sets `data-ready` on the last line of its module evaluation.
 */
export async function ready(page: Page) {
  await page.locator("html[data-ready]").waitFor();
}

/**
 * Load the app and wait for it to be usable. **Every test navigates this way**
 * rather than calling `goto` itself, so that nothing has to remember the wait.
 */
export async function visit(page: Page) {
  await page.goto("/");
  await ready(page);
}

/** A fresh launch of the same window — the same wait applies. */
export async function relaunch(page: Page) {
  await page.reload();
  await ready(page);
}

export async function connect(page: Page, extra: Backend = {}) {
  await installBackend(page, { ...schemaBackend, ...extra });
  await visit(page);
  await page.click("#btn-connect");
  await page.locator("#conn-dialog").waitFor({ state: "visible" });
  await page.click("#conn-ok");
  await page.locator("#conn-dialog").waitFor({ state: "hidden" });
}

/**
 * Run every statement.
 *
 * Since Stage 38 this is not a button in the toolbar: the run control is a
 * split button whose face runs the statement under the cursor, and `Run all`
 * sits under its caret — deliberately, because running the whole buffer is
 * the act you cannot take back. So reaching it is two clicks, and every test
 * that wants it goes through here rather than repeating the pair.
 */
export async function runAll(page: Page) {
  await page.click("#btn-run-more");
  await page.click("#btn-run-all");
}

/**
 * Copy the selection with its header row.
 *
 * Under the Copy button's caret since Stage 38: "with headers" is a variant
 * of Copy rather than a peer of Export, so it lives in Copy's menu.
 */
export async function copyWithHeaders(page: Page) {
  await page.click("#btn-copy-more");
  await page.click("#btn-copy-head");
}

/** Expand the database node so its groups render. */
export async function openDatabase(page: Page, db = "poc") {
  await page.locator(`.node.db:has-text("${db}")`).click();
  await page.locator('.node.group:has-text("Tables")').waitFor();
}

/** Open a named group and wait for its children. */
export async function openGroup(page: Page, label: string) {
  await page.locator(`.node.group:has-text("${label}")`).click();
}

/** The text of the active editor tab. */
export async function editorText(page: Page): Promise<string> {
  return page.locator("#editor .cm-content").innerText();
}

/** Every command name the UI has invoked so far. */
export async function commandNames(page: Page): Promise<string[]> {
  return (await calls(page)).map((c) => c.cmd);
}

/**
 * Fire a Tauri window event the way the runtime would.
 *
 * `tauri://close-requested` is the one that matters: the app's handler decides
 * whether quitting proceeds, and it is the last chance to write anything down.
 */
export async function fireEvent(page: Page, event: string, payload: unknown = null) {
  await page.evaluate(
    ([event, payload]) =>
      (window as unknown as { __FIRE__: (e: string, p: unknown) => void }).__FIRE__(event, payload),
    [event, payload] as [string, unknown],
  );
}

/**
 * Push messages into the `Channel` an invoke was given.
 *
 * `cmd` names the command whose most recent call carried the channel. The
 * channel arrives in the args as `__CHANNEL__:<id>` — the same shape the real
 * runtime sends — so this reads the id back out of what the app actually sent,
 * rather than out of a stub.
 */
export async function sendOnChannel(
  page: Page,
  cmd: string,
  argName: string,
  messages: unknown[],
) {
  const all = (await calls(page)).filter((c) => c.cmd === cmd);
  const last = all[all.length - 1];
  if (!last) throw new Error(`no call to ${cmd} to answer`);
  // Two shapes, because two things serialise it. The live runtime calls the
  // channel's `toJSON` and sends `__CHANNEL__:<id>`; reading `__CALLS__` back
  // out of the page structured-clones the object instead, which keeps its
  // public `id` and drops the rest. Accept either rather than depend on which.
  const arg = last.args[argName] as unknown;
  const id =
    typeof arg === "string"
      ? Number(arg.replace("__CHANNEL__:", ""))
      : Number((arg as { id?: number } | null)?.id);
  if (!id) {
    throw new Error(`${cmd}.${argName} was not a channel: ${JSON.stringify(arg)}`);
  }

  await page.evaluate(
    ([id, messages]) => {
      const send = (window as unknown as {
        __CHANNEL_SEND__: (i: number, m: unknown) => void;
      }).__CHANNEL_SEND__;
      for (const m of messages as unknown[]) send(id as number, m);
    },
    [id, messages] as [number, unknown[]],
  );
}

/**
 * Open one section of the settings dialog.
 *
 * Settings are vertical tabs, so a control is only clickable once its section
 * is showing. That is a real constraint on the user too, which is why the
 * tests go through the tab rather than reaching past it with `evaluate`.
 */
export async function settingsSection(page: Page, section: string) {
  await page.click(`#set-tab-${section}`);
  await page.locator(`#set-pane-${section}`).waitFor({ state: "visible" });
}
