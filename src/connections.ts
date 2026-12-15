// The connection rail: one icon per connection, click to switch, + to add.
//
// A connection is either *saved* (a profile in connections.json) or *ad hoc*
// (connected once, never written down). Both behave identically while live;
// only ad-hoc ones vanish on quit.
//
// Several connections can be live at once. Switching between them is a change
// of view, not of session — the connection you leave keeps its tabs, its schema
// cache and any query still running on it.

import { api, type Capabilities, type ProfileView, type ConnInfo } from "./api";
import { contextMenu } from "./menu";
import { busyOutline, icon } from "./icons";
import { choose } from "./dialog";

export interface ConnectionEntry {
  profile: ProfileView;
  /** Persisted in connections.json, as opposed to a one-off connection. */
  saved: boolean;
  connected: boolean;
  /**
   * **Something slow is happening to this connection**, whatever it is.
   *
   * Not `connecting`, which it was until Stage 34: closing a connection goes
   * to the server too, and `disconnect` set no flag at all — so hanging up on
   * a server that was not answering looked exactly like a dead button. The
   * state is "an operation is in flight", because that is the question the
   * rail is answering, and every slow path on this class now runs inside
   * `inFlight` rather than remembering to set it. Never persisted.
   */
  busy?: boolean;
  serverVersion: string | null;
  /**
   * What this connection's engine supports. Null until it has connected once —
   * capabilities come from the server, not from the saved profile, so a profile
   * copied from another machine cannot claim the wrong ones.
   */
  capabilities: Capabilities | null;
  /** Populated on connect; drives the schema tree. */
  databases: string[];
  /**
   * The database this connection is on when a tab has not chosen one — the
   * profile named it, or it is the server's default.
   *
   * `connect` has reported it since Stage 2 and nothing read it, so a tab
   * started out claiming no database while its session was already on one.
   * Autocomplete is what noticed: it had nothing to describe until somebody
   * clicked a database in the tree.
   */
  currentDatabase: string | null;
}

export interface ConnectionHooks {
  onActivate: (entry: ConnectionEntry) => void;
  /**
   * The live connection you are already on was clicked again.
   *
   * `activate` returns early on that click, so until Stage 40 it was the one
   * button in the app that reliably did nothing. A connection and its table
   * list are the same thought, so the app folds the schema pane away and back
   * — but that is the app's decision, not the rail's, which is why this is a
   * hook and not a `toggleSchema` call in here.
   */
  onReselect?: (entry: ConnectionEntry) => void;
  /**
   * Awaited before the connection becomes the visible workspace, because
   * restoring its remembered tabs has to finish first — `setActiveConnection`
   * creates an empty tab for a workspace it finds empty, and would race it.
   */
  onConnected: (entry: ConnectionEntry, info: ConnInfo) => void | Promise<void>;
  /**
   * About to disconnect or delete — return false to abort (unsaved tabs).
   *
   * `keepsTabs` says whether this connection's tabs outlive the drop, which is
   * what decides how much the prompt has to ask about. A saved connection's
   * tabs stay on screen and in the session file; an ad-hoc one's, and those of
   * any connection being deleted, are discarded with it.
   */
  canDrop?: (entry: ConnectionEntry, keepsTabs: boolean) => Promise<boolean>;
  onDisconnected: (entry: ConnectionEntry) => void;
  onRemoved: (entry: ConnectionEntry) => void;
  /**
   * An operation started or finished on some connection.
   *
   * The rail paints itself from `render()`, but the Connect/Disconnect button
   * in the sidebar head is the control a person actually clicks and it lives
   * outside this class. One signal rather than each slow path telling it: the
   * whole point of `inFlight` is that nothing has to remember.
   */
  onBusyChanged?: () => void;
  /** Offered only where the engine has a schema to write out. */
  exportSchema?: (connectionId: string) => void;
  /** Open, attach or create this connection's AI dictionary (Stage 25). */
  dictionary?: (entry: ConnectionEntry) => void;
  notify: (message: string) => void;
}

