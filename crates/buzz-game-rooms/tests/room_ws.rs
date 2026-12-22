//! Two (and then three) real WebSocket clients against the room service on a local port.

use std::sync::Arc;
use std::time::Duration;

use buzz_game_rooms::{router_with_origins, Rooms};
use futures_util::{SinkExt, StreamExt};
use serde_json::{json, Value};
use tokio::net::TcpListener;
use tokio_tungstenite::tungstenite::Message;
use tokio_tungstenite::{connect_async, MaybeTlsStream, WebSocketStream};

type Ws = WebSocketStream<MaybeTlsStream<tokio::net::TcpStream>>;

async fn start_with_origins(origins: &[&str]) -> (String, Arc<Rooms>) {
    let listener = TcpListener::bind("127.0.0.1:0").await.expect("bind");
    let addr = listener.local_addr().expect("address");
    let rooms = Arc::new(Rooms::new());
    let allowed: Vec<String> = origins.iter().map(|origin| (*origin).to_owned()).collect();
    let app = router_with_origins(rooms.clone(), &allowed);
    tokio::spawn(async move {
        axum::serve(listener, app).await.expect("serve");
    });
    (format!("{addr}"), rooms)
}

async fn start() -> (String, Arc<Rooms>) {
    start_with_origins(&[]).await
}

async fn join(addr: &str, room: &str) -> Ws {
    let url = format!("ws://{addr}/rooms/{room}/ws");
    let (ws, _) = connect_async(url).await.expect("connect");
    ws
}

async fn send(ws: &mut Ws, value: Value) {
    ws.send(Message::Text(value.to_string().into()))
        .await
        .expect("send");
}

async fn read(ws: &mut Ws) -> Value {
    let message = tokio::time::timeout(Duration::from_secs(3), ws.next())
        .await
        .expect("a message in time")
        .expect("a message")
        .expect("a good message");
    match message {
        Message::Text(text) => serde_json::from_str(text.as_str()).expect("JSON"),
        other => panic!("not text: {other:?}"),
    }
}

async fn until(ws: &mut Ws, mut wanted: impl FnMut(&Value) -> bool) -> Value {
    for _ in 0..20 {
        let message = read(ws).await;
        if wanted(&message) {
            return message;
        }
    }
    panic!("the message did not arrive");
}

#[tokio::test]
async fn two_players_share_a_document_a_message_and_a_host() {
    let (addr, rooms) = start().await;
    let http = reqwest::Client::new();
    let made = http
        .post(format!("http://{addr}/rooms"))
        .json(&json!({"game": "37001:abc:beacon"}))
        .send()
        .await
        .expect("POST /rooms");
    assert_eq!(made.status(), 201);
    let room = made.json::<Value>().await.expect("room JSON")["id"]
        .as_str()
        .expect("id")
        .to_owned();

    let mut a = join(&addr, &room).await;
    let welcome = read(&mut a).await;
    assert_eq!(welcome["type"], "welcome");
    assert_eq!(welcome["game"], "37001:abc:beacon");
    assert_eq!(welcome["players"].as_array().map(Vec::len), Some(1));
    let a_id = welcome["you"].as_str().expect("own id").to_owned();
    assert_eq!(welcome["host"], a_id);
    assert_eq!(read(&mut a).await["type"], "presence");

    send(&mut a, json!({"type":"hello","name":"Rae"})).await;
    let presence = until(&mut a, |m| {
        m["type"] == "presence" && m["players"][0]["name"] == "Rae"
    })
    .await;
    assert_eq!(presence["host"], a_id);

    let mut b = join(&addr, &room).await;
    let welcome = read(&mut b).await;
    assert_eq!(welcome["host"], a_id);
    assert_eq!(welcome["players"].as_array().map(Vec::len), Some(2));
    let b_id = welcome["you"].as_str().expect("own id").to_owned();
    // A sees the second player arrive.
    until(&mut a, |m| {
        m["type"] == "presence" && m["players"].as_array().map(Vec::len) == Some(2)
    })
    .await;

    send(
        &mut b,
        json!({"type":"set","values":{"charge":2,"beacon":"north"}}),
    )
    .await;
    let doc = until(&mut a, |m| m["type"] == "doc").await;
    assert_eq!(doc["seq"], 1);
    assert_eq!(doc["values"]["charge"], 2);
    let doc = until(&mut b, |m| m["type"] == "doc").await;
    assert_eq!(doc["seq"], 1);
    assert_eq!(doc["values"]["beacon"], "north");

    send(&mut b, json!({"type":"msg","data":{"jump":true}})).await;
    let relayed = until(&mut a, |m| m["type"] == "msg").await;
    assert_eq!(relayed["from"], b_id);
    assert_eq!(relayed["data"]["jump"], true);

    // A late player gets the document at its sequence, and all three are here.
    let mut c = join(&addr, &room).await;
    let welcome = read(&mut c).await;
    assert_eq!(welcome["seq"], 1);
    assert_eq!(welcome["doc"]["charge"], 2);
    assert_eq!(welcome["players"].as_array().map(Vec::len), Some(3));
    assert_eq!(welcome["host"], a_id);

    // The host closes their tab: the next player is host without an election.
    a.close(None).await.expect("close");
    let presence = until(&mut b, |m| m["type"] == "presence" && m["host"] == b_id).await;
    assert_eq!(presence["players"].as_array().map(Vec::len), Some(2));

    b.close(None).await.expect("close");
    c.close(None).await.expect("close");
    for _ in 0..50 {
        if rooms.room_count() == 0 {
            break;
        }
        tokio::time::sleep(Duration::from_millis(20)).await;
    }
    assert_eq!(rooms.room_count(), 0);
}

#[tokio::test]
async fn a_room_does_not_exist_until_one_is_created() {
    let (addr, _rooms) = start().await;
    let url = format!("ws://{addr}/rooms/nope/ws");
    let result = connect_async(url).await;
    assert!(
        result.is_err(),
        "the upgrade is refused before a socket exists"
    );
}

#[tokio::test]
async fn a_browser_can_create_a_room_only_from_an_allowed_origin() {
    let (addr, _rooms) = start_with_origins(&["https://app.example"]).await;
    let http = reqwest::Client::new();
    let preflight = |origin: &'static str| {
        let http = http.clone();
        let url = format!("http://{addr}/rooms");
        async move {
            http.request(reqwest::Method::OPTIONS, url)
                .header("Origin", origin)
                .header("Access-Control-Request-Method", "POST")
                .header("Access-Control-Request-Headers", "content-type")
                .send()
                .await
                .expect("preflight")
        }
    };
    let allowed = preflight("https://app.example").await;
    assert_eq!(
        allowed
            .headers()
            .get("access-control-allow-origin")
            .and_then(|value| value.to_str().ok()),
        Some("https://app.example")
    );
    let refused = preflight("https://somewhere.else").await;
    assert!(
        refused
            .headers()
            .get("access-control-allow-origin")
            .is_none(),
        "another site must not be told its origin is allowed"
    );
}
