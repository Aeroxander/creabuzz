//! First-party Play analytics: `POST /api/analytics`.
//!
//! Deliberately small and anonymous: the app posts a few allowlisted funnel event names with a random `visitor` and
//! `session` id, optional surface/game tags and a flat properties object. No wallet, pubkey, IP or content is stored.
//! The endpoint is public (in `NIP_FI_EXEMPT_PREFIXES`) and bounded: 1–20 events per request, known event names, a
//! flat object of primitive properties up to 2 KiB. Reports live in `scripts/play-analytics-report.mjs`.

use axum::extract::State;
use axum::http::StatusCode;
use axum::response::{IntoResponse, Response};
use axum::Json;
use serde::Deserialize;
use serde_json::{json, Value};

use crate::state::AppState;
use buzz_db::PlayAnalyticsEvent;

const EVENT_NAMES: &[&str] = &[
    "visit",
    "game_open",
    "play_start",
    "clip_open",
    "clip_share",
    "share_click",
    "item_shelf_view",
    "buy_started",
    "buy_confirmed",
    "publish_succeeded",
];
const MAX_EVENTS: usize = 20;
const MAX_PROPERTIES_BYTES: usize = 2_048;
const ID: &str = "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789_-";

#[derive(Debug, Deserialize)]
/// One analytics batch: a visitor/session id and the events to record.
pub struct Body {
    visitor: String,
    session: String,
    events: Vec<RawEvent>,
}

#[derive(Debug, Deserialize)]
/// A single event in a batch (name plus optional flat props).
pub struct RawEvent {
    event: String,
    #[serde(default)]
    props: Option<Value>,
}

fn valid_id(value: &str) -> bool {
    (8..=64).contains(&value.len()) && value.chars().all(|c| ID.contains(c))
}

fn clean_tag(value: Option<&Value>) -> Result<Option<String>, ()> {
    match value {
        None => Ok(None),
        Some(Value::String(text)) if text.len() <= 120 && !text.chars().any(|c| c.is_control()) => {
            Ok(Some(text.clone()))
        }
        _ => Err(()),
    }
}

/// Flat primitive props only (no nested objects/arrays), encoded size at most 2 KiB.
fn flat_props(value: Option<&Value>) -> Result<Value, ()> {
    let Some(value) = value else {
        return Ok(json!({}));
    };
    let Value::Object(map) = value else {
        return Err(());
    };
    if map.len() > 16 {
        return Err(());
    }
    for (key, item) in map {
        if key.is_empty() || key.len() > 40 {
            return Err(());
        }
        let ok = match item {
            Value::String(text) => text.len() <= 200 && !text.chars().any(|c| c.is_control()),
            Value::Number(_) | Value::Bool(_) | Value::Null => true,
            _ => false,
        };
        if !ok {
            return Err(());
        }
    }
    if serde_json::to_vec(value)
        .map(|b| b.len())
        .unwrap_or(usize::MAX)
        > MAX_PROPERTIES_BYTES
    {
        return Err(());
    }
    Ok(value.clone())
}

fn bad(message: &'static str) -> Response {
    (StatusCode::BAD_REQUEST, Json(json!({ "error": message }))).into_response()
}

/// `POST /api/analytics` — record up to 20 allowlisted anonymous events for one visitor/session.
pub(crate) async fn record(
    State(state): State<std::sync::Arc<AppState>>,
    Json(body): Json<Body>,
) -> Response {
    if !valid_id(&body.visitor) || !valid_id(&body.session) {
        return bad("bad_analytics_id");
    }
    if body.events.is_empty() || body.events.len() > MAX_EVENTS {
        return bad("bad_analytics_events");
    }
    let mut events = Vec::with_capacity(body.events.len());
    for raw in &body.events {
        if !EVENT_NAMES.contains(&raw.event.as_str()) {
            return bad("bad_analytics_event");
        }
        let props = match flat_props(raw.props.as_ref()) {
            Ok(props) => props,
            Err(()) => return bad("bad_analytics_props"),
        };
        let surface = match clean_tag(props.get("surface")) {
            Ok(value) => value,
            Err(()) => return bad("bad_analytics_props"),
        };
        let game_id = match clean_tag(props.get("game")) {
            Ok(value) => value,
            Err(()) => return bad("bad_analytics_props"),
        };
        events.push(PlayAnalyticsEvent {
            event: raw.event.clone(),
            surface,
            game_id,
            properties: props,
        });
    }
    match state
        .db
        .record_play_analytics(&body.visitor, &body.session, &events)
        .await
    {
        Ok(accepted) => (
            StatusCode::ACCEPTED,
            Json(json!({ "ok": true, "accepted": accepted })),
        )
            .into_response(),
        Err(error) => {
            tracing::warn!(?error, "could not store play analytics");
            (
                StatusCode::SERVICE_UNAVAILABLE,
                Json(json!({ "error": "analytics_unavailable" })),
            )
                .into_response()
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn ids_and_events_are_bounded() {
        assert!(valid_id("visitor-1234"));
        assert!(!valid_id("short"));
        assert!(!valid_id("has space 123"));
        assert!(!valid_id(&"a".repeat(65)));
        assert!(EVENT_NAMES.contains(&"visit"));
        assert!(!EVENT_NAMES.contains(&"anonymous.track"));
    }

    #[test]
    fn props_are_flat_and_bounded() {
        assert_eq!(flat_props(None).unwrap(), json!({}));
        assert_eq!(
            flat_props(Some(&json!({"game": "g", "n": 2}))).unwrap(),
            json!({"game": "g", "n": 2})
        );
        assert!(flat_props(Some(&json!({"nested": {"x": 1}}))).is_err());
        assert!(flat_props(Some(&json!({"list": [1]}))).is_err());
        assert!(flat_props(Some(&json!({"long": "x".repeat(201)}))).is_err());
        assert!(flat_props(Some(&json!({"a": "x".repeat(400)}))).is_err());
    }
}
