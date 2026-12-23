import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { readFileSync } from 'node:fs';
import {createHash,randomUUID} from 'node:crypto';
import {dispatchOwner,revisionFor} from './coo-dispatch.mjs';
import {handle,admit,sweep} from './cloud-coo-broker.mjs';
const fixture=(name)=>readFileSync(new URL(name,import.meta.url),'utf8');
const now=1800000000;
const origin='https://stage.example.test';
const all={
 music_production:'Test private music production tip',
 daily_affirmations:'Test private affirmation',
 quality_control:'Drive file ID: abcdefghijklmnopqrst; SHA-256: '+'a'.repeat(64),
 music_theory:'Writer task ID: WRITER-ID; Drive file ID: abcdefghijklmnopqrst; SHA-256: '+'a'.repeat(64),
 publishing:'Metricool record ID: 123456; Brand: music',
 digital_asset:'Drive file ID: abcdefghijklmnopqrst; SHA-256: '+'a'.repeat(64),
 amazon_kdp:'ASIN: B0HV3Z1C9F',
 audience:'Date range: 2026-12-15 to 2026-12-21',
 website_seo:'Public page: https://brua1.com/'
};
function init(){
 const sqlite=new DatabaseSync(':memory:');sqlite.exec('PRAGMA foreign_keys=ON;');
 // Actual production-compatible approval and dispatch schemas, in empty test DB.
 sqlite.exec(fixture('approval-schema.sql'));sqlite.exec(fixture('coo-dispatch-schema.sql'));
 sqlite.exec(fixture('coo-dispatch-nine-dept-migration.sql'));sqlite.exec(fixture('cloud-coo-schema.sql')); sqlite.exec(`CREATE TABLE cloud_coo_live_pilot_allowlist(id TEXT PRIMARY KEY,revision TEXT,expires_at INTEGER); CREATE TRIGGER cloud_coo_live_pilot_gate BEFORE INSERT ON cloud_coo_tasks WHEN NOT EXISTS(SELECT 1 FROM cloud_coo_live_pilot_allowlist a WHERE a.id=NEW.id AND a.revision=NEW.revision AND a.expires_at>=NEW.updated_at AND NEW.expires_at<=a.expires_at) BEGIN SELECT RAISE(ABORT,'Exact live pilot allowance required'); END;`);
 const db={prepare(sql){return {bind(...args){return {async first(){return sqlite.prepare(sql).get(...args)??null},async all(){return {results:sqlite.prepare(sql).all(...args)}},async run(){sqlite.prepare(sql).run(...args);return {success:true}},_run(){return sqlite.prepare(sql).run(...args)}}}}},async batch(stmts){sqlite.exec('BEGIN');try{const result=stmts.map(s=>{const outcome=s._run();return {success:true,meta:{changes:Number(outcome.changes)}}});sqlite.exec('COMMIT');return result}catch(e){sqlite.exec('ROLLBACK');throw e}}};
 const creds=Object.fromEntries(Object.keys(all).map((r,i)=>[r,String(i).repeat(64)]));
 const hashes=Object.fromEntries(Object.entries(creds).map(([r,v])=>[r,createHash('sha256').update(v).digest('hex')]));
 const env={COO_CLOUD_STAGE_ENABLED:'true',COO_STAGE_DB:db,COO_STAGE_ORIGIN:origin,COO_BOT_HASHES:JSON.stringify(hashes)};
 const ownerenv={COMMAND_DB:db,OS_COMMANDS_ENABLED:'true',OS_COO_QA_PILOT_ENABLED:'true',OS_COO_READONLY_PILOTS_ENABLED:'true'};
 async function create(recipient,topic=all[recipient],when=now-2,decision='approved',allow=true){
  let id=randomUUID();
  const req=new Request(origin+'/dispatch',{method:'POST',headers:{Origin:origin,'Content-Type':'application/json'},body:JSON.stringify({recipient,requestId:id,topic})});
  const res=await dispatchOwner(req,ownerenv,origin,when);
  assert.equal(res.status,202,JSON.stringify(res));
  const a=res.data.assignment;
  if(decision){ sqlite.prepare('INSERT INTO os_approval_decisions VALUES(?,?,?,?)').run(a.id,a.revision,decision,when+1); if(decision==='approved'&&allow) sqlite.prepare('INSERT INTO cloud_coo_live_pilot_allowlist VALUES(?,?,?)').run(a.id,a.revision,when+1+1800); }
  return a;
 }
 async function rpc(recipient,name,args={},at=now,token=creds[recipient]){
  const req=new Request(origin+'/mcp',{method:'POST',headers:{Authorization:'Bearer '+token,'Content-Type':'application/json','MCP-Protocol-Version':'2025-11-25'},body:JSON.stringify({jsonrpc:'2.0',id:1,method:'tools/call',params:{name,arguments:args}})});
  const response=await handle(req,env,at);const x=await response.json();
  if(response.status!==200)return {http:response.status};
  return x.result.isError?{error:true}:JSON.parse(x.result.content[0].text);
 }
 const enable=()=>sqlite.prepare('UPDATE cloud_coo_control SET enabled=1,fresh_after=? WHERE singleton=1').run(now-1000);
 const receipt=id=>sqlite.prepare('SELECT * FROM os_coo_dispatch_receipts WHERE id=?').get(id);
 const evidence={evidence_type:'private_report',uri:'https://drive.google.com/file/d/abcdefghijklmnopqrst/view',sha256:'b'.repeat(64)};
 const finish=(key)=>({idempotency_key:key,completion_evidence:[evidence],output_location:evidence.uri});
 return {sqlite,db,env,creds,create,rpc,enable,receipt,finish};
}
test('all nine distinct bots complete exact owner-approved assignments; projection is atomic',async()=>{
 const f=init();f.enable();const assignments={};
 let i=0;
 for(const [r,topic] of Object.entries(all)){assignments[r]=await f.create(r,topic,now-999+i++*61)}
 assert.equal((await admit(f.db,now)).admitted,9);
 assert.equal((await admit(f.db,now)).admitted,0);
 for(const r of Object.keys(all)){
  const {task}=await f.rpc(r,'claim_next_task');assert.equal(task.task_id,assignments[r].id);
  const key=task.idempotency_key;assert.equal((await f.rpc(r,'claim_next_task')).task.task_id,task.task_id);
  assert.equal((await f.rpc(r,'acknowledge_task',{idempotency_key:key})).execution_status,'acknowledged');
  assert.equal((await f.rpc(r,'report_progress',{idempotency_key:key,progress_percent:50,message:'Private audit ready'})).execution_status,'in_progress');
  assert.equal((await f.rpc(r,'complete_task',f.finish(key))).execution_status,'completed');
  assert.equal(f.receipt(task.task_id).state,'completed');assert.equal(f.receipt(task.task_id).evidence_count,1);
  assert.equal(f.receipt(task.task_id).event_id,5);
  assert.equal((await f.rpc(r,'complete_task',f.finish(key))).execution_status,'completed');
  assert.equal(f.receipt(task.task_id).event_id,5);
 }
 assert.equal(f.sqlite.prepare('SELECT count(*) n FROM cloud_coo_events').get().n,45);
});
test('default stopped; pending, denied, old, and previous local receipt never admitted',async()=>{
 const f=init();const a=await f.create('amazon_kdp');assert.equal((await admit(f.db,now)).admitted,0);f.enable();
 f.sqlite.prepare("INSERT INTO os_coo_dispatch_receipts VALUES(?,?,12,'completed',1,?)").run(a.id,a.revision,now-1);
 await f.create('publishing',all.publishing,now-3,null);await f.create('quality_control',all.quality_control,now-4,'rejected');
 await f.create('website_seo',all.website_seo,now-2000);
 assert.equal((await admit(f.db,now)).admitted,0);assert.equal(f.receipt(a.id).event_id,12);
});
test('cross-department access and unauthenticated requests rejected',async()=>{
 const f=init();f.enable();const a=await f.create('digital_asset');await admit(f.db,now);
 assert.equal((await f.rpc('audience','claim_next_task')).task,null);
 const {task}=await f.rpc('digital_asset','claim_next_task');assert.equal(task.task_id,a.id);
 assert.equal((await f.rpc('audience','acknowledge_task',{idempotency_key:task.idempotency_key})).error,true);
 assert.equal((await f.rpc('digital_asset','claim_next_task',{},now,'x'.repeat(64))).http,403);
 let h=JSON.parse(f.env.COO_BOT_HASHES);h.audience=h.digital_asset;f.env.COO_BOT_HASHES=JSON.stringify(h);
 assert.equal((await f.rpc('digital_asset','get_my_active_task')).http,403);
});
test('stop, cancel, lease expiry and no retry',async()=>{
 const f=init();f.enable();const a=await f.create('music_production');await admit(f.db,now);
 const {task}=await f.rpc('music_production','claim_next_task');const key=task.idempotency_key;
 f.sqlite.exec('UPDATE cloud_coo_control SET enabled=0');
 assert.equal((await f.rpc('music_production','acknowledge_task',{idempotency_key:key})).error,true);
 f.enable();f.sqlite.prepare('INSERT INTO cloud_coo_revocations VALUES(?,?,?)').run(a.id,'owner canceled',now);
 assert.equal((await f.rpc('music_production','acknowledge_task',{idempotency_key:key})).error,true);
 assert.equal((await sweep(f.db,now)).blocked,1);assert.equal(f.receipt(a.id).state,'blocked');
 const b=await f.create('daily_affirmations',all.daily_affirmations,now-1);await admit(f.db,now);
 const t=(await f.rpc('daily_affirmations','claim_next_task')).task;assert.equal(t.task_id,b.id);
 assert.equal((await f.rpc('daily_affirmations','acknowledge_task',{idempotency_key:t.idempotency_key},now+1801)).error,true);
 assert.equal((await sweep(f.db,now+1801)).blocked,1);assert.equal(f.receipt(b.id).state,'blocked');
 assert.equal((await f.rpc('daily_affirmations','claim_next_task',{},now+1801)).task,null);
});
test('completion before acknowledgement and invalid evidence rejected; immutable terminal',async()=>{
 const f=init();f.enable();const a=await f.create('music_theory');await admit(f.db,now);const key=(await f.rpc('music_theory','claim_next_task')).task.idempotency_key;
 assert.equal((await f.rpc('music_theory','complete_task',f.finish(key))).error,true);
 await f.rpc('music_theory','acknowledge_task',{idempotency_key:key});
 const bad=f.finish(key);bad.completion_evidence[0]={...bad.completion_evidence[0],sha256:'invalid'};
 assert.equal((await f.rpc('music_theory','complete_task',bad)).error,true);
 assert.equal((await f.rpc('music_theory','complete_task',f.finish(key))).execution_status,'completed');
 assert.equal((await f.rpc('music_theory','report_task_error',{idempotency_key:key,code:'late',message:'late'})).error,true);
 assert.equal(f.receipt(a.id).state,'completed');
});
test('a competing receipt update causes the entire new receipt transaction to roll back',async()=>{
 const f=init();f.enable();const a=await f.create('amazon_kdp');await admit(f.db,now);
 const key=(await f.rpc('amazon_kdp','claim_next_task')).task.idempotency_key;
 f.sqlite.prepare('UPDATE os_coo_dispatch_receipts SET event_id=99 WHERE id=?').run(a.id);
 assert.equal((await f.rpc('amazon_kdp','acknowledge_task',{idempotency_key:key})).error,true);
 assert.equal(f.sqlite.prepare('SELECT state FROM cloud_coo_tasks WHERE id=?').get(a.id).state,'claimed');
 assert.equal(f.sqlite.prepare('SELECT count(*) n FROM cloud_coo_events WHERE task_id=?').get(a.id).n,2);
});
test('parallel claims return only one assignment and repeated progress never creates duplicate events',async()=>{
 const f=init();f.enable();const a=await f.create('amazon_kdp');await admit(f.db,now);
 const claims=await Promise.all([f.rpc('amazon_kdp','claim_next_task'),f.rpc('amazon_kdp','claim_next_task')]);
 for(const c of claims)assert.equal(c.task.task_id,a.id);
 assert.equal(f.receipt(a.id).event_id,2);
 const key=claims[0].task.idempotency_key;
 const acks=await Promise.all([f.rpc('amazon_kdp','acknowledge_task',{idempotency_key:key}),f.rpc('amazon_kdp','acknowledge_task',{idempotency_key:key})]);
 for(const a of acks)assert.equal(a.execution_status,'acknowledged');
 assert.equal(f.receipt(a.id).event_id,3);
 const args={idempotency_key:key,progress_percent:90,message:'Private report ready'};
 for(const x of await Promise.all([f.rpc('amazon_kdp','report_progress',args),f.rpc('amazon_kdp','report_progress',args)]))assert.equal(x.execution_status,'in_progress');
 assert.equal(f.receipt(a.id).event_id,4);
 assert.equal((await f.rpc('amazon_kdp','report_progress',{...args,progress_percent:20})).error,true);
});
test('restarted request handler recovers completion without duplicate events',async()=>{
 const f=init();f.enable();const a=await f.create('website_seo');await admit(f.db,now);
 const key=(await f.rpc('website_seo','claim_next_task')).task.idempotency_key;await f.rpc('website_seo','acknowledge_task',{idempotency_key:key});
 // First completion result deliberately discarded, simulating response loss.
 await f.rpc('website_seo','complete_task',f.finish(key));const event=f.receipt(a.id).event_id;
 // A fresh Request is made with the same operation from a new client.
 const retry=await f.rpc('website_seo','complete_task',f.finish(key),now+1);
 assert.equal(retry.execution_status,'completed');assert.equal(f.receipt(a.id).event_id,event);
 // A different output cannot rewrite the terminal record.
 const altered=f.finish(key);altered.completion_evidence[0]={...altered.completion_evidence[0],sha256:'c'.repeat(64)};
 assert.equal((await f.rpc('website_seo','complete_task',altered,now+2)).error,true);
});
test('MCP discovery is authenticated, route isolated, and stage switch fails closed',async()=>{
 const f=init();const req=(method,params,id=1,extra={})=>new Request(origin+'/mcp',{method:'POST',headers:{Authorization:'Bearer '+f.creds.music_theory,'Content-Type':'application/json','MCP-Protocol-Version':'2025-11-25',...extra},body:JSON.stringify({jsonrpc:'2.0',id,method,params})});
 const z=await handle(req('initialize',{protocolVersion:'2025-11-25'}),f.env,now);
 assert.equal((await z.json()).result.protocolVersion,'2025-11-25');
 const l=await handle(req('tools/list',{}),f.env,now);assert.equal((await l.json()).result.tools.length,6);
 assert.equal((await handle(req('tools/list',{},1,{Origin:'https://evil.invalid'}),f.env,now)).status,404);
 f.env.COO_CLOUD_STAGE_ENABLED='false';assert.equal((await handle(req('tools/list',{}),f.env,now)).status,404);
});

