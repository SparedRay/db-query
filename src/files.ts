// File open/save UX.
//
// Two quiet ways to destroy someone's work, both guarded here and in Rust:
//
//   * Saving a lossily-decoded buffer over its source. A file that was not
//     valid UTF-8 came back with U+FFFD replacement characters; writing that
//     back discards the original bytes for good. Such tabs refuse Save and
//     offer Save As instead.
//   * Overwriting a file that changed on disk since we opened it. The backend
//     compares mtime and reports a conflict; we ask rather than choosing.

import type { EditorView } from "@codemirror/view";

import { api, type OpenedFile } from "./api";
import type { ScriptTab, TabManager } from "./tabs";
import { choose } from "./dialog";

// ------------------------------------------------------------------- file ux

export interface FileUxDeps {
  tabs: TabManager;
  view: EditorView;
  /** Show a transient message in the results area. */
  notify: (message: string) => void;
  /** Refresh the per-tab file indicator in the editor pane header. */
  refreshNote: () => void;
}

export interface FileUx {
  openViaDialog: () => Promise<void>;
  openPaths: (paths: string[]) => Promise<void>;
  save: (tab: ScriptTab) => Promise<boolean>;
  saveAs: (tab: ScriptTab) => Promise<boolean>;
  confirmClose: (tab: ScriptTab) => Promise<boolean>;
  /** Dropping a connection: one dialog for all of its tabs. */
  confirmDrop: (open: ScriptTab[], keepsTabs: boolean) => Promise<boolean>;
  confirmQuit: () => Promise<boolean>;
}

