import { DatabaseSync } from 'node:sqlite';import {test} from 'node:test';import assert from 'node:assert/strict';import {wakeSEO} from './cloud-coo-webhook.mjs';
const now=1797984000,id='coo-test',rev='a'.repeat(64);
function fixture({state='offered',event=1,department='website_seo_management',enabled=1,approved='approved',expires=now+500,revoked=false,allow=true}={}){
const sqlite=new DatabaseSync(':memory:');sqlite.exec(`CREATE TABLE cloud_coo_tasks(id TEXT PRIMARY KEY,revision,department,state,event_id,approved_at,expires_at);CREATE TABLE cloud_coo_live_pilot_allowlist(id,revision,expires_at);CREATE TABLE os_approval_decisions(id,revision,decision,decided_at);CREATE TABLE cloud_coo_control(singleton,enabled,fresh_after);CREATE TABLE cloud_coo_revocations(id);CREATE TABLE IF NOT EXISTS cloud_coo_webhook_outbox (
 task_id TEXT PRIMARY KEY REFERENCES cloud_coo_tasks(id),
 revision TEXT NOT NULL CHECK(length(revision)=64),
 attempted_at INTEGER NOT NULL,
 state TEXT NOT NULL CHECK(state IN('attempting','accepted','rejected','ambiguous')),
 status_code INTEGER,
 updated_at INTEGER NOT NULL
);`);
sqlite.prepare('INSERT INTO cloud_coo_tasks VALUES(?,?,?,?,?,?,?)').run(id,rev,department,state,event,now-2,expires);
sqlite.prepare('INSERT INTO os_approval_decisions VALUES(?,?,?,?)').run(id,rev,approved,now-2);
sqlite.prepare('INSERT INTO cloud_coo_control VALUES(1,?,?)').run(enabled,now-10);
if(allow)sqlite.prepare('INSERT INTO cloud_coo_live_pilot_allowlist VALUES(?,?,?)').run(id,rev,expires);
if(revoked)sqlite.prepare('INSERT INTO cloud_coo_revocations VALUES(?)').run(id);
const db={prepare(sql){const st=sqlite.prepare(sql);return{bind(...p){return {first:async()=>st.get(...p)??null,run:async()=>st.run(...p)}}}}};
return {env:{COO_SEO_WEBHOOK_ENABLED:'true',COO_STAGE_DB:db,COO_SEO_WEBHOOK_URL:'https://api2.cursor.sh/automations/webhook/test',COO_SEO_WEBHOOK_KEY:'test-key-never-real-12345',COO_SEO_WEBHOOK_HOST:'api2.cursor.sh'},sqlite}}
test('one accepted call and no replay',async()=>{let calls=0;const {env,sqlite}=fixture();const send=async(url,o)=>{calls++;assert.equal(url,env.COO_SEO_WEBHOOK_URL);assert.equal(o.headers.Authorization,'Bearer '+env.COO_SEO_WEBHOOK_KEY);assert.equal(o.redirect,'error');assert.equal(JSON.parse(o.body).task_id,id);return new Response('',{status:200})};const r=await Promise.all([wakeSEO(env,now,send),wakeSEO(env,now,send)]);assert.equal(calls,1);assert.deepEqual(r.map(x=>x.state).sort(),['accepted','no_task']);assert.equal(sqlite.prepare('SELECT state FROM cloud_coo_webhook_outbox').get().state,'accepted')})
for(const [label,opts] of Object.entries({disabled:{enabled:0},expired:{expires:now-1},nearexpiry:{expires:now+119},claimed:{state:'claimed',event:2},alreadycompleted:{state:'completed',event:4},wrongdept:{department:'music_theory_production'},denied:{approved:'denied'},revoked:{revoked:true},noallow:{allow:false}}))test('no send: '+label,async()=>{const {env,sqlite}=fixture(opts);assert.equal((await wakeSEO(env,now,async()=>{throw new Error('unexpected')})).state,'no_task');assert.equal(sqlite.prepare('SELECT count(*) AS n FROM cloud_coo_webhook_outbox').get().n,0)})
test('bad host rejected before send',async()=>{const {env}=fixture();env.COO_SEO_WEBHOOK_URL='https://malicious.example/automations/webhook/test';assert.equal((await wakeSEO(env,now,async()=>{throw Error('bad')})).state,'invalid_configuration')})
test('uncertain send not replayed',async()=>{const {env}=fixture();assert.equal((await wakeSEO(env,now,async()=>{throw Error('timeout')})).state,'ambiguous');assert.equal((await wakeSEO(env,now,async()=>{throw Error('should not send')})).state,'no_task')})
test('401 not replayed',async()=>{const {env}=fixture();assert.equal((await wakeSEO(env,now,async()=>new Response('',{status:401}))).state,'rejected');assert.equal((await wakeSEO(env,now,async()=>{throw Error('should not send')})).state,'no_task')})