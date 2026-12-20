import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import {DatabaseSync} from "node:sqlite";
import {communityChat} from "../workers/brua1-music-network/community-chat-worker.mjs";
import {scopedHash} from "../workers/brua1-music-network/password-auth.mjs";
const host="https://brua1.com",a="a".repeat(64),b="b".repeat(64),c="c".repeat(64),now=1700000000;
test("two verified members chat, channels stay separate, reports remain private",async()=>{
 const db=new DatabaseSync(":memory:");db.exec(fs.readFileSync("workers/brua1-music-network/schema.sql","utf8"));db.exec(fs.readFileSync("workers/brua1-music-network/private-artist-profile.sql","utf8"));
 for(const [id,t,name,status] of [["alpha",a,"Artist A","ACTIVE"],["beta",b,"Artist B","ACTIVE"],["disabled",c,"Artist C","SUSPENDED"]]){
  db.prepare("INSERT INTO network_members VALUES(?,?,?,?)").run(id,name,status,now);
  db.prepare("INSERT INTO network_sessions(token_hash,member_id,expires_at) VALUES(?,?,?)").run(scopedHash(t,"customer"),id,now+600);
  db.prepare("INSERT INTO network_password_accounts(member_id,email,password_hash,salt,verified_at,updated_at) VALUES(?,?,?,?,?,?)").run(id,id+"@example.invalid","1".repeat(64),"2".repeat(32),now,now);
 }
 const sql={prepare(s){return{bind(...a){const x=db.prepare(s);return{first:async()=>x.get(...a)??null,all:async()=>({results:x.all(...a)}),run:async()=>({meta:x.run(...a)})}}}}};
 const env={COMMUNITY_CHAT_ENABLED:"true",NETWORK_DB:sql,CHAT_MODERATOR_ID:"beta"};
 const call=(path,t=a,body,extra={},secs=0)=>communityChat(new Request(host+"/api/community-chat"+path,{method:body===undefined?"GET":"POST",headers:{...(t?{Cookie:"__Host-brua1_customer="+t}:{}),...(body===undefined?{}:{Origin:host,"X-BruA1-Action":"1","Content-Type":"application/json"}),...extra},...(body===undefined?{}:{body:JSON.stringify(body)})}),env,now+secs);
 assert.equal((await call("/rooms/general",null)).status,401);
 assert.equal((await call("/rooms/general",c)).status,401);
 assert.equal((await call("/rooms/general",a,{text:"Bad origin"},{Origin:"https://not-brua1.example"})).status,403);
 assert.equal((await call("/rooms/general",a,{text:"Fixture welcome"})).status,201);
 assert.equal((await call("/rooms/general",a,{text:"Rate limit"})).status,429);
 assert.equal((await call("/rooms/producers",b,{text:"Fixture FL Studio question"})).status,201);
 assert.equal((await call("/rooms/education",b,{text:"Fixture tutorial question"},{},4)).status,201);
 for(const [room,text] of [["general","Fixture welcome"],["producers","Fixture FL Studio question"],["education","Fixture tutorial question"]]){
  const r=await call("/rooms/"+room,b);assert.equal(r.status,200);assert.equal(r.headers.get("Cache-Control"),"private, no-store");const d=await r.json();assert.equal(d.room,room);assert.deepEqual(d.messages.map(x=>x.body),[text]);
  assert.equal("email" in d.messages[0],false);assert.equal("author_id" in d.messages[0],false);
 }
 const one=(await (await call("/rooms/general",b)).json()).messages[0];assert.equal(one.mine,false);
 assert.equal((await call("/rooms/general/report",b,{id:one.id,reason:"spam"})).status,200);
 assert.equal((await call("/reports",a)).status,404);
 assert.equal((await (await call("/reports",b)).json()).reports.length,1);
 assert.equal((await call("/rooms/general/remove",b,{id:one.id})).status,200);
 assert.deepEqual((await (await call("/rooms/general",a)).json()).messages,[]);
 assert.equal((await call("/rooms/dm",a)).status,404);
 db.close();
});
test("homepage buttons and room navigation target six distinct destinations",()=>{
 const home=fs.readFileSync("index.html","utf8"), html=fs.readFileSync("community-chat.html","utf8"), script=fs.readFileSync("community-chat.js","utf8");
 for(const room of ["general","producers","education","collaborations","opportunities","feedback"]){assert.ok(home.includes('href="/community-chat?channel='+room+'"'));assert.ok(html.includes('data-room="'+room+'"'));}
 assert.ok(home.includes('href="/music-network#directory">Explore Music Network</a>'));
 assert.doesNotMatch(script,/\.innerHTML\s*=/);
});
