# Stage 40 — charts, and three fixes from use

🚧 **Open**

Three things reported from the daily driver, and one new feature. The three
were reproduced and measured before anything was planned, and two of them
turned out to be far smaller and more specific defects than the reports
suggested — which is the reason this section exists at all.

## 1. The ask

1. **The schema panel should follow the connection.** It has its own rail
   button; clicking a connection that is already active does nothing. Make the
   second click fold the panel away, and darken the rail's bar to say "still
   this one, nothing on screen".
2. **The result grid's column widths move while you scroll**, and dragging a
   column's edge resizes its neighbour. Also wanted: a right-click on a header
   to fit a column to its content, or to type a width.
3. **Disconnecting asks once per tab** whether to save or discard. With many
   tabs it reads as a stuck queue, because the only thing that changes between
   the dialogs is a name.
4. **Charts built from a result set** — proportions and summaries — so a
   result can be read as a shape rather than as rows.

## 2. What was measured first

Measured 2026-12-15 against the working tree, Chromium, a 949px grid and the
default 380px panel.

### 2.1 The grid's widths follow whatever rows are in the DOM

A 600-row result whose rows past the fiftieth are much wider than the first
fifty:

| Scroll | Header widths | What `<colgroup>` says | Table |
| --- | --- | --- | --- |
| Top | 49 · 150 · 150 · 150 | 49 · 150 · 150 · 150 | 499px |
| Bottom | 49 · 150 · **436** · **277** | 49 · 150 · 150 · 150 | 912px |
| Back to top | 49 · 150 · 150 · 150 | 49 · 150 · 150 · 150 | 499px |

The `<colgroup>` never changes. The rendered widths move by up to 190%, and
the table grows 413px wider as you scroll down it.

**`table-layout: fixed` has never been in effect.** `table.rs` declares it,
but the table has no `width`, and with `width: auto` the browser falls back to
the automatic algorithm and ignores the declaration. The grid is virtualised —
only the visible slice of rows exists — so the input to that calculation
changes as you scroll. The declaration has been inert since it was written.

### 2.2 A drag resizes the column to its left

`startResize` reaches for `colgroup.children[idx]`, but `children[0]` is the
row-number gutter, so every column index is off by one. Measured: pulling the
`name` header's grip 80px to the right took `id` from 150px to 230px and never
touched `name`. The width is then recorded in `widths` under the **dragged**
column's name, so the next re-render moves a second column as well.

### 2.3 Disconnecting prompts about work that is not at risk

Three untitled tabs with text in them, then Disconnect: three separate modals,
one per tab, each naming only that tab, each offering Save / Cancel / Discard.
The tab strip held **four items before and four after**.

Disconnecting a *saved* connection does not close its tabs. `onDisconnected`
clears each tab's result and leaves the tab; only `onRemoved` — an ad-hoc
connection leaving the rail, or a connection being deleted — discards them. So
the prompt asks what to do with work that survives either answer.

`canDrop` loops `files.confirmClose` per tab, which is the Stage 1 behaviour.
`confirmQuit` already decided this question the other way, and says why:

> "Tabs are remembered across restarts now, so an untitled buffer is not at
> risk and no longer earns a prompt — prompting about work that is provably
> safe is how people learn to click through prompts."

Quitting asks once, about file-backed tabs only. Disconnecting is the surface
that never caught up.

### 2.4 Two things already exist

**Session storage.** `src/session.ts` (Stage 7) writes the open tabs to disk
as you type, holds them per connection, and materialises them when that
connection next comes up. A clean file-backed tab stores only its path. So
"store the current session and restore later" needs nothing built; it needs
one surface to stop asking about it.

**Chart marks.** `src/charts.ts` (Stage 33) already draws segmented bars,
ranked bars and dumbbells for the performance dock, with the tone vocabulary
`mark` / `quiet` / `faint` and the rule that a chart never takes the
connection's colour. `src/coltype.ts` sorts a SQL type into numeric, text,
temporal, bool, binary or object, which is the input a chart picker needs.

## 3. Decisions

Settled 2026-12-15, after a plan was drawn and reviewed.

- **D-1. An offline connection gets no bar.** `.rail-item.offline.active::before
  { content: none }` stays as it is. Whether the panel is open is not a question
  about a server you are not on, and a disconnected connection reading as "up
  and selected" is the misread that rule was written to kill. The change
  therefore adds no new mark to the rail: one existing bar, two lengths.
- **D-2. Fit measures values, not cells.** Measuring the rendered cells would
  fit a column to wherever the grid happened to be scrolled — §2.1 is what that
  costs. The fit runs every value in the result through a canvas `measureText`
  in the grid's own font and takes the widest. No DOM, no dependence on scroll.
  Built with three limits the plan did not name — a floor at the header's own
  name, a ceiling on a fit but not on a typed width, and values measured to 300
  characters. The table in §4.2 says why each one.
