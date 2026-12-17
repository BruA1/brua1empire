# BruA1 beat store release checklist

Owner target • after January 1, 2027, contingent on Monroe paperwork and final approval. No date-based activation. Leave all production switches off during preparation.

## Evidence needed before release

- [ ] Owner confirms Monroe occupational license and local sales tax registration are issued, effective and applicable to this business. Record confirmation date and reviewer only in Central Command. Keep official documents private.
- [ ] Finance verifies Louisiana and local collection obligations for each license, including any commercial-use distinctions. Confirm Stripe registration coverage and tax behavior. The account default for personal-use software must not be used to classify beats.
- [ ] After written review, configure BEAT_TAX_CODE_BASIC, BEAT_TAX_CODE_PREMIUM and BEAT_TAX_CODE_UNLIMITED on the server. Verify against Stripe’s tax code catalog. The syntax check does not determine tax treatment. Never copy test values. Record BEAT_TAX_CODES_APPROVED and LOCAL_SALES_TAX_REGISTRATION_VERIFIED as true only after those checks. Existing licensing, terms, buyer, rights and release checks remain mandatory.
- [ ] In an isolated sandbox with matching test registrations, check billing location, tax line and total against approved expectations. Exercise each tier through hosted payment, signed event, buyer receipt, license document and authorized audio download on phone and desktop. Verify a declined or canceled transaction cannot deliver anything. Verify a refund disables further access. Do not use a customer address, real card or master.
- [ ] Confirm approved terms, publishing schedules, ownership, asset hashes, private storage, independent listening QA and withdrawal policy. Preserve listening-only IDs 0004, 0019 and 0026. Reconcile Basic duration across catalog, contract and checkout.
- [ ] Confirm deployed route configuration and buyer receipt service in staging. Resolve any changes to pending orders before replacing a tax code. A previously created hosted session retains its previous settings.
- [ ] Independent QA and final owner release decision recorded. No release through this PR. For rollback, stop new sales, review outstanding sessions and keep refund and support handling available.

## Repeatable offline checks

Run these from the repository root in Node 24.

```sh
node --permission --allow-fs-read=. tests/stripe-product-readiness.test.mjs
node --permission --allow-fs-read=. tests/stripe-product-orders.test.mjs
```

The tests use simulated services. Successful offline tests do not verify a jurisdiction, a customer email, an actual sale or payment-provider configuration.
