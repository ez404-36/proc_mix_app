use std::collections::BTreeMap;

use super::*;

#[cfg(test)]
mod wire_format_tests {
    use super::*;
    use crate::storage::commands::VariableSpec;

    fn sample() -> MiniAppRecord {
        MiniAppRecord {
            id: "ma-1".into(),
            name: "VPN".into(),
            name_key: Some("miniapps.seeds.openvpn3.name".into()),
            description: Some("openvpn3 panel".into()),
            description_key: Some("miniapps.seeds.openvpn3.description".into()),
            icon: Some("shield".into()),
            widgets: vec![
                MiniAppWidgetRecord::Button {
                    id: "w-connect".into(),
                    layout: WidgetLayoutRecord {
                        x: 0.0,
                        y: 0.0,
                        w: 200.0,
                        h: 60.0,
                    },
                    label: "Connect".into(),
                    icon: None,
                    action: Box::new(MiniAppActionRecord::CommandRef {
                        command_id: "cmd-connect".into(),
                    }),
                    confirm: None,
                    style: None,
                },
                MiniAppWidgetRecord::Toggle {
                    id: "w-tog".into(),
                    layout: WidgetLayoutRecord {
                        x: 0.0,
                        y: 80.0,
                        w: 200.0,
                        h: 60.0,
                    },
                    label: "Auto".into(),
                    on_action: Box::new(MiniAppActionRecord::Inline {
                        name: "on".into(),
                        script: "echo on".into(),
                        shell: Some("bash".into()),
                        args: None,
                        working_dir: None,
                        env: None,
                        run_as_admin: false,
                        variables: Some(vec![VariableSpec {
                            name: "x".into(),
                            default_value: Some("1".into()),
                            prompt_at_runtime: false,
                            description: None,
                            sensitive: false,
                        }]),
                    }),
                    off_action: Box::new(MiniAppActionRecord::CommandRef {
                        command_id: "cmd-off".into(),
                    }),
                    status: None,
                    pauses_polling_of: Vec::new(),
                    style: None,
                },
            ],
            tabs: None,
            tags: vec!["net".into()],
            category_id: Some("c1".into()),
            favorite: true,
            created_at: "2026-07-30T00:00:00Z".into(),
            updated_at: "2026-07-30T00:00:01Z".into(),
            last_run_at: Some("2026-07-30T00:00:02Z".into()),
            run_count: 3,
            os: Some(vec!["linux".into()]),
            panel_size: PanelSizeRecord { w: 320.0, h: 240.0 },
        }
    }

    #[test]
    fn record_serializes_camelcase() {
        let rec = sample();
        let json = serde_json::to_value(&rec).unwrap();
        // Positive: every camelCase key is present.
        assert!(json.get("id").is_some());
        assert!(json.get("widgets").is_some());
        assert!(json.get("tags").is_some());
        assert!(json.get("categoryId").is_some());
        assert!(json.get("createdAt").is_some());
        assert!(json.get("updatedAt").is_some());
        assert!(json.get("lastRunAt").is_some());
        assert!(json.get("runCount").is_some());
        assert!(json.get("os").is_some());
        assert!(json.get("panelSize").is_some());
        assert_eq!(json["panelSize"]["w"], 320.0);
        assert_eq!(json["panelSize"]["h"], 240.0);
        assert_eq!(json["nameKey"], "miniapps.seeds.openvpn3.name");
        assert_eq!(
            json["descriptionKey"],
            "miniapps.seeds.openvpn3.description"
        );
        // Negative: snake_case must NOT leak through.
        assert!(json.get("category_id").is_none());
        assert!(json.get("created_at").is_none());
        assert!(json.get("last_run_at").is_none());
        assert!(json.get("run_count").is_none());
        assert!(json.get("widgets_json").is_none());
        assert!(json.get("panel_size").is_none());
        assert!(json.get("panel_size_json").is_none());
        assert!(json.get("name_key").is_none());
        assert!(json.get("description_key").is_none());
    }

    /// A toggle's `status.onValue` camelCases on the wire and round-trips.
    #[test]
    fn toggle_status_on_value_camelcase_and_round_trip() {
        let status = ToggleStatusRecord {
            source: StatusSourceRecord::Inline {
                script: "systemctl is-active nginx".into(),
                shell: None,
                variables: None,
            },
            interval_ms: Some(5000),
            mapping: StatusMappingRecord {
                field: None,
                mode: "raw".into(),
                rules: None,
                numeric_thresholds: None,
            },
            on_value: Some("active".into()),
        };
        let json = serde_json::to_value(&status).unwrap();
        assert_eq!(json["onValue"], "active");
        assert!(json.get("on_value").is_none());
        let back: ToggleStatusRecord = serde_json::from_value(json).unwrap();
        assert_eq!(back, status);
    }

    /// A toggle status persisted BEFORE `on_value` existed must still decode:
    /// `#[serde(default)]` back-fills `None` (the frontend then falls back to
    /// the legacy "probe succeeded" heuristic).
    #[test]
    fn toggle_status_deserializes_without_on_value_for_backward_compat() {
        let json = serde_json::json!({
            "source": { "kind": "inline", "script": "echo up" },
            "mapping": { "mode": "raw" }
        });
        let status: ToggleStatusRecord =
            serde_json::from_value(json).expect("should decode legacy toggle status");
        assert!(status.on_value.is_none());
        assert!(status.interval_ms.is_none());
    }

    /// The widget union tags on `kind` (lowercased variant) and camelCases
    /// its struct-variant fields (`commandId`, `workingDir`, `runAsAdmin`).
    #[test]
    fn widget_roundtrips_with_kind_tag_and_camelcase_fields() {
        let button = MiniAppWidgetRecord::Button {
            id: "w1".into(),
            layout: WidgetLayoutRecord {
                x: 0.0,
                y: 0.0,
                w: 200.0,
                h: 60.0,
            },
            label: "Run".into(),
            icon: None,
            action: Box::new(MiniAppActionRecord::CommandRef {
                command_id: "cmd-1".into(),
            }),
            confirm: None,
            style: None,
        };
        let json = serde_json::to_value(&button).unwrap();
        assert_eq!(json["kind"], "button");
        // The canvas layout nests as a plain object and round-trips.
        assert_eq!(json["layout"]["x"], 0.0);
        assert_eq!(json["layout"]["y"], 0.0);
        assert_eq!(json["layout"]["w"], 200.0);
        assert_eq!(json["layout"]["h"], 60.0);
        assert_eq!(json["action"]["kind"], "commandRef");
        assert_eq!(json["action"]["commandId"], "cmd-1");
        assert!(json.get("command_id").is_none());
        let back: MiniAppWidgetRecord = serde_json::from_value(json).unwrap();
        assert_eq!(back, button);
    }

