# Protected release runbook: native handoff readiness

This branch has a green isolated CI run. It is not a deployed service. The native owner approval ledger and existing production MCP route remain authoritative.

## Prerequisites and non-negotiable boundaries

- Wait for the outstanding real cloud department proofs. Record the deployed version IDs, route settings, control flags and receipt counts before touching a running worker. Preserve current owner grants and all native approvals.
- Reuse each existing protected worker's own identity configuration; never export, copy, rotate or log bearer hashes, service credentials or owner identity hashes. The owner UI belongs to the existing authenticated owner-admin origin; the readiness MCP path belongs to the existing protected bot origin. Do not redirect existing connectors.
- A separate QA-only D1 binding must be checked by its actual resource ID in deployment metadata (different JavaScript objects alone do not prove different databases). The QA-prefixed control must be disabled, with zero grants, jobs and intake rows. Reject any duplicate binding or unapproved route/trigger. No new database or paid resource.
- Cloudflare version URLs use the uploaded version's resources and may expose a public URL. Do not use an unprotected URL or test with production bindings. A standalone preview needs independent protected identity configuration and cannot receive cron triggers; do not recreate or copy credentials to make one work.
- For the first QA canary, do not claim concurrent native and existing pilot tasks. The isolated SQL triggers arbitrate only within one database. They are not cross-database locks. Confirm both queues are quiescent for the canary department before admission, and keep production intake unaffected. A later true live cutover needs a shared atomic admission/lease mechanism verified on the real ledger, not two independent locks.

## Protected preparation and deployment

1. Build and test a candidate integration against the exact currently deployed entry points. Route only the exact stage paths before existing routers, behind independent opt-in flags. For all other paths, return the existing handler unchanged, including existing MCP initialize/list/call, owner requests, and scheduled handlers.
2. Stage both artifacts as non-activated versions under the existing protected release workflow. Confirm release diff, exact QA database metadata, identity binding preservation, compatible runtime date and zero production DB access from the stage adapter. Do not enable public preview URLs. No trigger edits before protected approval.
3. After the exact owner-authorized release gate, activate the stage path with both flags off; confirm existing primary routes, deployment health, and signed-out denial are unchanged. Keep stage controls stopped. Only expose the isolated owner and bot paths when their existing origin Access policy and application-level signed JWT checks are verified.
4. Exercise negative runtime cases: anonymous/wrong-bot claims, cross-origin mutation, wrong audience/issuer, disabled stage, incorrect path, stale grant, same-ID conflicting manifest, wrong department and wrong artifact checksum, duplicate retry. Confirm no receipts or native approvals were fabricated.
5. Reconcile only data rows through the authorized Drive connector (metadata before/after, actual private bytes and exact SHA); use a real owner-approved, private text-only manifest. Do not copy source-sharing permissions or read protected music from an outside website. No production content render, spend or publication.
6. In authenticated owner UI, the owner can explicitly grant the bounded readiness scope or revoke it. Only a verified actual owner consent can create a grant. A private test of a real writer-to-bot-to-QA-to-preview path needs real independent ACK, verified submission and exact PASS; compare receipt order and database IDs. This is not autonomous public posting.
7. Revoke the canary grant and disable stage controls, confirm stage stops and no live native tasks changed. Rollback to the recorded previous worker versions if necessary; never delete production records. Leave all original connectors and existing schedules intact.

## Acceptance evidence

Keep a private operational record of CI check, active version IDs, flagged behavior, QA binding identity, actual owner consent, exact real bot receipt evidence and independent Drive proof. If any is missing, the stage is not ready. The 72-hour business-operational acceptance run is a separate milestone and requires actual finished MP4s, independent QA and real approved scheduler receipts. A green code test or private preview does not establish that milestone.

Cloudflare references: [Version URLs](https://developers.cloudflare.com/workers/versions-and-deployments/version-urls/), [Previews](https://developers.cloudflare.com/workers/previews/), [deployment management](https://developers.cloudflare.com/workers/versions-and-deployments/deployment-management/).
