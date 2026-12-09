//! Running the Flyway command line, and reading what it says back.
//!
//! # This is the first process this app has ever started
//!
//! Everything else here talks to a server over a protocol. Spawning a program
//! is a different kind of thing, so three rules:
//!
//!   * **Arguments are a vector, never a shell string.** Nothing is
//!     interpolated into a command line, so a path with a space, a quote or a
//!     semicolon in it is an argument and not an instruction.
//!   * **The working directory is the project's folder.** Flyway resolves a
//!     relative `locations` against the process working directory, not against
//!     the config file — `filesystem:migrations` works for the user because
//!     they run Flyway from there. Replicating that is more honest than
//!     rewriting paths and hoping we handle every form.
//!   * **A missing binary is an ordinary answer, not a crash.** Most people
//!     will not have Flyway on their PATH, and the message has to say so and
//!     say where to fix it.
//!
//! `std::process::Command` on the blocking pool rather than `tokio::process`:
//! that feature pulls tokio's unix signal machinery, and this is one short
//! command run when somebody clicks a button — not something that needs to be
//! woven into the reactor.

use std::path::{Path, PathBuf};

use serde::{Deserialize, Serialize};

/// What to run when nobody has said otherwise: whatever is on the PATH.
pub const DEFAULT_PROGRAM: &str = "flyway";

/// A finished run. **Not** a success — Flyway reports failure through the exit
/// code *and* through the JSON, and both are kept so the caller can decide.
#[derive(Debug, Clone)]
pub struct Finished {
    pub code: Option<i32>,
    pub stdout: String,
    pub stderr: String,
}

impl Finished {
    pub fn ok(&self) -> bool {
        self.code == Some(0)
    }
}

/// What one Flyway run printed, kept so the migrations tab can show it.
///
/// **Why this is kept at all.** Until now the output was parsed and thrown
/// away: a successful run left nothing behind but a sentence, and the only way
/// to see what Flyway actually said was to make it fail. The migrations tab
/// has a pane going spare — it used to show the SQL grid, which belongs to a
/// query and not to a migration — so the run's own words go there.
///
/// It carries whatever Flyway printed, which includes the server and the user
/// it connected as. That is already true of the failure messages this app has
/// always shown; it is not a redaction boundary and is not presented as one.
#[derive(Debug, Clone, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LastRun {
    /// The operation: `migrate`, `repair`, `info`.
    pub op: String,
    pub code: Option<i32>,
    /// Flyway's report. With `-outputType=json` this is a JSON document, which
    /// is why the caller renders it rather than printing it raw.
    pub stdout: String,
    /// Anything Flyway said outside its report.
    pub stderr: String,
}

/// The last run, whatever it was.
///
/// A global rather than app state: `run` is called from three commands and a
/// background refresh, and threading a handle through all of them to hold one
/// string would be more plumbing than the string is worth.
static LAST_RUN: std::sync::Mutex<Option<LastRun>> = std::sync::Mutex::new(None);

/// What Flyway last printed, or `None` before anything has run.
pub fn last_run() -> Option<LastRun> {
    LAST_RUN.lock().ok().and_then(|g| g.clone())
}

fn remember(op: &str, finished: &Finished) {
    if let Ok(mut slot) = LAST_RUN.lock() {
        *slot = Some(LastRun {
            op: op.to_string(),
            code: finished.code,
            stdout: finished.stdout.clone(),
            stderr: finished.stderr.clone(),
        });
    }
}

/// Build the arguments for one invocation. Split out from the spawning so the
/// **shape of the command line is testable without running anything.**
///
/// **`ops` is a list because Flyway takes a list.** Measured against 13.5.0 on
/// 2026-10-19: `repair migrate info` ran all three in one JVM in 4.83s, where
/// three separate invocations cost 4.8s *each* — nearly all of it JVM start,
/// which a thousand migrations add half a second to (Stage 24 §1). The order
/// is the order they run in.
pub fn arguments(
    config_file_name: &str,
    environment: &str,
    ops: &[&str],
    extra: &[String],
) -> Vec<String> {
    let mut args = vec![
        format!("-configFiles={config_file_name}"),
        format!("-environment={environment}"),
        // Every command this app runs is parsed, never shown raw.
        "-outputType=json".to_string(),
    ];
    args.extend(extra.iter().cloned());
    // The operations last: they are what the flags apply to. Flags are
    // invocation-wide, which is why a targeted apply is not batched — see
    // `lib.rs`'s `flyway_migrate`.
    args.extend(ops.iter().map(|op| op.to_string()));
    args
}

// ------------------------------------------------------- finding the program

/// The extensions a bare program name may be wearing, in the order to try.
///
/// **Windows only, and the reason any of this exists.** `CreateProcessW`
/// appends `.exe` and nothing else when it searches the PATH, and Rust's
/// `Command` does the same — `resolve_exe` in `std` calls
/// `set_extension("exe")` and never looks at `PATHEXT`. The Flyway
/// distribution ships `flyway.cmd`, so `Command::new("flyway")` on Windows
/// reports *program not found* for a Flyway that is sitting on the PATH in
/// plain sight.
///
/// Handing the resolved `.cmd` back to `Command` is safe: `std` spots the
/// extension and runs it through `cmd.exe` with batch-specific quoting, which
/// is the fix for CVE-2024-24576 and is why this does not build a shell string
/// of its own.
///
/// `.cmd` first because that is the file Flyway ships; the other two cost a
/// `stat` each and cover a wrapper somebody wrote themselves.
#[cfg(windows)]
pub const EXTENSIONS: &[&str] = &["cmd", "bat", "exe"];
/// Empty everywhere else. `execvp` searches the PATH itself and there are no
/// extensions to guess, so the name is passed through untouched and Linux and
/// macOS keep the behaviour they already had.
#[cfg(not(windows))]
pub const EXTENSIONS: &[&str] = &[];

/// Ask Flyway its version, which is the only honest way to answer "is the
/// command I typed the right one".
///
/// [`resolve`] cannot answer it: off Windows it deliberately leaves the search
/// to the operating system, so `found` is `None` whether or not Flyway is on
/// the PATH. Running it costs a JVM start, so the caller does this when the
/// person opens the pane that asks the question, not on every dialog.
///
/// `Ok` carries the version line as Flyway prints it; `Err` carries something a
/// person can act on.
pub async fn version(program: &str) -> Result<String, String> {
    let asked = if program.trim().is_empty() {
        DEFAULT_PROGRAM
    } else {
        program.trim()
    };
    let resolved = resolve(asked).program;

    let run = crate::proc::command(&resolved)
        .arg("-v")
        .stdin(std::process::Stdio::null())
        .output();
    // Flyway is a JVM program and a cold start is slow; past this it is not a
    // slow Flyway, it is the wrong file.
    let out = match tokio::time::timeout(std::time::Duration::from_secs(30), run).await {
        Ok(Ok(out)) => out,
        Ok(Err(e)) if e.kind() == std::io::ErrorKind::NotFound => {
            return Err(format!("`{asked}` was not found on your PATH."))
        }
        Ok(Err(e)) => return Err(format!("Could not run `{asked}`: {e}")),
        Err(_) => return Err(format!("`{asked}` did not answer within 30 seconds.")),
    };

    let text = format!(
        "{}{}",
        String::from_utf8_lossy(&out.stdout),
        String::from_utf8_lossy(&out.stderr)
    );
    // Flyway prints a banner; the version line is the one naming itself. Taking
    // the first line instead would report the banner's ASCII art.
    match text
        .lines()
        .map(str::trim)
        .find(|l| l.starts_with("Flyway") && l.contains(|c: char| c.is_ascii_digit()))
    {
        Some(line) => Ok(line.to_string()),
        None if out.status.success() => {
            Ok("Flyway answered, but did not say which version.".into())
        }
        None => Err(format!(
            "`{asked}` ran but is not Flyway: {}",
            text.lines()
                .find(|l| !l.trim().is_empty())
                .unwrap_or("it printed nothing")
                .trim()
        )),
    }
}

/// Where a program was looked for, and what turned up.
#[derive(Debug, Clone)]
pub struct Resolution {
    /// What to hand to `Command::new`: the file found, or — when nothing was —
    /// the name as given, so the operating system's own error is what the user
    /// sees rather than a guess of ours.
    pub program: String,
    /// Every path tried, and whether a file was there. Empty where the
    /// operating system does the searching. This is the diagnostic.
    pub tried: Vec<(PathBuf, bool)>,
    /// The one that answered.
    pub found: Option<PathBuf>,
}

/// Every path worth trying for `program`, in order.
///
/// Pure, and takes its world as arguments — the PATH already split, and the
/// extensions — so the **Windows rules can be tested on a Linux machine**,
/// which is the only kind this is written on.
pub fn candidates(program: &str, dirs: &[PathBuf], exts: &[&str]) -> Vec<PathBuf> {
    // A name already wearing an extension is taken at its word: somebody who
    // typed `flyway.cmd` has said which file they mean.
    let spellings: Vec<String> = if exts.is_empty() || Path::new(program).extension().is_some() {
        vec![program.to_string()]
    } else {
        exts.iter()
            .map(|e| format!("{program}.{e}"))
            // The bare name last, for a Unix-style wrapper with no extension.
            .chain(std::iter::once(program.to_string()))
            .collect()
    };

    // A path is a path. Only a bare name is looked for along the PATH.
    if program.contains(['/', '\\']) {
        return spellings.iter().map(PathBuf::from).collect();
    }
    // Every spelling within one directory before moving to the next, which is
    // what a shell does and what somebody who put a wrapper early in their
    // PATH is expecting.
    dirs.iter()
        .flat_map(|d| spellings.iter().map(|s| d.join(s)))
        .collect()
}

