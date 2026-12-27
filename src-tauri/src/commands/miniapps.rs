//! Mini-App CRUD commands + headless status probe.
//!
//! Thin wrappers over `storage::miniapps`, mirroring the command-library
//! trio (list / get / save / delete). A mini-app is persisted exactly as
//! typed by the editor.
//!
//! `run_miniapp_status_probe` runs a [`StatusSourceRecord`] (a `commandRef`
//! to an existing library command, or an `inline` script) HEADLESSLY and
//! returns the extracted status fields. It mirrors the headless execution
//! path shared by the scheduler (`core::scheduler::fire`) and the HTTP-API
//! handler (`core::http_server::handlers`):
//! [`ExecuteRequest::for_command`] + [`RunOptions`] (`silent: true`,
//! `capture_output: true`) + [`executor::spawn_execution_with_completion`]
//! over a `oneshot` channel.
//!
//! History avoidance: the executor NEVER writes to `history_events` itself —
//! a History row is the CALLER's responsibility (the frontend `commandRunner`
//! pre-inserts one; the HTTP-API handler calls `record_command_run_started`).
//! The probe simply never invokes a History function, so no row is created.
//! `silent: true` additionally suppresses the `execution-event` stream so no
//! UI OutputPanel opens for the probe.
//!
//! Every handler returns `Result<T, String>` and accesses the DB through
//! `State<'_, DbPool>` (`pool.inner()`).

use std::collections::{BTreeMap, HashSet, VecDeque};
use std::sync::Arc;
use std::time::{Duration, Instant};

use serde::{Deserialize, Serialize};
use sysinfo::{Pid, ProcessesToUpdate, System};
use tauri::{AppHandle, State};
use tokio::sync::oneshot;

use crate::core::executor::{
    self, CapturedStream, ExecuteRequest, ExecutorState, NodeOutcome, RunOptions, TerminalStatus,
};
use crate::core::parser::{self, CommandTemplate};
use crate::core::redact;
use crate::storage::commands as storage_commands;
use crate::storage::commands::{CommandRecord, VariableSpec};
use crate::storage::miniapps as storage_miniapps;
use crate::storage::miniapps::{HttpProbeMethod, HttpProbeSpec, StatusSourceRecord};
use crate::storage::DbPool;

#[tauri::command]
pub async fn list_miniapps(
    pool: State<'_, DbPool>,
) -> Result<storage_miniapps::MiniAppListResult, String> {
    // `list_all_detailed` (not `list_all`) so the renderer also learns about
    // rows this build cannot decode (e.g. saved by a newer build) — the UI
    // warns about them instead of silently hiding them.
    storage_miniapps::list_all_detailed(pool.inner()).await
}

#[tauri::command]
pub async fn get_miniapp(
    pool: State<'_, DbPool>,
    id: String,
) -> Result<Option<storage_miniapps::MiniAppRecord>, String> {
    storage_miniapps::get(pool.inner(), &id).await
}

#[tauri::command]
pub async fn save_miniapp(
    app: AppHandle,
    pool: State<'_, DbPool>,
    miniapp: storage_miniapps::MiniAppRecord,
) -> Result<(), String> {
    storage_miniapps::upsert(pool.inner(), &miniapp).await?;
    // A favorite toggle / rename must be reflected in the tray "Mini-Apps"
    // submenu — mirrors `upsert_command`/`upsert_workflow`.
    crate::platform::tray::rebuild_favorites(&app).await;
    Ok(())
}

#[tauri::command]
pub async fn delete_miniapp(
    app: AppHandle,
    pool: State<'_, DbPool>,
    id: String,
) -> Result<(), String> {
    storage_miniapps::delete(pool.inner(), &id).await?;
    crate::platform::tray::rebuild_favorites(&app).await;
    Ok(())
}

/// Open (or focus) the standalone runner window for mini-app `id`. Called by
/// the Library's "Run" action AND by the tray's "Mini-Apps" submenu — both
/// entry points converge on the same window-per-id lifecycle
/// (`platform::miniapp_window::open`), so a mini-app already open in its own
/// window is simply focused rather than duplicated regardless of which path
/// triggered it.
#[tauri::command]
pub fn open_miniapp_window(app: AppHandle, id: String) -> Result<(), String> {
    crate::platform::miniapp_window::open(&app, &id)
}

/// Input for a headless status probe: what to run plus optional variable
/// values. `source` mirrors the TS `StatusSource` union (`commandRef` reuses
/// an existing library command by id; `inline` carries a self-contained
/// script). `variable_values` is optional — a probe with no variables omits
/// it, and `#[serde(default)]` deserialises that to an empty map.
#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct StatusProbeInput {
    pub source: StatusSourceRecord,
    #[serde(default)]
    pub variable_values: BTreeMap<String, String>,
}

/// Result of a headless status probe. `fields` / `return_value` come from the
/// command's output-schema extraction (empty / `None` when there is no schema
/// or extraction failed); `stdout_tail` carries a trimmed slice of the run's
/// captured stdout so a no-schema probe can still surface a raw status string
/// (e.g. the `connected` / `disconnected` line a probe echoes). Mirrors the
/// TS `StatusProbeResult` interface.
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct StatusProbeResult {
    /// Terminal disposition of the run, using the same vocabulary as the
    /// HTTP-API handler: `"succeeded"` (clean exit 0), `"cancelled"`, or
    /// `"failed"` (non-zero exit / signal / wait error).
    pub status: String,
    pub exit_code: Option<i32>,
    /// Extracted output-schema fields. Empty when the command declared no
    /// schema or extraction failed — a status widget maps these through its
    /// `StatusMapping`.
    pub fields: BTreeMap<String, serde_json::Value>,
    /// The command's chosen return value, or `None` when there was no
    /// extraction.
    pub return_value: Option<serde_json::Value>,
    pub stdout_tail: Option<String>,
}

