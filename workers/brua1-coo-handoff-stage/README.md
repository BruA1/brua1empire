# BruA1 private standing-authority handoff stage

This is an isolated, disabled-by-default candidate, not a production deployment. Existing owner-approved pilots remain intact.

Three writer paths: music theory → theory production, creative → music production, Amazon → affiliate readiness. Each proceeds through authenticated production claim and ACK, independently verified private result manifest, then independent QA, then a publishing readiness preview only on exact PASS. No rendering, music generation, publication, scheduling, spending, external contact or changes to account/file permissions. A submitted result is explicitly **awaiting verification**, not a completed receipt.

Run the isolated unit/integration suite with Node 24:
```
node --test workers/brua1-coo-handoff-stage/*.test.mjs
```

The owner-only UI uses the existing pinned Access JWT validation and requires explicit consent to one current grant. Grant scope is fixed, bounded to 72 hours and a package cap, tied to engine epoch, revocable, and recorded separately from native approvals. The staged MCP endpoint reuses the existing nine distinct bearer + Access identities, is disabled by default, never accepts the primary /mcp path, and exposes readiness tools only to responsible departments. SQL guards prevent concurrent existing-pilot and private-handoff claims. The stage entry point refuses reuse of production DB bindings and maps known fixed queries to an isolated QA namespace.

The COO-side connector verifier checks actual file bytes against Google Drive SHA-256 and ownership/visibility before and after reading. Public, shared-drive, mutable, binary or unverifiable artifacts are rejected. The bridge writes data-only proof and intake records; scheduled reconciliation admits exact verified inputs under an actual owner grant and finalizes actual worker submissions. It cannot manufacture ACK or approval or grant itself authority.

Release checklist: keep stage DB and flags off until a separately protected test deployment is approved; do not add new public or file permissions; bind existing scoped Access identities without exporting or reusing credentials insecurely; use the authorized connector bridge to insert verified proof/inbox records, never native approvals; verify real private stage task using exact manifest and actual ACK; review with owner before granting any live scope. Neither stage readiness previews nor synthetic receipts constitute autonomous publishing or nine real cloud bot completions.
