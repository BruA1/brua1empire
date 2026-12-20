# COO Engine status bridge — staged, read-only owner dashboard
The local engine remains the operational authority. This phase does not dispatch,
approve, cancel, publish, spend, or otherwise change any local task. It does not
enable legacy agent gateway/runner inference or modify either MCP bot identity.

## Architecture
- Windows collector invokes the existing local `main.py --worker-health` CLI.
  It normalizes only worker ID, department, reported status/health,
  heartbeat, last task ID, and a boolean error indicator. No task body,
  raw errors, secrets or private customer data are uploaded.
- A separate status-only Worker accepts one bounded authenticated HTTPS POST
  at /status. The endpoint is disabled by default and rejects browser callers,
  wrong origins, old observations and invalid credentials. It persists the
  latest observation in a dedicated additive singleton table. It cannot
  claim or execute commands; its COMMAND_DB binding is not a table-level
  permission boundary, so keep the deployment and credential separate.
- Existing owner-authenticated /api/system-health reads that singleton only.
  The dashboard displays observation time and local worker heartbeat separately.
  A feed older than 15 minutes is labeled stale; absence is not proof of zero
  workers or offline status. The feed is not continuous live proof.
- The existing owner inbox, approval flow, member registry and public website
  are unchanged.

## Safe rollout (not performed by this change)
1. Run owner security tests and isolated D1 intake QA. Follow the existing
   protected backend release policy, including exact merged head provenance,
   owner tests and the protected owner environment. No bypass of PR #84.
2. Back up/verify COMMAND_DB, then apply additive coo-status-schema.sql to that
   DB only. Do not alter the network database or existing command tables.
3. Deploy the separate disabled Worker using the reviewed config based on
   wrangler.coo-status.toml.example. Choose an approved exact HTTPS host,
   protect it at the edge as appropriate, verify COMMAND_DB is the only binding,
   disable previews and never use a bot token. Provision a separate high-entropy
   credential; configure its SHA-256 pin through protected settings. Do not
   expose the original token or store it in GitHub/Sheets. Validate disabled,
   wrong-token, wrong-origin and no-browser cases before enabling the intake.
4. Deploy the owner dashboard via its existing protected workflow, not via an
   unreviewed direct upload.
5. On the Windows host, save the reviewed collector script in an approved
   location. For a no-network dry run, invoke:
   `python coo-engine-health-publish.py --engine-root "C:/path/to/BruA1-COO" --url "<approved HTTPS endpoint>/status" --dry-run`
   Replace the placeholder with the exact approved status URL. Then run once
   without --dry-run; enter the new status-only token at the hidden prompt.
   Verify returned observation timestamp and owner dashboard readback.
6. Only after this verification, arrange a 5-minute Windows scheduled task with
   a protected credential source for BRUA1_COO_STATUS_TOKEN (never put a token
   in command-line arguments, repository, logs or plaintext scheduler action).
   The collector is inactive when not scheduled. An hourly bot poll and a
   five-minute status feed are separate.

Rollback: disable the separate status intake; do not delete state or change bot
credentials. Roll back owner code only using the protected release process.
The additive table can remain unused. No new paid service or model calls are
authorized by this phase.

References:
- https://developers.cloudflare.com/d1/worker-api/prepared-statements/
- https://developers.cloudflare.com/workers/configuration/secrets/
