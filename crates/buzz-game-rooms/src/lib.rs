//! Small WebSocket rooms for playing a game with friends.
//!
//! A room is a shared JSON document, a list of who is here, and a host role. The server orders writes to the document
//! and relays small messages; it does not understand or run the game. The host is simply the player who has been here
//! longest, so when they leave the next player takes over with no election.
//!
//! The room lives in memory and ends when its last player leaves. Every limit here is a bound on one room or one
//! connection; there is no database and no durable state in this crate.

use std::collections::HashMap;
use std::sync::{Arc, Mutex, MutexGuard};
use std::time::{Duration, Instant};

use axum::body::Bytes;
use axum::extract::ws::{Message, WebSocket, WebSocketUpgrade};
use axum::extract::{Path, State};
use axum::http::{header::CONTENT_TYPE, HeaderValue, Method, StatusCode};
use axum::response::{IntoResponse, Response};
use axum::routing::{get, post};
use axum::{Json, Router};
use futures_util::{SinkExt, StreamExt};
use serde::Deserialize;
use serde_json::{json, Map, Value};
use tokio::sync::mpsc;
use tower_http::cors::{AllowOrigin, Any, CorsLayer};
use uuid::Uuid;

pub const MAX_PLAYERS: usize = 8;
pub const MAX_DOC_BYTES: usize = 64 * 1024;
pub const MAX_MESSAGE_BYTES: usize = 4 * 1024;
pub const MAX_ROOMS: usize = 1_000;
pub const MAX_NAME_CHARS: usize = 40;
pub const MAX_UPDATE_KEYS: usize = 128;

const RATE_WINDOW: Duration = Duration::from_secs(1);
const MAX_MESSAGES_PER_SECOND: u32 = 60;
const MAX_INCOMING_BYTES: usize = 16 * 1024;
/// A ping keeps an idle room alive through proxies; a connection that has not been heard from for this long is gone.
const PING_EVERY: Duration = Duration::from_secs(20);
const IDLE_LIMIT: Duration = Duration::from_secs(70);

/// The body of `POST /rooms`.
#[derive(Deserialize, Default)]
pub struct CreateRoom {
    /// The project coordinate the room is for. Kept with the room; the server never reads it.
    #[serde(default)]
    pub game: Option<String>,
}

struct Player {
    id: String,
    name: Option<String>,
    tx: mpsc::UnboundedSender<String>,
}

struct Room {
    game: Option<String>,
    seq: u64,
    doc: Map<String, Value>,
    players: Vec<Player>,
}

struct Join {
    player: String,
}

#[derive(Debug, PartialEq, Eq)]
pub enum JoinError {
    NotFound,
    Full,
}

impl JoinError {
    fn code(&self) -> &'static str {
        match self {
            Self::NotFound => "room_not_found",
            Self::Full => "room_full",
        }
    }
}

/// All the rooms of one server process.
pub struct Rooms {
    inner: Mutex<HashMap<String, Room>>,
    max_rooms: usize,
}

impl Default for Rooms {
    fn default() -> Self {
        Self::new()
    }
}

impl Rooms {
    pub fn new() -> Self {
        Self::with_max_rooms(MAX_ROOMS)
    }

    pub fn with_max_rooms(max_rooms: usize) -> Self {
        Self {
            inner: Mutex::new(HashMap::new()),
            max_rooms,
        }
    }

