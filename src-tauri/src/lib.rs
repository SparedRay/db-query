//! Command surface and state registration.

pub mod acp;
pub mod agentcli;
pub mod assistant;
pub mod baseline;
pub mod decode;
pub mod diagnose;
pub mod dictionary;
pub mod dump;
pub mod dumprun;
pub mod elastic;
pub mod engine;
pub mod exec;
pub mod export;
pub mod files;
pub mod flyway;
pub mod flywaycli;
pub mod flywaystore;
pub mod history;
pub mod httpsql;
pub mod lint;
pub mod logbook;
pub mod mcp;
pub mod mysql;
pub mod prefs;
pub mod proc;
pub mod profiles;
pub mod relevance;
pub mod schema;
pub mod secrets;
pub mod session;
pub mod split;
pub mod sqlfiles;
pub mod sqlfilesrun;
pub mod sqlfmt;
pub mod sqlgen;
pub mod update;
pub mod windowstate;
pub mod workload;
pub mod workspace;

use tauri::State;

use decode::CellValue;
use exec::ScriptResult;
use files::{FileTypeSpec, OpenedFile, SaveOutcome, SavedFile};
use lint::Diagnostic;
use schema::{ColumnInfo, RoutineKind, RoutineRef, TableRef};
use secrets::Secret;
use session::{AppState, ConnInfo, ConnProfile, ConnectionStatus, ProfileView, TabStatus};
use tauri::Manager;
use tauri_plugin_dialog::DialogExt;

/// Shipped as a bundle resource; see `third_party_licenses`. Named once so the
/// packaging test and the command cannot drift apart.
pub const LICENSES_FILE: &str = "THIRD-PARTY-LICENSES.txt";

// -------------------------------------------------------------- saved profiles

/// The saved-connection list as the UI receives it. Separate from
/// [`profiles::LoadOutcome`] on purpose: that one is what came off disk, this
/// one adds the keychain-derived `rememberPassword` the frontend needs.
#[derive(serde::Serialize)]
#[serde(rename_all = "camelCase")]
struct ProfileListOutcome {
    profiles: Vec<ProfileView>,
    warning: Option<String>,
}

#[derive(serde::Serialize)]
#[serde(rename_all = "camelCase")]
struct SaveProfileOutcome {
    profile: ProfileView,
    /// Set when the profile saved but the password did not. The UI says so and
    /// falls back to prompting, rather than pretending it worked.
    password_warning: Option<String>,
    password_stored: bool,
}

fn config_dir(app: &tauri::AppHandle) -> Result<std::path::PathBuf, String> {
    app.path()
        .app_config_dir()
        .map_err(|e| format!("Cannot locate the config directory: {e}"))
}

#[tauri::command]
fn list_profiles(app: tauri::AppHandle) -> Result<ProfileListOutcome, String> {
    let dir = config_dir(&app)?;
    let out = profiles::load(&dir);
    // `remember_password` is derived from the keychain, never read from the
    // file — so it reports the truth on whatever machine the file is opened on.
    // It has to be attached *here*, on the wire type: without it the UI cannot
    // tell a remembered connection from one that has never been given a
    // password, and prompts for both on every launch.
    Ok(ProfileListOutcome {
        profiles: out
            .profiles
            .into_iter()
            .map(|p| {
                let stored = secrets::has_stored(&p.id);
                ProfileView::new(p, stored)
            })
            .collect(),
        warning: out.warning,
    })
}

// ------------------------------------------------------------------ session
//
// The open tabs, remembered across restarts. Rust owns the file and nothing
// else: what a tab *is* stays the frontend's business.

#[tauri::command]
fn load_session(app: tauri::AppHandle) -> Result<workspace::LoadOutcome, String> {
    Ok(workspace::load(&config_dir(&app)?))
}

#[tauri::command]
fn save_session(app: tauri::AppHandle, session: workspace::SessionStore) -> Result<(), String> {
    workspace::save(&config_dir(&app)?, &session)
}

/// The preferences, from the config directory rather than the webview's own
/// storage — see [`prefs`] for the measurement that moved them there.
#[tauri::command]
fn prefs_load(app: tauri::AppHandle) -> Result<prefs::LoadOutcome, String> {
    Ok(prefs::load(&config_dir(&app)?))
}

#[tauri::command]
fn prefs_save(
    app: tauri::AppHandle,
    settings: serde_json::Map<String, serde_json::Value>,
) -> Result<(), String> {
    prefs::save(&config_dir(&app)?, &settings)
}

/// Save a profile, and optionally its password.
///
/// `password` is a three-way instruction, not a value to store blindly:
///   * `Some(p)` with `p` non-empty — remember this password
///   * `Some("")` — forget any stored password
///   * `None` — leave whatever is stored alone (editing a profile without
///     retyping the password)
///
/// # It reaches a live connection too
///
/// Every save but one is followed by a reconnect, which is what used to make a
/// change take effect: the connection dialog reconnects on every OK (Stage 14
/// §8). Attaching a dictionary from the rail's menu is the exception, and must
/// be — a path to a text file is not a reason to drop a connection — so before
/// Stage 30 the dictionary was invisible to the assistant, to the tree's dots
/// and to MCP's `put_notes` until the app was restarted.
///
/// `follow_saved` takes only the labels; the connection parameters stay as the
/// socket was opened. See [`session::ServerConn::follow_saved`].
#[tauri::command]
async fn save_profile(
    app: tauri::AppHandle,
    state: State<'_, AppState>,
    profile: ConnProfile,
    password: Option<String>,
) -> Result<SaveProfileOutcome, String> {
    let dir = config_dir(&app)?;
    let mut existing = profiles::load(&dir).profiles;

    profiles::upsert(&mut existing, profile.clone());
    profiles::save_all(&dir, &existing)?;

    // After the write, so a save that could not be persisted does not relabel
    // a live connection either. Not an error when nothing is open: saving a
    // profile you are not connected to is the ordinary case.
    if let Ok(server) = session::server(&state, &profile.id).await {
        server.follow_saved(&profile);
    }

    let mut password_warning = None;
    let mut password_stored = secrets::has_stored(&profile.id);

    match password {
        Some(p) if p.is_empty() => {
            if let Err(e) = secrets::delete(&profile.id) {
                password_warning = Some(e.to_string());
            }
            password_stored = false;
        }
        Some(p) => {
            let secret = Secret::new(p);
            match secrets::store(&profile.id, &secret) {
                Ok(()) => password_stored = true,
                Err(e) => {
                    password_warning = Some(e.to_string());
                    password_stored = false;
                }
            }
        }
        None => {}
    }

    Ok(SaveProfileOutcome {
        profile: ProfileView::new(profile, password_stored),
        password_warning,
        password_stored,
    })
}

/// Put the saved profiles in the order the rail shows them.
///
/// It reloads the file rather than ordering whatever the caller sent, so a
/// connection saved since the rail was drawn is still there afterwards — see
/// `profiles::reorder`.
#[tauri::command]
fn reorder_profiles(app: tauri::AppHandle, ids: Vec<String>) -> Result<(), String> {
    let dir = config_dir(&app)?;
    let ordered = profiles::reorder(profiles::load(&dir).profiles, &ids);
    profiles::save_all(&dir, &ordered)
}

/// Delete a profile **and its stored password**. An orphaned secret outlives
/// the thing that explained what it was for, so a failure to remove it is
/// reported rather than swallowed.
#[tauri::command]
fn delete_profile(app: tauri::AppHandle, id: String) -> Result<Option<String>, String> {
    let dir = config_dir(&app)?;
    let mut existing = profiles::load(&dir).profiles;
    existing.retain(|p| p.id != id);
    profiles::save_all(&dir, &existing)?;
    Ok(secrets::delete(&id).err().map(|e| e.to_string()))
}

// ------------------------------------------------------------------ connections

/// Open a connection. Ad hoc or from a saved profile — identical either way;
/// persistence is Phase 2's concern, not this command's.
#[tauri::command]
async fn connect(
    state: State<'_, AppState>,
    profile: ConnProfile,
    password: String,
) -> Result<ConnInfo, String> {
    session::connect(&state, profile, password).await
}

/// Connect using a profile's remembered password.
///
/// Errors when nothing is stored: the caller then prompts, which is also the
/// path taken on a machine with no credential store at all.
#[tauri::command]
async fn connect_saved(
    state: State<'_, AppState>,
    app: tauri::AppHandle,
    id: String,
) -> Result<ConnInfo, String> {
    let dir = config_dir(&app)?;
    let profile = profiles::load(&dir)
        .profiles
        .into_iter()
        .find(|p| p.id == id)
        .ok_or_else(|| "No saved connection with that id.".to_string())?;

    // A connection that needs no secret has none to load. An Elasticsearch
    // cluster with no authentication is the ordinary case of this, and before
    // `needs_secret` existed it was asked for a password it does not have —
    // every time, forever, with no way to make it stop.
    if !profile.needs_secret() {
        return session::connect(&state, profile, String::new()).await;
    }

    let secret = secrets::load(&id)
        .map_err(|e| e.to_string())?
        .ok_or_else(|| "No password is stored for this connection.".to_string())?;

    session::connect(&state, profile, secret.expose().to_string()).await
}

#[tauri::command]
async fn disconnect(state: State<'_, AppState>, connection_id: String) -> Result<(), String> {
    session::disconnect(&state, &connection_id).await
}

#[tauri::command]
async fn list_connections(state: State<'_, AppState>) -> Result<Vec<ConnectionStatus>, String> {
    Ok(session::list_connections(&state).await)
}

// ---------------------------------------------------------------- tab lifecycle

/// Attach a tab to a connection. A tab is bound for life, so nothing it runs
/// can reach a different server.
#[tauri::command]
async fn open_tab(
    state: State<'_, AppState>,
    connection_id: String,
    tab_id: String,
) -> Result<(), String> {
    session::open_tab(&state, &connection_id, &tab_id).await
}

#[tauri::command]
async fn close_tab(state: State<'_, AppState>, tab_id: String) -> Result<(), String> {
    session::close_tab(&state, &tab_id).await
}

// ----------------------------------------------------------------------- per tab

#[tauri::command]
async fn use_database(
    state: State<'_, AppState>,
    tab_id: String,
    db: String,
) -> Result<(), String> {
    session::use_database(&state, &tab_id, &db).await
}

#[tauri::command]
async fn diagnose_statement(
    state: State<'_, AppState>,
    tab_id: String,
    sql: String,
    timeout_secs: Option<u64>,
) -> Result<crate::diagnose::StatementDiagnosis, String> {
    let tab = session::tab(&state, &tab_id).await?;
    // Gated on the capability rather than on the engine's name, like every
    // other feature that one engine has and another does not.
    if !tab.server.capabilities.diagnose {
        return Err(format!(
            "{} cannot diagnose a statement: it has no plan to show and no session counters to \
             read.",
            tab.server.capabilities.engine
        ));
    }
    let engine = &tab.server.engine;
    engine.diagnose(&state, &tab_id, &sql, timeout_secs).await
}

#[tauri::command]
async fn tab_status(state: State<'_, AppState>, tab_id: String) -> Result<TabStatus, String> {
    session::tab_status(&state, &tab_id).await
}

#[tauri::command]
async fn run_script(
    app: tauri::AppHandle,
    state: State<'_, AppState>,
    tab_id: String,
    sql: String,
    auto_limit: bool,
    timeout_secs: Option<u64>,
) -> Result<ScriptResult, String> {
    let result = exec::run_script(&state, &tab_id, &sql, auto_limit, timeout_secs).await?;
    if let Ok(dir) = config_dir(&app) {
        remember(&dir, &state, &tab_id, &result).await;
    }
    Ok(result)
}

/// Write what just ran into the history file.
///
/// **Recorded here rather than inside `exec::run_script`** so that execution
/// owns no opinion about a config directory, and so that a history failure
/// cannot fail a query. Everything is best-effort and silent: the worst case is
/// a statement missing from a list, and interrupting someone's work to say so
/// would be a far worse trade.
///
/// Recorded from Rust rather than from the frontend because this is the single
/// point every execution passes through. The `sql` stored is what the user
/// wrote, never `effective_sql` — an auto-LIMIT we added is ours, and handing
/// it back later as though they had typed it would be a small lie that
/// compounds every time the statement is re-run.
/// Takes a directory rather than an `AppHandle` so the live suite can drive it
/// against a real database — the Tauri layer is the one place a test cannot go,
/// and "does running a script actually record it" is the question that matters.
pub async fn remember(
    dir: &std::path::Path,
    state: &AppState,
    tab_id: &str,
    result: &ScriptResult,
) {
    let Ok(tab) = session::tab(state, tab_id).await else {
        return;
    };
    let connection_id = tab.server.id().to_string();
    let database = tab.current_db.lock().await.clone();

    let at = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0);

    let proposals = state.proposals.lock().await;
    let entries: Vec<history::Entry> = result
        .statements
        .iter()
        .map(|s| {
            let (status, rows, error) = match &s.outcome {
                exec::Outcome::Rows { rows, .. } => ("ok", Some(rows.len() as u64), None),
                exec::Outcome::Affected { rows } => ("ok", Some(*rows), None),
                exec::Outcome::Error { message } => ("error", None, Some(message.clone())),
            };
            history::Entry {
                at,
                connection_id: connection_id.clone(),
                source: source_of(&proposals, &s.sql),
                database: database.clone(),
                sql: s.sql.clone(),
                kind: serde_json::to_value(s.kind)
                    .ok()
                    .and_then(|v| v.as_str().map(str::to_owned))
                    .unwrap_or_else(|| "other".into()),
                status: status.into(),
                rows,
                elapsed_ms: s.elapsed_ms,
                error,
            }
        })
        .collect();

    drop(proposals);
    let _ = history::record(dir, &entries);
}

/// Whose statement is this?
///
/// Exact text only. If you edited what the assistant offered before running it,
/// it is yours — which is both the honest answer and the one that needs no
/// fuzzy matching to reach.
fn source_of(proposals: &assistant::Proposals, sql: &str) -> String {
    if proposals.contains(sql) {
        "assistant".into()
    } else {
        "user".into()
    }
}

// ----------------------------------------------------------------- assistant
//
// An assistant that writes SQL for the user to read. It has no tools and no
// connection: see `assistant.rs` for why that is the design rather than a
// limitation.

#[derive(serde::Serialize)]
#[serde(rename_all = "camelCase")]
struct AssistantStatus {
    /// True when this provider has a key stored. The key never comes back out.
    has_key: bool,
    /// True when it can actually be used — a local model needs no key.
    ready: bool,
    /// True when nothing leaves the machine, which is worth saying out loud.
    local: bool,
}

#[tauri::command]
fn assistant_status(provider: assistant::Provider, base_url: String) -> AssistantStatus {
    let has_key = secrets::has_stored(provider.key_id());
    let local = provider == assistant::Provider::OpenAiCompatible && assistant::is_local(&base_url);
    AssistantStatus {
        has_key,
        ready: has_key || !provider.requires_key(&base_url),
        local,
    }
}

/// Store or forget a provider's API key. `None` (or empty) forgets it.
///
/// Same three-way shape and the same store as a database password: the OS
/// credential store, never a config file. Keyed per provider, so configuring a
/// local model does not throw away a cloud key.
#[tauri::command]
fn assistant_set_key(provider: assistant::Provider, key: Option<String>) -> Result<bool, String> {
    match key.map(|k| k.trim().to_string()) {
        Some(k) if !k.is_empty() => {
            secrets::store(provider.key_id(), &secrets::Secret::new(k)).map_err(|e| e.0)?;
            Ok(true)
        }
        _ => {
            secrets::delete(provider.key_id()).map_err(|e| e.0)?;
            Ok(false)
        }
    }
}

/// Remember that the assistant proposed this SQL.
///
/// Called when the user accepts a block into the editor — not when the model
/// writes one. A statement the assistant offered and you never used is not part
/// of your history, and should not be recorded as though it were.
#[tauri::command]
async fn remember_proposal(state: State<'_, AppState>, sql: String) -> Result<(), String> {
    state.proposals.lock().await.remember(&sql);
    Ok(())
}