/// Run a Mini-App status source headlessly and return its extracted status.
///
/// The run is SILENT (no `execution-event` stream, so no OutputPanel opens)
/// and does NOT create a History row (the executor never writes History; this
/// command never calls a History function). Admin elevation is unavailable in
/// headless mode — a referenced command with `run_as_admin` is rejected up
/// front, and an `inline` source is always forced to run non-elevated.
#[tauri::command]
pub async fn run_miniapp_status_probe(
    app: AppHandle,
    pool: State<'_, DbPool>,
    state: State<'_, Arc<ExecutorState>>,
    input: StatusProbeInput,
) -> Result<StatusProbeResult, String> {
    // 1. Resolve the command to run from the status source (library command
    //    by id, or a synthetic record built from an inline script). This also
    //    enforces the headless admin-elevation guard.
    let cmd = resolve_status_command(pool.inner(), &input.source).await?;

    // 2. Build a silent, capturing, standalone (non-workflow) headless request
    //    — the exact shape used by the scheduler / HTTP-API paths. The
    //    caller-supplied execution id is generated here (a fresh UUID).
    let execution_id = uuid::Uuid::new_v4().to_string();
    let req = ExecuteRequest::for_command(
        &cmd,
        RunOptions {
            execution_id,
            variable_values: input.variable_values,
            workflow_run_id: None,
            timeout_override: None,
            working_dir_override: None,
            capture_output: true,
            silent: true,
        },
    );

    // 3. Spawn the run and await its terminal outcome over a oneshot channel,
    //    so the result is finalised in the BACKEND (independent of any open UI
    //    window) — exactly like a scheduled fire / API run.
    let (tx, rx) = oneshot::channel::<NodeOutcome>();
    executor::spawn_execution_with_completion(app, state.inner().clone(), req, Some(tx)).await?;
    let outcome = rx
        .await
        .map_err(|_| "status probe: execution completion channel dropped".to_string())?;

    Ok(map_probe_result(&outcome))
}

/// Resolve a [`StatusSourceRecord`] into the [`CommandRecord`] the executor
/// should run.
///
/// - `commandRef`: load the library command by id (404-style error when
///   missing) and reject `run_as_admin` (headless cannot prompt for sudo).
/// - `inline`: build a synthetic, never-persisted `CommandRecord` from the
///   inline script fields, forcing `run_as_admin = false`.
///
/// An `http` source never reaches this function: `runStatusProbe` on the
/// frontend dispatches it to `run_miniapp_http_probe` instead — an HTTP
/// request has no shell command to resolve.
async fn resolve_status_command(
    pool: &DbPool,
    source: &StatusSourceRecord,
) -> Result<CommandRecord, String> {
    match source {
        StatusSourceRecord::CommandRef { command_id } => {
            let cmd = storage_commands::find_by_id(pool, command_id)
                .await?
                .ok_or_else(|| format!("status probe: command not found: {command_id}"))?;
            if cmd.run_as_admin {
                return Err(
                    "status probe: admin elevation is not available in headless mode".to_string(),
                );
            }
            Ok(cmd)
        }
        StatusSourceRecord::Inline {
            script,
            shell,
            variables,
        } => {
            // A synthetic, in-memory command for an inline status script. It is
            // never persisted, so the bookkeeping fields (name, timestamps,
            // counts) are inert placeholders; `for_command` only reads the
            // execution-relevant fields (script / shell / variables / target).
            // `run_as_admin` is forced false — headless cannot prompt.
            Ok(CommandRecord {
                id: String::from("miniapp-status-probe"),
                name: String::from("miniapp-status-probe"),
                name_key: None,
                description: None,
                description_key: None,
                icon: None,
                script: script.clone(),
                shell: shell.clone(),
                args: None,
                working_dir: None,
                prompt_working_dir: false,
                env: None,
                tags: Vec::new(),
                category_id: None,
                favorite: false,
                created_at: String::new(),
                updated_at: String::new(),
                last_run_at: None,
                run_count: 0,
                run_as_admin: false,
                variables: variables.clone().unwrap_or_default(),
                timeout_seconds: None,
                output_schema: None,
                scope: None,
                workflow_id: None,
                target: None,
                prompt_ssh_password: false,
                api_slug: None,
                api_enabled: false,
                explorer_enabled: false,
                explorer_path_variable: None,
                sound: None,
            })
        }
        // Defensive unreachable-in-practice arm: the union's `http` variant
        // must not be silently misrouted through the shell executor. The
        // frontend never sends one here; if a future caller does, fail loudly
        // rather than building a bogus command.
        StatusSourceRecord::Http(_) => {
            Err("status probe: http sources are handled by run_miniapp_http_probe".to_string())
        }
        // Defensive unreachable-in-practice arm: a `self` status source is
        // dispatched by the frontend to `run_miniapp_self_metrics`, exactly
        // like HTTP sources. Fail loudly if a future caller bypasses that
        // dispatch rather than silently running the wrong probe.
        StatusSourceRecord::SelfMetrics => {
            Err("status probe: self sources are handled by run_miniapp_self_metrics".to_string())
        }
    }
}

// ===========================================================================
// Built-in self metrics (ProcMix process tree)
// ===========================================================================

/// Shared `sysinfo` snapshot cache. Process CPU usage is calculated from the
/// difference between two refreshes, so the state must live between IPC calls;
/// recreating `System` on every probe would always report zero CPU. The inner
/// value is `None` until the first probe succeeds (system APIs can fail on
/// hardened platforms, and startup must not depend on them).
#[derive(Default)]
pub struct MiniAppSelfMetricsState {
    system: std::sync::Mutex<Option<System>>,
}

