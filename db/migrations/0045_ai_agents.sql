-- AI agent infrastructure: sessions, messages, runs ("tasks"), tool calls and
-- security events, so it is always possible to see why an agent asked for
-- something and what the backend actually did.
--
-- These are records of conversations and decisions, never the record of a
-- business transaction: orders, payments, refunds, stock and permissions stay
-- in their own tables, changed only through the normal services.

-- A conversation between one person and one agent. The actor always comes
-- from the authenticated session.
CREATE TABLE ai_agent_sessions (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  agent           text NOT NULL CHECK (agent IN ('customer', 'seller', 'admin')),
  actor_type      text NOT NULL CHECK (actor_type IN ('user', 'seller', 'admin')),
  actor_id        uuid NOT NULL,
  created_at      timestamptz NOT NULL DEFAULT now(),
  last_active_at  timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT ai_agent_sessions_agent_fits_actor CHECK (
    (agent = 'customer' AND actor_type = 'user')
    OR (agent = 'seller' AND actor_type = 'seller')
    OR (agent = 'admin' AND actor_type = 'admin'))
);

CREATE INDEX ai_agent_sessions_actor_idx ON ai_agent_sessions (actor_type, actor_id, last_active_at DESC);

-- What was said. Kept short and free of secrets; deleted with the session.
CREATE TABLE ai_agent_messages (
  id            bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  session_id    uuid NOT NULL REFERENCES ai_agent_sessions (id) ON DELETE CASCADE,
  role          text NOT NULL CHECK (role IN ('user', 'assistant', 'tool')),
  content       text NOT NULL CHECK (length(content) <= 8000),
  -- For assistant messages: the tool calls it made; for tool messages: which call it answers.
  tool_calls    jsonb CHECK (tool_calls IS NULL OR jsonb_typeof(tool_calls) = 'array'),
  tool_call_id  text,
  created_at    timestamptz NOT NULL DEFAULT clock_timestamp()
);

CREATE INDEX ai_agent_messages_session_idx ON ai_agent_messages (session_id, id);
CREATE INDEX ai_agent_messages_created_idx ON ai_agent_messages (created_at);

-- One bounded run of the agent loop for one request.
CREATE TABLE ai_agent_tasks (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  session_id       uuid NOT NULL REFERENCES ai_agent_sessions (id) ON DELETE CASCADE,
  status           text NOT NULL DEFAULT 'running' CHECK (status IN (
                     'running', 'completed', 'failed', 'step_limit', 'time_limit', 'budget_exceeded')),
  model            text NOT NULL,
  steps            integer NOT NULL DEFAULT 0 CHECK (steps >= 0),
  tool_call_count  integer NOT NULL DEFAULT 0 CHECK (tool_call_count >= 0),
  input_tokens     integer NOT NULL DEFAULT 0 CHECK (input_tokens >= 0),
  output_tokens    integer NOT NULL DEFAULT 0 CHECK (output_tokens >= 0),
  -- Estimated provider cost in millionths of a US dollar.
  cost_micro_usd   bigint NOT NULL DEFAULT 0 CHECK (cost_micro_usd >= 0),
  error            text CHECK (error IS NULL OR length(error) <= 1000),
  started_at       timestamptz NOT NULL DEFAULT now(),
  finished_at      timestamptz,
  CONSTRAINT ai_agent_tasks_finished CHECK ((status = 'running') = (finished_at IS NULL))
);

CREATE INDEX ai_agent_tasks_session_idx ON ai_agent_tasks (session_id, started_at DESC);
-- Daily spend checks.
CREATE INDEX ai_agent_tasks_started_idx ON ai_agent_tasks (started_at);

-- Every tool the model asked for, and what the backend decided and did.
CREATE TABLE ai_agent_tool_calls (
  id           bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  task_id      uuid NOT NULL REFERENCES ai_agent_tasks (id) ON DELETE CASCADE,
  tool_name    text NOT NULL CHECK (length(tool_name) BETWEEN 1 AND 100),
  input        jsonb NOT NULL,
  decision     text NOT NULL CHECK (decision IN (
                 'executed', 'unknown_tool', 'denied', 'invalid_input', 'needs_approval', 'failed', 'limit_reached')),
  -- A short summary of the result or the reason; never secrets.
  output       jsonb,
  duration_ms  integer CHECK (duration_ms IS NULL OR duration_ms >= 0),
  created_at   timestamptz NOT NULL DEFAULT clock_timestamp()
);

CREATE INDEX ai_agent_tool_calls_task_idx ON ai_agent_tool_calls (task_id, id);

-- Security-relevant events (refused tools, budget stops, suspected prompt
-- injection), kept for review. Never edited or deleted one by one.
CREATE TABLE ai_agent_audit_events (
  id          bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  task_id     uuid REFERENCES ai_agent_tasks (id) ON DELETE SET NULL,
  actor_type  text NOT NULL CHECK (actor_type IN ('user', 'seller', 'admin')),
  actor_id    uuid NOT NULL,
  kind        text NOT NULL CHECK (kind ~ '^[a-z]+(_[a-z]+)*$'),
  details     jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at  timestamptz NOT NULL DEFAULT clock_timestamp()
);

CREATE INDEX ai_agent_audit_events_created_idx ON ai_agent_audit_events (created_at DESC);

CREATE FUNCTION prevent_agent_audit_changes() RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION 'agent audit events cannot be changed or deleted';
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER ai_agent_audit_events_append_only
  BEFORE UPDATE OR DELETE ON ai_agent_audit_events
  FOR EACH ROW WHEN (pg_trigger_depth() < 1)
  EXECUTE FUNCTION prevent_agent_audit_changes();
