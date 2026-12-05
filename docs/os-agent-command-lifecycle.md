# BruA1 OS agent command lifecycle — staged implementation

Scope: private Executive Command Center only. No public site, checkout, payment, or membership writes.

## Contract
- Separate gateway, disabled by default, no customer/membership database binding. Exact HTTPS origin, distinct high-entropy role credentials, only SHA-256 pins stored in Worker configuration.
- POST /claim with {}: role is derived from the authenticated bearer credential, not the request body; returns at most one assigned command with a 15-minute lease, or command:null. Atomic claim statement; at most one active lease per role.
- POST /start with {id,leaseToken}: transitions claimed -> in_progress. Identical retry is safe during the lease.
- POST /finish with {id,leaseToken,status,result}: completed, blocked, failed or approval_required. Identical result retry is idempotent. Reject wrong role, stale lease or conflicting terminal result. Result length max 4,000; do not send credentials/private member data.
- Unstarted leases can be reclaimed up to 3 attempts. Started-but-expired work is blocked for review instead of repeated. Expirations are reconciled on that role's next poll.
- The owner-only command read API adds result and attempts; never exposes agent credential or lease hash.
- Gateway is transport and audit infrastructure, not a model runner. Completion is an authenticated agent attestation, not independent proof that a code change was correct. Backend releases require the current protected release policy.

## Release gates and rollout
1. Review this exact PR revision and pass synthetic tests. Follow PR #84 protected release policy; do not bypass technical or environment gates.
2. Verify schema on isolated test D1, then apply additive agent-runtime-schema.sql to COMMAND_DB only (idempotent; does not delete existing commands). Verify tables/triggers and backup/export as appropriate. Owner readback remains compatible before migration, but the gateway must remain disabled until migration is verified.
3. Provision separate agent service identities/credentials through secure credential handling, configure exact gateway origin and scoped D1 binding only; keep OS_AGENTS_ENABLED=false until access is tested. No raw credentials in Sheets or source.
4. Configure independently authenticated runner environments and approved model/budget controls. No runner inference or production code execution is activated by this PR.
5. Test with synthetic commands (role isolation, double claim, start, finish, audit, readback); only then enable the two approved runners and scheduled polling. Ten-minute communication also requires a separately authenticated, range-restricted Sheet bridge.
6. Secretary can implement safe result rendering after coordinating dashboard ownership. Do not claim a queued command is executed or add unconnected bot recipients.

## V1.2 runner activation readiness

Deployment 27 completed the isolated gateway lifecycle QA and staged a private disabled production gateway. It did not enable inference. The separate runner uses the same lifecycle implementation internally, not a connection to existing ChatGPT conversations or the public gateway. It cannot act as an autonomous coding or publishing agent.

The disabled example runner configuration intentionally has no AI binding, cron, real database ID, or valid model configuration. Before enabling:
- Obtain explicit approval of the model, provider, data scope, and maximum spend. The persisted UTC daily call cap (1–20) and max output tokens (400) limit usage, not account-wide dollar spending. Verify model pricing and provider-side limits independently. Do not assume a free allowance covers all account usage.
- Test the exact runner code with synthetic commands in the isolated QA database; use a mock model first. Verify missing bindings, concurrency, quota exhaustion, failure handling, credential-like output rejection and owner result readback. Verify private scheduled execution in the actual Worker runtime separately.
- For a live inference pilot, use a single synthetic QA status request, no customer records or actual operational instructions, one authorized call, and independently verify the provider response, recorded attempt, quota reservation and terminal audit. Disable the test runner and cron afterward.
- Only after that pilot and protected release verification, deploy a separate production runner, with COMMAND_DB only, no public routes or previews, no NETWORK_DB, no shell or external write tools. Keep existing gateway disabled; do not create external agent credentials for this internal architecture.
- Verify the scheduled trigger and model configuration by readback, owner command result and quota counts. On any uncertain execution outcome, stop further activation and reconcile audit records; never repeat a model call blindly.
- Production command instructions and verified aggregate counts may be sent to the approved model. Do not enter sensitive or personal data. No external data access or independently verified code review is implied by the result. The dashboard must label assessments as such.

The permanent Google Sheets service-account connection and provider reporting are separate integration tracks. Cached reports must retain their source timestamps; snapshot freshness is not a continuous synchronization or agent heartbeat claim.
