// CodeMirror 6 setup: MySQL highlighting, schema-aware autocomplete, and the
// run keybindings. Statement boundaries are never computed here — the editor
// asks the Rust splitter, so execution and cursor detection cannot disagree.

import { EditorState, type Extension } from "@codemirror/state";
import {
  EditorView, keymap, lineNumbers, highlightActiveLine, drawSelection, dropCursor,
  rectangularSelection, crosshairCursor, highlightSpecialChars,
} from "@codemirror/view";
import {
  defaultKeymap, history, historyKeymap, indentWithTab, isolateHistory, redo,
} from "@codemirror/commands";
import {
  autocompletion, acceptCompletion, completionKeymap, closeBrackets, startCompletion,
  completionStatus,
  type Completion, type CompletionContext, type CompletionResult,
} from "@codemirror/autocomplete";
import { search, searchKeymap, highlightSelectionMatches } from "@codemirror/search";
import {
  bracketMatching, syntaxHighlighting, HighlightStyle, indentOnInput,
} from "@codemirror/language";
import { tags as t } from "@lezer/highlight";
import { sql, MySQL, StandardSQL, type SQLDialect, type SQLNamespace } from "@codemirror/lang-sql";
import {
  forceLinting, linter, lintGutter, type Diagnostic as CmDiagnostic,
} from "@codemirror/lint";
import { Compartment } from "@codemirror/state";
import { StreamLanguage } from "@codemirror/language";
import { toml } from "@codemirror/legacy-modes/mode/toml";

const schemaCompartment = new Compartment();

/**
 * Table to column names, as last given to [`setSchema`].
 *
 * Kept separately from `sqlConfig.schema` because [`columnsInScope`] reads it
 * on every keystroke and wants a plain lookup, not a walk of CodeMirror's
 * nested namespace shape.
 *
 * **Keyed `database\0table`, both folded to lower case.** Per database since
 * Stage 27, when the namespace grew to hold the whole server: two databases
 * with a `users` table in them shared one column list before that, and
 * whichever loaded second won. Folded because `FROM Users` found nothing when
 * the server had said `users` — most of what "it does not suggest columns"
 * turned out to mean, since MySQL folds table names to lower case on Windows
 * and macOS and people type them however they like everywhere.
 */
let tableColumns = new Map<string, { table: string; columns: string[] }>();

/** The database an unqualified name belongs to — the tab's own. */
let currentDb = "";

/** Told that something typed `<name>.`, so a caller can load that database. */
let onQualifier: (name: string, arrived: () => void) => void = () => {};

function key(db: string, table: string) {
  return `${db.toLowerCase()}\u0000${table.toLowerCase()}`;
}

/** Statement-ish boundary. Crude on purpose — see [`columnsInScope`]. */
const STATEMENT_BREAK = ";";

/**
 * Tables named in the statement around the cursor, with any alias.
 *
 * A regex over text, not a walk of the syntax tree. The tree would be more
 * correct and is not worth it here: this only ever *adds* suggestions, so
 * being wrong costs an irrelevant option in a list, never a wrong answer or a
 * missing one. The Rust splitter remains the only thing that decides where a
 * statement really begins — this is a completion heuristic and says so.
 */