- **D-3. Untitled buffers stop earning a prompt on disconnect.** One dialog,
  listing the file-backed tabs with unsaved edits, whatever the count.
  Rejected: an animation between the per-tab dialogs. It is craft spent making
  a prompt that should not exist feel smoother, and with one dialog there is no
  queue left to animate.
- **D-4. The Chart view configures its own source**, and only that view has the
  control. A chart of a truncated result is a lie — runs carry an auto-LIMIT
  and a `truncated` flag, so a donut over the first page of a large table shows
  proportions of a sample while looking like proportions of the whole. Source
  is *These rows* or *Re-run grouped*; the second wraps the statement that
  produced the result in a `GROUP BY` built from the group-by and measure
  controls, runs it, and charts an answer about the whole table.

- **D-5. The donut is the first chart here whose parts are identities, so it
  is the first one allowed a hue per part.** Settled while building §4.4, by
  measurement rather than by taste. Every chart before it is one measurement
  split up or ranked, and `charts.ts` draws those with the app's accent plus
  two neutrals — *emphasis*, one thing in colour and the rest drained. A donut
  over a result set's own values is not that: each slice is a value of a text
  column, and "which of these is which" is the reader's whole job.

  A single-hue ordinal ramp was tried first, and **failed on measurement**: on
  this app's light chart surface (`--bg-raised`, `#f5f6f8`) one hue gives at
  most **four** steps that are both distinguishable from each other and clear
  of the surface — a fifth either closes a gap below ΔL 0.06 or drops under
  2:1. Dark manages six. Four named slices is not a chart of a status column.

  So the slots are a validated eight-hue categorical palette, in fixed order,
  checked against *this app's* surfaces rather than a generic white: dark
  passes every gate, light passes every gate with a contrast warning on four
  slots that the legend's names and figures relieve. Past eight the form
  changes to bars; a ninth hue is never generated.

- **D-6. The grouped re-run wraps the statement; the engine says whether it
  may.** Settled 2026-12-15 while building E7, after checking both engines.
  Wrapping (`SELECT col, COUNT(*) FROM (<their SQL>) t GROUP BY col`) works for
  any statement they could have written — a join, a CTE, a union — without this
  app parsing or rewriting a line of it, which is the Stage 9 rule about not
  recording our SQL as theirs.

  Elasticsearch cannot answer it. Its own SQL limitations page (checked
  2026-12-15) supports a sub-select only where it flattens into a single
  `SELECT`, and names an enclosing query more complex than
  `SELECT X FROM (SELECT ...) WHERE [simple_condition]` as unsupported — which
  an outer `GROUP BY` is by definition. So a new capability, `derived_tables`,
  and the control is **absent there rather than present and refused**: Stage
  11's D1, "refuse what the engine cannot do, before sending it — from
  capabilities, never from the engine's name".

  Rejected: composing the grouped query from the original's `FROM` tail, which
  would work on both engines. It parses SQL to do it, and it breaks on exactly
  the statements the wrap handles for free.

## 4. The four changes

### 4.1 The schema panel follows the connection

Built. The rail reports the click through a new `onReselect` hook rather than
calling `toggleSchema` itself — which connection you are on is the rail's
business and what that means for the layout is the app's. The quiet bar is one
CSS rule, `#app.schema-closed .rail-item.active::before`, because
`.schema-closed` already lives on `#app` and the rail sits inside it: a toggle
must not call `render()`, which is what would be needed to put the state on the
button itself.

| Click on | Now | Then |
| --- | --- | --- |
| Another live connection | switch to it | switch to it, **and show the panel** |
| The active connection | nothing | **toggle the panel** |
| An offline connection | connect | connect (unchanged) |
| `Ctrl+B`, the rail's own cog | toggle | toggle (the cog went in §8.3) |

Both of those stay: this is a second way in, not a replacement, and a window
with no connection still needs the first one. The tooltip on a live, active
connection says so, since that is the only row where it is true.

Switching connections always shows the panel: asking to look at another server
is asking to see what is on it, and the tree is per-connection. The rail's bar
keeps its colour and goes short and dim while the panel is hidden — the same
mark saying less, rather than a second mark.

### 4.2 The grid

Two defects and one addition, in that order, because the addition is pointless
while a drag lands on the wrong column.

* The table gets a definite width — the gutter plus the column widths, set in
  `render()` and updated on each drag — so `table-layout: fixed` applies and
  the `<colgroup>` is authoritative.
* `colgroup.children[idx + 1]`.
* A context menu on a column header: **Fit to the widest value**, **Fit every
  column**, **Set width…**, **Reset to default**. Double-clicking the grip
  does the first, the way a spreadsheet does.

