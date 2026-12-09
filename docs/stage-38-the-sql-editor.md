# Stage 38 — the SQL editor

**Status:** 🚧 Open — opened 2026-12-09. Researched first, no code until the
options were priced.

---

## 1. The ask

> *"We need to improve the code text editor. CodeMirror seems to work but UI
> wise looks odd sometimes and autocomplete is not as smooth as I would like.*
>
> *First, research, options, any other intellisense package will work? Is it an
> option to change the base to VSCode or similar?*
>
> *What about we create our own as an extension? We focus only on SQL as that's
> what we need but might have better suggestion."*

And then, once the popup options were drawn:

> *"Now lets add the changes to the code panel. Run/Run all probably to be
> changed only with an icon (by default Run all, then on an option dropdown
> Run selected?). Also rework the bottom buttons?"*
>
> *"First, all options must have an icon. We can set a new preference to
> hide/show the label but the icon should always be."*

So the stage covers the editor's whole surface, not only its autocomplete. It
stays one stage because it came from one ask about one panel — but it is now
large, and §11 records what it would split into if that turns out to be the
wrong call.

Four symptoms were then confirmed, all of them:

1. the popup looks foreign against the app;
2. the popup is mispositioned or badly sized;
3. suggestions lag or flicker;
4. the wrong things are ranked first.

## 2. The observation that reframes the question

**The base and the brain are separable.** Suggestions do not come from
CodeMirror; they come from a completion source, and `columnsInScope` in
`src/editor.ts` already is one. So keeping CodeMirror puts no ceiling on
suggestion quality, and *"would our own SQL engine suggest better?"* is a
question about what we write, not about what we write it in.

That makes two of the three questions in the ask independent, and only one of
them has an obvious answer.

## 3. What is true today

Measured on this repository on 2026-12-09, not estimated.

| | |
|---|---|
| whole JS bundle | **632 KB** (`dist/assets/main-*.js`) |
| `@codemirror` in `node_modules` | 5.8 MB |
| `@codemirror/autocomplete` | 6.20.3 |
| editor module | `src/editor.ts`, 687 lines |
| editor UI specs | 6 files (`completion`, `completion-qualified`, `editor-keys`, `editor-selection`, `editor-theme`, `format`) |

**The popup has no styling from us at all.** Searching `styles.css` and
`editor.ts` for completion selectors returns exactly one hit, and it is the
*lint* tooltip:

```
src/styles.css:799:.cm-tooltip.cm-tooltip-lint {
```

Nothing touches `.cm-tooltip-autocomplete`, `.cm-completionLabel`,
`.cm-selectedCompletion` or `.cm-completionIcon`. The popup therefore renders
in the library's stock defaults beside our dark theme and our `.mini` chrome.
This is the same defect as Stage 36's Send button — the one element in the pane
nobody dressed, falling back to somebody else's idea of how it should look —
and it accounts for symptom 1 on its own.

**Of 17 configuration options, one is set.** `editor.ts:408` is
`autocompletion({ defaultKeymap: false })`. Everything else is default,
including `activateOnTypingDelay` (100 ms), `interactionDelay` (75 ms),
`updateSyncTime` (100 ms), `selectOnOpen`, `filterStrict`, `maxRenderedOptions`,
`compareCompletions`, `icons`, `addToOptions` and `aboveCursor`.

**Ranking is not absent — it is incomplete.** A first reading of this said
nothing controlled the order between our source and the dialect's. That was
wrong: `columnsInScope` sets `boost: named.length ? 2 : 1` and its comment
records that `lang-sql` ranks keywords at `-1`, so columns already beat
keywords. The real causes of symptom 4 are narrower:

- **The fallback floods.** With no table named in the statement, the source
  offers every column of the current database at `boost: 1`. `maxRenderedOptions`
  is unset, so the list is as long as it is.
- **Fuzzy matching is on** (`filterStrict` defaults to false), so `id` matches
  `created_by_id` and `order_id` as well as `id`.
- **Ties break alphabetically.** `compareCompletions` defaults to
  `localeCompare`, so among equal-scoring columns the order is the alphabet
  rather than anything about likelihood.

**One cause of symptom 3 is written into the code already.** After a dot,
`columnsInScope` returns `null` and asks whoever registered `onQualifier` to go
and fetch that table — its own comment says *"the keystroke that opened the
popup is too early; the next one has it."* So typing `o.` gives nothing and the
next keystroke gives columns, which is exactly what "lags, then reshuffles"
feels like. `columnsInScope` is otherwise synchronous, so the flicker is not two
async sources racing.

