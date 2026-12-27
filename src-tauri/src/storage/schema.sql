-- Schema for the local SQLite database backing the command library.
-- Applied on every app launch via `CREATE TABLE IF NOT EXISTS` so the
-- migration is idempotent. v0.2.0 will introduce a real schema_version
-- table and incremental migrations; for the MVP a single table is enough.

CREATE TABLE IF NOT EXISTS commands (
  id              TEXT PRIMARY KEY NOT NULL,
  name            TEXT NOT NULL,
  name_key        TEXT,
  description     TEXT,
  description_key TEXT,
  icon            TEXT,
  script          TEXT NOT NULL,
  shell           TEXT,
  args_json       TEXT,
  working_dir     TEXT,
  -- Whether the runner prompts for a working directory before each run
  -- (pre-filling `working_dir`). Default 0. Added in v0.13.1; the companion
  -- idempotent ALTER in db.rs::ensure_commands_columns handles databases
  -- created before this column existed.
  prompt_working_dir INTEGER NOT NULL DEFAULT 0,
  env_json        TEXT,
  tags_json       TEXT NOT NULL DEFAULT '[]',
  category_id     TEXT,
  favorite        INTEGER NOT NULL DEFAULT 0,
  created_at      TEXT NOT NULL,
  updated_at      TEXT NOT NULL,
  last_run_at     TEXT,
  run_count       INTEGER NOT NULL DEFAULT 0,
  -- Whether this command should be spawned with elevated privileges
  -- (sudo on Unix, UAC on Windows). Default 0. Added in v0.2.0; the
  -- companion idempotent ALTER in db.rs::ensure_commands_columns
  -- handles databases created before this column existed.
  run_as_admin    INTEGER NOT NULL DEFAULT 0,
  -- JSON-encoded array of VariableSpec (see storage/commands.rs).
  -- Used by the parser layer to resolve `${name}` / `${name:default}`
  -- references in script, args, workingDir, and env values. Added in
  -- v0.5.0; the companion ALTER in db.rs::ensure_commands_columns
  -- handles databases created before this column existed.
  variables       TEXT NOT NULL DEFAULT '[]',
  -- Optional execution timeout in seconds. NULL means no limit. When
  -- set, the executor kills the spawned process after this many seconds.
  -- Added in v0.6.0; the companion ALTER in db.rs::ensure_commands_columns
  -- handles databases created before this column existed.
  timeout_seconds INTEGER,
  -- JSON-encoded OutputSchemaRecord (see storage/commands.rs). NULL when
  -- the command has no output schema. Consumed by core::extractor after a
  -- run finishes to parse stdout into named fields. Added in v0.7.0; the
  -- companion ALTER in db.rs::ensure_commands_columns handles databases
  -- created before this column existed.
  output_schema   TEXT,
  -- Visibility scope: 'global' (default, shared library) or 'local' (private
  -- to one workflow — hidden from the global library, usable only inside its
  -- owning workflow's editor; see `workflow_id`). Added in v0.7.1; the
  -- companion ALTER in db.rs::ensure_commands_columns handles databases
  -- created before this column existed.
  scope           TEXT NOT NULL DEFAULT 'global',
  -- Owning workflow id for a 'local'-scoped command (NULL for globals). When
  -- the owning workflow is deleted, its local commands are cascade-deleted
  -- (see storage/commands.rs::delete_local_for_workflow). Added in v0.7.1.
  workflow_id     TEXT,
  -- Where the command runs: JSON-encoded ExecutionTarget
  -- ({"kind":"local"} / {"kind":"remote","alias":...} / {"kind":"remotePrompt"}).
  -- NULL means local (legacy rows / commands that never set a target). Added
  -- in v0.9.1; see docs/ssh-remote-execution.md and core::executor::ExecutionTarget.
  target          TEXT,
  -- Whether the runner prompts for an SSH password before each REMOTE run
  -- (password auth). Only the opt-in flag is stored; the password itself is
  -- one-shot and never persisted. Default 0. Added in v0.13.1; the companion
  -- idempotent ALTER in db.rs::ensure_commands_columns handles databases
  -- created before this column existed.
  prompt_ssh_password INTEGER NOT NULL DEFAULT 0,
  -- Optional stable slug used to address this command over the built-in HTTP
  -- API (`POST /api/command/{ref}/run`). NULL = no slug (the endpoint can still
  -- address the command by `id` as a fallback). Uniqueness among non-NULL slugs
  -- is enforced by a PARTIAL unique index created in db.rs::ensure_commands_columns
  -- (AFTER the column is guaranteed to exist — same ordering reason as the
  -- history schedule_id index). Added in v0.10.0; see docs/http-server.md.
  api_slug        TEXT,
  -- Whether this command may be run over the built-in HTTP API. Default 0 —
  -- a command is invisible to the API until the user explicitly opts in. The
  -- companion idempotent ALTER in db.rs::ensure_commands_columns handles
  -- databases created before this column existed. Added in v0.10.0.
  api_enabled     INTEGER NOT NULL DEFAULT 0,
  -- AI-assistant access to this command's completed-run snapshots.
  -- 'inherit' follows the global assistant setting; 'allow' and 'deny'
  -- are explicit per-object overrides ('deny' always wins). Added with an
  -- idempotent ALTER in db.rs for databases created before this column.
  assistant_run_access TEXT NOT NULL DEFAULT 'inherit',
  -- Whether this command appears in the OS file-manager ("Explorer") context
  -- menu. Default 0 — a command is out of the menu until the user opts in. This
  -- is INDEPENDENT of `favorite`. The companion idempotent ALTER in
  -- db.rs::ensure_commands_columns handles databases created before this column
  -- existed. Added in v0.12.x; see docs/shell-integration.md.
  explorer_enabled INTEGER NOT NULL DEFAULT 0,
  -- Optional name of a command variable that should receive the right-clicked
  -- filesystem path (PROCMIX_SELECTED_PATH) when launched from the Explorer
  -- context menu. NULL = the path is only exposed via the reserved
  -- PROCMIX_SELECTED_PATH variable. Added in v0.12.x.
  explorer_path_variable TEXT,
  -- Optional per-command sound-notification override, JSON-encoded
  -- `EntitySoundConfig` ({"success":{…},"error":{…}}). NULL = inherit the
  -- global sound settings for both outcomes. Added in v0.12.x; see
  -- docs/sound-notifications.md and db.rs::ensure_commands_columns.
  sound_config TEXT
);

CREATE INDEX IF NOT EXISTS idx_commands_favorite ON commands(favorite);
CREATE INDEX IF NOT EXISTS idx_commands_last_run_at ON commands(last_run_at);
-- NOTE: `idx_commands_api_slug` is not created here — on a pre-migration
-- database the `api_slug` column may not exist yet. Created in
-- db.rs::ensure_commands_columns, after the column is guaranteed to exist.

-- Action history. Records create/edit/delete/run events for commands so the
-- "History" view can show a paginated, filterable timeline AND so the user
-- can undo an edit / restore a deleted command from the snapshot stored in
-- `payload_json`. `command_name` is denormalised on purpose:
-- (1) filter by name without JOIN, (2) records survive deletion of the
-- referenced command. `kind` is the serde discriminator from
-- HistoryEventPayload. `payload_json` holds the full serialised variant.
-- The dedicated run columns (`execution_id`, `exit_code`, `duration_ms`,
-- `status`) exist so run events can be updated when the Finished/Cancelled
-- bridge event arrives without a JSON decode/encode round-trip.
CREATE TABLE IF NOT EXISTS history_events (
  id            TEXT PRIMARY KEY NOT NULL,
  created_at    TEXT NOT NULL,
  kind          TEXT NOT NULL,
  command_id    TEXT,
  command_name  TEXT NOT NULL,
  payload_json  TEXT NOT NULL,
  execution_id  TEXT,
  exit_code     INTEGER,
  duration_ms   INTEGER,
  status        TEXT,
  -- Denormalised schedule id for `scheduledRun` events (NULL for every other
  -- kind). Lets the schedule view's History tab filter a single schedule's
  -- run history without a JSON scan. Added in v0.8.0; the companion ALTER in
  -- db.rs::ensure_history_columns handles databases created before it existed.
  schedule_id   TEXT
);

CREATE INDEX IF NOT EXISTS idx_history_created_at ON history_events(created_at DESC);
CREATE INDEX IF NOT EXISTS idx_history_kind ON history_events(kind);
CREATE INDEX IF NOT EXISTS idx_history_command_name ON history_events(command_name);
CREATE INDEX IF NOT EXISTS idx_history_execution_id ON history_events(execution_id);
-- NOTE: `idx_history_schedule_id` is not created here — on a pre-migration
-- database the `schedule_id` column may not exist yet. Created in
-- db.rs::ensure_history_columns, after the column is guaranteed to exist.

-- Workflows: the visual-editor automation graphs (v0.5.0). A workflow is a
-- directed graph of nodes (start / command / condition / end) connected by
-- branch-labelled edges. The graph is persisted as two JSON-encoded TEXT
-- columns (`nodes_json`, `edges_json`) decoded by storage/workflows.rs —
-- the same pattern the `commands` table uses for `args_json` / `env_json`.
-- The execution engine (core/workflow.rs) traverses the decoded graph; the
-- visual editor owns the node `position` coordinates carried inside
-- `nodes_json`.
CREATE TABLE IF NOT EXISTS workflows (
  id            TEXT PRIMARY KEY NOT NULL,
  name          TEXT NOT NULL,
  description   TEXT,
  icon          TEXT,
  nodes_json    TEXT NOT NULL DEFAULT '[]',
  edges_json    TEXT NOT NULL DEFAULT '[]',
  tags_json     TEXT NOT NULL DEFAULT '[]',
  category_id   TEXT,
  favorite      INTEGER NOT NULL DEFAULT 0,
  created_at    TEXT NOT NULL,
  updated_at    TEXT NOT NULL,
  last_run_at   TEXT,
  run_count     INTEGER NOT NULL DEFAULT 0,
  -- Optional stable slug used to address this workflow over the built-in HTTP
  -- API (`POST /api/workflow/{ref}/run`). NULL = no slug (the endpoint can still
  -- address it by `id` as a fallback). Uniqueness among non-NULL slugs is
  -- enforced by a PARTIAL unique index created in db.rs::ensure_workflows_columns
  -- (AFTER the column is guaranteed to exist). Added in v0.10.0.
  api_slug      TEXT,
  -- Whether this workflow may be run over the built-in HTTP API. Default 0 —
  -- invisible to the API until the user explicitly opts in. The companion ALTER
  -- in db.rs::ensure_workflows_columns handles older databases. Added in v0.10.0.
  api_enabled   INTEGER NOT NULL DEFAULT 0,
  -- AI-assistant access to this workflow's completed-run snapshots.
  -- Values and inheritance rules mirror commands.assistant_run_access.
  assistant_run_access TEXT NOT NULL DEFAULT 'inherit',
  -- Optional per-workflow sound-notification override, JSON-encoded
  -- `EntitySoundConfig`. NULL = inherit the global sound settings for both
  -- outcomes. Added in v0.12.x; see db.rs::ensure_workflows_columns.
  sound_config  TEXT
);

CREATE INDEX IF NOT EXISTS idx_workflows_favorite ON workflows(favorite);
CREATE INDEX IF NOT EXISTS idx_workflows_last_run_at ON workflows(last_run_at);
-- NOTE: the partial unique index `idx_workflows_api_slug` is created in
-- ensure_workflows_columns (AFTER the column is guaranteed to exist), NOT here —
-- same ordering reason as idx_commands_api_slug above.

-- Mini-Apps: compact custom panels of widgets (button / toggle / status /
-- artifact) built on top of existing ProcMix commands or inline scripts
-- (see docs/plans/plan-mini-prilozhenia-mini-apps-v-procmix.md). Mirrors the
-- `workflows` JSON-blob pattern: the widget tree is persisted as a single
-- JSON-encoded TEXT column (`widgets_json`) decoded by
-- storage/miniapps.rs; scalar columns back the indexes. Mini-Apps hold no
-- execution engine of their own — a button runs an existing command (by id)
-- or an inline script through the existing runner.
CREATE TABLE IF NOT EXISTS miniapps (
  id            TEXT PRIMARY KEY NOT NULL,
  name          TEXT NOT NULL,
  -- Optional i18next keys for the display name / description. Set ONLY by
  -- built-in seed mini-apps (mirrors commands.name_key / description_key);
  -- NULL for every user-created mini-app.
  name_key        TEXT,
  description   TEXT,
  description_key TEXT,
  icon          TEXT,
  widgets_json  TEXT NOT NULL DEFAULT '[]',
  -- JSON-encoded optional Interface tabs and widget→tab assignments. NULL =
  -- legacy single-page panel.
  tabs_json     TEXT,
  tags_json     TEXT NOT NULL DEFAULT '[]',
  category_id   TEXT,
  favorite      INTEGER NOT NULL DEFAULT 0,
  created_at    TEXT NOT NULL,
  updated_at    TEXT NOT NULL,
  last_run_at   TEXT,
  run_count     INTEGER NOT NULL DEFAULT 0,
  -- JSON-encoded optional target-OS restriction (array of
  -- "linux"|"macos"|"windows"). NULL = universal (runs on every OS).
  os_json       TEXT,
  -- JSON-encoded main-panel pixel dimensions `{"w":..,"h":..}`. NOT NULL with
  -- a compact-control-panel default so a pre-panelSize row hydrates at
  -- 400×320 (mirrors the Rust `default_panel_size` serde default).
  panel_size_json TEXT NOT NULL DEFAULT '{"w":400.0,"h":320.0}'
);

CREATE INDEX IF NOT EXISTS idx_miniapps_favorite ON miniapps(favorite);
CREATE INDEX IF NOT EXISTS idx_miniapps_last_run_at ON miniapps(last_run_at);


-- Schedules: cron-driven automatic runs of a command OR a workflow (v0.2.0).
-- The Scheduler (core/scheduler.rs) runs a single in-process Tokio loop that
-- fires each enabled schedule when its `cron` expression becomes due. Runs
-- only happen while the app is running (incl. minimized to tray); missed runs
-- while closed are skipped (next_run is recomputed from now on startup).
--
-- `cron` is a 5-field Unix cron string as typed by the user; the scheduler
-- normalises it to the 7-field form the `cron` crate expects. `target_kind`
-- discriminates the run target ('command' | 'workflow'); `target_id` is the
-- logical FK into commands.id / workflows.id. `variable_values` stores the
-- per-run variable values resolved AT CREATION (headless runs cannot prompt):
-- for a command target it is a JSON object of name->value; for a workflow it
-- is a JSON object of nodeId->(name->value). `skip_if_running` suppresses a
-- fire when the schedule's previous run is still in flight.
--
-- Schedules are intentionally NOT part of export/import — they are local to a
-- machine's clock and not portable.
CREATE TABLE IF NOT EXISTS schedules (
  id                TEXT PRIMARY KEY NOT NULL,
  name              TEXT NOT NULL,
  enabled           INTEGER NOT NULL DEFAULT 1,
  target_kind       TEXT NOT NULL,
  target_id         TEXT NOT NULL,
  cron              TEXT NOT NULL,
  variable_values   TEXT NOT NULL DEFAULT '{}',
  skip_if_running   INTEGER NOT NULL DEFAULT 0,
  -- Whether this schedule's background-fire output (console log + output-schema
  -- result) is persisted to history. Default 1 (ON). When 0, a scheduled fire
  -- still records its `scheduledRun` history event but without the captured
  -- output/result detail. Added in v0.8.0; the companion idempotent ALTER in
  -- db.rs::ensure_schedules_columns handles databases created before this
  -- column existed.
  capture_output    INTEGER NOT NULL DEFAULT 1,
  -- Missed-run policy when the app was closed across a fire time:
  -- 'none' (skip, default), 'once' (run a single catch-up), or 'all'
  -- (run one catch-up per missed occurrence, capped).
  catch_up_policy   TEXT NOT NULL DEFAULT 'none',
  -- Optional per-run timeout in seconds for a COMMAND target, overriding the
  -- command's own timeout. NULL = use the command's timeout (or none).
  timeout_seconds   INTEGER,
  -- How many times to re-run the target after a failed attempt (0 = no
  -- retries). A run succeeds as soon as one attempt exits cleanly.
  max_retries       INTEGER NOT NULL DEFAULT 0,
  -- Optional category grouping id (Phase-1 PoC of the "projects" display
  -- mode, v0.17.0). NULL = uncategorized. The companion idempotent ALTER in
  -- db.rs::ensure_schedules_columns handles databases created before this
  -- column existed.
  category_id       TEXT,
  created_at        TEXT NOT NULL,
  updated_at        TEXT NOT NULL,
  last_run_at       TEXT,
  last_run_status   TEXT,
  next_run_at       TEXT,
  run_count         INTEGER NOT NULL DEFAULT 0
);