    fn lock(&self) -> MutexGuard<'_, HashMap<String, Room>> {
        self.inner
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner())
    }

    /// Open a room with an unguessable id. `None` when the process already holds its most.
    pub fn create(&self, game: Option<String>) -> Option<String> {
        let mut rooms = self.lock();
        if rooms.len() >= self.max_rooms {
            return None;
        }
        for _ in 0..8 {
            let id = Uuid::new_v4().simple().to_string();
            if !rooms.contains_key(&id) {
                rooms.insert(
                    id.clone(),
                    Room {
                        game: game.clone(),
                        seq: 0,
                        doc: Map::new(),
                        players: Vec::new(),
                    },
                );
                return Some(id);
            }
        }
        None
    }

    pub fn exists(&self, id: &str) -> bool {
        self.lock().contains_key(id)
    }

    pub fn room_count(&self) -> usize {
        self.lock().len()
    }

    /// Put a connection in a room and send it the welcome and the room's presence.
    fn join(&self, room_id: &str, tx: mpsc::UnboundedSender<String>) -> Result<Join, JoinError> {
        let mut rooms = self.lock();
        let room = rooms.get_mut(room_id).ok_or(JoinError::NotFound)?;
        if room.players.len() >= MAX_PLAYERS {
            return Err(JoinError::Full);
        }
        let player = new_player_id(room);
        // Join first, so the roster in the welcome already has the new player in it and the first player is host.
        let welcome_tx = tx.clone();
        room.players.push(Player {
            id: player.clone(),
            name: None,
            tx,
        });
        let welcome = json!({
            "type": "welcome",
            "room": room_id,
            "game": room.game,
            "you": player,
            "host": host_of(room),
            "players": roster(room),
            "seq": room.seq,
            "doc": room.doc,
        })
        .to_string();
        let _ = welcome_tx.send(welcome);
        broadcast(room, &presence(room));
        Ok(Join { player })
    }

    /// Take a connection out. When the room has nobody left it is gone; otherwise presence, including the new host,
    /// goes to everyone left.
    fn leave(&self, room_id: &str, player_id: &str) {
        let mut rooms = self.lock();
        let Some(room) = rooms.get_mut(room_id) else {
            return;
        };
        let before = room.players.len();
        room.players.retain(|player| player.id != player_id);
        if room.players.len() == before {
            return;
        }
        if room.players.is_empty() {
            rooms.remove(room_id);
            return;
        }
        broadcast(room, &presence(room));
    }

    fn send_error(&self, room_id: &str, player_id: &str, code: &str) {
        let rooms = self.lock();
        let Some(room) = rooms.get(room_id) else {
            return;
        };
        let Some(player) = room.players.iter().find(|player| player.id == player_id) else {
            return;
        };
        let _ = player
            .tx
            .send(json!({"type": "error", "code": code}).to_string());
    }

    /// Read one client message. Errors go only to the sender and never close the room or its document.
    fn receive(&self, room_id: &str, player_id: &str, text: &str) {
        let message: ClientMessage = match serde_json::from_str(text) {
            Ok(message) => message,
            Err(_) => {
                self.send_error(room_id, player_id, "bad_message");
                return;
            }
        };
        let mut rooms = self.lock();
        let Some(room) = rooms.get_mut(room_id) else {
            return;
        };
        let Some(tx) = room
            .players
            .iter()
            .find(|player| player.id == player_id)
            .map(|player| player.tx.clone())
        else {
            return;
        };
        match message {
            ClientMessage::Hello { name } => {
                let name = clean_name(&name);
                if let Some(player) = room
                    .players
                    .iter_mut()
                    .find(|player| player.id == player_id)
                {
                    player.name = name;
                }
                broadcast(room, &presence(room));
            }
            ClientMessage::Set { values, delete } => {
                if values.len() + delete.len() > MAX_UPDATE_KEYS
                    || values.keys().any(|key| !valid_key(key))
                    || delete.iter().any(|key| !valid_key(key))
                {
                    let _ = tx.send(error("bad_update"));
                    return;
                }
                let mut next = room.doc.clone();
                for key in &delete {
                    next.remove(key);
                }
                for (key, value) in &values {
                    next.insert(key.clone(), value.clone());
                }
                let size = serde_json::to_vec(&next).map(|bytes| bytes.len());
                match size {
                    Ok(size) if size <= MAX_DOC_BYTES => {}
                    _ => {
                        let _ = tx.send(error("doc_too_large"));
                        return;
                    }
                }
                room.doc = next;
                room.seq += 1;
                broadcast(
                    room,
                    &json!({
                        "type": "doc",
                        "seq": room.seq,
                        "values": values,
                        "deleted": delete,
                    })
                    .to_string(),
                );
            }
            ClientMessage::Msg { data } => {
                let text = json!({"type": "msg", "from": player_id, "data": data}).to_string();
                if text.len() > MAX_MESSAGE_BYTES {
                    let _ = tx.send(error("message_too_large"));
                    return;
                }
                for player in &room.players {
                    if player.id != player_id {
                        let _ = player.tx.send(text.clone());
                    }
                }
            }
        }
    }
}

