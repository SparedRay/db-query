//! The Flyway command line, actually run.
//!
//! `#[ignore]`d like the MySQL and Elasticsearch suites: it needs
//! `mise run flyway-up`, which fetches the pinned CLI and prepares the two
//! fixture databases on the MySQL container.
//!
//! What the unit tests in `flywacli.rs` cannot answer: that the arguments we
//! build are arguments *Flyway accepts*, that the working directory makes a
//! relative `locations` resolve, and that `-environment=` really does pick the
//! database. Every one of those is a thing the JSON parser would happily agree
//! about while the app pointed at the wrong server.

use std::path::PathBuf;

use db_query_lib::flywaycli;

fn repo() -> PathBuf {
    PathBuf::from(env!("CARGO_MANIFEST_DIR"))
        .parent()
        .expect("src-tauri has a parent")
        .to_path_buf()
}

/// The pinned CLI, or whatever `FLYWAY_BIN` names — so a developer with their
/// own install does not have to download a second copy.
fn program() -> String {
    if let Ok(p) = std::env::var("FLYWAY_BIN") {
        return p;
    }
    repo()
        .join("dev/.flyway/flyway-13.5.0/flyway")
        .to_string_lossy()
        .into_owned()
}

fn project() -> PathBuf {
    repo().join("dev/flyway/flyway.toml")
}

async fn info(environment: &str) -> flywaycli::Finished {
    flywaycli::run(&program(), &project(), environment, &["info"], vec![])
        .await
        .expect("flyway did not run — is `mise run flyway-up` done?")
}

/// The whole point of §3.4: `locations = ["filesystem:migrations"]` is
/// relative, and it resolves because the working directory is the project's
/// folder. Get that wrong and Flyway finds no migrations at all — which it
/// reports as a *successful* run of an empty project, not as an error.
#[tokio::test]
#[ignore]
async fn the_relative_locations_resolve_and_every_migration_is_found() {
    let out = info("development").await;
    assert!(out.ok(), "exit {:?}: {}", out.code, out.stderr);

    let m = flywaycli::migrations(&out.stdout).expect("an info list");
    let versions: Vec<&str> = m.iter().filter_map(|x| x.version.as_deref()).collect();
    assert_eq!(
        versions,
        ["1", "2", "3", "4"],
        "an empty list here means the working directory was wrong, not that \
         the project is empty"
    );
    assert_eq!(m[0].description, "create widgets");
}

/// `filepath` is absolute and real, which is what makes "click a migration to
/// read it" a file read rather than a folder search.
#[tokio::test]
#[ignore]
async fn a_migration_can_be_read_from_the_path_flyway_gives() {
    let out = info("development").await;
    let m = flywaycli::migrations(&out.stdout).unwrap();
    let path = m[0].filepath.as_deref().expect("a filepath");

    let sql = std::fs::read_to_string(path).expect("the path Flyway gave is a file we can read");
    assert!(sql.contains("CREATE TABLE widgets"), "{sql}");
}

/// **The environment is the database.** If `-environment=` did not select it,
/// every guard in this stage would be guarding nothing.
#[tokio::test]
#[ignore]
async fn the_environment_chooses_which_database_is_reported() {
    for (env, db) in [("development", "flyway_dev"), ("qa", "flyway_qa")] {
        let out = info(env).await;
        let v: serde_json::Value = serde_json::from_str(&out.stdout).unwrap();
        assert_eq!(
            v.get("database").and_then(|d| d.as_str()),
            Some(db),
            "-environment={env} reported the wrong database"
        );
    }
}

/// An environment the project does not define is Flyway's complaint, in
/// Flyway's words — not a panic and not our paraphrase.
#[tokio::test]
#[ignore]
async fn an_unknown_environment_comes_back_as_flyways_own_refusal() {
    let out = flywaycli::run(&program(), &project(), "nope", &["info"], vec![])
        .await
        .expect("flyway ran");
    assert!(
        !out.ok(),
        "an unknown environment must not look like success"
    );

    let c = flywaycli::complaint(&out.stdout).expect("a complaint in the JSON");
    assert!(
        c.message.to_lowercase().contains("nope"),
        "the message should name what was wrong: {}",
        c.message
    );
}

/// The diagnostic report, against a Flyway that is really there.
///
/// It exists to be pasted into a bug report, so the thing worth proving is
/// that it contains the three answers somebody needs: which command, where it
/// was found, and what Flyway itself said. The unit tests cover the shape when
/// it is *not* there, which is the commoner case and the easier one to fake.
#[tokio::test]
#[ignore]
async fn the_report_carries_flyways_own_version() {
    let text = flywaycli::probe(&program()).await;
    println!("{text}");

    assert!(text.contains("exit       0"), "{text}");
    assert!(text.contains("--- stdout ---"), "{text}");
    assert!(
        text.contains("Flyway") && text.contains("13.5.0"),
        "the version is the point of it: {text}"
    );
}

