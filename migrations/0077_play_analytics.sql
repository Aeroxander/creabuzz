-- ── Play product analytics (first-party, anonymous) ──
-- The smallest funnel dataset for Play: anonymous visit/play/share/clip/item events. No wallet, pubkey, IP or content is
-- stored; `visitor` and `session` are random ids the app keeps in local storage. See crates/buzz-relay/src/api/play_analytics.rs
-- and scripts/play-analytics-report.mjs. Delete rows older than the retention the operator chooses.
CREATE TABLE play_analytics (
    id BIGSERIAL PRIMARY KEY,
    event TEXT NOT NULL,
    visitor TEXT NOT NULL,
    session TEXT NOT NULL,
    surface TEXT,
    game_id TEXT,
    properties JSONB NOT NULL DEFAULT '{}'::jsonb,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX idx_play_analytics_created_at ON play_analytics (created_at);
CREATE INDEX idx_play_analytics_event_time ON play_analytics (event, created_at);
CREATE INDEX idx_play_analytics_visitor_time ON play_analytics (visitor, created_at);
