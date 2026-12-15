// Modal questions, asked with our own <dialog> rather than window.confirm.
//
// Tauri routes window.confirm/alert/prompt through the dialog plugin, which
// needs its own permission — and without it the call rejects and the caller
// silently does nothing. Ours needs no permission, matches the rest of the UI,
// and can offer more than two answers.

import { copyAndReport } from "./clipboard";

export interface Choice<T extends string> {
  value: T;
  label: string;
  primary?: boolean;
  danger?: boolean;
}

/**
 * Ask a question. Resolves to the chosen value, or `null` if dismissed —
 * Escape and backdrop dismissal both mean "cancel", never "go ahead".
 *
 * `message` is a string for almost every caller. A `Node` is accepted for the
 * one that has a *document* to show rather than a sentence — the update
 * offer, whose release notes are Markdown. **That is not a way in for HTML**:
 * the caller builds the nodes itself (see `markdown.ts`, which only ever calls
 * `createElement`), and nothing here parses a string into markup.
 */
export function choose<T extends string>(
  title: string,
  message: string | Node,
  choices: Choice<T>[],
): Promise<T | null> {
  return new Promise((resolve) => {
    const dlg = document.createElement("dialog");
    dlg.className = "ask";

    const h = document.createElement("h2");
    h.textContent = title;
    // A `<p>` for a sentence; a `<div>` for a document. Not cosmetic: a
    // paragraph cannot legally hold a heading, a list or a `<pre>`, and the
    // `white-space: pre-line` that makes multi-line messages readable would be
    // inherited by rendered Markdown and undo its own line breaking.
    const body = document.createElement(typeof message === "string" ? "p" : "div");
    if (typeof message === "string") {
      // textContent, not innerHTML: these messages carry file names, connection
      // names and server errors, none of which we control.
      body.textContent = message;
    } else {
      body.className = "ask-body";
      body.append(message);
    }
    const menu = document.createElement("menu");

    let settled = false;
    const done = (value: T | null) => {
      if (settled) return;
      settled = true;
      dlg.close();
      dlg.remove();
      resolve(value);
    };

    for (const c of choices) {
      const b = document.createElement("button");
      b.type = "button";
      b.textContent = c.label;
      if (c.primary) b.classList.add("primary");
      if (c.danger) b.classList.add("danger");
      b.onclick = () => done(c.value);
      menu.append(b);
    }

    dlg.append(h, body, menu);
    dlg.addEventListener("cancel", (e) => {
      e.preventDefault();
      done(null);
    });
    document.body.append(dlg);
    dlg.showModal();
    (menu.querySelector("button.primary") as HTMLButtonElement | null)?.focus();
  });
}

/**
 * Ask for a number, with one input in the body.
 *
 * Built here rather than with `window.prompt` for the reason at the top of this
 * file, and alongside `choose` rather than inside it because a question with a
 * value to type is a different question: Escape, the backdrop and an entry that
 * is not a number all mean cancel, so nothing can come back a silent `0`.
 */
export function askNumber(
  title: string,
  message: string,
  opts: { value: number; min: number; max: number; unit?: string },
): Promise<number | null> {
  return new Promise((resolve) => {
    const dlg = document.createElement("dialog");
    dlg.className = "ask";

    const h = document.createElement("h2");
    h.textContent = title;

    const p = document.createElement("p");
    p.textContent = message;

    const field = document.createElement("div");
    field.className = "ask-field";
    const input = document.createElement("input");
    input.type = "number";
    input.min = String(opts.min);
    input.max = String(opts.max);
    input.value = String(Math.round(opts.value));
    field.append(input);
    if (opts.unit) {
      const unit = document.createElement("span");
      unit.className = "ask-unit";
      unit.textContent = opts.unit;
      field.append(unit);
    }

    const menu = document.createElement("menu");

    let settled = false;
    const done = (value: number | null) => {
      if (settled) return;
      settled = true;
      dlg.close();
      dlg.remove();
      resolve(value);
    };
    // Clamped rather than refused: someone who types 4000 wants the column as
    // wide as it can go, and an error to read instead is a worse answer.
    const accept = () => {
      const n = Number(input.value);
      done(Number.isFinite(n) ? Math.min(opts.max, Math.max(opts.min, Math.round(n))) : null);
    };

    const ok = document.createElement("button");
    ok.type = "button";
    ok.className = "primary";
    ok.textContent = "Set";
    ok.onclick = accept;
    const cancel = document.createElement("button");
    cancel.type = "button";
    cancel.textContent = "Cancel";
    cancel.onclick = () => done(null);
    menu.append(ok, cancel);

    // Enter in the field is the same as pressing Set: a one-field dialog that
    // ignores Enter is a dialog people press Enter at twice and then click.
    input.onkeydown = (e) => {
      if (e.key === "Enter") {
        e.preventDefault();
        accept();
      }
    };

    dlg.append(h, p, field, menu);
    dlg.addEventListener("cancel", (e) => {
      e.preventDefault();
      done(null);
    });
    document.body.append(dlg);
    dlg.showModal();
    input.focus();
    input.select();
  });
}

