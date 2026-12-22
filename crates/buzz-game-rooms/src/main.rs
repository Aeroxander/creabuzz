//! `buzz-game-rooms`: the small WebSocket room service for games. `BUZZ_GAME_ROOMS_LISTEN` sets the address
//! (default `127.0.0.1:3010`).

use std::sync::Arc;

use buzz_game_rooms::{allowed_origins_from_env, router_with_origins, Rooms};

#[tokio::main]
async fn main() {
    tracing_subscriber::fmt()
        .with_env_filter(tracing_subscriber::EnvFilter::from_default_env())
        .init();
    let listen =
        std::env::var("BUZZ_GAME_ROOMS_LISTEN").unwrap_or_else(|_| "127.0.0.1:3010".to_owned());
    let listener = match tokio::net::TcpListener::bind(&listen).await {
        Ok(listener) => listener,
        Err(error) => {
            eprintln!("buzz-game-rooms: cannot listen on {listen}: {error}");
            std::process::exit(1);
        }
    };
    let origins = allowed_origins_from_env();
    if !origins.iter().any(|origin| origin == "*") && origins.is_empty() {
        tracing::warn!(
            "BUZZ_GAME_ROOMS_ORIGINS is unset; browser calls from another origin will be refused"
        );
    }
    tracing::info!(
        "buzz-game-rooms listening on {listen} ({} allowed browser origin(s))",
        origins.len()
    );
    let app = router_with_origins(Arc::new(Rooms::new()), &origins);
    if let Err(error) = axum::serve(listener, app).await {
        eprintln!("buzz-game-rooms: the server stopped: {error}");
        std::process::exit(1);
    }
}