CREATE INDEX IF NOT EXISTS idx_schedules_enabled ON schedules(enabled);

-- SSH host metadata (v0.9.0). ProcMix-owned state for SSH connections whose
-- PARAMETERS live in their source of truth (`~/.ssh/config`, …) and are parsed
-- read-only by `core::ssh` — never duplicated here. This table stores only the
-- bits that have no home in an SSH config: the outcome/time of the last
-- reachability check. Keyed by the composite host key `"<source>:<name>"`
-- (see `core::ssh::SshHostId::key`) so the same alias in different sources keeps
-- independent metadata. Rows are created lazily on first check; a host with no
-- row simply renders as "not checked yet". See `storage/ssh_host_meta.rs`.
CREATE TABLE IF NOT EXISTS ssh_host_meta (
  host_key      TEXT PRIMARY KEY NOT NULL,
  -- RFC 3339 timestamp of the last reachability check (NULL = never).
  last_check_at TEXT,
  -- Last check result as INTEGER 0/1 (SQLite has no bool); NULL = never checked.
  last_check_ok INTEGER
);

-- Built-in HTTP server configuration (v0.10.0). A SINGLE-ROW table — the
-- `CHECK(id = 1)` constraint plus the `INSERT OR IGNORE` of the default row in
-- db.rs::ensure_http_server_config guarantee exactly one row ever exists, so the
-- config can be loaded/saved without an id. The Bearer TOKEN is deliberately
-- NOT stored here (nor anywhere in SQLite): it lives only in the OS keychain via
-- security::api_token. See docs/http-server.md for the full contract.
CREATE TABLE IF NOT EXISTS http_server_config (
  id              INTEGER PRIMARY KEY CHECK (id = 1),
  -- Whether the server should be running. When 1, the setup hook autostarts it.
  enabled         INTEGER NOT NULL DEFAULT 0,
  -- TCP port to bind. Default is a "rarely occupied" high port (48610).
  port            INTEGER NOT NULL DEFAULT 48610,
  -- 0 = bind 127.0.0.1 only (default, safe); 1 = bind 0.0.0.0 (LAN-exposed).
  bind_lan        INTEGER NOT NULL DEFAULT 0,
  -- 1 (default) = an API-triggered run streams to the live console / OutputPanel
  -- (silent = false); 0 = runs are silent (history-only).
  log_to_console  INTEGER NOT NULL DEFAULT 1,
  -- 1 (default for fresh installs) = also serve the browser-served read-only
  -- web UI ("reduced ProcMix") over the same port; 0 = REST API only.
  -- Existing databases are back-filled with 0 by the ADD COLUMN migration.
  -- See docs/http-server.md.
  serve_web_ui    INTEGER NOT NULL DEFAULT 1,
  created_at      TEXT NOT NULL DEFAULT '',
  updated_at      TEXT NOT NULL DEFAULT ''
);

