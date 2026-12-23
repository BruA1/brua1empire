-- STAGING ONLY. Install against a separate test copy of COMMAND_DB.
-- No trigger, host, or credentials are switched by applying this schema.
CREATE TABLE IF NOT EXISTS cloud_coo_control (
 singleton INTEGER PRIMARY KEY CHECK(singleton=1),
 enabled INTEGER NOT NULL CHECK(enabled IN(0,1)),
 fresh_after INTEGER NOT NULL CHECK(fresh_after>=0)
);
INSERT OR IGNORE INTO cloud_coo_control VALUES(1,0,0);
CREATE TABLE IF NOT EXISTS cloud_coo_revocations (
 id TEXT PRIMARY KEY REFERENCES os_coo_dispatch(id),
 reason TEXT NOT NULL CHECK(length(reason) BETWEEN 1 AND 200),
 revoked_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS cloud_coo_tasks (
 id TEXT PRIMARY KEY REFERENCES os_coo_dispatch(id),
 revision TEXT NOT NULL CHECK(length(revision)=64),
 department TEXT NOT NULL,
 idempotency_key TEXT NOT NULL UNIQUE,
 inputs TEXT NOT NULL CHECK(json_valid(inputs)),
 approved_at INTEGER NOT NULL,
 expires_at INTEGER NOT NULL,
 state TEXT NOT NULL CHECK(state IN('offered','claimed','acknowledged','in_progress','completed','blocked','failed')),
 worker TEXT,
 lease_until INTEGER,
 event_id INTEGER NOT NULL CHECK(event_id>=1),
 updated_at INTEGER NOT NULL,
 progress INTEGER NOT NULL DEFAULT 0 CHECK(progress BETWEEN 0 AND 100),
 note TEXT NOT NULL DEFAULT '' CHECK(length(note)<=2000),
 evidence TEXT NOT NULL DEFAULT '[]' CHECK(json_valid(evidence)),
 output_location TEXT,
 error TEXT CHECK(error IS NULL OR json_valid(error)),
 op_hash TEXT,
 CHECK((state='completed' AND json_array_length(evidence) BETWEEN 1 AND 10 AND output_location IS NOT NULL) OR (state<>'completed' AND json_array_length(evidence)=0)),
 CHECK(state='offered' OR state IN('blocked','failed') OR (worker IS NOT NULL AND lease_until IS NOT NULL))
);
CREATE UNIQUE INDEX IF NOT EXISTS cloud_coo_one_active_department ON cloud_coo_tasks(department)
 WHERE state IN('claimed','acknowledged','in_progress');
CREATE TABLE IF NOT EXISTS cloud_coo_events (
 task_id TEXT NOT NULL REFERENCES cloud_coo_tasks(id),
 event_id INTEGER NOT NULL,
 state TEXT NOT NULL,
 worker TEXT,
 at INTEGER NOT NULL,
 progress INTEGER NOT NULL,
 note TEXT NOT NULL,
 evidence TEXT NOT NULL,
 output_location TEXT,
 error TEXT,
 PRIMARY KEY(task_id,event_id)
);
CREATE TRIGGER IF NOT EXISTS cloud_coo_event_immutable_update BEFORE UPDATE ON cloud_coo_events BEGIN SELECT RAISE(ABORT,'Immutable cloud receipt'); END;
CREATE TRIGGER IF NOT EXISTS cloud_coo_event_immutable_delete BEFORE DELETE ON cloud_coo_events BEGIN SELECT RAISE(ABORT,'Retain cloud receipts'); END;
CREATE TRIGGER IF NOT EXISTS cloud_coo_task_immutable BEFORE UPDATE OF id,revision,department,idempotency_key,inputs,approved_at,expires_at ON cloud_coo_tasks BEGIN SELECT RAISE(ABORT,'Immutable task identity'); END;
CREATE TRIGGER IF NOT EXISTS cloud_coo_task_no_delete BEFORE DELETE ON cloud_coo_tasks BEGIN SELECT RAISE(ABORT,'Retain cloud task'); END;
CREATE TRIGGER IF NOT EXISTS cloud_coo_terminal_no_update BEFORE UPDATE ON cloud_coo_tasks WHEN OLD.state IN('completed','blocked','failed') BEGIN SELECT RAISE(ABORT,'Terminal task'); END;
CREATE TRIGGER IF NOT EXISTS cloud_coo_task_event_guard BEFORE UPDATE ON cloud_coo_tasks WHEN NEW.event_id<>OLD.event_id+1 BEGIN SELECT RAISE(ABORT,'Nonsequential task event'); END;
CREATE TRIGGER IF NOT EXISTS cloud_coo_insert_receipt AFTER INSERT ON cloud_coo_tasks BEGIN
 INSERT INTO cloud_coo_events VALUES(NEW.id,NEW.event_id,NEW.state,NEW.worker,NEW.updated_at,NEW.progress,NEW.note,NEW.evidence,NEW.output_location,NEW.error);
 INSERT INTO os_coo_dispatch_receipts(id,revision,event_id,state,evidence_count,received_at) VALUES(NEW.id,NEW.revision,NEW.event_id,NEW.state,json_array_length(NEW.evidence),NEW.updated_at);
END;
CREATE TRIGGER IF NOT EXISTS cloud_coo_update_receipt AFTER UPDATE ON cloud_coo_tasks BEGIN
 INSERT INTO cloud_coo_events VALUES(NEW.id,NEW.event_id,NEW.state,NEW.worker,NEW.updated_at,NEW.progress,NEW.note,NEW.evidence,NEW.output_location,NEW.error);
 UPDATE os_coo_dispatch_receipts SET event_id=NEW.event_id,state=NEW.state,evidence_count=json_array_length(NEW.evidence),received_at=NEW.updated_at
 WHERE id=NEW.id AND revision=NEW.revision AND event_id=OLD.event_id AND state=OLD.state;
 SELECT CASE WHEN changes()<>1 THEN RAISE(ABORT,'Competing receipt writer') END;
END;
