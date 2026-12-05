-- migrate:up
-- Compute the current month, quarter and year live, like ca_daily.
--
-- TimescaleDB creates continuous aggregates as materialized-only, so these
-- views only changed when a refresh policy ran. With an end_offset of 1 day
-- the policies never refresh a period that is still open, so "this month"
-- stayed frozen until the month was over. Real-time aggregation serves
-- everything after each view's watermark live from ca_daily, and closed
-- periods keep coming from the materialized rows.
ALTER MATERIALIZED VIEW ca_monthly   SET (timescaledb.materialized_only = false);
ALTER MATERIALIZED VIEW ca_quarterly SET (timescaledb.materialized_only = false);
ALTER MATERIALIZED VIEW ca_yearly    SET (timescaledb.materialized_only = false);

-- migrate:down
ALTER MATERIALIZED VIEW ca_yearly    SET (timescaledb.materialized_only = true);
ALTER MATERIALIZED VIEW ca_quarterly SET (timescaledb.materialized_only = true);
ALTER MATERIALIZED VIEW ca_monthly   SET (timescaledb.materialized_only = true);