-- Autostart behaviour config. A SINGLE-ROW table (same `CHECK(id = 1)` +
-- `INSERT OR IGNORE` discipline as http_server_config). It records ONLY the
-- app-side `start_minimized` flag; whether autostart is enabled lives in the OS
-- registration (Windows Run key / macOS LaunchAgent / Linux .desktop) managed
-- by tauri-plugin-autostart and read live via is_enabled(). See
-- storage/autostart.rs and commands/autostart.rs.
CREATE TABLE IF NOT EXISTS autostart_config (
  id              INTEGER PRIMARY KEY CHECK (id = 1),
  -- 0 (default) = a system-launched ProcMix shows its window; 1 = it starts
  -- hidden in the tray. Only applies when launched by the OS (--autostart).
  start_minimized INTEGER NOT NULL DEFAULT 0,
  created_at      TEXT NOT NULL DEFAULT '',
  updated_at      TEXT NOT NULL DEFAULT ''
);

-- Window-behaviour config. A SINGLE-ROW table (same `CHECK(id = 1)` +
-- `INSERT OR IGNORE` discipline as autostart_config / http_server_config). It
-- records the `close_to_tray` flag: 1 (default) = closing the main window hides
-- it to the system tray; 0 = closing quits ProcMix. Read at launch into a
-- synchronous runtime cache consumed by the CloseRequested handler. See
-- storage/window_behavior.rs and commands/window_behavior.rs.
CREATE TABLE IF NOT EXISTS window_behavior_config (
  id            INTEGER PRIMARY KEY CHECK (id = 1),
  close_to_tray INTEGER NOT NULL DEFAULT 1,
  created_at    TEXT NOT NULL DEFAULT '',
  updated_at    TEXT NOT NULL DEFAULT ''
);

