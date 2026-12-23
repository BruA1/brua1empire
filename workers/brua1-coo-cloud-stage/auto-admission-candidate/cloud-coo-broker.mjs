import { revisionFor, topicFor } from './coo-dispatch.mjs';
import { matchingAccessClient } from './cloud-coo-access.mjs';
import { TOOLS } from './cloud-coo-tools.mjs';
import { wakeSEO } from './cloud-coo-webhook.mjs';
const DEPTS=Object.freeze({daily_affirmations:'daily_affirmations',music_production:'music_production_content',quality_control:'quality_control_compliance',music_theory:'music_theory_production',publishing:'publishing_scheduling',digital_asset:'digital_asset_rights_management',amazon_kdp:'amazon_kdp_affiliate',audience:'audience_intelligence_analytics',website_seo:'website_seo_management'});
const VERSIONS=['2025-03-26','2025-06-18','2025-11-25'];
const sha=/^[a-f0-9]{64}$/;
const uuid=/^coo-[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/;
const active="('claimed','acknowledged','in_progress')";
const open="('offered','claimed','acknowledged','in_progress')";
const terminal=new Set(['completed','blocked','failed']);
const TTL=1800, APPROVAL_TTL=1800, DAILY_QUEUE_TTL=93600;
const queueWindow=env=>env.COO_AUTO_ADMISSION_ENABLED==='true'&&env.COO_AUTO_QUEUE_WINDOW_SECONDS===String(DAILY_QUEUE_TTL)?DAILY_QUEUE_TTL:APPROVAL_TTL;
const sensitive=/-----BEGIN |\b(?:Bearer\s+\S+|gh[pousr]_[A-Za-z0-9]+|sk-[A-Za-z0-9_-]{16,}|(?:password|api[_ -]?key|secret|token|credential|authorization)\s*[:=]\s*\S+)/i;
const q=(db,sql,...args)=>db.prepare(sql).bind(...args);
const digest=async s=>Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(s))),b=>b.toString(16).padStart(2,'0')).join('');
const isObject=v=>v!==null&&typeof v==='object'&&!Array.isArray(v);
const text=(v,n)=>typeof v==='string'&&v.trim()===v&&v.length>0&&v.length<=n&&!sensitive.test(v);
const reject=()=>{throw new Error('Task operation rejected: check identity, state, approval, lease, and stop switch.')};
const exactKeys=(o,required,optional=[])=>isObject(o)&&required.every(k=>Object.hasOwn(o,k))&&Object.keys(o).every(k=>required.includes(k)||optional.includes(k));
// Strip only known, non-authorizing Drive share-source flags; reject every other URL form.
const driveURI=s=>{if(typeof s!=='string')return null;const m=/^(https:\/\/(?:drive\.google\.com\/file\/d\/[A-Za-z0-9_-]{20,100}\/view|docs\.google\.com\/document\/d\/[A-Za-z0-9_-]{20,100}\/edit))(?:\?usp=(?:drivesdk|sharing|drive_link))?$/.exec(s);return m?.[0]===s?m[1]:null};
const gate="EXISTS(SELECT 1 FROM cloud_coo_control c JOIN os_coo_dispatch p ON p.id=cloud_coo_tasks.id AND p.revision=cloud_coo_tasks.revision WHERE c.singleton=1 AND c.enabled=1 AND c.fresh_after>0 AND p.created_at>=c.fresh_after AND cloud_coo_tasks.approved_at>=c.fresh_after)";
const unrevoked="NOT EXISTS(SELECT 1 FROM cloud_coo_revocations v WHERE v.id=cloud_coo_tasks.id)";
const approved="EXISTS(SELECT 1 FROM os_approval_decisions d WHERE d.id=cloud_coo_tasks.id AND d.revision=cloud_coo_tasks.revision AND d.decision='approved' AND d.decided_at=cloud_coo_tasks.approved_at)";
const view=r=>r?{task_id:r.id,department_id:r.department,directive_id:r.id+':'+r.revision,idempotency_key:r.idempotency_key,approval_status:'approved',execution_status:r.state,required_inputs:JSON.parse(r.inputs),worker_id:r.worker,progress_percent:r.progress,progress_message:r.note,completion_evidence:JSON.parse(r.evidence),output_location:r.output_location,error:r.error?JSON.parse(r.error):null,updated_at:r.updated_at,lease_until:r.lease_until}:null;