/// The whole report, end to end, against a Flyway that is really there.
#[tokio::test]
#[ignore]
async fn the_whole_report_reads_as_one_document() {
    use db_query_lib::logbook;
    logbook::info("app", "db-query 0.4.2 starting on linux x86_64");
    logbook::warn(
        "mysql",
        "Access denied for user 'root'@'localhost' (using password: YES)",
    );
    logbook::error("mysql", "connecting to mysql://root:hunter2@db:3306/app");

    // The schema and tab sections are the app's own state, which this test has
    // none of; it is about what the Flyway probe puts in the report.
    let text = logbook::report(
        &flywaycli::probe(&program()).await,
        "(nothing connected)\n",
        "(no tabs registered)\n",
    );
    println!("{text}");

    assert!(text.contains("=== Flyway ==="), "{text}");
    assert!(text.contains("13.5.0"), "{text}");
    assert!(
        text.contains("(using password: YES)"),
        "the useful line survives"
    );
    assert!(!text.contains("hunter2"), "and the secret does not");
}

// -------------------------------------------------------------- applying

/// Reset one fixture environment to empty, so an apply test starts from
/// nothing rather than from whatever the last run left.
fn reset(db: &str) {
    let out = std::process::Command::new("podman")
        .args([
            "exec",
            "-i",
            "db-query-mysql",
            "mysql",
            "-uroot",
            "-pdevpassword",
            "-e",
        ])
        .arg(format!(
            "DROP DATABASE IF EXISTS {db}; CREATE DATABASE {db};"
        ))
        .output()
        .expect("podman exec");
    assert!(out.status.success(), "could not reset {db}");
}

/// **Phase 2's whole claim, against a real database.**
///
/// The fixture's fourth migration is broken on purpose, so one run covers both
/// halves: three apply, the fourth fails, and Flyway's own words say which one
/// and why.
#[tokio::test]
#[ignore]
async fn applying_runs_the_pending_migrations_and_stops_at_the_broken_one() {
    reset("flyway_qa");

    let out = flywaycli::run(&program(), &project(), "qa", &["migrate"], vec![])
        .await
        .expect("flyway ran");

    // It failed, and it failed on V4 rather than somewhere vague.
    assert!(!out.ok(), "the fixture's V4 is broken on purpose");
    let c = flywaycli::complaint(&out.stdout).expect("Flyway complained");
    assert_eq!(c.code.as_deref(), Some("FAILED_VERSIONED_MIGRATION"));
    assert!(
        c.message.contains("V4__deliberately_broken.sql"),
        "{}",
        c.message
    );
    // Flyway's own words, kept: the line a user acts on is the SQL error.
    assert!(c.message.contains("Can't DROP 'weight'"), "{}", c.message);

    // Three ran before it did, and Flyway says so in the field the command reads.
    let v: serde_json::Value = serde_json::from_str(&out.stdout).unwrap();
    assert_eq!(v["migrationsExecuted"], 3);

    // And the state afterwards is what the pane will show: three done, one
    // failed and blocking.
    let after = flywaycli::migrations(&info("qa").await.stdout).unwrap();
    let group = |v: &str| {
        after
            .iter()
            .find(|m| m.version.as_deref() == Some(v))
            .unwrap()
            .group
    };
    assert_eq!(group("1"), flywaycli::Group::Done);
    assert_eq!(group("3"), flywaycli::Group::Done);
    assert_eq!(group("4"), flywaycli::Group::Failed);
}

/// A second apply is refused outright while a failure sits in the history —
/// which is why `complaint` is read before the success shape, and why Phase 3
/// exists.
#[tokio::test]
#[ignore]
async fn a_failed_migration_blocks_the_next_apply_with_an_instruction() {
    reset("flyway_qa");
    let _ = flywaycli::run(&program(), &project(), "qa", &["migrate"], vec![]).await;

    let again = flywaycli::run(&program(), &project(), "qa", &["migrate"], vec![])
        .await
        .expect("flyway ran");

    let c = flywaycli::complaint(&again.stdout).expect("refused");
    assert_eq!(c.code.as_deref(), Some("VALIDATE_ERROR"));
    assert!(c.message.contains("run repair"), "{}", c.message);
    // The refusal carries nothing else at all, which is the trap this ordering
    // avoids: reading the success shape first would report an empty run.
    assert!(flywaycli::migrations(&again.stdout).is_err());
}

// -------------------------------------------------------------- repairing

/// Run SQL against a fixture database and return the output, so a test can see
/// what Flyway did to a schema rather than what Flyway says it did.
fn sql(db: &str, statement: &str) -> String {
    let out = std::process::Command::new("podman")
        .args([
            "exec",
            "-i",
            "db-query-mysql",
            "mysql",
            "-uroot",
            "-pdevpassword",
            "-N",
            db,
            "-e",
        ])
        .arg(statement)
        .output()
        .expect("podman exec");
    assert!(
        out.status.success(),
        "{statement}: {}",
        String::from_utf8_lossy(&out.stderr)
    );
    String::from_utf8_lossy(&out.stdout).into_owned()
}

