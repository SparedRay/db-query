# Stage 37 — docs, the expanded dock, exporting every result set, and the window chrome

**Status:** 🔒 Frozen — opened and closed 2026-12-09. Built, tested on both
engines, and the folder export confirmed by use on Windows against 0.9.8.

---

## 1. The ask

> *"1. The documentation changes we need.*
>
> *2. When we have a panel on fullscreen and we change the connection, panel
> should reduce to normal size, otherwise the connection change looks like it
> didn't happen.*
>
> *3. When we are exporting, we should have a way to export all result sets at
> once on individual files. Today we have to go to each and export individually
> and when you have 10 results is an issue.*
>
> *4. Today we render a top windows bar. Is it possible this is rendered
> differently: maybe with that we can win a few pixels back — but this is more
> curious about possibility."*

## 2. Five items, not one slice

The Rules say *one stage, one coherent slice*. This stage breaks that on
purpose and the reason should be on the record rather than inferred: these are
small items with nothing in common, and a stage each would mean a tracker, a
freeze and an index row apiece for perhaps two days of work.

**A fifth item arrived mid-stage.** Auditing whether the Context Graph
documents were current found that the mirrors were in sync while
`ARCHITECTURE.md` itself had drifted from the code — it claimed 93 Tauri
commands against an actual 97. Fixing the number would have left the mechanism
that allowed it, so the stage grew an item: make the claims a script can check
fail the build. It belongs here rather than in a stage of its own for the same
reason as the other four.
The honest description is a maintenance stage, so the milestones below are
independent and any one of them can be dropped without touching the others.

Item 4 is **not a change**. It is a question with a budget, and the answer may
well be *no*. It is tracked as research so that the answer survives whichever
way it goes — the next person to wonder about those pixels should find the
reasoning rather than repeat it.

## 3. What is true today

### The documentation (item 1)

Context Graph holds two project documents, and both claim to mirror a file:

| document | `source:` | registered as a mirror? |
|---|---|---|
| `db-query/architecture` | `ARCHITECTURE.md` | yes |
| `db-query/convention` | `docs/README.md` | **no** |

`cg sync` reports *1 mirrored file*. The convention document is a hand-curated
extract of this file's prose sections, so nothing checks it and it has already
drifted: the file says *"Before 2026-11-15 this column used six words"* where
the document says *"Until 2026-11-15 the index used six words"*, and the file's
**Where the truth lives** section has been folded into the document's **Stage
states**.

Registering `docs/README.md` as the mirror is the wrong fix, because this file
is mostly a 37-row tracker table. The convention document would then be
rewritten on every freeze and would stop being four screens of rules.

There is a second gap, in the repository rather than the graph. Everything
learned about the release pipeline in the last week is recorded nowhere a fresh
reader would look: `search` puts the only release knowledge in four *archived*
stage specs, and this index has no release section. The established home for it
is `release.yml`'s header, which is already where the v0.4.7 and v0.4.8
failures are written down.

### The expanded dock (item 2)

A dock that has the whole window is one module-level value in `main.ts`:

```ts
let fullDock: DockName | null = null;
```

`setDockFull(dock, false)` is called from exactly six places — the five
dock-close paths (`hist`, `wl`, `batch`, `chat`, `mig`) and `Esc`. **Nothing
calls it when the connection changes.** So `connections.activate()` fires
`onActivate` (`main.ts:3289`), the workspace behind the expanded pane is
repainted correctly, and none of it is on screen. The rail's selected item
moves and nothing else does, which reads exactly as the ask says: as though the
click did nothing.

This is the mode's own invariant being incomplete rather than a repaint bug.
`setDockFull` already refuses to expand a shut dock and already relayouts both
viewports; the missing rule is that *expanded is a study of one connection*, so
changing the connection ends it.

### Exporting (item 3)

The dialog offers two row scopes, `shown` and `all`, and both mean **the
focused result set**. There is no notion of "every set" in the dialog, the
commands or the Rust.

The commands take the rows from the frontend and pick the path themselves:

```rust
async fn export_csv(app, result: export::ResultSet, options, suggested_name)
async fn export_inserts(app, result, options, source, suggested_name)
```

Both call `pick_export_path`, which is a **save-file** dialog.

**Correction.** This tracker first said there was no folder picker in the app
at all and that one was new work. That was wrong, and wrong in the direction
that costs the most — it prices a feature as new when it already exists.
Schema export's file-per-database layout has needed all of this since Stage 22:

| already there | where |
|---|---|
| `pick_folder(&app)` | `lib.rs:1768` |
| clash detection against a folder | `dumprun::existing(dir, picks)` |
| identifier → safe file name | `dumprun::safe_file_name` |
| destination settled *before* the job strip goes up, so the overwrite question is the app's own `choose()` rather than a native box the UI tests cannot reach | `export_destination` |

So the shape of this item is not "invent a folder export". It is "give result
sets the destination flow schema export already has", which also means the
overwrite question gets the answer that was already argued out once.

### The window chrome (item 4)

We do not render it. `tauri.conf.json`'s window block is:

```json
{ "title": "db-query", "width": 1280, "height": 800,
  "minWidth": 800, "minHeight": 500, "resizable": true }
```

