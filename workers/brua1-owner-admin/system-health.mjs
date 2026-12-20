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
// Observation age and each local worker heartbeat are separate; neither proves current uptime.
async function cooHealth(db,now){
 try{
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
