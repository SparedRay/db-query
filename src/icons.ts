// The schema tree's icons.
//
// # Why these are drawn here rather than taken from a pack
//
// The tree used to mix **emoji** (🗄 database, 👁 view, 🔑 key) with **text
// glyphs** (▦ ƒ ⚙ ·). Three things went wrong with that, none of which a
// different set of characters would have fixed:
//
//   * Emoji are rendered by the system's emoji font, in colour. They ignore
//     `color: var(--fg-dim)`, so half the tree was grey and half was not.
//   * Every character has its own advance width, so the labels beside them
//     started at different x positions — the "Tables / Views / Procedures"
//     column visibly failed to line up.
//   * Which glyphs are available, and whether one renders as text or as emoji,
//     differs across Linux, Windows and macOS. `⚙` in particular flips to a
//     colour emoji on some platforms and not others.
//
// An icon *pack* would fix all three, at the cost of a dependency and a licence
// obligation for seven shapes. These are simple enough to draw: one 16-unit
// grid, one stroke width, `currentColor` throughout — so they inherit the
// theme, scale with the font, and occupy exactly the same box as each other.

/** Every icon the tree can draw. */
export type IconName =
  | "database"
  | "table"
  | "view"
  | "procedure"
  | "function"
  | "key"
  | "column"
  // The migrations pane's rail button: a stack of layers, which is what an
  // ordered set of migrations looks like.
  | "migrations"
  // The schema pane's rail button: a panel with a column down its left, which
  // is the shape of the thing being shown and hidden rather than of what is
  // in it. A database cylinder here would say "connection", which is what the
  // rail above it already means.
  | "sidebar"
  // The performance panel's rail button: a trace with one spike in it, which
  // is what a workload looks like when one shape costs eighty hours and the
  // rest cost minutes. A gauge or a stopwatch would say "how long", and the
  // question this panel answers is "where".
  | "workload"
  // A tab that arrived from an MCP client: an arrow coming down into a tray.
  // It replaced a bare `\u2197`, which was read as decoration rather than as
  // a direction, and which said nothing about *where* from.
  | "inbound"
  // Not a tree icon: the rail's mark for a connection that refuses writes.
  // Drawn here anyway, because the reasons in this file's header — one grid,
  // one stroke width, `currentColor` — are exactly why it should not be an
  // emoji padlock on a 32px button.
  | "lock"
  // One per column-type family (`src/coltype.ts`). A column's type is already
  // written beside it; these are for reading the shape of a table at a glance
  // rather than for reading the type.
  | "type-numeric"
  | "type-text"
  | "type-temporal"
  | "type-bool"
  | "type-binary"
  | "type-object"
  // Chrome, for the same reason as the tree: `✦` and `↺` and `◴` are glyphs
  // with thin font coverage, and a missing one renders as a hollow box.
  | "chevron"
  // The dock heads' width control (§6.16). A *double* chevron, because one
  // chevron is already the schema tree's twisty and the picker's caret: those
  // open something, this moves an edge. Drawn pointing right and rotated
  // 180° by CSS while the dock is collapsed, so the two directions cannot
  // drift apart the way two drawings would.
  | "chevrons"
  // "Clear this conversation". A bin rather than a cross, which is already
  // `close`, and rather than a word, which is what every other control in
  // these heads stopped being.
  | "trash"
  | "refresh"
  | "settings"
  | "history"
  | "assistant"
  // Stage 23's rail button: a document with a play mark on it. Not a bare play
  // triangle, which would read as "run the editor's query" — the button is
  // about *files*, and the page behind the mark is the part that says so.
  | "run-files"
  | "close"
  // Stage 38. The editor head and the result bar, where every control now
  // carries a glyph and the word beside it is a preference. Drawn on the same
  // 16-unit grid as the rest so they share a box with the tree's icons and
  // inherit the theme the same way.
  //
  // `run` and `runAll` are filled rather than stroked: a 10px outlined
  // triangle at 1.3 stroke is mostly hole, and these two are the controls a
  // person aims at most.
  | "run"
  | "runAll"
  | "cancel"
  | "format"
  // A stopwatch, not a trace with a spike — `workload` is already that, and
  // two icons meaning "measurement" would be worse than one being less apt.
  | "diagnose"
  | "autoLimit"
  | "lint"
  | "wrap"
  | "timeout"
  | "copy"
  | "export"
  // Stage 39, the migrations pane: the tick in the box that marks a migration
  // as applied without running it. It began as an arc hopping over a dot —
  // "gone past without being touched" — which drew well at 16px and not at
  // all inside a 15px checkbox, where the only thing a glyph has to say is
  // whether the box is ticked.
  | "check"
  // Stage 40.1: keeping a chart on screen. A drawing pin seen from the side —
  // a head, a shaft and a point — rather than the map marker the word also
  // means, because what this does is hold a thing in place on a page and not
  // mark a location on one.
  | "pin";