#### The fit, built

Width only. Selecting a column and copying one already have gestures; the two
things with none were a width a drag cannot hit accurately and a way back from
one. Every item goes through `setColWidth`, which writes the `<colgroup>` *and*
the tab's map — writing one and not the other is the shape E2's defect had, a
width that appears on screen and then moves on the next render. *Reset* deletes
the entry rather than storing 150, so the day the default changes the column
follows it.

Three numbers the plan did not name, each with a reason use would have found:

| | | |
| --- | --- | --- |
| **The header name is a floor** | not one more candidate | `id` holding three digits fits in ~45px, and a column fitted narrower than its own name is unreadable in the one place that says what it is. Measured bold, because the header is. |
| **A fit stops at 600px** | a typed width does not | one 2 KB JSON cell would otherwise hand the whole pane to one column. The clamp is on the *fit* only: a width asked for by name was asked for. |
| **Values are measured to 300 characters** | then truncated | at any font this pane uses that is already past the clamp, so the rest of the string cannot change the answer — and without it one large document makes a menu item take seconds, since the fit measures every row. |

The font is read back from the real `<th>` and the real `<td>` with
`getComputedStyle` rather than named in `grid.ts`, so a stylesheet change cannot
leave the fit measuring a font the grid stopped using. The padding and border
come from the same read, which is why no cell metric is written down twice.
Cells are measured through `cellText`, the function that paints them: a NULL is
four characters on screen and a binary cell is a placeholder, so measuring raw
values would fit the column to something nobody can see.

`askNumber` is new in `dialog.ts` — a `<dialog>` with one field, for the same
reason `choose` exists at all (Tauri routes `window.prompt` through a plugin
that needs its own permission, and without it the call rejects and the caller
silently does nothing). An entry that is not a number is a cancel, never a
silent `0`; one outside the range is clamped rather than refused.

### 4.3 Disconnect

`canDrop` stops looping and asks `files.confirmDrop(open, keepsTabs)` once:
the dirty tabs listed by name, with *Save all*, *Cancel* and *Disconnect
anyway*. The dialog says that the tabs stay open, because §2.3 is the thing
people are actually unsure about.

#### A correction to D-3, found while building it

"Untitled buffers stop earning a prompt" is right for the case that was
reported and wrong as a blanket rule, because **the tabs do not always
survive**. Three paths reach `canDrop`, and they are not the same question:

| Dropping | What happens to the tabs | What is asked about |
| --- | --- | --- |
| A saved connection, disconnecting | kept on screen, kept in the session file | files only |
| An ad-hoc connection, disconnecting | `onRemoved` discards them, `session.forget` drops the workspace | **everything dirty** |
| Any connection, being deleted | the same | **everything dirty** |

An ad-hoc connection is one-off by definition and its workspace is forgotten
with it, so an untitled buffer in one of its tabs is the only copy in
existence. Staying quiet there would have turned D-3 into a way to lose work.
`disconnect` therefore takes a `removing` flag and `canDrop` takes `keepsTabs`,
which is `entry.saved && !removing`.

#### And a defect on the delete path

`remove` called `disconnect` and **ignored its answer**. So cancelling the
unsaved-work prompt stopped the disconnect and the deletion went ahead
anyway — removing the profile, discarding the tabs and calling
`session.forget`. Cancel did not mean cancel on the one path where the work is
actually destroyed. `disconnect` now returns whether it happened, and `remove`
stops when it did not. Pinned by a test.

### 4.4 Charts from a result

A fourth view in the results pane's segmented control, beside Results,
Sequence and Diagnosis — a chart is another view of the same run, which is
what that control already means.

| The result holds | Default chart | Measure |
| --- | --- | --- |
| 1 text column | donut if ≤ 8 distinct, else bars | count of rows |
| 1 text + 1 numeric | ranked bars | sum of the numeric |
| 1 temporal + 1 numeric | bars in time order | sum per bucket |
| numeric only | none offered | — |

Above the chart, and nowhere else in the app, a source strip: **Source**
(*These rows* / *Re-run grouped*), **Group by**, **Measure** (count / sum /
average), and **Run**. A truncated result says so on the chart and points at
*Re-run grouped*.

This is the only part of the stage that writes SQL on anyone's behalf, so two
rules come with it: the generated statement is **shown before it runs**, the
way `showGenerated` already does for a `DROP` and for a view's definition, and
it goes through the same checks as any other statement. A grouped re-run is a
`SELECT`, so a read-only connection can still do it.

#### Built: the chart

**Switching to Chart asks the server nothing.** Every number in the picture is
arithmetic over rows already in the tab, so a result whose connection has since
gone away still charts. Re-running a statement as a `GROUP BY` is a different
kind of act and has its own control, below.