/// Find `program`, on the platforms where the operating system will not.
pub fn resolve(program: &str) -> Resolution {
    if EXTENSIONS.is_empty() {
        return Resolution {
            program: program.to_string(),
            tried: Vec::new(),
            found: None,
        };
    }
    let dirs: Vec<PathBuf> = std::env::var_os("PATH")
        .map(|p| std::env::split_paths(&p).collect())
        .unwrap_or_default();
    let tried: Vec<(PathBuf, bool)> = candidates(program, &dirs, EXTENSIONS)
        .into_iter()
        .map(|c| {
            let there = c.is_file();
            (c, there)
        })
        .collect();
    let found = tried
        .iter()
        .find(|(_, there)| *there)
        .map(|(p, _)| p.clone());
    Resolution {
        program: found
            .as_ref()
            .map(|p| p.display().to_string())
            .unwrap_or_else(|| program.to_string()),
        tried,
        found,
    }
}

// ------------------------------------------------------------- the report

/// How many misses to print before giving up on the list. A Windows PATH with
/// forty entries produces a hundred and sixty candidates, and nobody is going
/// to read — or paste — that.
const MISS_LIMIT: usize = 40;

/// A live probe: go looking for Flyway, run it, and say what happened.
///
/// **A section of the diagnostics report, not a report of its own.** The
/// header and the log tail belong to `diagnostics` in `lib.rs`; this answers
/// the three questions that come up when Flyway will not start — which
/// command, where was it looked for, and what did the program itself say —
/// none of which a user can answer from "Flyway was not found".
///
/// It carries no secret: the project file, the JDBC URL and the connection are
/// not part of it. It does carry file paths, and on Windows effectively the
/// PATH, which is why the report says so at the top.
pub async fn probe(program: &str) -> String {
    let asked = if program.trim().is_empty() {
        DEFAULT_PROGRAM
    } else {
        program.trim()
    };
    let r = resolve(asked);

    let mut out = String::new();
    out.push_str(&format!(
        "setting    {}\n",
        if program.trim().is_empty() {
            format!("(empty \u{2014} using the default, {DEFAULT_PROGRAM:?})")
        } else {
            format!("{:?}", program.trim())
        }
    ));

    if r.tried.is_empty() {
        out.push_str("search     left to the operating system\n");
    } else if let Some(found) = &r.found {
        out.push_str(&format!(
            "search     {} candidates, Windows appends only .exe so .cmd is tried here\n",
            r.tried.len()
        ));
        out.push_str(&format!("found      {}\n", found.display()));
    } else {
        out.push_str(&format!(
            "search     {} candidates, none of them a file:\n",
            r.tried.len()
        ));
        for (c, _) in r.tried.iter().take(MISS_LIMIT) {
            out.push_str(&format!("             {}\n", c.display()));
        }
        if r.tried.len() > MISS_LIMIT {
            out.push_str(&format!(
                "             \u{2026} and {} more\n",
                r.tried.len() - MISS_LIMIT
            ));
        }
    }
    out.push_str(&format!("running    {:?} -v\n\n", r.program));

    match spawn(asked, vec!["-v".to_string()], None).await {
        Err(e) => out.push_str(&format!("FAILED     {e}\n")),
        Ok(f) => {
            out.push_str(&format!(
                "exit       {}\n",
                f.code
                    .map(|c| c.to_string())
                    .unwrap_or_else(|| "killed by a signal".into())
            ));
            out.push_str(&section("stdout", &f.stdout));
            out.push_str(&section("stderr", &f.stderr));
        }
    }
    out
}

/// How much of a program's output to keep. `flyway -v` prints its whole plugin
/// table — forty lines of versions for databases nobody here uses — and the
/// line that matters is the second one. A report nobody will paste because it
/// is too long answers nothing.
const OUTPUT_LINES: usize = 12;

/// One labelled block of a program's output, or a note that it said nothing.
fn section(name: &str, text: &str) -> String {
    let body = text.trim_end();
    if body.is_empty() {
        return format!("\n--- {name} ---\n(nothing)\n");
    }
    let lines: Vec<&str> = body.lines().collect();
    let kept = lines
        .iter()
        .take(OUTPUT_LINES)
        .copied()
        .collect::<Vec<_>>()
        .join("\n");
    let rest = lines.len().saturating_sub(OUTPUT_LINES);
    if rest == 0 {
        format!("\n--- {name} ---\n{kept}\n")
    } else {
        format!("\n--- {name} ---\n{kept}\n\u{2026} and {rest} more lines\n")
    }
}

/// Run Flyway operations against a project file, in one invocation.
///
/// `project` is the path to the `flyway.toml`; its folder becomes the working
/// directory and only its file name is passed to `-configFiles`, which is
/// exactly how a person runs it by hand.
pub async fn run(
    program: &str,
    project: &Path,
    environment: &str,
    ops: &[&str],
    extra: Vec<String>,
) -> Result<Finished, String> {
    let dir: PathBuf = project
        .parent()
        .map(Path::to_path_buf)
        .ok_or_else(|| format!("{} has no folder to run in.", project.display()))?;
    let file = project
        .file_name()
        .and_then(|f| f.to_str())
        .ok_or_else(|| format!("{} is not a readable file name.", project.display()))?
        .to_string();

    let args = arguments(&file, environment, ops, &extra);
    spawn(program, args, Some(dir)).await
}

/// Start a program, wait for it, and turn the ways that can fail into
/// sentences. Shared by `run` and by `diagnose`, so the report a user sends us
/// is produced by the same code path it is a report about.
async fn spawn(program: &str, args: Vec<String>, dir: Option<PathBuf>) -> Result<Finished, String> {
    // What the user asked for, for the message; what was found, for the spawn.
    let shown = program.to_string();
    let r = resolve(program);
    match (&r.found, r.tried.len()) {
        (Some(found), n) => crate::logbook::info(
            "flyway",
            format!(
                "resolved {shown:?} to {} after {n} candidates",
                found.display()
            ),
        ),
        (None, 0) => crate::logbook::info("flyway", format!("running {shown:?} as given")),
        (None, n) => crate::logbook::warn(
            "flyway",
            format!("{shown:?} matched none of {n} candidates; trying it as given"),
        ),
    }
    let program = r.program;

    tokio::task::spawn_blocking(move || {
        let mut cmd = crate::proc::blocking_command(&program);
        cmd.args(&args)
            // Flyway asks nothing interactively, but a program that decided to
            // would otherwise hang a click forever with no way to answer it.
            .stdin(std::process::Stdio::null());
        if let Some(dir) = dir {
            cmd.current_dir(&dir);
        }
        let out = cmd.output().map_err(|e| match e.kind() {
            std::io::ErrorKind::NotFound => format!(
                "Flyway was not found at \"{shown}\". Install the Flyway command line, or set \
                 the path to it in Settings \u{2192} Migrations. Settings \u{2192} About \
                 \u{2192} Diagnostics prints every path that was tried."
            ),
            std::io::ErrorKind::PermissionDenied => {
                format!("\"{shown}\" cannot be run: permission denied.")
            }
            _ => format!("Could not run \"{shown}\": {e}"),
        });
        let out = match out {
            Ok(out) => out,
            Err(e) => {
                crate::logbook::error("flyway", &e);
                return Err(e);
            }
        };
        let finished = Finished {
            code: out.status.code(),
            stdout: String::from_utf8_lossy(&out.stdout).into_owned(),
            stderr: String::from_utf8_lossy(&out.stderr).into_owned(),
        };
        // The arguments are not recorded: `-environment=uat` is harmless and
        // the habit of logging an argument vector is not. The operation is the
        // last one, and it is the part worth knowing.
        let op = args.last().map(String::as_str).unwrap_or("?");
        let code = finished
            .code
            .map(|c| c.to_string())
            .unwrap_or_else(|| "signal".into());
        crate::logbook::note(
            if finished.ok() {
                crate::logbook::Level::Info
            } else {
                crate::logbook::Level::Warn
            },
            "flyway",
            format!("{op} exited {code}"),
        );
        remember(op, &finished);
        Ok(finished)
    })
    .await
    .map_err(|e| format!("The Flyway run could not be waited for: {e}"))?
}

// -------------------------------------------------------- reading the JSON

/// One migration, as `info` describes it.
///
/// Field names measured against Flyway 13.5.0 rather than taken from the
/// documentation, which was wrong about three of them — see §9 of the Stage 15
/// tracker. Everything is optional because a shape that moves between versions
/// should degrade to a missing column, not to a failed parse.
#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct Migration {
    /// Absent for repeatable migrations, which have a description and no version.
    pub version: Option<String>,
    pub description: String,
    /// `Pending`, `Success`, `Failed`, and whatever else Flyway adds. Kept as
    /// **Flyway's own word** rather than mapped onto an enum of ours: an
    /// unknown state should reach the user as what it is, not as "other".
    pub state: String,
    pub category: Option<String>,
    /// `type` in the JSON — `SQL`, `JDBC`. Renamed because `type` is a keyword
    /// on one side and a meaningless field name on the other.
    pub kind: Option<String>,
    /// Absolute, and the reason this app never has to read `locations`.
    pub filepath: Option<String>,
    pub installed_on_utc: Option<String>,
    pub installed_by: Option<String>,
    pub execution_time_ms: Option<u64>,
    /// Derived from `state`, and sent so the renderer never has to know what
    /// Flyway's words mean. Set by `migrations()`.
    pub group: Group,
}

/// What the next `migrate` would do with a migration.
///
/// **The axis the pane groups on**, and the one that matters before applying:
/// not "has this run" but "will this run". Flyway has a dozen states and most
/// of them — `Ignored`, `Superseded`, `Above Baseline`, `Missing` — differ in
/// why they will not run rather than in whether they will.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum Group {
    /// Flyway will run it.
    Pending,
    /// It failed, and it blocks every other migration until it is repaired.
    Failed,
    /// Applied, skipped, superseded, baselined. `migrate` will not touch it.
    Done,
}

impl Migration {
    pub fn is_pending(&self) -> bool {
        self.state.eq_ignore_ascii_case("pending")
    }

    /// `Failed`, but also `Failed (Missing)` and `Failed (Future)`, which are
    /// the same problem wearing a qualifier.
    pub fn is_failed(&self) -> bool {
        self.state.to_ascii_lowercase().contains("failed")
    }