// This prototype uses new, exact approved dispatches only; legacy completed or imported tasks are never replayed.
export async function admit(db,now,recipient=null,automatic=false,window=APPROVAL_TTL) {
 const queueTTL=automatic===true&&window===DAILY_QUEUE_TTL?DAILY_QUEUE_TTL:APPROVAL_TTL;
 const c=await q(db,'SELECT enabled,fresh_after FROM cloud_coo_control WHERE singleton=1').first();
 if(!c?.enabled||!Number.isSafeInteger(c.fresh_after)||c.fresh_after<=0)return {admitted:0};
 // Durable fresh-epoch queue housekeeping: expire unclaimed approval rows only
 // in this exact autonomous epoch. Never fabricate an execution or receipt.
 if(automatic===true&&queueTTL===DAILY_QUEUE_TTL){
   await q(db,`INSERT INTO cloud_coo_revocations(id,reason,revoked_at)
     SELECT p.id,'Approved queue deadline elapsed unclaimed; no automatic reexecution',? FROM os_coo_dispatch p
     JOIN os_approval_decisions d ON d.id=p.id AND d.revision=p.revision
     LEFT JOIN cloud_coo_live_pilot_allowlist l ON l.id=p.id AND l.revision=p.revision
     WHERE d.decision='approved' AND d.decided_at>=p.created_at AND d.decided_at<=?
       AND p.created_at>=? AND d.decided_at>=? AND (? IS NULL OR p.recipient=?)
       AND (d.decided_at<=? OR (l.expires_at IS NOT NULL AND l.expires_at<=?))
       AND NOT EXISTS(SELECT 1 FROM os_coo_dispatch_receipts x WHERE x.id=p.id)
       AND NOT EXISTS(SELECT 1 FROM cloud_coo_tasks t WHERE t.id=p.id)
       AND NOT EXISTS(SELECT 1 FROM cloud_coo_revocations v WHERE v.id=p.id)
       AND EXISTS(SELECT 1 FROM cloud_coo_control WHERE singleton=1 AND enabled=1 AND fresh_after=?)
     ON CONFLICT(id) DO NOTHING`,now,now,c.fresh_after,c.fresh_after,recipient,recipient,now-queueTTL,now,c.fresh_after).run();
 }
 const rows=(await q(db,`SELECT p.*,a.title,a.scope,d.decided_at,l.expires_at AS allowed_until FROM os_coo_dispatch p JOIN os_approval_requests a ON a.id=p.id AND a.revision=p.revision JOIN os_approval_decisions d ON d.id=p.id AND d.revision=p.revision LEFT JOIN cloud_coo_live_pilot_allowlist l ON l.id=p.id AND l.revision=p.revision WHERE d.decision='approved' AND d.decided_at>=? AND d.decided_at<=? AND d.decided_at>? AND p.created_at>=? AND (? IS NULL OR p.recipient=?) AND (l.expires_at IS NULL OR l.expires_at>?) AND (?=1 OR l.expires_at>=d.decided_at+1800) AND NOT EXISTS(SELECT 1 FROM os_coo_dispatch_receipts r WHERE r.id=p.id) AND NOT EXISTS(SELECT 1 FROM cloud_coo_revocations v WHERE v.id=p.id) ORDER BY p.created_at,p.id LIMIT 9`,c.fresh_after,now,now-queueTTL,c.fresh_after,recipient,recipient,now,automatic===true?1:0).all()).results;
 let admitted=0;
 for(const r of rows){
   if(!uuid.test(r.id)||!Object.hasOwn(DEPTS,r.recipient)||!topicFor(r.recipient,r.topic)||r.revision!==await revisionFor(r.id,r.recipient,r.topic)||r.title!=='COO text-only pilot: '+r.recipient||r.decided_at<r.created_at)reject();
   const prefix='Department: content | Priority: normal | Source: '+r.id+' | Recipient: '+r.recipient+' | Topic: '+r.topic+' | Authorized scope: ';
   if(typeof r.scope!=='string'||!r.scope.startsWith(prefix))reject();
   const policy=r.scope.slice(prefix.length);
   if(await digest(JSON.stringify([r.id,r.recipient,r.topic,policy]))!==r.revision)reject();
   let inputs={brief:policy+'\nTarget: '+r.topic,central_directive_id:r.id,owner_approval_revision:r.revision};
   if(r.recipient==='quality_control'){
    const m=/^Drive file ID: ([A-Za-z0-9_-]{20,100}); SHA-256: ([a-f0-9]{64})$/.exec(r.topic);if(!m)reject();
    inputs={brief:policy,asset_id:m[1],asset_version:m[2],central_directive_id:r.id,owner_approval_revision:r.revision};
   }
   if(['music_production','daily_affirmations'].includes(r.recipient))inputs={brief:policy+'\nTopic: '+r.topic,owner_approval_revision:r.revision};
   const key='central-brain-v1:'+await digest(JSON.stringify(['owner-admin-coo-dispatch-v1',0,r.id]));
   const insertSQL=`INSERT INTO cloud_coo_tasks(id,revision,department,idempotency_key,inputs,approved_at,expires_at,state,event_id,updated_at) SELECT p.id,p.revision,?,?,?,?,?,'offered',1,? FROM os_coo_dispatch p JOIN os_approval_decisions d ON d.id=p.id AND d.revision=p.revision WHERE p.id=? AND p.revision=? AND p.recipient=? AND p.topic=? AND d.decision='approved' AND d.decided_at=? AND NOT EXISTS(SELECT 1 FROM os_coo_dispatch_receipts x WHERE x.id=p.id) AND NOT EXISTS(SELECT 1 FROM cloud_coo_revocations v WHERE v.id=p.id) AND EXISTS(SELECT 1 FROM cloud_coo_control WHERE singleton=1 AND enabled=1 AND fresh_after=? AND p.created_at>=fresh_after AND d.decided_at>=fresh_after) ON CONFLICT(id) DO NOTHING`;
   const expires=Math.min(r.decided_at+queueTTL,r.allowed_until??Infinity);
   if(expires<=now)continue;
   const args=[DEPTS[r.recipient],key,JSON.stringify(inputs),r.decided_at,expires,now,r.id,r.revision,r.recipient,r.topic,r.decided_at,c.fresh_after];
   if(automatic===true){
     // The existing exact-ID database trigger stays in force. Mint the precise allowance
     // only for a validated fresh owner-approved dispatch, atomically with its first receipt.
     const allowance=q(db,`INSERT INTO cloud_coo_live_pilot_allowlist(id,revision,expires_at)
       SELECT p.id,p.revision,d.decided_at+? FROM os_coo_dispatch p
       JOIN os_approval_requests a ON a.id=p.id AND a.revision=p.revision
       JOIN os_approval_decisions d ON d.id=p.id AND d.revision=p.revision
       WHERE p.id=? AND p.revision=? AND p.recipient=? AND p.topic=? AND a.title=? AND a.scope=?
       AND d.decision='approved' AND d.decided_at=? AND d.decided_at<=? AND d.decided_at>?
       AND d.decided_at>=p.created_at
       AND NOT EXISTS(SELECT 1 FROM os_coo_dispatch_receipts x WHERE x.id=p.id)
       AND NOT EXISTS(SELECT 1 FROM cloud_coo_revocations v WHERE v.id=p.id)
       AND EXISTS(SELECT 1 FROM cloud_coo_control c WHERE c.singleton=1 AND c.enabled=1 AND c.fresh_after=? AND p.created_at>=c.fresh_after AND d.decided_at>=c.fresh_after)
       ON CONFLICT(id) DO NOTHING`,queueTTL,r.id,r.revision,r.recipient,r.topic,r.title,r.scope,r.decided_at,now,now-queueTTL,c.fresh_after);
     const results=await db.batch([allowance,q(db,insertSQL,...args)]);
     if(results.some(x=>!x.success))reject();
     admitted+=results[1].meta?.changes===1?1:0;
   }else{
     const result=await q(db,insertSQL+' RETURNING id',...args).first();
     if(result)admitted++;
   }
 }
 return {admitted};
}
export async function sweep(db,now,department=null){
 const rows=(await q(db,`UPDATE cloud_coo_tasks SET state='blocked',error=json_object('code',CASE WHEN EXISTS(SELECT 1 FROM cloud_coo_revocations v WHERE v.id=cloud_coo_tasks.id) THEN 'revoked' WHEN EXISTS(SELECT 1 FROM cloud_coo_control c JOIN os_coo_dispatch p ON p.id=cloud_coo_tasks.id WHERE c.singleton=1 AND c.fresh_after>0 AND (p.created_at<c.fresh_after OR cloud_coo_tasks.approved_at<c.fresh_after)) THEN 'superseded_epoch' ELSE 'expired' END,'message','Manual review required; no automatic reexecution'),event_id=event_id+1,updated_at=? WHERE state IN ${open} AND (? IS NULL OR department=?) AND (expires_at<=? OR (state IN ${active} AND lease_until<=?) OR NOT ${unrevoked} OR EXISTS(SELECT 1 FROM cloud_coo_control c JOIN os_coo_dispatch p ON p.id=cloud_coo_tasks.id WHERE c.singleton=1 AND c.fresh_after>0 AND (p.created_at<c.fresh_after OR cloud_coo_tasks.approved_at<c.fresh_after))) RETURNING id`,now,department,department,now,now).all()).results;
 return {blocked:rows.length};
}
const getActive=(db,p,now)=>q(db,`SELECT * FROM cloud_coo_tasks WHERE department=? AND worker=? AND state IN ${active} AND expires_at>? AND lease_until>? AND ${gate} AND ${unrevoked} AND ${approved}`,p.dept,p.worker,now,now).first();
async function perform(db,p,name,args,now) {
 if(!isObject(args))reject();
 if(name==='get_my_active_task'||name==='claim_next_task'){
   if(!exactKeys(args,[]))reject();
   const old=await getActive(db,p,now);if(old||name==='get_my_active_task')return {task:view(old)};
   const claimed=await q(db,`UPDATE cloud_coo_tasks SET state='claimed',worker=?,lease_until=min(expires_at,?),event_id=event_id+1,updated_at=? WHERE id=(SELECT id FROM cloud_coo_tasks WHERE department=? AND state='offered' AND expires_at>? AND ${gate} AND ${unrevoked} AND ${approved} ORDER BY approved_at,id LIMIT 1) AND state='offered' AND ${gate} AND NOT EXISTS(SELECT 1 FROM cloud_coo_tasks t WHERE t.department=? AND t.state IN ${active}) RETURNING *`,p.worker,now+TTL,now,p.dept,now,p.dept).first();
   return {task:view(claimed??await getActive(db,p,now))};
 }
 const key=args.idempotency_key;
 if(!text(key,256))reject();
 let set,stateSQL,values,canon;
 if(name==='acknowledge_task'){
   if(!exactKeys(args,['idempotency_key'],['message'])||('message' in args&&args.message!==''&&!text(args.message,2000)))reject();
   canon=[name,args.message??''];set="state='acknowledged',note=?";stateSQL="state='claimed'";values=[args.message??''];
 } else if(name==='report_progress'){
   if(!exactKeys(args,['idempotency_key','progress_percent','message'])||!Number.isSafeInteger(args.progress_percent)||args.progress_percent<0||args.progress_percent>100||!text(args.message,2000))reject();
   canon=[name,args.progress_percent,args.message];set="state='in_progress',progress=?,note=?";stateSQL="state IN('acknowledged','in_progress') AND progress<=?";values=[args.progress_percent,args.message];
 } else if(name==='complete_task'){
   if(!exactKeys(args,['idempotency_key','completion_evidence','output_location'])||!driveURI(args.output_location)||!Array.isArray(args.completion_evidence)||args.completion_evidence.length<1||args.completion_evidence.length>10)reject();
   const output=driveURI(args.output_location);
   let e=args.completion_evidence.map(x=>{if(!exactKeys(x,['evidence_type','uri','sha256'])||!text(x.evidence_type,256)||!driveURI(x.uri)||!sha.test(x.sha256??''))reject();return {evidence_type:x.evidence_type,uri:driveURI(x.uri),sha256:x.sha256}});
   if(!e.some(x=>x.uri===output)||new Set(e.map(x=>x.uri)).size!==e.length)reject();
   canon=[name,e,output];set="state='completed',progress=100,evidence=?,output_location=?";stateSQL="state IN('acknowledged','in_progress')";values=[JSON.stringify(e),output];
 } else if(name==='report_task_error'){
   if(!exactKeys(args,['idempotency_key','code','message'],['retryable','blocked'])||!text(args.code,128)||!text(args.message,2000)||('blocked' in args&&typeof args.blocked!=='boolean')||('retryable' in args&&typeof args.retryable!=='boolean'))reject();
   const err={code:args.code,message:args.message,retryable:args.retryable??false};canon=[name,err,args.blocked??false];set="state=?,error=?";stateSQL="state IN ('claimed','acknowledged','in_progress')";values=[args.blocked?'blocked':'failed',JSON.stringify(err)];
 } else reject();
 const hash=await digest(JSON.stringify(canon));
 const lookup=()=>q(db,'SELECT * FROM cloud_coo_tasks WHERE idempotency_key=? AND department=? AND worker=?',key,p.dept,p.worker).first();
 let old=await lookup();
 if(!old)reject();
 if(old.op_hash===hash&&(terminal.has(old.state)||old.lease_until>now&&old.expires_at>now&&await getActive(db,p,now)))return view(old);
 if(terminal.has(old.state))reject();
 const row=await q(db,`UPDATE cloud_coo_tasks SET ${set},lease_until=min(lease_until,expires_at,?),event_id=event_id+1,updated_at=?,op_hash=? WHERE idempotency_key=? AND department=? AND worker=? AND event_id=? AND expires_at>? AND lease_until>? AND ${gate} AND ${unrevoked} AND ${approved} AND ${stateSQL} RETURNING *`,...values,now+TTL,now,hash,key,p.dept,p.worker,old.event_id,now,now,...(name==='report_progress'?[args.progress_percent]:[])).first();
 if(row)return view(row);
 old=await lookup();
 if(old?.op_hash===hash&&(terminal.has(old.state)||old.lease_until>now&&old.expires_at>now&&await getActive(db,p,now)))return view(old);
 reject();
}
async function authenticate(req,env,now){
 // Validate unique hashes; no header can select a different identity. Never expose hashes.
 const m=/^Bearer ([A-Za-z0-9_-]{43,128})$/.exec(req.headers.get('Authorization')??'');
 if(!m)return null;
 let map;try{map=JSON.parse(env.COO_BOT_HASHES??'{}')}catch{return null}
 if(!isObject(map)||Object.keys(map).length!==9||Object.keys(DEPTS).some(d=>!sha.test(map[d]??''))||new Set(Object.values(map)).size!==9)return null;
 const h=await digest(m[1]);let matching=null;
 for(const [r,v] of Object.entries(map)){let diff=0;for(let i=0;i<64;i++)diff|=h.charCodeAt(i)^v.charCodeAt(i);if(diff===0)matching=r}
 if(!matching)return null;
 if(env.COO_ACCESS_REQUIRED==='true'&&!await matchingAccessClient(req,env,matching,now))return null;
 return {dept:DEPTS[matching],worker:'cloud-'+matching,recipient:matching};
}
const response=(data,status=200)=>Response.json(data,{status,headers:{'cache-control':'private, no-store','x-robots-tag':'noindex','x-content-type-options':'nosniff'}});
const rpc=(id,result)=>({jsonrpc:'2.0',id,result});
const err=(id,code,message)=>({jsonrpc:'2.0',id,error:{code,message}});
export async function handle(req,env,now=Math.floor(Date.now()/1000)){
 const u=new URL(req.url);
 // Deny use outside explicitly designated isolated stage; no production route wired.
 const origin=req.headers.get('Origin');const originOK=origin===null||origin===env.COO_STAGE_ORIGIN||origin==='https://grok.com';if(env.COO_CLOUD_STAGE_ENABLED!=='true'||!env.COO_STAGE_DB||!env.COO_STAGE_ORIGIN||u.origin!==env.COO_STAGE_ORIGIN||!(u.pathname===(env.COO_STAGE_PATH??'/mcp')||(env.COO_PRIMARY_ROUTE_ENABLED==='true'&&u.pathname==='/mcp'))||u.search||!originOK||(env.COO_ACCESS_REQUIRED!=='true'&&req.headers.has('Cookie')))return response({error:'Unavailable'},404);
 if(!u.hostname.endsWith('.workers.dev')&&u.hostname!=='stage.example.test'&&env.COO_ACCESS_REQUIRED!=='true')return response({error:'Unavailable'},404);
 const p=await authenticate(req,env,now);if(!p)return response({error:'Authentication required'},403);
 if(req.method!=='POST')return response({error:'Method not allowed'},405);
 let x;
 try{
  const reader=req.body?.getReader();if(!reader)return response({error:'Body required'},400);
  let n=0,parts=[];for(;;){const {done,value}=await reader.read();if(done)break;n+=value.byteLength;if(n>32768){await reader.cancel();return response({error:'Body too large'},413)}parts.push(value)}
  const buf=new Uint8Array(n);let offset=0;for(const part of parts){buf.set(part,offset);offset+=part.byteLength}x=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(buf));
 }catch{return response({error:'Invalid JSON'},400)}
 if(!isObject(x)||x.jsonrpc!=='2.0'||typeof x.method!=='string')return response(err(null,-32600,'Invalid request'),400);
 if(x.method!=='initialize'&&!VERSIONS.includes(req.headers.get('MCP-Protocol-Version')))return response(err(x.id??null,-32600,'MCP protocol version required'),400);
 if(x.id===undefined&&x.method.startsWith('notifications/'))return new Response(null,{status:202});
 if(!(typeof x.id==='string'&&x.id.length<=128||Number.isSafeInteger(x.id)))return response(err(null,-32600,'Invalid ID'),400);
 const a=x.params??{};if(!isObject(a))return response(err(x.id,-32602,'Invalid params'));
 if(x.method==='initialize')return response(rpc(x.id,{protocolVersion:VERSIONS.includes(a.protocolVersion)?a.protocolVersion:VERSIONS.at(-1),capabilities:{tools:{listChanged:false}},serverInfo:{name:'BruA1 Cloud COO stage',version:'0.1.0'},instructions:'Private text-only or read-only pilot. No external actions, publishing, spending or credentials.'}));
 if(x.method==='ping')return response(rpc(x.id,{}));
 if(x.method==='tools/list')return response(rpc(x.id,{tools:TOOLS}));
 if(x.method!=='tools/call')return response(err(x.id,-32601,'Method not found'));
 try { const db=env.COO_STAGE_DB;if(a.name==='claim_next_task'&&exactKeys(a.arguments??{},[])){await sweep(db,now,p.dept);await admit(db,now,p.recipient,env.COO_AUTO_ADMISSION_ENABLED==='true',queueWindow(env));}const result=await perform(db,p,a.name,a.arguments??{},now);return response(rpc(x.id,{content:[{type:'text',text:JSON.stringify(result)}],isError:false})); }
 catch{return response(rpc(x.id,{content:[{type:'text',text:'Task operation rejected; check approval, identity, state, lease and stop switch.'}],isError:true}))}
}
export default {fetch:(req,env)=>handle(req,env),async scheduled(_event,env){if(env.COO_CLOUD_STAGE_ENABLED!=='true'||!env.COO_STAGE_DB)return;const now=Math.floor(Date.now()/1000);await sweep(env.COO_STAGE_DB,now);await admit(env.COO_STAGE_DB,now,null,env.COO_AUTO_ADMISSION_ENABLED==='true',queueWindow(env));await wakeSEO(env,now)}};