#[derive(Deserialize)]
#[serde(tag = "type", rename_all = "snake_case")]
enum ClientMessage {
    Hello {
        name: String,
    },
    Set {
        #[serde(default)]
        values: Map<String, Value>,
        #[serde(default)]
        delete: Vec<String>,
    },
    Msg {
        data: Value,
    },
}

fn error(code: &str) -> String {
    json!({"type": "error", "code": code}).to_string()
}

fn host_of(room: &Room) -> Option<&str> {
    room.players.first().map(|player| player.id.as_str())
}

fn roster(room: &Room) -> Vec<Value> {
    room.players
        .iter()
        .map(|player| json!({"id": player.id, "name": player.name}))
        .collect()
}

fn presence(room: &Room) -> String {
    json!({
        "type": "presence",
        "players": roster(room),
        "host": host_of(room),
    })
    .to_string()
}

fn broadcast(room: &Room, text: &str) {
    for player in &room.players {
        let _ = player.tx.send(text.to_owned());
    }
}

fn new_player_id(room: &Room) -> String {
    for _ in 0..8 {
        let id = format!("p{}", &Uuid::new_v4().simple().to_string()[..10]);
        if !room.players.iter().any(|player| player.id == id) {
            return id;
        }
    }
    format!("p{}", &Uuid::new_v4().simple().to_string()[..14])
}

fn clean_name(raw: &str) -> Option<String> {
    let name: String = raw
        .chars()
        .filter(|ch| !ch.is_control())
        .take(MAX_NAME_CHARS)
        .collect();
    let name = name.trim();
    (!name.is_empty()).then(|| name.to_owned())
}

fn valid_key(key: &str) -> bool {
    !key.is_empty() && key.len() <= 128 && !key.chars().any(char::is_control)
}

struct RateWindow {
    start: Instant,
    count: u32,
}

impl RateWindow {
    fn new() -> Self {
        Self {
            start: Instant::now(),
            count: 0,
        }
    }

    fn allow(&mut self, now: Instant) -> bool {
        if now.saturating_duration_since(self.start) >= RATE_WINDOW {
            self.start = now;
            self.count = 0;
        }
        self.count += 1;
        self.count <= MAX_MESSAGES_PER_SECOND
    }
}

