// CRUD operations for the `miniapps` table.
//
// The wire-format types live in `wire.rs` (re-exported here so the
// `crate::storage::miniapps::X` paths used across the crate stay unchanged);
// the serde/IPC regression tests live in `tests.rs`. The `widgets` / `tags` /
// `os` columns are persisted as JSON-encoded TEXT columns and decoded on
// read — exactly the pattern used by `storage::workflows` for its
// `nodes_json` / `edges_json`.

#[cfg(test)]
mod tests;
mod wire;

pub use wire::*;

use sqlx::Row;

use crate::storage::DbPool;

/// Return every mini-app in insertion order (oldest first).
///
/// Convenience wrapper over [`list_all_detailed`] that drops the skipped-row
/// report. Rows that cannot be decoded by this build (e.g. persisted by a
/// newer build with unknown widget kinds) are skipped, never fatal — see
/// [`list_all_detailed`] for why.
pub async fn list_all(pool: &DbPool) -> Result<Vec<MiniAppRecord>, String> {
    Ok(list_all_detailed(pool).await?.miniapps)
}

/// List every mini-app in insertion order, reporting undecodable rows
/// instead of failing the whole listing.
///
/// Historically a single unreadable row turned the ENTIRE `list` IPC into an
/// error, and the renderer swallowed that error — so one mini-app saved with
/// widget kinds unknown to this build (an older build reading a row written
/// by a newer one) blanked out the whole library tab. Decode per row instead:
/// decodable records come back in `miniapps`, and each unreadable row is
/// reported in `skipped` (with its id/name and the decode error) while the
/// row itself stays untouched in SQLite.
pub async fn list_all_detailed(pool: &DbPool) -> Result<MiniAppListResult, String> {
    let rows = sqlx::query(
        "SELECT id, name, name_key, description, description_key, icon, widgets_json, tabs_json, tags_json, \
                category_id, favorite, created_at, updated_at, last_run_at, run_count, os_json, \
                panel_size_json \
         FROM miniapps \
         ORDER BY created_at ASC",
    )
    .fetch_all(pool.as_ref())
    .await
    .map_err(|e| format!("list_all: {e}"))?;

    let mut result = MiniAppListResult::default();
    for row in rows {
        // Pull the identity columns BEFORE the full decode so a corrupt
        // `widgets_json` still produces a useful per-row report.
        let id = row
            .try_get::<String, _>("id")
            .unwrap_or_else(|_| "<unknown id>".into());
        let name = row
            .try_get::<String, _>("name")
            .unwrap_or_else(|_| "<unknown name>".into());
        match row_to_record(row) {
            Ok(rec) => result.miniapps.push(rec),
            Err(error) => {
                tracing::warn!(
                    miniapp_id = %id,
                    miniapp_name = %name,
                    %error,
                    "miniapps: skipping undecodable row"
                );
                result.skipped.push(SkippedMiniAppRow { id, name, error });
            }
        }
    }
    Ok(result)
}

/// Return the mini-app with the given id, or `None` if it does not exist.
pub async fn get(pool: &DbPool, id: &str) -> Result<Option<MiniAppRecord>, String> {
    let row = sqlx::query(
        "SELECT id, name, name_key, description, description_key, icon, widgets_json, tabs_json, tags_json, \
                category_id, favorite, created_at, updated_at, last_run_at, run_count, os_json, \
                panel_size_json \
         FROM miniapps \
         WHERE id = ? \
         LIMIT 1",
    )
    .bind(id)
    .fetch_optional(pool.as_ref())
    .await
    .map_err(|e| format!("get: {e}"))?;

    match row {
        Some(row) => Ok(Some(row_to_record(row)?)),
        None => Ok(None),
    }
}

