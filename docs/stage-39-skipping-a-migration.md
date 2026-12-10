# Stage 39 — skipping a migration

**Status:** 🚧 Open — opened 2026-12-09. Researched against the pinned CLI
before any code, and the research overturned something this repo already
believed.

---

## 1. The ask

> *"Currently we can apply migrations and decide up to where. Is there a way we
> can flag a migration as skipped? Sometimes due to lazy devs some migrations
> are applied manually or not reordered so running them requires an annoying
> process of comment and reorder. We need to see if there's a way we can select
> and then just skip them so flyway does not complain that they're not applied
> (when there's a high chance they're applied manually)."*

Two different situations, which turn out to need the same mechanism:

* **Applied by hand.** The file is there, the change is in the database, and
  there is no schema history row. Flyway tries to run it and it fails on an
  object that already exists.
* **Not reordered.** A migration arrives with a version below what is already
  applied. Flyway calls it `Ignored` and — the part that makes this the worse
  of the two — **refuses to migrate at all** until it is dealt with.

The workaround was commenting the file out and renumbering.

## 2. What Flyway allows, measured

Everything here was run against `dev/.flyway/flyway-13.5.0/flyway` — **Flyway
Community Edition 13.5.0** — on **2026-12-09**, against an isolated
`skip_probe` database, and not recalled.

| Asked | Answer |
| --- | --- |
| `-cherryPick=4 info` | `ERROR: Upgrade required: Cherry pick is not supported by Community.` |
| `-target=3 -skipExecutingMigrations=true migrate` | `migrationsExecuted: 2`, `licenseFailed: false` |
| `-target=2 migrate`, with a repeatable pending | executed **V1, V2 *and* `R__repeat`** |
| `-target=current migrate` | executed the repeatable, **and no versioned migration** |
| `validate`, with an `Ignored` migration | fails: `RESOLVED_VERSIONED_MIGRATION_NOT_APPLIED` |
| `migrate`, with an `Ignored` migration | **refused**, because `validateOnMigrate` is on |

So:

**`-skipExecutingMigrations` is not licence-gated.** It writes the schema
history row — correct checksum, `execution_time = 0`, `success = 1` — and runs
none of the SQL. `info` then reports `Success` and `validate` passes. The probe
proved the SQL had not run the only way that proves anything: `t_two` and
`t_three` did not exist afterwards.

**`-target` is a ceiling, so alternating invocations reach any subset.**
Skipping V2 and V4 of six took five invocations and 23s wall clock — about
4.6s each, which matches the 4.8s `info` figure from Stage 24 §1. The count is
the number of *alternations*, not of migrations: a contiguous block costs one
invocation whatever its size.

## 3. Which corrects Stage 18 §7.2

[Stage 18 §7.2](stage-18-migrations-in-the-flow.md) asked the same question and
answered it:

> *"So checkboxes would offer something this edition refuses. What is honest is
> a **stopping point**."*

That was right about `-cherryPick` and is still right about it. It was wrong
about the conclusion, because it stopped at the first flag: arbitrary selection
is reachable on Community by a different route. Stage 18 is frozen and is not
edited — this section is the correction, per the rule in
[CONVENTIONS.md](CONVENTIONS.md).

The same correction is owed to `src/api.ts`, whose comment on `flywayMigrate`
said arbitrary selection was a paid feature. It now says which flag is paid and
which is not.

## 4. What was rejected

**A record of our own, of what was skipped.** Proposed, and turned down by the
person who would rely on it:

> *"Writing history on our side won't work as not all devs use db-query so
> won't be really useful. If something was applied or not will always require
> manual review (as is something they should not do anyway)."*

Which is correct, and it decides the point: Flyway's table is the only shared
truth, and **it holds no marker**. A recorded row differs from an applied one
only by `execution_time = 0`:

```
version  execution_time  success
1        21              1
2        0               1      ← recorded, not run
3        51              1
4        0               1      ← recorded, not run
```

So the app does not claim. The *outcome of the run that wrote them* names them,
because it is the only place anybody will ever read it, and the pane never
folds `recorded` into `applied`.