/**
 * Show one cell's whole value.
 *
 * The grid ellipsises every cell, so a JSON document or a paragraph of text is
 * unreadable in the table and there was no way to reach the rest of it. This is
 * a viewer and nothing more: it never writes anything back.
 */
export function showValue(title: string, value: string | null) {
  const dlg = document.createElement("dialog");
  dlg.className = "viewer";

  const h = document.createElement("h2");
  h.textContent = title;

  const meta = document.createElement("p");
  meta.className = "viewer-meta";

  const body = document.createElement("pre");
  body.className = "viewer-body";

  const menu = document.createElement("menu");
  const note = document.createElement("span");
  note.className = "viewer-note";

  const close = () => {
    dlg.close();
    dlg.remove();
  };

  if (value === null) {
    // A real NULL, which must not be confused with the four-character string.
    meta.textContent = "SQL NULL — not the text “NULL”.";
    body.classList.add("is-null");
    body.textContent = "NULL";
  } else {
    const parsed = asJsonDocument(value);
    // Formatted by default when it is JSON: that is the whole point of opening
    // it. `Raw` is one click away and shows the bytes exactly as stored.
    let formatted = parsed !== undefined;

    const render = () => {
      body.textContent =
        formatted && parsed !== undefined ? JSON.stringify(parsed, null, 2) : value;
      meta.textContent =
        `${value.length.toLocaleString()} characters` +
        (parsed !== undefined ? (formatted ? " · JSON, formatted" : " · JSON, raw") : "");
    };

    if (parsed !== undefined) {
      const toggle = document.createElement("button");
      toggle.type = "button";
      toggle.textContent = "Raw";
      toggle.onclick = () => {
        formatted = !formatted;
        toggle.textContent = formatted ? "Raw" : "Format";
        render();
      };
      menu.append(toggle);
    }

    const copy = document.createElement("button");
    copy.type = "button";
    copy.textContent = "Copy";
    // Copies what is on screen: formatting it and then copying something else
    // would be a small lie the user cannot see. Hence `textContent` at press
    // time rather than `value`, and hence not `wireCopyButton`'s default of
    // reporting on the button — this viewer has a note beside the menu with
    // room for the whole error.
    copy.onclick = () =>
      copyAndReport(body.textContent ?? "", (outcome) => {
        note.textContent =
          outcome === null ? "" : outcome.ok ? "Copied." : outcome.error;
        note.classList.toggle("copy-failed", outcome?.ok === false);
      });
    menu.append(copy);
    render();
  }

  const closeBtn = document.createElement("button");
  closeBtn.type = "button";
  closeBtn.className = "primary";
  closeBtn.textContent = "Close";
  closeBtn.onclick = close;
  menu.append(note, closeBtn);

  dlg.append(h, meta, body, menu);
  dlg.addEventListener("cancel", (e) => {
    e.preventDefault();
    close();
  });
  document.body.append(dlg);
  dlg.showModal();
  closeBtn.focus();
}

/**
 * Parse `text` as a JSON **document**, or `undefined`.
 *
 * Deliberately requires an object or an array. `JSON.parse` happily accepts
 * `123` and `true`, and offering to "format" a bare number would be noise on
 * every integer column in the database.
 */
function asJsonDocument(text: string): unknown | undefined {
  const t = text.trim();
  if (!t.startsWith("{") && !t.startsWith("[")) return undefined;
  try {
    return JSON.parse(t) as unknown;
  } catch {
    return undefined;
  }
}