impl MiniAppSelfMetricsState {
    pub fn new() -> Self {
        Self::default()
    }
}

/// Upper bound on the process rows exposed through the probe's stdout tail.
/// The table renderer itself caps at 200 rows; matching that here keeps the
/// IPC payload bounded even for panels that do not render every process.
const SELF_METRICS_MAX_PROCESS_ROWS: usize = 200;

/// One bounded, table-ready process row. The name is normalized by the
/// collector so the table's default whitespace parser can always read it.
#[derive(Debug, Clone)]
struct MiniAppProcessRow {
    pid: u32,
    name: String,
    cpu_percent: f64,
    memory_mib: f64,
}

/// Snapshot of the current process tree. CPU percentages use the OS-reported
/// per-process delta and can exceed 100 across cores. Memory is RSS in bytes;
/// the aggregate sums per-process RSS and therefore can double-count shared
/// pages (documented to the user through the editor hint).
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct MiniAppSelfMetrics {
    pid: u32,
    process_count: u64,
    descendant_process_count: u64,
    app_cpu_percent: f64,
    app_memory_bytes: u64,
    descendants_cpu_percent: f64,
    descendants_memory_bytes: u64,
    total_cpu_percent: f64,
    total_memory_bytes: u64,
    total_memory_mib: f64,
}

/// Build a bounded, whitespace-safe process table for the Mini-App table
/// widget. `pid`, `name`, `cpu` and `rss_mib` are intended as columns 0..3.
fn self_metrics_stdout(rows: &[MiniAppProcessRow]) -> String {
    let mut output = String::new();
    for row in rows.iter().take(SELF_METRICS_MAX_PROCESS_ROWS) {
        output.push_str(&row.pid.to_string());
        output.push(' ');
        output.push_str(&row.name);
        output.push(' ');
        output.push_str(&format!("{:.2}", row.cpu_percent));
        output.push(' ');
        output.push_str(&format!("{:.2}", row.memory_mib));
        output.push('\n');
    }
    output
}

/// Refresh the shared snapshot and collect the current root + descendant
/// processes. This is intentionally blocking and is invoked via
/// `spawn_blocking` from the Tauri command: scanning `/proc` (or the platform
/// equivalent) must not stall the async runtime.
fn collect_self_metrics(
    state: &MiniAppSelfMetricsState,
) -> Result<(MiniAppSelfMetrics, Vec<MiniAppProcessRow>), String> {
    let mut cached = state
        .system
        .lock()
        .map_err(|_| "self metrics: system snapshot lock poisoned".to_string())?;
    if cached.is_none() {
        *cached = Some(System::new_all().map_err(|e| format!("self metrics: {e}"))?);
    }
    let Some(system) = cached.as_mut() else {
        return Err("self metrics: system snapshot was not initialized".to_string());
    };
    system.refresh_processes(ProcessesToUpdate::All, true);

    let root_pid = Pid::from_u32(std::process::id());
    let mut children_by_parent: BTreeMap<Pid, Vec<Pid>> = BTreeMap::new();
    for (pid, process) in system.processes() {
        if let Some(parent) = process.parent() {
            children_by_parent.entry(parent).or_default().push(*pid);
        }
    }

    // Breadth-first traversal prevents cyclic/repeated parent metadata from
    // turning into unbounded recursion. A missing root is an error: returning
    // a "successful zero" would look exactly like an idle app.
    system
        .process(root_pid)
        .ok_or_else(|| format!("self metrics: current process {root_pid} not found"))?;
    let mut selected: Vec<Pid> = vec![root_pid];
    let mut seen = HashSet::from([root_pid]);
    let mut queue = VecDeque::from([root_pid]);
    while let Some(parent) = queue.pop_front() {
        for child in children_by_parent.get(&parent).into_iter().flatten() {
            if seen.insert(*child) {
                queue.push_back(*child);
                selected.push(*child);
            }
        }
    }

    let mut rows = Vec::with_capacity(selected.len());
    let mut app_cpu = 0.0_f64;
    let mut app_memory = 0_u64;
    let mut descendants_cpu = 0.0_f64;
    let mut descendants_memory = 0_u64;
    for pid in selected {
        let Some(process) = system.process(pid) else {
            continue;
        };
        let cpu = f64::from(process.cpu_usage());
        let memory = process.memory();
        let name = process
            .name()
            .to_string_lossy()
            .replace(char::is_whitespace, "_");
        rows.push(MiniAppProcessRow {
            pid: pid.as_u32(),
            name,
            cpu_percent: cpu,
            memory_mib: memory as f64 / (1024.0 * 1024.0),
        });
        if pid == root_pid {
            app_cpu = cpu;
            app_memory = memory;
        } else {
            descendants_cpu += cpu;
            descendants_memory = descendants_memory.saturating_add(memory);
        }
    }
    rows.sort_by(|a, b| {
        b.memory_mib
            .total_cmp(&a.memory_mib)
            .then_with(|| a.pid.cmp(&b.pid))
    });

    let total_cpu = app_cpu + descendants_cpu;
    let total_memory = app_memory.saturating_add(descendants_memory);
    let metrics = MiniAppSelfMetrics {
        pid: root_pid.as_u32(),
        process_count: rows.len() as u64,
        descendant_process_count: rows.len().saturating_sub(1) as u64,
        app_cpu_percent: app_cpu,
        app_memory_bytes: app_memory,
        descendants_cpu_percent: descendants_cpu,
        descendants_memory_bytes: descendants_memory,
        total_cpu_percent: total_cpu,
        total_memory_bytes: total_memory,
        total_memory_mib: total_memory as f64 / (1024.0 * 1024.0),
    };
    Ok((metrics, rows))
}