/// Everything one prompt is built from besides the schema itself.
struct Ask<'a> {
    connection_id: &'a Option<String>,
    db: &'a Option<String>,
    /// The signals that move between one question and the next, or `None` to
    /// rank on the standing ones alone.
    ///
    /// **One `Option` for all three, on purpose.** A kept CLI session is
    /// primed with the system prompt once and reused only while it stays
    /// byte-identical (`agentcli::run_session`), so anything that moves
    /// restarts the process — measured at 5.3-11.7s against 1.85-2.66s a turn.
    /// Gating the question and leaving history in looked right and was not:
    /// running a query mid-conversation would have rebuilt the order and
    /// restarted the CLI, for a reason nobody could have guessed from the
    /// outside. So the rule is in the type, and `None` turns off every part of
    /// it at once. Stage 30 §4.3 and §6.3.
    moving: Option<Moving<'a>>,
    /// Characters of columns this prompt may carry.
    budget: usize,
}

/// The ranking signals that are different on every turn.
struct Moving<'a> {
    /// The conversation. Every user turn, not only the last: "and now add the
    /// publisher" names nothing on its own, while a conversation about one
    /// domain accumulates the vocabulary that finds its tables.
    messages: &'a [assistant::ChatMessage],
    /// The SQL in the editor. **Ranks only, and never reaches the prompt** —
    /// see `relevance`'s header. The chat's standing promise is that table and
    /// column names are sent and row data never is, and a literal in somebody's
    /// buffer is neither.
    editor: Option<&'a str>,
}

/// A built prompt, and what it could not carry.
struct Prompt {
    system: String,
    /// Tables sent by name alone because the budget ran out, most relevant
    /// first — for telling the person, who is the one who can do something
    /// about it. Stage 30 §4.6.
    elided: Vec<String>,
    /// How many tables were described in full.
    described: usize,
}

/// The system prompt for one question: the rules, plus this connection's shape.
///
/// Extracted when the CLI providers arrived (Stage 20). Both paths need exactly
/// the same prompt, and a second copy of the schema-rendering rules is a second
/// place for them to drift.
///
/// # Which tables get their columns
///
/// Every column of every table is already in memory — `schema::warm` reads
/// them in one query on an engine that can. What a prompt cannot do is carry
/// them all in every request, so [`relevance::order`] ranks them against the
/// question, the editor, the dictionary and recent history, and the renderer
/// spends `budget` down that order. Before Stage 30 this passed
/// `schema::TABLE_DETAIL_BUDGET` — 60, alphabetically — and the field report
/// is what that looks like from outside: four of the five tables the question
/// needed were past the letter C.
async fn assistant_system(
    app: &tauri::AppHandle,
    state: &State<'_, AppState>,
    ask: Ask<'_>,
) -> Prompt {
    // Schema, when there is a live connection to take it from. Names and types
    // only — `render_schema` cannot see row data, by construction.
    let mut caps: Option<crate::engine::Capabilities> = None;
    // Whether the schema block below carries the user's own notes. Decides one
    // paragraph of the prompt, which is what tells the model whose the `--`
    // comments are and that they outrank a guess at a name.
    let mut has_dictionary = false;
    let mut elided: Vec<String> = Vec::new();
    let mut described = 0usize;
    let Ask {
        connection_id,
        db,
        moving,
        budget,
    } = ask;
    let (server_version, schema_text) = match connection_id {
        Some(id) => match session::server(state, id).await {
            Ok(server) => {
                // The prompt needs a word, not an `Option`: "unknown" is
                // what the no-connection arms below already say.
                let version = server
                    .server_version
                    .clone()
                    .unwrap_or_else(|| "unknown".to_string());
                caps = Some(server.capabilities.clone());

                // An engine with no namespaces — a local Elasticsearch cluster
                // has no catalogs — describes itself under the empty one. For
                // MySQL an empty schema name simply matches nothing, which is
                // the right answer when no database has been chosen.
                let ns = db.as_deref().unwrap_or("");

                // Load the shape *before* rendering it. The cache used to be
                // whatever the user had happened to expand in the tree, so the
                // model was handed "columns not loaded" and invented the rest.
                // A failure here is not fatal: an unreachable server should
                // produce a thinner prompt, not a refused question.
                let warmed = schema::warm(state, id, ns, schema::TABLE_DETAIL_BUDGET)
                    .await
                    .unwrap_or_default();

                // The user's dictionary, when this connection has one.
                //
                // **Never fatal.** A dictionary that cannot be read is a
                // thinner prompt, exactly as an unreachable server is — and
                // the chat header is where the person is told, rather than
                // having a question refused because of a typo in a file.
                let profile = server.profile();
                let dictionary = profile
                    .dictionary
                    .as_deref()
                    .filter(|p| !p.trim().is_empty())
                    .and_then(|path| {
                        crate::dictionary::load_cached(std::path::Path::new(path))
                            .map_err(|e| logbook::warn("dictionary", e))
                            .ok()
                    })
                    .map(|loaded| loaded.dictionary)
                    .filter(|d| !d.is_empty());
                has_dictionary = dictionary.is_some();

                // What the user asked, for the ranking.
                let question: Option<String> = moving.as_ref().map(|m| {
                    m.messages
                        .iter()
                        .filter(|m| m.role == "user")
                        .map(|m| m.content.as_str())
                        .collect::<Vec<_>>()
                        .join(" ")
                });

                // SQL lately run on *this* connection, newest first. Capped
                // because the file keeps 5,000 entries and the signal is the
                // recent ones; the whole point is what you have been working
                // on. Read only on a path whose prompt may move: it changes
                // every time anything is run, which is exactly what a kept CLI
                // session must not see.
                let recent: Vec<String> = match (moving.as_ref(), config_dir(app)) {
                    (Some(_), Ok(dir)) => {
                        let mut mine: Vec<history::Entry> = history::load(&dir)
                            .into_iter()
                            .filter(|e| &e.connection_id == id)
                            .collect();
                        mine.sort_by(|a, b| b.at.cmp(&a.at));
                        mine.into_iter().take(200).map(|e| e.sql).collect()
                    }
                    _ => Vec::new(),
                };

                let cache = server.schema_cache.lock().await;
                let text = cache.get(ns).map(|s| {
                    let started = std::time::Instant::now();
                    let signals = crate::relevance::Signals {
                        question: question.as_deref(),
                        editor: moving.as_ref().and_then(|m| m.editor),
                        history: &recent,
                        dictionary: dictionary.as_ref(),
                    };
                    let order = crate::relevance::order(ns, s, &signals);
                    let out = assistant::render_schema(ns, s, &order, budget, dictionary.as_ref());
                    let took = started.elapsed();

                    // **One line per question, so the ranking can be measured
                    // against a real schema.** Everything about it was fitted
                    // to a synthetic 400-table fixture, because that is what
                    // there was; whether the right tables reach the model for
                    // the questions somebody actually asks is a thing only
                    // their server can say. `report` already copies the log
                    // out, so this needs no new surface — and it carries the
                    // ranking's *words* rather than the question, which is
                    // both the more diagnostic half and the smaller one. See
                    // `assistant::ranked_note`.
                    let asked = question
                        .as_deref()
                        .map(crate::relevance::words)
                        .unwrap_or_default();
                    let (landed, missed) = crate::relevance::recognised(s, &asked);
                    logbook::info(
                        "assistant",
                        assistant::ranked_note(ns, &landed, missed, &order, &out, took),
                    );

                    elided = out.elided;
                    described =
                        s.tables.as_deref().unwrap_or_default().len() - elided.len() - out.unloaded;
                    // Say so when the warm-up could not describe every table.
                    // Silently truncating is how a model ends up confidently
                    // sure a table has no columns. Distinct from the budget:
                    // this is "nothing has read them", which the user fixes by
                    // opening the tree rather than by asking a narrower
                    // question.
                    if warmed.tables > warmed.detailed {
                        format!(
                            "{}\n(Columns were loaded for {} of {} tables; ask the \
                             user to open the others in the tree if you need them.)\n",
                            out.text, warmed.detailed, warmed.tables
                        )
                    } else {
                        out.text
                    }
                });
                (version, text)
            }
            Err(_) => ("unknown".to_string(), None),
        },
        None => ("unknown".to_string(), None),
    };

    Prompt {
        system: assistant::system_prompt(
            &server_version,
            schema_text.as_deref(),
            caps.as_ref(),
            has_dictionary,
        ),
        elided,
        described,
    }
}

/// Stream one reply.
///
/// Errors after the request has started are sent **as events**, not returned:
/// by then there may be half an answer on screen, and throwing it away to show
/// an error loses the more useful half.
// Eight parameters, and each is load-bearing: where to send the request, which
// model, the schema context, the conversation and the channel to stream back.
// Bundling them into a struct would only move the list.
#[allow(clippy::too_many_arguments)]
#[tauri::command]
async fn assistant_send(
    app: tauri::AppHandle,
    state: State<'_, AppState>,
    provider: assistant::Provider,
    base_url: String,
    model: String,
    connection_id: Option<String>,
    db: Option<String>,
    messages: Vec<assistant::ChatMessage>,
    // The SQL in the editor, for ranking the schema. Never sent anywhere.
    editor: Option<String>,
    on_event: tauri::ipc::Channel<assistant::StreamEvent>,
) -> Result<(), String> {
    if model.trim().is_empty() {
        return Err("No model is set. Choose one in Settings.".into());
    }
    let key = secrets::load(provider.key_id()).map_err(|e| e.0)?;
    if key.is_none() && provider.requires_key(&base_url) {
        return Err("No API key is set. Add one in Settings to use the assistant.".into());
    }

    let prompt = assistant_system(
        &app,
        &state,
        Ask {
            connection_id: &connection_id,
            db: &db,
            moving: Some(Moving {
                messages: &messages,
                editor: editor.as_deref(),
            }),
            budget: assistant::SCHEMA_BUDGET_CHARS,
        },
    )
    .await;
    // Before the request, so it is on screen while the answer is being
    // written rather than after it has been read.
    let _ = on_event.send(assistant::StreamEvent::Context {
        described: prompt.described,
        elided: prompt.elided.clone(),
    });
    let body = assistant::request(provider, &model, &prompt.system, &messages);

    // Auth differs by provider, and a local server usually wants none at all —
    // so the header is attached only when there is a key to attach.
    let mut request = reqwest::Client::new()
        .post(provider.endpoint(&base_url))
        .header("content-type", "application/json");
    if let Some(key) = &key {
        request = match provider {
            assistant::Provider::Anthropic => request
                .header("x-api-key", key.expose())
                .header("anthropic-version", assistant::API_VERSION),
            assistant::Provider::OpenAiCompatible => {
                request.header("authorization", format!("Bearer {}", key.expose()))
            }
        };
    }

    let response = request
        .json(&body)
        .send()
        .await
        .map_err(|e| format!("Could not reach {}: {e}", base_url.trim()))?;

    let status = response.status().as_u16();
    if !response.status().is_success() {
        let text = response.text().await.unwrap_or_default();
        // Returned rather than sent as an event: nothing has been shown yet.
        return Err(assistant::http_error(status, &text));
    }

    let mut response = response;
    let mut decoder = assistant::SseDecoder::new(provider);
    loop {
        match response.chunk().await {
            Ok(Some(bytes)) => {
                // Lossy on purpose: a multi-byte character split across chunks
                // must not abort a reply. The decoder buffers whole events, so
                // the only cost is a replacement char in the rare split case.
                let chunk = String::from_utf8_lossy(&bytes);
                for event in decoder.push(&chunk) {
                    let _ = on_event.send(event);
                }
            }
            Ok(None) => break,
            Err(e) => {
                let _ = on_event.send(assistant::StreamEvent::Failed {
                    message: format!("The reply was cut off: {e}"),
                });
                return Ok(());
            }
        }
    }
    Ok(())
}

/// Is this CLI installed and signed in? Costs nothing — see `agentcli::probe`.
#[tauri::command]
async fn assistant_cli_probe(recipe: agentcli::Recipe) -> agentcli::Status {
    agentcli::probe(recipe).await
}

/// Stream one reply out of a CLI.
///
/// `request_id` is the caller's handle for stopping it. The HTTP path needs no
/// such thing — dropping the request ends it — but a child process keeps
/// talking to a server, and spending the person's quota, until it is killed.
#[tauri::command]
async fn assistant_cli_send(
    app: tauri::AppHandle,
    state: State<'_, AppState>,
    recipe: agentcli::Recipe,
    request_id: String,
    connection_id: Option<String>,
    db: Option<String>,
    messages: Vec<assistant::ChatMessage>,
    // The SQL in the editor, for ranking the schema. Never sent anywhere.
    editor: Option<String>,
    on_event: tauri::ipc::Channel<assistant::StreamEvent>,
) -> Result<(), String> {
    // **A kept session is primed once.** `run_session` reuses its process only
    // while the system prompt is byte-identical, so a prompt that moved with
    // the question — or with the editor's text, which moves on every keystroke
    // — would restart the CLI every turn: 5.3-11.7s against 1.85-2.66s. That
    // path ranks on the standing signals and gets a budget big enough not to
    // miss the question. Stage 30 §4.3.
    let kept_session = recipe.session_args().is_some();
    let prompt = assistant_system(
        &app,
        &state,
        Ask {
            connection_id: &connection_id,
            db: &db,
            moving: if kept_session {
                None
            } else {
                Some(Moving {
                    messages: &messages,
                    editor: editor.as_deref(),
                })
            },
            budget: if kept_session {
                assistant::SCHEMA_BUDGET_SESSION_CHARS
            } else {
                assistant::SCHEMA_BUDGET_CHARS
            },
        },
    )
    .await;
    let system = prompt.system;
    let _ = on_event.send(assistant::StreamEvent::Context {
        described: prompt.described,
        elided: prompt.elided,
    });

    let cancel = std::sync::Arc::new(session::CliCancel::default());
    state
        .cli_asks
        .lock()
        .await
        .insert(request_id.clone(), cancel.clone());

    // A kept session where the CLI supports one — measured at 1.85-2.66s a
    // turn against 5.3-11.7s for a fresh process — and one process per message
    // where it does not.
    let kept = agentcli::run_session(&state, recipe, &system, &messages, &cancel, |event| {
        let _ = on_event.send(event);
    })
    .await;
    let result = match kept {
        Ok(true) => Ok(()),
        Ok(false) => {
            agentcli::run(recipe, &system, &messages, &cancel, |event| {
                let _ = on_event.send(event);
            })
            .await
        }
        Err(e) => Err(e),
    };

    // Removed however it ended, including the error paths: an entry left behind
    // is a cancel that silently does nothing next time the id is reused.
    state.cli_asks.lock().await.remove(&request_id);
    result
}

/// Stop a CLI reply, killing the process behind it.
#[tauri::command]
async fn assistant_cli_cancel(
    state: State<'_, AppState>,
    request_id: String,
) -> Result<(), String> {
    if let Some(cancel) = state.cli_asks.lock().await.get(&request_id) {
        cancel.ask();
    }
    Ok(())
}

// ------------------------------------------------------- the schema export

/// Everything in a database that an export can select, for the dialog's tree.
///
/// One command rather than five, because the dialog opens a database and wants
/// all of it at once — five round trips to draw one node would show the
/// groups filling in one after another.
#[derive(serde::Serialize)]
#[serde(rename_all = "camelCase")]
struct ExportCatalogue {
    tables: Vec<ExportTable>,
    views: Vec<String>,
    routines: Vec<schema::RoutineRef>,
    triggers: Vec<schema::TriggerRef>,
    events: Vec<schema::EventRef>,
}

