// Wire-format types for the `miniapps` table: the serde DTOs that mirror the
// TypeScript shapes in `src/types/miniapp.ts` and cross the Tauri IPC
// boundary through `commands::miniapps`. Storage mechanics (CRUD, the
// JSON-column codecs, the forward-compat skip-decoder) live in the parent
// `mod.rs`; the regression tests live in `tests.rs`.

use std::collections::{BTreeMap, HashMap};

use serde::{Deserialize, Serialize};

use crate::storage::commands::VariableSpec;

/// What a button / toggle runs, or what a status probe executes. A
/// `commandRef` reuses an existing global command from the library (exactly
/// like a workflow `command` node); an `inline` carries a self-contained
/// script so a mini-app can be autonomous. Mirrors the TS `MiniAppAction`
/// discriminated union (`kind`-tagged, camelCase on the wire).
///
/// NOTE: serde's container-level `renameAll` on an enum renames VARIANTS
/// only (`CommandRef` → `commandRef`); the fields of a struct variant need
/// their own per-variant `renameAll` to camelCase (`command_id` →
/// `commandId`). The wire-format tests at the bottom enforce this.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase", tag = "kind")]
pub enum MiniAppActionRecord {
    #[serde(rename_all = "camelCase")]
    CommandRef { command_id: String },
    #[serde(rename_all = "camelCase")]
    Inline {
        name: String,
        script: String,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        shell: Option<String>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        args: Option<Vec<String>>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        working_dir: Option<String>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        env: Option<HashMap<String, String>>,
        #[serde(default)]
        run_as_admin: bool,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        variables: Option<Vec<VariableSpec>>,
    },
    /// HTTP request executed by the kernel-side `run_miniapp_http_probe`
    /// command — never by the renderer's `fetch`. The newtype variant
    /// flattens the shared [`HttpProbeSpec`] fields alongside the `kind`
    /// tag, mirroring the TS `{ kind: "http" } & MiniAppHttpSpec`
    /// intersection.
    Http(HttpProbeSpec),
}

/// HTTP request template shared by the `http` variants of
/// [`StatusSourceRecord`] and [`MiniAppActionRecord`]. `${name}` references
/// in `url`, header VALUES and `body` are substituted kernel-side with the
/// same `core::parser` substitution scripts use (header KEYS stay literal,
/// like env keys). Mirrors the TS `MiniAppHttpSpec`.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct HttpProbeSpec {
    pub url: String,
    pub method: HttpProbeMethod,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub headers: Option<BTreeMap<String, String>>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub body: Option<String>,
    /// Optional per-source poll interval. Wire-only for now — the status
    /// widget's own `intervalMs` remains the poller's schedule; keeping the
    /// field on the shared shape lets a future per-source override land
    /// without a migration.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub interval_ms: Option<u64>,
}

/// HTTP method an [`HttpProbeSpec`] may use. `rename_all = "UPPERCASE"`
/// serialises the variants as the wire literals `"GET"` / `"POST"` the TS
/// union declares; anything else fails the tagged-enum decode (so a corrupt
/// method is a decode error, not a silent fallback).
#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "UPPERCASE")]
pub enum HttpProbeMethod {
    Get,
    Post,
}

/// Source a status / toggle-state probe runs. Same `kind`-tagged shape as
/// [`MiniAppActionRecord`], but the `inline` variant carries only the
/// fields a headless status probe needs (script + optional shell + optional
/// variables). Mirrors the TS `StatusSource` discriminated union.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase", tag = "kind")]
pub enum StatusSourceRecord {
    #[serde(rename_all = "camelCase")]
    CommandRef { command_id: String },
    #[serde(rename_all = "camelCase")]
    Inline {
        script: String,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        shell: Option<String>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        variables: Option<Vec<VariableSpec>>,
    },
    /// HTTP request probed headlessly by `run_miniapp_http_probe` — same
    /// command a button's `http` action uses. Newtype variant flattening
    /// mirrors [`MiniAppActionRecord::Http`].
    Http(HttpProbeSpec),
    /// Built-in, shell-free probe that reports ProcMix's own process tree
    /// (the backend process plus its descendants). There is no author-visible
    /// configuration: the fields are documented in
    /// `commands::miniapps::run_miniapp_self_metrics`.
    #[serde(rename = "self")]
    SelfMetrics,
}