export function createFileUx(deps: FileUxDeps): FileUx {
  const { tabs, notify, refreshNote } = deps;

  function adopt(f: OpenedFile) {
    // A tab must belong to a connection, so there is nowhere to put a file
    // until one is active. Say so rather than throwing.
    if (!tabs.activeConnection()) {
      notify("Open a connection first — a script tab belongs to one.");
      return;
    }

    // Never open one file into two tabs: they would race each other's saves and
    // whichever wrote last would silently win.
    const existing = tabs.all().find((t) => t.filePath === f.path);
    if (existing) {
      tabs.activate(existing.id);
      notify(`${f.name} is already open.`);
      return;
    }

    const active = tabs.active();
    const reuseEmpty =
      active && !active.filePath && !tabs.isDirty(active) && tabs.textOf(active).trim() === "";

    if (reuseEmpty && active) {
      tabs.replaceDoc(active, f.contents);
      tabs.markSaved(active, {
        path: f.path,
        name: f.name,
        mtimeMs: f.mtimeMs,
        baseline: tabs.docOf(active),
      });
      active.dialect = f.dialect;
      active.encoding = f.encoding;
      active.lineEnding = f.lineEnding;
      active.bom = f.bom ?? false;
    } else {
      tabs.create({
        contents: f.contents,
        title: f.name,
        filePath: f.path,
        dialect: f.dialect,
        encoding: f.encoding,
        lineEnding: f.lineEnding,
        bom: f.bom ?? false,
        mtimeMs: f.mtimeMs,
      });
    }

    if (f.encoding === "utf-8-lossy") {
      notify(
        `${f.name} is not valid UTF-8. It opened with replacement characters, ` +
          `so saving over it would destroy the original bytes — Save is disabled. ` +
          `Use Save As to write a copy.`,
      );
    } else if (f.large) {
      notify(`${f.name} is large (${(f.sizeBytes / 1048576).toFixed(1)} MB). Linting is eased off.`);
    }
    refreshNote();
  }

  async function openViaDialog() {
    try {
      const f = await api.openFileDialog();
      if (f) adopt(f);
    } catch (err) {
      notify(String(err));
    }
  }

  async function openPaths(paths: string[]) {
    for (const path of paths) {
      try {
        adopt(await api.readFile(path));
      } catch (err) {
        // One bad file in a multi-file drop must not abandon the rest.
        notify(String(err));
      }
    }
  }

  async function writeTo(tab: ScriptTab, path: string, expectMtime: number | null) {
    // Snapshot before the await: anything typed during the write stays unsaved.
    const snapshot = tabs.docOf(tab);
    const text = snapshot.toString();
    const outcome = await api.saveFile(path, text, expectMtime, tab.lineEnding, tab.bom);

    if (outcome.type === "conflict") {
      const pick = await choose(
        "File changed on disk",
        `${tab.title} has been modified since you opened it. Overwriting will discard those changes.`,
        [
          { value: "cancel", label: "Cancel", primary: true },
          { value: "reload", label: "Reload from disk" },
          { value: "overwrite", label: "Overwrite", danger: true },
        ],
      );
      if (pick === "reload") {
        const fresh = await api.readFile(path);
        tabs.replaceDoc(tab, fresh.contents);
        tab.mtimeMs = fresh.mtimeMs;
        tab.encoding = fresh.encoding;
        tab.lineEnding = fresh.lineEnding;
        tab.bom = fresh.bom ?? false;
        refreshNote();
        return false;
      }
      if (pick !== "overwrite") return false;
      // Explicit overwrite: drop the expectation and write.
      const forced = await api.saveFile(path, text, null, tab.lineEnding, tab.bom);
      if (forced.type !== "saved") return false;
      tabs.markSaved(tab, {
        path,
        name: path.split("/").pop() ?? tab.title,
        mtimeMs: forced.mtimeMs,
        baseline: snapshot,
      });
      refreshNote();
      return true;
    }

    tabs.markSaved(tab, {
      path,
      name: path.split("/").pop() ?? tab.title,
      mtimeMs: outcome.mtimeMs,
      baseline: snapshot,
    });
    refreshNote();
    return true;
  }

  async function saveAs(tab: ScriptTab): Promise<boolean> {
    const snapshot = tabs.docOf(tab);
    try {
      const saved = await api.saveFileDialog(
        tab.title,
        snapshot.toString(),
        tab.lineEnding,
        tab.bom,
      );
      if (!saved) return false; // cancelled
      tabs.markSaved(tab, {
        path: saved.path,
        name: saved.name,
        mtimeMs: saved.mtimeMs,
        baseline: snapshot,
      });
      // A copy written by us is valid UTF-8 whatever the source was, so Save
      // becomes available again.
      tab.encoding = "utf-8";
      refreshNote();
      return true;
    } catch (err) {
      notify(String(err));
      return false;
    }
  }

  async function save(tab: ScriptTab): Promise<boolean> {
    if (!tab.filePath) return saveAs(tab);

    if (tab.encoding === "utf-8-lossy") {
      const pick = await choose(
        "Cannot save over this file",
        `${tab.title} was not valid UTF-8, so it was opened with replacement characters. ` +
          `Saving would discard the original bytes. Save a copy instead?`,
        [
          { value: "saveas", label: "Save As…", primary: true },
          { value: "cancel", label: "Cancel" },
        ],
      );
      return pick === "saveas" ? saveAs(tab) : false;
    }

    try {
      return await writeTo(tab, tab.filePath, tab.mtimeMs);
    } catch (err) {
      notify(String(err));
      return false;
    }
  }

  async function confirmClose(tab: ScriptTab): Promise<boolean> {
    if (!tabs.isDirty(tab)) return true;
    const pick = await choose(
      "Unsaved changes",
      `${tab.title} has unsaved changes.`,
      [
        { value: "save", label: "Save", primary: true },
        { value: "cancel", label: "Cancel" },
        { value: "discard", label: "Discard", danger: true },
      ],
    );
    if (pick === "save") return save(tab);
    return pick === "discard";
  }

  /**
   * Dropping a connection asks **once**, about what the drop actually risks.
   *
   * Until Stage 40 this was `confirmClose` in a loop, one modal per tab, each
   * naming only its own tab. Measured: three untitled tabs produced three
   * dialogs, and the tab strip held four items before and four after. The
   * prompt was asking what to do with work that survived either answer, three
   * times, with only a name changing between them — which `confirmQuit` below
   * already calls "how people learn to click through prompts".
   *
   * **`keepsTabs` is the whole of the judgement.** Disconnecting a *saved*
   * connection leaves its tabs on screen: `onDisconnected` clears each result
   * and nothing else, and the session file has held the text since Stage 7. So
   * an untitled buffer is in no danger and earns no prompt, exactly as it
   * earns none when quitting.
   *
   * An **ad-hoc** connection, and any connection being deleted, is the other
   * case: `onRemoved` discards the tabs and `session.forget` drops the stored
   * workspace, so an untitled buffer is the only copy there is. Those are
   * listed too. Getting this backwards would have turned "stop prompting about
   * untitled buffers" into a way to lose one.
   */
  async function confirmDrop(open: ScriptTab[], keepsTabs: boolean): Promise<boolean> {
    const dirty = open.filter((t) => tabs.isDirty(t));
    const atRisk = keepsTabs ? dirty.filter((t) => t.filePath !== null) : dirty;
    if (atRisk.length === 0) return true;

    // A document rather than a sentence, because the list is the point: the
    // per-tab loop's one virtue was that it named every tab, and a single
    // dialog has to keep that.
    const body = document.createElement("div");
    const lead = document.createElement("p");
    const n = atRisk.length;
    lead.textContent = keepsTabs
      ? `${n} open file${n === 1 ? " has" : "s have"} unsaved changes. ` +
        "Disconnecting keeps every tab open — this is only about what is written to disk."
      : `${n} tab${n === 1 ? " has" : "s have"} unsaved changes, and ` +
        `${n === 1 ? "it closes" : "they close"} with this connection.`;
    const list = document.createElement("ul");
    for (const t of atRisk) {
      const li = document.createElement("li");
      // textContent: a title is a file name off the disk.
      li.textContent = t.title;
      list.append(li);
    }
    body.append(lead, list);

    const pick = await choose("Unsaved changes", body, [
      { value: "save", label: n === 1 ? "Save" : "Save all", primary: true },
      { value: "cancel", label: "Cancel" },
      {
        value: "discard",
        label: keepsTabs ? "Disconnect anyway" : "Discard",
        danger: true,
      },
    ]);

    if (pick === "save") {
      // One failure stops the drop. `save` falls back to Save As for an
      // untitled buffer, so a cancelled file dialog lands here too — and a
      // connection that went down anyway would take the work with it.
      for (const t of atRisk) {
        if (!(await save(t))) return false;
      }
      return true;
    }
    return pick === "discard";
  }

  /**
   * Quitting asks about **files**, not buffers.
   *
   * Tabs are remembered across restarts now, so an untitled buffer is not at
   * risk and no longer earns a prompt — prompting about work that is provably
   * safe is how people learn to click through prompts. A file-backed tab with
   * unsaved edits still does: what persists is the buffer, not the file, and
   * the stale bytes on disk are what something else will read.
   */
  async function confirmQuit(): Promise<boolean> {
    const dirty = tabs.all().filter((t) => t.filePath !== null && tabs.isDirty(t));
    if (dirty.length === 0) return true;
    const names = dirty.map((t) => t.title).join(", ");
    const pick = await choose(
      "Unsaved changes",
      dirty.length === 1
        ? `${names} has unsaved changes.`
        : `${dirty.length} tabs have unsaved changes: ${names}.`,
      [
        { value: "cancel", label: "Keep editing", primary: true },
        { value: "discard", label: "Quit anyway", danger: true },
      ],
    );
    return pick === "discard";
  }

  return { openViaDialog, openPaths, save, saveAs, confirmClose, confirmDrop, confirmQuit };
}
