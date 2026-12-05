// Private scheduled QA entry. Never serves HTTP or accepts production commands.
import {agentRoute} from './agent-gateway.mjs';
const hex=()=>Array.from(crypto.getRandomValues(new Uint8Array(32)),x=>x.toString(16).padStart(2,'0')).join('');
const sha=async s=>Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(s))),x=>x.toString(16).padStart(2,'0')).join('');
const assert=(ok,stage)=>{if(!ok)throw Error(stage)};
export async function runGatewayQA(env){
 const db=env.COMMAND_DB,id=env.OS_QA_COMMAND_ID;
 if(env.OS_QA_ENABLED!=='true'||env.OS_AGENTS_ENABLED!=='false'||!db||env.NETWORK_DB||!/^[a-f0-9-]{36}$/.test(id||''))return;
 const acquired=await db.prepare("UPDATE os_gateway_qa SET state='running' WHERE id=? AND state='pending' RETURNING id").bind(id).first();
 if(!acquired)return;
 let stage='fixture';
 try{
  const fixture=await db.prepare("SELECT id,recipient,status,instructions FROM os_commands WHERE id=?").bind(id).first();
  assert(fixture?.recipient==='boss'&&fixture.status==='queued'&&fixture.instructions==='Synthetic private gateway verification',stage);
  const boss=hex(),admin=hex(),wrong=hex();
  const origin=env.AGENT_GATEWAY_ORIGIN;
  const isolated={COMMAND_DB:db,OS_AGENTS_ENABLED:'true',AGENT_GATEWAY_ORIGIN:origin,AGENT_BOSS_SHA256:await sha(boss),AGENT_ADMIN_SHA256:await sha(admin)};
  async function post(path,credential,payload,expected){
   const res=await agentRoute(new Request(origin+path,{method:'POST',headers:{Authorization:'Bearer '+credential,'Content-Type':'application/json'},body:JSON.stringify(payload)}),isolated);
   assert(res.status===expected,stage+' status '+res.status);
   return res.json();
  }
  stage='invalid credential';await post('/claim',wrong,{},403);
  stage='role isolation';assert((await post('/claim',admin,{},200)).command===null,stage);
  stage='claim';const {command}=await post('/claim',boss,{},200);assert(command?.id===id&&command.recipient==='boss',stage);
  stage='duplicate claim';assert((await post('/claim',boss,{},200)).command===null,stage);
  const lease={id,leaseToken:command.leaseToken};
  stage='wrong role start';await post('/start',admin,lease,409);
  stage='start';await post('/start',boss,lease,200);
  stage='finish';const finish={...lease,status:'completed',result:'Private Cloudflare runtime QA passed'};await post('/finish',boss,finish,200);
  stage='replay';await post('/finish',boss,finish,200);
  stage='conflicting replay';await post('/finish',boss,{...finish,result:'conflict'},409);
  stage='audit';const {results}=await db.prepare('SELECT status FROM os_command_events WHERE command_id=? ORDER BY event_id').bind(id).all();
  assert(results.map(r=>r.status).join(',')==='queued,claimed,in_progress,completed',stage);
  await db.prepare("UPDATE os_gateway_qa SET state='passed',detail='runtime, identity, claim, start, finish, replay and audit verified' WHERE id=? AND state='running'").bind(id).run();
 }catch{
  await db.prepare("UPDATE os_gateway_qa SET state='failed',detail=? WHERE id=? AND state='running'").bind(stage,id).run();
 }
}
export default {fetch:()=>new Response('Not found',{status:404}),scheduled:(_event,env,ctx)=>ctx.waitUntil(runGatewayQA(env))};