There is no configuration to do first. The column types choose:

| The result holds | Chart | Measure |
| --- | --- | --- |
| one text or bool column | donut, or bars past eight groups | rows per value |
| that, plus a numeric column | ranked bars, largest first | sum of the numeric |
| a temporal column + numeric | bars in time order, bucketed by day | sum per day |
| numbers only | none — it says which part is missing | — |

The label column is **the first of its family, left to right**, not the best by
some score: a result's column order is the author's own, and the first text
column in a `SELECT` is nearly always what the row is about.

Four things that are not obvious from that table, each of which would be a
quiet wrong answer:

* **Grouping is on the painted text**, through the grid's own `cellText`. A
  NULL groups as the four characters the table shows. Grouping on the raw value
  would put `null` and the string `"NULL"` in one bucket in the chart and two
  in the grid.
* **A `DECIMAL` is parsed, not skipped.** The numeric columns that matter most
  arrive as strings precisely so nothing rounds them in transit; a sum that
  only added `typeof v === "number"` would silently leave the money out.
* **A timestamp is bucketed by day.** `created_at` is distinct in nearly every
  row, and a bar per row says nothing. The day is the only bucket available
  from the text alone. A result that spans one day keeps its timestamps,
  because there the detail is the shape.
* **A truncated result says so, on the chart.** This is the one that would
  otherwise be a lie: a run carries an auto-LIMIT, so a donut over the first
  page of a large table looks exactly like a donut over the whole of it.

The view switch gains a fourth button and no count. The other three count what
they hold; a chart is one picture of rows Results has already counted, and a
second count would be the same fact twice. The **result-set strip stays up** in
Chart and still chooses — which table you are charting and which view you are
in are different questions — and the chart draws the set the grid clamped to
(`ResultView.activeIndex()`) rather than re-deriving that rule beside it.

Results is also the table view the method requires beside a chart. It is the
same data, one click away, in the same control.

#### Built: the source strip

Three controls, and only one of them costs anything.

**Group by** and **Measure** describe the chart, not where its numbers come
from, so they redraw the rows in hand at once and ask nothing. Measure is one
control rather than two — *Count of rows*, then *Sum of* and *Average* per
numeric column — because "Sum of" with no column chosen is not a measure, and a
disabled second select beside it is one more thing to explain.

`ChartState.measure` starts at **null, not `"count"`**. A result of a name and a
number charts the sum of the number with nobody asking (§4.4), and a state that
began at `"count"` would have quietly overruled that rule the day the strip was
added. Null means "the column types decide", and the selects show what the
chart is *actually* doing — read back from the plan, so a control never
disagrees with the picture under it.

A measure also decides the form, and one of them decides it absolutely: a count
divides a whole into parts and a sum of a column does too, but **an average does
not**. Averages do not add up to anything, so an average is never drawn as a
ring.

**Source** is the one that asks. Where the engine can answer it, *These rows* /
*Ask the server*; where it cannot, a sentence in place of the control. The
sentence does not name the engine — the gate is a capability, and "Elasticsearch
cannot" would be a claim that goes stale the day a third engine arrives.

What is sent:

```sql
SELECT `status`, COUNT(*)
FROM (
<the statement that produced this result>
) AS `chart_source`
GROUP BY 1
ORDER BY 2 DESC
LIMIT 51
```

Five things in that, each deliberate:

* **`sql`, not `effectiveSql`.** The statement that *ran* carries the run's
  auto-LIMIT. Wrapping that would group the same truncated page this feature
  exists to escape — the proportions of a sample, computed more expensively.
* **It is shown before it runs**, in full and scrollable, with *Run*, *Open in
  a tab* and *Cancel*. This is the only place in the app where SQL nobody typed
  goes to a server.
* **The auto-LIMIT is off** for it. The statement carries its own `LIMIT`, and
  rewriting one the user has just approved would send something other than what
  they saw.
* **`LIMIT 51` for a cap of 50**, so "there were more groups" can be told from
  "there were exactly fifty" without a second query. Nothing else can say it:
  this statement's `LIMIT` is its own, so the run's `truncated` flag stays
  false.
* **The answer is kept beside the result, never in it** — `tab.chart.grouped`,
  cleared by `emptyResultState` with the column widths. Stage 35 keeps a
  diagnosis the same way, and for the same reason: this is the view's question,
  not the user's run, and putting it in `tab.result` would swap the grid out
  from under somebody who only wanted to look at a picture.

A temporal grouping becomes `DATE(col)` and orders by the day descending,
because the window worth having over time is the most recent one rather than
the biggest.

## 5. Milestones

- [x] **E1 — A column's width does not depend on the scroll position.**
- [x] **E2 — A drag resizes the column it was started on**, and the width that
      is recorded is that column's.