-- Per-plugin user state (plugin system, Phase 1). ProcMix-owned state keyed by
-- the plugin's manifest `id`. The plugin's DEFINITION lives on disk in its
-- `plugin.json` and is parsed read-only by `plugins::discovery` — never
-- duplicated here. This table stores only the bits that have no home in a
-- manifest: whether the user has enabled the plugin. Rows are created lazily on
-- first toggle; a plugin with no row defaults to ENABLED (a freshly discovered,
-- compatible plugin is on until the user turns it off). See
-- `storage/plugin_state.rs`.
CREATE TABLE IF NOT EXISTS plugin_state (
  plugin_id   TEXT PRIMARY KEY NOT NULL,
  -- 1 = enabled, 0 = disabled (SQLite has no bool).
  enabled     INTEGER NOT NULL DEFAULT 1,
  updated_at  TEXT NOT NULL DEFAULT ''
);

-- Object-scoped AI assistant settings. A SINGLE-ROW table (`id = 1`). The
-- provider API key is deliberately NOT stored here: it lives only in the OS
-- keychain via `security::assistant_api_key`. Assistant is opt-in and the
-- default endpoint points at a local OpenAI-compatible server.
CREATE TABLE IF NOT EXISTS assistant_settings (
  id                    INTEGER PRIMARY KEY CHECK (id = 1),
  enabled               INTEGER NOT NULL DEFAULT 0,
  timeout_ms            INTEGER NOT NULL DEFAULT 60000,
  active_provider_id    TEXT,
  active_model_id       TEXT,
  allow_run_snapshots   INTEGER NOT NULL DEFAULT 0,
  allow_remote_endpoints INTEGER NOT NULL DEFAULT 0,
  created_at            TEXT NOT NULL DEFAULT '',
  updated_at            TEXT NOT NULL DEFAULT ''
);