    /// An inline action camelCases every field and round-trips unchanged.
    #[test]
    fn inline_action_camelcase_and_round_trip() {
        let action = MiniAppActionRecord::Inline {
            name: "on".into(),
            script: "echo hi".into(),
            shell: Some("bash".into()),
            args: Some(vec!["-l".into()]),
            working_dir: Some("/tmp".into()),
            env: None,
            run_as_admin: true,
            variables: None,
        };
        let json = serde_json::to_value(&action).unwrap();
        assert_eq!(json["kind"], "inline");
        assert_eq!(json["workingDir"], "/tmp");
        assert_eq!(json["runAsAdmin"], true);
        assert!(json.get("working_dir").is_none());
        assert!(json.get("run_as_admin").is_none());
        let back: MiniAppActionRecord = serde_json::from_value(json).unwrap();
        assert_eq!(back, action);
    }

    /// A `mapped` rule renames `match_value` → `match` on the wire.
    #[test]
    fn status_rule_renames_match_keyword() {
        let rule = StatusRuleRecord {
            match_value: "up".into(),
            match_mode: None,
            label: "Connected".into(),
            color: Some("green".into()),
        };
        let json = serde_json::to_value(&rule).unwrap();
        assert_eq!(json["match"], "up");
        assert_eq!(json["label"], "Connected");
        assert!(json.get("match_value").is_none());
        let back: StatusRuleRecord = serde_json::from_value(json).unwrap();
        assert_eq!(back, rule);
    }

    /// A rule with `matchMode: "contains"` round-trips correctly and
    /// serialises as a lowercase string matching the TS union verbatim.
    #[test]
    fn status_rule_match_mode_contains_round_trips() {
        let rule = StatusRuleRecord {
            match_value: "Client connected".into(),
            match_mode: Some(MatchMode::Contains),
            label: "Connected".into(),
            color: None,
        };
        let json = serde_json::to_value(&rule).unwrap();
        assert_eq!(json["matchMode"], "contains");
        assert!(json.get("match_mode").is_none());
        let back: StatusRuleRecord = serde_json::from_value(json).unwrap();
        assert_eq!(back, rule);
    }

    /// `matchMode` serialises to the exact lowercase strings the TS union
    /// expects, for every variant.
    #[test]
    fn match_mode_serializes_to_lowercase_strings() {
        assert_eq!(serde_json::to_value(MatchMode::Exact).unwrap(), "exact");
        assert_eq!(
            serde_json::to_value(MatchMode::Contains).unwrap(),
            "contains"
        );
        assert_eq!(serde_json::to_value(MatchMode::Regex).unwrap(), "regex");
    }

    /// A rule persisted BEFORE `match_mode` existed must still decode:
    /// `#[serde(default)]` back-fills `None`, which the frontend treats as
    /// `"exact"` — zero migration needed.
    #[test]
    fn status_rule_deserializes_without_match_mode_for_backward_compat() {
        let json = serde_json::json!({
            "match": "up",
            "label": "Connected"
        });
        let rule: StatusRuleRecord =
            serde_json::from_value(json).expect("should decode legacy rule");
        assert!(rule.match_mode.is_none());
    }

    #[test]
    fn record_roundtrips_through_json() {
        let rec = sample();
        let json = serde_json::to_string(&rec).unwrap();
        let back: MiniAppRecord = serde_json::from_str(&json).unwrap();
        assert_eq!(rec, back);
    }

    /// A minimal payload that omits optionals must deserialize cleanly.
    #[test]
    fn record_deserializes_when_optionals_absent() {
        let json = serde_json::json!({
            "id": "ma-x",
            "name": "n",
            "widgets": [],
            "tags": [],
            "favorite": false,
            "createdAt": "2026-07-30T00:00:00Z",
            "updatedAt": "2026-07-30T00:00:00Z",
            "runCount": 0
        });
        let rec: MiniAppRecord = serde_json::from_value(json).unwrap();
        assert!(rec.widgets.is_empty());
        assert!(rec.description.is_none());
        assert!(rec.name_key.is_none());
        assert!(rec.description_key.is_none());
        assert!(rec.os.is_none());
        // `panelSize` carries the serde default (400×320) when the payload
        // omits it — exactly the back-fill a pre-panelSize row gets.
        assert_eq!(rec.panel_size, default_panel_size());
    }

    /// An `artifact` widget persisted BEFORE the `name` field existed (old
    /// SQLite rows in the `miniapps` table) must still decode: `#[serde(default)]`
    /// on the field back-fills `""` instead of failing with `missing field name`.
    #[test]
    fn artifact_widget_deserializes_without_name_for_backward_compat() {
        let json = serde_json::json!({
            "id": "a1",
            "kind": "artifact",
            "layout": {"x": 0.0, "y": 0.0, "w": 100.0, "h": 50.0},
            "label": "Cfg",
            "value": "/etc/config",
            "variant": "path"
        });
        let w: MiniAppWidgetRecord =
            serde_json::from_value(json).expect("should decode old artifact without name");
        match w {
            MiniAppWidgetRecord::Artifact { name, persist, .. } => {
                assert_eq!(name, "");
                assert!(!persist);
            }
            _ => panic!("expected Artifact"),
        }
    }

    /// An `artifact` widget persisted BEFORE the `persist` field existed
    /// must still decode: `#[serde(default)]` on the field back-fills
    /// `false` instead of failing with `missing field persist`.
    #[test]
    fn artifact_widget_deserializes_without_persist_for_backward_compat() {
        let json = serde_json::json!({
            "id": "a1",
            "kind": "artifact",
            "layout": {"x": 0.0, "y": 0.0, "w": 100.0, "h": 50.0},
            "name": "configPath",
            "label": "Cfg",
            "value": "/etc/config",
            "variant": "path"
        });
        let w: MiniAppWidgetRecord =
            serde_json::from_value(json).expect("should decode old artifact without persist");
        match w {
            MiniAppWidgetRecord::Artifact { persist, .. } => {
                assert!(!persist);
            }
            _ => panic!("expected Artifact"),
        }
    }

    /// An `artifact` widget with `persist: true` camelCases on the wire and
    /// round-trips unchanged.
    #[test]
    fn artifact_widget_persist_true_camelcase_and_round_trip() {
        let widget = MiniAppWidgetRecord::Artifact {
            id: "a1".into(),
            layout: WidgetLayoutRecord {
                x: 0.0,
                y: 0.0,
                w: 100.0,
                h: 50.0,
            },
            name: "configPath".into(),
            label: "Cfg".into(),
            value: "/etc/config".into(),
            variant: "path".into(),
            persist: true,
        };
        let json = serde_json::to_value(&widget).unwrap();
        assert_eq!(json["persist"], true);
        let back: MiniAppWidgetRecord = serde_json::from_value(json).unwrap();
        assert_eq!(back, widget);
    }

    /// A `text` widget tags on `kind: "text"` and camelCases its style
    /// fields (`fontSize`, not `font_size`), and round-trips unchanged.
    #[test]
    fn text_widget_serializes_camelcase_and_round_trips() {
        let widget = MiniAppWidgetRecord::Text {
            id: "w-txt".into(),
            layout: WidgetLayoutRecord {
                x: 10.0,
                y: 20.0,
                w: 240.0,
                h: 40.0,
            },
            label: "Heading".into(),
            content: "Welcome to the panel".into(),
            style: TextStyleRecord {
                font_size: 18.0,
                color: Some("#ff0000".into()),
                bold: true,
                italic: false,
                align: "center".into(),
            },
        };
        let json = serde_json::to_value(&widget).unwrap();
        assert_eq!(json["kind"], "text");
        assert_eq!(json["content"], "Welcome to the panel");
        assert_eq!(json["style"]["fontSize"], 18.0);
        assert_eq!(json["style"]["color"], "#ff0000");
        assert_eq!(json["style"]["bold"], true);
        assert_eq!(json["style"]["align"], "center");
        // snake_case must NOT leak through.
        assert!(json["style"].get("font_size").is_none());
        let back: MiniAppWidgetRecord = serde_json::from_value(json).unwrap();
        assert_eq!(back, widget);
    }