fn metrics_fields(metrics: &MiniAppSelfMetrics) -> BTreeMap<String, serde_json::Value> {
    let fields = [
        ("pid", metrics.pid as f64),
        ("processCount", metrics.process_count as f64),
        (
            "descendantProcessCount",
            metrics.descendant_process_count as f64,
        ),
        ("appCpuPercent", metrics.app_cpu_percent),
        ("appMemoryBytes", metrics.app_memory_bytes as f64),
        (
            "appMemoryMiB",
            metrics.app_memory_bytes as f64 / (1024.0 * 1024.0),
        ),
        ("descendantCpuPercent", metrics.descendants_cpu_percent),
        (
            "descendantMemoryBytes",
            metrics.descendants_memory_bytes as f64,
        ),
        (
            "descendantMemoryMiB",
            metrics.descendants_memory_bytes as f64 / (1024.0 * 1024.0),
        ),
        ("totalCpuPercent", metrics.total_cpu_percent),
        ("totalMemoryBytes", metrics.total_memory_bytes as f64),
        ("totalMemoryMiB", metrics.total_memory_mib),
    ];
    fields
        .into_iter()
        .map(|(name, value)| (name.to_string(), serde_json::Value::from(value)))
        .collect()
}

/// Built-in Mini-App status source (`{ kind: "self" }`). Returns the metrics
/// in `fields` and a bounded process table in `stdoutTail`
/// (`pid name cpu rss_mib`). This never spawns a shell and never writes
/// History; it is safe to poll from both the main window and standalone
/// Mini-App windows because the CPU baseline lives in shared app state.
#[tauri::command]
pub async fn run_miniapp_self_metrics(
    state: State<'_, Arc<MiniAppSelfMetricsState>>,
) -> Result<StatusProbeResult, String> {
    let state = state.inner().clone();
    let (metrics, rows) = tokio::task::spawn_blocking(move || collect_self_metrics(&state))
        .await
        .map_err(|e| format!("self metrics task failed: {e}"))??;

    Ok(StatusProbeResult {
        status: "succeeded".to_string(),
        exit_code: Some(0),
        fields: metrics_fields(&metrics),
        return_value: Some(serde_json::Value::from(metrics.total_cpu_percent)),
        stdout_tail: Some(self_metrics_stdout(&rows)),
    })
}

/// Map a terminal [`NodeOutcome`] into the probe result. `fields` /
/// `return_value` come from the (optional) extraction; `stdout_tail` prefers
/// the executor-retained tail and falls back to the captured stdout lines
/// (non-workflow runs never retain `stdout_tail`, so the capture buffer —
/// always allocated for a probe — is the source for a no-schema probe).
fn map_probe_result(outcome: &NodeOutcome) -> StatusProbeResult {
    let (fields, return_value) = match &outcome.extracted {
        Some(extracted) => (
            extracted.fields.clone(),
            Some(extracted.return_value.clone()),
        ),
        None => (BTreeMap::new(), None),
    };
    StatusProbeResult {
        status: terminal_status_str(outcome).to_string(),
        exit_code: outcome.exit_code,
        fields,
        return_value,
        stdout_tail: probe_stdout_tail(outcome),
    }
}

// ===========================================================================
// HTTP probe (W3 — the `http` status source / widget action variant)
// ===========================================================================

/// Hard cap on the response body an HTTP probe retains: 1 MiB. A larger body
/// is TRUNCATED (with the result's `truncated` flag) rather than buffered —
/// status mappings read short bodies, not downloads, and an unbounded read
/// would let one poll turn into a memory problem.
const HTTP_PROBE_BODY_LIMIT: usize = 1024 * 1024;

/// Fixed transport timeout for one HTTP probe. Not configurable for now — a
/// polling widget already rate-limits itself via its own `intervalMs`, and a
/// hung endpoint must not hold a poller tick open indefinitely.
const HTTP_PROBE_TIMEOUT: Duration = Duration::from_secs(10);

/// Input for a headless HTTP probe: the request template plus optional
/// artifact values. `probe` mirrors the TS `MiniAppHttpSpec` (the shared
/// `http` variant shape); `variable_values` is optional — a probe with no
/// artifacts omits it, and `#[serde(default)]` deserialises that to an empty
/// map.
#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct HttpProbeInput {
    pub probe: HttpProbeSpec,
    #[serde(default)]
    pub variable_values: BTreeMap<String, String>,
}

/// Result of a headless HTTP probe. Shape-compatible with the shell probe's
/// [`StatusProbeResult`] so the frontend's `applyStatusMapping` works
/// unchanged: `fields` carries `statusCode` + `durationMs`, `return_value`
/// the (bounded) response body, `stdout_tail` always `null` (nothing was
/// captured from a terminal). `truncated` flags a body cut at
/// [`HTTP_PROBE_BODY_LIMIT`].
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct HttpProbeResult {
    /// Any received HTTP response is a `"succeeded"` probe — the STATUS CODE
    /// is data for the mapping (`fields.statusCode`), not a transport
    /// verdict. Only transport/config failures throw (see below).
    pub status: String,
    /// Synthetic: a completed request "exits" 0 (mirrors a clean shell exit).
    pub exit_code: Option<i32>,
    pub fields: BTreeMap<String, serde_json::Value>,
    pub return_value: Option<serde_json::Value>,
    pub stdout_tail: Option<String>,
    pub truncated: bool,
}