**Writing the history row ourselves**, over the connection the app already
has. One round trip instead of a 4.6s JVM start, arbitrary subsets in one go,
and technically feasible: Flyway's checksum is per-line CRC32, reproduced
exactly on three fixture files. Rejected anyway. It means owning somebody
else's algorithm across versions, and this app has never written to Flyway's
table — Flyway reads its own config, we read Flyway's output.

## 5. The plan

A decision per row, and one Flyway invocation per run of same-action
migrations:

```
-target=1 migrate                                → runs V1
-target=2 -skipExecutingMigrations=true migrate  → records V2
-target=3 migrate                                → runs V3
-target=4 -skipExecutingMigrations=true migrate  → records V4
migrate                                          → runs V5, V6
```

Four rules, each of which is a way it could be wrong:

1. **Sorted by version, not by the order `info` gave.** `info` reports the
   applied rows first, so an out-of-order migration comes back *last* whatever
   its version — and under `-outOfOrder=true` that is exactly the migration a
   plan is most likely to be about. `-target` is a version ceiling, not a
   position, so grouping in display order sends a ceiling that covers a
   migration the person did not choose.
2. **The trailing run step is unbounded only when the range reaches the end**
   of the pending list. Bounded for "Apply up to here", which must stay a
   stopping point. The unbounded step is also the only one that may batch an
   `info` behind it, because `-target` poisons a batched reading (Stage 24
   §2.1).
3. **A skip step is always bounded.** Unbounded, it marks every pending
   migration in the project. `step_flags` therefore **fails closed**: a bound
   that does not survive `target_flag`'s shape rule stops the plan rather than
   widening it.
4. **The repeatables prologue**, below, which is where the design was wrong
   twice.

With nothing marked the plan is one step, bounded or not exactly as before —
so the path every existing test walks does not change shape.

## 6. The repeatables, and two corrections

`-target` does not exclude repeatable migrations. `-target=2 migrate` executed
V1, V2 and `R__repeat`. So a skip step on that tree **records every pending
repeatable as applied without running it** — in the probe the view was never
created and Flyway reported it `Success`, which is the quietest way this
feature could do harm.

**First correction.** The fix recorded in D-001 was to prepend
`-target=current migrate` whenever the plan skipped anything. That is wrong,
and the fixture for the live test is what found it: a **run** step already
applies the pending repeatables itself, *after* its own versioned migrations.
`-target=1 migrate` executed V1 and then `R__repeat`, and the following skip
step reported one migration — V2 alone. A plan that opens with a run step needs
no prologue.

**Second correction.** It must not have one either. The prologue inverts
Flyway's order, putting repeatables before every versioned migration — and
repeatables are usually views and procedures over tables the versioned
migrations create. With a repeatable reading a table V1 creates and V1 not yet
run, the prologue failed with *"Failed to execute script R__a_view.sql"* and
left a `success = 0` row, which blocks every later migrate until a repair.

So the prologue runs **only when the plan's first step is a skip**, which is
the only case where there is nothing above it to have done the job. In that
case it can still fail, and that is accepted on its merits: it is loud, it is
Flyway's ordinary failure for a repeatable that cannot run, Flyway's message
names the file, and the pane already offers Repair and already plumbs
`suggestsRepair`. The alternative is the same repeatable silently recorded as
applied, never running again, with nothing in the database to show it.

Both halves are pinned by live tests.

## 7. An apply is no longer atomic

It used to be one invocation. It is now a sequence, and a sequence can fail at
step 3 of 5 with steps 1 and 2 already written. Three places say so:

* the confirmation, before anything runs — the plan step by step, roughly how
  long it will take, and that a later failure will not undo the earlier steps;
* `ApplyFailed`, which carries `stepsRun` and `stepsPlanned`;
* the outcome, which leads with *"Flyway run 3 of 3 failed. The first 2 have
  already been written"* and only then repeats Flyway's words.

There is also a ceiling: `MAX_STEPS = 24`, about two minutes of JVM starts.
Past that the refusal says what the alternative is, which is to apply part of
the list first.

## 8. The out-of-order case needs no special path

With the pane's existing out-of-order toggle **on**, `info` reports an
`Ignored` migration as `Pending`. It then appears in the pending group, carries
a mark like any other row, and the plan covers it — sorted by version, which is
rule 1 above and the reason that rule exists. Verified: `-outOfOrder=true
-target=2.5 -skipExecutingMigrations=true` recorded V2.5, `t_late` was never
created, the state settled at `Out of Order` (which `Migration::group` already
files under `Done`), and `validate` passed afterwards with out-of-order back
off.