/// Insert a new mini-app or update an existing one (matched by `id`).
pub async fn upsert(pool: &DbPool, rec: &MiniAppRecord) -> Result<(), String> {
    let widgets_json =
        serde_json::to_string(&rec.widgets).map_err(|e| format!("encode widgets: {e}"))?;
    let tabs_json = match &rec.tabs {
        Some(tabs) => Some(serde_json::to_string(tabs).map_err(|e| format!("encode tabs: {e}"))?),
        None => None,
    };
    let tags_json = serde_json::to_string(&rec.tags).map_err(|e| format!("encode tags: {e}"))?;
    let os_json = match &rec.os {
        Some(os) => Some(serde_json::to_string(os).map_err(|e| format!("encode os: {e}"))?),
        None => None,
    };
    let panel_size_json =
        serde_json::to_string(&rec.panel_size).map_err(|e| format!("encode panel_size: {e}"))?;

    sqlx::query(
        "INSERT INTO miniapps ( \
            id, name, name_key, description, description_key, icon, widgets_json, tabs_json, tags_json, \
            category_id, favorite, created_at, updated_at, last_run_at, run_count, os_json, \
            panel_size_json \
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) \
         ON CONFLICT(id) DO UPDATE SET \
            name = excluded.name, \
            name_key = excluded.name_key, \
            description = excluded.description, \
            description_key = excluded.description_key, \
            icon = excluded.icon, \
            widgets_json = excluded.widgets_json, \
            tabs_json = excluded.tabs_json, \
            tags_json = excluded.tags_json, \
            category_id = excluded.category_id, \
            favorite = excluded.favorite, \
            updated_at = excluded.updated_at, \
            last_run_at = excluded.last_run_at, \
            run_count = excluded.run_count, \
            os_json = excluded.os_json, \
            panel_size_json = excluded.panel_size_json",
    )
    .bind(&rec.id)
    .bind(&rec.name)
    .bind(&rec.name_key)
    .bind(&rec.description)
    .bind(&rec.description_key)
    .bind(&rec.icon)
    .bind(&widgets_json)
    .bind(&tabs_json)
    .bind(&tags_json)
    .bind(&rec.category_id)
    .bind(if rec.favorite { 1_i64 } else { 0_i64 })
    .bind(&rec.created_at)
    .bind(&rec.updated_at)
    .bind(&rec.last_run_at)
    .bind(rec.run_count)
    .bind(&os_json)
    .bind(&panel_size_json)
    .execute(pool.as_ref())
    .await
    .map_err(|e| format!("upsert: {e}"))?;

    Ok(())
}

/// Remove the mini-app with the given id. A missing id is not an error
/// (matches the idempotent semantics used by `storage::workflows::delete`).
pub async fn delete(pool: &DbPool, id: &str) -> Result<(), String> {
    sqlx::query("DELETE FROM miniapps WHERE id = ?")
        .bind(id)
        .execute(pool.as_ref())
        .await
        .map_err(|e| format!("delete: {e}"))?;
    Ok(())
}

fn row_to_record(row: sqlx::sqlite::SqliteRow) -> Result<MiniAppRecord, String> {
    let widgets_json: String = row
        .try_get("widgets_json")
        .map_err(|e| format!("read widgets_json: {e}"))?;
    let tags_json: String = row
        .try_get("tags_json")
        .map_err(|e| format!("read tags_json: {e}"))?;
    let favorite_i: i64 = row
        .try_get("favorite")
        .map_err(|e| format!("read favorite: {e}"))?;

    let widgets = decode_widgets_json(&widgets_json)?;
    let tabs_json: Option<String> = row
        .try_get("tabs_json")
        .map_err(|e| format!("read tabs_json: {e}"))?;
    let tabs = match tabs_json {
        Some(s) if !s.trim().is_empty() => Some(
            serde_json::from_str::<MiniAppTabsRecord>(&s)
                .map_err(|e| format!("decode tabs_json: {e}"))?,
        ),
        _ => None,
    };
    let tags = serde_json::from_str::<Vec<String>>(&tags_json)
        .map_err(|e| format!("decode tags_json: {e}"))?;
    let os_json: Option<String> = row
        .try_get("os_json")
        .map_err(|e| format!("read os_json: {e}"))?;
    let os = match os_json {
        Some(s) => Some(
            serde_json::from_str::<Vec<String>>(&s).map_err(|e| format!("decode os_json: {e}"))?,
        ),
        None => None,
    };
    // `panel_size_json` is NOT NULL with a column default, but a legacy row
    // predating the column migration reads as NULL here (the ALTER back-fills
    // the default for existing rows, so this is belt-and-braces). Fall back to
    // the serde default shape rather than failing the whole read.
    let panel_size_json: Option<String> = row
        .try_get("panel_size_json")
        .map_err(|e| format!("read panel_size_json: {e}"))?;
    let panel_size = match panel_size_json {
        Some(s) => {
            serde_json::from_str::<PanelSizeRecord>(&s).unwrap_or_else(|_| default_panel_size())
        }
        None => default_panel_size(),
    };

    Ok(MiniAppRecord {
        id: row.try_get("id").map_err(|e| format!("read id: {e}"))?,
        name: row.try_get("name").map_err(|e| format!("read name: {e}"))?,
        name_key: row
            .try_get("name_key")
            .map_err(|e| format!("read name_key: {e}"))?,
        description: row
            .try_get("description")
            .map_err(|e| format!("read description: {e}"))?,
        description_key: row
            .try_get("description_key")
            .map_err(|e| format!("read description_key: {e}"))?,
        icon: row.try_get("icon").map_err(|e| format!("read icon: {e}"))?,
        widgets,
        tabs,
        tags,
        category_id: row
            .try_get("category_id")
            .map_err(|e| format!("read category_id: {e}"))?,
        favorite: favorite_i != 0,
        created_at: row
            .try_get("created_at")
            .map_err(|e| format!("read created_at: {e}"))?,
        updated_at: row
            .try_get("updated_at")
            .map_err(|e| format!("read updated_at: {e}"))?,
        last_run_at: row
            .try_get("last_run_at")
            .map_err(|e| format!("read last_run_at: {e}"))?,
        run_count: row
            .try_get("run_count")
            .map_err(|e| format!("read run_count: {e}"))?,
        os,
        panel_size,
    })
}

