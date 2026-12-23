//! First-party Play analytics: anonymous funnel events written by the app through `POST /api/analytics`.
//!
//! The table deliberately has no wallet, pubkey, IP or content columns. `visitor`/`session` are random ids the app
//! generates; rows are deployment-global (not community-scoped) like the other Play content facts.

use serde_json::Value;
use sqlx::Acquire;

use crate::{
    observability::{acquire_writer, WriterOperation},
    Db, Result,
};

/// One validated analytics event. The HTTP layer enforces names, sizes and the allowlist before it reaches here.
#[derive(Debug, Clone)]
pub struct PlayAnalyticsEvent {
    /// One of the allowlisted event names (for example `visit` or `game_open`).
    pub event: String,
    /// Optional page/route label.
    pub surface: Option<String>,
    /// Optional game coordinate/digest the event is about.
    pub game_id: Option<String>,
    /// Flat primitive properties (no PII; the HTTP layer bounds them).
    pub properties: Value,
}

impl Db {
    /// Append a small batch of analytics events for one anonymous visitor/session. Returns rows inserted.
    pub async fn record_play_analytics(
        &self,
        visitor: &str,
        session: &str,
        events: &[PlayAnalyticsEvent],
    ) -> Result<u64> {
        let mut connection = acquire_writer(&self.pool, WriterOperation::Maintenance).await?;
        let mut tx = connection.begin().await?;
        for event in events {
            sqlx::query(
                r#"
                INSERT INTO play_analytics (event, visitor, session, surface, game_id, properties)
                VALUES ($1, $2, $3, $4, $5, $6::jsonb)
                "#,
            )
            .bind(&event.event)
            .bind(visitor)
            .bind(session)
            .bind(event.surface.as_deref())
            .bind(event.game_id.as_deref())
            .bind(serde_json::to_string(&event.properties)?)
            .execute(&mut *tx)
            .await?;
        }
        tx.commit().await?;
        Ok(events.len() as u64)
    }
}