    /// Which group this belongs to.
    ///
    /// **`Done` is the default, including for a state this build has never
    /// seen.** Under-promising is the safe direction: claiming something will
    /// not run and being wrong shows up as an extra line in what Flyway
    /// reports it executed, which is visible. Claiming something *will* run
    /// and being wrong is a confirmation dialog that lied about what it was
    /// asking permission for.
    ///
    /// Note that `Ignored` lands in `Done` — correctly, because it is only
    /// ignored while out-of-order is off. Turn it on and Flyway reports the
    /// same migration as `Pending`, which is why the pane re-asks rather than
    /// reasoning about it here.
    pub fn group(&self) -> Group {
        if self.is_failed() {
            Group::Failed
        } else if self.is_pending() {
            Group::Pending
        } else {
            Group::Done
        }
    }
}

/// Flyway's own complaint, when it refuses to do something.
#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct Complaint {
    pub code: Option<String>,
    /// **Verbatim.** Flyway explains itself well — "Detected failed migration
    /// to version 4 … run repair to fix the schema history" — and paraphrasing
    /// it would replace an instruction with a summary.
    pub message: String,
}

impl Complaint {
    /// Is Flyway telling the user to repair?
    ///
    /// **Asked of the message rather than worked out from the state**, because
    /// the case that matters does not show up in `info` at all. A migration
    /// that was edited after it ran is still reported as `Success`; the only
    /// sign is that `migrate` refuses with a checksum mismatch and says:
    ///
    /// > Either revert the changes to the migration, or run repair to update
    /// > the schema history.
    ///
    /// Both of Flyway's repair instructions are matched — "fix the schema
    /// history" after a failed migration, "update the schema history" after a
    /// checksum mismatch — by the words they share.
    pub fn suggests_repair(&self) -> bool {
        self.message.to_ascii_lowercase().contains("run repair")
    }
}

// ------------------------------------------------- one output, several results

/// Flyway's answer, parsed once.
fn document(stdout: &str) -> Result<serde_json::Value, String> {
    serde_json::from_str(stdout)
        .map_err(|e| format!("Flyway's answer could not be read as JSON: {e}"))
}

/// The result of one operation inside an answer that may hold several.
///
/// **Two shapes, because Flyway sends two.** Measured against 13.5.0 on
/// 2026-10-19:
///
///   * one operation → the result *is* the document, with `"operation"` naming
///     it;
///   * several that all succeeded → `{"individualResults": [ … ]}`, one object
///     per operation, in the order they ran;
///   * several where one **failed** → the single shape again, for the operation
///     that failed, and the rest never ran.
///
/// So this is the one place that knows the difference, and every reader below
/// goes through it. A document whose `"operation"` says nothing is returned as
/// itself: older Flyway output, and the shape most of this module's fixtures
/// were captured in.
pub fn result_for<'a>(doc: &'a serde_json::Value, op: &str) -> Option<&'a serde_json::Value> {
    if let Some(list) = doc.get("individualResults").and_then(|r| r.as_array()) {
        return list
            .iter()
            .find(|r| r.get("operation").and_then(|o| o.as_str()) == Some(op));
    }
    match doc.get("operation").and_then(|o| o.as_str()) {
        Some(theirs) if theirs != op => None,
        _ => Some(doc),
    }
}

/// Pull `{ "error": { … } }` out of any operation's output.
///
/// Checked **before** the success shape, because a refused `migrate` returns an
/// object with nothing else in it — no `migrations`, no `success` — so code
/// that reads the success shape first sees an empty run rather than a refusal.
///
/// Measured (2026-10-19): a batch stops at the operation that failed and
/// reports it in the single shape, so the top level is where the error is. The
/// walk through `individualResults` is belt and braces for a Flyway that one
/// day reports a later failure differently — it costs one lookup.
pub fn complaint(stdout: &str) -> Option<Complaint> {
    let v: serde_json::Value = serde_json::from_str(stdout).ok()?;
    let e = v.get("error").or_else(|| {
        v.get("individualResults")
            .and_then(|r| r.as_array())
            .and_then(|list| list.iter().find_map(|r| r.get("error")))
    })?;
    Some(Complaint {
        code: e
            .get("errorCode")
            .and_then(|c| c.as_str())
            .map(str::to_string),
        message: e
            .get("message")
            .and_then(|m| m.as_str())
            .unwrap_or("Flyway refused, without saying why.")
            .to_string(),
    })
}

// ---------------------------------------------------------------- repair

/// One migration a repair touched. Enough to name it, and nothing more —
/// `repair` reports no state, because the row it is talking about is gone.
#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct Touched {
    pub version: Option<String>,
    pub description: String,
}

/// What a repair did.
///
/// **Three separate lists, not a count**, because they are three different
/// things happening to somebody's schema history and only one of them is the
/// one people mean by "repair":
///
///   * `removed` — failed entries taken out. The common case.
///   * `deleted` — migrations marked as deleted.
///   * `aligned` — checksums rewritten to match the files on disk. This one is
///     worth naming out loud: it makes Flyway agree with a migration that was
///     *edited after it ran*, which is a different problem wearing the same
///     button.
#[derive(Debug, Clone, Serialize, PartialEq, Eq, Default)]
#[serde(rename_all = "camelCase")]
pub struct Repaired {
    /// Flyway's own sentences — "Removed failed migrations". Kept verbatim and
    /// shown as-is: it describes what happened better than a count of three
    /// arrays would.
    pub actions: Vec<String>,
    pub removed: Vec<Touched>,
    pub deleted: Vec<Touched>,
    pub aligned: Vec<Touched>,
}

impl Repaired {
    /// Nothing needed doing. Flyway reports this as success with every list
    /// empty, and saying "repaired" would be a small lie.
    pub fn is_empty(&self) -> bool {
        self.removed.is_empty() && self.deleted.is_empty() && self.aligned.is_empty()
    }
}

/// Read what `repair` says it did.
///
/// Through `result_for`, so an answer that also carries the `info` that
/// followed in the same invocation reads exactly the same way.
pub fn repaired(stdout: &str) -> Result<Repaired, String> {
    let doc = document(stdout)?;
    let v = result_for(&doc, "repair")
        .ok_or_else(|| "Flyway's answer carried no repair result.".to_string())?;

    let list = |key: &str| -> Vec<Touched> {
        v.get(key)
            .and_then(|x| x.as_array())
            .map(|rows| {
                rows.iter()
                    .map(|m| Touched {
                        version: m
                            .get("version")
                            .and_then(|x| x.as_str())
                            .filter(|s| !s.is_empty())
                            .map(str::to_string),
                        description: m
                            .get("description")
                            .and_then(|x| x.as_str())
                            .filter(|s| !s.is_empty())
                            .unwrap_or("(no description)")
                            .to_string(),
                    })
                    .collect()
            })
            .unwrap_or_default()
    };

    Ok(Repaired {
        actions: v
            .get("repairActions")
            .and_then(|x| x.as_array())
            .map(|a| {
                a.iter()
                    .filter_map(|s| s.as_str())
                    .map(str::to_string)
                    .collect()
            })
            .unwrap_or_default(),
        removed: list("migrationsRemoved"),
        deleted: list("migrationsDeleted"),
        aligned: list("migrationsAligned"),
    })
}

/// The migrations `info` reported, in the order Flyway listed them.
///
/// Through `result_for`, so the `info` that rode along with a `migrate` or a
/// `repair` is read by the same code as an `info` asked on its own.
pub fn migrations(stdout: &str) -> Result<Vec<Migration>, String> {
    let doc = document(stdout)?;
    let v = result_for(&doc, "info")
        .ok_or_else(|| "Flyway's answer carried no info result.".to_string())?;
    let list = v
        .get("migrations")
        .and_then(|m| m.as_array())
        .ok_or_else(|| "Flyway's answer carried no migrations list.".to_string())?;

    Ok(list
        .iter()
        .map(|m| {
            let text = |k: &str| m.get(k).and_then(|x| x.as_str()).filter(|s| !s.is_empty());
            Migration {
                version: text("version").map(str::to_string),
                description: text("description")
                    .unwrap_or("(no description)")
                    .to_string(),
                state: text("state").unwrap_or("Unknown").to_string(),
                category: text("category").map(str::to_string),
                kind: text("type").map(str::to_string),
                filepath: text("filepath").map(str::to_string),
                installed_on_utc: text("installedOnUTC").map(str::to_string),
                installed_by: text("installedBy").map(str::to_string),
                execution_time_ms: m.get("executionTime").and_then(|x| x.as_u64()),
                // Overwritten immediately below; `group()` needs the state,
                // which is not set until the struct exists.
                group: Group::Done,
            }
        })
        .map(|m| Migration {
            group: m.group(),
            ..m
        })
        .collect())
}

// ------------------------------------------- has anything changed on disk?

/// What one `info` answered, and enough to know when it has gone stale.
///
/// The folders and the fingerprint travel to the frontend with the list,
/// because the frontend is what decides whether to ask Flyway again — see
/// Stage 24 §2.2.
#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct Reading {
    pub migrations: Vec<Migration>,
    /// Every folder Flyway read a migration from, sorted.
    pub folders: Vec<String>,
    /// [`fingerprint`] of those folders at the moment this was read.
    pub fingerprint: String,
}

impl Reading {
    /// Build a reading from an answer that contains an `info` result.
    pub fn of(stdout: &str) -> Result<Self, String> {
        let migrations = migrations(stdout)?;
        let folders = folders_of(&migrations);
        Ok(Self {
            fingerprint: fingerprint(&folders),
            folders,
            migrations,
        })
    }
}

/// The folders the migrations came out of, sorted and deduplicated.
///
/// **From Flyway's own `filepath`, never from `locations`.** That setting can
/// be a list, can be relative to the working directory, can name a classpath
/// entry and can be overridden per environment; resolving it here would
/// produce a path that is merely plausible. See the module docs of `flyway.rs`,
/// which is why this app has never parsed it.
pub fn folders_of(migrations: &[Migration]) -> Vec<String> {
    let mut folders: Vec<String> = migrations
        .iter()
        .filter_map(|m| m.filepath.as_deref())
        .filter_map(|p| {
            let cut = p.rfind(['/', '\\'])?;
            (cut > 0).then(|| p[..cut].to_string())
        })
        .collect();
    folders.sort_unstable();
    folders.dedup();
    folders
}

