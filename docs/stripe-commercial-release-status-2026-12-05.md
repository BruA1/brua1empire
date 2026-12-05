# Stripe commercial release status — December 5, 2026

Current provider decision: Stripe; PayPal records are historical, not approval for current checkout. Seller BruA1 LLC, final legal terms and tax/occupational authority verification pending. Existing November 29 launch-approval-status.json is historical and must not be treated as current Stripe readiness.

## Verified sandbox evidence
- Three tiers: 2999/5999/9999 USD cents, owner-authenticated test checkout.
- D1: 5 paid orders, 1 revoked, 2 unpaid pending. Gross 27994 cents; net 24995 cents. Basic MP3 claims 2; Premium MP3/WAV 1 each; Unlimited MP3/WAV 1 each. One document claim each tier. Owner confirmed playback.
- Actual signed checkout events: Basic 16:11:33 UTC, Unlimited 16:13:31 UTC; signed charge.refunded at 15:59:40 UTC, order revoked; owner return screen denied access.
- Separate legacy sandbox and BRUA1 LLC Test mode endpoints, distinct encrypted signing secrets. Production flags remain false.
- No original masters or binding licenses issued; no real charges. Actual replay not yet exercised.

## Production work
The existing production commerce adapter, order schema, private delivery authorization and grants are PayPal-specific. Do not simply substitute a secret or turn flags on. Build a separate Stripe product/order ledger, approved immutable per-product terms and assent, verified-email identity, independently verified provider payments, refunds/disputes and buyer-bound private R2 grants. Migrate only after review; preserve existing records. Product readiness module is a fail-closed foundation, not a public checkout route.

36 candidate tracks, 108 candidate SKUs. Holds 0004/0019/0026 remain listening-only. Verify each candidate's rights, independent QA, asset digest, approved terms and publishing schedules. Reconcile Basic term duration and current public license wording. Verify Stripe tax registration/configuration, legal seller/policies, local occupational license, production merchant/secret scope, receipt and secure delivery, and CEO final release. January 4 target is not approval. Until then no live payment or actual master delivery.

Next: product-specific isolated checkout fixtures and immutable agreement snapshots; production integration QA; mobile storefront purchase flow. No new subscriptions required for this commit.