-- Configured provider instances. Multiple instances of the same kind are
-- allowed. API keys live only in the OS keychain, keyed by instance id.
CREATE TABLE IF NOT EXISTS assistant_providers (
  id          TEXT PRIMARY KEY NOT NULL,
  name        TEXT NOT NULL,
  kind        TEXT NOT NULL,
  base_url    TEXT NOT NULL,
  enabled     INTEGER NOT NULL DEFAULT 1,
  created_at  TEXT NOT NULL,
  updated_at  TEXT NOT NULL
);

-- Cached OpenAI-compatible `/models` response. Rows are replaced on a
-- successful test and marked unverified on failure.
CREATE TABLE IF NOT EXISTS assistant_provider_models (
  provider_id TEXT NOT NULL,
  model_id    TEXT NOT NULL,
  name        TEXT NOT NULL,
  verified    INTEGER NOT NULL DEFAULT 0,
  hidden      INTEGER NOT NULL DEFAULT 0,
  updated_at  TEXT NOT NULL,
  PRIMARY KEY (provider_id, model_id)
);

-- Global sound-notification settings (v0.12.x). A single-row table (id =
-- 'global') holding the master on/off, the fallback success/error sound ids,
-- and the playback volume. DISABLED by default: no row (or enabled = 0) means
-- nothing plays until the user opts in. Per-entity overrides live on the
-- commands/workflows `sound_config` columns instead. See storage/sound.rs and
-- docs/sound-notifications.md.
CREATE TABLE IF NOT EXISTS sound_settings (
  id               TEXT PRIMARY KEY NOT NULL,
  -- 1 = master switch on, 0 = off (default).
  enabled          INTEGER NOT NULL DEFAULT 0,
  -- Fallback sound ids for each outcome; NULL = no default chosen.
  success_sound_id TEXT,
  error_sound_id   TEXT,
  -- Playback volume, 0.0–1.0.
  volume           REAL NOT NULL DEFAULT 0.8
);

