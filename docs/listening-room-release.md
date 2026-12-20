# BruA1 Listening Room: release gates

The Listening Room is real member-facing code, not the private prototype. It has an empty state until members add tracks. It does not create accounts itself: it uses BruA1's existing same-origin customer account and reads only the active, verified-email customer session. It does not replace the existing forum, legacy beta access keys, store, or checkout. Legacy community members should use the existing verified-email linking flow, which preserves the original member ID. No name-based matching or automatic account merge.

## Pilot deployment (not performed by the draft)

- Use a dedicated Cloudflare Worker for `brua1.com/api/listening-room/*`, with fail-closed routing. Keep the current site and `/api/customer/*` Worker and provider settings unchanged. Use Node compatibility for the repository's existing session hashing/encoding modules. Bind the existing verified-identity D1 as `NETWORK_DB`; add only the tables in `listening-schema.sql`, first against an isolated copy with synthetic members. Do not export real member records.
- Bind a dedicated private R2 bucket, `LISTENING_MEDIA`. Public bucket access, workers.dev and Worker previews are not needed. Do not reuse or expose existing beat-master, voice, or preview buckets. Confirm available account headroom and authorization for any possible spend first.
- Keep `LISTENING_ROOM_ENABLED=false` at deployment; do not add a navigation link until the live gates pass. The first release caps artist profiles at ten and original tracks at three per artist. Audio uploads are at most 20 MiB, pictures at most 3 MiB. Limit gate changes require a separate review.
- Put reported tracks in an owner-only review queue in the existing admin workflow. Test receipt, triage, and staff-only hide/restore; confirm who handles rights complaints and validate media handling/retention before public upload. No public link to moderation records. Review image decoder/size isolation and orphan-object cleanup in staging.
- Run end-to-end staging tests with two verified test accounts and one legacy link: email receipt, reset and revocation, signed-out and unauthorized denials including direct/range media URLs, profile opt-in/out, blocked members, original track upload and playback (including seeking on mobile), file rejection, deletion, cover photo, and report through owner moderation. Verify no exposure or payment side effects. Confirm exact released version on mobile after the owner launch go-ahead.
- Rollback: lock the Listening Room API and remove or hide the Listening Room navigation; preserve existing accounts and content. Do not delete the database or bucket to roll back.

## Future sales

The track and artist IDs can later link to a separate listing, license, and payment ledger. Do not treat an uploaded listening preview as licensed or purchasable; keep payouts, purchase flows, platform percentage, refunds and distribution rights out of this release. Do not enable PayPal, Stripe or third-party sellers here.

## Membership billing gate (owner directive, Dec 20)

Membership remains free until the verified active membership reaches 500. Reaching 500 allows an owner review only; do not enable billing, automatically charge anyone, or convert an account. The ten-profile Listening Room launch cap is a separate pilot guardrail, not a paid conversion target. Before launch, reconcile outdated founding-offer text that refers to 50 or 100 so none of it implies earlier billing. Track future artist sales separately from membership pricing.

The old key-only community was reset to zero on Dec 20 at the owner’s explicit direction. Verify the email/password path with isolated test accounts; do not repopulate production with fixtures. Do not reopen legacy key-only registration.