- [x] **E3 — A header menu**, with a fit that measures values rather than cells.
- [x] **E4 — Disconnecting asks at most once**, and never about an untitled
      buffer whose text outlives the drop — see the correction in §4.3 for the
      two cases where it does not.
- [x] **E5 — Clicking the active connection folds the panel**, and the rail
      says which state it is in without a second mark.
- [x] **E6 — A result can be charted** as drawn in §4.4, from the rows in hand.
- [x] **E7 — A chart can ask the server for its own numbers**, with the
      statement shown first.
- [x] **E8 — Confirmed by use** on Windows against a real database (2026-12-15).

## 6. Tests

Nothing tested the grid's column widths before this stage, which is how
`table-layout: fixed` sat in the stylesheet for four stages without ever being
in effect, and how a resize grip spent the same four stages dragging its
neighbour.

| Where | What it holds |
| --- | --- |
| `grid-widths.spec.ts` | the headers and the table measured at the top of a 600-row result and at the bottom, and found equal — the fixture's later rows are much wider than its first fifty, so an automatic layout gives two different answers |
| `grid-widths.spec.ts` | a drag landing on the column whose grip was pulled, and on neither neighbour; the table growing by exactly what that column grew |
| `grid-widths.spec.ts` | the dragged width surviving a tab switch, which is the round trip through the tab's own `colWidths` |
| `grid-widths.spec.ts` | the menu's four items, in order, headed by the column's name and type |
| `grid-widths.spec.ts` | a fit taken at the top of the 600-row fixture, where every rendered cell holds one character, coming out wide enough for a 57-character value 550 rows away — and equal to the fit taken from the bottom |
| `grid-widths.spec.ts` | a three-digit column fitted without cutting off its own name, asserted as `scrollWidth <= clientWidth` on the header rather than as a number |
| `grid-widths.spec.ts` | *Fit every column* narrowing the narrow one and widening both wide ones in one gesture, with the table still the sum of its columns |
| `grid-widths.spec.ts` | a double-click on the grip fitting that column and leaving it unselected |
| `grid-widths.spec.ts` | a typed 320 applied, surviving a tab switch, and the dialog prefilled with the width the column has now; Escape changing nothing |
| `chart-view.spec.ts` | one text column drawn as a donut, the shares worked out from the values and the largest slice first |
| `chart-view.spec.ts` | the ring taking slots 1, 2, 3 in order, resolving to three different colours, and every slice shorter than its own share by the 2px gap |
| `chart-view.spec.ts` | nine distinct values drawn as bars rather than as a ninth hue, in one tone with no row drained |
| `chart-view.spec.ts` | a `DECIMAL` sent as a string summed rather than skipped, and a NULL adding nothing without removing its group |
| `chart-view.spec.ts` | a `DATETIME` bucketed by day, in time order even though the middle day is the biggest; a result inside one day keeping its timestamps |
| `chart-view.spec.ts` | a result of only numbers saying which part is missing, with the way back to the rows beside it |
| `chart-view.spec.ts` | a truncated result charted with the sentence that says it is a sample |
| `chart-view.spec.ts` | the result-set strip up in Chart, picking which set is drawn; and the view asking the server nothing when it is switched to |
| `chart-view.spec.ts` | the same three charts on **Elasticsearch's own type names** — `keyword`, `text`, `long`, `datetime`, `boolean` — which is the only thing in this view a second engine could break |
| `chart-view.spec.ts` | Group by and Measure redrawing the rows in hand with no query; an average drawn as bars and never as a ring, at the mean of its group rather than the sum |
| `chart-view.spec.ts` | the generated statement shown before it runs, wrapping the user's own SQL, asking for one row more than its cap; *Cancel* sending nothing |
| `chart-view.spec.ts` | a grouped answer charted from the server's numbers, the sample warning gone, the grid still holding the user's own rows, and *These rows* going back without a query |
| `chart-view.spec.ts` | Elasticsearch offered the chart and the two free controls but **not** the re-run, with a sentence that does not name it; MySQL offered it on the identical result |
| `chart-view.spec.ts` | the grouped re-run in the log, with its row saying the statement was generated rather than hunting the buffer for it |
| `chart-view.spec.ts` | a pin surviving a different query run in the same tab, still carrying its old question and its old numbers — the §8.4 requirement, stated as a test |
| `chart-view.spec.ts` | pins stacking under the live chart, which does not move; Remove taking one away |
| `chart-view.spec.ts` | Refresh re-running the pin's own statement, changing its numbers and not its chart, and landing in the log |
| `chart-view.spec.ts` | a refresh whose columns moved saying so on the card and keeping the chart it had |
| `disconnect-tabs.spec.ts` | three untitled buffers and no dialog at all; the tabs still there afterwards |
| `disconnect-tabs.spec.ts` | two unsaved files, one dialog, both named in it; *Save all* writing both; *Cancel* leaving the connection up and the backend never asked |
| `disconnect-tabs.spec.ts` | deleting a connection listing its untitled buffer, and *Cancel* leaving the connection in the rail with its profile undeleted |
| `schema-toggle.spec.ts` | the second click folding the pane and the third bringing it back; the bar shorter and fainter rather than gone; `Ctrl+B` and the rail describing one state; an offline row drawing no bar either way; a switch bringing the pane back |

