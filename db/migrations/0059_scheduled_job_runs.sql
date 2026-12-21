-- One row per scheduled job (reservation expiry, nightly clean-ups, ...).
-- Every copy of a service schedules its jobs, but a run first claims the
-- job here: only one copy runs it per period, however many are deployed.
-- The last finish and error also show whether each job is healthy.
CREATE TABLE scheduled_job_runs (
  name              text PRIMARY KEY CHECK (name ~ '^[a-z0-9_.-]{1,80}$'),
  last_started_at   timestamptz NOT NULL,
  last_finished_at  timestamptz,
  last_error        text CHECK (last_error IS NULL OR length(last_error) <= 500),
  runs              bigint NOT NULL DEFAULT 1
);