/// Strategy used to compare a `StatusRuleRecord.match_value` against the
/// probe's raw string. Mirrors the TS `StatusMapping.rules[].matchMode`
/// union verbatim (lowercase on the wire via `rename_all`). The actual
/// matching happens frontend-side (`miniappStatusPoller.ts`); this is a
/// storage-only pass-through.
#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub enum MatchMode {
    Exact,
    Contains,
    Regex,
}

/// One entry in a `mapped` status mapping: when the raw value satisfies
/// `match_mode` (default `exact` equality) against `match`, the indicator
/// shows `label` (and optional `color`). Mirrors the TS
/// `StatusMapping.rules[]` element. `match` is a Rust keyword, so the field
/// is `match_value` renamed to the wire name `match` (mirrors the
/// `while_condition` → `while` rename in `LoopConfigRecord`).
///
/// `match_mode` is `#[serde(default, skip_serializing_if = "Option::is_none")]`
/// so rules persisted before it existed still decode (`None`), and the
/// frontend treats an absent value as `"exact"` — zero migration needed.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct StatusRuleRecord {
    #[serde(rename = "match")]
    pub match_value: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub match_mode: Option<MatchMode>,
    pub label: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub color: Option<String>,
}

/// One lower bound of a numeric mapping's colour bands (`value >= from` →
/// `color`). Mirrors the TS `NumericThreshold`. `color` is `Option` on the
/// wire for forward compatibility; the frontend renders a threshold without
/// one in the theme's default colour.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct NumericThresholdRecord {
    pub from: f64,
    /// Optional live variable whose value replaces `from` on every probe
    /// (an artifact / slider / choice widget name). Absent → static `from`.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub from_variable: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub color: Option<String>,
}

/// How a status value is derived from a probe's extracted result. `field`
/// names an output-schema field (defaults to the return value); `mode` is
/// `"raw"` (show the value verbatim), `"mapped"` (look up `rules`), or
/// `"numeric"` (extract the first number, colour by `numeric_thresholds`).
/// Mirrors the TS `StatusMapping`.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct StatusMappingRecord {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub field: Option<String>,
    pub mode: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub rules: Option<Vec<StatusRuleRecord>>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub numeric_thresholds: Option<Vec<NumericThresholdRecord>>,
}

/// Optional poll config for a `toggle` widget: run `source` on
/// `interval_ms` and map its result through `mapping` to reflect the
/// toggle's live on/off state. Mirrors the TS `MiniAppWidget.status` (the
/// toggle variant).
///
/// `on_value` names the status value that means "the switch is ON". It is
/// `#[serde(default)]` so rows persisted before the field existed still
/// decode (the frontend falls back to the legacy "probe succeeded"
/// heuristic when it is absent).
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct ToggleStatusRecord {
    pub source: StatusSourceRecord,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub interval_ms: Option<u64>,
    pub mapping: StatusMappingRecord,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub on_value: Option<String>,
}

/// One W5 notify rule: the same match/matchMode comparison a mapping rule
/// performs against the raw probe value, without the label/colour payload
/// (a notification is shown, not styled). Mirrors the TS
/// `MiniAppNotifyRule`. `match_mode` follows the same
/// default-and-skip contract as [`StatusRuleRecord`] so pre-W5 rules (and
/// rules written without an explicit mode) round-trip byte-identically.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct MiniAppNotifyRuleRecord {
    #[serde(rename = "match")]
    pub match_value: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub match_mode: Option<MatchMode>,
}

/// Optional system-notification config on a `status` widget (W5): when the
/// probe's raw value transitions from "no rule matched" to "some rule
/// matched", the frontend poller calls `miniapp_notify` with the title/body
/// templates (resolved + secret-redacted kernel-side). Mirrors the TS
/// `MiniAppNotifyConfig`.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct MiniAppNotifyConfigRecord {
    pub rules: Vec<MiniAppNotifyRuleRecord>,
    pub title: String,
    pub body: String,
}

/// Canvas placement of a widget: position (`x`, `y`) and size (`w`, `h`) in
/// pixel coordinates (fractional during drag, hence `f64`). Mirrors the TS
/// `WidgetLayout` interface. Every widget variant carries one so positions
/// round-trip through SQLite with the widget JSON.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct WidgetLayoutRecord {
    pub x: f64,
    pub y: f64,
    pub w: f64,
    pub h: f64,
}

fn default_font_size() -> f64 {
    14.0
}

fn default_text_align() -> String {
    "left".to_string()
}