#[derive(serde::Serialize)]
#[serde(rename_all = "camelCase")]
struct ExportTable {
    name: String,
    /// `information_schema`'s estimate, which for InnoDB comes from sampling
    /// index pages. Measured about 1% low on a million rows (§9.6) — good
    /// enough for a sentence, and labelled `~` wherever it is shown.
    estimated_rows: i64,
}

#[tauri::command]
async fn export_catalogue(
    state: State<'_, AppState>,
    connection_id: String,
    db: String,
) -> Result<ExportCatalogue, String> {
    let tables = schema::export_tables(&state, &connection_id, &db).await?;
    Ok(ExportCatalogue {
        tables: tables
            .into_iter()
            .map(|(name, estimated_rows)| ExportTable {
                name,
                estimated_rows,
            })
            .collect(),
        views: schema::export_views(&state, &connection_id, &db).await?,
        routines: schema::list_routines(&state, &connection_id, &db).await?,
        triggers: schema::triggers(&state, &connection_id, &db).await?,
        events: schema::events(&state, &connection_id, &db).await?,
    })
}

/// Where an export would go, and what it would land on top of.
#[derive(serde::Serialize)]
#[serde(rename_all = "camelCase")]
struct ExportDestination {
    /// Handed straight back to `export_schema`. The webview never builds one
    /// of these itself — it only carries this one between the two calls.
    path: String,
    /// File names in `path` this export would overwrite. Always empty for a
    /// single file: the save dialog has already asked (§5).
    existing: Vec<String>,
}

/// Ask where the export should go, **before** it runs.
///
/// Split from `export_schema` so the overwrite confirmation can be ours —
/// `choose()`, like every other question in the app — rather than a native
/// message box the UI tests cannot reach. The split pays twice: the job strip
/// now goes up *after* a destination is settled, where it used to say
/// "Exporting schema" over a file dialog nobody had answered yet, with a Stop
/// that stopped nothing.
///
/// `None` means the dialog was dismissed.
#[tauri::command]
async fn export_destination(
    state: State<'_, AppState>,
    app: tauri::AppHandle,
    connection_id: String,
    picks: Vec<dumprun::DbPick>,
    layout: dumprun::Layout,
    suggested_name: String,
) -> Result<Option<ExportDestination>, String> {
    // Before the file dialog, not after it: being refused the feature having
    // just named a file is a worse way to learn the engine cannot do it.
    let server = session::server(&state, &connection_id).await?;
    if !server.capabilities.schema_export {
        return Err(format!(
            "{} has no schema to write out as a script.",
            server.capabilities.engine
        ));
    }
    if picks.is_empty() {
        return Err("Nothing was selected.".into());
    }

    let (path, existing) = match layout {
        dumprun::Layout::SingleFile => {
            match pick_export_path(&app, &suggested_name, "SQL script", &["sql"]).await? {
                Some(p) => (p, Vec::new()),
                None => return Ok(None),
            }
        }
        dumprun::Layout::FilePerDatabase => match pick_folder(&app).await? {
            Some(p) => {
                let existing = dumprun::existing(&p, &picks);
                (p, existing)
            }
            None => return Ok(None),
        },
    };

    Ok(Some(ExportDestination {
        path: path.to_string_lossy().into_owned(),
        existing,
    }))
}

/// Write the selected schema out, to a destination already chosen by
/// `export_destination`.
#[tauri::command]
async fn export_schema(
    state: State<'_, AppState>,
    connection_id: String,
    request_id: String,
    picks: Vec<dumprun::DbPick>,
    options: dump::DumpOptions,
    layout: dumprun::Layout,
    target: String,
    on_progress: tauri::ipc::Channel<dumprun::Progress>,
) -> Result<dumprun::DumpOutcome, String> {
    let server = session::server(&state, &connection_id).await?;
    if !server.capabilities.schema_export {
        return Err(format!(
            "{} has no schema to write out as a script.",
            server.capabilities.engine
        ));
    }
    if picks.is_empty() {
        return Err("Nothing was selected.".into());
    }
    let target = std::path::PathBuf::from(target);

    let cancel = std::sync::Arc::new(session::CliCancel::default());
    state
        .exports
        .lock()
        .await
        .insert(request_id.clone(), cancel.clone());

    // Its own connection, held for the whole run — the snapshot spans every
    // table, and a tab's connection would freeze somebody's editor. See
    // `dumprun`.
    let mut conn = server.open_private().await?;
    let job = dumprun::Job {
        picks: &picks,
        options,
        layout,
        target,
    };
    let watching = cancel.clone();
    let outcome = dumprun::run(
        &mut conn,
        &job,
        |p| {
            // A closed channel means the window went away mid-export, which
            // is not a reason to fail the write that is already on disk.
            let _ = on_progress.send(p);
        },
        || watching.was_asked(),
    )
    .await;

    state.exports.lock().await.remove(&request_id);
    outcome
}

#[tauri::command]
async fn export_schema_cancel(
    state: State<'_, AppState>,
    request_id: String,
) -> Result<(), String> {
    if let Some(cancel) = state.exports.lock().await.get(&request_id) {
        cancel.ask();
    }
    Ok(())
}

// ------------------------------------------------- running a folder of scripts

/// Ask what running a folder would do, without running any of it.
///
/// The dialog's preview and its write confirmation are both this answer
/// (§4.1), and the runner will use the same plan — so a confirmation cannot
/// describe a different run from the one that happens.
///
/// On a blocking pool because it reads every file in the folder. The editor's
/// own `read_file` is a synchronous command and gets away with it for one file
/// at a time; two hundred of them would hold the UI thread for as long as the
/// disk takes.
#[tauri::command]
async fn sqlfiles_scan(
    state: State<'_, AppState>,
    connection_id: String,
    dir: String,
    recursive: bool,
) -> Result<sqlfiles::Scan, String> {
    // Before the folder is read, so an engine that cannot do this says so
    // rather than producing a plan nobody can run.
    let server = session::server(&state, &connection_id).await?;
    if !server.capabilities.script_files {
        return Err(format!(
            "{} cannot run a folder of SQL scripts.",
            server.capabilities.engine
        ));
    }
    tauri::async_runtime::spawn_blocking(move || {
        sqlfiles::read_and_scan(std::path::Path::new(&dir), recursive)
    })
    .await
    .map_err(|e| format!("The folder scan did not finish: {e}"))?
}

/// Run the plan the dialog showed.
///
/// **The plan is passed back in**, not recomputed: §4.1's confirmation named
/// statements out of a `Scan`, and the run uses that same one, so there is no
/// way for the two to describe different work. A file edited between the scan
/// and the run is caught by the runner, which re-reads it and finds the offsets
/// no longer fit.
#[tauri::command]
async fn sqlfiles_run(
    state: State<'_, AppState>,
    connection_id: String,
    request_id: String,
    scan: sqlfiles::Scan,
    source: String,
    dest: String,
    database: Option<String>,
    csv: export::CsvOptions,
    on_progress: tauri::ipc::Channel<sqlfilesrun::Progress>,
) -> Result<sqlfilesrun::RunOutcome, String> {
    let server = session::server(&state, &connection_id).await?;
    if !server.capabilities.script_files {
        return Err(format!(
            "{} cannot run a folder of SQL scripts.",
            server.capabilities.engine
        ));
    }
    if scan.runnable_files == 0 {
        return Err("Nothing in that folder can be run.".into());
    }

    let cancel = std::sync::Arc::new(session::CliCancel::default());
    state
        .script_runs
        .lock()
        .await
        .insert(request_id.clone(), cancel.clone());

    // Its own connection for the whole run — the reason "the app stays usable"
    // is a guarantee rather than a hope (§3.2), and the same argument
    // `dumprun` makes.
    let mut conn = server.open_private().await?;
    let job = sqlfilesrun::Job {
        scan: &scan,
        source: std::path::PathBuf::from(source),
        dest: std::path::PathBuf::from(dest),
        database,
        csv,
        caps: &server.capabilities,
    };
    let watching = cancel.clone();
    let outcome = sqlfilesrun::run(
        &mut conn,
        &job,
        |p| {
            // A closed channel means the window went away mid-run, which is
            // not a reason to fail the CSVs already on disk.
            let _ = on_progress.send(p);
        },
        || watching.was_asked(),
    )
    .await;

    state.script_runs.lock().await.remove(&request_id);
    outcome
}

#[tauri::command]
async fn sqlfiles_run_cancel(state: State<'_, AppState>, request_id: String) -> Result<(), String> {
    if let Some(cancel) = state.script_runs.lock().await.get(&request_id) {
        cancel.ask();
    }
    Ok(())
}

// ----------------------------------------------------------- the dictionary
//
// Stage 25 slice 4. The file opens as an ordinary file-backed tab — same
// `OpenedFile`, so Ctrl+S, the modification-time guard, the line endings and
// the BOM are the ones `files.rs` already has — and everything specific to a
// dictionary is in the three commands below.

/// What a dictionary says, and what is wrong with it.
///
/// Answered for the **buffer**, not the file, so the tab's lint and its header
/// band describe what is on screen rather than what was last saved.
#[derive(Debug, Clone, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DictionaryCheck {
    /// Parse errors, as the editor's own diagnostics: byte offsets, exactly
    /// like `lint_sql`'s, so the frontend converts them the one way it knows.
    pub diagnostics: Vec<lint::Diagnostic>,
    pub counts: dictionary::Counts,
    /// Notes with nothing to attach to. Empty while the schema is unknown —
    /// "not loaded" is not "not there".
    pub unmatched: Vec<dictionary::Unmatched>,
    /// Said when the file announces a version this build does not know.
    pub warning: Option<String>,
}

/// Open the dictionary this connection is bound to.
#[tauri::command]
async fn dictionary_open(
    state: State<'_, AppState>,
    connection_id: String,
) -> Result<OpenedFile, String> {
    let server = session::server(&state, &connection_id).await?;
    let profile = server.profile();
    let path = profile
        .dictionary
        .as_deref()
        .map(str::trim)
        .filter(|p| !p.is_empty())
        .ok_or_else(|| {
            format!(
                "“{}” has no dictionary yet. Choose a file, or create one from this database.",
                profile.name
            )
        })?;
    files::read_file(std::path::Path::new(path))
}

/// Write a starter dictionary for one database, then open it.
///
/// **Generated, not blank.** Every real table arrives as a commented-out
/// section with its name spelled correctly, so the work is filling blanks
/// rather than typing three hundred headers — and a typo'd table name cannot
/// be the first thing that happens. Stage 25 §4.
///
/// Refuses to overwrite: a dictionary is somebody's writing, and "create"
/// landing on an existing one would be the worst possible moment to be
/// casual.
#[tauri::command]
async fn dictionary_create(
    state: State<'_, AppState>,
    connection_id: String,
    path: String,
    database: String,
) -> Result<OpenedFile, String> {
    let target = std::path::PathBuf::from(&path);
    if target.exists() {
        return Err(format!(
            "{} already exists. Choose it instead of creating it.",
            target.display()
        ));
    }
    let tables: Vec<String> = schema::list_tables(&state, &connection_id, &database)
        .await
        .unwrap_or_default()
        .into_iter()
        .map(|t| t.name)
        .collect();

    files::write_atomic(&target, dictionary::starter(&database, &tables).as_bytes())
        .map_err(|e| format!("Could not write {}: {e}", target.display()))?;
    dictionary::forget();
    files::read_file(&target)
}

/// Which tables and columns this connection's dictionary describes.
///
/// **For the tree's dots.** Answered from the file on disk rather than from an
/// open buffer: the dots say what the assistant will actually be told, and an
/// unsaved edit is not that yet.
///
/// One call for a whole database, not one per row — the tree builds hundreds
/// of nodes and a round trip each would be hundreds.
#[derive(Debug, Clone, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DictionaryMarks {
    /// Lower-cased table name → the lower-cased columns it describes. Folded
    /// here because the tree compares against whatever case the server
    /// reported (Stage 25 §3.5).
    pub tables: std::collections::BTreeMap<String, Vec<String>>,
    /// Notes with nothing to attach to, for the one warning worth showing in
    /// the tree.
    pub unmatched: Vec<dictionary::Unmatched>,
}

/// Everything the performance panel needs for one connection.
#[derive(serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct WorkloadPanel {
    /// `None` when the engine has no workload counters to read.
    pub report: Option<workload::Report>,
    pub diagnosis: workload::Diagnosis,
    /// How many table names were available to classify against.
    ///
    /// Reported rather than assumed: the view verdict and the loop detector
    /// both need names, and on a connection whose schema cache is cold they
    /// degrade quietly. The panel says so instead.
    pub known_tables: usize,
    /// Databases whose names were warmed for this read.
    pub databases: Vec<String>,
    /// Unix seconds when a baseline was taken for this connection, if one was.
    pub baseline_at: Option<i64>,
    /// `true` when this report is a window rather than the whole lifetime.
    pub windowed: bool,
    /// Digests that were not in the baseline at all, so never ran on this
    /// server before the window opened — the one attribution that survives a
    /// server shared with other traffic.
    pub new_shapes: Vec<String>,
    /// The baseline described a different lifetime: a counter went backwards,
    /// so the server restarted or the table was truncated.
    pub baseline_void: bool,
}

/// Databases that belong to the server rather than to anybody's application.
const SYSTEM_SCHEMAS: &[&str] = &["mysql", "information_schema", "performance_schema", "sys"];

/// Read the server's own workload counters.
///
/// The schema cache is warmed for **only the databases the digests actually
/// mention**, which on the server this was built against is two queries rather
/// than one per schema on the instance. A name is needed to tell a view from a
/// table and to group a loop; nothing else here costs a round trip.
#[tauri::command]
async fn workload_read(
    app: tauri::AppHandle,
    state: State<'_, AppState>,
    connection_id: String,
    // `true` asks for the window since the baseline rather than the whole
    // lifetime of the counters.
    since_baseline: bool,
) -> Result<WorkloadPanel, String> {
    let server = session::server(&state, &connection_id).await?;

    if !server.engine.capabilities().workload_digests {
        return Ok(WorkloadPanel {
            report: None,
            diagnosis: workload::Diagnosis {
                usable: false,
                headline: format!(
                    "{} does not expose its workload as tables.",
                    server.engine.capabilities().engine
                ),
                detail: "This panel reads MySQL's performance_schema digests. The engine on \
                         this connection keeps statistics of its own, but not behind the \
                         endpoint db-query speaks to it through."
                    .into(),
                readings: Default::default(),
            },
            known_tables: 0,
            databases: Vec::new(),
            baseline_at: None,
            windowed: false,
            new_shapes: Vec::new(),
            baseline_void: false,
        });
    }

    let readings = workload::mysql_diagnose(&server).await;
    let diagnosis = workload::diagnose(&readings);
    if !diagnosis.usable {
        return Ok(WorkloadPanel {
            report: None,
            diagnosis,
            known_tables: 0,
            databases: Vec::new(),
            baseline_at: None,
            windowed: false,
            new_shapes: Vec::new(),
            baseline_void: false,
        });
    }

    let rows = server.engine.workload(&server).await?;

    let mut databases: Vec<String> = rows
        .iter()
        .filter_map(|r| r.schema.clone())
        .filter(|d| !SYSTEM_SCHEMAS.contains(&d.to_lowercase().as_str()))
        .collect::<std::collections::BTreeSet<_>>()
        .into_iter()
        .collect();

    // Tolerant on purpose: a database the workload names but this user cannot
    // list costs the names from that one schema, not the whole panel.
    for db in &databases {
        let _ = schema::list_tables(&state, &connection_id, db).await;
    }

    let known = {
        let cache = server.schema_cache.lock().await;
        workload::known_tables(cache.values())
    };

    // The window, if one was asked for and one exists.
    //
    // The databases above are collected from the *whole* reading rather than
    // the window, deliberately: a schema whose only traffic predates the
    // baseline still has to have its table names warmed, or the verdicts for
    // the shapes that did move inside the window lose their view detection.
    let stored = baseline::load(&config_dir(&app)?, &connection_id);
    let baseline_at = stored.as_ref().map(|b| b.taken_at);

    let (rows_shown, new_shapes, baseline_void, windowed) = match (&stored, since_baseline) {
        (Some(base), true) => {
            let delta = baseline::subtract(&rows, base);
            // A void baseline shows the lifetime, because showing nothing
            // would hide a working server behind a stale file.
            let windowed = !delta.reset;
            (delta.rows, delta.new_shapes, delta.reset, windowed)
        }
        _ => (rows, Vec::new(), false, false),
    };

    let report = workload::report(&rows_shown, &known);
    databases.retain(|d| !d.is_empty());

    Ok(WorkloadPanel {
        known_tables: known.len(),
        databases,
        report: Some(report),
        diagnosis,
        baseline_at,
        windowed,
        new_shapes,
        baseline_void,
    })
}

