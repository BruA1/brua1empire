import test from "node:test";
import assert from "node:assert/strict";
import {DatabaseSync} from "node:sqlite";
import fs from "node:fs";
import {Script} from "node:vm";
import {ownerInbox,communityOperations,inboxRecipients} from "../workers/brua1-owner-admin/owner-inbox.mjs";
import {route} from "../workers/brua1-owner-admin/index.mjs";
import {dashboard} from "../workers/brua1-owner-admin/dashboard.mjs";
const O="https://admin.brua1.com", now=1800000000;
const adapter=db=>({
 prepare(s){return{sql:s,bind(...args){const p=db.prepare(s);return{all:async()=>({results:p.all(...args)}),first:async()=>p.get(...args)??null,run:async()=>({meta:p.run(...args)})}}}},
 batch:async stmts=>{db.exec("BEGIN");try{for(const stmt of stmts)db.exec(stmt.sql);db.exec("COMMIT");return stmts.map(()=>({success:true}));}catch(e){db.exec("ROLLBACK");throw e;}}
});
test("current recipients and retry-safe saved commands are isolated from the legacy runner",async()=>{
 const db=new DatabaseSync(":memory:");
 db.exec("CREATE TABLE os_commands(id TEXT); INSERT INTO os_commands VALUES ('legacy');");
 const env={COMMAND_DB:adapter(db),OS_COMMANDS_ENABLED:"true"}, id=crypto.randomUUID(),body={recipient:"bruno",action:"direct_command",instructions:"Check the dashboard",requestId:id};
 const call=(x,origin=O)=>ownerInbox(new Request(O+"/api/owner-inbox",{method:x?"POST":"GET",headers:x?{Origin:origin,"Content-Type":"application/json"}:{},...(x?{body:JSON.stringify(x)}:{})}),env,O,now);
 assert.deepEqual(Object.keys(inboxRecipients).slice(0,2),["bruno","worker_boss"]);
 assert.equal((await call({...body,recipient:"boss"})).status,400);
 assert.equal((await call({...body,recipient:"website_admin"})).status,400);
 assert.equal((await call(body,"https://other.example.invalid")).status,403);
 const schemaObjects=()=>db.prepare("SELECT name,sql FROM sqlite_master WHERE name IN (\'os_owner_inbox\',\'os_owner_inbox_created\') ORDER BY name").all();
 assert.equal((await call()).data.commands.length,0);assert.equal(schemaObjects().length,0);
 const v=await call(body),r=await call(body);
 const canonical=new DatabaseSync(":memory:");canonical.exec(fs.readFileSync("workers/brua1-owner-admin/owner-inbox-schema.sql","utf8"));
 assert.deepEqual(schemaObjects(),canonical.prepare("SELECT name,sql FROM sqlite_master WHERE name IN (\'os_owner_inbox\',\'os_owner_inbox_created\') ORDER BY name").all());canonical.close();
 assert.equal(v.status,202);assert.equal(v.data.delivery,"saved_only");assert.equal(v.data.id,r.data.id);
 assert.equal((await call({...body,instructions:"Different"})).status,409);
 assert.equal(db.prepare("SELECT count(*) n FROM os_commands").get().n,1);
 assert.equal((await call()).data.commands[0].result,null);
 assert.equal((await call()).data.commands[0].recipient,"bruno");db.close();
});
test("community summary reports a true zero only when a source is available",async()=>{
 const db=new DatabaseSync(":memory:");
 db.exec("CREATE TABLE network_chat_messages(hidden INTEGER,created_at INTEGER);CREATE TABLE network_reports(status TEXT,target_kind TEXT);INSERT INTO network_chat_messages VALUES(0,1799999999),(0,1799800000),(1,1799999999);");
 const r=await communityOperations(new Request(O+"/api/community-operations"),{NETWORK_DB:adapter(db)},now);
 assert.equal(r.status,200);assert.equal(r.data.metrics.chatLast24Hours,1);assert.equal(r.data.metrics.openChatReports,0);assert.equal(r.data.metrics.publicListings,null);db.close();
});
test("owner dashboard keeps provider snapshot design and serves valid browser JavaScript",()=>{
 const h=dashboard("audit-nonce");
 assert.match(h,/<option value="bruno">Bruno/);assert.match(h,/<option value="worker_boss">Worker Boss/);
 assert.doesNotMatch(h,/<option value="(?:boss|website_admin)">/);
 assert.match(h,/Saved only/);assert.match(h,/Live at refresh/);assert.match(h,/Stale reporting snapshot/);
 for(const m of h.matchAll(/<script\b[^>]*>([\s\S]*?)<\/script>/g))new Script(m[1]);
});

test("signed-out inbox requests cannot initialize or read storage",async()=>{
 const db={prepare(){assert.fail("Signed-out request reached database");},batch(){assert.fail("Signed-out request attempted schema change");}};
 const env={COMMAND_DB:db,OS_COMMANDS_ENABLED:"true",OS_OWNER_INBOX_ENABLED:"true"};
 for(const method of ["GET","POST"]){
  const r=await route(new Request(O+"/api/owner-inbox",{method,headers:{Origin:O}}),env);
  assert.equal(r.status,403);
 }
});