/// Typography styling for a `text` widget: font size (px), optional colour,
/// bold / italic flags, and horizontal alignment (`left` / `center` /
/// `right`). Mirrors the TS `TextStyle` interface. Persisted inside the
/// widget JSON.
///
/// EVERY field carries its own `#[serde(default)]` so a PARTIAL `style`
/// object (e.g. `{ "bold": true }`) still decodes — serde only applies the
/// container-level default when the whole `style` key is absent, so
/// per-field defaults are needed for partial-object back-fill. The `Default`
/// impl agrees with the field defaults (14 px, no colour, not bold/italic,
/// left-aligned) and backs the `#[serde(default)]` on the `Text` variant's
/// `style` field so a widget persisted with NO `style` object at all also
/// decodes — mirroring the `default_panel_size` back-fill.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct TextStyleRecord {
    #[serde(default = "default_font_size")]
    pub font_size: f64,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub color: Option<String>,
    #[serde(default)]
    pub bold: bool,
    #[serde(default)]
    pub italic: bool,
    #[serde(default = "default_text_align")]
    pub align: String,
}

impl Default for TextStyleRecord {
    fn default() -> Self {
        TextStyleRecord {
            font_size: default_font_size(),
            color: None,
            bold: false,
            italic: false,
            align: default_text_align(),
        }
    }
}

fn default_widget_variant() -> String {
    "fill".to_string()
}

/// Visual styling for a `button` or `toggle` widget: optional colour and a
/// fill/outline variant. Mirrors the TS `WidgetStyle` interface. Persisted
/// inside the widget JSON.
///
/// EVERY field carries its own `#[serde(default)]` so a PARTIAL `style`
/// object (e.g. `{ "variant": "outline" }`) still decodes — serde only
/// applies the container-level default when the whole `style` key is
/// absent, so per-field defaults are needed for partial-object back-fill.
/// The `Default` impl agrees with the field defaults (no colour, fill
/// variant). Unlike [`TextStyleRecord`], this style is itself `Option`al on
/// the widget (`style: Option<WidgetStyleRecord>`), since a button/toggle
/// with no `style` at all is a common, valid case — not a legacy row to
/// back-fill.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct WidgetStyleRecord {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub color: Option<String>,
    #[serde(default = "default_widget_variant")]
    pub variant: String,
}

impl Default for WidgetStyleRecord {
    fn default() -> Self {
        WidgetStyleRecord {
            color: None,
            variant: default_widget_variant(),
        }
    }
}

/// Pixel dimensions of a mini-app's main panel (`w` × `h`). A property of the
/// mini-app itself (not of any widget): the bordered rectangle widgets live
/// inside, resizable via a corner handle, rendered by the runner at this size.
/// Mirrors the TS `PanelSize` interface. Persisted as the `panel_size_json`
/// TEXT column; `#[serde(default = "default_panel_size")]` back-fills the
/// compact-control-panel default (`400×320`) for rows predating the column.
pub(crate) fn default_panel_size() -> PanelSizeRecord {
    PanelSizeRecord { w: 400.0, h: 320.0 }
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct PanelSizeRecord {
    pub w: f64,
    pub h: f64,
}

/// One choice in a `select` / `checklist` widget's option list. Mirrors the
/// TS `MiniAppOption`. An empty `value` means "fall back to `label`" — the
/// decision is made by the renderer (`MiniAppWidget.tsx`), not the storage
/// layer, so the raw strings round-trip verbatim.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct MiniAppOptionRecord {
    pub value: String,
    pub label: String,
}