No `decorations` key, so it defaults to `true` and the bar is the operating
system's. Reclaiming it means `decorations: false` and drawing a replacement —
and on Windows, which is the daily driver, that bar carries snap layouts,
double-click to maximise, the system menu and the drag region. The pixels are
real and so is what currently occupies them; T5 is to price both before
anything is proposed.

## 4. Decisions

**D1 — All-sets export asks for a folder and names the files itself.** One
folder chooser, then one file per set named from the tab title and the set
index. The alternatives were a base filename with numbered siblings, and names
read from each statement's table. The folder is the only shape where the number
of sets stops mattering, which is the whole complaint. Naming from the
statement was rejected because a join or a subquery has no single table, so the
good names would be uneven and the fallback would turn up at random.

**D2 — Both row scopes stay, and re-run states its cost.** Restricting
all-sets to the rows already in memory would silently cap each file at what the
grid holds. Keeping `all` means the dialog must say how many statements it is
about to execute, because ten re-runs against a server is something to agree to
rather than to discover.

**D3 — A failed release publish is re-run on the same tag.** Recorded in full
as this workstream's `D-001`; it is the reason item 1 carries the `release.yml`
task.

**D4 — The convention prose moves to its own file.** `docs/CONVENTIONS.md`
takes Platforms, Two states, Where the truth lives and Rules; this file keeps
the tracker table and links to it. Then both project documents have exactly one
source and `cg sync` covers both.

## 5. Milestones

- [x] **M1 — Both project documents have one source each.**
      `docs/CONVENTIONS.md` exists, this file links to it, and `cg sync`
      reports **2 mirrored file(s)**, both in sync. `ARCHITECTURE.md` needed
      `--apply` after its §8 edit, which is the only direction the rule allows.
- [x] **M2 — The release pipeline's failure modes are written down** in
      `release.yml`'s header: the `already_exists` masking, re-running the tag,
      and that v0.9.5 shipped Linux-less.
- [x] **M3 — Changing the connection ends the expanded mode.** With a dock
      expanded, clicking another connection in the rail restores the editor and
      the new workspace is visible. Three tests, one per plain dock; falsified
      by removing the call, which fails all three.
- [x] **M4 — The mode's other exits still work.** `Esc`, the expand control
      and closing the dock behave exactly as before — the pre-existing tests
      still pass — and clicking the connection *already* on screen leaves the
      mode alone, which is its own test.
- [x] **M5 — Ten result sets export in one gesture.** One folder, asked for
      once, one file per set, each carrying its own set's rows.
- [x] **M6 — The re-run scope says what it will do.** Choosing *every row* for
      an all-sets export states the statement count before it runs.
- [x] **M7 — A partial failure is reported, not swallowed.** A failed file is
      named with its error, the dialog stays open over the report, and the
      files that wrote are still on disk.
- [x] **M8 — The chrome question has an answer with evidence.** §8. The answer
      is *leave it alone*, and the reason is not the title bar.
- [x] **M10 — A doc that contradicts the code fails `check`.**
      `scripts/check-docs.mjs` runs in `mise run check` and enforces the
      command count, the files `ARCHITECTURE.md` names, and the tracker index
      in both directions. Seven tests, including one that fails when the claim
      is *deleted* rather than corrected.
- [x] **M11 — The folder export works outside the tests.** Closed **by use**
      on Windows against 0.9.8: a multi-statement script's result sets written
      to a chosen folder, one file each. Every UI test stubs
      `export_sets_destination`, so until this run `pick_folder` returning a
      real path had never been exercised — the one path where being wrong
      means files in the wrong place.
- [x] **M9 — Nothing regressed.** 715 Rust tests, 1487 UI tests across both
      engines, `mise run check` exit 0, no new clippy warnings on the new
      code.

## 6. Task tracker

### Phase 1 — Documentation
- [x] `docs/CONVENTIONS.md`, carrying the four prose sections verbatim
- [x] This index keeps the table, links to the new file, gains a row 37
- [x] Register the new file as a mirror; `cg sync` shows two, in sync
- [x] `release.yml` header: the three release facts

### Phase 2 — The expanded dock
- [x] `onActivate` ends the expanded mode
- [x] One place, not five: `collapseFullDock()` already existed for `Esc`, so
      this is one call rather than a new rule

### Phase 3 — Exporting every set
- [x] Rust: `pick_folder` already existed for schema export — reused, not
      rebuilt
- [x] Rust: write N files, collecting per-file outcomes and failures
- [x] The dialog: a sets control of its own, the statement count on re-run
- [x] Naming: a safe stem plus the set's label, clashes put to the user
      before anything is written

### Phase 4 — The chrome question
- [x] Read the vendored source for what `decorations: false` leaves behind on
      Windows, with paths and the date
- [~] Measure the bar in pixels — **dropped on this machine**: the figure is a
      Windows measurement and development happens on Linux. The method is in
      §8 for whoever wants the number; the recommendation does not turn on it
- [x] Write the answer into §8 whichever way it goes