/// Take a reading and keep it, so a later one can be subtracted.
#[tauri::command]
async fn workload_baseline_set(
    app: tauri::AppHandle,
    state: State<'_, AppState>,
    connection_id: String,
) -> Result<i64, String> {
    let server = session::server(&state, &connection_id).await?;
    if !server.engine.capabilities().workload_digests {
        return Err("This engine has no workload counters to baseline.".into());
    }
    let rows = server.engine.workload(&server).await?;
    let base = baseline::Baseline::of(&rows);
    baseline::save(&config_dir(&app)?, &connection_id, &base)?;
    Ok(base.taken_at)
}

#[tauri::command]
fn workload_baseline_clear(app: tauri::AppHandle, connection_id: String) -> Result<(), String> {
    baseline::clear(&config_dir(&app)?, &connection_id)
}

/// The index inventory: what to drop, and what is missing.
#[derive(serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct IndexInventory {
    pub findings: Vec<workload::IndexFinding>,
    /// `false` when the usage read did not answer. The never-read list is then
    /// **absent rather than empty**, which is a different claim.
    pub usage_available: bool,
    /// Why it did not answer. Shown instead of a guess at the cause.
    pub usage_refusal: Option<String>,
    /// How the indexes divide. `None` whenever `usage_available` is false:
    /// absent, rather than a split of three zeroes that would read as "every
    /// index on this server has been read".
    pub usage: Option<workload::IndexUsageSplit>,
    pub indexes_seen: usize,
    pub databases: Vec<String>,
}

/// Read the index inventory.
///
/// A separate command from [`workload_read`] because it costs three more
/// queries and nobody needs them to answer "where is the time going". The
/// panel asks for it when the person asks for it.
///
/// Priced by re-reading the digests: that table is in memory, so a second read
/// is cheap, and a self-contained command beats round-tripping a write-count
/// map back through the frontend to save it.
#[tauri::command]
async fn workload_indexes(
    state: State<'_, AppState>,
    connection_id: String,
    databases: Vec<String>,
) -> Result<IndexInventory, String> {
    let server = session::server(&state, &connection_id).await?;
    if !server.engine.capabilities().workload_digests {
        return Err("This engine has no index statistics to read.".into());
    }

    // The caller passes what the workload named. On a connection whose
    // digests could not be read there is nothing to pass, and the structural
    // half still works — so fall back to the server's own list.
    let mut dbs: Vec<String> = databases
        .into_iter()
        .filter(|d| !SYSTEM_SCHEMAS.contains(&d.to_lowercase().as_str()))
        .collect();
    if dbs.is_empty() {
        dbs = server
            .engine
            .namespaces(&server)
            .await?
            .into_iter()
            .filter(|d| !SYSTEM_SCHEMAS.contains(&d.to_lowercase().as_str()))
            .collect();
    }

    let scan = server.engine.index_scan(&server, &dbs).await?;

    // Unpriced rather than unread if the digests refuse: a finding with no
    // write count is still a finding.
    let writes = match server.engine.workload(&server).await {
        Ok(rows) => {
            let known = {
                let cache = server.schema_cache.lock().await;
                workload::known_tables(cache.values())
            };
            workload::write_pressure(&rows, &known)
        }
        Err(_) => Default::default(),
    };

    let unindexed = workload::unindexed_foreign_keys(&scan.foreign_keys, &scan.indexes);

    Ok(IndexInventory {
        findings: workload::index_findings(&scan.indexes, &scan.uses, &unindexed, &writes),
        usage_available: scan.usage_available,
        usage_refusal: scan.usage_refusal,
        usage: scan
            .usage_available
            .then(|| workload::index_usage_split(&scan.uses)),
        indexes_seen: scan.indexes.len(),
        databases: dbs,
    })
}

#[tauri::command]
async fn dictionary_marks(
    state: State<'_, AppState>,
    connection_id: String,
    database: String,
) -> Result<DictionaryMarks, String> {
    let server = session::server(&state, &connection_id).await?;
    let profile = server.profile();
    let Some(path) = profile
        .dictionary
        .as_deref()
        .map(str::trim)
        .filter(|p| !p.is_empty())
    else {
        return Ok(DictionaryMarks {
            tables: Default::default(),
            unmatched: Vec::new(),
        });
    };
    // A broken file marks nothing rather than failing the tree. The tab is
    // where a parse error is reported, with a squiggle on the line.
    let Ok(loaded) = dictionary::load_cached(std::path::Path::new(path)) else {
        return Ok(DictionaryMarks {
            tables: Default::default(),
            unmatched: Vec::new(),
        });
    };

    let cache = server.schema_cache.lock().await;
    let known = cache.get(&database);
    let names: Vec<String> = known
        .and_then(|s| s.tables.as_deref())
        .unwrap_or_default()
        .iter()
        .map(|t| t.name.clone())
        .collect();

    let mut tables = std::collections::BTreeMap::new();
    for name in &names {
        if let Some(entry) = loaded.dictionary.table(&database, name) {
            tables.insert(
                name.to_lowercase(),
                entry
                    .columns
                    .iter()
                    .filter(|(_, v)| !v.trim().is_empty())
                    .map(|(k, _)| k.clone())
                    .collect(),
            );
        }
    }

    let unmatched = if names.is_empty() {
        Vec::new()
    } else {
        loaded.dictionary.unmatched(&database, &names, |t, c| {
            known.and_then(|s| {
                s.columns
                    .get(t)
                    .map(|cols| cols.iter().any(|x| x.name.eq_ignore_ascii_case(c)))
            })
        })
    };

    Ok(DictionaryMarks { tables, unmatched })
}

/// Pick a `.toml` to attach, or a name to create one under.
#[tauri::command]
async fn dictionary_pick(app: tauri::AppHandle, create: bool) -> Result<Option<String>, String> {
    let mut builder = app
        .dialog()
        .file()
        .add_filter("Dictionary (TOML)", &["toml"]);
    if create {
        builder = builder.set_file_name("dictionary.toml");
    }

    let (tx, rx) = tokio::sync::oneshot::channel();
    if create {
        builder.save_file(move |picked| {
            let _ = tx.send(picked);
        });
    } else {
        builder.pick_file(move |picked| {
            let _ = tx.send(picked);
        });
    }
    let picked = rx
        .await
        .map_err(|_| "The file dialog closed unexpectedly.".to_string())?;
    let Some(f) = picked else { return Ok(None) };
    f.into_path()
        .map(|p| Some(p.to_string_lossy().into_owned()))
        .map_err(|e| format!("Unsupported file path: {e}"))
}

/// Check a dictionary **as typed**: does it parse, what does it say, and what
/// does it say about things that are not there?
///
/// The schema it is checked against is whatever is already cached. This runs on
/// every keystroke's lint pass, and a command that introspected a server to
/// answer it would turn typing into queries.
#[tauri::command]
async fn dictionary_check(
    state: State<'_, AppState>,
    connection_id: String,
    database: String,
    text: String,
) -> Result<DictionaryCheck, String> {
    let loaded = match dictionary::parse(&text) {
        Ok(loaded) => loaded,
        Err(message) => {
            // The whole file failed, so there is nothing to count or match.
            // The span, when `toml` gives one, puts the squiggle on the line
            // that broke rather than at the top of the file (verified in
            // toml 1.1.5, `src/de/error.rs:69`, 2026-10-21).
            let (start, end) = dictionary::error_span(&text).unwrap_or((0, text.len()));
            return Ok(DictionaryCheck {
                diagnostics: vec![lint::Diagnostic {
                    start,
                    end,
                    severity: lint::Severity::Error,
                    message,
                }],
                counts: dictionary::Counts::default(),
                unmatched: Vec::new(),
                warning: None,
            });
        }
    };

    let server = session::server(&state, &connection_id).await?;
    let cache = server.schema_cache.lock().await;
    let known = cache.get(&database);
    let tables: Vec<String> = known
        .and_then(|s| s.tables.as_deref())
        .unwrap_or_default()
        .iter()
        .map(|t| t.name.clone())
        .collect();

    // Only when the schema is known at all: against an unknown database every
    // note would read as unmatched, which is the opposite of useful.
    let unmatched = if tables.is_empty() {
        Vec::new()
    } else {
        loaded.dictionary.unmatched(&database, &tables, |t, c| {
            known.and_then(|s| {
                s.columns
                    .get(t)
                    .map(|cols| cols.iter().any(|x| x.name.eq_ignore_ascii_case(c)))
            })
        })
    };

    Ok(DictionaryCheck {
        diagnostics: Vec::new(),
        counts: loaded.dictionary.counts(&database),
        unmatched,
        warning: loaded.warning,
    })
}

/// Merge notes into a dictionary's text, **as typed**.
///
/// Slice 5. Stateless on purpose: the text comes from the open buffer, which
/// is the only version worth merging into — notes that arrive while somebody
/// is halfway through a sentence have to land in front of that sentence, not
/// behind it. Nothing here writes a file; the person presses Ctrl+S.
#[tauri::command]
fn dictionary_merge(
    text: String,
    database: String,
    edits: Vec<dictionary::NoteEdit>,
    replace: bool,
) -> Result<dictionary::Merged, String> {
    dictionary::merge(&text, &database, &edits, replace)
}

/// Pick the folder of scripts, or the folder the CSVs go in.
///
/// Two separate picks by §3.2's decision: the scripts may live somewhere
/// shared or read-only, and inputs never mix with outputs.
#[tauri::command]
async fn sqlfiles_pick_folder(app: tauri::AppHandle) -> Result<Option<String>, String> {
    Ok(pick_folder(&app)
        .await?
        .map(|p| p.to_string_lossy().into_owned()))
}

/// A directory, for the one-file-per-database layout.
async fn pick_folder(app: &tauri::AppHandle) -> Result<Option<std::path::PathBuf>, String> {
    let (tx, rx) = tokio::sync::oneshot::channel();
    app.dialog().file().pick_folder(move |picked| {
        let _ = tx.send(picked);
    });
    let picked = rx
        .await
        .map_err(|_| "The folder dialog closed unexpectedly.".to_string())?;
    let Some(f) = picked else { return Ok(None) };
    f.into_path()
        .map(Some)
        .map_err(|e| format!("Unsupported folder path: {e}"))
}

/// What Flyway printed on its last run, for the migrations tab's output pane.
///
/// `None` before anything has run. Costs nothing — it is already in memory.
#[tauri::command]
fn flyway_last_run() -> Option<flywaycli::LastRun> {
    flywaycli::last_run()
}

/// Which Flyway the configured command actually runs. Costs a JVM start, so
/// it is asked when someone opens the pane that wonders.
#[tauri::command]
async fn flyway_version(program: String) -> Result<String, String> {
    flywaycli::version(&program).await
}

/// Newest first, deduplicated by statement, optionally filtered.
#[tauri::command]
fn history_search(
    app: tauri::AppHandle,
    query: Option<String>,
    connection_id: Option<String>,
    limit: usize,
) -> Result<Vec<history::Hit>, String> {
    let dir = config_dir(&app)?;
    Ok(history::search(
        &dir,
        query.as_deref(),
        connection_id.as_deref(),
        limit.clamp(1, 1000),
    ))
}

/// Forget everything, or everything for one connection. Only ever called after
/// the user says yes.
#[tauri::command]
fn history_clear(app: tauri::AppHandle, connection_id: Option<String>) -> Result<(), String> {
    history::clear(&config_dir(&app)?, connection_id.as_deref())
}

#[tauri::command]
async fn cancel_query(state: State<'_, AppState>, tab_id: String) -> Result<(), String> {
    session::cancel_query(&state, &tab_id).await
}

/// Advisory diagnostics. Never gates execution — the frontend renders these as
/// squiggles and nothing more.
///
/// The schema comes from the tab's own connection and its own active database.
/// Resolving it through the tab rather than a caller-supplied connection id is
/// deliberate: it is the one source that cannot name the wrong server.
#[tauri::command]
async fn lint_sql(
    state: State<'_, AppState>,
    tab_id: String,
    sql: String,
) -> Result<Vec<Diagnostic>, String> {
    let Some(tab) = session::tab_if_open(&state, &tab_id).await else {
        // An unattached tab still gets Tier 1 checks; only the schema-aware
        // ones need a connection. `Dialect::default()` is MySQL, which is also
        // what the editor highlights an unattached tab as — the two fall back
        // together rather than each guessing.
        return Ok(lint::lint(
            &sql,
            &lint::LintSchema::new(),
            lint::Dialect::default(),
        ));
    };
    // From the engine, not from its name: a driver that quotes identifiers with
    // `"` had every identifier masked away and was silently linted as an empty
    // statement.
    let engine = &tab.server.engine;
    let dialect = lint::Dialect {
        ident_quote: engine.ident_quote(),
        delimiter_blocks: engine.capabilities().delimiter_blocks,
    };
    let db = tab.current_db.lock().await.clone();
    let schema = schema::lint_schema(&tab.server, db.as_deref()).await;
    Ok(lint::lint(&sql, &schema, dialect))
}

// ------------------------------------------------------- schema (meta connection)

#[tauri::command]
async fn list_tables(
    state: State<'_, AppState>,
    connection_id: String,
    db: String,
) -> Result<Vec<TableRef>, String> {
    schema::list_tables(&state, &connection_id, &db).await
}

#[tauri::command]
async fn list_columns(
    state: State<'_, AppState>,
    connection_id: String,
    db: String,
    table: String,
) -> Result<Vec<ColumnInfo>, String> {
    schema::list_columns(&state, &connection_id, &db, &table).await
}

/// Every table in `db` with its cached column names, for autocomplete.
///
/// One call rather than one per table: the editor needs the whole shape at
/// once, and asking for it a table at a time is what left it knowing only what
/// had been clicked open. See [`schema::names`].
#[tauri::command]
async fn schema_names(
    state: State<'_, AppState>,
    connection_id: String,
    db: String,
) -> Result<std::collections::BTreeMap<String, Vec<String>>, String> {
    schema::names(&state, &connection_id, &db).await
}

#[tauri::command]
async fn refresh_schema(
    state: State<'_, AppState>,
    connection_id: String,
    db: String,
) -> Result<(), String> {
    schema::refresh(&state, &connection_id, &db).await
}

#[tauri::command]
async fn list_routines(
    state: State<'_, AppState>,
    connection_id: String,
    db: String,
) -> Result<Vec<RoutineRef>, String> {
    schema::list_routines(&state, &connection_id, &db).await
}

/// The re-runnable creation script for a routine. Text only — like everything
/// in Stage 3, it lands in an editor tab and is never executed here.
#[tauri::command]
async fn routine_ddl(
    state: State<'_, AppState>,
    connection_id: String,
    db: String,
    name: String,
    kind: RoutineKind,
) -> Result<String, String> {
    schema::routine_ddl(&state, &connection_id, &db, &name, kind).await
}

/// The server's own `CREATE` for a table or a view. Text only, like
/// [`routine_ddl`].
///
/// One command for both because `SHOW CREATE TABLE` is what MySQL answers a
/// view with too — it simply names the column "Create View". Splitting them in
/// the UI would mean the caller had to know which it was holding, and the tree
/// already does; splitting them here would buy nothing.
#[tauri::command]
async fn table_ddl(
    state: State<'_, AppState>,
    connection_id: String,
    db: String,
    table: String,
) -> Result<String, String> {
    schema::table_ddl(&state, &connection_id, &db, &table).await
}