/// One widget on a mini-app panel. `kind`-tagged discriminated union
/// (`button` / `toggle` / `status` / `artifact`) so it round-trips the TS
/// `MiniAppWidget` union exactly. Stored inside the `widgets` JSON column.
///
/// The `MiniAppActionRecord` fields are `Box`ed to keep the enum compact:
/// `Toggle` carries two actions (each ~224 bytes incl. an inline-script
/// `HashMap`), which would otherwise dominate the enum size and trip
/// `clippy::large_enum_variant`. Serde (de)serialises `Box<T>` exactly like
/// `T`, so the IPC/JSON wire format is unaffected.
///
/// Every variant carries a `layout: WidgetLayoutRecord` for canvas placement.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase", tag = "kind")]
pub enum MiniAppWidgetRecord {
    #[serde(rename_all = "camelCase")]
    Button {
        id: String,
        layout: WidgetLayoutRecord,
        label: String,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        icon: Option<String>,
        action: Box<MiniAppActionRecord>,
        /// Optional confirmation prompt shown before the action runs.
        /// `${name}` artifact references resolve frontend-side at click time.
        /// `None` is ABSENT on the wire (`skip_serializing_if`), so panels
        /// saved before this field existed decode unchanged.
        #[serde(default, skip_serializing_if = "Option::is_none")]
        confirm: Option<String>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        style: Option<WidgetStyleRecord>,
    },
    #[serde(rename_all = "camelCase")]
    Toggle {
        id: String,
        layout: WidgetLayoutRecord,
        label: String,
        on_action: Box<MiniAppActionRecord>,
        off_action: Box<MiniAppActionRecord>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        status: Option<ToggleStatusRecord>,
        /// Widgets whose polling PAUSES while the switch is NOT ON (ids of
        /// status / gauge / sparkline / table / log-viewer widgets). Empty →
        /// no poll control (the pre-feature default).
        #[serde(default, skip_serializing_if = "Vec::is_empty")]
        pauses_polling_of: Vec<String>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        style: Option<WidgetStyleRecord>,
    },
    #[serde(rename_all = "camelCase")]
    Status {
        id: String,
        layout: WidgetLayoutRecord,
        label: String,
        source: StatusSourceRecord,
        interval_ms: u64,
        mapping: StatusMappingRecord,
        /// Optional W5 notify rules. `#[serde(default)]` keeps records saved
        /// before the field existed decoding unchanged (`None` = no
        /// notifications), and `skip_serializing_if` keeps such records
        /// serialising without the key.
        #[serde(default, skip_serializing_if = "Option::is_none")]
        notify: Option<MiniAppNotifyConfigRecord>,
    },
    #[serde(rename_all = "camelCase")]
    Artifact {
        id: String,
        layout: WidgetLayoutRecord,
        #[serde(default)]
        name: String,
        label: String,
        value: String,
        variant: String,
        /// Persist this artifact's runtime value back to SQLite so it
        /// survives an app restart. `#[serde(default)]` back-fills `false`
        /// for rows persisted before this field existed — zero migration
        /// needed. MUST NEVER be `true` when `variant == "secret"`; the
        /// editor's `validateMiniApp` enforces this at authoring time and
        /// the runner's write-back point re-checks it independently.
        #[serde(default)]
        persist: bool,
    },
    #[serde(rename_all = "camelCase")]
    Text {
        id: String,
        layout: WidgetLayoutRecord,
        label: String,
        content: String,
        #[serde(default)]
        style: TextStyleRecord,
    },
    #[serde(rename_all = "camelCase")]
    Slider {
        id: String,
        layout: WidgetLayoutRecord,
        label: String,
        /// The slider's OWN variable name: by default the slider stores its
        /// value itself (keyed by this name in the runner's value map) and is
        /// referenceable as `${name}`. Empty on legacy records that never
        /// named the slider.
        #[serde(default)]
        name: String,
        /// OPTIONAL projection target: when set, the value is written into
        /// that panel artifact instead of the slider's own storage. Older
        /// records always carried it (required at the time), so decode keeps
        /// accepting it; new records omit it when empty.
        #[serde(default, skip_serializing_if = "Option::is_none")]
        target_artifact: Option<String>,
        /// Explicit initial position. Absent → the legacy `max` default
        /// (the frontend clamps a present value into `[min, max]`).
        #[serde(default, skip_serializing_if = "Option::is_none")]
        default_value: Option<f64>,
        min: f64,
        max: f64,
        step: f64,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        unit: Option<String>,
    },
    #[serde(rename_all = "camelCase")]
    Select {
        id: String,
        layout: WidgetLayoutRecord,
        label: String,
        /// Own variable name (self-storage default), see `Slider::name`.
        #[serde(default)]
        name: String,
        /// OPTIONAL projection target, see `Slider::target_artifact`.
        #[serde(default, skip_serializing_if = "Option::is_none")]
        target_artifact: Option<String>,
        /// Explicit initial choice: must equal one of `options`' values
        /// (frontend validation). Absent/empty → the widget starts unselected.
        #[serde(default, skip_serializing_if = "Option::is_none")]
        default_value: Option<String>,
        options: Vec<MiniAppOptionRecord>,
    },
    #[serde(rename_all = "camelCase")]
    Checklist {
        id: String,
        layout: WidgetLayoutRecord,
        label: String,
        /// Own variable name (self-storage default), see `Slider::name`.
        #[serde(default)]
        name: String,
        /// OPTIONAL projection target, see `Slider::target_artifact`.
        #[serde(default, skip_serializing_if = "Option::is_none")]
        target_artifact: Option<String>,
        /// Initially checked values: a subset of `options` values joined
        /// with ", " (the runtime format). Absent/empty → nothing checked.
        #[serde(default, skip_serializing_if = "Option::is_none")]
        default_value: Option<String>,
        options: Vec<MiniAppOptionRecord>,
    },
    #[serde(rename_all = "camelCase")]
    Gauge {
        id: String,
        layout: WidgetLayoutRecord,
        label: String,
        source: StatusSourceRecord,
        interval_ms: u64,
        mapping: StatusMappingRecord,
        min: f64,
        max: f64,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        unit: Option<String>,
    },
    #[serde(rename_all = "camelCase")]
    Sparkline {
        id: String,
        layout: WidgetLayoutRecord,
        label: String,
        source: StatusSourceRecord,
        interval_ms: u64,
        mapping: StatusMappingRecord,
        history_depth: u32,
        /// How many of the LAST samples fit the on-screen window (1..120;
        /// default 20). Older history is reachable via horizontal scroll.
        #[serde(default, skip_serializing_if = "Option::is_none")]
        visible_bars: Option<u32>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        unit: Option<String>,
    },
    #[serde(rename_all = "camelCase")]
    Table {
        id: String,
        layout: WidgetLayoutRecord,
        label: String,
        source: StatusSourceRecord,
        interval_ms: u64,
        /// Output columns. A column's `name` becomes the `row.<name>`
        /// variable key of the row actions (substituted by
        /// `core::parser.rs`); `index` is the 0-based cell position in the
        /// probe output line. Structure-only storage — the line parsing
        /// happens frontend-side (`utils/miniappTable`).
        columns: Vec<MiniAppTableColumnRecord>,
        /// Per-row action buttons. Always inline (no `MiniAppActionRecord`
        /// kind discriminator): a table row action without its own script
        /// has no meaning.
        row_actions: Vec<MiniAppTableRowActionRecord>,
        /// Optional cell delimiter; `None` / empty means split on
        /// whitespace (frontend contract). Skipped when absent so legacy
        /// writers stay byte-identical.
        #[serde(default, skip_serializing_if = "Option::is_none")]
        delimiter: Option<String>,
    },
    /// W5 `log-viewer`: appends each settled probe's output into a
    /// SESSION-scoped buffer (component state — never SQLite, never
    /// History), capped at `max_lines`, rendered through the shared
    /// ANSI renderer. Structure-only storage — buffering and the ANSI
    /// parsing happen frontend-side.
    // The wire tag is kebab-case (`log-viewer`) matching the TS
    // `MiniAppWidgetRecord.kind` — camelCase applies to this variant's
    // FIELDS only.
    #[serde(rename = "log-viewer", rename_all = "camelCase")]
    LogViewer {
        id: String,
        layout: WidgetLayoutRecord,
        label: String,
        source: StatusSourceRecord,
        interval_ms: u64,
        /// Session buffer cap in lines (1..500, mirrored by the editor's
        /// validation and the renderer's runtime clamp).
        max_lines: u32,
        /// Scroll the log body to the newest line as output arrives.
        auto_scroll: bool,
    },
    /// W5 `link`: a label + URL template (`${name}` artifact references
    /// resolve at DISPLAY time frontend-side) opened through the kernel's
    /// opener plugin on click.
    #[serde(rename_all = "camelCase")]
    Link {
        id: String,
        layout: WidgetLayoutRecord,
        label: String,
        url: String,
    },
}

