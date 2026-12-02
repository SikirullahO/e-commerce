-- Agent runs are the cost ledger: daily budgets and AI-activity figures are
-- computed from them. They used to be deleted with their conversation, so
-- deleting a conversation reset the person's spend for the day. Runs now
-- record who ran them and which agent, and outlive the conversation; the
-- conversation's content still goes (its messages, and the inputs and
-- outputs of its tool calls), leaving only tool names, decisions and timings.

ALTER TABLE ai_agent_tasks
  ADD COLUMN agent      text CHECK (agent IN ('customer', 'seller', 'admin')),
  ADD COLUMN actor_type text CHECK (actor_type IN ('user', 'seller', 'admin')),
  ADD COLUMN actor_id   uuid;

UPDATE ai_agent_tasks t
SET agent = s.agent, actor_type = s.actor_type, actor_id = s.actor_id
FROM ai_agent_sessions s
WHERE s.id = t.session_id;

ALTER TABLE ai_agent_tasks
  ALTER COLUMN agent SET NOT NULL,
  ALTER COLUMN actor_type SET NOT NULL,
  ALTER COLUMN actor_id SET NOT NULL,
  ALTER COLUMN session_id DROP NOT NULL,
  DROP CONSTRAINT ai_agent_tasks_session_id_fkey,
  ADD CONSTRAINT ai_agent_tasks_session_id_fkey
    FOREIGN KEY (session_id) REFERENCES ai_agent_sessions (id) ON DELETE SET NULL;

CREATE INDEX ai_agent_tasks_actor_day_idx ON ai_agent_tasks (actor_type, actor_id, started_at);

-- What a deleted conversation's tool calls contained goes with it.
CREATE FUNCTION forget_agent_session_content() RETURNS trigger AS $$
BEGIN
  UPDATE ai_agent_tool_calls c
  SET input = '{}'::jsonb, output = NULL
  FROM ai_agent_tasks t
  WHERE t.id = c.task_id AND t.session_id = OLD.id;
  RETURN OLD;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER ai_agent_sessions_forget_content
  BEFORE DELETE ON ai_agent_sessions
  FOR EACH ROW EXECUTE FUNCTION forget_agent_session_content();