### Phase 6 — Not drifting again
- [x] `scripts/check-docs.mjs`, wired into `mise run check`
- [x] `scripts/check-docs.test.mjs`, provoking every problem it claims to catch
- [x] Fix the drift it found: 93 → 97 in two places, test counts rounded and
      marked as unchecked, a §9 row for exporting
- [x] The rule itself in `docs/CONVENTIONS.md`, so it mirrors to the graph and
      reaches an agent that never opens `mise.toml`

### Phase 5 — Proving it
- [x] UI: the connection change ends the mode; the other exits still work
- [x] UI: the all-sets scope, the count warning, the overwrite question, a
      partial failure
- [x] Rust: naming, and that a base cannot escape the chosen folder
- [x] `mise run check` exit 0, both suites, both engines

## 7. Risks

**The docs split moves text that other files link to.** Anything pointing at
`docs/README.md#rules` would break silently. Checked across the repository
before the move: nothing linked to those anchors, so this one did not bite.
The sections moved verbatim, so the anchors exist in the new file if anything
comes to need them.

**All-sets export holds every set's rows in memory at once.** Ten sets of 5,000
rows is already in the frontend, so the export adds no storage of its own — but
handing all of it to Rust in one command does. The rows go set by set unless
measurement says otherwise.

**A folder with ten files is ten chances to overwrite something.** The
save-file dialog asks about overwriting and a folder picker does not —
which is exactly why `export_destination` exists and why the answer is not
being invented here: the destination is settled first, the names that already
exist come back with it, and the confirmation is the app's own `choose()`.
Nothing is written until that is answered.

**Custom chrome is easy to half-finish.** A replacement title bar that drags
but does not snap, or that loses the system menu, is worse than the native one
and the loss shows up weeks later on a daily driver. This is the reason item 4
is research first.

## 8. The chrome question, answered

Read from vendored source on 2026-12-03, not from memory.

**There is no middle ground on Windows.** `tauri-utils-2.9.3/src/config.rs`
offers `decorations: bool` (line 2034) and `title_bar_style` (line 2060) — and
the latter is documented, in that file, as *"The style of the macOS title
bar"*. There is no Windows equivalent of extending content into the caption, so
the only lever is all-or-nothing.

**And `decorations: false` takes the resize border with it.** This is the fact
that settles it. `tao-0.35.3/src/platform_impl/windows/window_state.rs`, lines
307–309:

```rust
if !self.contains(WindowFlags::MARKER_DECORATIONS) {
  style &= !(WS_CAPTION | WS_THICKFRAME)
}
```

`WS_CAPTION` is the title bar, which is what we would be asking for.
`WS_THICKFRAME` is the sizing border — so an undecorated window **cannot be
resized by dragging its edges at all** until that is rebuilt by hand. The ask
was "render the bar differently"; the actual bill is the window's entire
non-client area.

**It is all rebuildable, and that is the point.** Tauri exposes
`start_dragging` (`tauri-2.11.5/src/window/mod.rs:2234`) and
`start_resize_dragging(direction)` (line 2239), reaching JavaScript as
`startDragging` / `startResizeDragging`
(`node_modules/@tauri-apps/api/window.js:1422`). So a replacement is possible:
a drag region, minimise/maximise/close, double-click to maximise, the system
menu on right-click, and **eight invisible hit zones** — four edges and four
corners — each wired to a `ResizeDirection`.

What does not come back is **snap layouts**: the Windows 11 grid that appears
when you hover the maximise button is a shell behaviour attached to a real
caption button, and `startResizeDragging` does not reproduce it.

**Recommendation: leave it alone.** The return is one title bar — of the order
of 32 logical pixels at 100% scaling, more at 125% and 150% — against a window
that is 800 tall by default and 500 at its minimum. Call it 4%. The bill is
every behaviour listed above, on the one platform this app is actually used on
daily, and the failure mode is the quiet one: a replacement that drags but
does not snap, or that resizes on three edges and not the fourth, is worse
than the native bar and the gap shows up weeks later.

**If the real goal is vertical space**, the place to look is inside the window,
where nothing is lost by finding it — the pane heads, the results strip, the
dialog paddings. That is a different question with a much better ratio, and
nobody has asked it yet.

**The pixel figure was dropped rather than guessed.** It is a Windows
measurement and development happens on Linux. Whoever wants the number:
compare `GetWindowRect` with `GetClientRect` on the running window, or read
`SM_CYCAPTION` plus the frame metrics. The recommendation above does not turn
on the exact value — at 32px or at 48px the trade is the same one.

## 9. Still open

**Exporting every set as `INSERT`s derives every CREATE TABLE.** Exporting one
set at a time asks the server for the real `CREATE TABLE` when the rows came
from a single table (`schema::table_ddl`); the all-sets path does not, because
resolving a source table per set is work this stage did not do. The export says
so in a warning rather than leaving it to be discovered. Reading the source
table for each set is the obvious next step if anyone exports schemas this way
in anger.

**A cancelled re-run stops the sets after it.** `export_rerun_sets` breaks out
of the loop when a statement is cancelled and says which sets were not
written. Resuming from where it stopped would need the folder and the plan to
outlive the call, which nothing yet asks for.