## 4. The options, priced

### A — Tune and theme what is there

No dependency change, the bundle unchanged, and all six editor specs keep their
meaning. Every symptom above has a named lever. Days.

The risk is that it fixes presentation and the complaint turns out to be
semantic — that what is wanted is an editor which *understands the statement*.
Which is why this stage ends in a measurement rather than a conclusion.

### B — Monaco, the VSCode editor — rejected

**Not rejected on bundle size**, which is nearly free here: the code is local
in a Tauri app, so there is no download. It is rejected on three real costs and
one absent benefit.

- JavaScriptCore has to compile it. A Monaco-in-Tauri report measures startup
  dominated by compiling ~2.7 MB plus ~1.4 s waiting on its editor worker.
- Its worker architecture has to work through Tauri's asset protocol.
- Our Linux target is WebKitGTK, the weakest renderer we ship on and the one
  the UI suite runs against, with a long tail of reported rendering problems.
- **The benefit does not apply.** Monaco's IntelliSense is strong for languages
  with a language service. SQL is not one of them, so schema completion would
  still be ours to write — we would pay for the move and keep the work.

Two comparable open-source SQL tools migrated the *other* way, Monaco →
CodeMirror, for schema-aware completion; one cited dropping 3.8 MB in the
process. Against that, a rewrite of 687 lines and six spec files.

### C — A SQL-specific engine for the suggestions — deferred, not rejected

`sql-language-server` is a real LSP for MySQL, PostgreSQL and SQLite, and it is
rejected on architecture rather than quality: **it connects to the database
itself**. A second process reading the user's database collides with this app
owning the connection, owning the schema cache, and with the rule that nothing
runs unattended.

`dt-sql-parser` is the better shape — built on `antlr4-c3`, it takes SQL and a
caret position and returns suggestions, with schema supplied by the caller,
which is the half we already have. Building on `split.rs` and `lint.rs` is the
other shape.

This is the high-ceiling option and it is what would answer *"might have better
suggestion"*: knowing that `WHERE` wants columns, that `JOIN … ON` wants
join-able pairs, that `FROM` wants tables. It is deferred because A is the cheap
experiment that tells us whether it is needed, and because C plugs into
CodeMirror either way — it is an extension of A, not an alternative to it.

### Sources

Read on 2026-12-09. Bundle figures in these are estimates; ours above are
measured.

- <https://github.com/Altinity/altinity-sql-browser/issues/21>
- <https://github.com/coelhomarcus/dbunny/pull/6>
- <https://github.com/stroke-app/stroke/pull/95>
- <https://github.com/Code-XR-Project/Code-XR/issues/500>
- <https://github.com/tauri-apps/tauri/issues/3988>
- <https://github.com/joe-re/sql-language-server/>
- <https://www.npmjs.com/package/dt-sql-parser>

## 5. Decisions

**D1 — CodeMirror stays.** Recorded in full as this workstream's `D-001`.

**D2 — This stage is option A only, and it ends in a measurement.** Theme,
place, time and rank. Then use the editor, and let the surviving complaints
define the next stage. A stage that fixed the presentation and then also
rebuilt the engine would never find out whether the engine needed rebuilding.

**D3 — The popup is dressed from the app's tokens, not from a copy of them.**
`styles.css` already defines the surface, border, accent and ink tokens the
rest of the chrome uses. A popup themed with its own hex values is a second
theme to keep in step, and Stage 32 already recorded what that costs.

## 5b. The panel, reviewed and decided

The review is on the canvas; four findings and two deliberate non-findings.

| finding | proposed |
|---|---|
| `.result-actions button` repeats every declaration of `button.mini` and differs only in `font-size: 11.5px` against `12px` | one class; the duplicate goes |
| Diagnose is a mode that looks exactly like the three preferences beside it | an icon toggle in the actions group, wearing `warn` |
| nine controls in one undivided strip | three groups — act, mode, options — separated by a 1px rule |
| Cancel is `hidden` then takes its place in the flex row, shifting everything after it mid-query | Cancel replaces Run in its slot; nothing moves |
| *noted, not proposed:* `@container (max-width: 560px)` drops every `kbd` | deliberate, and the reason is in the stylesheet |
| *noted, not proposed:* the head wraps rather than shrinking | deliberate; grouping rules go **between** groups so a wrap still breaks at a boundary |

**D5 — An icon on every control; a `Show labels` preference hides names, never
states.** Recorded in full as `D-002`. The distinction is the whole of it: the
preference may hide what a control is *called*, never a word that says what it
will *do*. So with labels off and Diagnose on, the run button still reads
**Diagnose** in the warning colour — which is how this coexists with Stage 35's
D1 instead of superseding it. Preferences are stored as the frontend's settings
object verbatim, so there is no Rust change.