// ------------------------------------------------------------- generated SQL
//
// Every command here returns **text for the user to read**. None of them
// executes anything: that is the rule Stage 3 is built on, and half of what
// they produce is `DROP`.

/// Numbers the UI would otherwise have to hardcode a second time.
#[derive(serde::Serialize)]
#[serde(rename_all = "camelCase")]
struct AppDefaults {
    /// Rows a generated `SELECT` asks for.
    browse_limit: u32,
    /// The safety ceiling the executor applies per statement. A different
    /// concept from the browse limit, shown so the UI can explain truncation.
    max_rows: u32,
    /// Where the MCP server listens when nobody has chosen a port. Sent rather
    /// than repeated in TypeScript, so the number in Settings and the number
    /// `mcp.rs` binds cannot drift apart.
    mcp_port: u16,
}

#[tauri::command]
fn app_defaults() -> AppDefaults {
    AppDefaults {
        browse_limit: sqlgen::DEFAULT_BROWSE_LIMIT,
        max_rows: exec::MAX_ROWS as u32,
        mcp_port: mcp::DEFAULT_PORT,
    }
}

/// Browse a table — the double-click action.
///
/// Takes a connection now, because the snippet is dialect-specific: a
/// backtick-quoted, catalog-qualified `SELECT` is valid MySQL and a syntax
/// error on Elasticsearch. The engine decides; this only asks.
#[tauri::command]
async fn generate_select(
    state: State<'_, AppState>,
    connection_id: String,
    db: String,
    table: String,
    limit: u32,
) -> Result<String, String> {
    let server = session::server(&state, &connection_id).await?;
    server.engine.select_snippet(&db, &table, limit)
}

#[tauri::command]
fn generate_drop(target: sqlgen::DropTarget) -> Result<String, String> {
    sqlgen::generate_drop(&target)
}

#[tauri::command]
async fn generate_call(
    state: State<'_, AppState>,
    connection_id: String,
    db: String,
    name: String,
) -> Result<String, String> {
    // Resolved from the cached routine list rather than taken from the caller:
    // the parameter list is what makes the snippet useful, and the frontend
    // should not be the thing that remembers it.
    let routines = schema::list_routines(&state, &connection_id, &db).await?;
    let routine = routines
        .into_iter()
        .find(|r| r.name == name)
        .ok_or_else(|| format!("No routine named {name} in {db}."))?;
    sqlgen::generate_call(&db, &routine)
}

// ------------------------------------------------------------------- export

/// Ask for a destination, returning `None` when the user cancels.
///
/// File I/O stays in Rust, as it has since Stage 1 — `tauri-plugin-fs` exists to
/// hand the filesystem to JavaScript, and we have never needed that.
async fn pick_export_path(
    app: &tauri::AppHandle,
    suggested_name: &str,
    label: &str,
    extensions: &[&str],
) -> Result<Option<std::path::PathBuf>, String> {
    let (tx, rx) = tokio::sync::oneshot::channel();
    app.dialog()
        .file()
        .set_file_name(suggested_name)
        .add_filter(label, extensions)
        .save_file(move |picked| {
            let _ = tx.send(picked);
        });
    let picked = rx
        .await
        .map_err(|_| "The file dialog closed unexpectedly.".to_string())?;
    let Some(f) = picked else { return Ok(None) };
    f.into_path()
        .map(Some)
        .map_err(|e| format!("Unsupported file path: {e}"))
}

#[tauri::command]
async fn export_csv(
    app: tauri::AppHandle,
    result: export::ResultSet,
    options: export::CsvOptions,
    suggested_name: String,
) -> Result<Option<export::ExportOutcome>, String> {
    let export::ResultSet {
        columns,
        rows,
        truncated,
    } = result;
    let Some(path) = pick_export_path(&app, &suggested_name, "CSV", &["csv"]).await? else {
        return Ok(None);
    };
    let body = export::to_csv(&columns, &rows, &options);
    let bytes_written = export::write(&path, &body)?;

    let mut warnings = Vec::new();
    if let Some(w) = export::binary_column_warning(&columns) {
        warnings.push(w);
    }
    // CSV has no way to spell NULL. Whichever way the collapse goes, say it.
    if options.null_as.is_empty() && rows.iter().flatten().any(|c| matches!(c, CellValue::Null)) {
        warnings.push("NULLs were written as empty fields; CSV cannot tell the two apart.".into());
    }

    Ok(Some(export::ExportOutcome {
        path: path.display().to_string(),
        rows_written: rows.len(),
        truncated_source: truncated,
        bytes_written,
        warnings,
    }))
}

/// Export rows as an `INSERT` script.
///
/// When `source` names a real table, its `CREATE TABLE` comes from the server
/// and is exact. Otherwise it is derived from the result's column metadata and
/// says so in the file, because the protocol carries no lengths or keys.
#[tauri::command]
async fn export_inserts(
    state: State<'_, AppState>,
    app: tauri::AppHandle,
    result: export::ResultSet,
    options: export::InsertOptions,
    source: Option<SourceTable>,
    suggested_name: String,
) -> Result<Option<export::ExportOutcome>, String> {
    let export::ResultSet {
        columns,
        rows,
        truncated,
    } = result;
    let mut warnings = Vec::new();

    let create_sql = if options.create_table {
        match &source {
            Some(src) => {
                Some(schema::table_ddl(&state, &src.connection_id, &src.db, &src.table).await?)
            }
            None => {
                warnings.push(
                    "These rows did not come from a single table, so the CREATE TABLE was \
                     derived from the result's columns: types are widened and there are no \
                     keys or defaults."
                        .into(),
                );
                Some(export::derived_create_table(
                    &columns,
                    options.db.as_deref(),
                    &options.table,
                )?)
            }
        }
    } else {
        None
    };

    // Generate before opening the dialog: a refusal (a binary column, say) must
    // not arrive after the user has already chosen a filename.
    let body = export::to_inserts(&columns, &rows, &options, create_sql.as_deref())?;

    let Some(path) = pick_export_path(&app, &suggested_name, "SQL script", &["sql"]).await? else {
        return Ok(None);
    };
    let bytes_written = export::write(&path, &body)?;

    Ok(Some(export::ExportOutcome {
        path: path.display().to_string(),
        rows_written: rows.len(),
        truncated_source: truncated,
        bytes_written,
        warnings,
    }))
}

/// Re-run a statement with no row ceiling and stream the result to a file.
///
/// The honest answer to "export a truncated result": the rows on screen are
/// capped by `MAX_ROWS`, and this goes back to the server for all of them. Only
/// offered when the statement can be re-run standalone — see
/// `export::rerunnable`, which refuses rather than guessing.
#[tauri::command]
async fn export_rerun(
    state: State<'_, AppState>,
    app: tauri::AppHandle,
    tab_id: String,
    sql: String,
    format: export::ExportFormat,
    options: export::ExportOptions,
    suggested_name: String,
) -> Result<Option<export::ExportOutcome>, String> {
    // Checked before the dialog: a refusal must not arrive after the user has
    // already chosen a filename.
    let statement = export::rerunnable(&sql)?;

    let (label, ext) = match format {
        export::ExportFormat::Csv => ("CSV", "csv"),
        export::ExportFormat::Inserts => ("SQL script", "sql"),
    };
    let Some(path) = pick_export_path(&app, &suggested_name, label, &[ext]).await? else {
        return Ok(None);
    };

    let (rows_written, bytes_written, cancelled) = match format {
        export::ExportFormat::Csv => {
            let o = options.csv.clone();
            let h = options.csv.clone();
            exec::stream_to_file(
                &state,
                &tab_id,
                &statement,
                &path,
                move |row, buf| {
                    buf.push_str(&export::csv_row(row, &o));
                    Ok(())
                },
                move |row| Ok(export::csv_header(row, &h)),
            )
            .await?
        }
        export::ExportFormat::Inserts => {
            let o = options.inserts.clone();
            let h = options.inserts.clone();
            exec::stream_to_file(
                &state,
                &tab_id,
                &statement,
                &path,
                move |row, buf| export::insert_row(row, &o, buf),
                move |row| export::insert_header(row, &h),
            )
            .await?
        }
    };

    let mut warnings = Vec::new();
    if cancelled {
        warnings.push(format!(
            "Cancelled after {rows_written} rows. The file holds what had been read by then."
        ));
    }

    Ok(Some(export::ExportOutcome {
        path: path.display().to_string(),
        rows_written,
        // This path went back to the server for everything, so by construction
        // it is not working from a truncated set.
        truncated_source: false,
        bytes_written,
        warnings,
    }))
}

/// Where a multi-set export will write, settled before anything is written.
///
/// The same split as `export_destination`, for the same reason: a folder
/// picker never asks about overwriting, and a native message box is one the UI
/// tests cannot reach. So the names come back with the folder, the ones
/// already there come back beside them, and the question is the app's own.
#[derive(Debug, serde::Serialize)]
#[serde(rename_all = "camelCase")]
struct SetsDestination {
    folder: String,
    /// Every file this export will write, in set order.
    names: Vec<String>,
    /// Those of them the folder already holds.
    existing: Vec<String>,
}

#[tauri::command]
async fn export_sets_destination(
    app: tauri::AppHandle,
    base_name: String,
    labels: Vec<usize>,
    format: export::ExportFormat,
) -> Result<Option<SetsDestination>, String> {
    // Before the dialog. Being told there was nothing to export having just
    // chosen a folder is a worse way to learn it.
    if labels.is_empty() {
        return Err("This run returned no result sets to export.".into());
    }

    let Some(folder) = pick_folder(&app).await? else {
        return Ok(None);
    };

    let names = export::set_file_names(&base_name, &labels, format);
    let existing = names
        .iter()
        .filter(|n| folder.join(n).is_file())
        .cloned()
        .collect();

    Ok(Some(SetsDestination {
        folder: folder.to_string_lossy().into_owned(),
        names,
        existing,
    }))
}

/// Write every result set the grid is holding, one file each.
///
/// The rows come from the frontend, as they do for `export_csv` — this is the
/// "rows shown" scope applied to all the sets rather than one, and it goes
/// nowhere near the server.
///
/// **One failure does not end the export.** Each set's outcome carries its own
/// error, so nine files landing and the tenth failing is reported as exactly
/// that rather than as a failed call with eight files mysteriously on disk.
#[tauri::command]
async fn export_sets(
    folder: String,
    sets: Vec<export::NumberedSet>,
    format: export::ExportFormat,
    options: export::ExportOptions,
    base_name: String,
) -> Result<export::AllSetsOutcome, String> {
    let dir = std::path::PathBuf::from(&folder);
    if !dir.is_dir() {
        return Err(format!("{folder} is no longer a folder."));
    }

    let mut files: Vec<export::SetOutcome> = Vec::new();
    let mut warnings: Vec<String> = Vec::new();
    let mut said_binary = false;
    let mut said_null = false;
    let mut said_derived = false;

    for set in &sets {
        let name = export::set_file_name(&base_name, set.label, format);

        let built: Result<String, String> = match format {
            export::ExportFormat::Csv => Ok(export::to_csv(
                &set.result.columns,
                &set.result.rows,
                &options.csv,
            )),
            export::ExportFormat::Inserts => {
                // Each script names its own table. One name across ten files
                // would be wrong for nine of them.
                let mut o = options.inserts.clone();
                o.table = export::set_table_name(&options.inserts.table, set.label);

                if o.create_table && !said_derived {
                    warnings.push(
                        "Each script's CREATE TABLE was derived from its result columns, \
                         not read from the server: types are widened and there are no keys \
                         or defaults. Exporting one set at a time uses the server's own \
                         definition when the rows came from a single table."
                            .into(),
                    );
                    said_derived = true;
                }

                // The error flows into `built` rather than out of the
                // function: a set whose schema cannot be derived is one failed
                // file, not a failed export.
                let create: Result<Option<String>, String> = if o.create_table {
                    export::derived_create_table(&set.result.columns, o.db.as_deref(), &o.table)
                        .map(Some)
                } else {
                    Ok(None)
                };

                create.and_then(|c| {
                    export::to_inserts(&set.result.columns, &set.result.rows, &o, c.as_deref())
                })
            }
        };

        match built.and_then(|body| export::write(&dir.join(&name), &body)) {
            Ok(bytes_written) => files.push(export::SetOutcome {
                label: set.label,
                name,
                rows_written: set.result.rows.len(),
                truncated_source: set.result.truncated,
                bytes_written,
                error: None,
            }),
            Err(e) => files.push(export::SetOutcome {
                label: set.label,
                name,
                rows_written: 0,
                truncated_source: set.result.truncated,
                bytes_written: 0,
                error: Some(e),
            }),
        }

        // Said once for the export, not once per file: ten copies of the same
        // sentence is noise, and the thing being warned about is the same.
        if !said_binary {
            if let Some(w) = export::binary_column_warning(&set.result.columns) {
                warnings.push(w);
                said_binary = true;
            }
        }
        if !said_null
            && format == export::ExportFormat::Csv
            && options.csv.null_as.is_empty()
            && set
                .result
                .rows
                .iter()
                .flatten()
                .any(|c| matches!(c, CellValue::Null))
        {
            warnings
                .push("NULLs were written as empty fields; CSV cannot tell the two apart.".into());
            said_null = true;
        }
    }

    Ok(export::AllSetsOutcome {
        folder: dir.display().to_string(),
        files,
        warnings,
    })
}

/// Re-run every set's statement and write each whole result to its own file.
///
/// The unbounded scope applied to all the sets. Every statement is checked for
/// re-runnability **before the first one runs**, so a script with one
/// non-re-runnable statement among ten refuses as a whole rather than leaving
/// a folder of files that stops partway with no explanation in it.
#[tauri::command]
async fn export_rerun_sets(
    state: State<'_, AppState>,
    tab_id: String,
    folder: String,
    statements: Vec<export::NumberedStatement>,
    format: export::ExportFormat,
    options: export::ExportOptions,
    base_name: String,
) -> Result<export::AllSetsOutcome, String> {
    let dir = std::path::PathBuf::from(&folder);
    if !dir.is_dir() {
        return Err(format!("{folder} is no longer a folder."));
    }

    // All of them, up front. `export_rerun` checks one statement before
    // opening its dialog for the same reason; here the cost of checking late
    // is measured in files already on disk.
    let mut planned: Vec<(usize, String)> = Vec::new();
    for s in &statements {
        match export::rerunnable(&s.sql) {
            Ok(text) => planned.push((s.label, text)),
            Err(e) => return Err(format!("Result {} cannot be re-run: {e}", s.label)),
        }
    }

    let mut files: Vec<export::SetOutcome> = Vec::new();
    let mut warnings: Vec<String> = Vec::new();

    for (label, statement) in planned {
        let name = export::set_file_name(&base_name, label, format);
        let path = dir.join(&name);

        let written = match format {
            export::ExportFormat::Csv => {
                let o = options.csv.clone();
                let h = options.csv.clone();
                exec::stream_to_file(
                    &state,
                    &tab_id,
                    &statement,
                    &path,
                    move |row, buf| {
                        buf.push_str(&export::csv_row(row, &o));
                        Ok(())
                    },
                    move |row| Ok(export::csv_header(row, &h)),
                )
                .await
            }
            export::ExportFormat::Inserts => {
                let mut o = options.inserts.clone();
                o.table = export::set_table_name(&options.inserts.table, label);
                let h = o.clone();
                exec::stream_to_file(
                    &state,
                    &tab_id,
                    &statement,
                    &path,
                    move |row, buf| export::insert_row(row, &o, buf),
                    move |row| export::insert_header(row, &h),
                )
                .await
            }
        };

        match written {
            Ok((rows_written, bytes_written, cancelled)) => {
                if cancelled {
                    warnings.push(format!(
                        "Result {label} was cancelled after {rows_written} rows. Its file holds \
                         what had been read by then, and the sets after it were not written."
                    ));
                    files.push(export::SetOutcome {
                        label,
                        name,
                        rows_written,
                        truncated_source: false,
                        bytes_written,
                        error: None,
                    });
                    break;
                }
                files.push(export::SetOutcome {
                    label,
                    name,
                    rows_written,
                    // Everything came from the server, so by construction this
                    // did not start from a truncated set.
                    truncated_source: false,
                    bytes_written,
                    error: None,
                });
            }
            Err(e) => files.push(export::SetOutcome {
                label,
                name,
                rows_written: 0,
                truncated_source: false,
                bytes_written: 0,
                error: Some(e),
            }),
        }
    }

    Ok(export::AllSetsOutcome {
        folder: dir.display().to_string(),
        files,
        warnings,
    })
}

