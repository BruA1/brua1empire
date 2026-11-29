import test from "node:test";
import assert from "node:assert/strict";
import {probePilotDelivery} from "../fulfillment/pilot-delivery-probe.mjs";
import {sha256} from "../fulfillment/production-checkout-service.mjs";
test("real delivery engine consumes mapped private fixture bytes, checks digest and never writes production records",async()=>{
 const id="BRUA1-INS-0001",rows=[],files=new Map(),expected=[];
 for(const format of ["mp3","wav"]){
  const key="fixture-"+format,bytes=new Uint8Array(4096).fill(format==="mp3"?11:22);
  files.set(key,bytes);
  rows.push({format,r2_object_key:key,size_bytes:bytes.length,content_sha256:Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",bytes)),x=>x.toString(16).padStart(2,"0")).join(""),private_r2_qa_pass:1,sale_enabled:0,title:"108 in the Shade"});
  expected.push({product_id:id,format,key_sha256:await sha256(key)});
 }
 const db={prepare(sql){assert.ok(sql.startsWith("SELECT "));return {bind(key){assert.equal(key,id);return {all:async()=>({results:rows})}}}}};
 let reads=0;
 const bucket={get:async key=>{reads++;const b=files.get(key);return {size:b.length,body:new Response(b).body}}};
 const env={ORDERS_DB:db,INSTRUMENTAL_MASTERS:bucket,LIVE_CHECKOUT_ENABLED:"false",CHECKOUT_ROUTES_ENABLED:"false",REAL_AUDIO_DELIVERY_ENABLED:"false",LICENSE_ISSUANCE_ENABLED:"false"};
 const result=await probePilotDelivery(env,{expected});
 assert.equal(result.files,2);assert.equal(result.livePaymentTested,false);assert.equal(reads,2);
 await assert.rejects(probePilotDelivery({...env,LIVE_CHECKOUT_ENABLED:"true"},{expected}),/Release lock/);
 files.get("fixture-wav")[123]=0;
 await assert.rejects(probePilotDelivery(env,{expected}),/Delivered byte verification failed/);
});