Every fix was falsified by copying the file aside and putting the defect back
— never `git checkout`. `children[idx]` failed the drag test on *"the column to
the left of the grip was resized instead"*; removing the `sizeTable()` call
failed the scroll test on *"the headers changed width when the result was
scrolled"*; dropping the `keepsTabs` filter failed on *"an untitled buffer was
prompted about"*; and letting `remove` ignore what `disconnect` answered failed
the delete test. The header menu was falsified the same way: measuring the
rendered cells instead of `this.rows` took the fit from 427px to 48px and failed
three tests on *"the fit used the rows in view instead of the result"*; starting
`widest` at `0` instead of the header's width failed on *"the header's own name
was cut off by the fit"*; and `children[idx]` in `setColWidth` — the gutter
offset again, on a second code path — failed five. The source strip was
falsified three ways: dropping the `derivedTables` check offered Elasticsearch
a control it cannot use; `LIMIT 50` instead of 51 failed the generated-SQL
assertion; and running without waiting for the dialog failed on *"Cancel ran
the statement anyway"*. The Elasticsearch charts were falsified by taking that
engine's type names out of `coltype.ts`, which failed two of its five tests and
none of MySQL's.

§8's work was falsified the same way. Clearing `chartPins` on a run failed the
survival test on *"Expected: 1, Received: 0"* — and the first attempt at that
falsification, adding the field to `emptyResultState`, **passed**, because the
run path does not call it. That is worth recording: the test guards the
behaviour, not the mechanism, and only the second attempt proved it. Dropping
the `pushRun` from a pin's refresh failed the log assertion. The Chart view was
falsified four ways: taking the gap out of a slice failed on the dash sum; a
ninth slot failed the bars test on its count; dropping the string branch from
`asNumber` failed the `DECIMAL` sum; and leaving the strip's `onSelect` without
its redraw left the chart titled *Rows by country* while the first tab was
selected. In each case the other tests stayed green, which is what says
the guards are independent rather than one assertion wearing four names.

## 8. After use

Confirmed working on Windows against a real database, which closed E8. Four
things came out of that, three of them already written down here as open.

### 8.1 One `compact`, with one rule

`src/numbers.ts`. It existed twice — `workload.ts` and `diagnose.ts` — and the
two disagreed: `1.2 K` against `1.2k`, `108.41 B` against `108B`, one keeping
decimals below ten thousand and the other rounding them away. Neither copy was
wrong on its own, which is how that survives.

The rule now is **three significant figures above ten thousand**, unit spaced
and capitalised, everything below printed in full with separators. Three rather
than the two decimal places the dock used, because these are counts of rows a
server walked — `108,410,167,913` — and the fourth and fifth digits are noise
in an 86px column. Two panels changed on purpose: `108.41 B` is now `108 B`,
`119k` is now `119 K`. The Chart view's own `figure` is gone with them.

### 8.2 A generated statement is in the log

The grouped re-run and a pin's refresh are both `pushRun`, like everything
else. A log that showed only the statements somebody typed would be a log you
cannot trust to be complete, which is the one thing Sequence is for.

`SequenceRun.generated` is new, and it is set only where the statement really
is ours. Its offsets point into text that was never in the buffer, so a reveal
has to say what it is — *"the Chart view generated this statement; it was never
in this tab"* — rather than go looking and report it missing, which would send
somebody through their own undo history for a statement they never wrote. A
pin of *these rows* re-runs the user's own SQL, so that one is not marked and
reveals normally.

### 8.3 The schema's rail button is gone

Two controls for one piece of state, one of which had to be kept in step with
the other, where the state is visible either way: the connection's own bar says
whether the pane is open, and clicking that connection toggles it. `Ctrl+B`
stays, and `toggleSchema` no longer has anything to tell.

The one case that lost something: a window with **no connection** has the
keyboard and nothing else, because there is no live rail item to click. Judged
acceptable — with no connection the pane holds an empty tree — but it is the
cost, and it is written down rather than discovered later.

### 8.4 Pinned charts

> *"create a chart to see a data, then pin and create another so we can see one
> on top of the other for comparisons … sometimes we need to change the query
> but that does not mean change the chart"*