const TABLE_REF =
  /\b(?:from|join|update|into)\s+([`"\w.$]+)(?:\s+(?:as\s+)?([a-z_]\w*))?/gi;

/** The parts of `` `db`.`orders` ``, unquoted and in order. */
function nameParts(raw: string): string[] {
  return raw
    .split(".")
    .map((p) => p.replace(/[`"]/g, ""))
    .filter((p) => p.length > 0);
}

/**
 * The columns of a table as a statement refers to it — `orders`,
 * `other.orders`, or `` `other`.`orders` ``.
 *
 * An unqualified name means the tab's own database, which is what makes
 * `FROM orders` and `FROM poc.orders` describe the same table rather than one
 * of them describing nothing.
 */
function tableRef(raw: string): { table: string; columns: string[] } | undefined {
  const parts = nameParts(raw);
  const table = parts[parts.length - 1] ?? "";
  const db = parts.length > 1 ? parts[parts.length - 2] : currentDb;
  return tableColumns.get(key(db, table));
}

/**
 * Complete column names.
 *
 * **What `@codemirror/lang-sql` does not do.** Read from its source
 * (`node_modules/@codemirror/lang-sql/dist/index.js`, `completeFromSchema`, on
 * 2026-09-17): it offers columns after `table.` or an alias, and bare columns
 * only for a single configured `defaultTableName`. So the positions people
 * actually type a column in offered table names and keywords instead.
 *
 * Two modes, and the second one is the fix for how SQL is actually typed:
 *
 *   * **The statement names tables** — offer their columns, always, even with
 *     nothing typed yet. The list is short and every entry is certainly
 *     relevant.
 *   * **It names none** — offer every column in the database, but only once at
 *     least one character has been typed. `SELECT` comes before `FROM`, so
 *     while writing a fresh query there is no table in scope and the first
 *     version of this offered nothing at all: `SELECT e` returned `EACH`,
 *     `EDIT`, `EGO`, `ELSE`. Requiring a character keeps an explicit
 *     Ctrl+Space on an empty word from dumping nine hundred names.
 *
 * A column that exists in several tables appears **once**, and says how many
 * rather than naming whichever came first — "id — big" would be a confident
 * answer to a question nobody asked.
 */
function columnsInScope(context: CompletionContext): CompletionResult | null {
  const word = context.matchBefore(/[\w$]+/);
  // **The dot alone is a question** (Stage 38 E3). This used to return null
  // unless something had been typed or Ctrl+Space pressed, so typing `o.`
  // never even reached the qualifier branch below — the schema was not
  // requested until the character *after* the dot, and then was not back
  // until the character after that. Two keystrokes of nothing, which the old
  // comment described as "the keystroke that opened the popup is too early"
  // and which was in fact the whole complaint.
  const afterDot =
    context.pos > 0 && context.state.sliceDoc(context.pos - 1, context.pos) === ".";
  if (!word && !context.explicit && !afterDot) return null;
  const from = word ? word.from : context.pos;

  // After a dot, lang-sql already answers with exactly the right columns, and
  // a second source would add every other table's as well.
  //
  // It can only answer about a database that has been loaded, though, and the
  // prefetch may still be working through them — so the name before the dot is
  // reported, and whoever registered `onQualifier` can go and fetch it. The
  // keystroke that opened the popup is too early; the next one has it.
  if (from > 0 && context.state.sliceDoc(from - 1, from) === ".") {
    const before = context.state.sliceDoc(Math.max(0, from - 130), from - 1);
    const qualifier = /([\w$`"]+)\s*$/.exec(before)?.[1];
    // Report the name so whoever owns the connection can fetch it, and open
    // the popup when it lands — guarded on the caret not having moved, since
    // a list appearing under a cursor that has gone elsewhere is worse than
    // one that arrived late. `refreshCompletionIfOpen` covers the case where
    // a popup is already open; this covers the case where there is none to
    // refresh, which is the one the dot alone produces.
    if (qualifier) {
      const view = context.view;
      const at = context.pos;
      onQualifier(nameParts(qualifier).pop() ?? "", () => {
        if (!view || view.state.selection.main.head !== at) return;
        startCompletion(view);
      });
    }
    return null;
  }

  const doc = context.state.doc.toString();
  const start = doc.lastIndexOf(STATEMENT_BREAK, context.pos - 1) + 1;
  const end = doc.indexOf(STATEMENT_BREAK, context.pos);
  const statement = doc.slice(start, end === -1 ? doc.length : end);

  // Right after FROM/JOIN/INTO/UPDATE the thing being typed is a *table*, so
  // say nothing: a column boosted above the table it belongs to would put
  // `order_id` ahead of `orders` in `FROM ord`.
  if (/\b(?:from|join|into|update)$/i.test(doc.slice(start, from).trimEnd())) return null;

  const named: { table: string; columns: string[] }[] = [];
  TABLE_REF.lastIndex = 0;
  for (let m = TABLE_REF.exec(statement); m; m = TABLE_REF.exec(statement)) {
    const found = tableRef(m[1]);
    if (found && !named.includes(found)) named.push(found);
  }

  // Something typed, or Ctrl+Space pressed. Both mean "show me what there is";
  // what is excluded is the popup that opens by itself with an empty word,
  // where nine hundred column names would be noise nobody asked for.
  //
  // **The fallback is this database only**, though the namespace now holds the
  // whole server: every column on a twelve-database server is twenty-seven
  // thousand options, and a statement that names no table is almost always
  // about the database you are on. Qualified work is served by the path above,
  // which reads the table the statement actually named.
  //
  // **And it waits for a second character** (Stage 38 E4). One letter against
  // every column in the database is a list whose first page is noise however
  // it is sorted — `a` matches `created_at`, `name`, `parent_id` and four
  // hundred others, and no ranking rescues that. Two letters cuts it to
  // something a person can read, and the cost is one keystroke in the case
  // where the statement has not said what it is about yet.
  //
  // A named table is not held to this: those lists are tens of columns, not
  // thousands, and one letter is a reasonable question to ask of them.
  // `context.explicit` is Ctrl+Space, which means "show me everything" and is
  // never second-guessed.
  const typed = context.pos - from;
  const asked = typed > 0 || context.explicit;
  const FALLBACK_MIN_CHARS = 2;
  const broadEnough = context.explicit || typed >= FALLBACK_MIN_CHARS;
  const everything = [...tableColumns.entries()]
    .filter(([k]) => k.startsWith(`${currentDb.toLowerCase()}\u0000`))
    .map(([, v]) => v);
  const sources = named.length ? named : asked && broadEnough ? everything : [];
  if (!sources.length) return null;

  // Which tables each name belongs to, in the order the schema gave them.
  const where = new Map<string, string[]>();
  for (const { table, columns } of sources) {
    for (const column of columns) {
      const tables = where.get(column);
      if (!tables) where.set(column, [table]);
      else if (!tables.includes(table)) tables.push(table);
    }
  }
  if (!where.size) return null;

  const options: Completion[] = [...where].map(([column, tables]) => ({
    label: column,
    type: "property",
    detail: tables.length === 1 ? tables[0] : `${tables.length} tables`,
    // Above keywords, which `lang-sql` already ranks at -1, and above a column
    // that merely exists somewhere in the database when this statement names
    // the table it belongs to.
    boost: named.length ? 2 : 1,
  }));
  return { from, options, validFor: /^[\w$]*$/ };
}

/**
 * The SQL configuration currently in force, remembered because the two things
 * that change it arrive separately: the schema loads when the tree is expanded,
 * and the dialect changes when the active tab does. Reconfiguring for one must
 * not throw away the other.
 */
let sqlConfig: {
  dialect: SQLDialect;
  schema?: SQLNamespace;
  /** The database an unqualified name belongs to. See [`setSchema`]. */
  defaultSchema?: string;
} = {
  dialect: MySQL,
};

/**
 * Which CodeMirror dialect an engine's name maps to.
 *
 * `StandardSQL` for anything that is not MySQL, because the difference that
 * actually shows is quoting: MySQL highlights `` `backticks` `` as identifiers
 * and Elasticsearch uses `"double quotes"`, which MySQL's dialect reads as a
 * string. The tab has carried a `dialect` field since Stage 1 — it was written
 * to the session file and restored, and then never read by anything.
 */
export function dialectFor(name: string | null | undefined): SQLDialect {
  return name === "mysql" || name === undefined || name === null ? MySQL : StandardSQL;
}
const lintCompartment = new Compartment();
/**
 * Whether long lines wrap, or scroll sideways.
 *
 * In a compartment rather than fixed, because the right answer depends on
 * what is in the buffer. Wrapping is right for reading a statement someone
 * else wrote; it is wrong for a generated `INSERT` with four hundred columns,
 * where one logical line becomes a screenful and the line numbers stop
 * lining up with anything. On by default, as it has been since Stage 1.
 */
const wrapCompartment = new Compartment();

/**
 * The editor follows the app's theme tokens rather than carrying its own
 * colours, so switching themes needs no work here.
 *
 * The `dark` flag is the exception: it is a CodeMirror *facet*, not CSS, and
 * extensions consult it — lint tooltips in particular pick their own styling
 * from it. So the theme lives in a compartment and the flag is swapped when the
 * theme changes; the rules themselves are identical.
 */
/**
 * Syntax colours, as CSS variables.
 *
 * This replaces CodeMirror's `defaultHighlightStyle`, whose colours are fixed
 * and **written for a light background**. They were being used on the dark
 * theme too, where — measured, not guessed — keywords came out at 1.81:1
 * against `--bg`, comments at 2.69 and numbers at 2.54. The dark theme's editor
 * had never actually been legible; nothing said so because the app's own chrome
 * followed the theme correctly and the text merely looked dim.
 *
 * Every colour is a token, for the same reason every colour in `styles.css` is:
 * a literal is a colour that cannot follow the theme. The pleasant consequence
 * is that an editor theme becomes a block of custom properties and no code at
 * all — see `--syn-*` and `data-editor-theme` in `styles.css`.
 *
 * The tags are the ones `@codemirror/lang-sql` actually emits, read from the
 * package rather than guessed: anything it never produces would be a rule that
 * looks like it works, which is a mistake this file has already made once.
 */
const appHighlightStyle = HighlightStyle.define([
  { tag: t.keyword, color: "var(--syn-keyword)" },
  { tag: [t.string, t.special(t.string)], color: "var(--syn-string)" },
  { tag: [t.number, t.bool, t.null], color: "var(--syn-number)" },
  { tag: [t.lineComment, t.blockComment], color: "var(--syn-comment)", fontStyle: "italic" },
  { tag: [t.name, t.special(t.name)], color: "var(--syn-name)" },
  { tag: t.typeName, color: "var(--syn-type)" },
  // Standard function names — `COUNT`, `NOW` — which the SQL grammar tags as a
  // "standard" name rather than as a function.
  { tag: t.standard(t.name), color: "var(--syn-function)" },
  {
    tag: [t.operator, t.punctuation, t.brace, t.paren, t.squareBracket],
    color: "var(--syn-punct)",
  },
]);

const themeRules = {
  "&": { height: "100%", backgroundColor: "var(--bg)", color: "var(--fg)" },
  // Currently inert, and kept deliberately: `drawSelection` forces
  // `caret-color: transparent !important` on `.cm-content` and paints the
  // caret itself as `.cm-cursor`, whose colour comes from CodeMirror's base
  // theme (black / #ddd, both of which are right here — measured). This is the
  // fallback if `drawSelection` is ever removed.
  ".cm-content": { caretColor: "var(--fg)" },
  ".cm-gutters": {
    backgroundColor: "var(--bg-raised)",
    color: "var(--fg-dim)",
    border: "none",
  },
  // Translucent, and it must stay that way: the selection layer is painted
  // *behind* the lines, so an opaque active line hides the selection on the one
  // line a short selection is always on. See --editor-active-line.
  ".cm-activeLine": { backgroundColor: "var(--editor-active-line)" },
  ".cm-activeLineGutter": { backgroundColor: "var(--chip-bg)" },
  // Selection, at the specificity CodeMirror's own base theme uses.
  //
  // This was written as `&.cm-focused .cm-selectionBackground` and **never
  // applied**: the base theme's rule is
  // `&dark.cm-focused > .cm-scroller > .cm-selectionLayer .cm-selectionBackground`
  // — five classes to our three — so it won every time, and a focused selection
  // was drawn in its default `#233`. On the light theme that is a visible (if
  // wrong) lavender; on the dark theme it is #233 on a #16181d background,
  // which is to say invisible. Select-all looked like it did nothing.
  //
  // Matching the selector shape exactly is what fixes it, and the reason the
  // long form is written out rather than tidied: it is not decoration, it is
  // the specificity. `selection_is_visible_in_both_themes` measures the result.
  "&.cm-focused > .cm-scroller > .cm-selectionLayer .cm-selectionBackground": {
    backgroundColor: "var(--sel-editor-bg)",
  },
  // The editor is not focused — clicking into the grid, say. Two classes,
  // because the base theme's blurred rule (`&dark .cm-selectionBackground`)
  // has two. Dimmer, so it reads as "this was selected" rather than "this is".
  "& .cm-selectionBackground": { backgroundColor: "var(--sel-editor-bg-blur)" },
} as const;

const darkTheme = EditorView.theme(themeRules, { dark: true });
const lightTheme = EditorView.theme(themeRules, { dark: false });
const themeCompartment = new Compartment();

export interface EditorHooks {
  onRunStatement: () => void;
  onRunAll: () => void;
  /** Lay the buffer — or the selection — out. Never runs anything. */
  onFormat: () => void;
  /** Fired on every document change, so the tab bar can refresh its dirty dot. */
  onDocChanged?: () => void;
}

/**
 * Extensions are built once and shared by every tab's `EditorState`.
 *
 * Each tab owns a full `EditorState`, which is what carries its undo history —
 * that is why undo in one tab cannot reach into another. They must all be built
 * from the *same* extension array so the compartments below refer to the same
 * identities across tabs.
 */
let sharedExtensions: Extension[] | null = null;

/**
 * A fresh state for a new tab, wired with the same extensions as every other.
 *
 * Compartment contents (schema, linting) are per-state, so whoever swaps states
 * must re-apply them afterwards — see `setSchema` / `setLinting`.
 */
/**
 * `cursor` is clamped rather than trusted: it can come from a restored session
 * whose file changed on disk while the app was closed, and an out-of-range
 * offset makes `EditorState.create` throw — which at boot means no editor at
 * all.
 */
export function createEditorState(doc: string, cursor?: number): EditorState {
  if (!sharedExtensions) {
    throw new Error("createEditor() must run before createEditorState()");
  }
  const selection =
    cursor === undefined
      ? undefined
      : { anchor: Math.max(0, Math.min(cursor, doc.length)) };
  return EditorState.create({ doc, selection, extensions: sharedExtensions });
}

export function createEditor(parent: HTMLElement, hooks: EditorHooks): EditorView {
  const runKeys = keymap.of([
    { key: "Mod-Enter", preventDefault: true, run: () => (hooks.onRunStatement(), true) },
    { key: "Mod-Shift-Enter", preventDefault: true, run: () => (hooks.onRunAll(), true) },
    // What every other editor calls Format Document. `Mod-Shift-f` is free:
    // CodeMirror's search keymap binds Mod-f, Mod-g, Mod-d and Mod-Shift-l,
    // and nothing here binds this.
    { key: "Mod-Shift-f", preventDefault: true, run: () => (hooks.onFormat(), true) },
  ]);

  /**
   * **Tab accepts a completion. Enter never does.**
   *
   * CodeMirror's `completionKeymap` puts `acceptCompletion` on Enter and binds
   * nothing to Tab. In a SQL buffer that is the wrong way round: the popup
   * opens on its own while you type, so Enter — the key you press to start the
   * next line — silently becomes "accept whatever is highlighted", and you get
   * an identifier you never chose instead of a newline. Tab is the key every
   * other editor uses for this, and it is not the key anyone presses to mean
   * something else here.
   *
   * `acceptCompletion` **returns false when no completion is open**, so Tab
   * falls through to `indentWithTab` in the keymap below and still indents.
   * That is also why this sits before that one: earlier is higher precedence.
   *
   * `autocompletion({ defaultKeymap: false })` is what stops CodeMirror adding
   * Enter back — its own binding is registered at `Prec.highest`, so filtering
   * the array alone would not have been enough.
   */
  const completionKeys = keymap.of([
    { key: "Tab", run: acceptCompletion },
    // Everything else the popup needs — Escape to dismiss, arrows to move —
    // kept exactly as CodeMirror ships it, minus the one binding above.
    ...completionKeymap.filter((b) => b.key !== "Enter"),
  ]);

  const extensions: Extension[] = [
    lineNumbers(),
    history(),
    bracketMatching(),
    closeBrackets(),
    highlightActiveLine(),
    autocompletion({
      defaultKeymap: false,

      // --- Stage 38 E6: the timing, chosen rather than inherited.
      //
      // Of seventeen options this call used to set exactly one. The three
      // delays below were at their defaults, which is a decision nobody made.
      //
      // `activateOnTypingDelay` stays at the default 100ms on purpose, and
      // the documentation says why: it is right "unless your completion
      // source is very slow and/or doesn't use validFor". `columnsInScope`
      // is synchronous and does set `validFor`, so both escape clauses miss.
      activateOnTypingDelay: 100,
      // 75ms is the default and it is there so that keys pressed before you
      // could have seen the popup do not go to it. Raised a little, because
      // the popup now has a shadow and a border to notice and the cost of
      // being wrong is a keystroke landing in a list you had not read.
      interactionDelay: 90,
      // One source is synchronous and the dialect's is too, so nothing is
      // ever waited for and this never fires. Set so that it is a decision
      // rather than a default, and so a future async source has to come here
      // and think about it.
      updateSyncTime: 100,

      // --- Stage 38 E4: a ceiling.
      //
      // The grid holds 5,000 rows and a popup holds about twelve. Rendering
      // every column of a database into a list nobody can scroll usefully is
      // the kind of generosity that reads as a bug.
      maxRenderedOptions: 120,

      // --- Stage 38 E5: ties break on something better than the alphabet.
      //
      // CodeMirror sorts by match score and then by `compareCompletions`,
      // which defaults to `localeCompare` — so among equally good matches you
      // got the alphabet. `state` before `status` when you typed `stat`, with
      // nothing about either suggesting which you meant.
      //
      // Two rules, in order:
      //
      //   1. **Boost wins.** `columnsInScope` already scores a column of a
      //      table this statement names above one that merely exists in the
      //      database, and `lang-sql` ranks keywords below both. That
      //      ordering was being thrown away on every tie.
      //   2. **Then the shorter name.** Of two columns that match equally
      //      well, the shorter is the one you were more likely typing toward:
      //      `status` over `status_changed_at`. Alphabetical only decides
      //      what is left.
      compareCompletions: (a, b) =>
        (b.boost ?? 0) - (a.boost ?? 0) ||
        a.label.length - b.label.length ||
        a.label.localeCompare(b.label),

      // Fuzzy matching stays ON. `filterStrict` would mean `id` no longer
      // offered `order_id`, and matching inside a name is most of what makes
      // completion worth having on columns named the way real ones are.
      filterStrict: false,
    }),
    // An extra completion source beside the dialect's own, rather than an
    // `override` that would replace it: keywords, tables and dotted columns
    // all still come from `@codemirror/lang-sql`, and this adds only the bare
    // column names it does not offer.
    EditorState.languageData.of(() => [{ autocomplete: columnsInScope }]),
    syntaxHighlighting(appHighlightStyle, { fallback: true }),

    // The rest of what a text editor is expected to be. These were missing, and
    // their absence is invisible until someone reaches for one: without
    // `search` there is no Ctrl+F at all, and a SQL buffer long enough to need
    // scrolling is long enough to need finding.
    search({ top: true }),
    highlightSelectionMatches(),
    drawSelection(),
    dropCursor(),
    indentOnInput(),
    highlightSpecialChars(),
    rectangularSelection(),
    crosshairCursor(),
    EditorState.allowMultipleSelections.of(true),

    // Run keys come first so they win over the default keymap.
    runKeys,
    completionKeys,
    // Redo, spelled the way every editor spells it. `historyKeymap` binds
    // Ctrl+Shift+Z only on the platforms it recognises as Linux, and Ctrl+Y
    // only where it does not — so on any platform one of the two habits fails.
    // Binding both, unconditionally, costs nothing and surprises nobody.
    keymap.of([
      { key: "Mod-Shift-z", preventDefault: true, run: redo },
      { key: "Mod-y", preventDefault: true, run: redo },
    ]),
    keymap.of([
      ...defaultKeymap, ...historyKeymap, ...searchKeymap, indentWithTab,
    ]),
    schemaCompartment.of(sql({ ...sqlConfig, upperCaseKeywords: true })),
    lintCompartment.of([]),
    themeCompartment.of(darkTheme),
    wrapCompartment.of(EditorView.lineWrapping),
    EditorView.updateListener.of((u) => {
      if (u.docChanged) hooks.onDocChanged?.();
    }),
  ];

  sharedExtensions = extensions;
  return new EditorView({ parent, state: createEditorState(STARTER_DOC) });
}

export const STARTER_DOC =
  "-- Ctrl+Enter runs the statement under the cursor (or the selection).\n" +
  "-- Ctrl+Shift+Enter runs the whole buffer.\n" +
  "-- Ctrl+T new tab · Ctrl+W close · Ctrl+Tab next\n" +
  "-- Ctrl+J results · Ctrl+Shift+M migrations · Ctrl+K assistant\n" +
  "-- Ctrl+F find · Ctrl+Shift+F format · Ctrl+Z undo · Ctrl+Shift+Z redo\n" +
  "-- Tab accepts a suggestion · Esc dismisses it\n\n" +
  "SELECT 1;\n";

export type LintSource = (view: EditorView) => Promise<CmDiagnostic[]>;

/**
 * Turn advisory linting on or off.
 *
 * The linter has no veto: it contributes squiggles and gutter marks and
 * nothing else. Run is never disabled by a diagnostic.
 */
export function setLinting(view: EditorView, source: LintSource | null, delay = 300) {
  view.dispatch({
    effects: lintCompartment.reconfigure(
      source ? [linter(source, { delay }), lintGutter()] : [],
    ),
  });
}

/**
 * Wrap long lines, or let them scroll sideways.
 *
 * Like `setLinting`, this lives in a compartment and compartments are
 * **per-state**, so a new tab starts at the initial value and the caller has
 * to re-apply after swapping states. That is why it hangs off the same place
 * `applyLintSetting` does rather than being set once at boot.
 */
export function setLineWrapping(view: EditorView, on: boolean) {
  view.dispatch({
    effects: wrapCompartment.reconfigure(on ? EditorView.lineWrapping : []),
  });
}

/**
 * Re-run the linter now, without waiting for the next edit.
 *
 * Needed because linting is schema-aware: when the sidebar loads a table's
 * columns, diagnostics computed against the previously-empty cache are stale
 * and would keep showing "unknown table" until the user typed something.
 */
export function refreshLint(view: EditorView) {
  forceLinting(view);
}

/** Feed the schema cache into autocomplete as tables load in the sidebar. */
/**
 * Put the editor into TOML, for a dictionary tab — **not SQL**.
 *
 * The same compartment the SQL language lives in, because a buffer has one
 * language: leaving `sql()` in place and adding TOML would highlight a
 * dictionary's `[tables.orders]` as a SQL expression and offer it table names
 * for completion.
 *
 * `StreamLanguage` over `@codemirror/legacy-modes`, which is CodeMirror's own
 * package for exactly this — TOML needs a tokenizer, not a parser, and there
 * is no Lezer grammar for it in the family.
 */
export function setPlainToml(view: EditorView) {
  tableColumns = new Map();
  currentDb = "";
  view.dispatch({
    effects: schemaCompartment.reconfigure(StreamLanguage.define(toml)),
  });
}

/**
 * The schema autocomplete works from: **a namespace of databases**, each
 * holding its tables, each holding its columns.
 *
 * `defaultSchema` is the database an unqualified name belongs to, and the two
 * arguments are a pair rather than a convenience. Read from
 * `@codemirror/lang-sql` 6.10.0's source (`dist/index.js`,
 * `completeFromSchema`, 2026-10-27): the completer walks the dotted path
 * before the cursor through a tree of levels, and **falls back to
 * `defaultSchema` when the first segment is not a level** — which is what
 * makes `FROM orders` and `FROM poc.orders` both complete from one namespace.
 *
 * A flat `{table: [columns]}` map is what this used to be given, and it made
 * every qualified name dead: typing `poc.` — the database already selected —
 * offered nothing at all, and neither did `FROM poc.orders o` then `o.`,
 * because an alias resolves to the full dotted path. Measured before the
 * change, in the real editor, with `poc` selected:
 *
 * | typed | offered |
 * | --- | --- |
 * | `FROM poc.` | nothing |
 * | `FROM poc.orders.` | nothing |
 * | `SELECT o.` after `FROM poc.orders o` | nothing |
 *
 * All three answer now, and `FROM ` gained the database names.
 */
export function setSchema(view: EditorView, schema: SQLNamespace, defaultSchema?: string) {
  sqlConfig = { ...sqlConfig, schema, defaultSchema };
  currentDb = defaultSchema ?? "";
  // The same names in the shape `columnsInScope` needs. Tables whose columns
  // have not been loaded are present with an empty list, and simply contribute
  // nothing.
  tableColumns = new Map();
  for (const [db, tables] of Object.entries(schema as Record<string, unknown>)) {
    if (!tables || Array.isArray(tables) || typeof tables !== "object") continue;
    for (const [table, cols] of Object.entries(tables as Record<string, unknown>)) {
      tableColumns.set(key(db, table), {
        table,
        columns: Array.isArray(cols)
          ? (cols as string[]).filter((c) => typeof c === "string")
          : [],
      });
    }
  }
  applySqlConfig(view);
}

/**
 * Ask the completion sources again, if and only if a popup is already open
 * (Stage 38 E3).
 *
 * **The fix for "the keystroke that asked is too early".** Typing `o.` used to
 * offer nothing, because the columns were still being fetched, and only the
 * *next* keystroke saw them — which the old comment here described as the
 * intended behaviour and which was in fact the complaint.
 *
 * Called when a schema lands rather than from the asking path, because the
 * asking path cannot see every case: when the background prefetch is already
 * loading that database, the catch-up load declines as a duplicate and there
 * is nothing to hang a callback on. A schema arriving is the one event common
 * to every route.
 *
 * `completionStatus` being non-null is the whole guard. It means a popup is
 * open at the caret now, so re-asking cannot surprise anybody — no popup
 * appears where there was none, and nothing opens under a cursor that has
 * moved on.
 */
export function refreshCompletionIfOpen(view: EditorView) {
  if (completionStatus(view.state) === null) return;
  startCompletion(view);
}

/**
 * Register what to do when something types `<name>.` and the namespace has
 * nothing under that name.
 *
 * The editor does not know what a database is or how to fetch one; it only
 * knows a name was qualified. Whoever owns the connection decides whether that
 * name is worth a query.
 */
export function setSchemaLoader(load: (name: string, arrived: () => void) => void) {
  onQualifier = load;
}

/**
 * Highlight this tab's SQL the way its engine writes it.
 *
 * Called on tab activation, so switching between a MySQL tab and a cluster tab
 * changes the quoting rules with it.
 */
export function setDialect(view: EditorView, name: string | null | undefined) {
  const dialect = dialectFor(name);
  if (dialect === sqlConfig.dialect) return;
  sqlConfig = { ...sqlConfig, dialect };
  applySqlConfig(view);
}

function applySqlConfig(view: EditorView) {
  view.dispatch({
    effects: schemaCompartment.reconfigure(sql({ ...sqlConfig, upperCaseKeywords: true })),
  });
}

/** Selected text, or null when the selection is empty/whitespace. */
export function selectedText(view: EditorView): string | null {
  const { from, to } = view.state.selection.main;
  if (from === to) return null;
  const text = view.state.sliceDoc(from, to);
  return text.trim() ? text : null;
}

/**
 * Select `from..to` and bring it into view.
 *
 * Here rather than in `main.ts` because CodeMirror's `EditorView` is a value
 * only inside this module — everywhere else it is a type, which is what keeps
 * the editor's API one surface instead of an import scattered through the app.
 */
export function selectRange(view: EditorView, from: number, to: number) {
  view.dispatch({
    selection: { anchor: from, head: to },
    effects: EditorView.scrollIntoView(from, { y: "center" }),
  });
  view.focus();
}

export function docText(view: EditorView): string {
  return view.state.doc.toString();
}

/**
 * Cursor position as a BYTE offset. The Rust splitter reports byte offsets,
 * and CodeMirror counts UTF-16 code units — they diverge the moment a non-ASCII
 * character appears in the buffer, so this conversion is mandatory, not
 * cosmetic.
 */
export function cursorByteOffset(view: EditorView): number {
  const head = view.state.selection.main.head;
  const prefix = view.state.sliceDoc(0, head);
  return new TextEncoder().encode(prefix).length;
}

/**
 * Replace a range as **one undo step of its own**.
 *
 * `isolateHistory` is the whole point. CodeMirror groups nearby edits by time,
 * so a reformat arriving within half a second of the last keystroke merges into
 * that typing — and Ctrl+Z then throws away both, which for an action people
 * reach for speculatively is the wrong answer twice over. Isolating it makes
 * "one undo puts it back" true, and a test says so.
 */
export function replaceRange(
  view: EditorView,
  range: { from: number; to: number; insert: string; cursor: number },
) {
  view.dispatch({
    changes: { from: range.from, to: range.to, insert: range.insert },
    selection: { anchor: range.cursor },
    annotations: isolateHistory.of("full"),
  });
  view.focus();
}

export function insertAtCursor(view: EditorView, text: string) {
  const { from, to } = view.state.selection.main;
  view.dispatch({
    changes: { from, to, insert: text },
    selection: { anchor: from + text.length },
  });
  view.focus();
}

/**
 * Tell CodeMirror which way the theme went.
 *
 * Only the `dark` facet actually changes — the colours are tokens and follow on
 * their own — but that facet decides how tooltips and panels are drawn, and a
 * light-mode lint tooltip drawn dark is the sort of thing nobody reports and
 * everybody notices.
 */
export function setEditorTheme(view: EditorView, dark: boolean) {
  view.dispatch({
    effects: themeCompartment.reconfigure(dark ? darkTheme : lightTheme),
  });
}
