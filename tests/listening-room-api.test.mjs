import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {DatabaseSync} from "node:sqlite";
import {test} from "node:test";
import {listeningRoute,rangeFor} from "../workers/brua1-music-network/listening-room.mjs";
import {scopedHash} from "../workers/brua1-music-network/password-auth.mjs";
const O="https://brua1.com", root=O+"/api/listening-room";
const now=1000000, A="a".repeat(64), B="b".repeat(64), C="c".repeat(64), D="d".repeat(64);
function fixtures(){
 const db=new DatabaseSync(":memory:");
 db.exec("PRAGMA foreign_keys=ON;CREATE TABLE network_members(id TEXT PRIMARY KEY,status TEXT);CREATE TABLE network_sessions(token_hash TEXT, member_id TEXT, expires_at INTEGER, revoked_at INTEGER);CREATE TABLE network_password_accounts(member_id TEXT PRIMARY KEY,verified_at INTEGER);CREATE TABLE network_blocks(blocker_id TEXT, blocked_id TEXT);");
 db.exec(readFileSync(new URL("../workers/brua1-music-network/listening-schema.sql",import.meta.url),"utf8"));
 for(const [i,k,s] of [["artist-a",A,"ACTIVE"],["viewer-b",B,"ACTIVE"],["disabled-c",C,"SUSPENDED"],["old-key",D,"ACTIVE"]]){
  db.prepare("INSERT INTO network_members VALUES(?,?)").run(i,s);
  if(i!=="old-key")db.prepare("INSERT INTO network_password_accounts VALUES(?,1)").run(i);
  db.prepare("INSERT INTO network_sessions VALUES(?,?,?,NULL)").run(i==="old-key"?scopedHash(k):scopedHash(k,"customer"),i,now+1000);
 }
 const sql={prepare(sql){return {bind(...p){const q=db.prepare(sql);return {first:async()=>q.get(...p)??null,all:async()=>({results:q.all(...p)}),run:async()=>({meta:q.run(...p)})}}}}};
 const objects=new Map(),media={async put(k,d){objects.set(k,new Uint8Array(d));},async head(k){return objects.has(k)?{size:objects.get(k).length}:null;},async get(k,opts){const d=objects.get(k);return d?{body:opts?.range?d.slice(opts.range.offset,opts.range.offset+opts.range.length):d}:null;},async delete(keys){for(const k of [].concat(keys))objects.delete(k);}};
 const env={NETWORK_DB:sql,LISTENING_MEDIA:media,LISTENING_ROOM_ENABLED:"true",LISTENING_MODERATOR_ID:"viewer-b"};
 const call=(p,{token=A,method="GET",body,headers={},override={}}={})=>listeningRoute(new Request(root+p,{method,headers:{...(token?{Cookie:"__Host-brua1_customer="+token}:{}),...(method!=="GET"&&method!=="HEAD"?{Origin:O,"X-BruA1-Action":"1"}:{}),...headers},...(body!==undefined?{body}:{} )}),{...env,...override},{now});
 const j=(p,method,data,token=A)=>call(p,{method,token,body:JSON.stringify(data),headers:{"Content-Type":"application/json"}});
 const profile=(visible,token=A)=>j("/me","PUT",{name:"Artist A",genre:"Hip-hop",bio:"Test bio",visible},token);
 const wav=()=>{const u=new Uint8Array(64),e=new TextEncoder();u.set(e.encode("RIFF"),0);u.set(e.encode("WAVEfmt "),8);const d=new DataView(u.buffer);d.setUint32(4,56,true);d.setUint32(16,16,true);d.setUint16(20,1,true);d.setUint16(22,1,true);d.setUint32(24,8000,true);d.setUint32(28,16000,true);d.setUint16(32,2,true);d.setUint16(34,16,true);u.set(e.encode("data"),36);d.setUint32(40,20,true);return u};
 const upload=(token=A,data=wav())=>call("/tracks",{method:"POST",token,body:data,headers:{"X-BruA1-Title":"First%20Take","X-BruA1-Genre":"Hip-hop","X-BruA1-Rights":"yes"}});
 return {db,objects,call,j,profile,upload,media};
}
test("locked, signed-out, legacy-only and suspended users cannot read",async()=>{
 const x=fixtures();
 assert.equal((await x.call("/feed",{override:{LISTENING_ROOM_ENABLED:"false"}})).status,503);
 for(const token of [null,C,D])assert.equal((await x.call("/feed",{token})).status,401);
 assert.equal((await x.call("/feed",{token:B})).status,200);
 x.db.prepare("UPDATE network_sessions SET revoked_at=? WHERE member_id=?").run(now,"viewer-b");
 assert.equal((await x.call("/feed",{token:B})).status,401);
});
test("cross-origin writes and writes without the action header are rejected",async()=>{
 const x=fixtures();
 for(const headers of [{Origin:"https://elsewhere.example","X-BruA1-Action":"1"},{"X-BruA1-Action":""}]){
  assert.equal((await x.call("/me",{method:"PUT",headers,body:"{}"})).status,403);
 }
});
test("opt-in, block rules and visibility apply to directory, direct tracks and range playback",async()=>{
 const x=fixtures();assert.equal((await x.profile(false)).status,200);
 const created=await x.upload();assert.equal(created.status,201);const {id}=await created.json();
 assert.deepEqual((await (await x.call("/feed",{token:B})).json()).tracks,[]);
 assert.equal((await x.call("/artists/artist-a",{token:B})).status,404);
 assert.equal((await x.call("/tracks/"+id+"/audio",{token:B})).status,404);
 assert.equal((await x.call("/tracks/"+id+"/audio")).status,200);
 assert.equal((await x.profile(true)).status,200);
 assert.deepEqual((await (await x.call("/feed",{token:B})).json()).tracks,[]);
 assert.equal((await x.j("/me/sharing","PUT",{shared:true})).status,200);
 const feed=await (await x.call("/feed",{token:B})).json();
 assert.deepEqual(feed.tracks,[{id,title:"First Take",genre:"Hip-hop",artistId:"artist-a",artistName:"Artist A",hasCover:false}]);
 const res=await x.call("/tracks/"+id+"/audio",{token:B,headers:{Range:"bytes=0-3"}});
 assert.equal(res.status,206);assert.equal(await res.text(),"RIFF");assert.equal(res.headers.get("Content-Range"),"bytes 0-3/64");
 const badRange=await x.call("/tracks/"+id+"/audio",{token:B,headers:{Range:"bytes=65-80"}});
 assert.equal(badRange.status,416);
 x.db.prepare("INSERT INTO network_blocks VALUES(?,?)").run("viewer-b","artist-a");assert.equal((await x.call("/tracks/"+id+"/audio",{token:B})).status,404);
});
test("only owners can remove, file type is verified and removing deletes the object",async()=>{
 const x=fixtures();await x.profile(true);
 assert.equal((await x.upload(A,new TextEncoder().encode("<svg onload='bad'>"))).status,415);
 const made=await x.upload();assert.equal(made.status,201);const id=(await made.json()).id;
 assert.equal((await x.call("/tracks/"+id,{token:B,method:"DELETE"})).status,404);
 assert.equal((await x.j("/me/sharing","PUT",{shared:true})).status,200);
 assert.equal((await x.j("/tracks/"+id+"/report","POST",{reason:"rights"},B)).status,200);
 assert.equal((await x.call("/moderation/reports")).status,404);
 assert.equal((await (await x.call("/moderation/reports",{token:B})).json()).reports.length,1);
 assert.equal((await x.j("/moderation/tracks/"+id,"POST",{action:"hide"},B)).status,200);
 assert.equal((await x.call("/tracks/"+id+"/audio",{token:B})).status,404);
 assert.equal((await (await x.call("/moderation/reports",{token:B})).json()).reports.length,0);
 assert.equal((await x.j("/tracks/"+id+"/report","POST",{reason:"rights"},A)).status,404);
 assert.equal((await x.call("/tracks/"+id,{method:"DELETE"})).status,200);
 assert.equal(x.objects.size,0);assert.equal((await x.call("/tracks/"+id+"/audio",{token:B})).status,404);
});
test("track count is capped, profile photo and track cover obey authorization",async()=>{
 const x=fixtures();await x.profile(true);
 const made=await x.upload();const id=(await made.json()).id;
 for(let i=0;i<2;i++)assert.equal((await x.upload()).status,201);
 assert.equal((await x.upload()).status,409);
 const png=new Uint8Array(Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/l2sAAAAASUVORK5CYII=","base64"));
 assert.equal((await x.j("/me/sharing","PUT",{shared:true})).status,200);
 assert.equal((await x.call("/tracks/"+id+"/cover",{token:B,method:"PUT",body:png})).status,404);
 assert.equal((await x.call("/me/photo",{method:"PUT",body:png})).status,200);
 assert.equal((await x.call("/tracks/"+id+"/cover",{method:"PUT",body:png})).status,200);
 assert.equal((await x.call("/artists/artist-a/photo",{token:B})).headers.get("Content-Type"),"image/png");
 await x.profile(false);
 assert.equal((await x.call("/artists/artist-a/photo",{token:B})).status,404);
 assert.equal((await x.call("/tracks/"+id+"/cover",{token:B})).status,404);
});
test("only one bounded byte range is served",()=>{
 assert.deepEqual(rangeFor("bytes=-8",20),{offset:12,length:8,end:19});
 assert.throws(()=>rangeFor("bytes=0-3,5-8",20));
 assert.throws(()=>rangeFor("bytes=20-",20));
});
