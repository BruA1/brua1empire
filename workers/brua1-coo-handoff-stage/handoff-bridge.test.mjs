import {test} from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {readFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {authorizeGrant,claim,ack,submit,revokeGrant} from './handoff.mjs';
import {recordVerifiedFile} from './handoff-proof.mjs';
import {reconcileHandoffs} from './handoff-bridge.mjs';
const now=1798073000,src='sourcefileid123456789012345',out='productionfile1234567890123',enc=new TextEncoder(),digest=b=>createHash('sha256').update(b).digest('hex');
const owner={role:'owner',authenticated:true,id:'owner'},p={role:'coo_verifier',authenticated:true,id:'coo'},bot={department:'music_theory_production',worker:'theory',authenticated:true},qa={department:'quality_control_compliance',worker:'qa',authenticated:true};
function setup(){const s=new DatabaseSync(':memory:');s.exec('PRAGMA foreign_keys=ON;CREATE TABLE cloud_coo_control(singleton INTEGER PRIMARY KEY,enabled INTEGER,fresh_after INTEGER);INSERT INTO cloud_coo_control VALUES(1,1,1798072000);');s.exec(readFileSync(new URL('./handoff-schema.sql',import.meta.url),'utf8'));
 const db={prepare(sql){return{bind(...a){return{async first(){return s.prepare(sql).get(...a)??null},async all(){return{results:s.prepare(sql).all(...a)}},async run(){return{success:true,meta:{changes:Number(s.prepare(sql).run(...a).changes)}}},_run(){return s.prepare(sql).run(...a)}}}}},async batch(stmts){s.exec('BEGIN');try{const r=stmts.map(x=>({success:true,meta:{changes:Number(x._run().changes)}}));s.exec('COMMIT');return r}catch(e){s.exec('ROLLBACK');throw e}}};
 return {s,db};}
const read=(bytes,mimeType='text/plain')=>async fileId=>({fileId,bytes,mimeType,private:true});
test('trusted bridge performs typed intake only after proof and independently finalizes submitted result',async()=>{
 const f=setup(),b=enc.encode('Writer manifest'),h=digest(b);await authorizeGrant(f.db,owner,{id:'grant-001',dailyLimit:3,expiresAt:now+259200},now);
 f.s.prepare("INSERT INTO coo_handoff_intake_inbox(id,grant_id,writer,source_task,file_id,sha256,received_at,verifier) VALUES('inbox-1','grant-001','theory','writer-001',?,?,?,'bridge')").run(src,h,now);
 assert.equal((await reconcileHandoffs(f.db,now)).accepted,0);assert.equal(await claim(f.db,bot,now),null);
 await recordVerifiedFile(f.db,p,src,read(b),now);assert.equal((await reconcileHandoffs(f.db,now)).accepted,1);
 const t=await claim(f.db,bot,now);await ack(f.db,bot,t.id,now);
 const output=enc.encode(JSON.stringify({jobId:t.id,packageId:t.packageId,stage:t.stage,inputFile:t.inputFile,inputSha:t.inputSha,verdict:null,report:'Private readiness report verified against the source.'}));
 await submit(f.db,bot,{id:t.id,file:out,sha:digest(output)},now);
 assert.equal((await reconcileHandoffs(f.db,now)).verified,0);assert.equal(await claim(f.db,qa,now),null);
 await recordVerifiedFile(f.db,p,out,read(output,'application/json'),now+1801);
 assert.equal((await reconcileHandoffs(f.db,now+1801)).verified,1);assert.equal((await claim(f.db,qa,now+1802)).inputSha,digest(output));
 assert.equal((await reconcileHandoffs(f.db,now+1803)).verified,0);
});
test('revoked grant cannot admit a connector inbox row even with exact independently verified bytes',async()=>{
 const f=setup(),b=enc.encode('Writer manifest'),h=digest(b);await authorizeGrant(f.db,owner,{id:'grant-001',dailyLimit:3,expiresAt:now+259200},now);
 f.s.prepare("INSERT INTO coo_handoff_intake_inbox(id,grant_id,writer,source_task,file_id,sha256,received_at,verifier) VALUES('inbox-1','grant-001','theory','writer-001',?,?,?,'bridge')").run(src,h,now);
 await recordVerifiedFile(f.db,p,src,read(b),now);await revokeGrant(f.db,owner,'grant-001',now+1);assert.equal((await reconcileHandoffs(f.db,now+2)).held,1);assert.equal(await claim(f.db,bot,now+2),null);
});