/// The table a result set came from, when it came from one.
#[derive(serde::Deserialize)]
#[serde(rename_all = "camelCase")]
struct SourceTable {
    connection_id: String,
    db: String,
    table: String,
}

/// Text for the clipboard. Returns the string rather than writing it, so the
/// frontend owns the one clipboard call and we do not need a second mechanism.
#[tauri::command]
fn clipboard_text(result: export::ResultSet, options: export::CsvOptions) -> String {
    let export::ResultSet { columns, rows, .. } = result;
    // No BOM and no CRLF: this is going into another program's buffer, not a
    // file Excel will open cold.
    let opts = export::CsvOptions {
        bom: false,
        crlf: false,
        ..options
    };
    export::to_csv(&columns, &rows, &opts)
}

// ------------------------------------------------------------------- stateless

/// The statement under the cursor, and where it starts.
#[derive(Debug, Clone, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct StatementAt {
    pub sql: String,
    /// Byte offset of `sql` within the buffer that was sent. The caller keeps
    /// it so a result can be traced back to the statement that produced it.
    pub start: usize,
}

/// Statement under the cursor, resolved entirely in Rust. The frontend sends a
/// BYTE offset and gets back the statement text — it never slices the buffer or
/// reimplements the boundary rules, so execution and cursor detection cannot
/// drift apart.
#[tauri::command]
fn statement_at_cursor(sql: String, cursor: usize) -> Result<Option<StatementAt>, String> {
    let out = split::split(&sql);
    if out.delimiter_detected {
        // Terminator is user-defined; the whole buffer is the unit of work.
        return Ok(Some(StatementAt { sql, start: 0 }));
    }
    Ok(split::statement_at(&out.statements, cursor)
        .and_then(|i| out.statements.get(i))
        .map(|s| StatementAt {
            sql: sql[s.start..s.end].to_string(),
            start: s.start,
        }))
}

/// Every statement in the buffer, split by the same rules execution uses.
///
/// Stage 35's *Diagnose all* needs the list before it sends anything, because
/// each statement is measured on its own and a write among them is refused
/// rather than running the lot. Sharing the splitter is what keeps "what gets
/// diagnosed" and "what would run" the same set.
#[tauri::command]
fn split_statements(sql: String) -> Result<Vec<StatementAt>, String> {
    let out = split::split(&sql);
    if out.delimiter_detected {
        return Ok(vec![StatementAt { sql, start: 0 }]);
    }
    Ok(out
        .statements
        .iter()
        .map(|s| StatementAt {
            sql: sql[s.start..s.end].to_string(),
            start: s.start,
        })
        .collect())
}

/// Lay SQL out, for the editor's Format action.
///
/// Fails rather than returning something different: `sqlfmt::format` refuses
/// any rewrite that would change a token, and an explicit action must say so
/// rather than appear to work and change nothing. The frontend is then free to
/// replace the buffer without re-checking anything.
#[tauri::command]
fn format_sql(sql: String) -> Result<String, String> {
    sqlfmt::format(&sql).ok_or_else(|| {
        "This could not be laid out safely, so nothing was changed. That usually \
         means an unterminated quote or comment."
            .to_string()
    })
}

// ----------------------------------------------------------------------- files

/// The file types we can open. The frontend uses this for its own affordances;
/// the open dialog builds its filters from the same registry, so adding an
/// engine later means editing one list.
#[tauri::command]
fn supported_file_types() -> Vec<FileTypeSpec> {
    files::supported_file_types()
}

/// Pick a file and read it in a single round trip.
///
/// The dialog is driven from Rust rather than JavaScript so there is no window
/// where the frontend holds a path it has not yet been able to read.
#[tauri::command]
async fn open_file_dialog(app: tauri::AppHandle) -> Result<Option<OpenedFile>, String> {
    let mut builder = app.dialog().file();
    for spec in files::supported_file_types() {
        let exts: Vec<&str> = spec.extensions.iter().map(String::as_str).collect();
        builder = builder.add_filter(&spec.label, &exts);
    }
    builder = builder.add_filter("All files", &["*"]);

    let (tx, rx) = tokio::sync::oneshot::channel();
    builder.pick_file(move |picked| {
        let _ = tx.send(picked);
    });
    let picked = rx
        .await
        .map_err(|_| "The file dialog closed unexpectedly.".to_string())?;

    let Some(file_path) = picked else {
        return Ok(None); // user cancelled
    };
    let path = file_path
        .into_path()
        .map_err(|e| format!("Unsupported file path: {e}"))?;
    files::read_file(&path).map(Some)
}

/// Read a known path — used by drag-and-drop, and by a future recent-files list.
#[tauri::command]
fn read_file(path: String) -> Result<OpenedFile, String> {
    files::read_file(std::path::Path::new(&path))
}

// ---------------------------------------------------------------- Flyway
//
// Stage 15, reshaped by Stage 17: a project stands on its own, and each of its
// environments is *matched* to the saved connections it is, rather than being
// attached to one. Only `flyway_migrate` and `flyway_repair` change a database.

/// Choose a `flyway.toml`. Returns the path, not the contents — the project is
/// re-read every time it is used, because it lives in a repository and changes
/// with the branch.
#[tauri::command]
async fn flyway_pick_project(app: tauri::AppHandle) -> Result<Option<String>, String> {
    let (tx, rx) = tokio::sync::oneshot::channel();
    app.dialog()
        .file()
        .add_filter("Flyway project", &["toml"])
        .add_filter("All files", &["*"])
        .pick_file(move |picked| {
            let _ = tx.send(picked);
        });
    let picked = rx
        .await
        .map_err(|_| "The file dialog closed unexpectedly.".to_string())?;
    let Some(file) = picked else { return Ok(None) };
    let path = file
        .into_path()
        .map_err(|e| format!("Unsupported file path: {e}"))?;
    Ok(Some(path.to_string_lossy().into_owned()))
}

/// One project as the pane shows it.
///
/// Built from the file **as it reads now** and the saved connections as they
/// are now: nothing in it is remembered except the path and the last selected
/// environment.
#[derive(Debug, Clone, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ProjectView {
    pub id: String,
    pub path: String,
    /// The environment last selected, if it still exists; else the file's own
    /// `[flyway] environment`; else none.
    pub selected: Option<String>,
    pub name: Option<String>,
    pub out_of_order: bool,
    pub environments: Vec<flyway::EnvironmentView>,
    /// Why the file could not be read. The project stays listed — a branch
    /// without the file is a reason to say so, not to forget the project.
    pub error: Option<String>,
}

#[derive(Debug, Clone, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ProjectList {
    pub projects: Vec<ProjectView>,
    pub warning: Option<String>,
}

fn read_project(path: &str) -> Result<flyway::Project, String> {
    let text = std::fs::read_to_string(path).map_err(|e| format!("Cannot read {path}: {e}"))?;
    flyway::parse(&text)
}

fn project_view(stored: &flywaystore::StoredProject, profiles: &[ConnProfile]) -> ProjectView {
    match read_project(&stored.path) {
        Ok(project) => {
            let selected = stored
                .environment
                .clone()
                .filter(|e| project.environment(e).is_some())
                .or_else(|| {
                    project
                        .default_environment
                        .clone()
                        .filter(|e| project.environment(e).is_some())
                });
            ProjectView {
                id: stored.id.clone(),
                path: stored.path.clone(),
                selected,
                name: project.name.clone(),
                out_of_order: project.out_of_order,
                environments: flyway::environment_views(&project, profiles),
                error: None,
            }
        }
        Err(e) => ProjectView {
            id: stored.id.clone(),
            path: stored.path.clone(),
            selected: stored.environment.clone(),
            name: None,
            out_of_order: false,
            environments: Vec::new(),
            error: Some(e),
        },
    }
}

/// Every added project, each re-read and matched against the saved
/// connections. Needs no connection to be open: Flyway connects by itself.
#[tauri::command]
fn flyway_projects(app: tauri::AppHandle) -> Result<ProjectList, String> {
    let dir = config_dir(&app)?;
    let loaded = flywaystore::load(&dir);
    let profiles = profiles::load(&dir).profiles;
    Ok(ProjectList {
        projects: loaded
            .projects
            .iter()
            .map(|p| project_view(p, &profiles))
            .collect(),
        warning: loaded.warning,
    })
}

/// Add a project by path. Refuses a file that is not a readable Flyway
/// project, so a mistaken pick is an error now rather than a broken row
/// forever. Adding the same file twice returns the one already there.
#[tauri::command]
fn flyway_add_project(app: tauri::AppHandle, path: String) -> Result<ProjectView, String> {
    read_project(&path)?;
    let dir = config_dir(&app)?;
    let mut projects = flywaystore::load(&dir).projects;
    let stored = match projects.iter().find(|p| p.path == path) {
        Some(existing) => existing.clone(),
        None => {
            let added = flywaystore::StoredProject {
                id: flywaystore::new_id(),
                path,
                environment: None,
            };
            projects.push(added.clone());
            flywaystore::save_all(&dir, &projects)?;
            added
        }
    };
    Ok(project_view(&stored, &profiles::load(&dir).profiles))
}

/// Forget a project. The file itself is not touched.
#[tauri::command]
fn flyway_remove_project(app: tauri::AppHandle, id: String) -> Result<(), String> {
    let dir = config_dir(&app)?;
    let mut projects = flywaystore::load(&dir).projects;
    projects.retain(|p| p.id != id);
    flywaystore::save_all(&dir, &projects)
}

/// Remember which environment was last selected. A preference only.
#[tauri::command]
fn flyway_select_environment(
    app: tauri::AppHandle,
    id: String,
    environment: String,
) -> Result<(), String> {
    let dir = config_dir(&app)?;
    let mut projects = flywaystore::load(&dir).projects;
    let Some(p) = projects.iter_mut().find(|p| p.id == id) else {
        return Err("That Flyway project is no longer in the list.".into());
    };
    p.environment = Some(environment);
    flywaystore::save_all(&dir, &projects)
}

/// The configured Flyway command, or the default. Empty means "whatever is on
/// the PATH", which is what most people have.
fn program_or_default(program: String) -> String {
    if program.trim().is_empty() {
        flywaycli::DEFAULT_PROGRAM.to_string()
    } else {
        program
    }
}

/// What Flyway says about one environment of a project.
///
/// `program` is the path to the CLI, which the user can set; empty means
/// "whatever is on the PATH".
#[tauri::command]
async fn flyway_info(
    app: tauri::AppHandle,
    project_id: String,
    environment: String,
    program: String,
    out_of_order: bool,
) -> Result<flywaycli::Reading, String> {
    let (path, _, _) = flyway_target(&app, &project_id)?;

    let program = program_or_default(program);
    // Asked with the same flag the apply will use, so what the pane reports as
    // pending is what Flyway would actually run. `Ignored` becomes `Pending`
    // under out-of-order, and guessing at that here rather than asking would
    // make the confirmation dialog a description of something else.
    let out = flywaycli::run(
        &program,
        std::path::Path::new(&path),
        &environment,
        &["info"],
        flywaycli::out_of_order_flag(out_of_order),
    )
    .await?;

    // Before the success shape, always: a refusal carries nothing else.
    if let Some(c) = flywaycli::complaint(&out.stdout) {
        return Err(c.message);
    }
    if !out.ok() {
        return Err(format!(
            "Flyway exited with {}. {}",
            out.code
                .map(|c| c.to_string())
                .unwrap_or("no status".into()),
            out.stderr.trim()
        ));
    }
    // The list, the folders it came out of, and a fingerprint of them — so the
    // next write dialog can find out whether this answer is still true without
    // starting another JVM. Stage 24 §2.2.
    flywaycli::Reading::of(&out.stdout)
}

/// Has anything changed in these folders since a reading was taken?
///
/// **The whole point of Stage 24.** `flyway info` costs ~4.8s whatever it
/// finds, because the cost is JVM start; this costs ~4ms for a thousand files.
/// A matching fingerprint means the migration files are byte-for-byte the ones
/// the stored reading described, so the confirmation built from it still
/// describes what will run.
///
/// The folders are the ones a previous `info` reported, handed back by the
/// caller. Nothing here resolves `locations`; see `flywaycli::folders_of`.
#[tauri::command]
async fn flyway_fingerprint(folders: Vec<String>) -> Result<String, String> {
    Ok(
        tauri::async_runtime::spawn_blocking(move || flywaycli::fingerprint(&folders))
            .await
            .map_err(|e| format!("The migration folders could not be read: {e}"))?,
    )
}

/// How many invocations one apply may be.
///
/// Each step is a JVM start — ~4.6s measured against 13.5.0 on 2026-12-09 — so
/// this is about two minutes. A plan longer than this is one that alternates
/// almost every migration, which is better done in two passes the person can
/// see the end of than as one that looks like a hang.
const MAX_STEPS: usize = 24;

/// Why an apply did not happen, or did not finish.
///
/// **A structure rather than a string**, for two things that cannot be
/// recovered from the text by anybody who is not Flyway. Whether the way out
/// is a repair: the checksum case is invisible in `info` — the migration that
/// drifted is still reported as `Success` — so without this the app would
/// print Flyway's instruction to run repair and offer no way to run it. And
/// **how far the plan got**, which matters since Stage 39 made an apply a
/// sequence: a plan that fails at step 3 of 5 has already written steps 1 and
/// 2, and a report that says only "it failed" would describe that as nothing
/// having happened.
#[derive(Debug, Clone, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ApplyFailed {
    /// Flyway's own words, or ours when we refused before Flyway was reached.
    pub message: String,
    pub suggests_repair: bool,
    /// Steps that finished. Zero means nothing was written.
    pub steps_run: u32,
    /// Steps the plan held. One for every apply this app made before Stage 39.
    pub steps_planned: u32,
}

impl ApplyFailed {
    /// A refusal of ours, before any step ran: never a repair, always our
    /// sentence.
    fn ours(message: String) -> Self {
        Self {
            message,
            suggests_repair: false,
            steps_run: 0,
            steps_planned: 0,
        }
    }

    /// A failure partway through a plan.
    fn at(message: String, suggests_repair: bool, run: u32, planned: u32) -> Self {
        Self {
            message,
            suggests_repair,
            steps_run: run,
            steps_planned: planned,
        }
    }
}

/// What to do with one migration, as the person decided it in front of the
/// list.
///
/// Repeatables are never in here: a repeatable has no version, so it cannot be
/// a `-target`, and the only thing a plan can do about one is run it first.
#[derive(Debug, Clone, serde::Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Decision {
    pub version: String,
    pub action: flywaycli::Action,
}

/// What an apply did.
#[derive(Debug, Clone, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Applied {
    /// How many Flyway says it ran, summed over the plan. **Flyway's own
    /// count**, not the length of the list the UI showed before asking — the
    /// two differ exactly when something was wrong, which is when it matters.
    pub executed: u32,
    /// How many it wrote a history row for without running, summed over the
    /// plan. Also Flyway's own count: a skip step reports the rows it wrote as
    /// `migrationsExecuted`, which is the one place that number is not a count
    /// of SQL that ran.
    pub skipped: u32,
    /// The schema version afterwards, when Flyway reports one.
    pub target: Option<String>,
    /// The list as it is **now**, read by an `info` that ran in the same
    /// invocation as the last step — free, and fresher than a second process
    /// could be.
    ///
    /// `None` when there was none to read: any plan whose last step is bounded,
    /// which is every targeted apply and every plan that ends in a skip. The
    /// caller then asks for itself, as it always did.
    pub info: Option<flywaycli::Reading>,
    /// How many invocations the plan held. One for an apply with nothing
    /// marked, which is what this app did before Stage 39.
    pub steps: u32,
}

