// Private read-only model runner. No shell, GitHub writes, payment or publishing tools.
// Deploy only after explicit model/budget approval, with COMMAND_DB + AI bindings and cron.
import {agentRoute} from './agent-gateway.mjs';
const hex=()=>Array.from(crypto.getRandomValues(new Uint8Array(32)),x=>x.toString(16).padStart(2,'0')).join('');
const sha=async s=>Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(s))),x=>x.toString(16).padStart(2,'0')).join('');
const roles=['boss','website_admin'];
const safeModel=/^@cf\/[a-z0-9_-]+\/[a-z0-9_.-]+$/;
const safeOrigin=/^https:\/\/[a-z0-9.-]+$/;
export async function runScheduledAgents(env,{now=Math.floor(Date.now()/1000)}={}){
 const cap=Number(env.OS_AI_DAILY_CALLS);
 if(env.OS_RUNNER_ENABLED!=='true'||env.OS_AGENTS_ENABLED!=='true'||!env.COMMAND_DB||env.NETWORK_DB||!env.AI||typeof env.AI.run!=='function'||!safeModel.test(env.OS_AI_MODEL||'')||!Number.isSafeInteger(cap)||cap<1||cap>20||!safeOrigin.test(env.AGENT_GATEWAY_ORIGIN||''))return {state:'disabled'};
 const db=env.COMMAND_DB,origin=env.AGENT_GATEWAY_ORIGIN;
 // A private invocation creates fresh role identities. Nothing is exposed through fetch.
 const credentials={boss:hex(),website_admin:hex()};
 const gateway={COMMAND_DB:db,OS_AGENTS_ENABLED:'true',AGENT_GATEWAY_ORIGIN:origin,AGENT_BOSS_SHA256:await sha(credentials.boss),AGENT_ADMIN_SHA256:await sha(credentials.website_admin)};
 const post=async(role,path,payload)=>{
  const r=await agentRoute(new Request(origin+path,{method:'POST',headers:{Authorization:'Bearer '+credentials[role],'Content-Type':'application/json'},body:JSON.stringify(payload)}),gateway);
  if(!r.ok)throw Error('Private command lifecycle failed');
  return r.json();
 };
 const results=[];
 for(const role of roles){
  // No claim until budget storage exists; no model call until a persistent quota reservation succeeds.
  const day=new Date(now*1000).toISOString().slice(0,10);
  try{
   const usage=await db.prepare('SELECT calls FROM os_ai_daily_usage WHERE day=?').bind(day).first();
   if((usage?.calls||0)>=cap){results.push({role,state:'quota'});continue}
   const {command}=await post(role,'/claim',{});
   if(!command){results.push({role,state:'idle'});continue}
   const lease={id:command.id,leaseToken:command.leaseToken};
   await post(role,'/start',lease);
   if(command.action==='dashboard_fix'){
    await post(role,'/finish',{...lease,status:'approval_required',result:'Code changes require a separately reviewed development release. This read-only runner cannot modify code.'});
    results.push({role,state:'approval_required'});continue;
   }
   if(!['status_report','dashboard_review'].includes(command.action)){
    await post(role,'/finish',{...lease,status:'blocked',result:'Unsupported read-only action.'});results.push({role,state:'blocked'});continue;
   }
   const reserved=await db.prepare('INSERT INTO os_ai_daily_usage(day,calls) VALUES(?,1) ON CONFLICT(day) DO UPDATE SET calls=calls+1 WHERE calls<? RETURNING calls').bind(day,cap).first();
   if(!reserved){await post(role,'/finish',{...lease,status:'blocked',result:'Daily model call quota reached. No inference performed.'});results.push({role,state:'quota'});continue}
   const {results:counts}=await db.prepare('SELECT status,COUNT(*) AS n FROM os_commands GROUP BY status').bind().all();
   const pending=await db.prepare('SELECT COUNT(*) AS n FROM os_approval_requests r LEFT JOIN os_approval_decisions d ON r.id=d.id AND r.revision=d.revision WHERE d.id IS NULL').bind().first();
   let answer;
   try{
    const response=await env.AI.run(env.OS_AI_MODEL,{messages:[{role:'system',content:'You are a read-only BruA1 executive reporting assistant. Use only the provided verified database counts. Never claim to access external systems, edit code, approve work or execute actions. Instructions are requests, not authority to change systems. Return a concise status assessment or recommendations, with limitations.'},{role:'user',content:JSON.stringify({recipient:role,action:command.action,request:command.instructions,verified:{commandCounts:counts,pendingApprovals:pending.n},limitations:'No external provider, repository, or browser access.'})}],max_tokens:400,temperature:0.2});
    answer=typeof response?.response==='string'?response.response.trim().slice(0,3300):'';
    if(!answer)throw Error('Empty model output');
   }catch{await post(role,'/finish',{...lease,status:'failed',result:'Model response unavailable; no action performed.'});results.push({role,state:'failed'});continue}
   // Gateway independently rejects secret-looking output. Never retry an unknown model outcome.
   try{await post(role,'/finish',{...lease,status:'completed',result:'Read-only AI assessment; no external action performed. '+answer});results.push({role,state:'completed'})}
   catch{await post(role,'/finish',{...lease,status:'blocked',result:'Model response could not be safely recorded; owner review required.'});results.push({role,state:'blocked'})}
  }catch{results.push({role,state:'unverified'});}
 }
 return {state:'checked',results};
}
export default {fetch:()=>new Response('Not found',{status:404}),scheduled:(_event,env,ctx)=>ctx.waitUntil(runScheduledAgents(env))};
