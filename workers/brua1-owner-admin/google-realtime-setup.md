# GA4 Realtime on the private owner dashboard

- The existing owner authorization covers the report route, which returns only one count from property 565273443. It never returns member records, dimensions, credentials or provider error detail.
- Use a dedicated Google OAuth grant with only `https://www.googleapis.com/auth/analytics.readonly` and Viewer access to the website property. Enable Google Analytics Data API in the existing authorized Google Cloud project. Do not use a broader account token or add a paid integration.
- Store the dedicated OAuth client ID, client secret, and refresh token in the existing owner Worker's secret manager as one JSON object using keys `client_id`, `client_secret`, and `refresh_token` (secret name `GA4_READONLY_OAUTH`). Never paste real values into chat, source, build logs, or client-side settings. Do not add credentials without authorized access.
- Release through the existing owner-admin workflow with the authorized reviewer. Verify sign-out protection, then compare a signed-in dashboard read with the same property in Google Analytics Realtime. The card reports active users measured in the last 30 minutes, not total concurrent network connections.
- If no grant is configured, show Not connected. If revoked or Google fails, show Unavailable, not zero.