/// One column of a `table` widget. Mirrors the TS `MiniAppTableColumn`.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct MiniAppTableColumnRecord {
    pub name: String,
    pub index: usize,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub title: Option<String>,
}

/// One per-row action of a `table` widget. Mirrors the TS
/// `MiniAppTableRowAction`. The row's cell values reach the script as
/// `row.<column>` keys of the run's `variableValues` map.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct MiniAppTableRowActionRecord {
    pub label: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub icon: Option<String>,
    pub script: String,
    #[serde(default)]
    pub run_as_admin: bool,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub shell: Option<String>,
}

/// One named page of the runner Interface area. Mirrors the TS `MiniAppTab`.
/// Stored as part of the `tabs_json` root object (never as a SQLite row).
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct MiniAppTabRecord {
    pub id: String,
    pub label: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub icon: Option<String>,
}

/// Optional Interface tab configuration and widget assignments. Keeping both
/// in one root document makes tab deletion atomic and avoids adding a
/// `tabId` field to every widget variant. Mirrors `MiniApp.tabs` +
/// `MiniApp.widgetTabs`; `None` is the pre-tabs legacy panel.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Default)]
#[serde(rename_all = "camelCase")]
pub struct MiniAppTabsRecord {
    #[serde(default)]
    pub tabs: Vec<MiniAppTabRecord>,
    #[serde(default)]
    pub widget_tabs: std::collections::HashMap<String, String>,
    /// Independent geometry per Interface page. The outer key is a tab id;
    /// the inner key is a widget id. Missing widgets fall back to their
    /// shared `layout`, so legacy panels and fresh tabs need no back-fill.
    #[serde(default, skip_serializing_if = "std::collections::HashMap::is_empty")]
    pub tab_layouts:
        std::collections::HashMap<String, std::collections::HashMap<String, WidgetLayoutRecord>>,
    /// Independent page size per Interface page; missing tabs use the
    /// mini-app's shared `panelSize`.
    #[serde(default, skip_serializing_if = "std::collections::HashMap::is_empty")]
    pub tab_panel_sizes: std::collections::HashMap<String, PanelSizeRecord>,
}

