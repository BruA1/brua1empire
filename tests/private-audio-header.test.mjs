import test from "node:test";
import assert from "node:assert/strict";
import {validAudioHeader,auditPrivateAudio,verifyPilotPrivateStorage} from "../fulfillment/audit-private-audio.mjs";
test("recognizes MP3 and RIFF/WAVE headers, rejects mismatches",()=>{
 const wav=new TextEncoder().encode("RIFF0000WAVE");
 const mp3=new Uint8Array([73,68,51,4,0,0,0,0,0,0,0,0]);
 assert.equal(validAudioHeader("wav",wav),true);assert.equal(validAudioHeader("mp3",mp3),true);
 assert.equal(validAudioHeader("mp3",wav),false);assert.equal(validAudioHeader("wav",mp3),false);
 assert.equal(validAudioHeader("mp3",new Uint8Array(12)),false);
});
test("audit refuses unlocked production",async()=>assert.rejects(auditPrivateAudio({LIVE_CHECKOUT_ENABLED:"true"}),/Release lock/));

import {DatabaseSync} from "node:sqlite";
import {readFileSync} from "node:fs";
import {sha256} from "../fulfillment/production-checkout-service.mjs";
test("full pilot storage proof sets only the storage flag and hashes, never authorizes sale",async()=>{
 const sql=new DatabaseSync(":memory:");
 try{
 sql.exec(readFileSync("fulfillment/commerce-schema-staging.sql","utf8"));
 const id="BRUA1-INS-0001";
 sql.prepare("INSERT INTO commerce_products(product_id,title) VALUES(?,?)").run(id,"108 in the Shade");
 const assets={mp3:new Uint8Array(4096),wav:new Uint8Array(4096)};
 assets.mp3.set(new TextEncoder().encode("ID3"));
 assets.wav.set(new TextEncoder().encode("RIFF0000WAVE"));
 new DataView(assets.wav.buffer).setUint32(4,4088,true);
 const expected=[];
 for(const format of ["mp3","wav"]){
  const key="fixture-"+format;
  sql.prepare("INSERT INTO commerce_audio_assets(product_id,format,r2_object_key,size_bytes) VALUES(?,?,?,?)").run(id,format,key,4096);
  expected.push({product_id:id,format,key_sha256:await sha256(key)});
 }
 const db={prepare(s){return {bind(...a){return {first:async()=>sql.prepare(s).get(...a),all:async()=>({results:sql.prepare(s).all(...a)}),run:async()=>({meta:{changes:Number(sql.prepare(s).run(...a).changes)}})}}}}};
 let broken=true;
 const bucket={head:async()=>({size:4096,etag:"fixture"}),get:async key=>{const bytes=assets[key.slice(8)];return {size:4096,etag:"fixture",arrayBuffer:async()=>broken&&key.endsWith("wav")?bytes.buffer.slice(0,100):bytes.buffer}}};
 const env={ORDERS_DB:db,INSTRUMENTAL_MASTERS:bucket,LIVE_CHECKOUT_ENABLED:"false",CHECKOUT_ROUTES_ENABLED:"false",REAL_AUDIO_DELIVERY_ENABLED:"false",LICENSE_ISSUANCE_ENABLED:"false"};
 const flags=()=>sql.prepare("SELECT private_r2_qa_pass,rights_cleared,independent_qa_pass,content_sha256 FROM commerce_audio_assets ORDER BY format").all();
 await assert.rejects(verifyPilotPrivateStorage(env,{expected}),/incomplete/);
 assert.ok(flags().every(a=>a.private_r2_qa_pass===0&&a.content_sha256===null));
 broken=false;
 assert.equal((await verifyPilotPrivateStorage(env,{expected})).storageQaRecorded,true);
 assert.ok(flags().every(a=>a.private_r2_qa_pass===1&&a.rights_cleared===0&&a.independent_qa_pass===0&&/^[a-f0-9]{64}$/.test(a.content_sha256)));
 assert.equal(sql.prepare("SELECT sale_enabled FROM commerce_products").get().sale_enabled,0);
 await assert.rejects(verifyPilotPrivateStorage({...env,LIVE_CHECKOUT_ENABLED:"true"},{expected}),/Release lock/);
 assets.mp3[100]=1;
 await assert.rejects(verifyPilotPrivateStorage(env,{expected}),/content changed/);
 }finally{sql.close();}
});