/// **F6, and the claim the confirmation makes.**
///
/// Repair rewrites the schema history and leaves the database alone. That
/// second half is the part a user is being asked to agree to, so it is the
/// part worth proving with `SHOW COLUMNS` rather than with Flyway's own
/// report of itself.
#[tokio::test]
#[ignore]
async fn repair_clears_the_failed_entry_and_changes_nothing_in_the_database() {
    reset("flyway_qa");
    let _ = flywaycli::run(&program(), &project(), "qa", &["migrate"], vec![]).await;

    // V1–V3 applied, V4 failed. That is the situation repair exists for.
    let before = sql("flyway_qa", "SHOW COLUMNS FROM widgets;");
    assert!(before.contains("colour"), "V3 ran: {before}");
    let history = sql(
        "flyway_qa",
        "SELECT version, success FROM flyway_schema_history ORDER BY installed_rank;",
    );
    assert!(
        history.contains("4\t0"),
        "V4 is recorded as failed: {history}"
    );

    let out = flywaycli::run(&program(), &project(), "qa", &["repair"], vec![])
        .await
        .expect("flyway ran");
    assert!(out.ok(), "{}", out.stderr);

    let r = flywaycli::repaired(&out.stdout).expect("a repair report");
    assert_eq!(r.removed.len(), 1);
    assert_eq!(r.removed[0].version.as_deref(), Some("4"));
    assert!(
        r.actions.iter().any(|a| a.contains("Removed failed")),
        "{:?}",
        r.actions
    );

    // The history lost exactly one row.
    let after = sql(
        "flyway_qa",
        "SELECT version, success FROM flyway_schema_history ORDER BY installed_rank;",
    );
    assert!(!after.contains("4\t0"), "the failed row is gone: {after}");
    assert!(
        after.contains("3\t1"),
        "and the successful ones are not: {after}"
    );

    // **And the schema is untouched.** This is what "it does not undo
    // anything" means, and it is the sentence the confirmation stakes itself on.
    assert_eq!(
        sql("flyway_qa", "SHOW COLUMNS FROM widgets;"),
        before,
        "repair must not have altered the table"
    );

    // Which is why V4 is Pending again rather than gone: the next apply will
    // run it from the start.
    let listed = flywaycli::migrations(&info("qa").await.stdout).unwrap();
    let v4 = listed
        .iter()
        .find(|m| m.version.as_deref() == Some("4"))
        .expect("V4 is still listed");
    assert_eq!(v4.group, flywaycli::Group::Pending);
}

/// Repairing a history with nothing wrong is a success that did nothing, and
/// the two must not be reported as the same thing.
#[tokio::test]
#[ignore]
async fn repairing_a_healthy_history_reports_that_it_did_nothing() {
    reset("flyway_qa");

    let out = flywaycli::run(&program(), &project(), "qa", &["repair"], vec![])
        .await
        .expect("flyway ran");
    assert!(out.ok());

    let r = flywaycli::repaired(&out.stdout).unwrap();
    assert!(r.is_empty(), "{r:?}");
    assert!(r.actions.is_empty(), "{:?}", r.actions);
}