    /// A `text` widget persisted BEFORE the `style` field existed (or without
    /// one) must still decode: `#[serde(default)]` back-fills the default
    /// style (fontSize 14, align "left") — mirrors the artifact/name and
    /// panelSize back-fill tests.
    #[test]
    fn text_widget_deserializes_without_style_for_backward_compat() {
        let json = serde_json::json!({
            "id": "t1",
            "kind": "text",
            "layout": {"x": 0.0, "y": 0.0, "w": 100.0, "h": 30.0},
            "label": "Note",
            "content": "hello"
        });
        let w: MiniAppWidgetRecord =
            serde_json::from_value(json).expect("should decode text widget without style");
        match w {
            MiniAppWidgetRecord::Text { style, .. } => {
                assert_eq!(style, TextStyleRecord::default());
                assert_eq!(style.font_size, 14.0);
                assert_eq!(style.align, "left");
                assert!(style.color.is_none());
                assert!(!style.bold);
                assert!(!style.italic);
            }
            _ => panic!("expected Text"),
        }
    }

    /// A `text` widget with a PARTIAL `style` (only `bold: true`) fills the
    /// remaining fields from `TextStyleRecord`'s per-field serde defaults
    /// (fontSize 14, align "left", italic false, no colour).
    #[test]
    fn text_widget_partial_style_fills_defaults() {
        let json = serde_json::json!({
            "id": "t2",
            "kind": "text",
            "layout": {"x": 0.0, "y": 0.0, "w": 100.0, "h": 30.0},
            "label": "Note",
            "content": "hi",
            "style": { "bold": true }
        });
        let w: MiniAppWidgetRecord =
            serde_json::from_value(json).expect("should decode text widget with partial style");
        match w {
            MiniAppWidgetRecord::Text { style, .. } => {
                assert!(style.bold);
                assert_eq!(style.font_size, 14.0);
                assert_eq!(style.align, "left");
                assert!(!style.italic);
                assert!(style.color.is_none());
            }
            _ => panic!("expected Text"),
        }
    }

    /// A `button` widget's `style` camelCases its fields (`color`,
    /// `variant`) and round-trips unchanged.
    #[test]
    fn button_widget_style_serializes_camelcase_and_round_trips() {
        let widget = MiniAppWidgetRecord::Button {
            id: "w-btn".into(),
            layout: WidgetLayoutRecord {
                x: 0.0,
                y: 0.0,
                w: 200.0,
                h: 60.0,
            },
            label: "Stop".into(),
            icon: None,
            action: Box::new(MiniAppActionRecord::CommandRef {
                command_id: "cmd-stop".into(),
            }),
            confirm: None,
            style: Some(WidgetStyleRecord {
                color: Some("var(--color-danger)".into()),
                variant: "outline".into(),
            }),
        };
        let json = serde_json::to_value(&widget).unwrap();
        assert_eq!(json["style"]["color"], "var(--color-danger)");
        assert_eq!(json["style"]["variant"], "outline");
        let back: MiniAppWidgetRecord = serde_json::from_value(json).unwrap();
        assert_eq!(back, widget);
    }

    /// A `button` widget persisted BEFORE the `style` field existed (or
    /// without one) must still decode: `#[serde(default)]` back-fills
    /// `None` — mirrors the artifact/name and text/style backward-compat
    /// tests.
    #[test]
    fn button_widget_deserializes_without_style_for_backward_compat() {
        let json = serde_json::json!({
            "id": "b1",
            "kind": "button",
            "layout": {"x": 0.0, "y": 0.0, "w": 100.0, "h": 30.0},
            "label": "Run",
            "action": { "kind": "commandRef", "commandId": "cmd-1" }
        });
        let w: MiniAppWidgetRecord =
            serde_json::from_value(json).expect("should decode button widget without style");
        match w {
            MiniAppWidgetRecord::Button { style, .. } => {
                assert!(style.is_none());
            }
            _ => panic!("expected Button"),
        }
    }

    /// A `toggle` widget persisted BEFORE the `style` field existed (or
    /// without one) must still decode: `#[serde(default)]` back-fills
    /// `None` — mirrors `toggle_status_deserializes_without_on_value_for_backward_compat`.
    #[test]
    fn toggle_widget_deserializes_without_style_for_backward_compat() {
        let json = serde_json::json!({
            "id": "tg1",
            "kind": "toggle",
            "layout": {"x": 0.0, "y": 0.0, "w": 100.0, "h": 30.0},
            "label": "VPN",
            "onAction": { "kind": "commandRef", "commandId": "cmd-on" },
            "offAction": { "kind": "commandRef", "commandId": "cmd-off" }
        });
        let w: MiniAppWidgetRecord =
            serde_json::from_value(json).expect("should decode toggle widget without style");
        match w {
            MiniAppWidgetRecord::Toggle { style, .. } => {
                assert!(style.is_none());
            }
            _ => panic!("expected Toggle"),
        }
    }

    /// A `button` widget's `confirm: None` must be ABSENT on the wire
    /// (`skip_serializing_if`), and a panel persisted BEFORE the field
    /// existed (or with no confirmation configured) must still decode with
    /// `None` — zero migration for existing panels.
    #[test]
    fn button_confirm_none_is_absent_on_wire_and_decodes_back() {
        let widget = MiniAppWidgetRecord::Button {
            id: "w-btn".into(),
            layout: WidgetLayoutRecord {
                x: 0.0,
                y: 0.0,
                w: 200.0,
                h: 60.0,
            },
            label: "Run".into(),
            icon: None,
            action: Box::new(MiniAppActionRecord::CommandRef {
                command_id: "cmd-1".into(),
            }),
            confirm: None,
            style: None,
        };
        let json = serde_json::to_value(&widget).unwrap();
        // Negative: `None` must not leak as an explicit `null` — the field
        // is skipped entirely, matching panels saved before it existed.
        assert!(json.get("confirm").is_none());
        // A legacy panel without the key decodes with `None`.
        let back: MiniAppWidgetRecord = serde_json::from_value(json).unwrap();
        assert_eq!(back, widget);
        match back {
            MiniAppWidgetRecord::Button { confirm, .. } => {
                assert!(confirm.is_none());
            }
            _ => panic!("expected Button"),
        }
    }

