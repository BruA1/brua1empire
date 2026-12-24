CREATE TABLE IF NOT EXISTS coohandoff23_cloud_coo_control(singleton INTEGER PRIMARY KEY,enabled INTEGER NOT NULL CHECK(enabled IN(0,1)),fresh_after INTEGER NOT NULL);
INSERT OR IGNORE INTO coohandoff23_cloud_coo_control VALUES(1,0,0);
CREATE TABLE IF NOT EXISTS coohandoff23_cloud_coo_tasks(id TEXT PRIMARY KEY,department TEXT,state TEXT,expires_at INTEGER,updated_at INTEGER);
-- Additive isolated candidate. Never replaces the existing owner-approved pilot ledger.
CREATE TABLE IF NOT EXISTS coohandoff23_coo_handoff_grants (
 id TEXT PRIMARY KEY,
 owner_principal TEXT NOT NULL,
 created_at INTEGER NOT NULL,
 epoch INTEGER NOT NULL CHECK(epoch>0),
 expires_at INTEGER NOT NULL CHECK(expires_at>created_at AND expires_at<=created_at+259200),
 daily_limit INTEGER NOT NULL CHECK(daily_limit BETWEEN 1 AND 12),
 scope TEXT NOT NULL CHECK(scope='private_readiness_qa_preview_v1')
);
CREATE TABLE IF NOT EXISTS coohandoff23_coo_handoff_revocations(
 grant_id TEXT PRIMARY KEY REFERENCES coohandoff23_coo_handoff_grants(id),
 revoked_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS coohandoff23_coo_handoff_packages(
 id TEXT PRIMARY KEY, grant_id TEXT NOT NULL REFERENCES coohandoff23_coo_handoff_grants(id),
 writer TEXT NOT NULL CHECK(writer IN ('theory','creative','amazon')),
 source_task TEXT NOT NULL, source_file TEXT NOT NULL, source_sha TEXT NOT NULL CHECK(length(source_sha)=64),
 verified_at INTEGER NOT NULL, verifier TEXT NOT NULL,
 UNIQUE(writer,source_task,source_sha)
);
CREATE TABLE IF NOT EXISTS coohandoff23_coo_handoff_jobs(
 id TEXT PRIMARY KEY, package_id TEXT NOT NULL REFERENCES coohandoff23_coo_handoff_packages(id),
 stage TEXT NOT NULL CHECK(stage IN ('production','qa','preview')),
 department TEXT NOT NULL,
 input_file TEXT NOT NULL, input_sha TEXT NOT NULL CHECK(length(input_sha)=64),
 state TEXT NOT NULL CHECK(state IN ('offered','claimed','acknowledged','awaiting_verification','completed','blocked')),
 created_at INTEGER NOT NULL, expires_at INTEGER NOT NULL,
 worker TEXT, lease_until INTEGER,
 output_file TEXT, output_sha TEXT, verdict TEXT,
 event_no INTEGER NOT NULL DEFAULT 1, updated_at INTEGER NOT NULL,
 UNIQUE(package_id,stage),
 CHECK(state NOT IN ('awaiting_verification','completed') OR (output_file IS NOT NULL AND length(output_sha)=64)),
 CHECK(stage!='qa' OR state!='completed' OR verdict IN ('PASS','NEEDS_FIXES','BLOCKED'))
);
CREATE UNIQUE INDEX IF NOT EXISTS coohandoff23_coo_handoff_active_dept ON coohandoff23_coo_handoff_jobs(department) WHERE state IN ('claimed','acknowledged');
CREATE TABLE IF NOT EXISTS coohandoff23_coo_handoff_events(
 job_id TEXT NOT NULL REFERENCES coohandoff23_coo_handoff_jobs(id), event_no INTEGER NOT NULL,
 state TEXT NOT NULL, worker TEXT, at INTEGER NOT NULL, verdict TEXT,
 output_file TEXT, output_sha TEXT, PRIMARY KEY(job_id,event_no)
);
CREATE TRIGGER IF NOT EXISTS coohandoff23_coo_handoff_new AFTER INSERT ON coohandoff23_coo_handoff_jobs BEGIN
 INSERT INTO coohandoff23_coo_handoff_events VALUES(NEW.id,1,NEW.state,NEW.worker,NEW.updated_at,NEW.verdict,NEW.output_file,NEW.output_sha);
END;
CREATE TRIGGER IF NOT EXISTS coohandoff23_coo_handoff_change AFTER UPDATE ON coohandoff23_coo_handoff_jobs BEGIN
 INSERT INTO coohandoff23_coo_handoff_events VALUES(NEW.id,NEW.event_no,NEW.state,NEW.worker,NEW.updated_at,NEW.verdict,NEW.output_file,NEW.output_sha);
END;
CREATE TRIGGER IF NOT EXISTS coohandoff23_coo_handoff_guard BEFORE UPDATE ON coohandoff23_coo_handoff_jobs
 WHEN OLD.state IN ('completed','blocked') OR NEW.event_no<>OLD.event_no+1 OR
 NEW.id<>OLD.id OR NEW.package_id<>OLD.package_id OR NEW.stage<>OLD.stage OR NEW.department<>OLD.department OR
 NEW.input_file<>OLD.input_file OR NEW.input_sha<>OLD.input_sha OR NEW.created_at<>OLD.created_at OR NEW.expires_at<>OLD.expires_at
 BEGIN SELECT RAISE(ABORT,'Immutable handoff identity or terminal state'); END;
CREATE TRIGGER IF NOT EXISTS coohandoff23_coo_handoff_event_update BEFORE UPDATE ON coohandoff23_coo_handoff_events BEGIN SELECT RAISE(ABORT,'Immutable receipt'); END;
CREATE TRIGGER IF NOT EXISTS coohandoff23_coo_handoff_event_delete BEFORE DELETE ON coohandoff23_coo_handoff_events BEGIN SELECT RAISE(ABORT,'Retain receipt'); END;
CREATE TRIGGER IF NOT EXISTS coohandoff23_coo_handoff_grant_update BEFORE UPDATE ON coohandoff23_coo_handoff_grants BEGIN SELECT RAISE(ABORT,'Revoke instead'); END;
CREATE TRIGGER IF NOT EXISTS coohandoff23_coo_handoff_package_update BEFORE UPDATE ON coohandoff23_coo_handoff_packages BEGIN SELECT RAISE(ABORT,'Immutable verified package'); END;

CREATE TRIGGER IF NOT EXISTS coohandoff23_coo_handoff_grant_delete BEFORE DELETE ON coohandoff23_coo_handoff_grants BEGIN SELECT RAISE(ABORT,'Retain grant'); END;
CREATE TRIGGER IF NOT EXISTS coohandoff23_coo_handoff_package_delete BEFORE DELETE ON coohandoff23_coo_handoff_packages BEGIN SELECT RAISE(ABORT,'Retain package'); END;
CREATE TRIGGER IF NOT EXISTS coohandoff23_coo_handoff_job_delete BEFORE DELETE ON coohandoff23_coo_handoff_jobs BEGIN SELECT RAISE(ABORT,'Retain job'); END;
CREATE TRIGGER IF NOT EXISTS coohandoff23_coo_handoff_revocation_delete BEFORE DELETE ON coohandoff23_coo_handoff_revocations BEGIN SELECT RAISE(ABORT,'Retain revocation'); END;
CREATE TRIGGER IF NOT EXISTS coohandoff23_coo_handoff_revocation_update BEFORE UPDATE ON coohandoff23_coo_handoff_revocations BEGIN SELECT RAISE(ABORT,'Immutable revocation'); END;
-- Proofs are written only by the separately authenticated COO Drive-verification bridge.
-- The bot-facing API has no route to add, edit or remove evidence.
CREATE TABLE IF NOT EXISTS coohandoff23_coo_handoff_verified_files(
 file_id TEXT NOT NULL, sha256 TEXT NOT NULL CHECK(length(sha256)=64),
 observed_at INTEGER NOT NULL, private INTEGER NOT NULL CHECK(private=1),
 text_only INTEGER NOT NULL CHECK(text_only=1),
 verifier TEXT NOT NULL, manifest TEXT CHECK(manifest IS NULL OR json_valid(manifest)),
 PRIMARY KEY(file_id,sha256,observed_at)
);
CREATE TRIGGER IF NOT EXISTS coohandoff23_coo_handoff_proof_update BEFORE UPDATE ON coohandoff23_coo_handoff_verified_files BEGIN SELECT RAISE(ABORT,'Immutable proof'); END;
CREATE TRIGGER IF NOT EXISTS coohandoff23_coo_handoff_proof_delete BEFORE DELETE ON coohandoff23_coo_handoff_verified_files BEGIN SELECT RAISE(ABORT,'Retain proof'); END;
-- Only the authorized COO connector bridge can insert this data-only intake.
-- No bot-accessible endpoint writes this table. Intake itself still requires a current owner grant.
CREATE TABLE IF NOT EXISTS coohandoff23_coo_handoff_intake_inbox(
 id TEXT PRIMARY KEY, grant_id TEXT NOT NULL REFERENCES coohandoff23_coo_handoff_grants(id),
 writer TEXT NOT NULL CHECK(writer IN ('theory','creative','amazon')),
 source_task TEXT NOT NULL, file_id TEXT NOT NULL, sha256 TEXT NOT NULL CHECK(length(sha256)=64),
 received_at INTEGER NOT NULL, verifier TEXT NOT NULL,
 status TEXT NOT NULL DEFAULT 'received' CHECK(status IN ('received','accepted','held')),
 result_id TEXT, checked_at INTEGER,
 UNIQUE(writer,source_task,sha256)
);
CREATE TRIGGER IF NOT EXISTS coohandoff23_coo_handoff_inbox_guard BEFORE UPDATE ON coohandoff23_coo_handoff_intake_inbox
 WHEN OLD.status<>'received' OR NEW.id<>OLD.id OR NEW.grant_id<>OLD.grant_id OR NEW.writer<>OLD.writer OR NEW.source_task<>OLD.source_task OR NEW.file_id<>OLD.file_id OR NEW.sha256<>OLD.sha256 OR NEW.received_at<>OLD.received_at OR NEW.verifier<>OLD.verifier
 BEGIN SELECT RAISE(ABORT,'Immutable intake identity'); END;
CREATE TRIGGER IF NOT EXISTS coohandoff23_coo_handoff_inbox_delete BEFORE DELETE ON coohandoff23_coo_handoff_intake_inbox BEGIN SELECT RAISE(ABORT,'Retain intake audit'); END;

-- Only after isolated schema includes the existing real-pilot tables.
-- Atomically disallow simultaneous claim across independent ledgers.
CREATE TRIGGER IF NOT EXISTS coohandoff23_coo_handoff_no_pilot_overlap BEFORE UPDATE ON coohandoff23_coo_handoff_jobs
 WHEN NEW.state='claimed' AND EXISTS(SELECT 1 FROM coohandoff23_cloud_coo_tasks t WHERE t.department=NEW.department AND t.state IN ('offered','claimed','acknowledged','in_progress') AND t.expires_at>NEW.updated_at)
 BEGIN SELECT RAISE(ABORT,'Existing approved pilot takes precedence'); END;
CREATE TRIGGER IF NOT EXISTS coohandoff23_coo_pilot_no_handoff_overlap BEFORE UPDATE ON coohandoff23_cloud_coo_tasks
 WHEN NEW.state='claimed' AND EXISTS(SELECT 1 FROM coohandoff23_coo_handoff_jobs j WHERE j.department=NEW.department AND j.state IN ('claimed','acknowledged') AND j.lease_until>NEW.updated_at)
 BEGIN SELECT RAISE(ABORT,'Existing private handoff active'); END;
