-- Only after isolated schema includes the existing real-pilot tables.
-- Atomically disallow simultaneous claim across independent ledgers.
CREATE TRIGGER IF NOT EXISTS coo_handoff_no_pilot_overlap BEFORE UPDATE ON coo_handoff_jobs
 WHEN NEW.state='claimed' AND EXISTS(SELECT 1 FROM cloud_coo_tasks t WHERE t.department=NEW.department AND t.state IN ('offered','claimed','acknowledged','in_progress') AND t.expires_at>NEW.updated_at)
 BEGIN SELECT RAISE(ABORT,'Existing approved pilot takes precedence'); END;
CREATE TRIGGER IF NOT EXISTS coo_pilot_no_handoff_overlap BEFORE UPDATE ON cloud_coo_tasks
 WHEN NEW.state='claimed' AND EXISTS(SELECT 1 FROM coo_handoff_jobs j WHERE j.department=NEW.department AND j.state IN ('claimed','acknowledged') AND j.lease_until>NEW.updated_at)
 BEGIN SELECT RAISE(ABORT,'Existing private handoff active'); END;