/// Resolved (substituted) HTTP probe, ready to execute.
#[derive(Debug, Clone)]
struct ResolvedHttpProbe {
    url: String,
    method: HttpProbeMethod,
    headers: BTreeMap<String, String>,
    body: Option<String>,
}

/// Substitute `${name}` (and `${name:default}`) in ONE template string using
/// the same `core::parser` substitution scripts run through. No `VariableSpec`
/// defaults exist on an http spec — a missing entry is a hard error, exactly
/// like an inline script with an unknown reference.
fn substitute_http_text(input: &str, values: &BTreeMap<String, String>) -> Result<String, String> {
    let empty = BTreeMap::new();
    let template = CommandTemplate {
        script: input,
        args: &[],
        working_dir: None,
        env: &empty,
        variables: &[],
    };
    parser::resolve(&template, values)
        .map(|resolved| resolved.script)
        .map_err(|e| format!("http probe: {e}"))
}

/// Substitute artifacts into the probe template: the url, every header VALUE
/// (keys stay literal — the same env-keys-are-literal convention
/// `core::parser` applies to command env) and the body.
fn resolve_http_probe(
    probe: &HttpProbeSpec,
    values: &BTreeMap<String, String>,
) -> Result<ResolvedHttpProbe, String> {
    let headers_env = probe.headers.clone().unwrap_or_default();
    let template = CommandTemplate {
        script: &probe.url,
        args: &[],
        working_dir: None,
        env: &headers_env,
        variables: &[],
    };
    let resolved = parser::resolve(&template, values).map_err(|e| format!("http probe: {e}"))?;
    let body = match probe.body.as_deref() {
        Some(body) if !body.is_empty() => Some(substitute_http_text(body, values)?),
        _ => None,
    };
    Ok(ResolvedHttpProbe {
        url: resolved.script,
        method: probe.method,
        headers: resolved.env,
        body,
    })
}

/// Authoring-contract checks mirrored from `validateMiniApp.ts`: a probe body
/// is only allowed for POST, and the SUBSTITUTED url must still be http(s).
/// (The scheme is re-checked after substitution so an artifact that happens to
/// supply a scheme prefix cannot smuggle a non-http URL past the editor-side
/// template check.)
fn ensure_resolved_probe_shape(probe: &ResolvedHttpProbe) -> Result<(), String> {
    let lower = probe.url.trim_start().to_lowercase();
    if !lower.starts_with("http://") && !lower.starts_with("https://") {
        return Err("http probe: url must use the http or https scheme".to_string());
    }
    if probe.method == HttpProbeMethod::Get && probe.body.is_some() {
        return Err("http probe: body is only allowed for POST requests".to_string());
    }
    Ok(())
}

/// Redact every provided artifact value out of an error message before it
/// crosses the IPC boundary. HTTP error text (reqwest embeds the URL in its
/// errors, a header value can leak through a malformed-header diagnostic) is
/// the one place substituted values can surface, so the probe treats EVERY
/// value as secret-shaped and masks verbatim occurrences — including the
/// `secret`-variant artifacts, without needing the VariableSpec machinery the
/// shell probe gets from its command. Longer values are replaced first so a
/// secret that contains a shorter one leaves no partial tail behind.
fn redact_http_error(message: &str, values: &BTreeMap<String, String>) -> String {
    let mut secrets: Vec<String> = values
        .values()
        .filter(|v| !v.trim().is_empty())
        .cloned()
        .collect();
    secrets.sort_by_key(|s| std::cmp::Reverse(s.len()));
    secrets.dedup();
    redact::redact_secrets(message, &secrets)
}

/// Append `chunk` to `body`, cutting at `limit`. Returns `true` when the
/// chunk (or the accumulated body) was TRUNCATED at the cap — the caller
/// records that in the result's `truncated` flag and stops reading.
fn push_bounded(body: &mut Vec<u8>, chunk: &[u8], limit: usize) -> bool {
    if body.len() + chunk.len() > limit {
        let remaining = limit - body.len();
        body.extend_from_slice(&chunk[..remaining]);
        return true;
    }
    body.extend_from_slice(chunk);
    false
}

/// Execute a resolved HTTP probe and map the response into the probe-result
/// shape. Any received HTTP status is a `"succeeded"` probe (the status code
/// lands in `fields.statusCode` for the mapping); transport / config failures
/// throw. The error paths NEVER echo artifact values — `run_miniapp_http_probe`
/// wraps every `Err` through [`redact_http_error`].
async fn execute_http_probe(resolved: ResolvedHttpProbe) -> Result<HttpProbeResult, String> {
    let client = reqwest::Client::builder()
        .timeout(HTTP_PROBE_TIMEOUT)
        .build()
        .map_err(|e| format!("http probe: client build failed: {e}"))?;
    let mut request = match resolved.method {
        HttpProbeMethod::Get => client.get(&resolved.url),
        HttpProbeMethod::Post => client.post(&resolved.url),
    };
    for (name, value) in &resolved.headers {
        request = request.header(name, value);
    }
    if let Some(body) = &resolved.body {
        request = request.body(body.clone());
    }

    let started = Instant::now();
    let mut response = request.send().await.map_err(|e| {
        if e.is_timeout() {
            format!(
                "http probe: request timed out after {}s",
                HTTP_PROBE_TIMEOUT.as_secs()
            )
        } else {
            format!("http probe: {e}")
        }
    })?;
    let status_code = response.status().as_u16();

    // Bounded body read: stop at the cap and flag the cut rather than
    // buffering an unbounded download (or disconnecting the stream early —
    // the connection is dropped when `response` goes out of scope).
    let mut body_bytes: Vec<u8> = Vec::new();
    let mut truncated = false;
    loop {
        match response.chunk().await {
            Ok(Some(chunk)) => {
                if push_bounded(&mut body_bytes, &chunk, HTTP_PROBE_BODY_LIMIT) {
                    truncated = true;
                    break;
                }
            }
            Ok(None) => break,
            Err(e) => return Err(format!("http probe: failed reading response body: {e}")),
        }
    }
    let duration_ms = started.elapsed().as_millis() as u64;

    let mut fields = BTreeMap::new();
    fields.insert(
        "statusCode".to_string(),
        serde_json::Value::from(status_code),
    );
    fields.insert(
        "durationMs".to_string(),
        serde_json::Value::from(duration_ms),
    );
    Ok(HttpProbeResult {
        status: "succeeded".to_string(),
        exit_code: Some(0),
        fields,
        return_value: Some(serde_json::Value::from(String::from_utf8_lossy(
            &body_bytes,
        ))),
        stdout_tail: None,
        truncated,
    })
}

