import {test} from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {readFileSync} from 'node:fs';
import {authorizeGrant,revokeGrant,intake,claim,ack,complete,sweepHandoffs} from './handoff.mjs';
const now=1798073000;
const owner={role:'owner',authenticated:true,id:'owner-session'};
const coo={role:'coo_intake',authenticated:true,id:'coo-source-verifier'};
const p=department=>({department,worker:'cloud-'+department,authenticated:true});
const src='sourcefileid123456789012345',prod='productionfile1234567890123',qa='qareportfile123456789012345',pub='previewfile123456789012345';
const hash=c=>c.repeat(64);
const evidence={[src]:hash('a'),[prod]:hash('b'),[qa]:hash('c'),[pub]:hash('d')};
const verify=async file=>({fileId:file,sha256:evidence[file],private:true,textOnly:true});
function setup(){
 const s=new DatabaseSync(':memory:');s.exec('PRAGMA foreign_keys=ON;CREATE TABLE cloud_coo_control(singleton INTEGER PRIMARY KEY,enabled INTEGER,fresh_after INTEGER);INSERT INTO cloud_coo_control VALUES(1,1,1798072000);');
 s.exec(readFileSync(new URL('./handoff-schema.sql',import.meta.url),'utf8'));
 const db={prepare(sql){return{bind(...args){return{async first(){return s.prepare(sql).get(...args)??null},async run(){const r=s.prepare(sql).run(...args);return{success:true,meta:{changes:Number(r.changes)}}},_run(){return s.prepare(sql).run(...args)}}}}},async batch(stmts){s.exec('BEGIN');try{const r=stmts.map(x=>({success:true,meta:{changes:Number(x._run().changes)}}));s.exec('COMMIT');return r}catch(e){s.exec('ROLLBACK');throw e}}};
 return {s,db,async grant(limit=9,expires=now+259200){return authorizeGrant(db,owner,{id:'grant-001',dailyLimit:limit,expiresAt:expires},now)},async intake(writer='theory',sourceTask='writer-001',t=now){return intake(db,coo,{grantId:'grant-001',writer,sourceTask,file:src,sha:hash('a')},verify,t)}};
}
function outputVerifier(f,id,verdict=null){
 const r=f.s.prepare('SELECT * FROM coo_handoff_jobs WHERE id=?').get(id);
 return async file=>({...await verify(file),manifest:{jobId:id,packageId:r.package_id,stage:r.stage,inputFile:r.input_file,inputSha:r.input_sha,verdict}});
}
const departments={theory:'music_theory_production',creative:'music_production_content',amazon:'amazon_kdp_affiliate'};
test('three writer pathways automatically route verified package to separately authenticated production, QA and preview and keep immutable receipts',async()=>{
 const f=setup();await f.grant();
 for(const [writer,dept] of Object.entries(departments)){
  const x=await f.intake(writer);assert.equal((await f.intake(writer)).duplicate,true);
  const t=await claim(f.db,p(dept),now+1);assert.equal(t.packageId,x.id);assert.equal(t.authority,'standing_grant');assert.match(t.scope,/No rendering/);assert.equal(t.inputSha,hash('a'));
  assert.equal((await claim(f.db,p(dept),now+2)).id,t.id);
  await ack(f.db,p(dept),t.id,now+3);
  const d=await complete(f.db,p(dept),{id:t.id,file:prod,sha:hash('b')},outputVerifier(f,t.id),now+4);assert.ok(d.next);
  const q=await claim(f.db,p('quality_control_compliance'),now+5);assert.equal(q.inputSha,hash('b'));assert.equal(q.sourceSha,hash('a'));
  await ack(f.db,p('quality_control_compliance'),q.id,now+6);
  await complete(f.db,p('quality_control_compliance'),{id:q.id,file:qa,sha:hash('c'),verdict:'PASS'},outputVerifier(f,q.id,'PASS'),now+7);
  const v=await claim(f.db,p('publishing_scheduling'),now+8);assert.equal(v.inputSha,hash('c'));assert.match(v.scope,/not a booking/);
  await ack(f.db,p('publishing_scheduling'),v.id,now+9);
  assert.equal((await complete(f.db,p('publishing_scheduling'),{id:v.id,file:pub,sha:hash('d')},outputVerifier(f,v.id),now+10)).next,null);
 }
 assert.equal(f.s.prepare('SELECT count(*) n FROM coo_handoff_events').get().n,36);
 assert.equal(f.s.prepare('SELECT count(*) n FROM coo_handoff_jobs WHERE state=\'completed\'').get().n,9);
});
test('owner role and explicit authentication required; max 72 hours and quota enforced',async()=>{
 const f=setup();await assert.rejects(()=>authorizeGrant(f.db,coo,{id:'grant-001',dailyLimit:1,expiresAt:now+100},now));
 await assert.rejects(()=>f.grant(13));await assert.rejects(()=>f.grant(1,now+259201));await f.grant(1);
 await f.intake();await assert.rejects(()=>f.intake('creative','different-source'));
 assert.equal(f.s.prepare('SELECT count(*) n FROM coo_handoff_packages').get().n,1);
});
test('intake denies unverified or exposed source, wrong checksum or untrusted principal',async()=>{
 const f=setup();await f.grant();const a={grantId:'grant-001',writer:'theory',sourceTask:'writer-001',file:src,sha:hash('a')};
 await assert.rejects(()=>intake(f.db,{role:'coo_intake',authenticated:false,id:'caller'},a,verify,now));
 await assert.rejects(()=>intake(f.db,coo,a,async x=>({...await verify(x),private:false}),now));
 await assert.rejects(()=>intake(f.db,coo,a,async x=>({...await verify(x),sha256:hash('e')}),now));
 await assert.rejects(()=>intake(f.db,coo,a,async x=>({...await verify(x),textOnly:false}),now));
 assert.equal(f.s.prepare('SELECT count(*) n FROM coo_handoff_packages').get().n,0);
});
test('only receiving worker may ACK/complete; no completion without ACK; duplicate completion does not create another QA',async()=>{
 const f=setup();await f.grant();await f.intake();const m=p(departments.theory),other=p('quality_control_compliance');
 assert.equal(await claim(f.db,other,now),null);const t=await claim(f.db,m,now);
 await assert.rejects(()=>ack(f.db,other,t.id,now));await assert.rejects(()=>complete(f.db,m,{id:t.id,file:prod,sha:hash('b')},outputVerifier(f,t.id),now));
 await ack(f.db,m,t.id,now);await assert.rejects(()=>complete(f.db,other,{id:t.id,file:prod,sha:hash('b')},outputVerifier(f,t.id),now));
 await assert.rejects(()=>complete(f.db,m,{id:t.id,file:src,sha:hash('a')},outputVerifier(f,t.id),now));
 await complete(f.db,m,{id:t.id,file:prod,sha:hash('b')},outputVerifier(f,t.id),now);
 assert.equal((await complete(f.db,m,{id:t.id,file:prod,sha:hash('b')},outputVerifier(f,t.id),now)).duplicate,true);
 assert.equal(f.s.prepare("SELECT count(*) n FROM coo_handoff_jobs WHERE stage='qa'").get().n,1);
});
test('QA failure never advances to publishing',async()=>{
 for(const verdict of ['NEEDS_FIXES','BLOCKED']){
 const f=setup();await f.grant();await f.intake();const m=p(departments.theory),q=p('quality_control_compliance');
 const t=await claim(f.db,m,now);await ack(f.db,m,t.id,now);await complete(f.db,m,{id:t.id,file:prod,sha:hash('b')},outputVerifier(f,t.id),now);
 const v=await claim(f.db,q,now);await ack(f.db,q,v.id,now);
 await assert.rejects(()=>complete(f.db,q,{id:v.id,file:qa,sha:hash('c'),verdict:'RELEASED'},outputVerifier(f,v.id,'RELEASED'),now));
 await complete(f.db,q,{id:v.id,file:qa,sha:hash('c'),verdict},outputVerifier(f,v.id,verdict),now);
 assert.equal(await claim(f.db,p('publishing_scheduling'),now),null);
 }
});
test('expired lease or revoked grant blocks further work, preserving audit trail',async()=>{
 const f=setup();await f.grant();await f.intake();const m=p(departments.theory);
 const t=await claim(f.db,m,now);await assert.rejects(()=>ack(f.db,m,t.id,now+1801));await sweepHandoffs(f.db,now+1801);
 assert.equal(f.s.prepare('SELECT state FROM coo_handoff_jobs WHERE id=?').get(t.id).state,'blocked');
 await f.intake('creative','another');
 const c=await claim(f.db,p(departments.creative),now);await ack(f.db,p(departments.creative),c.id,now);
 await revokeGrant(f.db,owner,'grant-001',now+1);
 await assert.rejects(()=>complete(f.db,p(departments.creative),{id:c.id,file:prod,sha:hash('b')},outputVerifier(f,c.id),now+2));
 await sweepHandoffs(f.db,now+2);assert.equal(f.s.prepare('SELECT state FROM coo_handoff_jobs WHERE id=?').get(c.id).state,'blocked');
});
test('global stop prevents intake, claim and completion, no approval ledger created',async()=>{
 const f=setup();await f.grant();await f.intake();const m=p(departments.theory);const t=await claim(f.db,m,now);await ack(f.db,m,t.id,now);
 f.s.exec('UPDATE cloud_coo_control SET enabled=0');
 await assert.rejects(()=>f.intake('creative'));
 assert.equal(await claim(f.db,p('quality_control_compliance'),now),null);
 await assert.rejects(()=>complete(f.db,m,{id:t.id,file:prod,sha:hash('b')},outputVerifier(f,t.id),now));
 assert.equal(f.s.prepare("SELECT count(*) n FROM sqlite_master WHERE name='os_approval_decisions'").get().n,0);
});
test('exact result manifest rejects incorrect input, task identity and fabricated QA verdict',async()=>{
 const f=setup();await f.grant();await f.intake();const m=p(departments.theory),q=p('quality_control_compliance');
 const t=await claim(f.db,m,now);await ack(f.db,m,t.id,now);const good=outputVerifier(f,t.id);
 await assert.rejects(()=>complete(f.db,m,{id:t.id,file:prod,sha:hash('b')},async file=>({...await good(file),manifest:{...(await good(file)).manifest,inputSha:hash('f')}}),now));
 await complete(f.db,m,{id:t.id,file:prod,sha:hash('b')},good,now);
 const v=await claim(f.db,q,now);await ack(f.db,q,v.id,now);
 await assert.rejects(()=>complete(f.db,q,{id:v.id,file:qa,sha:hash('c'),verdict:'PASS'},outputVerifier(f,v.id,'NEEDS_FIXES'),now));
 assert.equal(await claim(f.db,p('publishing_scheduling'),now),null);
});
test('new cloud epoch invalidates former standing grant even if engine is enabled again',async()=>{
 const f=setup();await f.grant();await f.intake();
 f.s.exec('UPDATE cloud_coo_control SET fresh_after=1798073001');
 assert.equal(await claim(f.db,p(departments.theory),now+2),null);
 await assert.rejects(()=>f.intake('creative','next',now+2));
 assert.equal(f.s.prepare('SELECT state FROM coo_handoff_jobs').get().state,'blocked');
});
test('no intake on expired grant and idempotent duplicate cannot change source file or grant',async()=>{
 const f=setup();await f.grant(9,now+10);await f.intake();await assert.rejects(()=>f.intake('creative','new',now+11));
 await assert.rejects(()=>intake(f.db,coo,{grantId:'grant-001',writer:'theory',sourceTask:'writer-001',file:'differentfile123456789012345',sha:hash('a')},async file=>({fileId:file,sha256:hash('a'),private:true,textOnly:true}),now));
});
test('bot submission has no QA until a separate authenticated verifier checks exact bytes after lease expiry',async()=>{
 const {submit,verifySubmitted}=await import('./handoff.mjs');const f=setup();await f.grant();await f.intake();const m=p(departments.theory),q=p('quality_control_compliance');
 const t=await claim(f.db,m,now);await ack(f.db,m,t.id,now);
 await assert.rejects(()=>submit(f.db,q,{id:t.id,file:prod,sha:hash('b')},now));
 assert.equal((await submit(f.db,m,{id:t.id,file:prod,sha:hash('b')},now)).state,'awaiting_verification');
 assert.equal((await submit(f.db,m,{id:t.id,file:prod,sha:hash('b')},now)).duplicate,true);
 assert.equal(await claim(f.db,q,now),null);
 await assert.rejects(()=>verifySubmitted(f.db,m,t.id,outputVerifier(f,t.id),now+1801));
 await sweepHandoffs(f.db,now+1801);
 assert.equal(f.s.prepare('SELECT state FROM coo_handoff_jobs WHERE id=?').get(t.id).state,'awaiting_verification');
 await verifySubmitted(f.db,{role:'coo_verifier',authenticated:true},t.id,outputVerifier(f,t.id),now+1802);
 assert.equal((await claim(f.db,q,now+1803)).inputSha,hash('b'));
});