/// Materialised representation of a single mini-app as stored in SQLite and
/// exchanged over IPC. The `widgets`, `tags`, and `os` columns are
/// persisted as JSON-encoded TEXT columns (`widgets_json`, `tags_json`,
/// `os_json`) and decoded on read. Mirrors the TS `MiniApp` interface.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct MiniAppRecord {
    pub id: String,
    pub name: String,
    /// Optional i18next key for the display name, set only by built-in
    /// seeds (mirrors `commands.name_key`). Persisted as the `name_key`
    /// TEXT column; `None` for every user-created mini-app.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub name_key: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub description: Option<String>,
    /// Optional i18next key for the display description. Same rules as
    /// [`MiniAppRecord::name_key`]; persisted as `description_key`.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub description_key: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub icon: Option<String>,
    #[serde(default)]
    pub widgets: Vec<MiniAppWidgetRecord>,
    /// Optional named Interface pages + widget→tab assignments. Persisted as
    /// the `tabs_json` TEXT column; `None` = the legacy single-page panel.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub tabs: Option<MiniAppTabsRecord>,
    pub tags: Vec<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub category_id: Option<String>,
    pub favorite: bool,
    pub created_at: String,
    pub updated_at: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub last_run_at: Option<String>,
    pub run_count: i64,
    /// Optional target-OS restriction (`linux` / `macos` / `windows`).
    /// `None` (the default) means the mini-app is universal. Persisted as
    /// the `os_json` TEXT column (JSON-encoded array, NULL when absent).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub os: Option<Vec<String>>,
    /// Pixel dimensions of the main panel. Persisted as the `panel_size_json`
    /// TEXT column (JSON-encoded `{w,h}`). The serde default back-fills the
    /// compact-control-panel size (`400×320`) for rows predating the column,
    /// so the field is always populated after a read.
    #[serde(default = "default_panel_size")]
    pub panel_size: PanelSizeRecord,
}

/// One row of the `miniapps` table that exists in SQLite but could not be
/// decoded into a [`MiniAppRecord`] by THIS build — typically a row written
/// by a NEWER build whose widget kinds are unknown here. The row is NOT
/// deleted or rewritten: `list_all_detailed` reports it so the UI can warn
/// the user instead of silently hiding their data.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SkippedMiniAppRow {
    pub id: String,
    pub name: String,
    /// The decode failure that caused the row to be skipped (the serde
    /// error text, e.g. `unknown variant \`gauge\`, expected one of …`).
    pub error: String,
}

/// Result of listing mini-apps: every decodable record plus the rows that
/// were skipped because they could not be decoded. See
/// [`crate::storage::miniapps::list_all_detailed`].
#[derive(Debug, Clone, PartialEq, Serialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct MiniAppListResult {
    pub miniapps: Vec<MiniAppRecord>,
    /// Rows present in SQLite but undecodable by this build, oldest first
    /// (same row order as `miniapps`). Empty on a healthy database.
    pub skipped: Vec<SkippedMiniAppRow>,
}