test('each authenticated bot imports its own approved dispatch only via claim fallback',async()=>{const f=init();f.enable();let i=0;const map={};for(const r of Object.keys(all))map[r]=await f.create(r,all[r],now-999+i++*61);for(const r of Object.keys(all)){const t=(await f.rpc(r,'claim_next_task')).task;assert.equal(t.task_id,map[r].id);assert.equal(f.receipt(t.task_id).state,'claimed');const key=t.idempotency_key;await f.rpc(r,'acknowledge_task',{idempotency_key:key});assert.equal((await f.rpc(r,'complete_task',f.finish(key))).execution_status,'completed');}assert.equal(f.sqlite.prepare('SELECT count(*) n FROM cloud_coo_tasks').get().n,9)})
test('primary route off denies access; explicit switch accepts exact route',async()=>{const f=init();f.env.COO_STAGE_PATH='/cloud-stage/mcp';assert.equal((await f.rpc('website_seo','claim_next_task')).http,404);f.env.COO_PRIMARY_ROUTE_ENABLED='true';assert.equal((await f.rpc('website_seo','claim_next_task')).task,null)})
test('Drive share-source flag canonicalizes, preserves evidence and idempotency',async()=>{
 const f=init();f.enable();const a=await f.create('website_seo');const {task}=await f.rpc('website_seo','claim_next_task');const key=task.idempotency_key;
 await f.rpc('website_seo','acknowledge_task',{idempotency_key:key});
 const b=f.finish(key), canonical=b.output_location, original=b.completion_evidence[0];
 for(const suffix of ['?resourcekey=private','?usp=drivesdk&other=1','#x','?usp=evil','/','\n']) {
  const bad={...b,output_location:canonical+suffix,completion_evidence:[{...original,uri:canonical+suffix}]};
  assert.equal((await f.rpc('website_seo','complete_task',bad)).error,true);
 }
 const duplicate={...b,completion_evidence:[original,{...original,uri:canonical+'?usp=sharing'}]};
 assert.equal((await f.rpc('website_seo','complete_task',duplicate)).error,true);
 const flagged={...b,output_location:canonical+'?usp=drivesdk',completion_evidence:[{...original,uri:canonical+'?usp=sharing'}]};
 const result=await f.rpc('website_seo','complete_task',flagged);
 assert.equal(result.execution_status,'completed');assert.equal(result.output_location,canonical);assert.equal(result.completion_evidence[0].uri,canonical);
 const event=f.receipt(a.id).event_id;
 assert.equal((await f.rpc('website_seo','complete_task',b)).execution_status,'completed');assert.equal(f.receipt(a.id).event_id,event);
});

