# Conventions

How this project works: which platforms it is verified on, what a stage's
status means, and the rules that govern the trackers in
[README.md](README.md).

## Platforms

**Windows is the daily driver** (recorded 2026-11-11). Every feature in this
repo has been used there at least once, on an installed build. The Windows
items several frozen trackers carry forward — Stage 2's `C3w`, Stage 3/4's
`E0`, Stage 5's `P5b` and `P6`, Stage 4's `D1` — are therefore answered **by
use**, not by a scripted pass, and the unchecked boxes stay as they are because
a frozen tracker is never edited (see Rules). Development happens on Linux,
which is where the test suites run.

**macOS has never been built or run.** Stage 4's `D2` is genuinely open.

## Two states

A stage is **🚧 Open** or **🔒 Frozen**. Nothing else. Before 2026-11-15 this
column used six words — Frozen, Built, Done, Complete, Built and confirmed,
Experimental — which drew distinctions nobody could state, and left five stages
sitting in a middle state for two months because closing one was nobody's job.

- **🚧 Open** — work continues. The tracker is edited freely.
- **🔒 Frozen** — the scope is delivered and the tracker is now a historical
  record. It is never edited again.

Freezing is a decision somebody makes, not something that happens. A milestone
answered **by use** rather than by a test may be ticked, and the tracker must
say which it was: this app is used daily on Windows, and that is evidence, but
it is not coverage. A milestone that was **dropped** is marked `[~]` with the
reason — an answer, not an omission. A gap that survives the freeze is written
into the tracker as a gap. A stage whose open items were ticked because it was
closing is a record that lies, and these are only worth keeping if they do not.

## Where the truth lives

**This repository is the source.** Context Graph mirrors `ARCHITECTURE.md` and
this file into its `architecture` and `convention` documents, and holds one
workstream per stage. The mirror follows the files; the files never follow the
mirror. Edit the repo, and let the graph pick it up.

One document, one source. Until 2026-12-03 the `convention` document named
[README.md](README.md) as its source while actually holding a hand-made
extract of it, so nothing compared the two and the wording had already drifted.
These sections live here for that reason: this file is small, it is the whole
of what the document holds, and `cg sync` can therefore check it.

## Rules

- **Never edit a frozen tracker.** If something in it turns out to be wrong or
  gets superseded, record that in the *current* stage's tracker and link back.
  The value of a frozen tracker is that it says what we actually believed and
  decided at the time.
- **One stage, one file.** A stage is scoped to a coherent slice of work with
  its own milestones. When it closes, freeze it and open the next.
- **Milestones must be checkable by hand.** If you cannot demonstrate it, it is
  not a milestone.
- **Corrections are content.** When implementation proves a plan wrong, write
  down what was wrong and why — that is usually the most useful part.
- **Fixtures are invented.** This repository is public. Tables, columns, index
  names, database names and glossary terms in tests, doc examples and field
  reports are made up — never a real server's. Measurements are fine: a number
  with no name beside it identifies nothing, and the numbers are the evidence.
  Stage 40 §8.6 is what it costs to fix this afterwards, and why renaming the
  working tree does not reach the published history.
- **A frozen tracker may be edited to take a real name out of it**, and only
  for that. It is the one exception to the rule above, because the alternative
  is leaving the thing published. Say what was done in the current tracker.
- **Code and docs do not drift.** A change that makes `ARCHITECTURE.md` wrong
  is not finished. See the rule below, which has teeth.

## Code and docs do not drift
<!-- summary: A claim a script can check, a script checks: ARCHITECTURE.md's command count, the files it names and the tracker index are enforced by mise run check. -->

`ARCHITECTURE.md` is the first thing an agent or a new person reads, and it
states facts the code can contradict without anyone noticing. It did. It
claimed **93 Tauri commands** for two stages after there were 97, and the
tracker index described a strip that was not there (Stage 28). Nobody writes
these on purpose: a stage adds a command, the map is not the file you had open,
and the number is wrong from then on.

**The rule: a claim a script can check, a script checks.**
`scripts/check-docs.mjs` runs inside `mise run check` and fails the build on

- the Tauri command count in `ARCHITECTURE.md` disagreeing with the number of
  `#[tauri::command]` attributes — **every** occurrence, because the drift was
  in two places and one of them was a diagram;
- a `file.rs` / `file.ts` named in `ARCHITECTURE.md` that no longer exists;
- a `docs/stage-*.md` with no row in `docs/README.md`, or a row pointing at a
  file that is not there — checked in **both** directions.

Deleting a claim to satisfy the check is also a failure, and there is a test
for that: the easy way out of a red check must not be to make the map say less.

**What is deliberately not checked: test counts.** They move on almost every
commit, and a check that fires each time somebody adds a test teaches people to
bump the number without reading it — which is worse than an approximate figure,
because it looks verified. Those figures are written as rounded orders of
magnitude, and `ARCHITECTURE.md` says so where it states them.

**When a claim cannot be checked by a script, it is still yours to update.**
The script is a floor, not the standard. A stage that changes how something
works updates the prose that describes it, in the same commit — `ARCHITECTURE.md`
§9 gained a row for exporting in the stage that gave exporting a folder flow,
and nothing could have made that automatic.
