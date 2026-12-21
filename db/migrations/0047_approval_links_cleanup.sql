-- Deleting an idle agent conversation clears its approval requests' links
-- to it (session_id, and task_id through the tasks it removes). That must
-- work for finished requests too, or the retention job would stop. Every
-- other column stays protected as before.
CREATE OR REPLACE FUNCTION prevent_approval_rebinding() RETURNS trigger AS $$
BEGIN
  -- Only links cleared by the conversation's deletion: allowed in any status.
  IF (NEW.session_id IS NULL OR NEW.session_id IS NOT DISTINCT FROM OLD.session_id)
     AND (NEW.task_id IS NULL OR NEW.task_id IS NOT DISTINCT FROM OLD.task_id)
     AND (NEW.session_id IS DISTINCT FROM OLD.session_id OR NEW.task_id IS DISTINCT FROM OLD.task_id)
     AND (to_jsonb(NEW) - 'session_id' - 'task_id') = (to_jsonb(OLD) - 'session_id' - 'task_id') THEN
    RETURN NEW;
  END IF;

  IF NEW.agent IS DISTINCT FROM OLD.agent
     OR NEW.actor_type IS DISTINCT FROM OLD.actor_type OR NEW.actor_id IS DISTINCT FROM OLD.actor_id
     OR NEW.session_id IS DISTINCT FROM OLD.session_id OR NEW.task_id IS DISTINCT FROM OLD.task_id
     OR NEW.action IS DISTINCT FROM OLD.action
     OR NEW.resource_type IS DISTINCT FROM OLD.resource_type OR NEW.resource_id IS DISTINCT FROM OLD.resource_id
     OR NEW.params IS DISTINCT FROM OLD.params OR NEW.params_hash IS DISTINCT FROM OLD.params_hash
     OR NEW.expected IS DISTINCT FROM OLD.expected OR NEW.summary IS DISTINCT FROM OLD.summary
     OR NEW.changes IS DISTINCT FROM OLD.changes OR NEW.approver IS DISTINCT FROM OLD.approver
     OR NEW.review_permission IS DISTINCT FROM OLD.review_permission
     OR NEW.amount_minor IS DISTINCT FROM OLD.amount_minor OR NEW.created_at IS DISTINCT FROM OLD.created_at THEN
    RAISE EXCEPTION 'an approval request cannot be changed after it is made';
  END IF;
  -- Finished requests stay as they are; others only move forward.
  IF OLD.status IN ('rejected', 'expired', 'cancelled', 'completed', 'failed') THEN
    RAISE EXCEPTION 'a finished approval request cannot be changed';
  END IF;
  IF NEW.status IS DISTINCT FROM OLD.status AND NOT (
       (OLD.status = 'pending' AND NEW.status IN ('approved', 'rejected', 'expired', 'cancelled'))
    OR (OLD.status = 'approved' AND NEW.status IN ('executing', 'failed'))
    OR (OLD.status = 'executing' AND NEW.status IN ('completed', 'failed'))) THEN
    RAISE EXCEPTION 'an approval request cannot go from % to %', OLD.status, NEW.status;
  END IF;
  -- Who decided, and when, is set once.
  IF OLD.decided_by_id IS NOT NULL AND (NEW.decided_by_id IS DISTINCT FROM OLD.decided_by_id
     OR NEW.decided_by_type IS DISTINCT FROM OLD.decided_by_type OR NEW.decided_at IS DISTINCT FROM OLD.decided_at) THEN
    RAISE EXCEPTION 'an approval decision cannot be changed';
  END IF;
  NEW.updated_at := now();
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