/// **The case `info` cannot see.**
///
/// A migration edited after it ran keeps its `Success` state — nothing in the
/// list changes — and the only sign is `migrate` refusing with a checksum
/// mismatch. That is why `Complaint::suggests_repair` reads Flyway's message
/// rather than the migration's state, and why the Repair button can appear
/// when nothing is `Failed`.
///
/// Runs against a **copy** of the fixture, so the real one is never edited.
#[tokio::test]
#[ignore]
async fn an_edited_migration_looks_healthy_until_apply_and_repair_is_the_way_out() {
    use std::fs;

    reset("flyway_qa");
    let copy = std::env::temp_dir().join(format!(
        "db-query-drift-{}",
        std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .unwrap()
            .as_nanos()
    ));
    fs::create_dir_all(copy.join("migrations")).unwrap();
    fs::copy(project(), copy.join("flyway.toml")).unwrap();
    for entry in fs::read_dir(repo().join("dev/flyway/migrations")).unwrap() {
        let from = entry.unwrap().path();
        fs::copy(
            &from,
            copy.join("migrations").join(from.file_name().unwrap()),
        )
        .unwrap();
    }
    let toml = copy.join("flyway.toml");

    // Apply the three that work, leaving a clean history.
    let first = flywaycli::run(
        &program(),
        &toml,
        "qa",
        &["migrate"],
        vec!["-target=3".to_string()],
    )
    .await
    .expect("flyway ran");
    assert!(first.ok(), "{}", first.stderr);

    let before_v2 = sql(
        "flyway_qa",
        "SELECT version, installed_on, execution_time FROM flyway_schema_history \
         WHERE version = '2';",
    );

    assert!(
        before_v2.contains('2'),
        "the comparison below would be empty against empty: {before_v2}"
    );

    // Edit one of them, the way somebody does when they "just fix a typo".
    let v2 = copy.join("migrations/V2__seed_widgets.sql");
    let mut text = fs::read_to_string(&v2).unwrap();
    text.push_str("\n-- edited after it ran\n");
    fs::write(&v2, text).unwrap();

    // `info` notices nothing at all.
    let listed = flywaycli::migrations(
        &flywaycli::run(&program(), &toml, "qa", &["info"], vec![])
            .await
            .unwrap()
            .stdout,
    )
    .unwrap();
    let v2row = listed
        .iter()
        .find(|m| m.version.as_deref() == Some("2"))
        .unwrap();
    assert_eq!(v2row.state, "Success", "the list still looks healthy");
    assert_eq!(v2row.group, flywaycli::Group::Done);
    assert!(
        listed.iter().all(|m| m.group != flywaycli::Group::Failed),
        "nothing is failed, so nothing would reveal the Repair button"
    );

    // And the apply is refused, with the instruction the button now follows.
    let refused = flywaycli::run(&program(), &toml, "qa", &["migrate"], vec![])
        .await
        .unwrap();
    let c = flywaycli::complaint(&refused.stdout).expect("refused");
    assert_eq!(c.code.as_deref(), Some("VALIDATE_ERROR"));
    assert!(c.message.contains("checksum mismatch"), "{}", c.message);
    assert!(c.suggests_repair(), "{}", c.message);

    // **And repair is the way out, which is the other half of the claim.**
    // Measured against Flyway 13.5.0 on 2026-09-16: `repairActions` came back
    // as "Aligned applied migration checksums", and nothing was removed
    // — there was nothing failed to remove.
    let fixed = flywaycli::run(&program(), &toml, "qa", &["repair"], vec![])
        .await
        .expect("flyway ran");
    assert!(fixed.ok(), "{}", fixed.stderr);
    let r = flywaycli::repaired(&fixed.stdout).unwrap();
    assert_eq!(r.aligned.len(), 1, "{r:?}");
    assert_eq!(r.aligned[0].version.as_deref(), Some("2"));
    assert!(
        r.removed.is_empty(),
        "nothing failed, so nothing is removed"
    );
    assert!(r.deleted.is_empty(), "the file is still there");

    // **Nothing re-ran.** V2 keeps the timestamp and the execution time it was
    // first applied with: only its checksum column was rewritten. This is what
    // the confirmation means by "the edit is recorded as though it had always
    // been there, not applied to the database" — and it is the part somebody
    // pressing Repair is most likely to misread.
    let rows = sql(
        "flyway_qa",
        "SELECT version, installed_on, execution_time FROM flyway_schema_history \
         WHERE version = '2';",
    );
    assert_eq!(rows.trim(), before_v2.trim(), "V2 was re-run: {rows}");

    // And the apply that was refused now goes ahead.
    let after = flywaycli::run(
        &program(),
        &toml,
        "qa",
        &["migrate"],
        vec!["-target=3".to_string()],
    )
    .await
    .expect("flyway ran");
    assert!(after.ok(), "{}", after.stderr);
    assert!(
        flywaycli::complaint(&after.stdout).is_none(),
        "still refused: {}",
        after.stdout
    );

    let _ = fs::remove_dir_all(&copy);
}

// ------------------------------- the contract the output pane depends on (L3)

/// Empty the probe schema, so a test that must see migrations really run can.
///
/// `-cleanDisabled=false` because Flyway refuses to clean by default, which is
/// the right default everywhere except a fixture database that exists to be
/// cleaned.
async fn clean(environment: &str) {
    flywaycli::run(
        &program(),
        &project(),
        environment,
        &["clean"],
        vec!["-cleanDisabled=false".into()],
    )
    .await
    .expect("flyway did not run — is `mise run flyway-up` done?");
}

/// A `migrate`, as the app runs one.
async fn migrate(environment: &str, extra: Vec<String>) -> flywaycli::Finished {
    flywaycli::run(&program(), &project(), environment, &["migrate"], extra)
        .await
        .expect("flyway did not run — is `mise run flyway-up` done?")
}

/// Everything below is **state independent**: it asserts the *shape* of what
/// Flyway reports, never a count. The fixture's databases are only clean right
/// after `mise run flyway-up`, and a test that fails on a second run teaches
/// its reader to ignore it.
fn report(out: &flywaycli::Finished) -> serde_json::Value {
    serde_json::from_str(&out.stdout).unwrap_or_else(|e| {
        panic!(
            "Flyway's stdout was not one JSON document: {e}\n{}",
            out.stdout
        )
    })
}

/// **The measurement L1 was cancelled over.** 2026-10-02, Flyway 13.5.0: with
/// `-outputType=json` everything goes to stdout at the end and **stderr stays
/// empty**, so there is no live progress to stream and per-migration progress
/// cannot be shown honestly.
///
/// Pinned as a test rather than written in a document, so that the day Flyway
/// starts narrating to stderr, this fails and tells us L1 became possible.
#[tokio::test]
#[ignore]
async fn flyway_says_nothing_until_it_finishes() {
    let out = migrate("qa", vec!["-target=3".into()]).await;
    assert_eq!(
        out.stderr.trim(),
        "",
        "stderr carried something — live progress may now be streamable, which would make \
         per-migration progress (L1) buildable. stderr was:\n{}",
        out.stderr
    );
    assert!(
        !out.stdout.trim().is_empty(),
        "and stdout is where the whole report arrives"
    );
}