That last clause is the whole design. The second chart in a comparison is
nearly always the first query with something altered, so a pin that followed
the tab's result would vanish at the exact moment it was wanted. `chartPins`
therefore sits on the tab **outside `emptyResultState`** — the one piece of
chart state that does, and the asymmetry is the point: the live chart's
configuration belongs to the current result, a pin does not.

**A pin keeps its plan, not its rows.** The rows belong to a result the next
run replaces, they are the expensive half by orders of magnitude, and redrawing
a chart needs none of them. What it keeps instead is the statement that
produced them, which is what lets it go and get them again. `renderPlan` was
split out of `paintChart` for exactly this: a plan draws with no source at all.

| On a pin | |
| --- | --- |
| **Refresh** | runs the pin's own statement again, with the pin's own group-by and measure — an update, not a new chart wearing an old one's place. Reproduces the original run: auto-LIMIT for a pin of these rows, off for a grouped one, whose statement carries its own. |
| **Remove** | stops keeping it. |
| the statement | printed on the card. Two pins of the same shape from different queries carry the same title — `Rows by status` twice — so this is the only thing that tells them apart. |
| a failed refresh | says so on the card **and keeps the chart it had**. A pin that silently emptied because the columns moved would be worse than one that says its query stopped answering the same question. |

Pins stack under the live chart, newest first: the live chart is where the work
is and must not move as pins accumulate, and the pin just made is the one being
compared against it.

#### A correction, from use: pinning is not copying

> *"the pin looks like it push the chart to the bottom but the pin still shows
> ... Otherwise when pinning we have same chart twice"*

The first build drew the live chart **and** its pin, which put the identical
picture on screen twice with a Pin button still offering to make a third. A pin
*is* that chart; what pinning changes is which buttons it carries.

So `ChartState.pinnedAs` names the pin that stands in for the live chart, and
while it is set the live chart is not drawn at all. The chart does not move
when you pin it — Pin becomes Refresh and Remove, and nothing else happens.
Anything that would draw a *different* chart clears the stand-in and fills the
live slot again: a new measure, a new group-by, the other source, a new run.
**Changing the measure is what puts a second chart on top of the kept one**,
which is the comparison the feature is for.

That also exposed a leak worth its own line: `tab.chart` is part of
`emptyResultState`, but a run does not call it — it assigns `tab.result` and
clears `colWidths` by hand. So the chart's configuration, *and a grouped answer
about the previous statement*, survived into the next result. `run()` now
resets it. The pins do not reset, which is the whole point of them.

### 8.5 The chart's controls follow D5

Pin, Refresh and Remove were built as bare text, which breaks Stage 38's D5
two ways: `Show labels` cannot reach a word that is not a `.btn-label`, and
with labels off three empty boxes is what would have been left. They are
`mini labelled` now — a glyph leads, the word follows inside a `.btn-label`,
and `Show the rows` in the empty state went with them.

`icons.ts` gains a `pin`: a drawing pin seen from the side, head, shaft and
point, rather than the map marker the word also means — what this does is hold
a thing in place on a page, not mark a location on one. Remove takes `close`
and not `trash`, because it stops keeping a chart and deletes nothing; a bin
would say otherwise.

A test now asserts the glyph, the `.btn-label` and the `labelled` class on all
three, because the rule lives in another stage's doc and a new button is
exactly where it goes missing.

### 8.6 The fixture schema is invented, as it should always have been

This repository is public, and its fixtures carried a real database: the
tables, columns and index names of the server the performance work (Stage 31),
the schema-relevance work (Stage 30) and the diagnosis work were measured
against, including a verbatim field report naming eight of its tables.

Renamed throughout to an invented library domain — `Publisher`,
`loaned_title`, `loaned_reader`, `readers`, `reader_status`, `branch_sub_id`,
`libdata`, and the rest — across three stage docs, five Rust modules and four
spec files. The *shapes* are kept, because several tests turn on them: the
mixed-case table beside its lowercase form, the `CamelCase` column in a
snake_case table, the index names that exercise prefix matching, and the
alphabetical positions that Stage 30's "past the letter C" story depends on.

Two things were left alone on purpose. `acl_rule` with `ptype` and `v0` is
Casbin's own schema, present in thousands of projects and not anybody's
invention. And the **measurements** stay — 40,668,477 executions, 108 billion
rows, 79h 23m — because a number without a name identifies nothing and they
are the evidence three stages were argued from.

**Renaming does not reach the history.** Every one of these names is still in
this repository's earlier commits, and a public repository's history is public.
Changing that means rewriting it, which is a decision about the published
repository rather than a change to the working tree.

### 8.7 Asking for a shape, and letting an agent ask

Two questions from use, with one answer each.

