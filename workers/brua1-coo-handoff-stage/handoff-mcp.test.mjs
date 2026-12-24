import {test} from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {readFileSync} from 'node:fs';
import {createHash,generateKeyPairSync,sign} from 'node:crypto';
import {handoffMcp} from './handoff-mcp.mjs';
import {authorizeGrant,intake,verifySubmitted} from './handoff.mjs';
const now=1798073000, origin='https://stage.example.test',issuer='https://test-owner.cloudflareaccess.com',aud='a'.repeat(64);
const {privateKey,publicKey}=generateKeyPairSync('rsa',{modulusLength:2048});
const jwk={...publicKey.export({format:'jwk'}),kid:'test',alg:'RS256'};
const roles=['daily_affirmations','music_production','quality_control','music_theory','publishing','digital_asset','amazon_kdp','audience','website_seo'];
const clients=Object.fromEntries(roles.map((r,i)=>[r,'client-id-'+i]));
const tokens=Object.fromEntries(roles.map((r,i)=>[r,String(i).repeat(64)]));
const hashes=Object.fromEntries(Object.entries(tokens).map(([r,t])=>[r,createHash('sha256').update(t).digest('hex')]));
const b64=x=>Buffer.from(JSON.stringify(x)).toString('base64url');
function jwt(role){const u=b64({alg:'RS256',kid:'test'})+'.'+b64({iss:issuer,aud:[aud],common_name:clients[role],type:'app',iat:now-2,exp:now+10000});return u+'.'+sign('RSA-SHA256',Buffer.from(u),privateKey).toString('base64url')}
const src='sourcefileid123456789012345',prod='productionfile1234567890123';
const hash=c=>c.repeat(64);
function fixture(){
 const s=new DatabaseSync(':memory:');s.exec('PRAGMA foreign_keys=ON;CREATE TABLE cloud_coo_control(singleton INTEGER PRIMARY KEY,enabled INTEGER,fresh_after INTEGER);INSERT INTO cloud_coo_control VALUES(1,1,1798072000);CREATE TABLE cloud_coo_tasks(id TEXT PRIMARY KEY,department TEXT,state TEXT,expires_at INTEGER,updated_at INTEGER);');
 for(const n of ['handoff-schema.sql','handoff-concurrency.sql'])s.exec(readFileSync(new URL(n,import.meta.url),'utf8'));
 const db={prepare(sql){return{bind(...a){return{async first(){return s.prepare(sql).get(...a)??null},async all(){return{results:s.prepare(sql).all(...a)}},async run(){return{success:true,meta:{changes:Number(s.prepare(sql).run(...a).changes)}}},_run(){return s.prepare(sql).run(...a)}}}}},async batch(stmts){s.exec('BEGIN');try{const r=stmts.map(x=>({success:true,meta:{changes:Number(x._run().changes)}}));s.exec('COMMIT');return r}catch(e){s.exec('ROLLBACK');throw e}}};
 const env={COO_STAGE_DB:db,COO_STAGE_ORIGIN:origin,COO_HANDOFF_STAGE_ENABLED:'true',COO_ACCESS_REQUIRED:'true',COO_ACCESS_ISSUER:issuer,COO_ACCESS_AUDIENCE:aud,COO_ACCESS_CLIENT_IDS:JSON.stringify(clients),COO_BOT_HASHES:JSON.stringify(hashes)};
 async function rpc(role,name,a={},opt={}){const req=new Request(origin+(opt.path??'/handoff-stage/mcp'),{method:'POST',headers:{Authorization:'Bearer '+(opt.token??tokens[role]),'Cf-Access-Jwt-Assertion':opt.jwt??jwt(role),'Content-Type':'application/json','MCP-Protocol-Version':'2025-11-25'},body:JSON.stringify({jsonrpc:'2.0',id:1,method:'tools/call',params:{name,arguments:a}})});const r=await handoffMcp(req,env,{now:opt.now??now,loadKeys:async()=>[jwk]});const json=await r.json();return r.status===200?json.result.isError?{error:true}:JSON.parse(json.result.content[0].text):{http:r.status}}
 async function start(){await authorizeGrant(db,{role:'owner',authenticated:true,id:'owner'},{id:'grant-001',dailyLimit:9,expiresAt:now+259200},now);return intake(db,{role:'coo_intake',authenticated:true,id:'coo'},{grantId:'grant-001',writer:'theory',sourceTask:'writer-001',file:src,sha:hash('a')},async file=>({fileId:file,sha256:hash('a'),private:true,textOnly:true}),now)}
 return {s,db,rpc,start,env};
}
test('protected stage uses existing nine scoped identities, private submit does not fabricate completion',async()=>{
 const f=fixture();await f.start();
 assert.deepEqual(await f.rpc('music_theory','claim_next_task',{}, {jwt:jwt('music_production')}),{http:403});
 assert.deepEqual(await f.rpc('music_theory','claim_next_task',{}, {path:'/mcp'}),{http:404});
 assert.deepEqual(await f.rpc('daily_affirmations','claim_next_task'),{error:true});
 const {task:t}=await f.rpc('music_theory','claim_next_task');assert.equal(t.approval_status,'standing_grant');assert.equal(t.required_inputs.input_sha256,hash('a'));
 const k={idempotency_key:t.idempotency_key};
 assert.deepEqual(await f.rpc('quality_control','acknowledge_task',k),{error:true});
 assert.equal((await f.rpc('music_theory','acknowledge_task',k)).execution_status,'acknowledged');
 const url='https://drive.google.com/file/d/'+prod+'/view',args={...k,output_location:url,completion_evidence:[{evidence_type:'private_json_manifest',uri:url,sha256:hash('b')}]};
 assert.equal((await f.rpc('music_theory','complete_task',args)).execution_status,'awaiting_verification');
 assert.equal((await f.rpc('quality_control','claim_next_task')).task,null);
 const verifier=async(fileId)=>({fileId,sha256:hash('b'),private:true,textOnly:true,manifest:{...t.required_inputs.result_manifest,verdict:null}});
 await verifySubmitted(f.db,{role:'coo_verifier',authenticated:true},t.task_id,verifier,now+1801);
 assert.equal((await f.rpc('quality_control','claim_next_task',{}, {now:now+1802})).task.required_inputs.input_sha256,hash('b'));
});
test('existing pilot takes precedence; SQL guards cross-ledger claims in both directions',async()=>{
 const f=fixture();await f.start();
 f.s.prepare("INSERT INTO cloud_coo_tasks VALUES('old','music_theory_production','offered',?,?)").run(now+100,now);
 assert.equal((await f.rpc('music_theory','claim_next_task')).task,null);
 assert.throws(()=>f.s.prepare("UPDATE coo_handoff_jobs SET state='claimed',worker='bad',lease_until=?,event_no=event_no+1,updated_at=?").run(now+1800,now),/takes precedence/);
 f.s.exec("UPDATE cloud_coo_tasks SET state='completed'");
 const {task}=await f.rpc('music_theory','claim_next_task');assert.ok(task);
 assert.throws(()=>f.s.prepare("UPDATE cloud_coo_tasks SET state='claimed',updated_at=?").run(now+1),/handoff active/);
 f.env.COO_HANDOFF_STAGE_ENABLED='false';assert.deepEqual(await f.rpc('music_theory','claim_next_task'),{http:404});
});