/// A digest of everything in these folders that could change what `info` says.
///
/// **Why this exists**: `flyway info` costs ~4.8s whatever the folder holds,
/// because the cost is JVM start; a `stat` of a thousand files costs ~4ms
/// (Stage 24 §1). So "has anything changed" is answered from the disk, and
/// Flyway is asked again only when the answer is yes.
///
/// Each entry contributes its name, length and modification time, and each
/// folder its own modification time — which is what catches a file being
/// **added or removed**, including a whole new subfolder, since a directory's
/// mtime moves when its contents are created or deleted.
///
/// Not a cryptographic hash and not trying to be: this compares two readings
/// of the same machine's disk minutes apart. It is FNV-1a so that it is stable
/// across processes, which `DefaultHasher` does not promise.
///
/// An unreadable folder digests as the word `gone`, so a folder that
/// disappears invalidates the reading rather than silently matching.
///
/// **Sorted here, not trusted to arrive sorted.** `folders_of` sorts, but the
/// list comes back from the frontend to be compared, and a caller that handed
/// the same folders over in a different order would get a different digest —
/// a cache that never hits, whose only symptom is the slowness this exists to
/// remove. Caught by its own test.
pub fn fingerprint(folders: &[String]) -> String {
    let mut folders: Vec<&String> = folders.iter().collect();
    folders.sort_unstable();
    folders.dedup();

    let mut h: u64 = 0xcbf2_9ce4_8422_2325;
    let mut eat = |bytes: &[u8]| {
        for b in bytes {
            h ^= u64::from(*b);
            h = h.wrapping_mul(0x100_0000_01b3);
        }
    };

    let stamp = |m: &std::fs::Metadata| -> u128 {
        m.modified()
            .ok()
            .and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok())
            .map(|d| d.as_nanos())
            .unwrap_or(0)
    };

    for folder in folders {
        eat(folder.as_bytes());
        eat(b"\x1f");
        let dir = std::path::Path::new(folder);
        match std::fs::metadata(dir) {
            Ok(m) => eat(stamp(&m).to_string().as_bytes()),
            Err(_) => {
                eat(b"gone");
                continue;
            }
        }
        // Sorted, because a directory listing is in whatever order the
        // filesystem feels like and a fingerprint that moved with it would
        // report a change on every reading.
        let mut entries: Vec<(String, u64, u128)> = match std::fs::read_dir(dir) {
            Ok(rd) => rd
                .filter_map(Result::ok)
                .map(|e| {
                    let name = e.file_name().to_string_lossy().to_string();
                    match e.metadata() {
                        Ok(m) => (name, m.len(), stamp(&m)),
                        Err(_) => (name, 0, 0),
                    }
                })
                .collect(),
            Err(_) => {
                eat(b"unreadable");
                continue;
            }
        };
        entries.sort_unstable();
        for (name, len, mtime) in entries {
            eat(name.as_bytes());
            eat(len.to_string().as_bytes());
            eat(mtime.to_string().as_bytes());
            eat(b"\x1e");
        }
    }
    format!("{h:016x}")
}

// ----------------------------------------------------------- planning an apply

/// Flyway's own version order: dot-separated numeric segments, compared as
/// numbers.
///
/// **Not a string comparison.** `"10" < "2"` and `"2.5" < "2"` are both true
/// of text and false of versions. The planner sorts by this and then uses a
/// group's *last* version as `-target` — and `-target` is a version ceiling,
/// not a position in a list. So getting the order wrong does not merely
/// mis-sort the display: it sends a ceiling that covers a migration the person
/// did not choose.
///
/// Flyway splits on `.` and `_` alike, so both are separators here. A segment
/// that is not a number falls back to comparing its text, which cannot happen
/// for a version Flyway resolved — `MigrationVersion` requires numeric
/// segments — but is a defined answer rather than a panic if it ever does.
///
/// A shorter version that is otherwise a prefix is the smaller one: `2` comes
/// before `2.1`.
pub fn version_cmp(a: &str, b: &str) -> std::cmp::Ordering {
    use std::cmp::Ordering;
    let mut left = a.split(['.', '_']);
    let mut right = b.split(['.', '_']);
    loop {
        match (left.next(), right.next()) {
            (None, None) => return Ordering::Equal,
            (None, Some(_)) => return Ordering::Less,
            (Some(_), None) => return Ordering::Greater,
            (Some(x), Some(y)) => {
                let ord = match (x.parse::<u64>(), y.parse::<u64>()) {
                    (Ok(p), Ok(q)) => p.cmp(&q),
                    _ => x.cmp(y),
                };
                if ord != Ordering::Equal {
                    return ord;
                }
            }
        }
    }
}

/// What an apply does with one migration.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Action {
    /// Flyway runs its SQL, as it always has.
    Run,
    /// Flyway writes its schema history row and runs nothing.
    ///
    /// **Indistinguishable afterwards from a migration that really ran**, by
    /// decision: Flyway records no marker, so the only difference in
    /// `flyway_schema_history` is `execution_time = 0`. A record of our own
    /// was considered and rejected — not every developer on a project uses
    /// this app, so a local note would describe only the case that does not
    /// need describing.
    Skip,
}

/// One Flyway invocation in an apply plan.
///
/// **An apply used to be one invocation and is now a sequence**, because
/// `-skipExecutingMigrations` is invocation-wide while `-target` is a ceiling:
/// the only way to skip one migration and run the next is to stop, change the
/// flag, and start again. Each step is a JVM start — ~4.6s measured against
/// 13.5.0 on 2026-12-09 — so the count is worth showing a person before they
/// agree to it. It is the number of *alternations*, not of migrations.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
// **`rename_all_fields` as well as `rename_all`, and the difference is a bug.**
// On an enum, `rename_all` renames the *variants*; the fields inside them keep
// their Rust names unless `rename_all_fields` says otherwise. Without it this
// sent `up_to` while the frontend read `upTo`, so every bounded step described
// itself as "run up to and including Vundefined" — and no UI test could see it,
// because those stub this command and the stub spelled the field correctly.
// `the_wire_shape_is_what_the_frontend_reads` is the guard.
#[serde(
    tag = "kind",
    rename_all = "camelCase",
    rename_all_fields = "camelCase"
)]
pub enum Step {
    /// `-target=current migrate`: the pending **repeatable** migrations, for
    /// real, and no versioned migration at all.
    ///
    /// **The prologue, and it exists because of a trap.** Measured against
    /// 13.5.0 on 2026-12-09: `-target` does not exclude repeatables.
    /// `-target=2 migrate` executed V1, V2 *and* `R__repeat`. So a skip step
    /// on the same tree marks every pending repeatable as applied without
    /// running it — in the probe the view was never created and Flyway
    /// reported it `Success`, which is the quietest way this feature could do
    /// harm. `-target=current` is the one invocation that runs the repeatables
    /// and nothing else (executed 1, the view created for real, no versioned
    /// migration touched), and it works against an empty history.
    ///
    /// **Prepended only when the plan's first step is a skip**, because a run
    /// step applies the pending repeatables itself and in the better order —
    /// after its own versioned migrations, which is where a view over a new
    /// table needs to be.
    ///
    /// When it is needed there is nothing above it to depend on, so a
    /// repeatable that reads a table a *pending* migration would have created
    /// fails here. Measured on the same day: the prologue fails with
    /// *"Failed to execute script R__repeat.sql"* and leaves a `success = 0`
    /// row, which blocks every later migrate until a repair. That is Flyway's
    /// ordinary failure for a repeatable that cannot run, the pane already
    /// offers Repair, and it is loud — which is the whole argument for it over
    /// the alternative, where the same repeatable is silently recorded as
    /// applied and never runs again.
    Repeatables,
    /// `migrate`, bounded by `up_to` when there is one.
    ///
    /// `None` is the trailing step, and the only step that may batch an `info`
    /// behind it. `-target` poisons a batched reading: measured against 13.5.0
    /// on 2026-10-19, `-target=2 migrate info` reported V3 and V4 as `Above
    /// Target`, which `Migration::group` reads as `Done` — so a refresh behind
    /// a bounded step would show the migrations it deliberately left alone as
    /// though they had run.
    Run { up_to: Option<String> },
    /// `migrate -skipExecutingMigrations=true`: the history rows, no SQL.
    ///
    /// **Always bounded**, and the bound is not a nicety. An unbounded skip
    /// step marks every pending migration in the project.
    Skip { up_to: String },
}

/// Turn one decision per migration into the invocations that carry it out.
///
/// `decided` is the versioned migrations in play and what to do with each.
/// Repeatables are not in it and cannot be: a repeatable has no version, so it
/// cannot be a `-target`, which is why the only thing a plan can do about one
/// is run it first.
///
/// `to_end` says whether `decided` reaches the end of the pending list. It is
/// false for "apply up to here", and it is the whole reason the trailing step
/// is sometimes bounded and sometimes not: an unbounded trailing step means
/// "and then everything else", which is right for Apply and wrong for a
/// stopping point.
///
/// **Collapses to exactly what this app did before when nothing is skipped**:
/// one `Run` step, unbounded for Apply and bounded for Apply up to here. That
/// is deliberate — the path every existing test walks should not change shape
/// because a feature nobody used was added beside it.
pub fn plan(decided: &[(String, Action)], pending_repeatable: bool, to_end: bool) -> Vec<Step> {
    let mut items: Vec<(&str, Action)> = decided.iter().map(|(v, a)| (v.as_str(), *a)).collect();
    // **Sorted here, not trusted to arrive sorted.** `info`'s order is a
    // display order, not the apply order: it reports the applied rows first,
    // so an out-of-order migration comes back last whatever its version — and
    // under `-outOfOrder=true` that is exactly the migration a plan is most
    // likely to be about. Sorting by version is what makes a group's last
    // version the correct ceiling for that group.
    items.sort_by(|a, b| version_cmp(a.0, b.0));

    let mut steps: Vec<Step> = Vec::new();
    let mut i = 0;
    while i < items.len() {
        let action = items[i].1;
        let mut j = i;
        while j + 1 < items.len() && items[j + 1].1 == action {
            j += 1;
        }
        let last = items[j].0.to_string();
        let trailing = j + 1 == items.len();
        steps.push(match action {
            Action::Skip => Step::Skip { up_to: last },
            Action::Run if trailing && to_end => Step::Run { up_to: None },
            Action::Run => Step::Run { up_to: Some(last) },
        });
        i = j + 1;
    }

    // **Only when the plan *starts* with a skip.** Measured against 13.5.0 on
    // 2026-12-09: a run step already applies the pending repeatables itself,
    // after its own versioned migrations — `-target=1 migrate` executed V1 and
    // then `R__repeat` — so a plan that opens with a run step has already dealt
    // with them by the time any skip step is reached, in the order Flyway
    // normally uses. Prepending a prologue there would run them *before* every
    // versioned migration instead, which is the one order that can break a
    // repeatable: they are usually views and procedures over tables the
    // versioned migrations create.
    if pending_repeatable && matches!(steps.first(), Some(Step::Skip { .. })) {
        steps.insert(0, Step::Repeatables);
    }
    steps
}

