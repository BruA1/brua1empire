// Owner-approved beta engagement. No audio, project names, input values, or browsing history.
const ACTIVITY_ORIGIN='https://brua1.com';
const ACTIVITY_SQL="INSERT INTO soundlab_beta_activity(member_id,last_opened_at,last_seen_at,last_interaction_at,session_started_at,session_active_seconds,last_bucket)\nVALUES(?,CASE WHEN ?='visit' THEN ? ELSE 0 END,?,CASE WHEN ?='active' THEN ? ELSE 0 END,?,CASE WHEN ?='active' THEN 30 ELSE 0 END,CASE WHEN ?='active' THEN ? ELSE -1 END)\nON CONFLICT(member_id) DO UPDATE SET\n last_opened_at=MAX(last_opened_at,excluded.last_opened_at),\n last_interaction_at=MAX(last_interaction_at,excluded.last_interaction_at),\n session_started_at=CASE WHEN excluded.last_seen_at-last_seen_at>900 THEN excluded.last_seen_at ELSE session_started_at END,\n session_active_seconds=CASE WHEN excluded.last_seen_at-last_seen_at>900 THEN excluded.session_active_seconds WHEN excluded.last_bucket>last_bucket AND excluded.last_bucket>=0 THEN session_active_seconds+30 ELSE session_active_seconds END,\n last_bucket=MAX(last_bucket,excluded.last_bucket),\n last_seen_at=MAX(last_seen_at,excluded.last_seen_at)\n WHERE excluded.last_seen_at>=last_seen_at AND (excluded.last_bucket>last_bucket OR excluded.last_opened_at>last_opened_at)";
export async function betaActivityRoute(request,db,memberId,now){
 const kind=request.headers.get('X-BruA1-Beta-Activity');
 const headers={'Cache-Control':'private, no-store','X-Content-Type-Options':'nosniff','Cross-Origin-Resource-Policy':'same-origin'};
 if(request.method!=='POST')return new Response(null,{status:405,headers});
 if(new URL(request.url).origin!==ACTIVITY_ORIGIN||request.headers.get('Origin')!==ACTIVITY_ORIGIN||request.headers.get('Sec-Fetch-Site')==='cross-site')return new Response(null,{status:403,headers});
 if(!['visit','active'].includes(kind)||!Number.isSafeInteger(now)||now<=0||request.body!==null)return new Response(null,{status:400,headers});
 try{await db.prepare(ACTIVITY_SQL).bind(memberId,kind,now,now,kind,now,now,kind,kind,Math.floor(now/30)).run();return new Response(null,{status:204,headers});}catch{return new Response(null,{status:503,headers});}
}

export async function recordBetaSave(db,id,now){try{await db.prepare("INSERT INTO soundlab_beta_activity(member_id,last_seen_at,session_started_at,last_project_saved_at) VALUES(?,0,0,?) ON CONFLICT(member_id) DO UPDATE SET last_project_saved_at=MAX(last_project_saved_at,excluded.last_project_saved_at)").bind(id,now).run();}catch{}}
