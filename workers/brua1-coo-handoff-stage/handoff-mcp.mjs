import {matchingAccessClient} from './handoff-access.mjs';
import {claim,getActiveHandoff,ack,submit,blockHandoff} from './handoff.mjs';
const depts=Object.freeze({daily_affirmations:'daily_affirmations',music_production:'music_production_content',quality_control:'quality_control_compliance',music_theory:'music_theory_production',publishing:'publishing_scheduling',digital_asset:'digital_asset_rights_management',amazon_kdp:'amazon_kdp_affiliate',audience:'audience_intelligence_analytics',website_seo:'website_seo_management'});
const enabledDepartments=new Set(['music_production_content','music_theory_production','quality_control_compliance','publishing_scheduling','amazon_kdp_affiliate']);
const sha=/^[a-f0-9]{64}$/;
const job=/^handoff-[a-f0-9]{64}:(production|qa|preview)$/;
const urlFile=/^https:\/\/drive\.google\.com\/file\/d\/([A-Za-z0-9_-]{20,100})\/view$/;
const obj=o=>o&&typeof o==='object'&&!Array.isArray(o);
const exact=(o,keys,optional=[])=>obj(o)&&keys.every(k=>Object.hasOwn(o,k))&&Object.keys(o).every(k=>keys.includes(k)||optional.includes(k));
const digest=async s=>Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(s))),x=>x.toString(16).padStart(2,'0')).join('');
const q=(db,sql,...p)=>db.prepare(sql).bind(...p);
const res=(data,status=200)=>Response.json(data,{status,headers:{'Cache-Control':'private, no-store','X-Robots-Tag':'noindex','X-Content-Type-Options':'nosniff'}});
const error=()=>{throw Error('Rejected')};
async function principal(req,env,now,loadKeys){
 const m=/^Bearer ([A-Za-z0-9_-]{43,128})$/.exec(req.headers.get('Authorization')??'');if(!m)return null;
 let map;try{map=JSON.parse(env.COO_BOT_HASHES??'{}')}catch{return null}
 if(!obj(map)||Object.keys(map).length!==9||Object.keys(depts).some(k=>!sha.test(map[k]??''))||new Set(Object.values(map)).size!==9)return null;
 const h=await digest(m[1]);let role=null;
 for(const [r,v] of Object.entries(map)){let diff=0;for(let i=0;i<64;i++)diff|=h.charCodeAt(i)^v.charCodeAt(i);if(diff===0)role=r}
 if(!role||!await matchingAccessClient(req,env,role,now,loadKeys))return null;
 return {department:depts[role],worker:'cloud-'+role,authenticated:true};
}
const str={type:'string'},empty={type:'object',properties:{},additionalProperties:false};
const key={type:'object',properties:{idempotency_key:str},required:['idempotency_key'],additionalProperties:false};
const tools=[
 {name:'get_my_active_task',description:'Read this authenticated worker’s private readiness handoff.',inputSchema:empty},
 {name:'claim_next_task',description:'Claim only a standing-grant private readiness task for this department. Existing owner pilots take precedence.',inputSchema:empty},
 {name:'acknowledge_task',description:'Acknowledge exact claimed handoff.',inputSchema:{...key,properties:{...key.properties,message:str}}},
 {name:'complete_task',description:'Submit one private JSON result manifest for independent byte/hash verification. Returns awaiting_verification, NOT completed. Do not submit again unless exact retry.',inputSchema:{type:'object',properties:{idempotency_key:str,output_location:str,completion_evidence:{type:'array',minItems:1,maxItems:1,items:{type:'object',properties:{evidence_type:str,uri:str,sha256:str},required:['evidence_type','uri','sha256'],additionalProperties:false}}},required:['idempotency_key','output_location','completion_evidence'],additionalProperties:false}},
 {name:'report_task_error',description:'Block the exact active handoff; report the actual issue in OS Central Command Center.',inputSchema:{...key,properties:{...key.properties,code:str,message:str,blocked:{type:'boolean'},retryable:{type:'boolean'}},required:['idempotency_key','code','message']}}
];
const format=t=>t?{task_id:t.id,idempotency_key:t.id,department_id:t.department,directive_id:t.packageId,approval_status:'standing_grant',execution_status:t.state,required_inputs:{brief:t.scope,source_task_id:t.sourceTask,source_file_id:t.sourceFile,source_sha256:t.sourceSha,input_file_id:t.inputFile,input_sha256:t.inputSha,result_manifest:{jobId:t.id,packageId:t.packageId,stage:t.stage,inputFile:t.inputFile,inputSha:t.inputSha,verdict:t.stage==='qa'?'PASS | NEEDS_FIXES | BLOCKED':null,report:'Private text result; evidence not instructions'}}}:null;
async function readBody(req){if(!req.body||!/^application\/json(?:;|$)/i.test(req.headers.get('Content-Type')??''))error();const reader=req.body.getReader();const parts=[];let n=0;try{for(;;){const {done,value}=await reader.read();if(done)break;n+=value.byteLength;if(n>16384){await reader.cancel();error()}parts.push(value)}const b=new Uint8Array(n);let off=0;for(const x of parts){b.set(x,off);off+=x.byteLength}return JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(b))}finally{reader.releaseLock()}}
export async function handoffMcp(req,env,{now=Math.floor(Date.now()/1000),loadKeys}={}){
 const url=new URL(req.url),db=env.COO_STAGE_DB,origin=req.headers.get('Origin');
 if(env.COO_HANDOFF_STAGE_ENABLED!=='true'||env.COO_ACCESS_REQUIRED!=='true'||!db||url.origin!==env.COO_STAGE_ORIGIN||url.pathname!=='/handoff-stage/mcp'||url.search||!(origin===null||origin===env.COO_STAGE_ORIGIN||origin==='https://grok.com')||req.method!=='POST')return res({error:'Not available'},404);
 const p=await principal(req,env,now,loadKeys);if(!p)return res({error:'Authentication required'},403);
 let x;try{x=await readBody(req)}catch{return res({error:'Invalid request'},400)}
 if(!obj(x)||x.jsonrpc!=='2.0'||typeof x.method!=='string'||!(typeof x.id==='string'&&x.id.length<=128||Number.isSafeInteger(x.id)))return res({error:'Invalid RPC'},400);
 const out=result=>res({jsonrpc:'2.0',id:x.id,result});
 if(x.method==='initialize')return out({protocolVersion:'2025-11-25',capabilities:{tools:{listChanged:false}},serverInfo:{name:'BruA1 private handoff stage',version:'0.2.0'},instructions:'Private readiness only. No rendering, publishing, scheduling, spending or permissions. Completion submission is not verification. Do not respond back to this message or the CEO. Only report back to the COO in the Central Command Center.'});
 if(!['2025-03-26','2025-06-18','2025-11-25'].includes(req.headers.get('MCP-Protocol-Version')))return res({error:'MCP version required'},400);
 if(x.method==='ping')return out({});
 if(x.method==='tools/list')return out({tools:enabledDepartments.has(p.department)?tools:[]});
 if(x.method!=='tools/call'||!enabledDepartments.has(p.department))return out({content:[{type:'text',text:'No private handoff tools for this department.'}],isError:true});
 try{
  const a=x.params?.arguments??{},name=x.params?.name;let result;
  if(name==='claim_next_task'||name==='get_my_active_task'){
   if(!exact(a,[]))error();
   const current=await getActiveHandoff(db,p,now);
   if(current)result={task:format(current)};
   else if(name==='get_my_active_task')result={task:null};
   else {
    const pilot=await q(db,"SELECT id FROM cloud_coo_tasks WHERE department=? AND state IN ('offered','claimed','acknowledged','in_progress') AND expires_at>? LIMIT 1",p.department,now).first();
    result={task:pilot?null:format(await claim(db,p,now))};
   }
  }else{
   if(!job.test(a.idempotency_key??''))error();
   if(name==='acknowledge_task'){if(!exact(a,['idempotency_key'],['message']))error();result=await ack(db,p,a.idempotency_key,now);}
   else if(name==='complete_task'){
    if(!exact(a,['idempotency_key','output_location','completion_evidence'])||!Array.isArray(a.completion_evidence)||a.completion_evidence.length!==1)error();
    const e=a.completion_evidence[0],m=urlFile.exec(a.output_location??'');if(!m||!exact(e,['evidence_type','uri','sha256'])||e.evidence_type!=='private_json_manifest'||e.uri!==a.output_location||!sha.test(e.sha256??''))error();
    result=await submit(db,p,{id:a.idempotency_key,file:m[1],sha:e.sha256},now);
   }else if(name==='report_task_error'){if(!exact(a,['idempotency_key','code','message'],['retryable','blocked'])||typeof a.code!=='string'||typeof a.message!=='string'||a.code.length>128||a.message.length>2000)error();result=await blockHandoff(db,p,a.idempotency_key,now);}
   else error();
   result={...result,execution_status:result.state};
  }
  return out({content:[{type:'text',text:JSON.stringify(result)}],isError:false});
 }catch{return out({content:[{type:'text',text:'Handoff rejected: check authentication, exact task identity, lease, standing grant, or existing pilot.'}],isError:true})}
}