/// Run an HTTP probe headlessly: substitute artifacts into the request
/// template kernel-side, execute it on the existing HTTP stack (reqwest —
/// the same stack the assistant provider uses; never the renderer's
/// `fetch`), and return the probe-shaped result. Validation mirrors
/// `validateMiniApp.ts`; every error message is redacted against the artifact
/// values before it is returned (see [`redact_http_error`]).
#[tauri::command]
pub async fn run_miniapp_http_probe(input: HttpProbeInput) -> Result<HttpProbeResult, String> {
    let HttpProbeInput {
        probe,
        variable_values,
    } = input;
    let resolved = resolve_http_probe(&probe, &variable_values)?;
    if let Err(message) = ensure_resolved_probe_shape(&resolved) {
        return Err(redact_http_error(&message, &variable_values));
    }
    execute_http_probe(resolved)
        .await
        .map_err(|message| redact_http_error(&message, &variable_values))
}

/// Map a [`NodeOutcome`]'s terminal status to the same vocabulary used by the
/// HTTP-API handler (`"succeeded"` / `"cancelled"` / `"failed"`).
fn terminal_status_str(outcome: &NodeOutcome) -> &'static str {
    match outcome.status {
        TerminalStatus::Finished if outcome.exit_code == Some(0) => "succeeded",
        TerminalStatus::Cancelled => "cancelled",
        _ => "failed",
    }
}

/// Best-effort trimmed stdout tail for the probe result.
fn probe_stdout_tail(outcome: &NodeOutcome) -> Option<String> {
    if let Some(tail) = outcome.stdout_tail.as_ref() {
        let trimmed = tail.trim();
        return if trimmed.is_empty() {
            None
        } else {
            Some(trimmed.to_string())
        };
    }
    // Non-workflow runs do not retain `stdout_tail`; reconstruct a tail from
    // the captured stdout lines (`capture_output` was requested).
    let lines = outcome.output.as_ref()?;
    let joined = lines
        .iter()
        .filter(|l| matches!(l.stream, CapturedStream::Stdout))
        .map(|l| l.line.as_str())
        .collect::<Vec<_>>()
        .join("\n");
    let trimmed = joined.trim();
    if trimmed.is_empty() {
        None
    } else {
        Some(trimmed.to_string())
    }
}

// ===========================================================================
// System notification (W5 — `status` widget notify rules)
// ===========================================================================

/// Input for a mini-app system notification. `title` / `body` are `${name}`
/// templates resolved on THIS side through the same `core::parser` scripts
/// run through; `variable_values` carries the current artifact values and
/// `variables` the panel's synthesized artifact specs (a `secret`-variant
/// artifact arrives as a `sensitive` spec — see
/// `utils/miniappInlineCommand` on the frontend — which is what puts its
/// value into the redaction set below).
#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MiniAppNotifyInput {
    pub title: String,
    pub body: String,
    #[serde(default)]
    pub variable_values: BTreeMap<String, String>,
    #[serde(default)]
    pub variables: Vec<VariableSpec>,
}

/// Show a system notification for a mini-app notify-rule transition (W5).
/// The renderer never touches the OS notification API — this command is the
/// single kernel-side path, mirroring the tray's `NotificationExt` handling.
///
/// Best-effort by contract: a failed notification (no daemon, permission
/// denied) is logged and NOT propagated — the status poller must never break
/// because a toast could not be shown.
#[tauri::command]
pub fn miniapp_notify(app: AppHandle, input: MiniAppNotifyInput) -> Result<(), String> {
    let title = sanitize_notify_text(&input.title, &input.variable_values, &input.variables);
    let body = sanitize_notify_text(&input.body, &input.variable_values, &input.variables);
    show_miniapp_notification(&app, &title, &body);
    Ok(())
}

/// Resolve one notification template and redact secrets from the result.
/// A missing variable (an artifact deleted after the rule was written)
/// degrades to the raw template rather than dropping the alert — a
/// notification is best-effort by contract. Sensitive values (secret
/// artifacts) are masked from the resolved text, longest occurrence first.
fn sanitize_notify_text(
    template: &str,
    values: &BTreeMap<String, String>,
    variables: &[VariableSpec],
) -> String {
    let empty = BTreeMap::new();
    let command_template = CommandTemplate {
        script: template,
        args: &[],
        working_dir: None,
        env: &empty,
        variables,
    };
    let resolved = match parser::resolve(&command_template, values) {
        Ok(resolved) => resolved.script,
        Err(_) => template.to_string(),
    };
    let secrets = redact::collect_sensitive_values(variables, values);
    redact::redact_secrets(&resolved, &secrets)
}