/// **Flyway answers in one of three shapes, and the pane has to take all of
/// them.** Measured 2026-10-02:
///
/// 1. a report that worked — every key below, `migrations[]` filled;
/// 2. a report that broke part-way — the same keys plus `error`, and
///    `migrations[]` still listing what *did* run;
/// 3. a **refusal** — `{"error": {…}}` and nothing else at all, which is what
///    arrives when validation stops the run before it starts.
///
/// This test found the third by failing on it: it asserted `operation` was
/// `"migrate"` and got `null`, because an earlier test in the run had left the
/// environment with a failed migration and Flyway refused rather than reported.
/// The assertion was wrong, not Flyway.
#[tokio::test]
#[ignore]
async fn a_migrate_answers_in_a_shape_the_pane_can_render() {
    let out = migrate("probe", vec!["-target=3".into()]).await;
    let v = report(&out);

    if v.get("operation").and_then(|o| o.as_str()).is_none() {
        // Shape 3. The pane falls back to the operation it asked for and shows
        // the message, because there is nothing else in the document.
        assert!(
            v["error"]["message"].is_string(),
            "a document with no `operation` is a refusal, so it must carry a message: {v}"
        );
        assert!(
            v.get("migrations").is_none(),
            "and a refusal carries nothing else — if it does now, the pane could show more: {v}"
        );
        return;
    }

    assert_eq!(v["operation"], "migrate");
    assert!(v["flywayVersion"].is_string(), "the header needs a version");
    assert!(v["database"].is_string(), "the header names the database");
    assert!(
        v["migrationsExecuted"].is_number(),
        "the summary line counts what ran"
    );
    assert!(
        v["totalMigrationTime"].is_number(),
        "and says how long it took"
    );
    assert!(v["migrations"].is_array(), "the rows come from here");
}

/// **A migrate report has no `state`.** This is the one that bit: the renderer
/// read `m.state`, found nothing, and printed an empty column on every row.
/// `state` belongs to an `info` report, and a migration listed by a *migrate*
/// is one that ran.
#[tokio::test]
#[ignore]
async fn migrate_rows_have_no_state_but_info_rows_do() {
    // **This test owns its state.** Inverting the assertion below used to pass:
    // a previous test had already migrated `qa`, so `migrations[]` came back
    // empty and the loop never ran. An assertion with nothing to check is not a
    // test. `clean` empties the fixture schema so the migrate really applies —
    // `-cleanDisabled=false` because Flyway refuses to clean by default, which
    // is the right default everywhere except a fixture.
    clean("probe").await;
    let migrated = migrate("probe", vec!["-target=3".into()]).await;
    let rows = report(&migrated)["migrations"]
        .as_array()
        .cloned()
        .unwrap_or_default();
    assert!(
        !rows.is_empty(),
        "a clean schema plus `-target=3` must have applied something, or this test checks \
         nothing: {}",
        migrated.stdout
    );
    for row in &rows {
        assert!(
            row["version"].is_string() && row["description"].is_string(),
            "a row identifies its migration: {row}"
        );
        assert!(
            row["executionTime"].is_number(),
            "and says how long it took: {row}"
        );
        assert!(
            row.get("state").is_none(),
            "a migrate row still has no state — the renderer's `Applied` is now wrong: {row}"
        );
    }

    // `info` always reports, so this half is unconditional.
    let listed = info("probe").await;
    let listed_rows = report(&listed)["migrations"]
        .as_array()
        .cloned()
        .unwrap_or_default();
    assert!(
        !listed_rows.is_empty(),
        "the fixture has migrations to list"
    );
    for row in &listed_rows {
        assert!(
            row["state"].is_string(),
            "an info row does carry state, which is where the word belongs: {row}"
        );
    }
}

/// **A failure lists what succeeded, and hides 18 KB of Java.**
///
/// `development` ends at `V4__deliberately_broken.sql`. What the pane shows
/// afterwards is the migrations that did run, then `error.message` — and the
/// reason it cannot show the document is in the numbers here.
#[tokio::test]
#[ignore]
async fn a_failed_migrate_explains_itself_without_its_stack_trace() {
    // Cleaned first, so this is the **mid-run failure** every time. Run twice
    // without it, Flyway refuses by validation instead — a document with only
    // `error` in it, no `success` and no stack traces — and the test failed on
    // its second run having proved nothing on the first.
    clean("probe").await;
    let out = migrate("probe", vec![]).await;
    assert!(
        !out.ok(),
        "V4 is deliberately broken, so this must not succeed"
    );

    let v = report(&out);
    assert_eq!(v["success"], false);
    assert!(
        !v["migrations"].as_array().unwrap_or(&vec![]).is_empty(),
        "the migrations that ran before V4 are what the pane shows first: {}",
        out.stdout
    );

    let message = v["error"]["message"]
        .as_str()
        .expect("the pane shows error.message, so it has to be there");
    assert!(
        message.contains("deliberately_broken") || message.contains("Validate"),
        "the message names the migration or the validation that refused: {message}"
    );

    // The whole point of rendering rather than printing. Both numbers measured
    // 2026-10-02: 527 bytes of message inside an 18,480-byte document.
    assert!(
        out.stdout.len() > message.len() * 4,
        "the document is no longer mostly noise ({} bytes against a {}-byte message), so \
         rendering it rather than printing it may no longer be necessary",
        out.stdout.len(),
        message.len()
    );
    assert!(
        out.stdout.contains("stackTrace"),
        "and the noise is still stack traces, which the pane must not show"
    );
}