/**
 * Path markup per icon, on a 16×16 grid.
 *
 * Stroked rather than filled, apart from the column dot, which is too small for
 * a stroke to read at 14px.
 */
const PATHS: Record<IconName, string> = {
  // A cylinder: the shape every database has used since before we were here.
  database:
    '<ellipse cx="8" cy="4.2" rx="5.3" ry="2.2"/>' +
    '<path d="M2.7 4.2v7.6c0 1.2 2.4 2.2 5.3 2.2s5.3-1 5.3-2.2V4.2"/>' +
    '<path d="M2.7 8c0 1.2 2.4 2.2 5.3 2.2s5.3-1 5.3-2.2"/>',
  // A grid with a header row, which is what a table looks like here.
  table:
    '<rect x="2.5" y="3" width="11" height="10" rx="1.4"/>' +
    '<path d="M2.5 6.6h11"/><path d="M6.6 6.6V13"/>',
  view: '<path d="M1.7 8S4 4.3 8 4.3 14.3 8 14.3 8 12 11.7 8 11.7 1.7 8 1.7 8z"/><circle cx="8" cy="8" r="1.7"/>',
  // Runnable, and distinct from a function at a glance.
  procedure:
    '<rect x="2.5" y="3" width="11" height="10" rx="1.4"/>' +
    '<path d="M6.6 6.4l3.4 2.6-3.4 2.6z"/>',
  // An italic f with its crossbar — the ƒ this replaces, drawn rather than typed.
  function: '<path d="M5.9 13V5.9c0-1.7 1-2.7 2.5-2.7.5 0 .9.1 1.3.3"/><path d="M4.2 7.6h4.9"/>',
  key: '<circle cx="6" cy="6.1" r="2.7"/><path d="M7.9 8l4.6 4.6"/><path d="M10.6 12.2l1.3-1.3"/>',
  column: '<circle cx="8" cy="8" r="1.5" fill="currentColor" stroke="none"/>',
  // Three stacked plates, the way a versioned pile of changes reads.
  migrations:
    '<path d="M8 2.2l5.6 2.9L8 8 2.4 5.1z"/>' +
    '<path d="M2.4 8L8 10.9 13.6 8"/><path d="M2.4 10.9L8 13.8l5.6-2.9"/>',
  // A padlock, shackle closed.
  lock:
    '<rect x="3.6" y="7" width="8.8" height="6.4" rx="1.4"/>' +
    '<path d="M5.8 7V5.4a2.2 2.2 0 0 1 4.4 0V7"/>',

  // A hash, which is what a number column is called in half the tools that
  // have one.
  "type-numeric":
    '<path d="M6.6 3.4L5.2 12.6"/><path d="M11 3.4L9.6 12.6"/>' +
    '<path d="M3.3 6.6h9.4"/><path d="M3.3 9.6h9.4"/>',
  // A letter, for the types that hold letters.
  "type-text": '<path d="M3.7 12.6L8 3.4l4.3 9.2"/><path d="M5.5 9.6h5"/>',
  // A calendar. The clock was taken by the history button, and two clocks a
  // few pixels apart would be worse than either.
  "type-temporal":
    '<rect x="2.6" y="4" width="10.8" height="9" rx="1.4"/>' +
    '<path d="M2.6 7h10.8"/><path d="M5.7 2.5v2.6M10.3 2.5v2.6"/>' +
    '<circle cx="6.1" cy="10" r=".85" fill="currentColor" stroke="none"/>',
  // A switch, which is the one control that means exactly two states.
  "type-bool":
    '<rect x="2.2" y="5" width="11.6" height="6" rx="3"/>' +
    '<circle cx="10.7" cy="8" r="1.9"/>',
  // "10". Digits this small are a gamble, but these two are the only pair
  // everyone reads as *bytes* rather than as a quantity.
  "type-binary":
    '<path d="M4.4 5.3l1.5-1.1v7.6"/><path d="M4.3 11.8h3.2"/>' +
    '<ellipse cx="11" cy="8" rx="2.1" ry="3.8"/>',
  // Braces: JSON, and the document types that are JSON by another name.
  "type-object":
    '<path d="M6.4 3.3c-1.5 0-1.8.5-1.8 1.9v1.3c0 .9-.4 1.4-1.3 1.5.9.1 1.3.6 1.3 1.5v1.3c0 1.4.3 1.9 1.8 1.9"/>' +
    '<path d="M9.6 3.3c1.5 0 1.8.5 1.8 1.9v1.3c0 .9.4 1.4 1.3 1.5-.9.1-1.3.6-1.3 1.5v1.3c0 1.4-.3 1.9-1.8 1.9"/>',

  // Points right; CSS rotates it 90° when its node is open, so the open and
  // closed states cannot drift apart the way two separate glyphs can.
  chevron: '<path d="M6.2 3.8L10.4 8l-4.2 4.2"/>',
  chevrons: '<path d="M3.4 4.3L7.1 8l-3.7 3.7"/><path d="M8.5 4.3L12.2 8l-3.7 3.7"/>',
  // Lid, handle, tapered body. No ribs down the front: at 16px three more
  // strokes inside a 7px box close into a grey block.
  trash:
    '<path d="M3.3 5.3h9.4"/>' +
    '<path d="M6.3 5.3V4a.9.9 0 0 1 .9-.9h1.6a.9.9 0 0 1 .9.9v1.3"/>' +
    '<path d="M4.8 5.3l.5 7.1a1 1 0 0 0 1 .9h3.4a1 1 0 0 0 1-.9l.5-7.1"/>',
  refresh:
    '<path d="M13.2 8a5.2 5.2 0 1 1-1.6-3.7"/><path d="M13.4 2.9v3.3h-3.3"/>',
  // Sliders, not a cog. A cog's teeth need more pixels than 16 to read as
  // teeth: drawn as a circle with eight radiating lines it comes out looking
  // like a sun, which is what a brightness control looks like.
  settings:
    '<path d="M3 4.6h10M3 8h10M3 11.4h10"/>' +
    '<circle cx="6" cy="4.6" r="1.5"/><circle cx="10.4" cy="8" r="1.5"/>' +
    '<circle cx="5.2" cy="11.4" r="1.5"/>',
  // A clock with its hand back: history, without borrowing an arrow that means
  // "undo" everywhere else in an editor.
  history: '<circle cx="8" cy="8" r="5.6"/><path d="M8 4.6V8l2.4 1.6"/>',
  assistant:
    '<path d="M8 2.2l1.5 3.6 3.6 1.5-3.6 1.5L8 12.4 6.5 8.8 2.9 7.3l3.6-1.5z"/>',
  workload: '<path d="M1.6 9.6h2.6l2-6 2.2 8.8 1.8-4.4 1.4 1.6h2.8"/>',
  sidebar:
    '<rect x="2.2" y="3.2" width="11.6" height="9.6" rx="1.6"/>' +
    '<path d="M6.4 3.2v9.6"/>',
  inbound:
    '<path d="M3 9.9v2.3a1.3 1.3 0 0 0 1.3 1.3h7.4a1.3 1.3 0 0 0 1.3-1.3V9.9"/>' +
    '<path d="M8 2.4v6.8"/><path d="M5.3 6.6L8 9.3l2.7-2.7"/>',
  "run-files":
    // A page with a folded corner, and a filled play mark low-right so it
    // reads at 16px — a stroked triangle that small closes into a blob.
    '<path d="M3.2 2.4h5.2l3.4 3.4v3.1"/>' +
    '<path d="M8.4 2.4v3.4h3.4"/>' +
    '<path d="M3.2 2.4v8.8"/>' +
    '<path d="M3.2 11.2h3.3"/>' +
    '<path d="M8.6 10.1l3.9 2.2-3.9 2.2z" fill="currentColor"/>',
  close: '<path d="M4.4 4.4l7.2 7.2M11.6 4.4l-7.2 7.2"/>',

  // --- Stage 38: the editor head and the result bar.
  run: '<path d="M5 3.5L12.5 8 5 12.5z" fill="currentColor" stroke="none"/>',
  runAll:
    '<path d="M2.5 4L7.5 8l-5 4z" fill="currentColor" stroke="none"/>' +
    '<path d="M8.5 4L13.5 8l-5 4z" fill="currentColor" stroke="none"/>',
  // A square, which is what a stop control is everywhere. An X here would
  // read as "close", which is what `close` is for.
  cancel: '<rect x="4.5" y="4.5" width="7" height="7" rx="1" fill="currentColor" stroke="none"/>',
  format: '<path d="M3 4.5h10M3 8h6.5M3 11.5h8.5"/>',
  diagnose: '<circle cx="8" cy="9.2" r="4.6"/><path d="M8 6.4v2.8l1.9 1.2"/><path d="M6.4 2.9h3.2"/>',
  // Rows, the middle one short, and a bar where the rest was cut off.
  autoLimit: '<path d="M3 4.5h10M3 8h6M3 11.5h10"/><path d="M12.4 6.4v3.2"/>',
  // The squiggle the linter actually draws under a problem, over a line of
  // text — so the control looks like its effect.
  lint: '<path d="M3.5 5h9"/><path d="M3 10.8q1.3-2 2.6 0t2.6 0 2.6 0"/>',
  wrap: '<path d="M3 4.5h10"/><path d="M3 8.6h6.4a2.4 2.4 0 010 4.8H6.6"/><path d="M8.2 11.6L6.3 13.4l1.9 1.8"/>',
  timeout: '<circle cx="8" cy="8.6" r="5"/><path d="M8 5.6v3l2 1.2"/>',
  copy:
    '<rect x="5.6" y="5.6" width="7.8" height="7.8" rx="1.3"/>' +
    '<path d="M10.6 5.6v-2.1a1 1 0 00-1-1H3.6a1 1 0 00-1 1v6a1 1 0 001 1h2"/>',
  export: '<path d="M8 10.4V2.6"/><path d="M4.9 5.7L8 2.6l3.1 3.1"/><path d="M3 10.4v2.6a1 1 0 001 1h8a1 1 0 001-1v-2.6"/>',
  // Drawn a little heavier than the rest because it is the only icon here that
  // is read at 11px.
  check: '<path d="M3.4 8.4l3.2 3.2 6.1-6.8" stroke-width="1.8"/>',
  // Head, shaft, point. The head is a bar across the top so the shape reads at
  // 12px, where a round pinhead closes up into a blob.
  pin:
    '<path d="M5.1 2.6h5.8"/>' +
    '<path d="M6.4 2.6v3.6L4.6 8.5v1.1h6.8V8.5L9.6 6.2V2.6"/>' +
    '<path d="M8 9.6v3.8"/>',
};