**D6 — A2 for the head, B1 for the result bar.** Recorded in full as `D-003`.
The face of the split run button runs the statement under the caret; `Run all`,
`Diagnose` and `Diagnose all` live under its caret. A4 — the shape first asked
for, with Run all primary — was rejected for putting the irreversible action
under the easier click.

**D7 — The output view segments keep their words in both modes.** They are a
tab set, not named buttons, and each carries a count. Three unlabelled tabs
with a count attached to nothing is worse than the pixels are worth. The
preference therefore reaches the four result-bar action buttons and stops,
which is about 100px in that row rather than the whole bar — stated here
because the earlier drawing implied more.

## 6. Milestones

- [x] **E1 — The popup belongs to the app.** Surface, border, radius, font and
      selected-row treatment come from the same tokens as the rest of the
      chrome, in both themes, and no stock CodeMirror styling shows through.
- [x] **E2 — It is where you can read it.** Placement and width are
      deliberate: it does not cover the line being typed, it is not clipped by
      the pane edge, and a long column name is legible rather than truncated to
      uselessness.
- [x] **E3 — The dotted case does not arrive twice.** Typing `alias.` offers
      that table's columns without needing another keystroke, or says why it
      cannot — the "too early, next one has it" behaviour is gone.
- [x] **E4 — The list has a ceiling.** The no-table-named fallback stops being
      every column in the database, and whatever replaces it is stated.
- [x] **E5 — Ties break on something better than the alphabet.** Equal-scoring
      completions are ordered by something defensible, and the rule is written
      down.
- [x] **E6 — Timing is chosen, not inherited.** The three delays are set
      explicitly with a reason, or left at their defaults with a reason.
- [x] **E9 — Every control has a glyph.** Nothing in the head or the result
      bar is a bare word, and nothing is a bare picture without an
      `aria-label`.
- [x] **E10 — The preference works both ways, and never hides a state.** With
      labels off, names go and `Diagnose`, the view counts and the running
      state stay. A test asserts the exemption, not just the hiding.
- [x] **E11 — One button recipe.** `.result-actions button` is gone, those
      four buttons are `.mini`, and nothing in the app declares a second
      button at a different size.
- [x] **E12 — Cancel does not move the row.** Starting a query leaves every
      other control where it was.
- [x] **E13 — The split buttons are reachable by keyboard.** The face and the
      caret are separate targets, the menu opens and closes on the keyboard,
      and `Ctrl+Enter` / `Ctrl+Shift+Enter` still do what they did.
- [x] **E14 — The head still wraps at a group boundary** when the pane is
      narrow, rather than mid-group.
- [x] **E7 — Nothing regressed.** Both engines, both suites, `check` clean —
      including the six editor specs, unchanged in meaning.
- [ ] **E8 — Confirmed by use** on Windows, which is the only way the words
      "smooth" and "odd" get answered.

## 7. Task tracker

### Phase 1 — Presentation
- [x] Theme `.cm-tooltip-autocomplete` and its parts from the existing tokens
- [x] Placement and sizing; check against the pane edge and a long name

### Phase 2 — Behaviour
- [x] The dotted/qualifier round trip
- [x] A ceiling on the fallback, and `maxRenderedOptions`
- [x] `compareCompletions`; `filterStrict` stays off, with the reason
- [x] The three delays, each with a reason

### Phase 3 — The panel
- [x] Delete `.result-actions button`; those four become `.mini`
- [x] Glyphs in `src/icons.ts` for run, run-all, cancel, format, diagnose,
      auto-limit, lint, wrap, timeout, copy, export, close
- [x] The `Show labels` preference: settings entry, stored value, and the
      attribute on the root that the CSS reads
- [x] The four checkbox toggles become pressed icon toggles
- [x] The split run button and its popover, from `.mig-picker` / `.mig-picker-pop`
- [x] Cancel in Run's slot
- [x] The result bar: split Copy, Export, Close past a rule

### Phase 4 — Proving it
- [x] UI: the popup carries the app's tokens, not stock defaults
- [x] UI: the dotted case in one keystroke
- [x] UI: the fallback is bounded
- [x] UI: the tie-break rule
- [x] `mise run check`, both suites

## 8. Risks

**Theming a library's popup is theming someone else's DOM.** The class names
are CodeMirror's and can change under us on a minor upgrade. The mitigation is
that a test asserts the popup carries our tokens — so the upgrade that renames
a class fails loudly rather than silently reverting the look.