let seq = 0;
export const newConnectionId = () => `c${++seq}-${Date.now().toString(36)}`;

export const COLOURS = [
  "#3b82f6", // blue
  "#22c55e", // green
  "#f59e0b", // amber
  "#ef4444", // red — the obvious one for production
  "#a855f7", // violet
  "#14b8a6", // teal
  "#64748b", // slate
];

/**
 * The text colour that stays legible on `colour`, as a `var()` the stylesheet
 * resolves — so the two inks live in the palette, not in here.
 *
 * **A threshold, not "whichever wins".** Taking the better of the two flips
 * five of the seven swatches, including blue (3.68 → 3.99) and red
 * (3.76 → 3.90), where it buys almost nothing and changes the look of the two
 * most-used connections. Below 3:1 is where white stops being readable rather
 * than merely imperfect: amber 2.15, green 2.28, teal 2.49 flip; blue, red,
 * violet and slate keep the white they have always had.
 *
 * Any hex is accepted, not just `COLOURS` — a profile is a file a person can
 * edit, so the rule has to answer for a colour nobody here chose.
 */
export function inkOn(colour: string): string {
  return contrastWithWhite(colour) >= 3 ? "var(--on-accent)" : "var(--conn-ink)";
}

/** WCAG relative luminance of `#rgb` or `#rrggbb`; -1 if it is neither. */
function luminance(hex: string): number {
  let h = hex.trim().replace(/^#/, "");
  if (h.length === 3) h = h[0] + h[0] + h[1] + h[1] + h[2] + h[2];
  if (!/^[0-9a-f]{6}$/i.test(h)) return -1;
  const chan = (i: number) => {
    const c = parseInt(h.slice(i, i + 2), 16) / 255;
    return c <= 0.03928 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
  };
  return 0.2126 * chan(0) + 0.7152 * chan(2) + 0.0722 * chan(4);
}

/**
 * White's contrast against `colour`. An unreadable value returns `21`, which
 * keeps white: a colour this cannot parse is not one to make decisions from,
 * and the old behaviour is the safer place to land.
 */
function contrastWithWhite(colour: string): number {
  const l = luminance(colour);
  return l < 0 ? 21 : 1.05 / (l + 0.05);
}

/** Two letters for the rail disc. Names are chosen by the user, so respect them. */
export function initials(name: string): string {
  const words = name.trim().split(/[\s\-_.]+/).filter(Boolean);
  if (words.length === 0) return "?";
  if (words.length === 1) return words[0].slice(0, 2).toUpperCase();
  return (words[0][0] + words[1][0]).toUpperCase();
}

/**
 * How to name this connection's engine in the UI.
 *
 * "MySQL" was hardcoded when there was only one engine. It comes from the
 * server now, so a cluster does not describe itself as MySQL — and an entry
 * that has never connected has no engine to name yet.
 */
/**
 * Where this connection points, in the terms its engine actually uses.
 *
 * MySQL is addressed by host and port, Elasticsearch by a URL. The editor
 * hides the fields the chosen engine does not use, but it does not blank
 * them — so a saved cluster still carries whatever the MySQL half defaulted
 * to, and reading `host:port` off one reported `@localhost:3306` for a server
 * that was never at either.
 *
 * Branches on `kind` rather than on capabilities, deliberately: capabilities
 * arrive with the first successful connection, and this has to be right on a
 * saved profile that has never connected — which is exactly when someone
 * hovers a rail button to find out what it is.
 */
export function address(p: ProfileView): string {
  if (p.kind === "elasticsearch") {
    const user = p.auth?.type === "basic" ? p.auth.user : "";
    const url = p.url || "(no URL)";
    return user ? `${user}@${url}` : url;
  }
  return `${p.user}@${p.host}:${p.port}`;
}

/**
 * What server this is, as a person reads it: `MySQL 8.4.0`, `elasticsearch ?`.
 *
 * **One formatter, two callers** — this tooltip and the connect line in
 * `main.ts`, which used to spell the same thing out itself and had drifted:
 * it had no fallback for a missing version at all. An Elasticsearch account
 * without the `monitor` cluster privilege connects fine and cannot be told the
 * version (Stage 11 §12), so `null` is an ordinary value here and must render
 * as `?` wherever a version is shown.
 *
 * Optional-chained because this is cosmetic: a missing field in a tooltip must
 * not be able to throw on the connect path. It did, once.
 */
export function serverLabel(engine: string | undefined, version: string | null | undefined): string {
  const label = !engine ? "Server" : engine === "mysql" ? "MySQL" : engine;
  return `${label} ${version ?? "?"}`;
}

export class ConnectionManager {
  private entries: ConnectionEntry[] = [];
  private activeId: string | null = null;

  constructor(
    private rail: HTMLElement,
    private hooks: ConnectionHooks,
    private openEditor: (existing?: ConnectionEntry) => void,
  ) {}

  all(): ConnectionEntry[] {
    return this.entries;
  }

  active(): ConnectionEntry | null {
    return this.entries.find((e) => e.profile.id === this.activeId) ?? null;
  }

  get(id: string): ConnectionEntry | undefined {
    return this.entries.find((e) => e.profile.id === id);
  }

  /** Load saved profiles into the rail. They start disconnected. */
  async loadSaved() {
    try {
      const { profiles, warning } = await api.listProfiles();
      if (warning) this.hooks.notify(warning);
      for (const profile of profiles) {
        if (this.get(profile.id)) continue;
        this.entries.push({
          profile,
          saved: true,
          connected: false,
          serverVersion: null,
          capabilities: null,
          databases: [],
          currentDatabase: null,
        });
      }
      this.render();
    } catch (err) {
      this.hooks.notify(String(err));
    }
  }

  upsert(entry: ConnectionEntry) {
    const i = this.entries.findIndex((e) => e.profile.id === entry.profile.id);
    if (i === -1) this.entries.push(entry);
    else this.entries[i] = entry;
    this.render();
  }

  activate(id: string) {
    const entry = this.get(id);
    if (!entry || id === this.activeId) return;
    this.activeId = id;
    this.render();
    this.hooks.onActivate(entry);
  }

/**
   * Outcome of a connection attempt.
   *
   * The error is *returned*, never shown here, because where it belongs depends
   * on who asked: the rail wants it in the results pane, the editor dialog wants
   * it next to the fields the user is about to correct.
   */
  private async attempt(
    entry: ConnectionEntry,
    open: () => Promise<ConnInfo>,
  ): Promise<{ ok: boolean; error?: string }> {
    // Opening a connection is the slowest thing this app does — DNS, TCP, TLS,
    // then MySQL's own handshake. Clicking a saved connection used to give no
    // sign of life until it either appeared or failed, which reads as a broken
    // button rather than as work in progress.
    return this.inFlight(entry, async () => {
      const info = await open();
      entry.connected = true;
      entry.serverVersion = info.serverVersion;
      entry.capabilities = info.capabilities;
      entry.databases = info.databases;
      entry.currentDatabase = info.currentDatabase ?? null;
      // Only now does it join the rail. A failed attempt must leave no trace —
      // otherwise every typo becomes a dead icon the user has to clean up.
      this.upsert(entry);
      await this.hooks.onConnected(entry, info);
      this.activate(entry.profile.id);
      return { ok: true };
    }).catch((err: unknown) => ({ ok: false, error: String(err) }));
  }

  /**
   * Run something slow against `entry`, with the rail saying so.
   *
   * **One state, one painter, one place that clears it.** Opening a
   * connection had this and closing one did not, because each path set its
   * own flag and `disconnect` simply never did — so a hang-up that waited on
   * an unresponsive server showed nothing at all and read as a frozen app.
   * A flag every call site has to remember is a flag some call site forgets,
   * and this is the shape that cannot be forgotten: the state is set by the
   * wrapper, and `finally` clears it on the error path too.
   */
  private async inFlight<T>(entry: ConnectionEntry, run: () => Promise<T>): Promise<T> {
    entry.busy = true;
    this.render();
    this.hooks.onBusyChanged?.();
    try {
      return await run();
    } finally {
      entry.busy = false;
      this.render();
      this.hooks.onBusyChanged?.();
    }
  }

  /** Connect with a password the caller has in hand. */
  connectWith(entry: ConnectionEntry, password: string) {
    return this.attempt(entry, () => api.connect(entry.profile, password));
  }

  /** Connect using the password remembered in the keychain. */
  connectStored(entry: ConnectionEntry) {
    return this.attempt(entry, () => api.connectSaved(entry.profile.id));
  }

  /**
   * Clicking a connection in the rail. Uses the remembered password if there is
   * one, otherwise opens the editor to collect it.
   */
  async connect(entry: ConnectionEntry): Promise<{ ok: boolean; error?: string }> {
    // The question is "do we have what it takes", and there are two separate
    // ways the answer is yes: a secret is stored, or none is needed at all.
    //
    // Only the first was ever asked, which is why a cluster with **no
    // authentication** — nothing to remember, so nothing remembered — opened
    // the connect dialog on every click, forever.
    //
    // `=== false`, not `!`: an absent `needsSecret` means "we do not know", and
    // not knowing must fall back to asking. Keeping `rememberPassword` as an
    // independent reason matters for the same case in reverse — were
    // `needsSecret` ever missing or wrong, gating on it alone would prompt for
    // every remembered password, which is precisely the Stage 2 bug two tests
    // in `regressions.spec.ts` exist to prevent.
    const ready = entry.profile.rememberPassword || entry.profile.needsSecret === false;
    if (entry.saved && ready) {
      const r = await this.connectStored(entry);
      if (!r.ok && r.error) this.hooks.notify(r.error);
      return r;
    }
    this.openEditor(entry);
    return { ok: false };
  }

  /**
   * Close a connection. Answers whether it actually happened.
   *
   * **`removing` is not cosmetic.** A saved connection keeps its tabs through
   * a disconnect and loses them to a delete, and the unsaved prompt has to
   * know which of those it is standing in front of — see `canDrop`.
   */
  async disconnect(entry: ConnectionEntry, opts: { removing?: boolean } = {}): Promise<boolean> {
    const keepsTabs = entry.saved && !opts.removing;
    // The confirmation comes first and is deliberately **outside** the busy
    // state: a dialog waiting on a person is not work in flight, and marking
    // it as such would spin the rail for as long as they take to read it.
    if (this.hooks.canDrop && !(await this.hooks.canDrop(entry, keepsTabs))) return false;
    await this.inFlight(entry, async () => {
      try {
        await api.disconnect(entry.profile.id);
      } catch (err) {
        this.hooks.notify(String(err));
      }
    });
    entry.connected = false;
    entry.serverVersion = null;
    entry.capabilities = null;
    entry.databases = [];
    entry.currentDatabase = null;
    this.hooks.onDisconnected(entry);

    // An ad-hoc connection has nothing to go back to, so it leaves the rail.
    if (!entry.saved) {
      this.entries = this.entries.filter((e) => e.profile.id !== entry.profile.id);
      this.hooks.onRemoved(entry);
      if (this.activeId === entry.profile.id) {
        this.activeId = null;
        const next = this.entries.find((e) => e.connected) ?? this.entries[0];
        if (next) this.activate(next.profile.id);
      }
    }
    this.render();
    return true;
  }

  async remove(entry: ConnectionEntry) {
    // `disconnect` carries its own busy state, so this does not nest one
    // around it — the forget below is local work and the keychain delete is
    // the only slow part, which `inFlight` covers.
    //
    // **And its answer is obeyed.** This used to ignore it, so cancelling the
    // unsaved-work prompt stopped the disconnect and the delete went ahead
    // regardless — taking the tabs, the stored workspace and the unsaved work
    // with it. Cancel has to mean cancel on the path where the work is
    // actually destroyed.
    if (entry.connected && !(await this.disconnect(entry, { removing: true }))) return;
    if (entry.saved) {
      try {
        // The stored password goes with it — an orphaned secret outlives the
        // thing that explained what it was for.
        const warning = await api.deleteProfile(entry.profile.id);
        if (warning) this.hooks.notify(warning);
      } catch (err) {
        this.hooks.notify(String(err));
      }
    }
    this.entries = this.entries.filter((e) => e.profile.id !== entry.profile.id);
    this.hooks.onRemoved(entry);
    if (this.activeId === entry.profile.id) {
      this.activeId = null;
      const next = this.entries[0];
      if (next) this.activate(next.profile.id);
    }
    this.render();
  }

  render() {
    const nodes = this.entries.map((entry) => {
      const el = document.createElement("button");
      el.className =
        "rail-item" +
        (entry.profile.id === this.activeId ? " active" : "") +
        (entry.connected ? " live" : " offline") +
        (entry.busy ? " busy" : "") +
        (entry.saved ? "" : " adhoc");
      el.style.setProperty("--conn-colour", entry.profile.colour);
      el.style.setProperty("--on-conn", inkOn(entry.profile.colour));
      el.textContent = initials(entry.profile.name);
      el.title =
        `${entry.profile.name}\n${address(entry.profile)}\n` +
        (entry.connected
          ? `Connected — ${serverLabel(entry.capabilities?.engine, entry.serverVersion)}`
          : entry.saved
            ? "Saved, not connected"
            : "Not connected") +
        (entry.profile.readOnly ? "\nRead-only — writes are refused" : "") +
        (entry.saved ? "" : "\n(not saved — this connection is one-off)") +
        // Said only where it is true, which is also the only place it is
        // discoverable: the behaviour belongs to the connection you are on.
        (entry.connected && entry.profile.id === this.activeId
          ? "\nClick again to show or hide the schema"
          : "");

      // **Properties of the connection, stacked top-left** (Stage 34 §7).
      //
      // Readable without opening anything, and true whether or not the
      // connection is up — "is this the one that cannot be written to" and
      // "will this vanish when I disconnect" are both asked *before* doing
      // something, which is what separates a property from a count or from
      // activity. Both can hold at once, so they share one container and sit
      // side by side rather than being put in opposite corners.
      const marks: HTMLElement[] = [];
      if (entry.profile.readOnly) {
        el.classList.add("read-only");
        const lock = document.createElement("span");
        lock.className = "rail-mark ro-mark";
        lock.append(icon("lock"));
        marks.push(lock);
      }
      if (!entry.saved) {
        const dot = document.createElement("span");
        dot.className = "rail-mark unsaved";
        marks.push(dot);
      }
      if (marks.length > 0) {
        const box = document.createElement("span");
        box.className = "rail-marks";
        box.append(...marks);
        el.append(box);
      }

      if (entry.busy) {
        el.setAttribute("aria-busy", "true");
        // 9 is `.rail-item`'s own border-radius, which the outline traces.
        el.append(busyOutline(9));
      }

      el.onclick = () => {
        // A second click while the first is still in flight would open a
        // second connection to the same server.
        if (entry.busy) return;
        if (!entry.connected) {
          void this.connect(entry);
        } else if (entry.profile.id === this.activeId) {
          // Already here. `activate` would return early, so this click used to
          // be the one that did nothing at all.
          this.hooks.onReselect?.(entry);
        } else {
          this.activate(entry.profile.id);
        }
      };
      el.oncontextmenu = (e) => {
        e.preventDefault();
        this.contextMenu(e, entry);
      };
      return el;
    });

    const add = document.createElement("button");
    add.className = "rail-add";
    add.textContent = "+";
    add.title = "New connection";
    add.onclick = () => this.openEditor();

    this.rail.replaceChildren(...nodes, add);
  }

  private contextMenu(e: MouseEvent, entry: ConnectionEntry) {
    const at = this.entries.findIndex((x) => x.profile.id === entry.profile.id);
    contextMenu(e, [
      entry.connected
        ? { label: "Disconnect", run: () => void this.disconnect(entry) }
        : { label: "Connect", run: () => void this.connect(entry) },
      // Only where there is a schema to write out. A capability, not the
      // engine's name — see `engine.rs`.
      ...(entry.connected && entry.capabilities?.schemaExport
        ? [{ label: "Export schema…", run: () => this.hooks.exportSchema?.(entry.profile.id) }]
        : []),
      // Offered connected or not? Connected: the starter file is generated
      // from the real table list, and the stale-note check needs a schema to
      // check against. Both want a server.
      ...(entry.connected && this.hooks.dictionary
        ? [
            {
              label: entry.profile.dictionary ? "AI dictionary…" : "Add an AI dictionary…",
              run: () => this.hooks.dictionary?.(entry),
            },
          ]
        : []),
      { label: "Edit…", run: () => this.openEditor(entry) },
      { label: "Duplicate", run: () => this.duplicate(entry) },
      // Disabled rather than absent at the ends: a menu whose items move around
      // is one you have to read every time.
      { label: "Move up", run: () => void this.move(entry, -1), disabled: at <= 0 },
      {
        label: "Move down",
        run: () => void this.move(entry, 1),
        disabled: at < 0 || at >= this.entries.length - 1,
      },
      { label: "Delete", run: () => void this.confirmRemove(entry), danger: true },
    ]);
  }

  /**
   * Move a connection one place along the rail, and remember where it landed.
   *
   * Two menu items rather than a drag, on purpose: a drag needs drop-position
   * feedback and behaves differently under each of the two webviews this app
   * ships on, and the job here is "put the one I use most at the top".
   *
   * The order is written to disk immediately. A reorder that has to be redone
   * after every restart is not a feature, it is a chore.
   */
  private async move(entry: ConnectionEntry, delta: -1 | 1) {
    const at = this.entries.findIndex((x) => x.profile.id === entry.profile.id);
    const to = at + delta;
    if (at < 0 || to < 0 || to >= this.entries.length) return;
    [this.entries[at], this.entries[to]] = [this.entries[to], this.entries[at]];
    this.render();
    await this.persistOrder();
  }

  /**
   * The rail's order, saved.
   *
   * Only the saved ones are named: an ad-hoc connection has no file entry to
   * order, and it still moves in the rail for as long as it exists. Rust keeps
   * anything the list does not mention, so naming a subset cannot delete
   * anything.
   */
  private async persistOrder() {
    const ids = this.entries.filter((x) => x.saved).map((x) => x.profile.id);
    try {
      await api.reorderProfiles(ids);
    } catch (err) {
      this.hooks.notify(String(err));
    }
  }

  private duplicate(entry: ConnectionEntry) {
    this.openEditor({
      ...entry,
      // A copy is a new connection: new id, no stored password of its own.
      profile: {
        ...entry.profile,
        id: newConnectionId(),
        name: `${entry.profile.name} copy`,
        rememberPassword: false,
      },
      connected: false,
      serverVersion: null,
      capabilities: null,
      databases: [],
      currentDatabase: null,
    });
  }

  private async confirmRemove(entry: ConnectionEntry) {
    const notes: string[] = [];
    if (entry.saved && entry.profile.rememberPassword) {
      notes.push("Its saved password will also be removed from the system keychain.");
    }
    if (entry.connected) {
      notes.push("It is currently connected; its tabs will be closed.");
    }
    const pick = await choose(
      `Delete "${entry.profile.name}"?`,
      notes.length ? notes.join(" ") : "This cannot be undone.",
      [
        { value: "cancel", label: "Cancel", primary: true },
        { value: "delete", label: "Delete", danger: true },
      ],
    );
    if (pick === "delete") await this.remove(entry);
  }
}