const SVG_NS = "http://www.w3.org/2000/svg";

/**
 * One icon, as an inline `<svg>`.
 *
 * `aria-hidden` because every icon here sits beside its own text label — a
 * screen reader announcing "database poc" would be reading the decoration
 * twice.
 */
export function icon(name: IconName): SVGElement {
  const el = document.createElementNS(SVG_NS, "svg");
  el.setAttribute("viewBox", "0 0 16 16");
  el.setAttribute("fill", "none");
  el.setAttribute("stroke", "currentColor");
  el.setAttribute("stroke-width", "1.3");
  el.setAttribute("stroke-linecap", "round");
  el.setAttribute("stroke-linejoin", "round");
  el.setAttribute("aria-hidden", "true");
  // Names the icon for tests and for anyone reading the DOM. The alternative is
  // asserting on path data, which pins the drawing rather than the meaning.
  el.dataset.icon = name;
  // Static markup from the table above, never anything a server sent.
  el.innerHTML = PATHS[name];
  return el;
}

/**
 * The busy outline for a **rounded square**: one stroke segment travelling the
 * element's own perimeter.
 *
 * Reported in use: the rail's loader was the shared `.spinner`, a circle laid
 * over a 32px rounded square at `inset: -4px`. It was the only shape on the
 * rail that was not the rail's shape, so a connection opening read as a ring
 * arriving from somewhere else rather than as *that square* working. This
 * traces the shape instead.
 *
 * `pathLength="100"` normalises the perimeter to 100 units, so the dash
 * lengths in CSS are percentages of it and one element serves every size the
 * CSS gives it — 32px in the rail, and whatever a future caller uses. The
 * half-unit inset puts a 1px stroke *on* the border box rather than
 * straddling it, which is exactly where the dashed offline border is drawn.
 *
 * `rx` is the one thing that cannot be normalised: a corner radius is a length,
 * not a fraction of a perimeter, so the caller states the element's own radius
 * and the CSS and the SVG agree by construction rather than by coincidence.
 */
export function busyOutline(radius: number): SVGElement {
  const el = document.createElementNS(SVG_NS, "svg");
  el.setAttribute("viewBox", "0 0 32 32");
  // Decoration beside an `aria-busy` element that already says it is working.
  el.setAttribute("aria-hidden", "true");
  el.classList.add("busy-outline");

  const rect = document.createElementNS(SVG_NS, "rect");
  rect.setAttribute("x", "0.5");
  rect.setAttribute("y", "0.5");
  rect.setAttribute("width", "31");
  rect.setAttribute("height", "31");
  rect.setAttribute("rx", String(radius - 0.5));
  rect.setAttribute("pathLength", "100");
  el.append(rect);
  return el;
}
