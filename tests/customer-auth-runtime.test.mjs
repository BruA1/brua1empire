import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {Miniflare} from "miniflare";
test("isolated workerd runtime executes native password KDF and D1 account lifecycle",async()=>{
 const mf=new Miniflare({modules:true,scriptPath:"tests/fixtures/customer-auth-runtime.mjs",modulesRoot:process.cwd(),compatibilityDate:"2026-07-30",compatibilityFlags:["nodejs_compat"],d1Databases:{NETWORK_DB:"11111111-1111-4111-8111-111111111111"}});
 try{
  const db=await mf.getD1Database("NETWORK_DB");
  const statements=readFileSync("workers/brua1-music-network/schema.sql","utf8").replace(/^\s*--.*$/gm,"").split(";").map(x=>x.trim()).filter(Boolean);
  for(const sql of statements)await db.prepare(sql).run();
  const r=await mf.dispatchFetch("http://localhost/");const out=await r.json();
  assert.equal(r.status,200,JSON.stringify(out));assert.equal(out.emailCode,200);assert.equal(out.register,201);assert.equal(out.replay,400);assert.equal(out.login,200);assert.equal(out.resetCode,200);assert.equal(out.reset,200);assert.equal(out.oldPassword,401);assert.equal(out.newPassword,200);assert.equal(out.revoked,true);assert.equal(out.memberships,0);assert.equal(out.accounts,1);
  assert.equal(out.linkCode,200);assert.equal(out.otherCode,200);assert.equal(out.wrongMember,400);assert.equal(out.link,200);assert.equal(out.duplicateLink,409);assert.equal(out.linkReplay,400);assert.equal(out.linkedIdentity,true);assert.equal(out.linkedLegacyLogin,true);assert.equal(out.unchangedOtherLogin,true);assert.equal(out.linkedResetCode,200);assert.equal(out.linkedReset,200);assert.equal(out.linkedLegacyAfterReset,true);assert.equal(out.finalMembers,3);assert.equal(out.finalMemberships,2);assert.equal(out.finalAccounts,2);
 }finally{await mf.dispose();}
});