    /// A `button` widget with a `confirm` prompt round-trips it as a plain
    /// camelCase `confirm` string (`${name}` refs are stored verbatim —
    /// resolution happens frontend-side at click time).
    #[test]
    fn button_confirm_round_trips() {
        let widget = MiniAppWidgetRecord::Button {
            id: "w-btn".into(),
            layout: WidgetLayoutRecord {
                x: 0.0,
                y: 0.0,
                w: 200.0,
                h: 60.0,
            },
            label: "Prune".into(),
            icon: None,
            action: Box::new(MiniAppActionRecord::CommandRef {
                command_id: "cmd-prune".into(),
            }),
            confirm: Some("Prune ${target} now?".into()),
            style: None,
        };
        let json = serde_json::to_value(&widget).unwrap();
        assert_eq!(json["confirm"], "Prune ${target} now?");
        let back: MiniAppWidgetRecord = serde_json::from_value(json).unwrap();
        assert_eq!(back, widget);
    }

    /// A `style` object with only `variant` set (no `color`) decodes with
    /// `color: None`, per `WidgetStyleRecord`'s per-field serde defaults.
    #[test]
    fn widget_style_partial_decodes_with_default_color() {
        let json = serde_json::json!({
            "id": "b2",
            "kind": "button",
            "layout": {"x": 0.0, "y": 0.0, "w": 100.0, "h": 30.0},
            "label": "Run",
            "action": { "kind": "commandRef", "commandId": "cmd-1" },
            "style": { "variant": "outline" }
        });
        let w: MiniAppWidgetRecord =
            serde_json::from_value(json).expect("should decode button with partial style");
        match w {
            MiniAppWidgetRecord::Button { style, .. } => {
                let style = style.expect("style should be present");
                assert!(style.color.is_none());
                assert_eq!(style.variant, "outline");
            }
            _ => panic!("expected Button"),
        }
    }

    /// `WidgetStyleRecord::default()` agrees with the per-field serde
    /// defaults: fill variant, no colour.
    #[test]
    fn widget_style_record_default_is_fill_with_no_color() {
        let style = WidgetStyleRecord::default();
        assert_eq!(style.variant, "fill");
        assert!(style.color.is_none());
    }

    /// `MiniAppListResult` crosses the IPC boundary camelCase, mirroring the
    /// TS `MiniAppListResult` interface in `miniappRepository`.
    #[test]
    fn list_result_serializes_camelcase() {
        let result = MiniAppListResult {
            miniapps: vec![sample()],
            skipped: vec![SkippedMiniAppRow {
                id: "future".into(),
                name: "From the future".into(),
                error: "unknown variant `holo`".into(),
            }],
        };
        let json = serde_json::to_value(&result).unwrap();
        assert!(json.get("miniapps").is_some());
        assert!(json.get("skipped").is_some());
        assert_eq!(json["skipped"][0]["id"], "future");
        assert_eq!(json["skipped"][0]["name"], "From the future");
        assert_eq!(json["skipped"][0]["error"], "unknown variant `holo`");
    }
}

#[cfg(test)]
mod sqlite_integration_tests {
    use super::*;
    use std::sync::Arc;

    async fn make_pool() -> DbPool {
        let opts = sqlx::sqlite::SqliteConnectOptions::new()
            .filename(":memory:")
            .create_if_missing(true);
        let pool = sqlx::sqlite::SqlitePoolOptions::new()
            .max_connections(1)
            .connect_with(opts)
            .await
            .unwrap();
        sqlx::raw_sql(include_str!("../schema.sql"))
            .execute(&pool)
            .await
            .unwrap();
        Arc::new(pool)
    }

    fn fixture(id: &str, favorite: bool) -> MiniAppRecord {
        MiniAppRecord {
            id: id.into(),
            name: format!("name-{id}"),
            name_key: None,
            description: None,
            description_key: None,
            icon: None,
            widgets: vec![MiniAppWidgetRecord::Button {
                id: "w1".into(),
                layout: WidgetLayoutRecord {
                    x: 0.0,
                    y: 0.0,
                    w: 200.0,
                    h: 60.0,
                },
                label: "Run".into(),
                icon: None,
                action: Box::new(MiniAppActionRecord::CommandRef {
                    command_id: "cmd-1".into(),
                }),
                confirm: None,
                style: None,
            }],
            tabs: None,
            tags: vec!["x".into()],
            category_id: None,
            favorite,
            created_at: format!("2026-07-30T00:00:0{}", id.len() % 10),
            updated_at: "2026-07-30T00:00:00Z".into(),
            last_run_at: None,
            run_count: 0,
            os: None,
            panel_size: PanelSizeRecord { w: 400.0, h: 320.0 },
        }
    }

    #[tokio::test]
    async fn upsert_then_list_returns_inserted_record() {
        let pool = make_pool().await;
        let rec = fixture("one", true);
        upsert(&pool, &rec).await.unwrap();
        let listed = list_all(&pool).await.unwrap();
        assert_eq!(listed, vec![rec]);
    }

    #[tokio::test]
    async fn upsert_updates_existing_id() {
        let pool = make_pool().await;
        let mut rec = fixture("one", false);
        upsert(&pool, &rec).await.unwrap();
        rec.name = "renamed".into();
        rec.run_count = 5;
        rec.favorite = true;
        upsert(&pool, &rec).await.unwrap();
        let listed = list_all(&pool).await.unwrap();
        assert_eq!(listed.len(), 1);
        assert_eq!(listed[0].name, "renamed");
        assert_eq!(listed[0].run_count, 5);
        assert!(listed[0].favorite);
    }

    #[tokio::test]
    async fn get_returns_some_for_existing_and_none_for_missing() {
        let pool = make_pool().await;
        let rec = fixture("one", false);
        upsert(&pool, &rec).await.unwrap();
        assert_eq!(get(&pool, "one").await.unwrap(), Some(rec));
        assert!(get(&pool, "missing").await.unwrap().is_none());
    }

    #[tokio::test]
    async fn delete_removes_record() {
        let pool = make_pool().await;
        let rec = fixture("one", false);
        upsert(&pool, &rec).await.unwrap();
        delete(&pool, "one").await.unwrap();
        assert!(list_all(&pool).await.unwrap().is_empty());
    }

    #[tokio::test]
    async fn delete_missing_id_is_noop() {
        let pool = make_pool().await;
        delete(&pool, "does-not-exist").await.unwrap();
    }

