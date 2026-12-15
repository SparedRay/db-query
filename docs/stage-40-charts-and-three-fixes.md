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
| `Ctrl+B`, `#btn-schema` | toggle | toggle (unchanged) |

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

## 5. Milestones

- [x] **E1 — A column's width does not depend on the scroll position.**
- [x] **E2 — A drag resizes the column it was started on**, and the width that
      is recorded is that column's.
- [ ] **E3 — A header menu**, with a fit that measures values rather than cells.
- [x] **E4 — Disconnecting asks at most once**, and never about an untitled
      buffer whose text outlives the drop — see the correction in §4.3 for the
      two cases where it does not.
- [x] **E5 — Clicking the active connection folds the panel**, and the rail
      says which state it is in without a second mark.
- [ ] **E6 — A result can be charted** as drawn in §4.4, from the rows in hand.
- [ ] **E7 — A chart can ask the server for its own numbers**, with the
      statement shown first.
- [ ] **E8 — Confirmed by use** on Windows against a real database.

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
the delete test. In each case the other tests stayed green, which is what says
the guards are independent rather than one assertion wearing four names.

## 7. Still open

**A re-run forgets the widths**, by design: `tab.colWidths.clear()` runs on
every execution because the next result may not have the same columns. Worth
revisiting once the header menu exists — a width somebody typed is a stronger
statement than one a default produced, and losing it on every run of the same
query may be the wrong trade. Not changed here, because nothing has asked for
it and the current rule is written down.

The four questions this stage opened with are answered in §3.