/// **The capture path, end to end.** `flyway_last_run` is what the migrations
/// tab's output pane reads, and until now it was only ever tested with a stub:
/// the UI tests hand the pane a document, and the live tests read the `Finished`
/// that `run` returns. Nobody checked that the thing in between — the store
/// written at the end of a real run — holds that run's output.
#[tokio::test]
#[ignore]
async fn the_last_run_store_holds_what_flyway_just_printed() {
    clean("probe").await;
    let out = migrate("probe", vec!["-target=2".into()]).await;

    let kept = flywaycli::last_run().expect("a run just finished, so there is one to show");
    assert_eq!(kept.op, "migrate", "the pane names the operation from this");
    assert_eq!(kept.code, out.code);
    assert_eq!(
        kept.stdout, out.stdout,
        "the pane renders this document, so it has to be the one Flyway produced"
    );
    assert_eq!(kept.stderr, out.stderr);

    // And it is renderable: the same fields the pane reaches for.
    let v: serde_json::Value =
        serde_json::from_str(&kept.stdout).expect("the stored document still parses");
    assert_eq!(v["operation"], "migrate");
    assert!(v["flywayVersion"].is_string());
}

/// **Why the UI captures the report immediately.**
///
/// The store keeps one run, and re-reading the list is itself a Flyway run —
/// `showSelected` asks for `info` the moment an apply finishes. So a UI that
/// fetched the report afterwards would show the `info` instead of the migrate
/// it just did. This pins the overwrite, which was previously only a comment.
#[tokio::test]
#[ignore]
async fn a_later_run_replaces_the_stored_one() {
    clean("probe").await;
    migrate("probe", vec!["-target=2".into()]).await;
    assert_eq!(
        flywaycli::last_run().expect("the migrate is stored").op,
        "migrate"
    );

    info("probe").await;
    assert_eq!(
        flywaycli::last_run().expect("the info is stored now").op,
        "info",
        "the store keeps the newest run, which is why the UI copies the report onto the tab \
         before it re-reads the list"
    );
}

// ---------------------------------------------- Stage 24: one JVM, several results

/// **The measurement the stage is built on, kept as a test.**
///
/// `repair info` runs both in one JVM and answers with `individualResults` —
/// so the refresh after a write costs nothing, where a second invocation costs
/// another ~4.8s of JVM start (Stage 24 §1). If a future Flyway stopped doing
/// this, the app would still work and would silently be twice as slow; this is
/// what notices.
#[tokio::test]
#[ignore]
async fn two_operations_run_in_one_invocation_and_both_results_come_back() {
    let out = flywaycli::run(&program(), &project(), "qa", &["repair", "info"], vec![])
        .await
        .expect("flyway did not run — is `mise run flyway-up` done?");
    assert!(out.ok(), "exit {:?}: {}", out.code, out.stderr);

    let doc: serde_json::Value = serde_json::from_str(&out.stdout).expect("JSON");
    assert!(
        doc.get("individualResults").is_some(),
        "a batch answers with individualResults: {}",
        &out.stdout[..out.stdout.len().min(200)]
    );

    // And the readers find each of them, which is what lets everything above
    // `result_for` stay ignorant of whether the refresh rode along.
    let repaired = flywaycli::repaired(&out.stdout).expect("the repair result");
    assert!(repaired.is_empty(), "nothing is failed in the fixture");
    let list = flywaycli::migrations(&out.stdout).expect("the info result");
    assert!(!list.is_empty(), "and the list is really a list");
}

/// **Why a targeted apply is not batched.**
///
/// `-target` is an invocation-wide flag, so it reaches the `info` too: the
/// migrations above the target come back as `Above Target`, which
/// `Migration::group()` maps to `Done`. A batched refresh after "apply up to
/// here" would therefore show the migrations it deliberately did not run as
/// though it had.
///
/// This test asserts the trap still exists. The day Flyway stops reporting it
/// that way, batching the targeted path becomes safe — and this is where that
/// shows up.
#[tokio::test]
#[ignore]
async fn a_target_reaches_the_info_in_the_same_invocation() {
    // Against the probe database, which the mutating tests own, and cleaned
    // first so the versions are predictable.
    let out = flywaycli::run(
        &program(),
        &project(),
        "probe",
        &["clean"],
        vec!["-cleanDisabled=false".into()],
    )
    .await
    .expect("flyway did not run");
    assert!(out.ok(), "clean failed: {}", out.stderr);

    let out = flywaycli::run(
        &program(),
        &project(),
        "probe",
        &["migrate", "info"],
        vec!["-target=1".into()],
    )
    .await
    .expect("flyway did not run");
    assert!(out.ok(), "exit {:?}: {}", out.code, out.stderr);

    let list = flywaycli::migrations(&out.stdout).expect("the info result");
    let states: Vec<(&str, &str)> = list
        .iter()
        .map(|m| (m.version.as_deref().unwrap_or("-"), m.state.as_str()))
        .collect();
    assert_eq!(states[0], ("1", "Success"), "the target itself ran");
    assert!(
        states[1..].iter().all(|(_, s)| *s == "Above Target"),
        "the point of this test: {states:?}"
    );
    // Which is the wrong group — the reason `flyway_migrate` sends `migrate`
    // alone when there is a target.
    assert!(
        list[1..]
            .iter()
            .all(|m| m.group() == db_query_lib::flywaycli::Group::Done),
        "Above Target reads as Done, so a batched refresh would lie"
    );
}

