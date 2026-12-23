import {validateCOOStatus} from "./coo-status-gateway.mjs";
import {providerAnalytics} from "./provider-analytics.mjs";
// Owner-only status and cached aggregate reporting. Never invokes provider writes.
const reply=(status,data)=>({status,data});
const states=['queued','claimed','in_progress','completed','blocked','failed','approval_required'];
const sources=['central_brain','paypal','metricool'];
const table=async(db,name)=>!!await db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name=?").bind(name).first();
const clean=(x,max=120)=>typeof x==='string'&&x.length<=max&&!/[\u0000-\u001f\u007f]/.test(x)&&!/(?:Bearer\s+\S+|-----BEGIN |sk-[A-Za-z0-9_-]{16,}|(?:password|secret|token|api[_ -]?key)\s*[:=])/i.test(x);
export function validateSnapshot(source,data){
 if(!sources.includes(source)||!data||typeof data!=='object'||Array.isArray(data)||Object.keys(data).sort().join(',')!=='metrics,scope'||!clean(data.scope,300)||!Array.isArray(data.metrics)||data.metrics.length>40)return null;
 if(data.metrics.some(m=>!m||Object.keys(m).sort().join(',')!=='label,value'||!clean(m.label)||!(Number.isFinite(m.value)||(typeof m.value==='string'&&clean(m.value,160)))))return null;
 return {scope:data.scope,metrics:data.metrics.map(({label,value})=>({label,value}))};
}
const cloudDepartments=['music_production_content','daily_affirmations','quality_control_compliance','music_theory_production','publishing_scheduling','digital_asset_rights_management','amazon_kdp_affiliate','audience_intelligence_analytics','website_seo_management'];
const cloudStates=['offered','claimed','acknowledged','in_progress','completed','blocked','failed'];
// All values are read from the live cloud receipt ledger. A receipt is not a bot heartbeat.
async function cloudHealth(db,now){
 if(!await table(db,'cloud_coo_control'))return null;
 if(!await table(db,'cloud_coo_tasks')||!await table(db,'os_coo_dispatch_receipts'))return {state:'unavailable'};
 const control=await db.prepare('SELECT enabled,fresh_after FROM cloud_coo_control WHERE singleton=1').bind().first();
 if(!control||![0,1].includes(control.enabled)||!Number.isSafeInteger(control.fresh_after)||control.fresh_after>now+60)return {state:'unavailable'};
 const rows=(await db.prepare(`SELECT t.department,t.state,COUNT(*) AS n,MAX(t.updated_at) AS latest, SUM(CASE WHEN t.state='completed' AND t.approved_at>=? THEN 1 ELSE 0 END) AS completed_since_cutover, SUM(CASE WHEN t.state IN ('claimed','acknowledged','in_progress') AND (t.lease_until<=? OR t.expires_at<=?) THEN 1 ELSE 0 END) AS expired_active FROM cloud_coo_tasks t JOIN os_coo_dispatch_receipts r ON r.id=t.id AND r.revision=t.revision AND r.event_id=t.event_id AND r.state=t.state WHERE NOT EXISTS(SELECT 1 FROM cloud_coo_revocations v WHERE v.id=t.id) GROUP BY t.department,t.state`).bind(control.fresh_after,now,now).all()).results;
 const departments=cloudDepartments.map(department=>({department,counts:Object.fromEntries(cloudStates.map(s=>[s,0])),latestReceipt:null,completedSinceCutover:0,expiredActive:0}));
 for(const r of rows){const d=departments.find(x=>x.department===r.department);if(!d||!cloudStates.includes(r.state)||!Number.isSafeInteger(r.n)||r.n<0||!Number.isSafeInteger(r.latest)||r.latest>now+60||!Number.isSafeInteger(r.completed_since_cutover)||!Number.isSafeInteger(r.expired_active))continue;d.counts[r.state]=r.n;d.latestReceipt=Math.max(d.latestReceipt??0,r.latest);d.completedSinceCutover+=r.completed_since_cutover;d.expiredActive+=r.expired_active;}
 return {state:control.enabled?'cloud_enabled':'cloud_paused',observedAt:now,cutoverAt:control.fresh_after,departments,completedDepartments:departments.filter(d=>d.counts.completed>0).length,completedSinceCutoverDepartments:departments.filter(d=>d.completedSinceCutover>0).length};
}
// Observation age and each local worker heartbeat are separate; neither proves current uptime.
async function cooHealth(db,now){
 try{
  const cloud=await cloudHealth(db,now);if(cloud)return cloud;
  if(!await table(db,'os_coo_engine_health'))return {state:'not_connected'};
  const row=await db.prepare('SELECT observed_at,received_at,payload FROM os_coo_engine_health WHERE singleton=1').bind().first();
  if(!row)return {state:'not_connected'};
  const payload=JSON.parse(row.payload);
  if(!payload||Array.isArray(payload)||Object.keys(payload).join(',')!=='workers')return {state:'unavailable'};
  const data=validateCOOStatus({observed_at:row.observed_at,workers:payload.workers},now);
  if(!data||!Number.isSafeInteger(row.received_at)||row.received_at<row.observed_at-60||row.received_at>now+60)return {state:'unavailable'};
  return {state:now-row.observed_at>900?'stale_snapshot':'snapshot',observedAt:row.observed_at,receivedAt:row.received_at,workers:data.workers};
 }catch{return {state:'unavailable'}}
}
export async function systemHealth(request,env,now=Math.floor(Date.now()/1000)){
 if(request.method!=='GET')return reply(405,{error:'Read-only status'});
 if(new URL(request.url).search||request.headers.get('Sec-Fetch-Site')==='cross-site')return reply(403,{error:'Request not allowed'});
 if(!env.COMMAND_DB||env.COMMAND_DB===env.NETWORK_DB)return reply(503,{error:'Command database unavailable'});
 const db=env.COMMAND_DB;
 try{
  const commandCounts=Object.fromEntries(states.map(s=>[s,0]));
  const {results}=await db.prepare('SELECT status,COUNT(*) AS n FROM os_commands GROUP BY status').bind().all();
  for(const row of results)if(states.includes(row.status))commandCounts[row.status]=row.n;
  const pending=await db.prepare('SELECT COUNT(*) AS n FROM os_approval_requests r LEFT JOIN os_approval_decisions d ON r.id=d.id AND r.revision=d.revision WHERE d.id IS NULL').bind().first();
  const runtime=await table(db,'os_agent_runs');
  const last=runtime?await db.prepare("SELECT MAX(updated_at) AS lastRun, COUNT(*) AS attempts FROM os_agent_runs").bind().first():null;
  const snapshots=Object.fromEntries(sources.map(s=>[s,{state:'not_connected'}]));
  if(await table(db,'os_reporting_snapshots')){
   const {results:records}=await db.prepare('SELECT source,observed_at,payload FROM os_reporting_snapshots').bind().all();
   for(const r of records){
    if(!sources.includes(r.source)||!Number.isSafeInteger(r.observed_at)||r.observed_at>now+60||typeof r.payload!=='string'||r.payload.length>200000)continue;
    try{const data=validateSnapshot(r.source,JSON.parse(r.payload));if(data)snapshots[r.source]={state:now-r.observed_at>3600?'stale_snapshot':'snapshot',observedAt:r.observed_at,...data};}catch{}
   }
  }
  return reply(200,{readAt:now,commandCounts,pendingApprovals:pending.n,runtimeSchema:runtime,lastRun:last?.lastRun??null,recordedRuns:last?.attempts??0,snapshots,cooEngine:await cooHealth(db,now),providerReports:await providerAnalytics(db,now).catch(()=>({})),scope:'Recorded database state; not a runner heartbeat, external uptime check or real-time provider report.'});
 }catch{return reply(503,{error:'System status unavailable'});}
}
