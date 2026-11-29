# BruA1 owner dashboard: initial read-only release

Proposed private URL: https://admin.brua1.com/ (not live yet).
This is a separate Worker. It does not replace the public storefront, community Worker, checkout or voice Worker. It uses SELECT statements against the existing community D1, not the order database. The application is read-only; a D1 binding itself is not a database-level read-only credential.

## Included
- All registered accounts, including private profiles and suspended/invited accounts.
- Real database counts for active access, founding members, stored paid entitlements and open reports.
- Search by display name or member ID; filter account status; pagination; current-page JSON export with a local-download confirmation.
- No access keys, session hashes, private conversations, payment identifiers, report content or fabricated records.
- Current founding signup collects display names, not email or legal identity.
- Paid access is not revenue. Moderation changes, billing changes, email collection, growth charts and whole-registry export are later separately reviewed features.

## First deployment (owner authorization required)
1. Create a self-hosted Cloudflare Access application for admin.brua1.com only. Require a sign-in policy limited to the owner's verified email (prefer MFA); do not use Bypass or broad email-domain policies. Do not protect the public community API.
2. Record the Access team issuer URL, application audience and owner's email. Configure these as OWNER_ACCESS_ISSUER, OWNER_ACCESS_AUD, OWNER_EMAIL in the new Worker only. Keep personal identity and configuration values out of the public GitHub repository. No private tokens in chat.
3. Copy the example Wrangler configuration to a reviewed temporary deployment config. Set the existing brua1-music-network database ID using Cloudflare's database dashboard or scoped readback. Do not create, migrate, truncate or reseed the database.
4. Deploy the new brua1-owner-admin Worker only. Keep workers.dev and previews disabled. Add admin.brua1.com Custom Domain after verifying Access is configured, DNS is available and all bindings are correct.
5. Verify unauthenticated access requires sign-in and any other account is denied; owner sees actual counts and can search; ordinary member token cannot call the API; no member data in logs, CI output or GitHub. Recheck existing public site, registration and PayPal locks unchanged.
6. Do not run legacy community rebuild workflows. A failure leaves the owner dashboard unavailable, not the existing member service.

Cloudflare references:
https://developers.cloudflare.com/cloudflare-one/access-controls/applications/http-apps/authorization-cookie/validating-json/
https://developers.cloudflare.com/workers/configuration/routing/custom-domains/
