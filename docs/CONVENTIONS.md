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