async fn connection(mut socket: WebSocket, room_id: String, rooms: Arc<Rooms>) {
    let (tx, mut rx) = mpsc::unbounded_channel::<String>();
    let player_id = match rooms.join(&room_id, tx) {
        Ok(join) => join.player,
        Err(err) => {
            let _ = socket.send(Message::Text(error(err.code()).into())).await;
            let _ = socket.send(Message::Close(None)).await;
            return;
        }
    };
    let (mut sink, mut stream) = socket.split();
    let mut window = RateWindow::new();
    let mut ticker = tokio::time::interval(PING_EVERY);
    ticker.set_missed_tick_behavior(tokio::time::MissedTickBehavior::Delay);
    ticker.tick().await;
    let mut last_seen = Instant::now();
    loop {
        tokio::select! {
            outgoing = rx.recv() => {
                let Some(text) = outgoing else { break };
                if sink.send(Message::Text(text.into())).await.is_err() {
                    break;
                }
            }
            _ = ticker.tick() => {
                if last_seen.elapsed() > IDLE_LIMIT {
                    break;
                }
                if sink.send(Message::Ping(Bytes::from_static(b"creaton"))).await.is_err() {
                    break;
                }
            }
            incoming = stream.next() => {
                last_seen = Instant::now();
                match incoming {
                    Some(Ok(Message::Text(text))) => {
                        if !window.allow(Instant::now()) {
                            continue;
                        }
                        if text.len() > MAX_MESSAGE_BYTES {
                            rooms.send_error(&room_id, &player_id, "message_too_large");
                            continue;
                        }
                        rooms.receive(&room_id, &player_id, text.as_str());
                    }
                    Some(Ok(Message::Close(_))) | None => break,
                    Some(Ok(_)) => {}
                    Some(Err(_)) => break,
                }
            }
        }
    }
    rooms.leave(&room_id, &player_id);
}

async fn create_room(State(rooms): State<Arc<Rooms>>, Json(body): Json<CreateRoom>) -> Response {
    let game = body
        .game
        .filter(|game| game.len() <= 300 && !game.chars().any(char::is_control));
    match rooms.create(game) {
        Some(id) => (StatusCode::CREATED, Json(json!({"id": id}))).into_response(),
        None => (
            StatusCode::SERVICE_UNAVAILABLE,
            Json(json!({"error": "busy"})),
        )
            .into_response(),
    }
}

async fn health() -> Json<Value> {
    Json(json!({"ok": true}))
}

async fn room_socket(
    ws: WebSocketUpgrade,
    Path(id): Path<String>,
    State(rooms): State<Arc<Rooms>>,
) -> Response {
    if !rooms.exists(&id) {
        return (StatusCode::NOT_FOUND, "no such room").into_response();
    }
    ws.max_message_size(MAX_INCOMING_BYTES)
        .on_upgrade(move |socket| connection(socket, id, rooms))
        .into_response()
}

/// The origins a browser may call `POST /rooms` from, from `BUZZ_GAME_ROOMS_ORIGINS` (comma separated). A literal `*`
/// allows every origin; it is for a local try-out only. When unset, no cross-origin browser call is allowed.
pub fn allowed_origins_from_env() -> Vec<String> {
    std::env::var("BUZZ_GAME_ROOMS_ORIGINS")
        .unwrap_or_default()
        .split(',')
        .map(str::trim)
        .filter(|origin| !origin.is_empty())
        .map(str::to_owned)
        .collect()
}

/// The whole service limited to the given browser origins: `POST /rooms`, `GET /rooms/{id}/ws`, `GET /health`.
pub fn router_with_origins(rooms: Arc<Rooms>, origins: &[String]) -> Router {
    let lazy = CorsLayer::new()
        .allow_methods([Method::POST, Method::GET])
        .allow_headers([CONTENT_TYPE]);
    let cors = if origins.iter().any(|origin| origin.trim() == "*") {
        lazy.allow_origin(Any)
    } else {
        let values: Vec<HeaderValue> = origins
            .iter()
            .filter_map(|origin| HeaderValue::from_str(origin.trim()).ok())
            .collect();
        lazy.allow_origin(AllowOrigin::list(values))
    };
    Router::new()
        .route("/health", get(health))
        .route("/rooms", post(create_room))
        .route("/rooms/{id}/ws", get(room_socket))
        .layer(cors)
        .with_state(rooms)
}