**"What defines which chart type each gets?"** The rule in §4.4, and until now
it was the *only* rule. Auto still is: a count divides a whole into parts, a
sum beside a label is usually a comparison, a time axis is always a sequence.

**"What if I want something specific?"** You could not say so. *Source* changes
where the numbers come from and never how they are drawn, and there was no
other control. The strip now has a third: **Chart** — *Auto*, *Donut*, *Bars*.
Auto names the shape it chose (`Auto (bars)`) so the question stays askable.

The heuristic is a guess at what somebody wants to see, which is the right
default and the wrong law. Two things still overrule the overrule, because they
are not taste:

| Refused | Because |
| --- | --- |
| a donut of an **average** | averages do not add up to anything, so a ring of them draws a whole that does not exist |
| a donut of **more than eight parts** | a ninth colour is one nobody with a colour vision deficiency can tell from one of the eight |

Bars are never refused — bars draw everything a ring can, and more. A refusal
is **a sentence on the chart**, and the control keeps saying what was asked
for: a request that rewrote itself to the answer could not be asked twice.

That also corrected §4.4's rule, which had been stricter than its own argument.
The argument was about averages; it was being applied to sums as well. A sum of
revenue by region *is* part-to-whole, and `Donut` will now draw it.

**"Is MCP updated so agents can set up charts?"** It was not — the server had
eight tools and none of them knew the Chart view existed. It has nine now.

`chart_tab` takes a tab id, optionally `by`, `measure`, `of` and `form`, and
returns what was drawn: the title, the shape, the groups with their values and
shares, what was folded, whether the rows were truncated, and the refusal if
there was one.

**It runs nothing**, which is the line every tool on this server holds and the
reason it is allowed to change what the user is looking at at all. It arranges
rows they already asked for, in a view they can switch away from, and every
figure it reports is one on their screen. An agent that wants the proportions
of a whole table writes the `GROUP BY` into the SQL it hands to `put_query`,
and the user runs it. This server does not get to decide that a query against
somebody's database is worth running.

The request is written into `tab.chart` — the same place the strip writes — so
afterwards it is sitting in controls the user can see and change. A
configuration applied invisibly would be a chart nobody could account for.
`TOOL_NAMES` went from eight to nine, which is a test that has to be edited by
hand on purpose: the advertised surface of a server other people's agents talk
to does not grow by accident.

#### One thing found on the way

`baseline.rs`'s test temp directory was named from the process id and the
clock. `cargo test` runs on several threads, two can read the same nanosecond
on a coarse clock, and the loser then loads the winner's file. It failed about
one run in twenty — the worst frequency a test can have, often enough to block
a release and rare enough to look like something else. Now seeded with an
atomic counter as well. Twenty-three consecutive runs since; the one failure
observed before that was not captured by name, so this is a cause fixed rather
than a suite proved clean.

## 9. Still open

**A re-run forgets the widths**, by design: `tab.colWidths.clear()` runs on
every execution because the next result may not have the same columns. Worth
revisiting once the header menu exists — a width somebody typed is a stronger
statement than one a default produced, and losing it on every run of the same
query may be the wrong trade. Not changed here, because nothing has asked for
it and the current rule is written down. Now that the menu exists the case is
sharper, and still not acted on: a width someone typed into *Set width…* is the
clearest statement of intent in the pane, and it is the one thing a re-run of
the same query throws away.

**Elasticsearch has no grouped re-run.** The chart works there in full; only
the re-run is gated, for the reason in D-6. The way to give it one is to
compose the grouped query from the original statement's `FROM` tail rather than
wrapping it — which is *more* reliable on that engine than on MySQL, because
its SQL has no joins and no CTEs to get wrong. Not built, because it is a second
code path for the same feature and nothing has asked for it yet.

**The corner cell has no menu.** Right-clicking the select-everything corner
does nothing, where *Fit every column* would be the obvious thing for it to
offer. Left out deliberately: the plan put the menu on a column header, and the
corner wants a *Reset every column* beside it to be worth having, which is a
decision rather than a line.

**A pin cannot be compared across tabs.** Pins belong to the tab that made
them, so comparing a chart from one tab with a chart from another means
rebuilding one of them. Per tab is right for the gesture that was asked for —
edit this query, chart it again, compare — and anything wider is a decision
about where a pin lives rather than a missing line.

**A chart cannot be asked for by an agent beyond the rows in hand.**
`chart_tab` charts what a tab holds. Grouping the whole table from an agent
means `put_query` with a `GROUP BY` and a person pressing Run — deliberately,
but it does mean two steps where the app itself has one.

**Nothing refreshes every pin at once.** Each has its own Refresh. A pin is a
query, so "refresh all" is *n* queries from one click, which is worth asking
for rather than assuming.

The four questions this stage opened with are answered in §3.