/// Desktop: show through the existing notification plugin path. Failure is
/// logged, never propagated — see [`miniapp_notify`].
#[cfg(not(any(target_os = "android", target_os = "ios")))]
fn show_miniapp_notification(app: &AppHandle, title: &str, body: &str) {
    use tauri_plugin_notification::NotificationExt;

    if let Err(e) = app.notification().builder().title(title).body(body).show() {
        tracing::warn!("miniapp notify: failed to show system notification: {e}");
    }
}

/// Mobile: the mini-app runtime does not own a notification path here (the
/// tray handler carries the same gate); the command degrades to a no-op.
#[cfg(any(target_os = "android", target_os = "ios"))]
fn show_miniapp_notification(_app: &AppHandle, _title: &str, _body: &str) {
    tracing::debug!("miniapp notify: system notifications are unavailable on mobile");
}

#[cfg(test)]
mod tests {
    use super::*;

    /// The probe result serialises every field in camelCase so the JS
    /// `StatusProbeResult` interface maps 1:1 — a regression guard matching
    /// the wire-format tests on the storage records.
    #[test]
    fn probe_result_serializes_camelcase() {
        let mut fields = BTreeMap::new();
        fields.insert("state".to_string(), serde_json::json!("connected"));
        let result = StatusProbeResult {
            status: "succeeded".to_string(),
            exit_code: Some(0),
            fields,
            return_value: Some(serde_json::json!("connected")),
            stdout_tail: Some("connected".to_string()),
        };
        let json = serde_json::to_value(&result).unwrap();
        assert_eq!(json["status"], "succeeded");
        assert_eq!(json["exitCode"], 0);
        assert_eq!(json["fields"]["state"], "connected");
        assert_eq!(json["returnValue"], "connected");
        assert_eq!(json["stdoutTail"], "connected");
        // snake_case must NOT leak through.
        assert!(json.get("exit_code").is_none());
        assert!(json.get("return_value").is_none());
        assert!(json.get("stdout_tail").is_none());
    }

    /// `terminal_status_str` mirrors the HTTP-API vocabulary exactly.
    #[test]
    fn terminal_status_classifies_outcome() {
        let mk = |status, code: Option<i32>| NodeOutcome {
            status,
            exit_code: code,
            extracted: None,
            duration_ms: 0,
            output: None,
            stdout_tail: None,
        };
        assert_eq!(
            terminal_status_str(&mk(TerminalStatus::Finished, Some(0))),
            "succeeded"
        );
        assert_eq!(
            terminal_status_str(&mk(TerminalStatus::Finished, Some(1))),
            "failed"
        );
        assert_eq!(
            terminal_status_str(&mk(TerminalStatus::Cancelled, None)),
            "cancelled"
        );
        assert_eq!(
            terminal_status_str(&mk(TerminalStatus::Error, None)),
            "failed"
        );
    }

    /// `probe_stdout_tail` reconstructs a trimmed tail from captured stdout
    /// lines when the executor did not retain `stdout_tail` (the non-workflow
    /// case), and returns `None` for an all-empty capture.
    #[test]
    fn probe_stdout_tail_falls_back_to_capture() {
        use crate::core::executor::CapturedLine;
        let outcome = NodeOutcome {
            status: TerminalStatus::Finished,
            exit_code: Some(0),
            extracted: None,
            duration_ms: 0,
            output: Some(vec![
                CapturedLine {
                    stream: CapturedStream::Stdout,
                    line: "connected".into(),
                },
                CapturedLine {
                    stream: CapturedStream::Stderr,
                    line: "warn".into(),
                },
                CapturedLine {
                    stream: CapturedStream::Stdout,
                    line: "".into(),
                },
            ]),
            stdout_tail: None,
        };
        assert_eq!(probe_stdout_tail(&outcome).as_deref(), Some("connected"));

        let empty = NodeOutcome {
            status: TerminalStatus::Finished,
            exit_code: Some(0),
            extracted: None,
            duration_ms: 0,
            output: Some(vec![]),
            stdout_tail: None,
        };
        assert_eq!(probe_stdout_tail(&empty), None);
    }

    // -- HTTP probe (W3) ---------------------------------------------------

    fn http_spec(url: &str, method: HttpProbeMethod, body: Option<&str>) -> HttpProbeSpec {
        HttpProbeSpec {
            url: url.to_string(),
            method,
            headers: None,
            body: body.map(|b| b.to_string()),
            interval_ms: None,
        }
    }

    /// Artifacts substitute into the url, header VALUES and body via the
    /// same parser the shell probe uses; header KEYS stay literal.
    #[test]
    fn resolve_http_probe_substitutes_artifacts() {
        let spec = HttpProbeSpec {
            url: "https://api.example.com/${host}/status".into(),
            method: HttpProbeMethod::Post,
            headers: Some(BTreeMap::from([
                (
                    "X-Literal-Key".to_string(),
                    "Bearer ${apiToken}".to_string(),
                ),
                ("${dynamic}".to_string(), "stays-literal".to_string()),
            ])),
            body: Some("{\"city\": \"${city}\"}".into()),
            interval_ms: None,
        };
        let values = BTreeMap::from([
            ("host".to_string(), "eu-west".to_string()),
            ("apiToken".to_string(), "sekrit".to_string()),
            ("city".to_string(), "Moscow".to_string()),
            // A header KEY containing a reference stays literal — values
            // only, mirroring the env contract in core::parser.
            ("dynamic".to_string(), "unused".to_string()),
        ]);
        let resolved = resolve_http_probe(&spec, &values).unwrap();
        assert_eq!(resolved.url, "https://api.example.com/eu-west/status");
        assert_eq!(
            resolved.headers.get("X-Literal-Key").map(String::as_str),
            Some("Bearer sekrit")
        );
        assert!(resolved.headers.contains_key("${dynamic}"));
        assert_eq!(resolved.body.as_deref(), Some("{\"city\": \"Moscow\"}"));
    }