No second action, no refusal, no special-casing. The discoverability gap is
real though — an `Ignored` row offers nothing until the toggle is on — and it
is E7 below.

## 9. Where the code is

| What | Where |
| --- | --- |
| Version order, the planner, the step type | [flywaycli.rs](../src-tauri/src/flywaycli.rs) `version_cmp`, `plan`, `Step`, `Action` |
| Flags, moved here from `lib.rs` | same file: `target_flag`, `out_of_order_flag`, `step_flags` |
| The executor, and the plan for the dialog | [lib.rs](../src-tauri/src/lib.rs) `flyway_migrate`, `flyway_plan` |
| The mark, the dialog, the reports | [main.ts](../src/main.ts) `migrationsSkip`, `migrationRow`, `describeStep`, `applyMigrations` |
| The second fixture | `dev/flyway/skip.toml`, `dev/flyway/skipmigrations/` |

`target_flag`, `out_of_order_flag` and `step_flags` moved out of `lib.rs` so
that everything deciding what reaches Flyway's command line is in one module —
and so the live test builds a plan's flags with the **real** builder rather
than a copy of it. `target_flag` still refuses the keywords `current` and
`latest`, for Stage 18 §7.2's reason; the prologue emits `-target=current` as
`flywaycli`'s own literal, which is not a value from outside.

## 10. Milestones

- [x] **E1 — A migration can be recorded without being run.** Marked rows get
      their schema history row and none of their SQL runs, proved by the schema
      rather than by Flyway's report of itself.
- [x] **E2 — Any subset, not just a prefix.** Run V1, record V2, run V3,
      record V4, run the rest — one plan, in order.
- [x] **E3 — Sorted by version.** A list arriving in `info`'s display order
      plans the same as one arriving sorted.
- [x] **E4 — The repeatables are not swallowed**, and are not run out of order
      to avoid it. Prologue only when the plan opens with a skip.
- [x] **E5 — Fails closed.** A bound that is not shaped like a version stops
      the plan; it never becomes an unbounded skip.
- [x] **E6 — The person is told it is a sequence** before it runs, and told
      where it stopped if it fails.
- [ ] **E7 — Confirmed by use** on Windows against a real project: whether the
      plan reads clearly, whether the invocation count is bearable, and whether
      an `Ignored` row is discoverable through the out-of-order toggle or needs
      a hint of its own. *First return in §13: the mechanism was not the
      problem, the control was — the mark is now a box that is always drawn, and
      the row has a context menu. The rest of E7 is still open.*

## 11. Tests

| Where | What it holds |
| --- | --- |
| `flywaycli.rs` unit tests | version order against text order; the one-step collapse; alternation; contiguous skips as one step; display order ≠ apply order; the prologue, present and absent |
| `lib.rs` unit tests | *(the flag tests moved to `flywaycli.rs` with the functions)* |
| `flywaycli.rs`, fail-closed | every odd bound — `latest`, `current`, `-outOfOrder=true`, empty — refused for both a run and a skip step |
| `live_flyway.rs` | the whole plan against a real Flyway and a real MySQL: `skip_two` and `skip_four` absent, `skip_one`, `skip_three` and `skip_view` present, nothing pending, `validate` clean |
| `live_flyway.rs` | the prologue, and that it fails loudly and names the file when the repeatable cannot run first |
| `migrations.spec.ts` | the box always drawn and inside its own cell; marking moving neither the box nor the row; the context menu's entries, and the one that names the way back |
| `migrations.spec.ts` | the mark offered only where it can be carried out; Apply's promise matching it; the decisions reaching the backend; the dialog describing a multi-step plan and not describing a one-step one; recorded counted apart from applied; a partial failure naming the step; a mark forgotten when its migration stops being pending |

### What the suite could not see

A pass over the change after the suites were green — asked for before
committing, and it found a bug none of them could have caught.

`Step` is serialised with `#[serde(tag = "kind", rename_all = "camelCase")]`.
On an enum, **`rename_all` renames the variants; the fields inside them keep
their Rust names.** So the command sent `up_to` while `src/api.ts` declared and
`describeStep` read `upTo`, and every bounded step in the confirmation would
have read *"run up to and including Vundefined"*.

