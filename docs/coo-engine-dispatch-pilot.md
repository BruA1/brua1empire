# COO Engine Phase 2 — first approved text-only pilot (staged)
This is a new, separately gated pilot, not a general-purpose agent runner. Phase 1
status collection and existing MCP tokens are unchanged.

## Flow and boundaries
- In the existing private Owner Inbox area, use the new COO Engine text-only form.
  Only Music Production and Daily Affirmations are selectable. Submit a **new**
  plain ASCII topic, max 300 characters. The existing Approval Center receives an
  immutable request with the entire topic, department, fixed constraints, and SHA-256
  revision binding. A save is not an approval. Existing saved inbox commands are
  never imported. One outstanding pilot per department; exact topic duplicates are
  rejected (case-insensitive, including closed tasks).
- The distinct machine-only Worker accepts only authenticated POST /poll and
  /receipt at the configured exact origin, without cookies or browser origin. It
  is disabled until separately provisioned. Poll reads only approved records
  whose immutable request and SHA match the pilot. No membership binding, no
  agent runner, no general command access. COMMAND_DB itself is not table-level
  isolation: review route code and dedicated key before deployment.
- The Windows adapter defaults to read-only poll preview. **Manual** `--apply`
  requires the exact ID AND revision from that poll. It loads the exact
  installed settings and initialized SQLite database, checks emergency stop,
  uses the existing WorkerTaskContract and WorkerCommunicationLedger, then
  creates an offered handoff and records the matching CEO approval using
  `owner-admin-ceo:<revision>`. It never claims, renders, publishes, spends,
  invokes AI, executes a task, or changes bot tokens. The reserved
  `owner-admin-coo-dispatch-v1` source namespace and worksheet ID 0 are a
  synthetic identity, NOT a Google Sheet row. Existing central brain entries
  and approvals are not modified.
- Re-running the same exact import reads the existing local handoff using its
  stable identity, verifies matching content and approval provenance and
  reports its latest consistent ledger event. The cloud receipt projection
  is monotonic and terminal states are immutable. Completion evidence count is
  **reported by the local ledger**, not artifact verification or QA approval.
  No task output, raw error, raw credential, or private file path is uploaded.
- No automatic dispatch schedule in this pilot. No ability to remotely cancel
  an already approved local task; use existing local emergency-stop procedures.
  Before unattended import consider expiry, cancellation and task budget rules.

## Release and first test
1. Exact-head PR checks, isolated Cloudflare D1/runtime tests and offline actual
   installed engine self-test on a temporary database. The four supplied source
   files are not committed to the public repository. Local engineering tests can
   use the supplied ledger with fixture redaction/time dependencies; installed
   dependencies must be tested on Windows before applying real assignments.
2. CEO exact-head release authorization, verified production recovery bookmark,
   apply only the additive `coo-dispatch-schema.sql` to COMMAND_DB after checking
   existing approvals and ensuring Phase 1 stays active. Deploy the owner
   dashboard exclusively via the protected production workflow.
3. Deploy separate `brua1-coo-dispatch` Worker with `coo-dispatch.mjs` as its
   main module, COMMAND_DB only, compatibility date 2026-12-20, no public route
   or previews until separate 256-bit random credential fingerprint
   (`COO_DISPATCH_TOKEN_SHA256`) and exact HTTPS origin
   (`COO_DISPATCH_ORIGIN=https://brua1-coo-dispatch.a1productions0527.workers.dev`)
   are verified. `OS_COO_DISPATCH_ENABLED=false` initially. No existing MCP
   credential or status credential reuse; store the secret safely on Windows.
4. Run offline `coo-engine-dispatch-selftest.py --engine-root <local root>`
   from beside the adapter. It uses a temporary SQLite fixture, never live DB.
5. Create one **new text-only pilot** and verify the unapproved poll returns no
   assignment. Approve its exact revision in the existing Approval Center;
   preview `coo-engine-dispatch.py --engine-root <local root> --origin <exact origin>`
   with dedicated token provided at hidden prompt or protected process env
   `BRUA1_COO_DISPATCH_TOKEN`. Verify selected ID/revision, then run with
   `--apply --id <id> --revision <revision>` once. Verify the real receipt in
   Admin and the local ledger. Refresh the same exact command after the bot's
   next authorized run to return progress or completion. No production bot
   activation is part of repository testing.
6. Rollback: disable the separate machine intake, do not clear task/approval
   rows, do not touch Phase 1. Owner dashboard rollback requires protected
   release process. A local approved offer may still be claimable, so use
   existing emergency stop if execution needs to be halted.

No additional paid services, new render credits or paid inference are authorized.