test('automatic admission stays off by default; every freshly approved department claims without manual allowance when enabled',async()=>{
 const f=init();f.enable();const assignments={};let i=0;
 for(const [r,topic] of Object.entries(all))assignments[r]=await f.create(r,topic,now-999+i++*61,'approved',false);
 assert.equal((await admit(f.db,now)).admitted,0);
 assert.equal(f.sqlite.prepare('SELECT count(*) n FROM cloud_coo_live_pilot_allowlist').get().n,0);
 f.env.COO_AUTO_ADMISSION_ENABLED='true';
 for(const r of Object.keys(all)){
  const {task}=await f.rpc(r,'claim_next_task');assert.equal(task.task_id,assignments[r].id);
  const allowance=f.sqlite.prepare('SELECT * FROM cloud_coo_live_pilot_allowlist WHERE id=?').get(task.task_id);
  assert.equal(allowance.revision,assignments[r].revision);
  await f.rpc(r,'acknowledge_task',{idempotency_key:task.idempotency_key});
  assert.equal((await f.rpc(r,'complete_task',f.finish(task.idempotency_key))).execution_status,'completed');
 }
 assert.equal(f.sqlite.prepare('SELECT count(*) n FROM cloud_coo_live_pilot_allowlist').get().n,9);
 assert.equal(f.sqlite.prepare('SELECT count(*) n FROM cloud_coo_events').get().n,36);
});
test('automatic admission denies pending, denied, stale and revoked approvals or legacy receipts',async()=>{
 const f=init();f.enable();f.env.COO_AUTO_ADMISSION_ENABLED='true';
 const old=await f.create('amazon_kdp',all.amazon_kdp,now-1400,'approved',false);
 await f.create('audience',all.audience,now-2,null,false);
 await f.create('website_seo',all.website_seo,now-2,'rejected',false);
 const canceled=await f.create('music_theory',all.music_theory,now-2,'approved',false);
 f.sqlite.prepare('INSERT INTO cloud_coo_revocations VALUES(?,?,?)').run(canceled.id,'Canceled',now);
 const legacy=await f.create('quality_control',all.quality_control,now-2,'approved',false);
 f.sqlite.prepare("INSERT INTO os_coo_dispatch_receipts VALUES(?,?,2,'completed',1,?)").run(legacy.id,legacy.revision,now);
 for(const r of ['amazon_kdp','audience','website_seo','music_theory','quality_control'])assert.equal((await f.rpc(r,'claim_next_task')).task,null);
 assert.equal(f.sqlite.prepare('SELECT count(*) n FROM cloud_coo_tasks').get().n,0);
 assert.equal(f.sqlite.prepare('SELECT count(*) n FROM cloud_coo_live_pilot_allowlist').get().n,0);
});
test('stop prevents new allowance; new epoch blocks previous offered task and cannot replay',async()=>{
 const f=init();f.enable();f.env.COO_AUTO_ADMISSION_ENABLED='true';
 const prior=await f.create('website_seo',all.website_seo,now-10,'approved',false);
 assert.equal((await admit(f.db,now,null,true)).admitted,1);
 f.sqlite.exec('UPDATE cloud_coo_control SET enabled=0');
 assert.equal((await f.rpc('website_seo','claim_next_task')).task,null);
 f.sqlite.prepare('UPDATE cloud_coo_control SET enabled=1,fresh_after=?').run(now+1);
 assert.equal((await f.rpc('website_seo','claim_next_task',{},now+2)).task,null);
 assert.equal(f.receipt(prior.id).state,'blocked');
 assert.equal(JSON.parse(f.sqlite.prepare('SELECT error FROM cloud_coo_tasks WHERE id=?').get(prior.id).error).code,'superseded_epoch');
 const next=await f.create('website_seo','Public page: https://brua1.com/services',now+3,'approved',false);
 assert.equal((await f.rpc('website_seo','claim_next_task',{},now+5)).task.task_id,next.id);
});
test('automatic admission atomic rollback retains exact allowlist trigger when new receipt fails',async()=>{
 const f=init();f.enable();f.env.COO_AUTO_ADMISSION_ENABLED='true';
 const a=await f.create('website_seo',all.website_seo,now-2,'approved',false);
 f.sqlite.exec("CREATE TRIGGER inject_test_failure BEFORE INSERT ON cloud_coo_tasks BEGIN SELECT RAISE(ABORT,'Injected failure'); END;");
 assert.equal((await f.rpc('website_seo','claim_next_task')).error,true);
 assert.equal(f.sqlite.prepare('SELECT count(*) n FROM cloud_coo_live_pilot_allowlist').get().n,0);
 assert.equal(f.receipt(a.id),undefined);
 f.sqlite.exec('DROP TRIGGER inject_test_failure');
 assert.equal((await f.rpc('website_seo','claim_next_task')).task.task_id,a.id);
});
test('automatic parallel claims produce one allowlist and receipt; expiry does not requeue',async()=>{
 const f=init();f.enable();f.env.COO_AUTO_ADMISSION_ENABLED='true';
 const a=await f.create('music_production',all.music_production,now-2,'approved',false);
 const claims=await Promise.all([f.rpc('music_production','claim_next_task'),f.rpc('music_production','claim_next_task')]);
 assert.ok(claims.every(x=>x.task.task_id===a.id));
 assert.equal(f.receipt(a.id).event_id,2);
 assert.equal(f.sqlite.prepare('SELECT count(*) n FROM cloud_coo_live_pilot_allowlist').get().n,1);
 assert.equal((await f.rpc('music_production','claim_next_task',{},now+1801)).task,null);
 assert.equal(f.receipt(a.id).state,'blocked');
});
test('daily queue waits up to 26 hours for new approved work; execution lease is only 30 minutes from claim',async()=>{
 const f=init();f.enable();f.env.COO_AUTO_ADMISSION_ENABLED='true';f.env.COO_AUTO_QUEUE_WINDOW_SECONDS='93600';
 const a=await f.create('website_seo',all.website_seo,now-2,'approved',false);
 const claimTime=now+25*3600;
 const {task}=await f.rpc('website_seo','claim_next_task',{},claimTime);
 assert.equal(task.task_id,a.id);assert.equal(task.lease_until,claimTime+1800);
 const stored=f.sqlite.prepare('SELECT expires_at FROM cloud_coo_tasks WHERE id=?').get(a.id);
 assert.equal(stored.expires_at,now-1+93600);
 const ack=await f.rpc('website_seo','acknowledge_task',{idempotency_key:task.idempotency_key},claimTime+1200);
 assert.equal(ack.lease_until,claimTime+1800);
 const progress=await f.rpc('website_seo','report_progress',{idempotency_key:task.idempotency_key,progress_percent:85,message:'Local QA review'},claimTime+1500);
 assert.equal(progress.lease_until,claimTime+1800);
 assert.equal((await f.rpc('website_seo','complete_task',f.finish(task.idempotency_key),claimTime+1801)).error,true);
 assert.equal((await f.rpc('website_seo','claim_next_task',{},claimTime+1801)).task,null);
 assert.equal(f.receipt(a.id).state,'blocked');
});
test('daily queue cannot revive expired pilot allowlists, pending or old epoch records',async()=>{
 const f=init();f.enable();f.env.COO_AUTO_ADMISSION_ENABLED='true';f.env.COO_AUTO_QUEUE_WINDOW_SECONDS='93600';
 const old=await f.create('publishing',all.publishing,now-1200,'approved',false);
 const pilot=await f.create('website_seo',all.website_seo,now-2,'approved',true);
 const pending=await f.create('music_production',all.music_production,now-2,null,false);
 const denied=await f.create('amazon_kdp',all.amazon_kdp,now-2,'rejected',false);
 for(const r of ['publishing','website_seo','music_production','amazon_kdp'])assert.equal((await f.rpc(r,'claim_next_task',{},now+3600)).task,null);
 assert.equal(f.sqlite.prepare('SELECT count(*) n FROM cloud_coo_tasks').get().n,0);
 assert.equal(f.sqlite.prepare('SELECT expires_at FROM cloud_coo_live_pilot_allowlist WHERE id=?').get(pilot.id).expires_at,now-1+1800);
});
test('26-hour queued approval expires without executing and flag cannot raise legacy pilot time',async()=>{
 const f=init();f.enable();f.env.COO_AUTO_ADMISSION_ENABLED='true';f.env.COO_AUTO_QUEUE_WINDOW_SECONDS='93600';
 const a=await f.create('amazon_kdp',all.amazon_kdp,now-2,'approved',false);
 assert.equal((await f.rpc('amazon_kdp','claim_next_task',{},now+93601)).task,null);assert.equal(f.receipt(a.id),undefined);
 const g=init();g.enable();g.env.COO_AUTO_ADMISSION_ENABLED='false';g.env.COO_AUTO_QUEUE_WINDOW_SECONDS='93600';await g.create('website_seo',all.website_seo,now-2,'approved',true);
 assert.equal((await g.rpc('website_seo','claim_next_task',{},now+3600)).task,null);
});
test('daily queue activation does not change already admitted expiry or replay after stop and restart',async()=>{
 const f=init();f.enable();f.env.COO_AUTO_ADMISSION_ENABLED='true';
 const a=await f.create('website_seo',all.website_seo,now-2,'approved',false);
 await admit(f.db,now,null,true);
 f.env.COO_AUTO_QUEUE_WINDOW_SECONDS='93600';
 assert.equal((await f.rpc('website_seo','claim_next_task',{},now+3600)).task,null);
 assert.equal(f.receipt(a.id).state,'blocked');
 f.sqlite.prepare('UPDATE cloud_coo_control SET enabled=0').run();
 const b=await f.create('website_seo','Public page: https://brua1.com/services',now+3601,'approved',false);
 assert.equal((await f.rpc('website_seo','claim_next_task',{},now+3603)).task,null);
 f.sqlite.prepare('UPDATE cloud_coo_control SET enabled=1,fresh_after=?').run(now+3604);
 assert.equal((await f.rpc('website_seo','claim_next_task',{},now+3605)).task,null);
 assert.equal(f.receipt(b.id),undefined);
});
test('expired unclaimed tasks are revoked truthfully without receipts; no other department or prior epoch changed',async()=>{
 const f=init();f.enable();f.env.COO_AUTO_ADMISSION_ENABLED='true';f.env.COO_AUTO_QUEUE_WINDOW_SECONDS='93600';
 const prior=await f.create('music_production',all.music_production,now-1200,'approved',false);
 const a=await f.create('website_seo',all.website_seo,now-2,'approved',false);
 const b=await f.create('amazon_kdp',all.amazon_kdp,now-2,'approved',false);
 assert.equal((await f.rpc('website_seo','claim_next_task',{},now+93601)).task,null);
 assert.equal(f.receipt(a.id),undefined);
 const revs=f.sqlite.prepare('SELECT id,reason FROM cloud_coo_revocations').all();
 assert.equal(revs.length,1);assert.equal(revs[0].id,a.id);assert.match(revs[0].reason,/unclaimed/);
 assert.equal((await f.rpc('music_production','claim_next_task',{},now+93601)).task,null);
 assert.equal(f.sqlite.prepare('SELECT count(*) n FROM cloud_coo_revocations').get().n,1);
});