The UI tests could not see it, structurally: they stub `flyway_plan`, and a
stub spells the field the way the renderer expects rather than the way Rust
sends it. The Rust tests could not see it either — they compare `Step` values,
and a `Step` value is the same whatever serde calls its fields. The only thing
that can be wrong about a boundary is the thing neither side's tests look at.

The fix is `rename_all_fields = "camelCase"`. The guard is a test that asserts
the JSON **as text**, plus one that deserialises the renderer's payload into
`Decision` rather than building a `Decision` in Rust. This is the same lesson
as Stage 38 §9, where 1519 passing tests agreed two dropdowns were visible.

Three falsifications, each by copying the file aside — never `git checkout`:

* removing the version sort failed `display_order_is_not_apply_order`;
* removing the fail-closed guard failed
  `a_bound_that_does_not_survive_the_shape_rule_stops_the_plan`;
* removing `-skipExecutingMigrations=true` failed the live test with
  `left: ["skip_four", "skip_one", "skip_three", "skip_two", "skip_view"]` —
  the two tables that must not exist;
* removing `rename_all_fields` failed the wire-shape test with `up_to` where
  `upTo` was expected.

## 12. Unrelated: the CI runner, and a correction to Stage 5

Not part of this stage's subject, recorded here because
[Stage 5](stage-5-packaging.md) is frozen and
[CONVENTIONS.md](CONVENTIONS.md) says a superseded claim belongs in the
current tracker.

On **2026-12-08** GitHub published an `ubuntu26` runner image and
`ubuntu-latest` began resolving to **Ubuntu 26.04**. The next morning the Linux
CI job went red at its `System libraries` step, on code that had been green on
2026-12-03 — three runs in a row, across two tags. Nothing in this repository
had changed about it.

The cause, from the archive rather than the log (the log needs admin rights):

```
mysql-client in the 26.04 archive:  8.4.13.1-0ubuntu0.26.04.1
MySQL preinstalled on the image:    8.4.13  -0ubuntu0.26.04.2
```

Two different source versions. The metapackage wants
`mysql-client-core-8.4 (= 8.4.13.1-…04.1)`; the image already has the
`8.4.13-…04.2` build in place as part of `mysql-server-8.4`. apt cannot satisfy
one without removing the other, so it reports unmet dependencies against
**`mysql-server-8.4`**. The image's revision is newer while its upstream
version is older, which is a transient inconsistency in the 26.04 archive and
may well clear on its own — a good reason not to depend on it.

**Stage 5 §"`mysql-client` added to the apt step"** is superseded. Its
reasoning was right:

> *"The seed step shells out to `mysql`; whether a runner image happens to ship
> it is not something to depend on."*

Installing it from apt only moved the dependency from the image to the
archive. The seed now uses the **service container's own client** —
`docker run --rm -i --network host mysql:8 mysql …` — which is what
`mise.toml` already does locally, costs no pull because the service container
has the image, and cannot drift from the server because it *is* the server's
image. `mysql-client` has left the apt list.

**Stage 5's `ci.yml`: `ubuntu-latest`** is superseded too: the Linux job pins
`ubuntu-26.04`. Forward, not back — everything Tauri links is on 26.04
(`libwebkit2gtk-4.1-dev` is 2.52.6 on both 24.04 and 26.04, `libsoup-3.0-dev`
3.6.6, `libayatana-appindicator3-dev` 0.5.94) — and pinned, because an
operating system should change on a commit and not overnight under a pipeline
that releases are cut from. This is a different reason from the release job's
`ubuntu-22.04` pin, which is about the `.deb`'s glibc floor (Stage 5 §"The
Linux release job pins `ubuntu-22.04`"), and that one still stands.

The Windows job is still `windows-latest` and carries the same risk.

Verified locally rather than by pushing: the new seed command, run exactly as
the workflow has it, against the podman fixture — exit 0, `poc` 6 tables,
`poc_wide` 75 — followed by the 79 live MySQL tests, all passing. The client in
the container reported server 8.4.11 over `--network host`, which is the
service's own image.

## 13. First use: the mark, redrawn