/// The operations one step runs.
///
/// The refresh rides along behind the trailing unbounded step and nowhere
/// else, for the reason given on [`Step::Run`].
pub fn step_ops(step: &Step) -> &'static [&'static str] {
    match step {
        Step::Run { up_to: None } => &["migrate", "info"],
        _ => &["migrate"],
    }
}

/// How many of a plan's steps write history rows without running SQL.
pub fn skip_steps(steps: &[Step]) -> usize {
    steps
        .iter()
        .filter(|s| matches!(s, Step::Skip { .. }))
        .count()
}

// ------------------------------------------------ flags, one per concern
//
// These lived in `lib.rs` until Stage 39 and moved here with the planner,
// so that everything which decides what reaches Flyway's command line is in
// one module — and so that the live Flyway test can build a plan's flags
// with the real builder instead of a copy of it.

/// The `-target` flag for "apply up to here", or nothing.
///
/// **A stopping point, never a basket.** Measured against Flyway 13.5.0
/// Community on 2026-09-28: `-cherryPick=4` answers *"Upgrade required: Cherry
/// pick is not supported by Community"*, while `-target=2` applied V1 and V2
/// and left V3 and V4 pending.
///
/// Stage 18 §7.2 read that as "arbitrary selection is impossible here", and
/// Stage 39 found it was only `-cherryPick` that was impossible:
/// `-skipExecutingMigrations` is not licence-gated, and a ceiling plus that
/// flag reaches any subset in several invocations. See [`plan`]. This function
/// is unchanged by it — a bound is still a bound.
///
/// The value comes from Flyway's own `info` output and travels as its own
/// argv entry, so there is no shell to escape from. It is still checked
/// against the shape of a version: anything else — a value starting `-`, above
/// all — would be read by Flyway as another flag, and a flag we did not mean
/// to send is not something to pass on trust.
pub fn target_flag(target: Option<&str>) -> Vec<String> {
    let Some(t) = target.map(str::trim).filter(|t| !t.is_empty()) else {
        return Vec::new();
    };
    let shaped = t.starts_with(|c: char| c.is_ascii_digit())
        && t.chars()
            .all(|c| c.is_ascii_alphanumeric() || matches!(c, '.' | '_' | '-'));
    if !shaped {
        return Vec::new();
    }
    vec![format!("-target={t}")]
}

/// The `-outOfOrder` flag, or nothing.
///
/// Passed only when true. Flyway's own default lives in the project file, and
/// sending `-outOfOrder=false` would silently override a project that had set
/// it — which is the opposite of reading the setting from the file.
pub fn out_of_order_flag(on: bool) -> Vec<String> {
    if on {
        vec!["-outOfOrder=true".to_string()]
    } else {
        Vec::new()
    }
}

/// The flags one plan step runs with, or why the plan was not started.
///
/// **Fails closed rather than silently widening.** [`target_flag`] drops a
/// value that is not shaped like a version, which for a bounded run step turns
/// "up to here" into "everything" and for a skip step marks every pending
/// migration in the project. Before Stage 39 the only value that reached it
/// had been printed by Flyway moments earlier; a plan is assembled from
/// several and is worth checking.
pub fn step_flags(step: &Step, out_of_order: bool) -> Result<Vec<String>, String> {
    /// A bound that must survive the shape rule, because losing it widens the
    /// step instead of narrowing it.
    fn bound(version: &str, what: &str) -> Result<Vec<String>, String> {
        let flag = target_flag(Some(version));
        if flag.is_empty() {
            return Err(format!(
                "\"{version}\" is not shaped like a migration version, so nothing was run. \
                 A {what} step without a bound would have covered every pending migration."
            ));
        }
        Ok(flag)
    }

    let mut flags = out_of_order_flag(out_of_order);
    match step {
        // **A literal from this file, never a value from outside it.**
        // `target_flag` refuses the keywords `current` and `latest` on purpose
        // — Stage 18 §7.2 — because a keyword arriving in the value behind
        // "Apply up to here" would make that button a different promise. This
        // is not that value: it is the prologue's own constant, and `current`
        // is precisely what it means.
        Step::Repeatables => flags.push("-target=current".to_string()),
        Step::Run { up_to: None } => {}
        Step::Run { up_to: Some(v) } => flags.extend(bound(v, "run")?),
        Step::Skip { up_to } => {
            flags.extend(bound(up_to, "skip")?);
            flags.push("-skipExecutingMigrations=true".to_string());
        }
    }
    Ok(flags)
}

#[cfg(test)]
mod tests {
    use super::*;

    /// Named `runs`/`skips` rather than `run`/`skip`: `run` is this module's
    /// own function, and a helper that shadows it makes the other tests in
    /// here fail in a way that has nothing to do with what they assert.
    fn runs(v: &str) -> (String, Action) {
        (v.to_string(), Action::Run)
    }
    fn skips(v: &str) -> (String, Action) {
        (v.to_string(), Action::Skip)
    }

    /// **What reaches Flyway when a row says "apply up to here".**
    #[test]
    fn a_version_becomes_a_target_flag() {
        assert_eq!(target_flag(Some("4")), ["-target=4"]);
        assert_eq!(target_flag(Some("2.1.3")), ["-target=2.1.3"]);
        assert_eq!(target_flag(Some(" 4 ")), ["-target=4"], "trimmed");
    }
    /// No target means Flyway's own default: every pending migration.
    #[test]
    fn no_target_sends_no_flag() {
        assert!(target_flag(None).is_empty());
        assert!(target_flag(Some("")).is_empty());
        assert!(target_flag(Some("   ")).is_empty());
    }
    /// **What each kind of plan step puts on the command line.**
    #[test]
    fn a_step_becomes_its_flags() {
        assert_eq!(
            step_flags(&Step::Run { up_to: None }, false).unwrap(),
            Vec::<String>::new(),
            "an unbounded run is Flyway's own default and sends nothing"
        );
        assert_eq!(
            step_flags(
                &Step::Run {
                    up_to: Some("2".into())
                },
                false
            )
            .unwrap(),
            ["-target=2"]
        );
        assert_eq!(
            step_flags(&Step::Skip { up_to: "2".into() }, false).unwrap(),
            ["-target=2", "-skipExecutingMigrations=true"],
            "the bound comes first, as it does everywhere else"
        );
        assert_eq!(
            step_flags(&Step::Repeatables, false).unwrap(),
            ["-target=current"],
            "the one place this app sends a target keyword, and it is a literal"
        );
        assert_eq!(
            step_flags(&Step::Skip { up_to: "7".into() }, true).unwrap(),
            [
                "-outOfOrder=true",
                "-target=7",
                "-skipExecutingMigrations=true"
            ],
            "out-of-order is the invocation's, so it goes on every step of the plan"
        );
    }
    /// **Fail closed.** `target_flag` drops a value it does not like, which on
    /// a bounded step would widen it to the whole list — so a step whose bound
    /// does not survive the shape rule stops the plan instead of running
    /// unbounded. A skip step is the one that matters: unbounded, it would
    /// mark every pending migration in the project as applied.
    #[test]
    fn a_bound_that_does_not_survive_the_shape_rule_stops_the_plan() {
        for odd in ["-outOfOrder=true", "latest", "current", "", "  ", "../x"] {
            let skip = step_flags(&Step::Skip { up_to: odd.into() }, false);
            let err = skip.expect_err(&format!("{odd:?} must not reach Flyway as a skip bound"));
            assert!(err.contains("not shaped like a migration version"), "{err}");
            assert!(
                err.contains("every pending migration"),
                "the message has to say what was avoided: {err}"
            );

            let run = step_flags(
                &Step::Run {
                    up_to: Some(odd.into()),
                },
                false,
            );
            assert!(
                run.is_err(),
                "{odd:?} must not turn \"up to here\" into \"everything\""
            );
        }
    }
    /// **The JSON the frontend actually receives.**
    ///
    /// Asserted as text on purpose. Every other test here works with `Step`
    /// values, and a `Step` value is identical whatever serde calls its
    /// fields — so the one thing that can be wrong about the boundary is the
    /// one thing those tests cannot see. The UI tests cannot see it either:
    /// they stub `flyway_plan`, and a stub spells the field the way the
    /// renderer expects rather than the way Rust sends it.
    ///
    /// This caught `up_to` being sent where `upTo` was read, which rendered
    /// every bounded step as "Vundefined" in the confirmation.
    #[test]
    fn the_wire_shape_is_what_the_frontend_reads() {
        let steps = vec![
            Step::Repeatables,
            Step::Run { up_to: None },
            Step::Run {
                up_to: Some("2".into()),
            },
            Step::Skip { up_to: "3".into() },
        ];
        assert_eq!(
            serde_json::to_string(&steps).expect("a plan serialises"),
            r#"[{"kind":"repeatables"},{"kind":"run","upTo":null},{"kind":"run","upTo":"2"},{"kind":"skip","upTo":"3"}]"#
        );
    }