    /// A row that fails record decode (here: a KNOWN widget kind with a
    /// corrupt field — the "real corruption" path that `decode_widgets_json`
    /// deliberately keeps failing) must not blank out the whole listing: it
    /// is reported per-row via `skipped`, and the row itself stays untouched
    /// in SQLite. The historical bug failed the entire `list` IPC on the
    /// first such row while the renderer swallowed the error, so the library
    /// tab looked empty even though every mini-app was still on disk.
    /// (Unknown widget KINDS never reach this path — they are already
    /// isolated per-widget by `decode_skips_unknown_widget_kinds`.)
    #[tokio::test]
    async fn list_all_detailed_reports_corrupt_row_as_skipped() {
        let pool = make_pool().await;
        upsert(&pool, &fixture("good", false)).await.unwrap();
        sqlx::query(
            "INSERT INTO miniapps \
             (id, name, widgets_json, tags_json, favorite, created_at, updated_at, run_count) \
             VALUES ('corrupt', 'Corrupt Panel', \
                     '[{\"id\":\"w1\",\"kind\":\"button\",\"layout\":{\"x\":0,\"y\":0,\"w\":10,\"h\":10},\"action\":{\"kind\":\"commandRef\",\"commandId\":\"c1\"}}]', \
                     '[]', 0, '2026-07-30T00:00:00Z', '2026-07-30T00:00:00Z', 0)",
        )
        .execute(pool.as_ref())
        .await
        .unwrap();

        let listed = list_all_detailed(&pool).await.unwrap();
        assert_eq!(listed.miniapps.len(), 1);
        assert_eq!(listed.miniapps[0].id, "good");
        assert_eq!(listed.skipped.len(), 1);
        assert_eq!(listed.skipped[0].id, "corrupt");
        assert_eq!(listed.skipped[0].name, "Corrupt Panel");
        // serde names the field that made the corrupt widget undecodable.
        assert!(listed.skipped[0].error.contains("label"));

        // Skipping never deletes user data: both rows are still on disk, and
        // the legacy `list_all` wrapper returns just the decodable ones.
        let total: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM miniapps")
            .fetch_one(pool.as_ref())
            .await
            .unwrap();
        assert_eq!(total, 2);
        let legacy = list_all(&pool).await.unwrap();
        assert_eq!(legacy.len(), 1);
        assert_eq!(legacy[0].id, "good");
    }

    /// A non-empty `os` array round-trips through the JSON column, and
    /// swapping it for `None` clears the stored value (the ON CONFLICT
    /// clause covers `os_json`).
    #[tokio::test]
    async fn os_array_round_trips_and_can_be_cleared() {
        let pool = make_pool().await;
        let mut rec = fixture("os", false);
        rec.os = Some(vec!["linux".into(), "macos".into()]);
        upsert(&pool, &rec).await.unwrap();
        let loaded = get(&pool, "os").await.unwrap().unwrap();
        assert_eq!(
            loaded.os,
            Some(vec!["linux".to_string(), "macos".to_string()])
        );

        rec.os = None;
        upsert(&pool, &rec).await.unwrap();
        let loaded = get(&pool, "os").await.unwrap().unwrap();
        assert!(loaded.os.is_none());
    }

    /// The seed i18n keys round-trip through their own scalar columns, and
    /// the ON CONFLICT clause clears them when a mini-app stops being a seed
    /// (the editor drops both keys when a user edits a seed).
    #[tokio::test]
    async fn name_and_description_keys_round_trip_and_can_be_cleared() {
        let pool = make_pool().await;
        let mut rec = fixture("keys", false);
        rec.name_key = Some("miniapps.seeds.openvpn3.name".into());
        rec.description_key = Some("miniapps.seeds.openvpn3.description".into());
        upsert(&pool, &rec).await.unwrap();
        let loaded = get(&pool, "keys").await.unwrap().unwrap();
        assert_eq!(
            loaded.name_key,
            Some("miniapps.seeds.openvpn3.name".to_string())
        );
        assert_eq!(
            loaded.description_key,
            Some("miniapps.seeds.openvpn3.description".to_string())
        );

        rec.name_key = None;
        rec.description_key = None;
        upsert(&pool, &rec).await.unwrap();
        let loaded = get(&pool, "keys").await.unwrap().unwrap();
        assert!(loaded.name_key.is_none());
        assert!(loaded.description_key.is_none());
    }

    /// A toggle widget's `status.on_value` survives the JSON widget column.
    #[tokio::test]
    async fn toggle_on_value_round_trips_through_widgets_json() {
        let pool = make_pool().await;
        let mut rec = fixture("toggle", false);
        rec.widgets = vec![MiniAppWidgetRecord::Toggle {
            id: "w-tog".into(),
            layout: WidgetLayoutRecord {
                x: 0.0,
                y: 0.0,
                w: 160.0,
                h: 44.0,
            },
            label: "VPN".into(),
            on_action: Box::new(MiniAppActionRecord::CommandRef {
                command_id: "cmd-on".into(),
            }),
            off_action: Box::new(MiniAppActionRecord::CommandRef {
                command_id: "cmd-off".into(),
            }),
            status: Some(ToggleStatusRecord {
                source: StatusSourceRecord::Inline {
                    script: "echo connected".into(),
                    shell: None,
                    variables: None,
                },
                interval_ms: Some(5000),
                mapping: StatusMappingRecord {
                    field: None,
                    mode: "raw".into(),
                    rules: None,
                    numeric_thresholds: None,
                },
                on_value: Some("connected".into()),
            }),
            pauses_polling_of: Vec::new(),
            style: None,
        }];
        upsert(&pool, &rec).await.unwrap();
        let loaded = get(&pool, "toggle").await.unwrap().unwrap();
        assert_eq!(loaded.widgets, rec.widgets);
    }

    /// The panel dimensions round-trip through the `panel_size_json` column,
    /// and the ON CONFLICT clause covers them on update.
    #[tokio::test]
    async fn panel_size_round_trips_and_updates() {
        let pool = make_pool().await;
        let mut rec = fixture("panel", false);
        rec.panel_size = PanelSizeRecord { w: 500.0, h: 360.0 };
        upsert(&pool, &rec).await.unwrap();
        let loaded = get(&pool, "panel").await.unwrap().unwrap();
        assert_eq!(loaded.panel_size, PanelSizeRecord { w: 500.0, h: 360.0 });

        rec.panel_size = PanelSizeRecord { w: 240.0, h: 200.0 };
        upsert(&pool, &rec).await.unwrap();
        let loaded = get(&pool, "panel").await.unwrap().unwrap();
        assert_eq!(loaded.panel_size, PanelSizeRecord { w: 240.0, h: 200.0 });
    }

    // --- W1 value widgets: slider / select / checklist --------------------