/// The folders and the fingerprint, against the real fixture folder.
#[tokio::test]
#[ignore]
async fn a_reading_names_the_real_folder_and_notices_it_change() {
    let out = info("development").await;
    let reading = flywaycli::Reading::of(&out.stdout).expect("a reading");

    let expected = repo().join("dev/flyway/migrations");
    assert_eq!(
        reading.folders,
        [expected.to_string_lossy().to_string()],
        "one folder, the one `locations` resolves to"
    );
    assert_eq!(
        reading.fingerprint,
        flywaycli::fingerprint(&reading.folders),
        "stable while nothing moves"
    );

    // A file appears — the case a per-file `stat` cannot see on its own.
    let extra = expected.join("R__stage24_probe.sql");
    std::fs::write(&extra, "-- not a migration anybody applies\nSELECT 1;\n").unwrap();
    let changed = flywaycli::fingerprint(&reading.folders);
    std::fs::remove_file(&extra).unwrap();

    assert_ne!(
        changed, reading.fingerprint,
        "a new file in the migrations folder must invalidate the reading"
    );

    // **And it does not come back.** Removing the file again moves the
    // folder's mtime a second time, so the fingerprint differs from both
    // earlier values — the digest answers "has anything happened here", not
    // "is the content equivalent to before". That is the safe direction: the
    // cost of a folder that was changed and changed back is one extra `info`,
    // where the other error would be a confirmation built on a stale list.
    let after = flywaycli::fingerprint(&reading.folders);
    assert_ne!(after, changed, "the removal moved it too");
    assert_eq!(
        after,
        flywaycli::fingerprint(&reading.folders),
        "and it is stable once the folder is left alone"
    );
}

// ------------------------------------- Stage 39: a plan that skips (L4)

/// The second fixture project: its own migrations folder, its own database.
///
/// Separate from [`project`] because this one needs a **repeatable** migration
/// and the twenty tests above pin what the first fixture's list contains.
fn skip_project() -> PathBuf {
    repo().join("dev/flyway/skip.toml")
}

async fn skip_run(ops: &[&str], extra: Vec<String>) -> flywaycli::Finished {
    flywaycli::run(&program(), &skip_project(), "skip", ops, extra)
        .await
        .expect("flyway did not run — is `mise run flyway-up` done?")
}

/// The tables and views that exist in the skip fixture's database.
///
/// **The only assertion that can tell a recorded migration from an applied
/// one.** Flyway reports both as `Success`, so asking Flyway is asking the
/// wrong witness: the question is whether the SQL ran, and only the schema
/// knows.
async fn skip_objects() -> Vec<String> {
    let pool = sqlx::MySqlPool::connect(
        "mysql://root:devpassword@127.0.0.1:3306/flyway_skip?ssl-mode=DISABLED",
    )
    .await
    .expect("the fixture MySQL is not up — `mise run db-up`");
    let rows: Vec<String> = sqlx::query_scalar(
        "SELECT table_name FROM information_schema.tables \
         WHERE table_schema = 'flyway_skip' AND table_name <> 'flyway_schema_history' \
         ORDER BY table_name",
    )
    .fetch_all(&pool)
    .await
    .expect("information_schema is readable");
    pool.close().await;
    rows
}