    #[test]
    fn versions_compare_as_numbers_not_as_text() {
        use std::cmp::Ordering::*;
        // Every one of these is the opposite of what a string comparison says.
        assert_eq!(version_cmp("2", "10"), Less);
        assert_eq!(version_cmp("2.5", "2.10"), Less);
        assert_eq!(version_cmp("9", "10"), Less);
        // A prefix is the smaller version.
        assert_eq!(version_cmp("2", "2.1"), Less);
        assert_eq!(version_cmp("2.1", "2"), Greater);
        assert_eq!(version_cmp("3", "3"), Equal);
        // Flyway reads `_` and `.` alike, so a version from a filename and one
        // from the history table compare equal.
        assert_eq!(version_cmp("2_5", "2.5"), Equal);
    }

    /// **The invariant that keeps this feature from touching the old path.**
    /// Nothing marked means the plan this app already ran: one invocation.
    #[test]
    fn nothing_skipped_is_one_unbounded_step() {
        let list = [runs("1"), runs("2"), runs("3")];
        assert_eq!(plan(&list, false, true), vec![Step::Run { up_to: None }]);
    }

    #[test]
    fn apply_up_to_here_stays_bounded() {
        let list = [runs("1"), runs("2")];
        assert_eq!(
            plan(&list, false, false),
            vec![Step::Run {
                up_to: Some("2".into())
            }],
            "a stopping point must not become \"and then everything else\""
        );
    }

    #[test]
    fn a_scattered_skip_alternates() {
        let list = [
            runs("1"),
            skips("2"),
            runs("3"),
            skips("4"),
            runs("5"),
            runs("6"),
        ];
        assert_eq!(
            plan(&list, false, true),
            vec![
                Step::Run {
                    up_to: Some("1".into())
                },
                Step::Skip { up_to: "2".into() },
                Step::Run {
                    up_to: Some("3".into())
                },
                Step::Skip { up_to: "4".into() },
                // V5 and V6 are one group, and it reaches the end.
                Step::Run { up_to: None },
            ],
            "five invocations, which is the number of alternations"
        );
    }

    #[test]
    fn consecutive_skips_are_one_step() {
        let list = [skips("1"), skips("2"), skips("3"), runs("4")];
        assert_eq!(
            plan(&list, false, true),
            vec![Step::Skip { up_to: "3".into() }, Step::Run { up_to: None }],
            "a contiguous block costs one invocation whatever its size"
        );
    }

    #[test]
    fn skipping_everything_never_leaves_an_unbounded_step() {
        let list = [skips("1"), skips("2")];
        assert_eq!(
            plan(&list, false, true),
            vec![Step::Skip { up_to: "2".into() }],
            "an unbounded skip would mark every pending migration in the project"
        );
    }

    /// **The test that catches the bug worth catching.** `info` reports the
    /// applied rows first, so an out-of-order migration arrives last whatever
    /// its version. Grouped in that order, V2.5 would be the ceiling of a
    /// group that also held V5 and V6 — or worse, V5's group would carry
    /// `-target=6` and swallow the migration the person chose to skip.
    #[test]
    fn display_order_is_not_apply_order() {
        let list = [runs("5"), runs("6"), skips("2.5")];
        assert_eq!(
            plan(&list, false, true),
            vec![
                Step::Skip {
                    up_to: "2.5".into()
                },
                Step::Run { up_to: None },
            ],
            "sorted by version, so the skip is bounded at 2.5 and runs first"
        );
    }

    #[test]
    fn a_pending_repeatable_is_run_first_when_the_plan_opens_with_a_skip() {
        let list = [skips("1"), runs("2")];
        assert_eq!(
            plan(&list, true, true),
            vec![
                Step::Repeatables,
                Step::Skip { up_to: "1".into() },
                Step::Run { up_to: None },
            ],
            "else the skip step records the repeatable as applied without running it"
        );
    }

    /// **The prologue is not needed when a run step comes first**, and adding
    /// it there would be actively worse: a run step applies the repeatables
    /// after its own versioned migrations, which is the order a view over a
    /// new table needs, while the prologue would put them before everything.
    #[test]
    fn a_leading_run_step_deals_with_the_repeatables_itself() {
        let list = [runs("1"), skips("2"), runs("3")];
        assert_eq!(
            plan(&list, true, true),
            vec![
                Step::Run {
                    up_to: Some("1".into())
                },
                Step::Skip { up_to: "2".into() },
                Step::Run { up_to: None },
            ],
            "no prologue: V1's step runs the repeatables, so V2's finds none pending"
        );
    }

    #[test]
    fn a_pending_repeatable_costs_nothing_when_nothing_is_skipped() {
        let list = [runs("1"), runs("2")];
        assert_eq!(
            plan(&list, true, true),
            vec![Step::Run { up_to: None }],
            "no skip step, no trap, no extra JVM start"
        );
    }

    #[test]
    fn only_the_unbounded_step_refreshes() {
        assert_eq!(step_ops(&Step::Run { up_to: None }), &["migrate", "info"]);
        assert_eq!(
            step_ops(&Step::Run {
                up_to: Some("2".into())
            }),
            &["migrate"]
        );
        assert_eq!(step_ops(&Step::Skip { up_to: "2".into() }), &["migrate"]);
        assert_eq!(step_ops(&Step::Repeatables), &["migrate"]);
    }

    #[test]
    fn an_empty_list_plans_nothing() {
        assert!(plan(&[], true, true).is_empty(), "including the prologue");
    }

