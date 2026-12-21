-- Agent execution traces (specification §26): each saved message records the
-- run that produced it, so an admin investigating a run sees exactly what was
-- asked, what tools were called and what the backend did.
ALTER TABLE ai_agent_messages
  ADD COLUMN task_id uuid REFERENCES ai_agent_tasks (id) ON DELETE SET NULL;

CREATE INDEX ai_agent_messages_task_idx ON ai_agent_messages (task_id, id) WHERE task_id IS NOT NULL;
CREATE INDEX ai_agent_tasks_status_idx ON ai_agent_tasks (status, started_at DESC);