    /// The three value-widget variants camelCase on the wire
    /// (`targetArtifact`, not `target_artifact`) and round-trip through
    /// serde exactly like the rest of the union.
    #[test]
    fn value_widget_variants_camelcase_and_round_trip() {
        let slider = MiniAppWidgetRecord::Slider {
            default_value: None,
            id: "s1".into(),
            layout: WidgetLayoutRecord {
                x: 16.0,
                y: 16.0,
                w: 180.0,
                h: 48.0,
            },
            label: "Brightness".into(),
            name: "brightnessLevel".into(),
            target_artifact: Some("brightness".into()),
            min: 10.0,
            max: 100.0,
            step: 5.0,
            unit: Some("%".into()),
        };
        let json = serde_json::to_value(&slider).unwrap();
        assert_eq!(json["kind"], "slider");
        assert_eq!(json["targetArtifact"], "brightness");
        assert_eq!(json["min"], 10.0);
        assert_eq!(json["unit"], "%");
        assert!(json.get("target_artifact").is_none());
        let back: MiniAppWidgetRecord = serde_json::from_value(json).unwrap();
        assert_eq!(back, slider);

        // A slider without a unit omits the key on the wire (optional field).
        let bare = MiniAppWidgetRecord::Slider {
            id: "s2".into(),
            layout: WidgetLayoutRecord {
                x: 0.0,
                y: 0.0,
                w: 180.0,
                h: 48.0,
            },
            label: "Volume".into(),
            name: "volume".into(),
            target_artifact: None,
            min: 0.0,
            max: 100.0,
            step: 1.0,
            unit: None,
            default_value: None,
        };
        let json = serde_json::to_value(&bare).unwrap();
        assert!(json.get("unit").is_none());
        // A self-storing slider omits the projection target on the wire.
        assert!(json.get("targetArtifact").is_none());

        let select = MiniAppWidgetRecord::Select {
            default_value: None,
            id: "sel1".into(),
            layout: WidgetLayoutRecord {
                x: 0.0,
                y: 0.0,
                w: 180.0,
                h: 48.0,
            },
            label: "Mode".into(),
            name: "modeChoice".into(),
            target_artifact: Some("mode".into()),
            options: vec![
                MiniAppOptionRecord {
                    value: "on".into(),
                    label: "Enabled".into(),
                },
                // Empty value falls back to the label at render time; the
                // storage layer keeps the empty string verbatim.
                MiniAppOptionRecord {
                    value: "".into(),
                    label: "Disabled".into(),
                },
            ],
        };
        let json = serde_json::to_value(&select).unwrap();
        assert_eq!(json["kind"], "select");
        assert_eq!(json["options"][0]["value"], "on");
        assert_eq!(json["options"][0]["label"], "Enabled");
        let back: MiniAppWidgetRecord = serde_json::from_value(json).unwrap();
        assert_eq!(back, select);

        let checklist = MiniAppWidgetRecord::Checklist {
            default_value: None,
            id: "chk1".into(),
            layout: WidgetLayoutRecord {
                x: 0.0,
                y: 0.0,
                w: 180.0,
                h: 56.0,
            },
            label: "Categories".into(),
            name: "categories".into(),
            target_artifact: Some("categories".into()),
            options: vec![MiniAppOptionRecord {
                value: "cache".into(),
                label: "Package cache".into(),
            }],
        };
        let json = serde_json::to_value(&checklist).unwrap();
        assert_eq!(json["kind"], "checklist");
        let back: MiniAppWidgetRecord = serde_json::from_value(json).unwrap();
        assert_eq!(back, checklist);
    }

