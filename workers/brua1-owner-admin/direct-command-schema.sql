-- COMMAND_DB only. Apply once after checking the existing schema.
ALTER TABLE os_commands ADD COLUMN direct_command INTEGER NOT NULL DEFAULT 0 CHECK(direct_command IN (0,1) AND (direct_command=0 OR action='status_report'));
