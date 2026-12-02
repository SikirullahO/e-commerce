-- Controlled multi-agent workflows (specification §9, phase 10). A workflow
-- is a fixed sequence of steps defined in code: plain code steps, and
-- bounded agent runs limited to a named set of tools. Every run acts for one
-- person with that person's own rights (checked again when it runs), within
-- one shared budget; agents cannot start workflows or other agents.

CREATE TABLE ai_workflow_runs (
  id                uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  kind              text NOT NULL CHECK (kind IN ('seller_weekly_report', 'admin_daily_briefing', 'admin_moderation_sweep')),
  actor_type        text NOT NULL CHECK (actor_type IN ('user', 'seller', 'admin')),
  actor_id          uuid NOT NULL,
  trigger           text NOT NULL CHECK (trigger IN ('manual', 'schedule')),
  status            text NOT NULL DEFAULT 'queued' CHECK (status IN ('queued', 'running', 'completed', 'failed', 'cancelled')),
  budget_micro_usd  bigint NOT NULL CHECK (budget_micro_usd > 0),
  cost_micro_usd    bigint NOT NULL DEFAULT 0 CHECK (cost_micro_usd >= 0),
  -- Progress, one entry per step: {name, status, startedAt, finishedAt, note}.
  steps             jsonb NOT NULL DEFAULT '[]'::jsonb CHECK (jsonb_typeof(steps) = 'array'),
  result            text CHECK (result IS NULL OR length(result) <= 20000),
  error             text CHECK (error IS NULL OR length(error) <= 1000),
  created_at        timestamptz NOT NULL DEFAULT now(),
  started_at        timestamptz,
  finished_at       timestamptz,
  CONSTRAINT ai_workflow_runs_finished CHECK ((status IN ('completed', 'failed', 'cancelled')) = (finished_at IS NOT NULL))
);

-- One active run of a kind per person: a repeated click or schedule adds nothing.
CREATE UNIQUE INDEX ai_workflow_runs_one_active ON ai_workflow_runs (kind, actor_type, actor_id) WHERE status IN ('queued', 'running');
CREATE INDEX ai_workflow_runs_actor_idx ON ai_workflow_runs (actor_type, actor_id, created_at DESC);
CREATE INDEX ai_workflow_runs_queue_idx ON ai_workflow_runs (created_at) WHERE status = 'queued';

-- Agent runs and conversations made by a workflow say so; such conversations
-- never appear as the person's own chat.
ALTER TABLE ai_agent_tasks ADD COLUMN workflow_run_id uuid REFERENCES ai_workflow_runs (id) ON DELETE SET NULL;
ALTER TABLE ai_agent_sessions ADD COLUMN workflow_run_id uuid REFERENCES ai_workflow_runs (id) ON DELETE SET NULL;
CREATE INDEX ai_agent_tasks_workflow_idx ON ai_agent_tasks (workflow_run_id) WHERE workflow_run_id IS NOT NULL;

-- Sellers choose whether they get a weekly report (off until they turn it on).
ALTER TABLE sellers ADD COLUMN ai_weekly_report boolean NOT NULL DEFAULT false;

ALTER TABLE notifications DROP CONSTRAINT notifications_kind_check;
ALTER TABLE notifications ADD CONSTRAINT notifications_kind_check CHECK (kind IN (
  'order_confirmed', 'payment_received', 'payment_failed',
  'order_packed', 'order_shipped', 'order_out_for_delivery', 'order_delivered',
  'order_cancelled', 'order_expired',
  'new_order', 'order_cancelled_by_buyer', 'new_review', 'low_stock',
  'seller_verified', 'seller_rejected', 'seller_suspended', 'seller_reinstated',
  'product_taken_down', 'product_restored',
  'payout_sent', 'new_message',
  'case_opened', 'case_updated',
  'ai_report'));

-- A customer's assistant may pass a question to a shop through the chat;
-- the customer confirms the exact message first.
INSERT INTO ai_approval_policies (action, description, mode, review_permission, review_above_minor, expires_minutes)
VALUES ('ask_shop', 'Send a question to a shop on the customer''s behalf', 'confirm', NULL, NULL, 60);
