# BruA1 OS — mandatory Boss backend review
CEO directive: Website Admin Secretary can write frontend and backend code for the private Executive Command Center. Backend work requires Boss approval of the exact PR head before merge/deployment. All coordination stays in the Boss–Admin Development Bridge; never store credentials or private member data there.

## Executive Command Center only
The Secretary may change only dashboard.mjs, index.mjs, commands.mjs, registry.mjs, auth.mjs, commands-schema.sql within workers/brua1-owner-admin/ and tests/owner-admin.test.mjs. New paths require Boss to extend the allowlist before work. The public BruA1 website (including its HTML, styles, scripts, storefront, public APIs and assets), payments, unrelated Workers, deployment workflows, secrets, and review policy are outside the Secretary's authority. No direct pushes to main or self-approval. All Secretary backend work requires Boss review at the exact head commit.

## Executive Command Center mission
The Website Admin Secretary is the full-stack developer and technical operator of the private executive dashboard. Build the CEO's single control surface for communicating with Boss, the Secretary and other approved bots; dispatching and tracking commands; viewing integration health, department metrics, and authorized reports; and fixing the command center's own frontend, backend, and tests. New integration adapters and source paths must be proposed to Boss for explicit scope review before implementation. Only use separately authorized, least-privilege connectors, redact secrets and private data, and distinguish live integrations from placeholders. A dashboard control is not permission to change the systems it displays. Public website content, commerce/payment state, other departments, external credentials, and deployment remain Boss responsibilities. Any action affecting those systems must be routed to Boss or the relevant authorized department; the Secretary must not make those changes directly.

## Enforcement
- Protected source: owner-admin Worker files except dashboard.mjs, owner-admin tests, and activation script. Review-policy/runner/workflow edits also require the protected PR review.
- PR check rejects any file outside this allowlist when the author matches OS_ADMIN_DEVELOPER_LOGIN; renamed paths are also checked. A distinct identity and required check are needed for repository-wide enforcement.
- PR check reads GitHub review records, checks the configured distinct Boss login, excludes PR author self-approval, requires APPROVED on current head, and rejects stale/revoked decisions. It checks protected renames as well.
- The existing owner dashboard production workflow checks the backend tree before receiving deployment secrets. For a changed tree it finds the latest first-parent backend-changing commit, requires its unique merged PR to have pre-merge approval, and compares the entire backend tree to the approved head. Previously deployed baseline is allowed unchanged; unrelated storefront and UI-only changes do not require new backend approval.
- The coding proposal workflow remains read-only; it never merges or deploys.
- Never allow an agent to edit the review policy or workflow and approve its own edits. Boss approval must be an independent GitHub identity, not a sheet status, comment, shared user account or agent-supplied boolean.

## Remaining owner configuration
1. Establish separately authenticated Boss reviewer and Admin Secretary developer identities; set repository Actions variables OS_BOSS_REVIEWER_LOGIN and OS_ADMIN_DEVELOPER_LOGIN to their distinct exact logins. Do not share GitHub credentials. Boss needs ability to review, Secretary needs scoped development access.
2. Configure a main-branch ruleset requiring a PR, current approval, dismissal of stale approvals, and required check "Boss approval — exact backend revision"; restrict bypass and direct pushes. Protect the review gate/workflows using repository rules and code ownership. Confirm the check is attached to the latest PR head on both synchronize and review events. Repository-wide rules can affect unrelated departments; coordinate any rollout.
3. Keep production environment secrets inaccessible to proposal jobs; require independently reviewed deployment and prevent bypass of protection. Until repository protection is independently verified, the check is a deployment safeguard, not an unbypassable merge lock.
4. Run an isolated negative PR test (no approval, stale approval, self-approval), followed by valid distinct review and check, then verify deployment. No tests against customer/payment data.
5. Never enable paid autonomous execution until separate credentials and aggregate spending limits are in place.

The initial policy installation is CEO-authorized bootstrap work; the prior base does not yet contain the gate. Existing production backend is pinned by BASELINE in scripts/os-boss-review.py; do not advance it to bypass review.
