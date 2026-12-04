# Service quote operations

Owner/authorized operations staff only. Production D1: `brua1-service-quotes-production`; staging data must never be treated as real leads. No payment or order is created. Keep data in the private D1 console and verified business mailbox; do not copy customer information to public repositories, shared dispatch records or analytics. No automatic marketing opt-in.

## Daily review and recovery

During the existing operations cycle, inspect the restricted D1 console using `SELECT reference, created_at, notification_status FROM service_quotes ORDER BY created_at DESC LIMIT 100;`. Match each new reference against the authorized Zoho inbox, including spam. `sent` means provider acceptance, not confirmed mailbox delivery. Investigate `pending` or `review` promptly. For a missing message, inspect only the required reference's stored payload using a bound parameter; contact the customer from the official mailbox or manually reconcile the notification after checking for duplicates. Do not blindly retry or mark delivered without evidence. Record only references/status and aggregate counts in shared operational reports; do not log customer payloads. Review oldest unresolved requests as well as the newest. No public read/list endpoints.

## Retention and requests

Review inactive inquiries for removal after 90 days, subject to business/recordkeeping needs, open disputes and legal holds. Confirm eligibility individually before deleting a specific reference using a bound parameter. Review corresponding mailbox copies and applicable backups under the same policy; do not promise immediate deletion from backups. Process correction/deletion requests via the official mailbox after reasonable identity verification. No bulk deletion and no automatic retention job has been activated. Limit access to authorized staff, keep secrets in Cloudflare, and do not add external marketing or data-sharing services.

## Release and rollback

Verify production D1 empty before opening, exact code revision, fixed recipient, dedicated Turnstile and real synthetic pilot evidence. Public deployment is separate from backend activation. Keep `QUOTE_ENABLED=false` until safe frontend deployment verified. If failure, set it false, verify config returns unavailable, retain already received requests and use email fallback. No checkout, booking, payment or rights changes.
