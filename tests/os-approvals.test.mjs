import test from 'node:test';
import assert from 'node:assert/strict';
import {approvals} from '../workers/brua1-owner-admin/approvals.mjs';
const origin='https://admin.brua1.com';
const request=(body,site=origin)=>new Request(origin+'/api/approvals',{method:'POST',headers:{Origin:site,'Content-Type':'application/json'},body:JSON.stringify(body)});
test('missing storage fails closed',async()=>assert.equal((await approvals(request({}),{},origin)).status,503));
test('wrong origin rejected before database access',async()=>assert.equal((await approvals(request({},'https://example.org'),{COMMAND_DB:{},OS_COMMANDS_ENABLED:'true'},origin)).status,403));
test('invalid decision rejected',async()=>assert.equal((await approvals(request({id:'central-brain',revision:'v1',decision:'execute'}),{COMMAND_DB:{},OS_COMMANDS_ENABLED:'true'},origin)).status,400));
test('oversized request rejected',async()=>assert.equal((await approvals(request({value:'x'.repeat(5000)}),{COMMAND_DB:{},OS_COMMANDS_ENABLED:'true'},origin)).status,413));

import {DatabaseSync} from 'node:sqlite';
import {readFileSync} from 'node:fs';
const schema=readFileSync(new URL('../workers/brua1-owner-admin/approval-schema.sql',import.meta.url),'utf8');
function storage(t){
 const db=new DatabaseSync(':memory:');t.after(()=>db.close());db.exec('PRAGMA foreign_keys=ON');db.exec(schema);db.exec(schema);
 const binding={prepare(sql){const s=db.prepare(sql);const make=(args=[])=>({bind:(...a)=>make(a),all:async()=>({results:s.all(...args)}),first:async()=>s.get(...args),run:async()=>s.run(...args)});return make();}};
 return {db,env:{OS_COMMANDS_ENABLED:'true',COMMAND_DB:binding}};
}
test('approval migration is additive, idempotent, exact-revision and immutable',async t=>{
 const {db,env}=storage(t),get=()=>approvals(new Request(origin+'/api/approvals'),env,origin),post=(body)=>approvals(request(body),env,origin);
 assert.equal((await get()).data.approvals.length,4);
 const decision={id:'central-brain',revision:'v1',decision:'approved'};
 const first=await post(decision);assert.equal(first.status,200);assert.equal(first.data.decision,'approved');
 assert.deepEqual(await post(decision),first);
 assert.equal((await post({...decision,decision:'rejected'})).status,409);
 assert.equal((await post({...decision,revision:'v2'})).status,404);
 assert.equal((await post({...decision,id:'unknown'})).status,404);
 assert.equal((await get()).data.approvals.find(x=>x.id===decision.id).decision,'approved');
 assert.equal(db.prepare('SELECT count(*) AS n FROM os_approval_decisions').get().n,1);
 assert.throws(()=>db.exec("UPDATE os_approval_decisions SET decision='rejected'"));
 assert.throws(()=>db.exec("DELETE FROM os_approval_decisions"));
 assert.throws(()=>db.exec("UPDATE os_approval_requests SET scope='different'"));
 db.exec(schema);assert.equal((await get()).data.approvals.length,4);assert.deepEqual(await post(decision),first);
});
test('approval storage requires isolated enabled command database',async t=>{
 const {env}=storage(t),r=request({id:'central-brain',revision:'v1',decision:'approved'});
 assert.equal((await approvals(r,{...env,OS_COMMANDS_ENABLED:'false'},origin)).status,503);
 assert.equal((await approvals(r,{...env,NETWORK_DB:env.COMMAND_DB},origin)).status,503);
 assert.equal((await approvals(new Request(origin+'/api/approvals',{headers:{'Sec-Fetch-Site':'cross-site'}}),env,origin)).status,403);
});

test('outstanding approvals cannot be hidden behind completed history and totals are global',async t=>{
 const {db,env}=storage(t);
 const insert=db.prepare('INSERT INTO os_approval_requests(id,revision,title,scope,created_at) VALUES(?,?,?,?,?)');
 const decide=db.prepare('INSERT INTO os_approval_decisions(id,revision,decision,decided_at) VALUES(?,?,?,?)');
 insert.run('old-pending','v1','Old pending','Review',1);
 for(let i=0;i<105;i++){const id='recent-'+i;insert.run(id,'v1','Recent','Review',100+i);decide.run(id,'v1','approved',100+i);}
 const r=await approvals(new Request(origin+'/api/approvals'),env,origin);
 assert.equal(r.status,200);assert.equal(r.data.pendingTotal,5);assert.equal(r.data.total,110);assert.equal(r.data.approvals.length,100);
 assert.ok(r.data.approvals.slice(0,5).every(a=>!a.decision));assert.ok(r.data.approvals.some(a=>a.id==='old-pending'));assert.equal(r.data.approvals[0].pendingTotal,undefined);
});
