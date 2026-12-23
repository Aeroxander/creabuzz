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
