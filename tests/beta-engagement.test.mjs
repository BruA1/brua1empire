import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {readFileSync} from 'node:fs';
import {soundlabBetaAdmin} from '../workers/brua1-owner-admin/soundlab-beta-admin.mjs';
import {betaActivityRoute,recordBetaSave} from '../workers/brua1-owner-admin/beta-activity.mjs';
test('beta engagement is private, deduplicated and scoped to approved testers; bug inbox paginates',async t=>{
 const db=new DatabaseSync(':memory:');t.after(()=>db.close());
 db.exec("CREATE TABLE network_members(id TEXT PRIMARY KEY,display_name TEXT,status TEXT);CREATE TABLE network_password_accounts(member_id TEXT,email TEXT,verified_at INTEGER);CREATE TABLE network_sessions(member_id TEXT,expires_at INTEGER);CREATE TABLE soundlab_beta_admissions(member_id TEXT PRIMARY KEY,source TEXT,approved_at INTEGER);CREATE TABLE soundlab_beta_requests(member_id TEXT,requested_at INTEGER);CREATE TABLE soundlab_bug_reports(id TEXT,member_id TEXT,created_at INTEGER,workspace TEXT,severity TEXT,doing TEXT,problem TEXT,expected TEXT,version TEXT,status TEXT,coo_note TEXT);"+readFileSync(new URL('../workers/brua1-owner-admin/beta-activity.sql',import.meta.url),'utf8'));
 for(const id of ['owner','tester','other']){db.prepare("INSERT INTO network_members VALUES(?,?,'ACTIVE')").run(id,id);db.prepare('INSERT INTO network_password_accounts VALUES(?,?,1)').run(id,id+'@example.invalid');db.prepare('INSERT INTO network_sessions VALUES(?,?)').run(id,43200+1000);}
 db.exec("INSERT INTO soundlab_beta_admissions VALUES('owner','owner',1),('tester','existing',1);INSERT INTO soundlab_bug_reports VALUES('issue-1','tester',1050,'mixer','high','play','<script>test</script>','expected','v1','NEW','');");
 const DB={prepare(sql){return {bind(...v){return {first:async()=>db.prepare(sql).get(...v),all:async()=>({results:db.prepare(sql).all(...v)}),run:async()=>({meta:db.prepare(sql).run(...v)})}}}}};
 const activity=(kind,time,origin='https://brua1.com')=>betaActivityRoute(new Request('https://brua1.com/soundlab/api/beta-activity',{method:'POST',headers:{Origin:origin,'X-BruA1-Beta-Activity':kind}}),DB,'tester',time);
 assert.equal((await activity('active',1000,'https://evil.invalid')).status,403);
 assert.equal((await activity('visit',1000)).status,204);
 await activity('active',1030);await activity('active',1031);await activity('active',1060);
 await recordBetaSave(DB,'tester',1070);
 const env={NETWORK_DB:DB},root='https://admin.brua1.com/api/soundlab-beta';
 const result=await soundlabBetaAdmin(new Request(root),env,'https://admin.brua1.com',1100);
 assert.equal(result.status,200);assert.equal(result.data.members.length,2);
 assert.equal(result.data.members.find(x=>x.id==='owner').engagement,undefined);
 assert.deepEqual(result.data.members.find(x=>x.id==='tester').engagement,{lastSignInAt:1000,lastOpenedAt:1000,lastInteractionAt:1060,lastProjectSavedAt:1070,sessionActiveSeconds:60,sessionStartedAt:1000,feedbackCount:1,lastFeedbackAt:1050});
 assert.equal(result.data.members.find(x=>x.id==='other'),undefined);
 const inbox=await soundlabBetaAdmin(new Request(root+'?view=bugs'),env,'https://admin.brua1.com');assert.equal(inbox.status,200);assert.equal(inbox.data.total,1);assert.equal(inbox.data.reports[0].problem,'<script>test</script>');
 assert.equal((await soundlabBetaAdmin(new Request(root+'?view=bugs&page=0'),env,'https://admin.brua1.com')).status,400);
 assert.equal((await soundlabBetaAdmin(new Request(root+'?view=bugs',{headers:{'Sec-Fetch-Site':'cross-site'}}),env,'https://admin.brua1.com')).status,403);
 await activity('visit',2000);assert.equal(db.prepare('SELECT session_active_seconds FROM soundlab_beta_activity WHERE member_id=?').get('tester').session_active_seconds,0);
});