/// The whole service with the origins from `BUZZ_GAME_ROOMS_ORIGINS`.
pub fn router(rooms: Arc<Rooms>) -> Router {
    router_with_origins(rooms, &allowed_origins_from_env())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn joined(rooms: &Rooms, room: &str) -> (String, mpsc::UnboundedReceiver<String>) {
        let (tx, rx) = mpsc::unbounded_channel();
        let join = rooms.join(room, tx).expect("the room takes another player");
        (join.player, rx)
    }

    fn drain(rx: &mut mpsc::UnboundedReceiver<String>) -> Vec<Value> {
        let mut out = Vec::new();
        while let Ok(text) = rx.try_recv() {
            out.push(serde_json::from_str(&text).expect("the server sends JSON"));
        }
        out
    }

    #[test]
    fn the_first_player_is_host_and_the_next_takes_over() {
        let rooms = Rooms::new();
        let id = rooms.create(None).expect("a room");
        let (one, mut one_rx) = joined(&rooms, &id);
        let welcome = drain(&mut one_rx)
            .into_iter()
            .find(|m| m["type"] == "welcome")
            .expect("welcome");
        assert_eq!(welcome["host"], one);
        assert_eq!(welcome["seq"], 0);
        let (two, mut two_rx) = joined(&rooms, &id);
        assert_eq!(two.len(), 11);
        let presence = drain(&mut two_rx)
            .into_iter()
            .find(|m| m["type"] == "presence")
            .expect("presence");
        assert_eq!(presence["host"], one);
        rooms.leave(&id, &one);
        let presence = drain(&mut two_rx)
            .into_iter()
            .rev()
            .find(|m| m["type"] == "presence")
            .expect("presence after the host leaves");
        assert_eq!(presence["host"], two);
        rooms.leave(&id, &two);
        assert_eq!(rooms.room_count(), 0);
    }

    #[test]
    fn a_set_is_ordered_and_a_late_joiner_gets_the_whole_document() {
        let rooms = Rooms::new();
        let id = rooms.create(None).expect("a room");
        let (one, mut one_rx) = joined(&rooms, &id);
        let (two, mut two_rx) = joined(&rooms, &id);
        drain(&mut one_rx);
        drain(&mut two_rx);
        rooms.receive(
            &id,
            &two,
            r#"{"type":"set","values":{"charge":3,"who":"two"}}"#,
        );
        let doc = drain(&mut one_rx)
            .into_iter()
            .find(|m| m["type"] == "doc")
            .expect("the other player gets the document change");
        assert_eq!(doc["seq"], 1);
        assert_eq!(doc["values"]["charge"], 3);
        let (three, mut three_rx) = joined(&rooms, &id);
        let welcome = drain(&mut three_rx)
            .into_iter()
            .find(|m| m["type"] == "welcome")
            .expect("welcome");
        assert_eq!(welcome["seq"], 1);
        assert_eq!(welcome["doc"]["charge"], 3);
        assert_eq!(welcome["doc"]["who"], "two");
        assert_eq!(welcome["host"], one);
        rooms.receive(&id, &three, r#"{"type":"set","delete":["who"]}"#);
        let docs = drain(&mut three_rx);
        assert_eq!(docs.last().expect("a doc")["deleted"][0], "who");
        assert_eq!(one.len(), 11);
    }

    #[test]
    fn a_document_that_would_grow_past_the_bound_is_refused() {
        let rooms = Rooms::new();
        let id = rooms.create(None).expect("a room");
        let (one, mut rx) = joined(&rooms, &id);
        drain(&mut rx);
        let big = "x".repeat(MAX_DOC_BYTES);
        rooms.receive(
            &id,
            &one,
            &serde_json::to_string(&json!({"type":"set","values":{"big": big}})).expect("JSON"),
        );
        let error = drain(&mut rx)
            .into_iter()
            .find(|m| m["type"] == "error")
            .expect("an error");
        assert_eq!(error["code"], "doc_too_large");
        // The document is unchanged and the next join sees seq 0.
        let (_, mut two_rx) = joined(&rooms, &id);
        let welcome = drain(&mut two_rx)
            .into_iter()
            .find(|m| m["type"] == "welcome")
            .expect("welcome");
        assert_eq!(welcome["seq"], 0);
        assert_eq!(welcome["doc"], json!({}));
    }
}