/// The invocations an apply would be, without running any of them.
///
/// **Pure, and it exists so there is one planner rather than two.** The
/// confirmation has to show the person the sequence they are agreeing to, and
/// the sequence is decided by a rule — group by action, bound each group at its
/// last version, run the repeatables first when a skip would swallow them —
/// that would otherwise be implemented once in Rust to execute and once in
/// TypeScript to describe. Those two would drift, and the direction of the
/// drift is a dialog that describes a plan the app does not run.
///
/// No process, no database: this is arithmetic on a list the pane already has.
#[tauri::command]
fn flyway_plan(
    decided: Vec<Decision>,
    pending_repeatable: bool,
    to_end: bool,
) -> Vec<flywaycli::Step> {
    let pairs: Vec<(String, flywaycli::Action)> = decided
        .iter()
        .map(|d| (d.version.clone(), d.action))
        .collect();
    flywaycli::plan(&pairs, pending_repeatable, to_end)
}

/// Apply this connection's migrations: run some, mark others as applied
/// without running them.
///
/// **The one command in this app that changes a database without a statement
/// the user typed.** Three things guard it, in this order:
///
///   1. The caller has confirmed, naming the versions and the target.
///   2. [`flyway::write_refusal`], against the file as it reads **now**: the
///      target must still be the one confirmed, and no saved connection that
///      *is* this environment may be read-only.
///   3. Every bound in the plan survives [`target_flag`]'s shape rule, or
///      nothing runs — see [`step_flags`].
///
/// **An apply is a sequence since Stage 39, not one invocation.**
/// `-skipExecutingMigrations` is invocation-wide while `-target` is a ceiling,
/// so running V1, marking V2 and running V3 cannot be one call. It is
/// therefore not atomic, and `ApplyFailed` carries how far it got. With
/// nothing marked the plan is one step and the behaviour is exactly what it
/// was.
///
/// Flyway's own refusal is returned verbatim. It explains itself well, and a
/// paraphrase would replace an instruction with a summary.
#[tauri::command]
#[allow(clippy::too_many_arguments)]
async fn flyway_migrate(
    app: tauri::AppHandle,
    project_id: String,
    environment: String,
    confirmed: flyway::Confirmed,
    program: String,
    out_of_order: bool,
    // "Apply up to here": the last version to run. `None` runs everything
    // pending, which is Flyway's own default. It also tells the plan whether
    // its trailing step reaches the end of the list.
    target: Option<String>,
    // What to do with each versioned migration in play, Stage 39. Empty is the
    // pre-Stage-39 call: the plan is then the single step `target` describes.
    decided: Vec<Decision>,
    // Is any repeatable migration pending? If one is, and anything is being
    // skipped, the plan runs the repeatables first — `-target` does not
    // exclude them, so a skip step would otherwise mark them as applied
    // without running them.
    pending_repeatable: bool,
) -> Result<Applied, ApplyFailed> {
    let (path, project, profiles) = flyway_target(&app, &project_id).map_err(ApplyFailed::ours)?;
    if let Some(reason) = flyway::write_refusal(
        &project,
        &environment,
        &confirmed,
        &profiles,
        flyway::Write::Apply,
    ) {
        logbook::warn("flyway", "apply refused before it started");
        return Err(ApplyFailed::ours(reason));
    }

    let steps = if decided.is_empty() {
        // The one invocation this app ran before Stage 39, built from the
        // target alone. Kept as its own branch so that the path every existing
        // caller walks cannot change shape.
        vec![flywaycli::Step::Run {
            up_to: target.clone(),
        }]
    } else {
        let pairs: Vec<(String, flywaycli::Action)> = decided
            .iter()
            .map(|d| (d.version.clone(), d.action))
            .collect();
        // `target.is_none()` is what "reaches the end of the list" means: the
        // caller slices the list to the target before deciding, so a targeted
        // apply must keep a bound on its trailing step.
        flywaycli::plan(&pairs, pending_repeatable, target.is_none())
    };

    if steps.is_empty() {
        return Err(ApplyFailed::ours(
            "There was nothing to apply. Refresh the list and try again.".into(),
        ));
    }
    if steps.len() > MAX_STEPS {
        return Err(ApplyFailed::ours(format!(
            "This would be {} separate Flyway runs, because the migrations to run and the \
             ones to mark alternate {} times. Each run starts a JVM, so it would take about \
             {} minutes. Apply part of the list first — \"Apply up to here\" on a row partway \
             down — and mark the rest afterwards.",
            steps.len(),
            steps.len() - 1,
            (steps.len() * 46 / 10 + 59) / 60
        )));
    }

    let skipping = flywaycli::skip_steps(&steps);
    logbook::info(
        "flyway",
        format!(
            "applying {environment}, out-of-order {out_of_order}, target {}, \
             {} step(s), {skipping} of them marking without running",
            target.as_deref().unwrap_or("(all pending)"),
            steps.len(),
        ),
    );

    let planned = steps.len() as u32;
    let mut done: u32 = 0;
    let mut executed: u32 = 0;
    let mut skipped: u32 = 0;
    let mut reached: Option<String> = None;
    let mut info: Option<flywaycli::Reading> = None;

    for step in &steps {
        let flags = flywaycli::step_flags(step, out_of_order)
            .map_err(|m| ApplyFailed::at(m, false, done, planned))?;
        let out = flywaycli::run(
            &program_or_default(program.clone()),
            std::path::Path::new(&path),
            &environment,
            flywaycli::step_ops(step),
            flags,
        )
        .await
        .map_err(|m| ApplyFailed::at(m, false, done, planned))?;

        // Before the success shape, always: a refused migrate is an object
        // with an `error` and nothing else in it.
        if let Some(c) = flywaycli::complaint(&out.stdout) {
            logbook::warn(
                "flyway",
                format!(
                    "migrate refused at step {} of {planned}: {}",
                    done + 1,
                    c.code.clone().unwrap_or_default()
                ),
            );
            // The flag before the move: it is the one thing the renderer
            // cannot work out from the text.
            let repair = c.suggests_repair();
            return Err(ApplyFailed::at(c.message, repair, done, planned));
        }
        let doc: serde_json::Value = serde_json::from_str(&out.stdout).map_err(|e| {
            ApplyFailed::at(
                format!("Flyway's answer could not be read as JSON: {e}"),
                false,
                done,
                planned,
            )
        })?;
        if !out.ok() {
            return Err(ApplyFailed::at(
                format!(
                    "Flyway exited with {}. {}",
                    out.code
                        .map(|c| c.to_string())
                        .unwrap_or("no status".into()),
                    out.stderr.trim()
                ),
                false,
                done,
                planned,
            ));
        }

        // The migrate's own result, whether it came alone or with the info
        // behind it. `result_for` is the one place that knows the two shapes.
        let v = flywaycli::result_for(&doc, "migrate").unwrap_or(&doc);
        let n = v
            .get("migrationsExecuted")
            .and_then(|x| x.as_u64())
            .unwrap_or(0) as u32;
        // **The one place `migrationsExecuted` does not mean "ran".** On a skip
        // step it is the number of history rows written, and reporting those
        // as applied is the single most misleading thing this command could
        // say.
        match step {
            flywaycli::Step::Skip { .. } => skipped += n,
            _ => executed += n,
        }
        if let Some(t) = v.get("targetSchemaVersion").and_then(|x| x.as_str()) {
            reached = Some(t.to_string());
        }
        // Best effort by construction: only the trailing unbounded step batches
        // an `info`, and a reading that could not be read is a reason to ask
        // again, never a reason to report a successful apply as failed.
        if let Ok(r) = flywaycli::Reading::of(&out.stdout) {
            info = Some(r);
        }
        done += 1;
    }

    Ok(Applied {
        executed,
        skipped,
        target: reached,
        info,
        steps: planned,
    })
}

/// What a repair did, and the list as it is now.
///
/// Flattened, so the frontend reads `removed` / `deleted` / `aligned` exactly
/// where it always has, and `info` is simply one more field.
#[derive(Debug, Clone, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RepairOutcome {
    #[serde(flatten)]
    pub repaired: flywaycli::Repaired,
    /// From the `info` that ran in the same invocation. `None` only when that
    /// could not be read, which is a reason to ask again rather than to call
    /// the repair a failure.
    pub info: Option<flywaycli::Reading>,
}

/// Repair this environment's schema history.
///
/// **This does not undo anything.** Flyway's repair rewrites the history
/// table: it removes failed entries, marks deleted ones, and realigns
/// checksums. The database itself is untouched — measured, not assumed, on
/// 2026-09-16 against the fixture, where repairing a failed `ALTER TABLE` left
/// every column exactly as it was and moved the migration back to `Pending`.
///
/// That is the whole reason the confirmation in front of this is worded the
/// way it is. A migration that applied three of its five statements before
/// failing still applied them, and the next apply will run it again from the
/// first.
///
/// Guarded exactly as `flyway_migrate` is.
#[tauri::command]
async fn flyway_repair(
    app: tauri::AppHandle,
    project_id: String,
    environment: String,
    confirmed: flyway::Confirmed,
    program: String,
    // Not repair's business — it steers the `info` that follows in the same
    // invocation, so the refreshed list is the one the pane was showing.
    // Measured harmless on a batched `repair info` (13.5.0, 2026-10-19).
    out_of_order: bool,
) -> Result<RepairOutcome, String> {
    let (path, project, profiles) = flyway_target(&app, &project_id)?;
    if let Some(reason) = flyway::write_refusal(
        &project,
        &environment,
        &confirmed,
        &profiles,
        flyway::Write::Repair,
    ) {
        logbook::warn("flyway", "repair refused before it started");
        return Err(reason);
    }

    logbook::info("flyway", format!("repairing {environment}"));
    // The refresh rides along: one JVM instead of two (Stage 24 §2.1).
    let out = flywaycli::run(
        &program_or_default(program),
        std::path::Path::new(&path),
        &environment,
        &["repair", "info"],
        flywaycli::out_of_order_flag(out_of_order),
    )
    .await?;

    // Before the success shape, always.
    if let Some(c) = flywaycli::complaint(&out.stdout) {
        logbook::warn("flyway", "repair refused by Flyway");
        return Err(c.message);
    }
    if !out.ok() {
        return Err(format!(
            "Flyway exited with {}. {}",
            out.code
                .map(|c| c.to_string())
                .unwrap_or("no status".into()),
            out.stderr.trim()
        ));
    }
    Ok(RepairOutcome {
        repaired: flywaycli::repaired(&out.stdout)?,
        info: flywaycli::Reading::of(&out.stdout).ok(),
    })
}

/// A project's path, the project as the file reads **now**, and the saved
/// connections to match its environments against.
///
/// Re-reading rather than remembering is the point: the TOML lives in a
/// repository and changes with the branch.
fn flyway_target(
    app: &tauri::AppHandle,
    project_id: &str,
) -> Result<(String, flyway::Project, Vec<ConnProfile>), String> {
    let dir = config_dir(app)?;
    let stored = flywaystore::load(&dir)
        .projects
        .into_iter()
        .find(|p| p.id == project_id)
        .ok_or_else(|| "That Flyway project is no longer in the list.".to_string())?;
    let project = read_project(&stored.path)?;
    Ok((stored.path, project, profiles::load(&dir).profiles))
}

// ------------------------------------------------------------- the logbook

/// One thing the frontend saw.
#[derive(serde::Deserialize)]
#[serde(rename_all = "camelCase")]
struct Note {
    level: String,
    area: String,
    message: String,
}

/// Record what the frontend saw.
///
/// **A batch**, because the renderer logs every command it sends and one IPC
/// call per log line would double the traffic across the boundary for no gain.
/// A failure is sent as a batch of one, immediately, since the interesting
/// case is the log line written just before something stopped working.
///
/// The level and the area are checked rather than trusted: a renderer that has
/// gone wrong should not be able to fill the log with entries claiming to be
/// something they are not. `MAX_BATCH` is the same argument — a runaway loop
/// in the UI must not be able to push anything useful out of the ring in one
/// call.
#[tauri::command]
fn log_notes(entries: Vec<Note>) {
    const MAX_BATCH: usize = 200;
    for note in entries.into_iter().take(MAX_BATCH) {
        let level = match note.level.as_str() {
            "error" => logbook::Level::Error,
            "warn" => logbook::Level::Warn,
            "debug" => logbook::Level::Debug,
            _ => logbook::Level::Info,
        };
        // One vocabulary, so a log can be read by area. Anything else is `ui`,
        // which is where an unexpected one came from anyway.
        let area = match note.area.as_str() {
            "ui" | "flyway" | "mysql" | "elastic" | "mcp" | "update" | "app" => note.area.as_str(),
            _ => "ui",
        };
        logbook::note(level, area, note.message);
    }
}

/// Everything a maintainer needs to read a problem that happened somewhere
/// else: what this build is, what Flyway resolution sees right now, and what
/// the app has been doing.
///
/// **The log is history; the Flyway part is a live probe.** Both are wanted —
/// "it failed an hour ago" and "here is what it does when I press it" are
/// different questions.
#[tauri::command]
async fn diagnostics(state: State<'_, AppState>, program: String) -> Result<String, String> {
    Ok(logbook::report(
        &flywaycli::probe(&program).await,
        &schema::describe_cache(&state).await,
        &schema::describe_tabs(&state).await,
    ))
}

/// Save over an existing file. `expect_mtime` is what we saw when the file was
/// opened; a mismatch returns `Conflict` instead of overwriting someone's work.
#[tauri::command]
fn save_file(
    path: String,
    contents: String,
    expect_mtime: Option<u64>,
    line_ending: String,
    bom: bool,
) -> Result<SaveOutcome, String> {
    files::save_file(
        std::path::Path::new(&path),
        &contents,
        expect_mtime,
        &line_ending,
        bom,
    )
}

/// Save As: pick a destination and write it, returning the new identity so the
/// tab can retitle itself.
#[tauri::command]
async fn save_file_dialog(
    app: tauri::AppHandle,
    suggested_name: String,
    contents: String,
    line_ending: String,
    bom: bool,
) -> Result<Option<SavedFile>, String> {
    let mut builder = app.dialog().file().set_file_name(&suggested_name);
    for spec in files::supported_file_types() {
        let exts: Vec<&str> = spec.extensions.iter().map(String::as_str).collect();
        builder = builder.add_filter(&spec.label, &exts);
    }

    let (tx, rx) = tokio::sync::oneshot::channel();
    builder.save_file(move |picked| {
        let _ = tx.send(picked);
    });
    let picked = rx
        .await
        .map_err(|_| "The file dialog closed unexpectedly.".to_string())?;

    let Some(file_path) = picked else {
        return Ok(None); // user cancelled
    };
    let path = file_path
        .into_path()
        .map_err(|e| format!("Unsupported file path: {e}"))?;

    // The native dialog already handled any overwrite confirmation, so there is
    // no mtime expectation to check here.
    match files::save_file(&path, &contents, None, &line_ending, bom)? {
        SaveOutcome::Saved { mtime_ms } => Ok(Some(SavedFile {
            path: path.to_string_lossy().into_owned(),
            name: path
                .file_name()
                .and_then(|n| n.to_str())
                .unwrap_or("untitled")
                .to_string(),
            mtime_ms,
        })),
        SaveOutcome::Conflict { .. } => {
            Err("The destination changed while saving. Try again.".into())
        }
    }
}