/// **Stage 39, end to end: the plan this app now builds, run by Flyway.**
///
/// Skips V2 and V4, runs V1 and V3, with a repeatable pending that reads a
/// table V1 creates. Four things have to be true afterwards, and each one is a
/// way the feature could be quietly wrong:
///
///   * `skip_two` and `skip_four` do not exist — the recorded migrations really
///     did not run. This is the assertion the feature exists for.
///   * `skip_one` and `skip_three` do exist — recording some did not stop the
///     others running.
///   * `skip_view` exists — the repeatable ran *for real*, and in the right
///     order. It reads `skip_one`, so it could only have succeeded after V1.
///     A prologue here would have run it first and failed.
///   * `validate` passes — which is the complaint the person started with. An
///     unapplied migration makes `migrate` itself refuse.
///
/// The flags come from [`flywaycli::step_flags`], not from a list written out
/// here: a test that builds its own command line proves Flyway accepts *that*
/// command line, which is not the one the app sends.
#[tokio::test]
#[ignore]
async fn a_plan_records_some_migrations_and_runs_the_rest() {
    let cleaned = skip_run(&["clean"], vec!["-cleanDisabled=false".into()]).await;
    assert!(cleaned.ok(), "clean failed: {}", cleaned.stderr);

    let decided = vec![
        ("1".to_string(), flywaycli::Action::Run),
        ("2".to_string(), flywaycli::Action::Skip),
        ("3".to_string(), flywaycli::Action::Run),
        ("4".to_string(), flywaycli::Action::Skip),
    ];
    // `true`: a repeatable is pending. `true`: the list reaches the end.
    let steps = flywaycli::plan(&decided, true, true);
    assert_eq!(
        steps,
        vec![
            flywaycli::Step::Run {
                up_to: Some("1".into())
            },
            flywaycli::Step::Skip { up_to: "2".into() },
            flywaycli::Step::Run {
                up_to: Some("3".into())
            },
            flywaycli::Step::Skip { up_to: "4".into() },
        ],
        "no prologue: the plan opens with a run step, which applies the \
         repeatables itself and in the order the repeatable needs"
    );

    let mut ran = 0u32;
    let mut recorded = 0u32;
    for (i, step) in steps.iter().enumerate() {
        let flags = flywaycli::step_flags(step, false).expect("every bound is a real version");
        let out = skip_run(flywaycli::step_ops(step), flags).await;
        assert!(
            out.ok() && flywaycli::complaint(&out.stdout).is_none(),
            "step {} of {} failed: {}\n{}",
            i + 1,
            steps.len(),
            out.stderr,
            out.stdout
        );
        let doc = report(&out);
        let v = flywaycli::result_for(&doc, "migrate").unwrap_or(&doc);
        let n = v["migrationsExecuted"].as_u64().unwrap_or(0) as u32;
        match step {
            flywaycli::Step::Skip { .. } => recorded += n,
            _ => ran += n,
        }
    }

    // V1 and the repeatable in step 1, V3 in step 3.
    assert_eq!(ran, 3, "V1, the repeatable, and V3");
    assert_eq!(recorded, 2, "V2 and V4, written but not run");

    let objects = skip_objects().await;
    assert_eq!(
        objects,
        ["skip_one", "skip_three", "skip_view"],
        "skip_two or skip_four existing means a recorded migration ran after all; \
         skip_view missing means the repeatable was recorded instead of run"
    );

    // Flyway's own view of it: every migration applied, nothing pending.
    let listed = skip_run(&["info"], vec![]).await;
    let migrations = flywaycli::migrations(&listed.stdout).expect("an info list");
    let pending: Vec<&str> = migrations
        .iter()
        .filter(|m| m.is_pending())
        .map(|m| m.version.as_deref().unwrap_or("repeatable"))
        .collect();
    assert!(pending.is_empty(), "still pending: {pending:?}");

    // **The complaint this stage is about.** Before the plan, V2 and V4 were
    // resolved-but-not-applied, which fails validation and makes `migrate`
    // itself refuse — "Detected resolved migration not applied to database".
    let validated = skip_run(&["validate"], vec![]).await;
    let doc = report(&validated);
    let v = flywaycli::result_for(&doc, "validate").unwrap_or(&doc);
    assert_eq!(
        v["validationSuccessful"].as_bool(),
        Some(true),
        "validate still complains, which is the problem this was for: {}",
        validated.stdout
    );
}

/// The other half of the ordering rule: when the plan **opens** with a skip,
/// the repeatables get a prologue, and the prologue runs them before every
/// versioned migration.
///
/// The fixture's repeatable reads a table V1 creates, so this is the case the
/// prologue cannot survive — and it is here deliberately. It fails **loudly**,
/// at step 1, with Flyway's own message and a `success = 0` row the pane's
/// Repair button exists for. The alternative is the same repeatable being
/// silently recorded as applied and never running again, which nothing in the
/// database would ever show.
#[tokio::test]
#[ignore]
async fn a_plan_that_opens_with_a_skip_runs_the_repeatables_first_and_says_so_when_it_cannot() {
    let cleaned = skip_run(&["clean"], vec!["-cleanDisabled=false".into()]).await;
    assert!(cleaned.ok(), "clean failed: {}", cleaned.stderr);

    let decided = vec![
        ("1".to_string(), flywaycli::Action::Skip),
        ("2".to_string(), flywaycli::Action::Run),
    ];
    let steps = flywaycli::plan(&decided, true, false);
    assert_eq!(
        steps.first(),
        Some(&flywaycli::Step::Repeatables),
        "a plan opening with a skip must run the repeatables before it, or the \
         skip step records them as applied without running them"
    );

    let flags = flywaycli::step_flags(&flywaycli::Step::Repeatables, false).unwrap();
    assert_eq!(flags, ["-target=current"]);
    let out = skip_run(&["migrate"], flags).await;
    let complaint = flywaycli::complaint(&out.stdout);
    assert!(
        complaint.is_some(),
        "this repeatable reads a table V1 creates and V1 has not run, so the \
         prologue must fail rather than appear to succeed: {}",
        out.stdout
    );
    let message = complaint.expect("a complaint").message;
    assert!(
        message.contains("R__a_view.sql"),
        "the message has to name the file somebody must look at: {message}"
    );

    // Nothing of the plan's own was written, and the schema is untouched.
    assert!(
        skip_objects().await.is_empty(),
        "the prologue failed, so no versioned migration should have run"
    );

    // Left as found, so the test above does not inherit a failed row.
    let tidy = skip_run(&["clean"], vec!["-cleanDisabled=false".into()]).await;
    assert!(tidy.ok(), "clean failed: {}", tidy.stderr);
}