    /// A missing artifact value is a hard error (the http spec declares no
    /// `VariableSpec` defaults — same semantics as an inline script with an
    /// unknown reference).
    #[test]
    fn resolve_http_probe_fails_on_missing_variable() {
        let spec = http_spec(
            "https://api.example.com/${host}",
            HttpProbeMethod::Get,
            None,
        );
        let values = BTreeMap::new();
        let err = resolve_http_probe(&spec, &values).unwrap_err();
        assert!(err.contains("host"));
    }

    /// An empty body template on POST resolves to no body; GET + body is the
    /// authoring-contract violation the editor already flags.
    #[test]
    fn ensure_resolved_probe_shape_checks_scheme_and_method() {
        let mut spec = http_spec("https://api.example.com", HttpProbeMethod::Get, None);
        spec.body = Some("payload".into());
        let resolved = resolve_http_probe(&spec, &BTreeMap::new()).unwrap();
        let err = ensure_resolved_probe_shape(&resolved).unwrap_err();
        assert!(err.contains("POST"));

        let ftp = ResolvedHttpProbe {
            url: "ftp://example.com/file".into(),
            method: HttpProbeMethod::Get,
            headers: BTreeMap::new(),
            body: None,
        };
        let err = ensure_resolved_probe_shape(&ftp).unwrap_err();
        assert!(err.contains("http"));

        // A substituted artifact may not smuggle in a non-http scheme either.
        let smuggled = ResolvedHttpProbe {
            url: "file:///etc/passwd".into(),
            method: HttpProbeMethod::Get,
            headers: BTreeMap::new(),
            body: None,
        };
        assert!(ensure_resolved_probe_shape(&smuggled).is_err());
    }

    /// Every artifact value is masked from error text, longest first — the
    /// redaction contract for the one place substituted values can surface
    /// (reqwest embeds the URL in transport errors).
    #[test]
    fn redact_http_error_masks_artifact_values() {
        let values = BTreeMap::from([
            ("token".to_string(), "sekrit-token".to_string()),
            ("host".to_string(), "api.example.com".to_string()),
            ("empty".to_string(), "   ".to_string()),
        ]);
        let redacted = redact_http_error(
            "http probe: error sending request for url (https://api.example.com/x?token=sekrit-token)",
            &values,
        );
        assert!(!redacted.contains("sekrit-token"));
        assert!(redacted.contains(redact::REDACTED));
    }

    /// The bounded-body cap: a chunk that overshoots the limit is cut, the
    /// flag flips, and the retained bytes never exceed the limit.
    #[test]
    fn push_bounded_caps_at_limit() {
        let limit = 10;
        let mut body = Vec::new();
        assert!(!push_bounded(&mut body, &[0_u8; 6], limit));
        assert_eq!(body.len(), 6);
        // 6 + 6 > 10 → keep only the first 4 bytes of the chunk.
        assert!(push_bounded(&mut body, &[1_u8; 6], limit));
        assert_eq!(body.len(), limit);
        assert_eq!(body[6], 1);
        assert_eq!(body[9], 1);
    }

    /// The http result mirrors the shell probe's wire shape (camelCase
    /// `statusCode` / `durationMs` / `returnValue`) plus the `truncated`
    /// flag.
    #[test]
    fn http_probe_result_serializes_camelcase() {
        let mut fields = BTreeMap::new();
        fields.insert("statusCode".to_string(), serde_json::json!(200));
        fields.insert("durationMs".to_string(), serde_json::json!(42));
        let result = HttpProbeResult {
            status: "succeeded".to_string(),
            exit_code: Some(0),
            fields,
            return_value: Some(serde_json::json!("ok")),
            stdout_tail: None,
            truncated: true,
        };
        let json = serde_json::to_value(&result).unwrap();
        assert_eq!(json["status"], "succeeded");
        assert_eq!(json["exitCode"], 0);
        assert_eq!(json["fields"]["statusCode"], 200);
        assert_eq!(json["fields"]["durationMs"], 42);
        assert_eq!(json["returnValue"], "ok");
        assert_eq!(json["stdoutTail"], serde_json::Value::Null);
        assert_eq!(json["truncated"], true);
        assert!(json.get("status_code").is_none());
        assert!(json.get("duration_ms").is_none());
        assert!(json.get("return_value").is_none());
    }

    // -- System notification (W5) ----------------------------------------

    fn sensitive_spec(name: &str) -> VariableSpec {
        VariableSpec {
            name: name.into(),
            default_value: None,
            prompt_at_runtime: false,
            description: None,
            sensitive: true,
        }
    }

    /// Notify templates resolve through the same `core::parser` substitution
    /// scripts run through, and `sensitive` artifact values are masked from
    /// the resolved text.
    #[test]
    fn sanitize_notify_text_substitutes_and_redacts() {
        let values = BTreeMap::from([
            ("host".to_string(), "core-01".to_string()),
            ("token".to_string(), "sekrit-value".to_string()),
        ]);
        let variables = vec![sensitive_spec("token")];
        let resolved =
            sanitize_notify_text("${host} unreachable (token ${token})", &values, &variables);
        assert_eq!(resolved, "core-01 unreachable (token ***)");
    }

    /// A missing variable degrades to the RAW template instead of dropping
    /// the alert — a notification is best-effort by contract.
    #[test]
    fn sanitize_notify_text_degrades_to_raw_template_on_missing_variable() {
        let resolved = sanitize_notify_text("${host} unreachable", &BTreeMap::new(), &[]);
        assert_eq!(resolved, "${host} unreachable");
    }
}
