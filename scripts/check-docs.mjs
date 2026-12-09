#!/usr/bin/env node
// Fail the build when the map disagrees with the territory.
//
// # Why this exists
//
// `ARCHITECTURE.md` is the first thing an agent or a new person reads, and it
// states facts that the code can contradict silently. It did: it claimed
// **93 Tauri commands** for two stages after there were 97, and it named a
// `docs/` tracker table that nothing checked against the files in `docs/`.
// Nobody lies on purpose — a stage adds a command, the map is not the file you
// were editing, and the number is wrong from then on. Auditing it by hand
// found the drift twice, which is twice too many.
//
// So the rule in `docs/CONVENTIONS.md` is: **a claim a script can check, a
// script checks.** This is that script.
//
// # What it deliberately does NOT check
//
// Test counts. They change on almost every commit, and a check that fires
// every time somebody adds a test teaches people to bump the number without
// reading it — which is worse than an approximate figure, because it looks
// verified. The counts in `ARCHITECTURE.md` are therefore written as rounded
// orders of magnitude with the command that prints the real one, and nothing
// here enforces them.
//
// The three checks below were chosen because each one is exact, cheap, and
// catches a failure that has actually happened in this repository.

import { readFileSync, readdirSync } from "node:fs";
import { existsSync } from "node:fs";

const problems = [];

const architecture = readFileSync("ARCHITECTURE.md", "utf8");
const index = readFileSync("docs/README.md", "utf8");

// --- 1. The command count ------------------------------------------------
//
// Exact, because it is exact: one `#[tauri::command]` attribute is one
// command, and the number appears in prose where nothing recomputes it.

const actualCommands = (readFileSync("src-tauri/src/lib.rs", "utf8").match(
  /#\[tauri::command\]/g,
) ?? []).length;

const claimed = [...architecture.matchAll(/(\d+)\s+(?:Tauri\s+)?commands?/g)];
if (claimed.length === 0) {
  problems.push(
    "ARCHITECTURE.md no longer states a command count. If that was deliberate, " +
      "drop this check; if not, put the number back.",
  );
}
for (const m of claimed) {
  if (Number(m[1]) !== actualCommands) {
    problems.push(
      `ARCHITECTURE.md says "${m[0]}" but src-tauri/src/lib.rs has ` +
        `${actualCommands} #[tauri::command] attributes. Write ${actualCommands}.`,
    );
  }
}

// --- 2. Every file the map names still exists ----------------------------
//
// A renamed module leaves the map pointing at nothing, and the reader cannot
// tell a stale name from one they have simply not found yet. Backticked
// `thing.rs` / `thing.ts` only — prose names a file far more often than it
// names a path, so the search is for the basename anywhere in the tree.

const searched = ["src", "src-tauri/src", "tests", "tests/ui", "scripts"];
const everyFile = new Set(
  searched.flatMap((dir) => (existsSync(dir) ? readdirSync(dir, { recursive: true }) : []))
    .map((p) => String(p).split("/").pop()),
);

for (const name of new Set(architecture.match(/`([a-z_]+\.(?:rs|ts|mjs))`/g) ?? [])) {
  const bare = name.replaceAll("`", "");
  if (!everyFile.has(bare)) {
    problems.push(`ARCHITECTURE.md names \`${bare}\`, which no longer exists.`);
  }
}

// --- 3. The tracker index and the tracker files agree, both ways ---------
//
// A stage doc with no index row is invisible — the index is how anyone finds
// one. An index row pointing at a missing file is worse, because it reads as
// a tracker somebody deleted. Stage 28 already recorded the index describing
// something that was not there.

const linked = new Set(
  [...index.matchAll(/\]\((stage-[^)]+\.md)\)/g)].map((m) => m[1]),
);
const onDisk = new Set(readdirSync("docs").filter((f) => /^stage-.*\.md$/.test(f)));

for (const f of linked) {
  if (!onDisk.has(f)) problems.push(`docs/README.md links docs/${f}, which does not exist.`);
}
for (const f of onDisk) {
  if (!linked.has(f)) {
    problems.push(`docs/${f} exists but docs/README.md has no row for it. Add one.`);
  }
}

// --- report ---------------------------------------------------------------

if (problems.length) {
  console.error(`check-docs: ${problems.length} problem(s).\n`);
  for (const p of problems) console.error(`  - ${p}`);
  console.error(
    "\nThese are claims the docs make that the code contradicts. See the " +
      "\"Code and docs do not drift\" rule in docs/CONVENTIONS.md.",
  );
  process.exit(1);
}

console.log(
  `check-docs: ok — ${actualCommands} commands, ${onDisk.size} trackers, ` +
    "every named file present.",
);