/// Choose the TLS backend, once, before anything opens a connection.
///
/// **This is not optional, and its absence was a latent crash.** `reqwest` is
/// built with `rustls-no-provider` — chosen so that `aws-lc-rs`, which needs
/// cmake and NASM, stays out of the Windows build — and that feature makes the
/// caller responsible for installing a crypto provider. Nothing did, so the
/// first `Client::new()` would have panicked: the assistant's first request on
/// Linux, where the updater never builds a client because it refuses earlier.
///
/// Found by a unit test in `httpsql`, not by using the app.
///
/// Idempotent by design: `install_default` returns `Err` if a provider is
/// already set, which is a fact rather than a failure.
///
/// Public because integration tests build their own `reqwest` clients without
/// ever calling [`run`], so they hit the same panic. Sharing the one function
/// keeps the test's TLS setup identical to the app's rather than merely similar.
pub fn install_tls() {
    let _ = rustls::crypto::ring::default_provider().install_default();
}

/// The licence notices this build is obliged to carry.
///
/// Generated per target at package time by `scripts/attribution.mjs` and shipped
/// as a bundle resource, because a file that lives only in the repository
/// discharges nothing for someone who installed the `.deb`.
///
/// A build run straight from a source tree may not have one — the generator is
/// part of packaging, not of `cargo run` — so the absence says what to do rather
/// than reading as a failure.
#[tauri::command]
fn third_party_licenses(app: tauri::AppHandle) -> Result<String, String> {
    let path = app
        .path()
        .resolve(LICENSES_FILE, tauri::path::BaseDirectory::Resource)
        .map_err(|e| format!("Cannot locate {LICENSES_FILE}: {e}"))?;

    std::fs::read_to_string(&path).map_err(|_| {
        format!(
            "This build carries no licence file. It is generated when the app is              packaged; from a source tree, run:\n\n    npm run attribution\n\n             Expected at {}",
            path.display()
        )
    })
}

/// Ask the update endpoint whether there is anything newer.
///
/// Errors are *returned*, never thrown away: a check that fails silently is
/// indistinguishable from a check that found nothing, and the difference
/// matters when someone is waiting for a fix.
///
/// **And every outcome is written to the logbook**, which is the lesson of
/// 2026-09-17: a release went out, the update did not appear, and nothing
/// anywhere recorded why. The boot check is silent on purpose — it must not
/// interrupt — but silent to the *user* and silent in the *log* are different
/// promises, and only the first one was intended. The `api.ts` funnel records
/// that the command ran and how long it took; this is the one command where
/// the answer is the diagnostic, so the answer is what gets written.
///
/// Four distinguishable lines, because they need four different replies: this
/// build cannot update at all; the endpoint has nothing newer; the endpoint is
/// offering something; the check never completed. Before this they were one
/// absence.
#[tauri::command]
async fn update_check(app: tauri::AppHandle) -> Result<update::UpdateStatus, String> {
    let current = app.package_info().version.to_string();
    if !update::supported() {
        logbook::info("update", update::cannot_update(&current));
        return Ok(update::UpdateStatus::Unsupported {
            reason: update::UNSUPPORTED_REASON.into(),
        });
    }
    #[cfg(target_os = "windows")]
    {
        use tauri_plugin_updater::UpdaterExt;
        let updater = app.updater().map_err(|e| {
            logbook::error("update", format!("no updater in this build: {e}"));
            e.to_string()
        })?;
        return match updater.check().await {
            Ok(Some(u)) => {
                logbook::info("update", update::checked(&current, Some(&u.version)));
                Ok(update::UpdateStatus::Available {
                    current,
                    version: u.version.clone(),
                    notes: u.body.clone(),
                    date: u.date.map(|d| d.to_string()),
                })
            }
            Ok(None) => {
                logbook::info("update", update::checked(&current, None));
                Ok(update::UpdateStatus::UpToDate { current })
            }
            // Offline is ordinary and the frontend stays quiet about it, which
            // is right. A line here is what makes "quiet" recoverable: a
            // proxy, a DNS failure or an unreachable endpoint all look
            // identical from the outside, and identical to nothing being
            // released.
            Err(e) => {
                logbook::warn("update", format!("the check did not complete: {e}"));
                Err(e.to_string())
            }
        };
    }
    #[cfg(not(target_os = "windows"))]
    Ok(update::UpdateStatus::UpToDate { current })
}

/// Download and apply the update. **Only ever called after the user agreed.**
///
/// Re-checks rather than holding the handle from `update_check` across the
/// dialog. One extra request buys no cross-command state to keep in sync and
/// no chance of applying a stale result; and if a newer release appeared while
/// the dialog was open, installing *that* is the right answer anyway.
///
/// Windows exits the app to run the installer, so this may never return.
#[tauri::command]
async fn update_install(app: tauri::AppHandle) -> Result<(), String> {
    if !update::supported() {
        return Err(update::UNSUPPORTED_REASON.into());
    }
    #[cfg(target_os = "windows")]
    {
        use tauri_plugin_updater::UpdaterExt;
        let updater = app.updater().map_err(|e| e.to_string())?;
        let Some(u) = updater.check().await.map_err(|e| e.to_string())? else {
            return Err("There is no update to install.".into());
        };
        u.download_and_install(|_, _| {}, || {})
            .await
            .map_err(|e| e.to_string())?;
        return Ok(());
    }
    #[cfg(not(target_os = "windows"))]
    {
        let _ = app;
        Err(update::UNSUPPORTED_REASON.into())
    }
}

// -------------------------------------------------------------------- MCP server
//
// Everything here is off until the user turns it on. See `mcp.rs` for why a
// listening socket is acceptable in an app whose oldest rule is that nothing
// runs without the person at the keyboard pressing run.

/// Start or restart the MCP server on `port`.
///
/// Fails loudly on a busy port rather than logging: the switch in Settings has
/// to be able to say why it did not turn on.
#[tauri::command]
async fn mcp_start(
    app: tauri::AppHandle,
    state: State<'_, mcp::McpState>,
    port: u16,
) -> Result<mcp::McpStatus, String> {
    mcp::start(&app, &state, port).await
}

#[tauri::command]
async fn mcp_stop(state: State<'_, mcp::McpState>) -> Result<mcp::McpStatus, String> {
    mcp::stop(&state).await;
    Ok(state.status().await)
}

#[tauri::command]
async fn mcp_status(state: State<'_, mcp::McpState>) -> Result<mcp::McpStatus, String> {
    Ok(state.status().await)
}

/// Which connection an MCP client sees. Pushed by the frontend when the user
/// switches, because "the connection you are looking at" is a fact only the UI
/// holds — see the `Focus` docs for why no other command works this way.
#[tauri::command]
async fn mcp_set_focus(
    state: State<'_, mcp::McpState>,
    connection_id: Option<String>,
) -> Result<(), String> {
    state.set_focus(connection_id).await;
    Ok(())
}

/// What the editor did with a `put_notes`.
///
/// The other half of the one tool that writes: the merge happens against the
/// open buffer, so only the window knows the answer, and the waiting call
/// cannot be answered from anywhere else.
#[tauri::command]
async fn mcp_notes_landed(
    state: State<'_, mcp::McpState>,
    request: String,
    outcome: mcp::NotesOutcome,
) -> Result<(), String> {
    state.notes_landed(request, outcome).await;
    Ok(())
}

/// The window's answer to a Stage 36 workspace question.
///
/// Tab titles and results exist only in the frontend, so `list_tabs` and
/// `read_tab` ask and wait here. A late answer is dropped rather than
/// resolving anything — the asker has already been told it got nothing.
#[tauri::command]
async fn mcp_workspace_answered(
    state: State<'_, mcp::McpState>,
    request: String,
    answer: mcp::WorkspaceAnswer,
) -> Result<(), String> {
    state.workspace_answered(request, answer).await;
    Ok(())
}

/// The bearer token, minted on first read. Returned so Settings can show it
/// and copy it into a client's config — it is a credential for this machine's
/// own loopback port, and the user is the only one who can put it anywhere.
#[tauri::command]
fn mcp_token() -> Result<String, String> {
    mcp::token()
}

/// Mint a new token, **and restart the server if it is running**.
///
/// `start` reads the token once and holds it for the listener's life, so
/// regenerating without a restart would leave the old token in force while
/// Settings displayed the new one — the worst kind of security control, the
/// sort that reports success and changes nothing.
#[tauri::command]
async fn mcp_regenerate_token(
    app: tauri::AppHandle,
    state: State<'_, mcp::McpState>,
) -> Result<String, String> {
    let token = mcp::regenerate()?;
    if let Some(port) = state.status().await.port {
        mcp::start_with_token(&app, &state, port, token.clone()).await?;
    }
    Ok(token)
}

pub fn run() {
    // Before any client is built, by anything.
    install_tls();

    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_updater::Builder::new().build())
        .manage(AppState::default())
        .manage(mcp::McpState::default())
        .invoke_handler(tauri::generate_handler![
            connect,
            connect_saved,
            disconnect,
            list_connections,
            list_profiles,
            save_profile,
            delete_profile,
            reorder_profiles,
            flyway_pick_project,
            flyway_projects,
            flyway_add_project,
            flyway_remove_project,
            flyway_select_environment,
            dictionary_open,
            dictionary_create,
            dictionary_pick,
            dictionary_check,
            dictionary_marks,
            dictionary_merge,
            flyway_info,
            flyway_fingerprint,
            flyway_migrate,
            flyway_repair,
            open_tab,
            close_tab,
            use_database,
            tab_status,
            run_script,
            diagnose_statement,
            cancel_query,
            lint_sql,
            list_tables,
            list_columns,
            schema_names,
            refresh_schema,
            list_routines,
            routine_ddl,
            table_ddl,
            third_party_licenses,
            assistant_status,
            assistant_set_key,
            assistant_send,
            flyway_version,
            flyway_last_run,
            flyway_plan,
            assistant_cli_probe,
            assistant_cli_send,
            assistant_cli_cancel,
            remember_proposal,
            history_search,
            history_clear,
            load_session,
            save_session,
            prefs_load,
            prefs_save,
            export_catalogue,
            export_destination,
            sqlfiles_scan,
            sqlfiles_pick_folder,
            sqlfiles_run,
            sqlfiles_run_cancel,
            export_schema,
            export_schema_cancel,
            app_defaults,
            generate_select,
            generate_drop,
            generate_call,
            export_csv,
            export_inserts,
            clipboard_text,
            export_rerun,
            export_sets_destination,
            export_sets,
            export_rerun_sets,
            statement_at_cursor,
            split_statements,
            format_sql,
            supported_file_types,
            open_file_dialog,
            read_file,
            save_file,
            save_file_dialog,
            update_check,
            update_install,
            mcp_start,
            mcp_stop,
            mcp_status,
            mcp_set_focus,
            mcp_notes_landed,
            mcp_workspace_answered,
            mcp_token,
            mcp_regenerate_token,
            log_notes,
            diagnostics,
            workload_read,
            workload_indexes,
            workload_baseline_set,
            workload_baseline_clear,
        ])
        // Where the window was last time.
        //
        // `Moved` and `Resized` only note it in memory; the file is written
        // when the window is asked to close. See `windowstate` for why that
        // trade is the right way round, and why this is fifty lines rather
        // than a plugin.
        .on_window_event(|window, event| match event {
            tauri::WindowEvent::Moved(_) | tauri::WindowEvent::Resized(_) => {
                windowstate::remember(window);
            }
            tauri::WindowEvent::CloseRequested { .. } => {
                if let Ok(dir) = config_dir(&window.app_handle().clone()) {
                    windowstate::persist(window, &dir);
                }
            }
            _ => {}
        })
        .setup(|app| {
            // The first thing the app does, so a failure in anything after it
            // has a line above it saying what version failed where.
            if let Ok(dir) = config_dir(&app.handle().clone()) {
                logbook::open_in(&dir);
            }
            logbook::info(
                "app",
                format!(
                    "db-query {} starting on {} {}",
                    env!("CARGO_PKG_VERSION"),
                    std::env::consts::OS,
                    std::env::consts::ARCH
                ),
            );
            // Before the window is shown, so it does not visibly jump from
            // the configured default to where it was left.
            // `get_webview_window` rather than `get_window`: the latter is
            // behind tauri's `unstable` feature, and a window position is not
            // a reason to turn that on. `Webview::window()` hands back the
            // same `Window` the event handler above is given.
            if let (Ok(dir), Some(view)) = (
                config_dir(&app.handle().clone()),
                app.get_webview_window("main"),
            ) {
                windowstate::restore(&view.as_ref().window(), &dir);
            }
            Ok(())
        })
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}

#[cfg(test)]
mod tests {
    use super::*;

    /// **The other half of the boundary**: the payload the renderer sends for
    /// one row's decision, deserialised by the type the command declares.
    ///
    /// Asserted against literal JSON for the same reason as
    /// `the_wire_shape_is_what_the_frontend_reads` in `flywaycli`: a `Decision`
    /// value built in Rust proves nothing about what serde will accept, and the
    /// UI tests cannot help because they stub the command away.
    #[test]
    fn a_decision_is_read_from_the_shape_the_renderer_sends() {
        let decided: Vec<Decision> = serde_json::from_str(
            r#"[{"version":"2","action":"skip"},{"version":"3","action":"run"}]"#,
        )
        .expect("the renderer's shape");
        assert_eq!(decided.len(), 2);
        assert_eq!(decided[0].version, "2");
        assert_eq!(decided[0].action, flywaycli::Action::Skip);
        assert_eq!(decided[1].action, flywaycli::Action::Run);
        // And an action Flyway's vocabulary does not have is refused rather
        // than quietly read as one of ours.
        assert!(
            serde_json::from_str::<Vec<Decision>>(r#"[{"version":"2","action":"maybe"}]"#).is_err()
        );
    }

    /// **Where the statement under the cursor sits**, not just what it says.
    ///
    /// The offset is what lets a result point back at the SQL that produced
    /// it: the frontend keeps it, adds each statement's own span, and can then
    /// select that statement in the editor.
    #[test]
    fn the_statement_under_the_cursor_says_where_it_starts() {
        // The span is the statement's *code*: the terminator is not part of
        // it, so what is offered — and what the editor will select — stops
        // before the `;`.
        let sql = "SELECT 1;\nSELECT 2;\n";
        let first = statement_at_cursor(sql.into(), 0).unwrap().unwrap();
        assert_eq!(first.sql, "SELECT 1");
        assert_eq!(first.start, 0);

        // A cursor inside the second statement gets the second statement, and
        // the offset lands on it rather than near it.
        let second = statement_at_cursor(sql.into(), 12).unwrap().unwrap();
        assert_eq!(second.sql, "SELECT 2");
        assert_eq!(
            &sql[second.start..second.start + second.sql.len()],
            "SELECT 2"
        );
    }

    /// A `DELIMITER` block makes the whole buffer the unit of work, and it
    /// starts at the beginning of it.
    #[test]
    fn a_delimiter_script_starts_at_zero() {
        let sql = "DELIMITER $$\nCREATE PROCEDURE p() BEGIN SELECT 1; END$$\nDELIMITER ;\n";
        let at = statement_at_cursor(sql.into(), 30).unwrap().unwrap();
        assert_eq!(at.start, 0);
        assert_eq!(at.sql, sql);
    }

    /// The value comes from Flyway's own output and travels as its own argv
    /// entry — but a value that could be read as *another flag* is refused
    /// rather than passed on trust. `latest` and `current` are Flyway's own
    /// keywords and are deliberately not accepted: this button means "up to
    /// this row", and anything else would be a different promise.
    #[test]
    fn anything_that_is_not_a_version_sends_nothing() {
        for odd in [
            "-outOfOrder=true",
            "--help",
            "latest",
            "current",
            "4; rm -rf /",
            "4 5",
            "$(whoami)",
            "../../etc/passwd",
        ] {
            assert!(
                flywaycli::target_flag(Some(odd)).is_empty(),
                "{odd:?} must not become a flag"
            );
        }
    }
}