/// Widget `kind` discriminators this build can decode. Anything else in a
/// stored panel is FORWARD data — written by a newer build (or a plugin pack
/// targeting one) — and must be skipped, not fatal.
const KNOWN_WIDGET_KINDS: [&str; 13] = [
    "button",
    "toggle",
    "status",
    "artifact",
    "text",
    "slider",
    "select",
    "checklist",
    "gauge",
    "sparkline",
    "table",
    "log-viewer",
    "link",
];

/// `kind` discriminators this build can decode for the nested
/// `MiniAppActionRecord` / `StatusSourceRecord` unions (`action` / `onAction`
/// / `offAction` / `source` / `status.source`). Like [`KNOWN_WIDGET_KINDS`],
/// anything else is FORWARD data from a newer build and must never poison the
/// whole record — the widget carrying it is skipped with a warning instead.
const KNOWN_ACTION_SOURCE_KINDS: [&str; 4] = ["commandRef", "inline", "http", "self"];

/// Return the first unknown nested `kind` discriminator carried by a widget's
/// wire object: any of `action` / `onAction` / `offAction` / `source` / (for a
/// toggle) `status.source`. `None` when every nested kind is known (or the
/// widget carries none). Only the `kind` STRING is inspected here — field-level
/// corruption of a KNOWN kind stays a real decode error (see
/// [`decode_widgets_json`]).
fn first_unknown_nested_kind(widget: &serde_json::Value) -> Option<String> {
    let check = |container: Option<&serde_json::Value>| -> Option<String> {
        let kind = container?.get("kind")?.as_str()?;
        if KNOWN_ACTION_SOURCE_KINDS.contains(&kind) {
            None
        } else {
            Some(kind.to_string())
        }
    };
    for field in ["action", "onAction", "offAction", "source"] {
        if let Some(kind) = check(widget.get(field)) {
            return Some(kind);
        }
    }
    // A toggle's optional poll config nests its source one level deeper.
    check(widget.get("status").and_then(|s| s.get("source")))
}

/// Decode the `widgets_json` column with forward compatibility:
///
/// - an entry whose `kind` this build does not know is **skipped with a
///   warning** (the rest of the panel keeps working — the same per-item
///   isolation the plugin registry applies to a broken plugin);
/// - an entry whose `kind` IS known but whose fields fail to decode is a
///   real corruption and **fails the record** — silently dropping a widget
///   the user authored would look like data loss.
///
/// Without this, one unknown variant poisons serde's tagged-enum decode and
/// the WHOLE panel disappears — the exact failure mode a plugin-supplied
/// panel (built against a newer widget set) must never cause.
fn decode_widgets_json(json: &str) -> Result<Vec<MiniAppWidgetRecord>, String> {
    let raw: Vec<serde_json::Value> =
        serde_json::from_str(json).map_err(|e| format!("decode widgets_json: {e}"))?;
    let mut widgets = Vec::with_capacity(raw.len());
    for value in raw {
        let kind = value.get("kind").and_then(|k| k.as_str());
        match kind {
            Some(k) if KNOWN_WIDGET_KINDS.contains(&k) => {
                // Forward-compat for the NESTED unions: a widget kind this
                // build knows may still carry an action/source kind written
                // by a newer build. Skipping that whole widget (with a
                // warning) keeps the rest of the panel alive — the same
                // per-item isolation unknown WIDGET kinds get below. An
                // unknown nested kind would otherwise fail serde's tagged
                // decode and be misclassified as corruption, killing the
                // whole record.
                if let Some(nested) = first_unknown_nested_kind(&value) {
                    tracing::warn!(
                        widget_kind = k,
                        nested_kind = %nested,
                        "skipping mini-app widget carrying an action/source \
                         kind written by a newer build"
                    );
                    continue;
                }
                let widget: MiniAppWidgetRecord = serde_json::from_value(value)
                    .map_err(|e| format!("decode widgets_json: {e}"))?;
                widgets.push(widget);
            }
            other => {
                tracing::warn!(
                    kind = other.unwrap_or("<missing>"),
                    "skipping mini-app widget of unknown kind (written by a newer build?)"
                );
            }
        }
    }
    Ok(widgets)
}
