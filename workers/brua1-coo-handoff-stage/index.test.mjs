import {test} from 'node:test';
import assert from 'node:assert/strict';
import {route,qaBinding} from './index.mjs';
test('isolated stage only; rejects production binding reuse and primary route',async()=>{
 const raw={prepare(){throw Error('not queried')},batch(){throw Error('not queried')}};
 const req=new Request('https://stage.example.test/mcp');
 assert.equal((await route(req,{})).status,404);
 assert.equal((await route(req,{HANDOFF_ISOLATED_QA:'true',HANDOFF_QA_DB:raw,COMMAND_DB:raw})).status,404);
 assert.equal((await route(req,{HANDOFF_ISOLATED_QA:'true',HANDOFF_QA_DB:raw})).status,404);
});
test('QA namespace maps fixed table names only, bound values untouched',()=>{
 let seen;const raw={prepare(sql){seen=sql;return{bind(x){return x}}},batch(){}};const db=qaBinding(raw);
 assert.equal(db.prepare('SELECT * FROM coo_handoff_jobs JOIN cloud_coo_control WHERE id=?').bind('coo_handoff_jobs'),'coo_handoff_jobs');
 assert.equal(seen,'SELECT * FROM coohandoff23_coo_handoff_jobs JOIN coohandoff23_cloud_coo_control WHERE id=?');
});
