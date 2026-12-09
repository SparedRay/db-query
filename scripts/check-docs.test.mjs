// What `check-docs` has to get right.
//
// Run with `node --test scripts/`, which is what `mise run test` does.
//
// Each case builds a throwaway tree rather than reading the repository: the
// script takes its paths relative to the working directory, so a test that got
// this wrong would pass or fail on the real `ARCHITECTURE.md` instead of on
// the fixture it thinks it is checking.
//
// The case that matters is the last one. A check that cannot fail is worse
// than no check, because `check` goes green and everybody stops looking — so
// every problem this script is supposed to catch is provoked here on purpose.

import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

const SCRIPT = resolve(import.meta.dirname, "check-docs.mjs");

/**
 * A throwaway tree shaped like this repository's, consistent by default.
 *
 * `over` replaces any of the files afterwards, which is how each case below
 * introduces exactly one disagreement.
 */
function tree(over = {}) {
  const dir = mkdtempSync(join(tmpdir(), "check-docs-"));
  mkdirSync(join(dir, "src-tauri/src"), { recursive: true });
  mkdirSync(join(dir, "src"), { recursive: true });
  mkdirSync(join(dir, "docs"), { recursive: true });

  const files = {
    "src-tauri/src/lib.rs": "#[tauri::command]\nfn a() {}\n#[tauri::command]\nfn b() {}\n",
    "src/main.ts": "export {};\n",
    "ARCHITECTURE.md": "# Architecture\n\nIt has 2 Tauri commands, in `lib.rs`.\nThe UI lives in `main.ts`.\n",
    "docs/README.md": "# Trackers\n\n| 0 | [POC](stage-0-poc.md) | Frozen |\n",
    "docs/stage-0-poc.md": "# Stage 0\n",
    ...over,
  };
  for (const [path, body] of Object.entries(files)) {
    writeFileSync(join(dir, path), body);
  }
  return dir;
}

/** Run the script in `dir`. Returns its exit code and what it printed. */
function run(dir) {
  try {
    const stdout = execFileSync("node", [SCRIPT], { cwd: dir, encoding: "utf8" });
    return { code: 0, out: stdout };
  } catch (e) {
    return { code: e.status, out: `${e.stdout ?? ""}${e.stderr ?? ""}` };
  }
}

test("a tree that agrees with itself passes", (t) => {
  const dir = tree();
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const { code, out } = run(dir);
  assert.equal(code, 0, out);
  assert.match(out, /2 commands/);
});

test("a stale command count fails, and says what to write", (t) => {
  const dir = tree({
    "ARCHITECTURE.md": "# Architecture\n\nIt has 93 Tauri commands.\nThe UI lives in `main.ts`.\n",
  });
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const { code, out } = run(dir);
  assert.equal(code, 1);
  // The real number, not just "wrong": the point is to be actionable from the
  // failure alone, without opening the file to count attributes by hand.
  assert.match(out, /93 Tauri commands/);
  assert.match(out, /Write 2\./);
});

test("every count in the file is checked, not just the first", (t) => {
  const dir = tree({
    "ARCHITECTURE.md":
      "# Architecture\n\nIt has 2 Tauri commands.\nA diagram says 93 commands.\n`main.ts`\n",
  });
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const { code, out } = run(dir);
  // The real drift was in two places and one of them was a mermaid node, so a
  // check that stopped at the first match would have passed it.
  assert.equal(code, 1);
  assert.match(out, /93 commands/);
});

test("a named file that no longer exists fails", (t) => {
  const dir = tree({
    "ARCHITECTURE.md": "# Architecture\n\n2 Tauri commands. See `renamed_away.rs`.\n",
  });
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const { code, out } = run(dir);
  assert.equal(code, 1);
  assert.match(out, /renamed_away\.rs/);
});

test("a tracker with no index row fails", (t) => {
  const dir = tree({ "docs/stage-9-orphan.md": "# Stage 9\n" });
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const { code, out } = run(dir);
  assert.equal(code, 1);
  assert.match(out, /stage-9-orphan\.md/);
  assert.match(out, /no row for it/);
});

test("an index row pointing at nothing fails", (t) => {
  const dir = tree({
    "docs/README.md": "# Trackers\n\n| 0 | [Gone](stage-0-poc.md) | Frozen |\n| 1 | [Ghost](stage-1-ghost.md) | Frozen |\n",
  });
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const { code, out } = run(dir);
  assert.equal(code, 1);
  assert.match(out, /stage-1-ghost\.md/);
  assert.match(out, /does not exist/);
});

test("dropping the count entirely is also a failure", (t) => {
  const dir = tree({
    "ARCHITECTURE.md": "# Architecture\n\nIt has some commands. `main.ts`\n",
  });
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const { code, out } = run(dir);
  // Otherwise the easiest way to satisfy this check is to delete the claim,
  // which passes while making the map less useful than it was.
  assert.equal(code, 1);
  assert.match(out, /no longer states a command count/);
});