-- User-uploaded custom sounds (v0.12.x). Metadata only — the audio bytes live
-- under <app_data>/sounds/<stored_filename>. `id` is a uuid referenced by a
-- `soundId` in sound_settings / a per-entity sound_config. See storage/sound.rs.
CREATE TABLE IF NOT EXISTS custom_sounds (
  id              TEXT PRIMARY KEY NOT NULL,
  original_name   TEXT NOT NULL,
  stored_filename TEXT NOT NULL,
  created_at      TEXT NOT NULL
);

-- Terminal layout presets ("макеты терминала"). A NAMED snapshot of the
-- console's Terminal-mode state, created ONLY by an explicit user save:
--   position   — console dock position ('bottom' | 'left' | 'right');
--   fullscreen — whether the console was in fullscreen when saved;
--   size_json  — JSON `{"height":N}` (bottom dock) or `{"width":N}` (side
--                dock); ignored when fullscreen is 1 (like the live CSS);
--   layout_json— the region split tree, JSON-encoded LayoutSnapshotNode
--                (mirrors the frontend `RegionNode` tree WITHOUT live
--                region/session ids), each saved window carrying its last
--                typed command for replay on apply.
-- Live PTY sessions themselves are NEVER persisted — this table stores only
-- the user-chosen, user-visible snapshot. See docs/interactive-terminal.md
-- ("Layouts") and storage/terminal_layouts.rs.
CREATE TABLE IF NOT EXISTS terminal_layouts (
  id          TEXT PRIMARY KEY NOT NULL,
  name        TEXT NOT NULL UNIQUE,
  position    TEXT NOT NULL,
  fullscreen  INTEGER NOT NULL DEFAULT 0,
  size_json   TEXT NOT NULL DEFAULT '{}',
  layout_json TEXT NOT NULL,
  created_at  TEXT NOT NULL,
  updated_at  TEXT NOT NULL
);
