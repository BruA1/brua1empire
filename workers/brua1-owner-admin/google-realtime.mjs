const PROPERTY = '565273443';
const WINDOW_MINUTES = 30;
const TOKEN_URL = 'https://oauth2.googleapis.com/token';
const REPORT_URL = 'https://analyticsdata.googleapis.com/v1beta/properties/' + PROPERTY + ':runRealtimeReport';

export async function googleRealtime(request, env, {fetcher = fetch, now = Date.now} = {}) {
  const fail = (state, status) => ({status, data: {state, activeUsers: null, windowMinutes: WINDOW_MINUTES}});
  if (request.method !== 'GET') return fail('method_not_allowed', 405);
  if (request.headers.get('Sec-Fetch-Site') === 'cross-site') return fail('forbidden', 403);
  if (!env.GA4_READONLY_OAUTH) return fail('not_configured', 503);
  try {
    const credentials = JSON.parse(env.GA4_READONLY_OAUTH);
    const fields = ['client_id', 'client_secret', 'refresh_token'];
    if (!credentials || fields.some(k => typeof credentials[k] !== 'string' || !credentials[k].trim())) {
      return fail('not_configured', 503);
    }
    const parameters = new URLSearchParams({grant_type:'refresh_token'});
    for (const field of fields) parameters.set(field, credentials[field]);
    const oauth = await fetcher(TOKEN_URL, {method:'POST', body:parameters, redirect:'error', signal:AbortSignal.timeout(4000)});
    if (!oauth.ok) return fail('unavailable', 502);
    const token = await oauth.json();
    if (typeof token.access_token !== 'string' || !token.access_token.trim()) return fail('unavailable', 502);
    const result = await fetcher(REPORT_URL, {
      method:'POST', redirect:'error', signal:AbortSignal.timeout(4000),
      headers:{'Content-Type':'application/json', Authorization:'Bearer ' + token.access_token},
      body:JSON.stringify({metrics:[{name:'activeUsers'}], minuteRanges:[{startMinutesAgo:29,endMinutesAgo:0}]}),
    });
    if (!result.ok) return fail('unavailable', 502);
    const report = await result.json();
    if (report.kind !== 'analyticsData#runRealtimeReport' || report.metricHeaders?.[0]?.name !== 'activeUsers') return fail('unavailable', 502);
    const rows = report.rows ?? [];
    if (!Array.isArray(rows)) return fail('unavailable', 502);
    if (rows.length > 1 || (report.rowCount != null && report.rowCount !== rows.length)) return fail('unavailable', 502);
    const value = rows.length ? rows[0]?.metricValues?.[0]?.value : '0';
    if (typeof value !== 'string' || !/^\d+$/.test(value) || !Number.isSafeInteger(Number(value))) return fail('unavailable', 502);
    return {status:200, data:{state:'live', activeUsers:Number(value), windowMinutes:WINDOW_MINUTES, readAt:now()}};
  } catch {
    return fail('unavailable', 502);
  }
}
