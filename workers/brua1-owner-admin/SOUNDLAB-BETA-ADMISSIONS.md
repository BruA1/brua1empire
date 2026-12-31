# SoundLab beta admission gate
The existing static owner/guest allowlist is preserved. Seed the D1 admission table from the exact active worker settings before enabling the admin approval route. The owner-only dashboard admits active, email-verified community accounts by exact email and matching member ID; the atomic insert enforces the existing 25 tester limit excluding owner. The SoundLab worker continues to authenticate a verified active session and permits static invitees or rows with source='dashboard'. No public signup, payment, project data, existing access or developer permissions change. The private developer gate remains tied exclusively to the owner and Magnus. Never modify the existing static list for new admissions once deployed; use this table, and retain this gate in future tested releases.


## Exact gate change applied to existing SoundLab Worker
```js
if(!communityBruAsset&&!allow.has(row.id))return safeResponse(403,'This beta is limited to invited BruA1 producers. Your membership is not on the beta list yet.',landing,head);
```
replaced with
```js
if(!communityBruAsset&&!allow.has(row.id)){
   const grant=await env.NETWORK_DB.prepare("SELECT member_id FROM soundlab_beta_admissions WHERE member_id=? AND source='dashboard'").bind(row.id).first();
   if(!grant)return safeResponse(403,'This beta is limited to invited BruA1 producers. Your membership is not on the beta list yet.',landing,head);
  }
```