    /// **Real output**, taken from Flyway 13.5.0 against the fixture and
    /// trimmed to two migrations. Hand-written JSON here would only ever prove
    /// that the parser agrees with whoever wrote the test.
    const INFO: &str = r#"{
      "allSchemasEmpty": true,
      "database": "flyway_dev",
      "exception": null,
      "flywayVersion": "13.5.0",
      "licenseFailed": false,
      "migrations": [
        {
          "category": "Versioned",
          "description": "create widgets",
          "executionTime": 0,
          "filepath": "/home/x/dev/flyway/migrations/V1__create_widgets.sql",
          "installedBy": "",
          "installedOnUTC": "",
          "rawVersion": "1",
          "shouldExecuteExpression": null,
          "state": "Pending",
          "type": "SQL",
          "undoFilepath": "",
          "undoable": "No",
          "version": "1"
        },
        {
          "category": "Versioned",
          "description": "deliberately broken",
          "executionTime": 7,
          "filepath": "/home/x/dev/flyway/migrations/V4__deliberately_broken.sql",
          "installedBy": "root",
          "installedOnUTC": "2026-09-10T23:39:43Z",
          "rawVersion": "4",
          "shouldExecuteExpression": null,
          "state": "Failed",
          "type": "SQL",
          "undoFilepath": "",
          "undoable": "No",
          "version": "4"
        }
      ],
      "operation": "info",
      "schemaName": "",
      "schemaVersion": null,
      "timestamp": "2026-09-10T18:02:11.444948499-03:00"
    }"#;

    /// What a `migrate` returns when the history already holds a failure —
    /// **an object with nothing else in it**. Also real.
    const REFUSED: &str = r#"{"error": {"errorCode": "VALIDATE_ERROR", "message":
      "Validate failed: Migrations have failed validation\nDetected failed migration to version 4 (deliberately broken).\nPlease remove any half-completed changes then run repair to fix the schema history."}}"#;

    #[test]
    fn the_command_line_is_a_vector_in_the_order_flyway_takes() {
        let args = arguments("flyway.toml", "uat", &["info"], &[]);
        assert_eq!(
            args,
            [
                "-configFiles=flyway.toml",
                "-environment=uat",
                "-outputType=json",
                "info",
            ]
        );
    }

    /// Nothing is interpolated into a shell string, so this is an argument
    /// containing odd characters rather than a way to run something else.
    #[test]
    fn an_awkward_environment_name_stays_one_argument() {
        let args = arguments("a b.toml", "dev; rm -rf /", &["info"], &[]);
        assert_eq!(args[0], "-configFiles=a b.toml");
        assert_eq!(args[1], "-environment=dev; rm -rf /");
        assert_eq!(args.len(), 4, "still four arguments, not a command line");
    }

    #[test]
    fn extra_flags_come_before_the_operation() {
        let args = arguments("f.toml", "dev", &["migrate"], &["-outOfOrder=true".into()]);
        assert_eq!(args[3], "-outOfOrder=true");
        assert_eq!(
            args[4], "migrate",
            "the operation is what the flags apply to"
        );
    }

    #[test]
    fn info_is_read_with_flyways_own_field_names() {
        let m = migrations(INFO).expect("real info output");
        assert_eq!(m.len(), 2);

        assert_eq!(m[0].version.as_deref(), Some("1"));
        assert_eq!(m[0].description, "create widgets");
        assert!(m[0].is_pending());
        // `filepath`, not `script` — the documentation said otherwise, and this
        // is the field that makes "click to read it" possible at all.
        assert!(m[0]
            .filepath
            .as_deref()
            .unwrap()
            .ends_with("V1__create_widgets.sql"));
        // Empty strings are absent, not empty: a migration that has not run has
        // no installer and no date, and "" in a column is worse than nothing.
        assert_eq!(m[0].installed_on_utc, None);
        assert_eq!(m[0].installed_by, None);

        assert!(m[1].is_failed(), "the one repair exists for");
        // `installedOnUTC`, not `installedOn`.
        assert_eq!(
            m[1].installed_on_utc.as_deref(),
            Some("2026-09-10T23:39:43Z")
        );
        assert_eq!(m[1].kind.as_deref(), Some("SQL"));
        assert_eq!(m[1].execution_time_ms, Some(7));
    }

    /// **Real output**, from repairing the fixture's failed V4 on 2026-09-16.
    const REPAIR: &str = r#"{
      "database": "flyway_dev",
      "flywayVersion": "13.5.0",
      "migrationsAligned": [],
      "migrationsDeleted": [],
      "migrationsRemoved": [
        { "description": "deliberately broken", "filepath": "", "version": "4" }
      ],
      "operation": "repair",
      "repairActions": [ "Removed failed migrations" ],
      "warnings": []
    }"#;

    /// Repair with nothing to repair. Also real, and the reason `is_empty`
    /// exists: Flyway calls this a success and every list is empty.
    const REPAIR_NOOP: &str = r#"{
      "database": "flyway_dev",
      "flywayVersion": "13.5.0",
      "migrationsAligned": [],
      "migrationsDeleted": [],
      "migrationsRemoved": [],
      "operation": "repair",
      "repairActions": [],
      "warnings": []
    }"#;

    #[test]
    fn a_repair_says_which_entry_it_removed() {
        let r = repaired(REPAIR).expect("real repair output");
        assert_eq!(r.removed.len(), 1);
        assert_eq!(r.removed[0].version.as_deref(), Some("4"));
        assert_eq!(r.removed[0].description, "deliberately broken");
        // Flyway's own sentence, kept: it describes what happened better than
        // three array lengths would.
        assert_eq!(r.actions, ["Removed failed migrations"]);
        assert!(r.deleted.is_empty() && r.aligned.is_empty());
        assert!(!r.is_empty());
    }

    /// Success with nothing done is not "repaired". Reporting it as one would
    /// tell somebody their problem was fixed when nothing was touched.
    #[test]
    fn a_repair_with_nothing_to_do_says_so() {
        let r = repaired(REPAIR_NOOP).expect("real repair output");
        assert!(r.is_empty());
        assert!(r.actions.is_empty());
    }

    /// `repair` fails the same way everything else does, so the same reader
    /// finds it — and it is checked before the success shape, because a
    /// refusal carries none of these keys.
    #[test]
    fn a_refused_repair_is_read_as_a_complaint() {
        const REFUSED: &str = r#"{"error": {"errorCode": "CONFIGURATION", "message":
          "Failed to configure parameters:\nEnvironment 'nope' not found."}}"#;
        let c = complaint(REFUSED).expect("a refused repair");
        assert_eq!(c.code.as_deref(), Some("CONFIGURATION"));
        assert!(c.message.contains("not found"), "{}", c.message);
        // And the success reader finds nothing in it, which is why order
        // matters.
        assert!(repaired(REFUSED).unwrap().is_empty());
    }

    #[test]
    fn a_repair_answer_that_is_not_json_says_so_rather_than_panicking() {
        let e = repaired("Flyway is not installed").unwrap_err();
        assert!(e.contains("could not be read"), "{e}");
    }

    /// **Both real**, captured on 2026-09-16: the first from applying over a
    /// failed migration, the second from applying after a migration file was
    /// edited. They are the two ways Flyway asks for a repair, and they do not
    /// use the same words for it.
    #[test]
    fn flyways_two_ways_of_asking_for_a_repair_are_both_recognised() {
        let failed = complaint(REFUSED).unwrap();
        assert!(failed
            .message
            .contains("run repair to fix the schema history"));
        assert!(failed.suggests_repair());

        const CHECKSUM: &str = r#"{"error": {"errorCode": "VALIDATE_ERROR", "message":
          "Validate failed: Migrations have failed validation\nMigration checksum mismatch for migration version 2\n-> Applied to database : -1449498836\n-> Resolved locally    : 402850573\nEither revert the changes to the migration, or run repair to update the schema history."}}"#;
        let drift = complaint(CHECKSUM).unwrap();
        assert!(drift.suggests_repair(), "{}", drift.message);
        // And this is why it cannot be worked out from `info`: the migration
        // whose checksum drifted is still reported as Success.
        assert_eq!(drift.code.as_deref(), Some("VALIDATE_ERROR"));
    }

    /// A refusal that is not about repair must not offer it. "Unable to
    /// connect" is answered by fixing the connection, and a repair button
    /// beside it is an invitation to rewrite a schema history for no reason.
    #[test]
    fn an_unrelated_refusal_does_not_ask_for_a_repair() {
        const CONN: &str = r#"{"error": {"errorCode": "CONFIGURATION", "message":
          "Unable to connect to the database. Check the connection details."}}"#;
        assert!(!complaint(CONN).unwrap().suggests_repair());
    }

    /// The grouping the pane hangs on, and the one the apply dialog counts.
    #[test]
    fn a_migration_is_grouped_by_what_apply_would_do_with_it() {
        let m = migrations(INFO).unwrap();
        assert_eq!(m[0].group(), Group::Pending, "Pending runs");
        assert_eq!(m[1].group(), Group::Failed, "Failed blocks everything");

        let state = |s: &str| Migration {
            state: s.to_string(),
            ..m[0].clone()
        };
        // Whatever the reason, none of these will be executed.
        for done in [
            "Success",
            "Ignored",
            "Superseded",
            "Above Baseline",
            "Baseline",
            "Missing",
            "Out of Order",
            "Undone",
        ] {
            assert_eq!(state(done).group(), Group::Done, "{done}");
        }
        // A qualifier does not stop a failure being one.
        assert_eq!(state("Failed (Missing)").group(), Group::Failed);
        assert_eq!(state("Failed (Future)").group(), Group::Failed);
        // And a state from a later Flyway is Done: under-promising is the only
        // safe direction for a dialog that asks permission to run things.
        assert_eq!(state("Something Flyway Adds In 2027").group(), Group::Done);
    }

    /// The group travels with the migration, so the renderer never has to
    /// learn Flyway's vocabulary to bucket a row.
    #[test]
    fn the_group_is_set_when_the_list_is_parsed() {
        let m = migrations(INFO).unwrap();
        assert_eq!(m[0].group, Group::Pending);
        assert_eq!(m[1].group, Group::Failed);
    }

    /// The state is Flyway's word, kept. An unknown one must reach the user as
    /// itself rather than as "other".
    #[test]
    fn a_state_this_app_has_never_seen_survives() {
        let odd = INFO.replace("\"Pending\"", "\"Outdated\"");
        let m = migrations(&odd).unwrap();
        assert_eq!(m[0].state, "Outdated");
        assert!(!m[0].is_pending() && !m[0].is_failed());
    }

    #[test]
    fn a_refusal_is_found_before_anything_else_is_read() {
        let c = complaint(REFUSED).expect("a refused migrate");
        assert_eq!(c.code.as_deref(), Some("VALIDATE_ERROR"));
        assert!(c.message.contains("run repair"), "{}", c.message);
        // And the same output has no migrations list, which is exactly why the
        // refusal has to be looked for first.
        assert!(migrations(REFUSED).is_err());
    }

    #[test]
    fn ordinary_output_carries_no_complaint() {
        assert_eq!(complaint(INFO), None);
    }

    #[test]
    fn something_that_is_not_json_says_so_rather_than_panicking() {
        let e = migrations("Flyway is not installed").unwrap_err();
        assert!(e.contains("could not be read"), "{e}");
        assert_eq!(complaint("Flyway is not installed"), None);
    }

    /// The Windows extensions, spelled out, so a change to them is a change to
    /// a test rather than a surprise on somebody else's machine.
    const WIN: &[&str] = &["cmd", "bat", "exe"];

    fn dirs(list: &[&str]) -> Vec<PathBuf> {
        list.iter().map(PathBuf::from).collect()
    }

    /// The bug this whole section exists for. Flyway Desktop installs
    /// `flyway.cmd`; Windows appends `.exe` and only `.exe`; so the one
    /// spelling that matters is the one nobody would have tried.
    ///
    /// **Built with `join` rather than written out**, here and below. A
    /// candidate is a path, and the separator in it belongs to the platform —
    /// comparing `display()` against a hand-typed `a/flyway.cmd` tests this
    /// file's spelling rather than the rule, and fails on Windows for a reason
    /// that has nothing to do with Flyway. Which it did.
    #[test]
    fn a_bare_name_on_windows_is_tried_as_cmd_first() {
        let tools = PathBuf::from("C:\\tools");
        assert_eq!(
            candidates("flyway", std::slice::from_ref(&tools), WIN),
            vec![
                tools.join("flyway.cmd"),
                tools.join("flyway.bat"),
                tools.join("flyway.exe"),
                tools.join("flyway"),
            ]
        );
    }

    /// Every spelling in one directory before moving on, so a wrapper put early
    /// in the PATH wins over an installation later in it.
    #[test]
    fn directories_are_exhausted_one_at_a_time() {
        let c = candidates("flyway", &dirs(&["a", "b"]), WIN);
        assert_eq!(c.len(), 8);
        assert_eq!(c[0], PathBuf::from("a").join("flyway.cmd"));
        assert_eq!(c[4], PathBuf::from("b").join("flyway.cmd"), "b starts at 4");
    }

    /// Somebody who typed `flyway.cmd` has said which file they mean, and
    /// `flyway.cmd.exe` is not a thing.
    #[test]
    fn a_name_that_already_has_an_extension_is_taken_at_its_word() {
        let c = candidates("flyway.cmd", &dirs(&["C:\\tools"]), WIN);
        assert_eq!(c, dirs(&["C:\\tools/flyway.cmd"]));
    }

    /// A path is a path: the PATH is not searched, but the extension still is,
    /// because "C:\\Flyway\\flyway" is what a person types when pointing at a
    /// folder they installed.
    #[test]
    fn a_path_keeps_its_folder_and_gains_the_extensions() {
        let c = candidates(
            "C:\\Program Files\\Flyway\\flyway",
            &dirs(&["ignored"]),
            WIN,
        );
        let names: Vec<String> = c.iter().map(|p| p.display().to_string()).collect();
        assert_eq!(names[0], "C:\\Program Files\\Flyway\\flyway.cmd");
        assert_eq!(names.len(), 4);
        assert!(
            names.iter().all(|n| !n.contains("ignored")),
            "the PATH has no say once a path is given: {names:?}"
        );
    }

    /// A folder with a dot in it must not be read as an extension on the
    /// program — `flyway-13.5.0/flyway` is exactly how the distribution
    /// unpacks, and reading `.5.0/flyway` as an extension would try nothing
    /// but the bare name.
    #[test]
    fn a_dot_in_a_folder_is_not_an_extension_on_the_program() {
        let c = candidates("/opt/flyway-13.5.0/flyway", &[], WIN);
        let names: Vec<String> = c.iter().map(|p| p.display().to_string()).collect();
        assert_eq!(names[0], "/opt/flyway-13.5.0/flyway.cmd");
        assert_eq!(names.len(), 4);
    }

    /// With no extensions to guess — Linux, macOS — nothing is invented, and
    /// the platforms that already worked keep working.
    #[test]
    fn nowhere_else_guesses_anything() {
        assert_eq!(
            candidates("flyway", &dirs(&["/usr/bin"]), &[]),
            dirs(&["/usr/bin/flyway"])
        );
        // And `resolve` hands the name straight back rather than searching.
        let r = resolve("flyway");
        if EXTENSIONS.is_empty() {
            assert_eq!(r.program, "flyway");
            assert!(r.tried.is_empty(), "the OS does the looking here");
        }
    }

    /// The probe has to survive the case it is most often asked about.
    ///
    /// The build and the platform are asserted where they are now written —
    /// `diagnostics` in `lib.rs`, which owns the header this section sits
    /// under.
    #[tokio::test]
    async fn the_probe_describes_a_flyway_that_is_not_there() {
        let text = probe("definitely-not-a-real-program").await;
        assert!(text.contains("definitely-not-a-real-program"), "{text}");
        assert!(text.contains("FAILED"), "{text}");
        // Nothing about the connection or the project belongs in something
        // written to be pasted into a chat window.
        assert!(!text.contains("jdbc:"), "{text}");
    }

    /// An empty setting is the default, and the report says which it used
    /// rather than leaving a blank where the command should be.
    #[tokio::test]
    async fn an_empty_setting_reports_the_default_it_fell_back_to() {
        let text = probe("   ").await;
        assert!(text.contains("using the default"), "{text}");
        assert!(text.contains("\"flyway\""), "{text}");
    }

    /// The message somebody sees when they have not installed it, which is
    /// most people the first time.
    #[tokio::test]
    async fn a_missing_binary_says_where_to_fix_it() {
        let e = run(
            "definitely-not-a-real-program",
            std::path::Path::new("/tmp/flyway.toml"),
            "dev",
            &["info"],
            vec![],
        )
        .await
        .unwrap_err();
        assert!(e.contains("was not found"), "{e}");
        assert!(e.contains("Settings"), "it has to say where to fix it: {e}");
    }

    // ------------------------------------------------- Stage 24: one JVM, several results

    /// A real `repair info` answer, trimmed. The shape — and the order — are
    /// Flyway 13.5.0's own, captured 2026-10-19.
    const BATCHED: &str = r#"{
      "individualResults": [
        {
          "database": "flyway_perf",
          "flywayVersion": "13.5.0",
          "migrationsAligned": [],
          "migrationsDeleted": [],
          "migrationsRemoved": [ { "version": "4", "description": "deliberately broken" } ],
          "operation": "repair",
          "repairActions": [ "Removed failed migrations" ],
          "warnings": []
        },
        {
          "allSchemasEmpty": false,
          "database": "flyway_perf",
          "flywayVersion": "13.5.0",
          "migrations": [
            { "version": "1", "description": "first", "state": "Success",
              "filepath": "/srv/app/migrations/V1__first.sql", "type": "SQL" },
            { "version": "4", "description": "deliberately broken", "state": "Pending",
              "filepath": "/srv/app/migrations/V4__deliberately_broken.sql", "type": "SQL" }
          ],
          "operation": "info"
        }
      ]
    }"#;

    #[test]
    fn the_operations_are_the_tail_of_the_command_line() {
        let args = arguments(
            "f.toml",
            "dev",
            &["repair", "info"],
            &["-outOfOrder=true".into()],
        );
        assert_eq!(
            args,
            [
                "-configFiles=f.toml",
                "-environment=dev",
                "-outputType=json",
                "-outOfOrder=true",
                "repair",
                "info",
            ],
            "flags first, then the operations in the order they run"
        );
    }

    /// **The point of `result_for`.** The same readers serve an answer that
    /// holds two results and one that holds one, so nothing above them has to
    /// know whether the refresh rode along.
    #[test]
    fn a_batched_answer_is_read_by_the_same_readers() {
        let r = repaired(BATCHED).expect("the repair result is in there");
        assert_eq!(r.actions, ["Removed failed migrations"]);
        assert_eq!(r.removed.len(), 1);
        assert_eq!(r.removed[0].version.as_deref(), Some("4"));

        let m = migrations(BATCHED).expect("and so is the info result");
        assert_eq!(m.len(), 2);
        assert_eq!(m[1].group(), Group::Pending, "repaired, so pending again");
    }

    /// An operation that was not in the invocation is **absent**, not the first
    /// result that happened to be there. `Applied` leans on this: a migrate
    /// answer read for its `info` must come back empty rather than wrong.
    #[test]
    fn an_operation_that_did_not_run_is_absent() {
        let doc: serde_json::Value = serde_json::from_str(BATCHED).unwrap();
        assert!(result_for(&doc, "migrate").is_none());
        assert!(result_for(&doc, "repair").is_some());

        // And in the single shape, where `operation` names one thing only.
        let single: serde_json::Value = serde_json::from_str(INFO).unwrap();
        assert!(result_for(&single, "info").is_some());
        assert!(result_for(&single, "migrate").is_none());
    }

    /// A batch stops at the operation that failed and reports it in the single
    /// shape (measured), which `complaint` already handled. This is the other
    /// shape, in case a later Flyway reports it from inside the list.
    #[test]
    fn an_error_inside_a_batch_is_still_a_complaint() {
        let doc = r#"{"individualResults":[{"operation":"repair"},
          {"operation":"migrate","error":{"errorCode":"VALIDATE_ERROR",
           "message":"Validate failed: run repair to fix the schema history."}}]}"#;
        let c = complaint(doc).expect("an error anywhere is still a refusal");
        assert_eq!(c.code.as_deref(), Some("VALIDATE_ERROR"));
        assert!(c.suggests_repair());
    }

    // ------------------------------------------------- Stage 24: the fingerprint

    /// The folders come from Flyway's `filepath`, sorted, deduplicated — and a
    /// migration without one simply contributes nothing.
    #[test]
    fn the_folders_are_the_ones_the_files_are_in() {
        let m = |p: Option<&str>| Migration {
            version: None,
            description: "d".into(),
            state: "Pending".into(),
            category: None,
            kind: None,
            filepath: p.map(str::to_string),
            installed_on_utc: None,
            installed_by: None,
            execution_time_ms: None,
            group: Group::Pending,
        };
        let folders = folders_of(&[
            m(Some("/srv/b/V2__x.sql")),
            m(Some("/srv/a/V1__x.sql")),
            m(Some("/srv/b/V3__x.sql")),
            m(None),
            m(Some(r"C:\srv\c\V4__x.sql")),
        ]);
        assert_eq!(folders, ["/srv/a", "/srv/b", r"C:\srv\c"]);
    }

    fn scratch(name: &str) -> std::path::PathBuf {
        let dir = std::env::temp_dir().join(format!("db-query-fp-{name}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        dir
    }

    /// **The fact the whole design rests on**: two readings of an untouched
    /// folder agree, and every way a migration folder can change disagrees.
    #[test]
    fn a_fingerprint_moves_when_the_folder_does_and_not_otherwise() {
        let dir = scratch("moves");
        let folders = vec![dir.to_string_lossy().to_string()];
        std::fs::write(dir.join("V1__a.sql"), "SELECT 1;").unwrap();

        let first = fingerprint(&folders);
        assert_eq!(first, fingerprint(&folders), "nothing happened");

        // Edited: the reported case — a script commented out and back again.
        std::fs::write(dir.join("V1__a.sql"), "-- SELECT 1;").unwrap();
        let edited = fingerprint(&folders);
        assert_ne!(edited, first, "an edited migration must invalidate");

        // Added, which a file's own stat cannot see — the folder's mtime does.
        std::fs::write(dir.join("V2__b.sql"), "SELECT 2;").unwrap();
        let added = fingerprint(&folders);
        assert_ne!(added, edited, "a new migration must invalidate");

        // Removed.
        std::fs::remove_file(dir.join("V2__b.sql")).unwrap();
        assert_ne!(
            fingerprint(&folders),
            added,
            "a removed file must invalidate"
        );

        // A whole new subfolder, which is where a new `locations` entry would
        // show up first.
        std::fs::create_dir(dir.join("daily")).unwrap();
        let nested = fingerprint(&folders);
        assert_ne!(nested, edited, "a new subfolder must invalidate");

        let _ = std::fs::remove_dir_all(&dir);
    }

    /// A folder that is no longer there does not read as "unchanged".
    #[test]
    fn a_folder_that_vanished_invalidates_the_reading() {
        let dir = scratch("gone");
        let folders = vec![dir.to_string_lossy().to_string()];
        std::fs::write(dir.join("V1__a.sql"), "SELECT 1;").unwrap();
        let before = fingerprint(&folders);

        std::fs::remove_dir_all(&dir).unwrap();
        let after = fingerprint(&folders);
        assert_ne!(after, before);
        assert_eq!(after, fingerprint(&folders), "and it is stable while gone");
    }

    /// Two folders in the other order are the same two folders. `folders_of`
    /// sorts, but a caller handing them back could not be relied on to.
    #[test]
    fn the_order_of_the_folders_does_not_change_the_fingerprint() {
        let a = scratch("order-a");
        let b = scratch("order-b");
        std::fs::write(a.join("V1__a.sql"), "SELECT 1;").unwrap();
        std::fs::write(b.join("V2__b.sql"), "SELECT 2;").unwrap();
        let (a, b) = (
            a.to_string_lossy().to_string(),
            b.to_string_lossy().to_string(),
        );

        let one = fingerprint(&[a.clone(), b.clone()]);
        let two = fingerprint(&[b.clone(), a.clone()]);
        assert_eq!(
            one, two,
            "the fingerprint is of a set of folders, not of a list"
        );
        let _ = std::fs::remove_dir_all(&a);
        let _ = std::fs::remove_dir_all(&b);
    }
}