E7's first report from the daily driver, 2026-12-09, and it was about the
control rather than the mechanism: the mark was *"only visible on mouseover
which makes it confusing at the beginning"*, and it *"breaks when selected"*.
Both were true, and both were measurable.

**Invisible until hovered.** It copied `Apply up to here` beside it, and the
copy was the mistake: that button is a *shortcut* for something the Apply
button also does, so hiding it until wanted costs nothing. The mark is not a
shortcut. It is the only way to express the decision — nothing else on screen
can make it — and the sole route to a decision cannot be an affordance that
appears on hover.

**It did not fit.** `.mini` carries a label's geometry, and the mark is
icon-only: 32px of button in an 18px cell, drawn 7px over the version beside it
and 3px past the pane's left edge. Inherited, not chosen, and never measured.

**And it moved when pressed.** The note was a line of its own below the row, so
marking grew the row by 11px and carried the checkbox 6px down with it — the
control that made the mark slid out from under the pointer that had just
pressed it, so undoing one meant chasing it. Three arrangements, measured at
the default 380px pane:

| Where the note goes | Row unmarked | Row marked |
| --- | --- | --- |
| A line of its own under the row | 42px | 53px |
| In the action cell, instead of the button | 42px | 33px |
| **Over the button, which stays in the layout** | **42px** | **42px** |

The third shipped: `.mig-uptohere` gets `visibility: hidden` and the note is
laid over it. The row's height is the button's in both states — which matters
more than it looks, because that button's label **wraps to two lines** at this
pane width, and where a label wraps is the font's business. A pinned number
would have held in Chromium and drifted in WebKit, which is the engine that
ships.

**What it is now.** A 15px box, always drawn: empty when off, filled with a
tick in `--warn-fg` when on, and the tick shown at 35% while the row is hovered
as the hint about what pressing it does. Its cell is 18px and 5px of the row's
own left padding stayed on the row as the gap between the box and the version,
so the net cost to the description is 11px rather than 10 — 63px, which is the
number the floor test now names.

**And a context menu**, which the same report asked for. Right-clicking a row
offers `Open the SQL`, `Apply up to here`, and `Mark as applied, do not run` —
or `Clear the mark`, because a toggle whose label never changes is a toggle
nobody can read the state of. It is not a second mechanism: every entry runs
the same code the row's own controls do. It is the surface that can afford a
sentence where a 15px box cannot, on the whole row rather than a small target,
and it is where this app has put a row's actions since the schema tree.

## 14. Still open

**E7 — nothing has been confirmed by use.** Every milestone above is held by a
test, and what a test cannot answer is whether a five-step plan reads as a
plan or as a wall of text, and whether 23 seconds of JVM starts feels like
progress or like a hang.

**The prologue's failure case leaves work behind.** When it fails it leaves a
`success = 0` row, so the way out is Repair. That is Flyway's own behaviour and
the pane offers Repair, but the app does not *say* so at that moment — the
failure arrives as step 1 of N with Flyway's message, and `suggestsRepair` is
only set when Flyway's own words ask for a repair. Worth a look during E7.

**An `Ignored` row offers nothing** until the out-of-order toggle is on. The
mechanism needs no special path (§8), but the discovery does, and a hint on the
row is the obvious answer if E7 says it is missed.

**A mark is not persisted across a restart**, but it does survive more than
this section first claimed. The marks live in memory keyed by environment and
are pruned against every reading, so leaving `uat`, looking at another
environment and coming back finds them where they were, and they never carry
across. The first draft of this section said the opposite; a test now pins the
real behaviour rather than the claim.

**The description is down to 63px on a pending row** at the default 380px pane,
measured 2026-12-09. It was 74px before the mark: the box's cell is 18px wide,
and 5px of the row's own 12px left padding stayed on the row as the gap between
the box and the version, so the net cost is 11px. The column was already tight,
and for two reasons that have nothing to do with this stage:

* `.mig-when` reserves **118px** on every pending row for `Apply up to here`,
  a button that is invisible until the row is hovered;
* `.mig .s` reserves **90px** for a state word that, inside the pending group,
  is always `PENDING` — which the group header above it already says.

Either would pay for the mark several times over. Both are design changes
nobody has asked for, so they are written down rather than made, and a test
holds a floor under the column so it cannot quietly get worse. Worth deciding
during E7, when there is a real project in front of it.