    /// Forward compatibility: a panel saved by a NEWER build carries widget
    /// kinds this build does not know. Those entries are skipped (with a
    /// warning) while the known widgets around them keep working — one
    /// forward-kind entry must never poison the whole record.
    #[test]
    fn decode_skips_unknown_widget_kinds() {
        let json = r#"[
            { "kind": "button", "id": "b1", "layout": { "x": 0, "y": 0, "w": 100, "h": 40 },
              "label": "Run", "action": { "kind": "inline", "name": "run", "script": "echo hi" } },
            { "kind": "quantum-flux", "id": "q1", "layout": { "x": 0, "y": 0, "w": 100, "h": 40 }, "label": "?" },
            { "layout": { "x": 0, "y": 0, "w": 100, "h": 40 }, "label": "no kind at all" },
            { "kind": "text", "id": "t1", "layout": { "x": 0, "y": 0, "w": 100, "h": 40 },
              "label": "note", "content": "hello", "style": { "fontSize": 14, "bold": false, "italic": false, "align": "left" } }
        ]"#;
        let widgets = decode_widgets_json(json).unwrap();
        assert_eq!(widgets.len(), 2);
        assert!(matches!(&widgets[0], MiniAppWidgetRecord::Button { id, .. } if id == "b1"));
        assert!(matches!(&widgets[1], MiniAppWidgetRecord::Text { id, .. } if id == "t1"));
    }

    /// The skip is for UNKNOWN kinds only: a KNOWN kind whose fields are
    /// corrupt is real data loss-in-progress and must fail the record loudly
    /// instead of silently shrinking the panel.
    #[test]
    fn decode_fails_on_corrupt_known_kind() {
        // A `slider` missing its required `min` is corrupt known data, not
        // forward data (`targetArtifact` and `name` are optional/defaulted
        // since sliders gained self-storage).
        let json = r#"[
            { "kind": "slider", "id": "s1", "layout": { "x": 0, "y": 0, "w": 100, "h": 40 },
              "label": "Brightness", "max": 100, "step": 1 }
        ]"#;
        let err = decode_widgets_json(json).unwrap_err();
        assert!(err.contains("decode widgets_json"));
    }

    /// W2 numeric widgets: `gauge` / `sparkline` camelCase on the wire
    /// (`intervalMs`, `historyDepth`) and a numeric mapping carries its
    /// `numericThresholds` bands verbatim.
    #[test]
    fn numeric_widget_variants_camelcase_and_round_trip() {
        let mapping = StatusMappingRecord {
            field: None,
            mode: "numeric".into(),
            rules: None,
            numeric_thresholds: Some(vec![
                NumericThresholdRecord {
                    from: 85.0,
                    from_variable: None,
                    color: Some("var(--color-danger)".into()),
                },
                NumericThresholdRecord {
                    from: 60.0,
                    from_variable: None,
                    color: Some("var(--app-color-edit)".into()),
                },
            ]),
        };
        let gauge = MiniAppWidgetRecord::Gauge {
            id: "g1".into(),
            layout: WidgetLayoutRecord {
                x: 0.0,
                y: 0.0,
                w: 220.0,
                h: 64.0,
            },
            label: "CPU".into(),
            source: StatusSourceRecord::Inline {
                script: "echo 42".into(),
                shell: None,
                variables: None,
            },
            interval_ms: 5000,
            mapping: mapping.clone(),
            min: 0.0,
            max: 100.0,
            unit: Some("%".into()),
        };
        let json = serde_json::to_value(&gauge).unwrap();
        assert_eq!(json["kind"], "gauge");
        assert_eq!(json["intervalMs"], 5000);
        assert_eq!(json["mapping"]["mode"], "numeric");
        assert_eq!(json["mapping"]["numericThresholds"][0]["from"], 85.0);
        assert_eq!(json["min"], 0.0);
        let back: MiniAppWidgetRecord = serde_json::from_value(json).unwrap();
        assert_eq!(back, gauge);

        let sparkline = MiniAppWidgetRecord::Sparkline {
            id: "sp1".into(),
            layout: WidgetLayoutRecord {
                x: 0.0,
                y: 0.0,
                w: 220.0,
                h: 64.0,
            },
            label: "Load".into(),
            source: StatusSourceRecord::Inline {
                script: "echo 1".into(),
                shell: None,
                variables: None,
            },
            interval_ms: 5000,
            mapping,
            history_depth: 30,
            visible_bars: None,
            unit: None,
        };
        let json = serde_json::to_value(&sparkline).unwrap();
        assert_eq!(json["kind"], "sparkline");
        assert_eq!(json["historyDepth"], 30);
        assert!(json.get("unit").is_none());
        let back: MiniAppWidgetRecord = serde_json::from_value(json).unwrap();
        assert_eq!(back, sparkline);
    }

    /// W4 table widget: `table` is camelCase on the wire (`intervalMs`,
    /// `rowActions`, nested column/action fields), `delimiter` is omitted
    /// when absent, and a full record round-trips verbatim.
    #[test]
    fn table_widget_camelcase_and_round_trip() {
        let table = MiniAppWidgetRecord::Table {
            id: "t1".into(),
            layout: WidgetLayoutRecord {
                x: 16.0,
                y: 16.0,
                w: 280.0,
                h: 160.0,
            },
            label: "Processes".into(),
            source: StatusSourceRecord::Inline {
                script: "ps -eo pid,comm".into(),
                shell: None,
                variables: None,
            },
            interval_ms: 5000,
            columns: vec![
                MiniAppTableColumnRecord {
                    name: "pid".into(),
                    index: 0,
                    title: None,
                },
                MiniAppTableColumnRecord {
                    name: "name".into(),
                    index: 1,
                    title: Some("Process".into()),
                },
            ],
            row_actions: vec![MiniAppTableRowActionRecord {
                label: "Kill".into(),
                icon: Some("💀".into()),
                script: "kill ${row.pid}".into(),
                run_as_admin: true,
                shell: Some("bash".into()),
            }],
            delimiter: None,
        };
        let json = serde_json::to_value(&table).unwrap();
        assert_eq!(json["kind"], "table");
        assert_eq!(json["intervalMs"], 5000);
        assert_eq!(json["columns"][0]["index"], 0);
        assert_eq!(json["columns"][1]["title"], "Process");
        assert_eq!(json["rowActions"][0]["script"], "kill ${row.pid}");
        assert_eq!(json["rowActions"][0]["runAsAdmin"], true);
        // No explicit delimiter → not serialized (whitespace-split contract).
        assert!(json.get("delimiter").is_none());
        let back: MiniAppWidgetRecord = serde_json::from_value(json).unwrap();
        assert_eq!(back, table);

        // An explicit delimiter round-trips too.
        // Enum struct variants do not support `..base` update syntax —
        // rebuild the variant from the cloned record's fields explicitly.
        let delimited = match table.clone() {
            MiniAppWidgetRecord::Table {
                id,
                layout,
                label,
                source,
                interval_ms,
                columns,
                row_actions,
                ..
            } => MiniAppWidgetRecord::Table {
                id,
                layout,
                label,
                source,
                interval_ms,
                columns,
                row_actions,
                delimiter: Some("|".into()),
            },
            _ => unreachable!("table fixture must be a Table variant"),
        };
        let json = serde_json::to_value(&delimited).unwrap();
        assert_eq!(json["delimiter"], "|");
        let back: MiniAppWidgetRecord = serde_json::from_value(json).unwrap();
        assert_eq!(back, delimited);
    }

    /// W5 output widgets: `log-viewer` / `link` are camelCase on the wire
    /// (`intervalMs`, `maxLines`, `autoScroll`) and round-trip verbatim. The
    /// `status` variant's optional `notify` config round-trips when set and
    /// serialises NOTHING (and decodes to `None`) when absent, so records
    /// saved before W5 stay byte-identical.
    #[test]
    fn output_widget_variants_camelcase_and_round_trip() {
        let source = StatusSourceRecord::Inline {
            script: "journalctl -n 5 --no-pager".into(),
            shell: None,
            variables: None,
        };
        let log_viewer = MiniAppWidgetRecord::LogViewer {
            id: "lg1".into(),
            layout: WidgetLayoutRecord {
                x: 16.0,
                y: 16.0,
                w: 240.0,
                h: 120.0,
            },
            label: "Journal".into(),
            source: source.clone(),
            interval_ms: 5000,
            max_lines: 200,
            auto_scroll: true,
        };
        let json = serde_json::to_value(&log_viewer).unwrap();
        assert_eq!(json["kind"], "log-viewer");
        assert_eq!(json["intervalMs"], 5000);
        assert_eq!(json["maxLines"], 200);
        assert_eq!(json["autoScroll"], true);
        let back: MiniAppWidgetRecord = serde_json::from_value(json).unwrap();
        assert_eq!(back, log_viewer);

        let link = MiniAppWidgetRecord::Link {
            id: "lk1".into(),
            layout: WidgetLayoutRecord {
                x: 16.0,
                y: 16.0,
                w: 160.0,
                h: 40.0,
            },
            label: "Dashboard".into(),
            url: "https://${host}/dashboard".into(),
        };
        let json = serde_json::to_value(&link).unwrap();
        assert_eq!(json["kind"], "link");
        assert_eq!(json["url"], "https://${host}/dashboard");
        let back: MiniAppWidgetRecord = serde_json::from_value(json).unwrap();
        assert_eq!(back, link);

        let notify = MiniAppNotifyConfigRecord {
            rules: vec![MiniAppNotifyRuleRecord {
                match_value: "down".into(),
                // Absent mode omits the key (exact-by-default contract).
                match_mode: None,
            }],
            title: "${appName} is down".into(),
            body: "Host ${host} reported: ${reason}".into(),
        };
        let status = MiniAppWidgetRecord::Status {
            id: "st1".into(),
            layout: WidgetLayoutRecord {
                x: 16.0,
                y: 16.0,
                w: 220.0,
                h: 60.0,
            },
            label: "Ping".into(),
            source: source.clone(),
            interval_ms: 5000,
            mapping: StatusMappingRecord {
                field: None,
                mode: "raw".into(),
                rules: None,
                numeric_thresholds: None,
            },
            notify: Some(notify),
        };
        let json = serde_json::to_value(&status).unwrap();
        assert_eq!(json["kind"], "status");
        assert_eq!(json["notify"]["rules"][0]["match"], "down");
        assert_eq!(json["notify"]["title"], "${appName} is down");
        assert!(json["notify"]["rules"][0].get("matchMode").is_none());
        let back: MiniAppWidgetRecord = serde_json::from_value(json).unwrap();
        assert_eq!(back, status);

        // A status widget saved BEFORE W5 carries no `notify` key: it
        // serialises nothing and decodes to `None` (notifications off).
        let bare = MiniAppWidgetRecord::Status {
            id: "st2".into(),
            layout: WidgetLayoutRecord {
                x: 16.0,
                y: 16.0,
                w: 220.0,
                h: 60.0,
            },
            label: "Ping".into(),
            source,
            interval_ms: 5000,
            mapping: StatusMappingRecord {
                field: None,
                mode: "raw".into(),
                rules: None,
                numeric_thresholds: None,
            },
            notify: None,
        };
        let json = serde_json::to_value(&bare).unwrap();
        assert!(json.get("notify").is_none());
        let back: MiniAppWidgetRecord = serde_json::from_value(json).unwrap();
        assert_eq!(back, bare);
    }

    /// W5 kinds are KNOWN to the skip-decoder: a stored panel carrying them
    /// decodes them as real widgets rather than skipping them as forward
    /// data (the `decode_skips_unknown_widget_kinds` contract).
    #[test]
    fn decode_accepts_w5_widget_kinds() {
        let json = r#"[
            { "kind": "log-viewer", "id": "lg1", "layout": { "x": 0, "y": 0, "w": 240, "h": 120 },
              "label": "Journal", "source": { "kind": "inline", "script": "journalctl -n 5" },
              "intervalMs": 5000, "maxLines": 200, "autoScroll": true },
            { "kind": "link", "id": "lk1", "layout": { "x": 0, "y": 0, "w": 160, "h": 40 },
              "label": "Docs", "url": "https://example.com" }
        ]"#;
        let widgets = decode_widgets_json(json).unwrap();
        assert_eq!(widgets.len(), 2);
        assert!(
            matches!(&widgets[0], MiniAppWidgetRecord::LogViewer { id, max_lines, .. }
                if id == "lg1" && *max_lines == 200)
        );
        assert!(matches!(&widgets[1], MiniAppWidgetRecord::Link { id, .. } if id == "lk1"));
    }

    /// W3 http source: the newtype variant flattens `HttpProbeSpec` next to
    /// the `kind` tag, camelCases every field and round-trips unchanged.
    #[test]
    fn http_source_spec_camelcase_and_round_trip() {
        let source = StatusSourceRecord::Http(HttpProbeSpec {
            url: "https://api.example.com/status?token=${apiToken}".into(),
            method: HttpProbeMethod::Post,
            headers: Some(BTreeMap::from([(
                "Authorization".into(),
                "Bearer ${apiToken}".into(),
            )])),
            body: Some("{\"city\": \"${city}\"}".into()),
            interval_ms: Some(5000),
        });
        let json = serde_json::to_value(&source).unwrap();
        assert_eq!(json["kind"], "http");
        assert_eq!(json["method"], "POST");
        assert_eq!(json["intervalMs"], 5000);
        assert_eq!(json["headers"]["Authorization"], "Bearer ${apiToken}");
        // snake_case must NOT leak through.
        assert!(json.get("interval_ms").is_none());
        let back: StatusSourceRecord = serde_json::from_value(json).unwrap();
        assert_eq!(back, source);
    }

    /// The `http` ACTION variant shares the same spec shape; a GET probe
    /// without headers/body serialises compactly and round-trips.
    #[test]
    fn http_action_spec_round_trips() {
        let action = MiniAppActionRecord::Http(HttpProbeSpec {
            url: "https://hooks.example.com/trigger".into(),
            method: HttpProbeMethod::Get,
            headers: None,
            body: None,
            interval_ms: None,
        });
        let json = serde_json::to_value(&action).unwrap();
        assert_eq!(json["kind"], "http");
        assert_eq!(json["method"], "GET");
        assert!(json.get("headers").is_none());
        assert!(json.get("body").is_none());
        let back: MiniAppActionRecord = serde_json::from_value(json).unwrap();
        assert_eq!(back, action);
    }

    /// An unknown method fails the tagged-enum decode (typed enum, no silent
    /// fallback) — a corrupt method is data corruption, not forward data.
    #[test]
    fn http_probe_method_rejects_unknown_value() {
        let json = serde_json::json!({
            "kind": "http",
            "url": "https://api.example.com",
            "method": "PUT"
        });
        assert!(serde_json::from_value::<StatusSourceRecord>(json).is_err());
    }

    /// The built-in self-metrics source is a configuration-free status
    /// variant: only the `kind` tag is stored, and it round-trips without
    /// gaining any backend-specific fields on the wire.
    #[test]
    fn self_metrics_status_source_round_trips() {
        let source = StatusSourceRecord::SelfMetrics;
        let json = serde_json::to_value(&source).unwrap();
        assert_eq!(json["kind"], "self");
        assert!(json.as_object().unwrap().len() == 1);
        let back: StatusSourceRecord = serde_json::from_value(json).unwrap();
        assert_eq!(back, source);
    }

    /// A KNOWN widget kind carrying an UNKNOWN nested source kind is forward
    /// data from a newer build: the widget is skipped with a warning while
    /// the rest of the panel stays alive — an unknown `source.kind` must not
    /// fail the whole record the way field corruption does.
    #[test]
    fn decode_skips_widget_with_unknown_nested_source_kind() {
        let json = r#"[
            { "kind": "button", "id": "b1", "layout": { "x": 0, "y": 0, "w": 100, "h": 40 },
              "label": "Run", "action": { "kind": "inline", "name": "run", "script": "echo hi" } },
            { "kind": "status", "id": "s1", "layout": { "x": 0, "y": 0, "w": 100, "h": 40 },
              "label": "Health", "source": { "kind": "quantum-source", "beam": "yes" },
              "intervalMs": 5000, "mapping": { "mode": "raw" } }
        ]"#;
        let widgets = decode_widgets_json(json).unwrap();
        assert_eq!(widgets.len(), 1);
        assert!(matches!(&widgets[0], MiniAppWidgetRecord::Button { id, .. } if id == "b1"));
    }

    /// Same forward-compat for nested ACTION kinds (button `action`, toggle
    /// `onAction` / `offAction`) and a toggle's nested `status.source`.
    #[test]
    fn decode_skips_widget_with_unknown_nested_action_or_toggle_source_kind() {
        let json = r#"[
            { "kind": "button", "id": "b1", "layout": { "x": 0, "y": 0, "w": 100, "h": 40 },
              "label": "Run", "action": { "kind": "quantum-action", "beam": "yes" } },
            { "kind": "toggle", "id": "t1", "layout": { "x": 0, "y": 0, "w": 100, "h": 40 },
              "label": "Auto", "onAction": { "kind": "inline", "name": "on", "script": "echo on" },
              "offAction": { "kind": "inline", "name": "off", "script": "echo off" },
              "status": { "source": { "kind": "quantum-source" }, "mapping": { "mode": "raw" } } }
        ]"#;
        let widgets = decode_widgets_json(json).unwrap();
        assert_eq!(widgets.len(), 0);
    }

    /// This build's OWN `http` kind must decode (the nested skip only fires
    /// for kinds this build does not know).
    #[test]
    fn decode_accepts_nested_http_kinds() {
        let json = r#"[
            { "kind": "status", "id": "s1", "layout": { "x": 0, "y": 0, "w": 100, "h": 40 },
              "label": "Health", "source": { "kind": "http", "url": "https://api.example.com",
              "method": "GET" }, "intervalMs": 5000, "mapping": { "mode": "raw" } }
        ]"#;
        let widgets = decode_widgets_json(json).unwrap();
        assert_eq!(widgets.len(), 1);
        assert!(
            matches!(&widgets[0], MiniAppWidgetRecord::Status { source: StatusSourceRecord::Http(spec), .. }
                if spec.method == HttpProbeMethod::Get)
        );
    }

    /// Same storage guarantee for the built-in `self` source: a saved panel
    /// carrying a self-metrics status widget must decode instead of being
    /// treated as forward data.
    #[test]
    fn decode_accepts_nested_self_metrics_kind() {
        let json = r#"[
            { "kind": "status", "id": "s1", "layout": { "x": 0, "y": 0, "w": 100, "h": 40 },
              "label": "ProcMix", "source": { "kind": "self" }, "intervalMs": 5000,
              "mapping": { "mode": "numeric", "field": "totalCpuPercent" } }
        ]"#;
        let widgets = decode_widgets_json(json).unwrap();
        assert_eq!(widgets.len(), 1);
        assert!(matches!(
            &widgets[0],
            MiniAppWidgetRecord::Status {
                source: StatusSourceRecord::SelfMetrics,
                ..
            }
        ));
    }
}