**"Smooth" is not measurable and "odd" is not a test.** E8 exists because of
this: the suites can prove the popup is themed and bounded, and only use can
say whether it feels right. The milestones are therefore written as things that
can be demonstrated, with the judgement left explicitly to E8.

**Tuning could mask the real complaint.** If what is actually wanted is an
editor that understands the statement, a nicer popup makes the gap less
visible without closing it. That is the trade D2 takes on purpose, and the
measurement at the end is what collects the bill.

## 9. Still open

**E8 — not yet confirmed by use on Windows.** A first pass on Linux reported
the panel functional once the dropdowns were fixed, so the surface is not
broken; but the two words in the ask were *odd* and *smooth*, and neither is a
thing a suite or a five-minute look can measure. Four things no test covers are
still unexercised: `Show labels` off, the run menu by keyboard, Cancel during a
genuinely slow query, and an unloaded database name followed by a dot. This is
the milestone that decides whether the stage worked, and it is the reason the
tracker is not frozen.

**The popup's paint out-specifies CodeMirror by one class.** Its base theme is
injected as a runtime stylesheet, so an author rule of equal specificity loses
the tie on source order — `padding: 1px 3px` and a selected row of `#347` both
won against the obvious selector, and the first attempt at the fix repeated the
class once, which is still a tie and still lost. It now matches
`.cm-tooltip.cm-tooltip-autocomplete.cm-tooltip-autocomplete`, three classes
against its two. That is a dependency on somebody else's selector, and an
upgrade that adds a class to it will take the paint back without failing to
compile. The two E1 tests are what would notice.

**E3 does not cover the in-flight case.** Typing `db.` now asks for the schema
and opens the popup when it lands. But if the background prefetch is *already*
loading that database, the catch-up load declines as a duplicate and there is
nothing to open the popup — `refreshCompletionIfOpen` only refreshes a popup
that is already there. Found while writing the test, which initially passed
with the fix removed because it was pressing Ctrl+Space and so forcing a popup
into existence. The window is small and the next keystroke still answers; it is
written down rather than fixed.

**Found by use, not by the suite: every dropdown was invisible.** Both split
menus were `position: absolute`, and an absolutely positioned element is
clipped by the nearest ancestor with non-visible overflow. There were three:
`.pane-head` carries `overflow-x: auto` for the case where wrapping runs out of
room — and a non-visible value on one axis forces the other to `auto` — while
`#editor-pane` and `#results-pane` are both `overflow: hidden`. The menus were
rendered, correctly sized at 189x36 and 231x36, and clipped out of view.

**And every assertion passed.** `toBeVisible()` checks the bounding box and
`visibility`; it does not notice an ancestor clipping an element out of
existence. So the suite agreed the menus were visible while nothing was on
screen — which is the most expensive kind of green there is.

The fix is `position: fixed` with the coordinates set in `setMenuOpen`, which
nothing can clip, plus clamping to the window and flipping above when there is
no room below (the result bar's normal case, being at the bottom of the
window). The tests now assert the menu is **unclipped** via
`document.elementFromPoint`, which respects clipping where `toBeVisible` does
not, and reverting to `absolute` fails both of them with "is clipped".

**A falsification that changed the work.** The first E3 implementation hung a
callback off the schema push and passed its test. Removing the fix left the
test passing, which meant the test was measuring CodeMirror re-querying on a
state change rather than anything new. The real fault was upstream and two
keystrokes wide: `columnsInScope` returned null before it ever reached the
qualifier branch, so the dot did not even *request* the schema. Both the fix
and the test are different because of that, and the second version fails when
reverted.

## 10. The canvas

Designed on a canvas before any code, reviewed, then approved: four boards —
the completion popup today and proposed, the panel reviewed, the control
options complete in both label modes, and the whole panel rendered both ways.

https://claude.ai/artifact/PAxdt8XJV7BatipPLgGq8H

The project's design system, generated from `src/styles.css` rather than
transcribed, is at https://claude.ai/artifact/JDfwqdaZTbcsb4VFTPNhRj and is
installed into that canvas, so a later board takes its colours from the
stylesheet rather than from somebody's memory of it.

## 11. If this stage is too big

It covers the autocomplete and the panel chrome: two halves that touch
different files and could ship separately. It is one stage because it came from
one ask about one panel. If that proves wrong, the seam is clean — E1 to E6 are
the popup and E9 to E14 are the chrome, with only E7 and E8 shared — and the
chrome half becomes Stage 39 with the popup half freezing behind it.
