import {reconcileVerifiedEvent} from "../fulfillment/paypal-event-reconciliation.mjs";
import {buyerGrants,buyerDownload} from "../fulfillment/buyer-delivery.mjs";
import {checkoutRoute} from "../workers/brua1-checkout-production/checkout-routes.mjs";
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import {DatabaseSync} from "node:sqlite";
import {createCheckoutService,sha256,receiveVerifiedWebhook} from "../fulfillment/production-checkout-service.mjs";
const product="BRUA1-INS-0001",version="BRUA1-LEGAL-APPROVED-TEST",scheduleVersion="FIXTURE-V1",terms="TEST ONLY: terms fixture",schedule="TEST ONLY: agreed publishing fixture",merchant="MERCHANT123",orderId="TESTORDER12345",captureId="CAPTURE12345";
function adapter(sqlite){
 function wrap(sql,args=[]){return {bind(...a){return wrap(sql,a);},first:async()=>sqlite.prepare(sql).get(...args),all:async()=>({results:sqlite.prepare(sql).all(...args)}),run:async()=>({meta:{changes:sqlite.prepare(sql).run(...args).changes}}),sql,args};}
 return {prepare:wrap,async batch(items){sqlite.exec("BEGIN");try{const out=items.map(s=>({meta:{changes:sqlite.prepare(s.sql).run(...s.args).changes}}));sqlite.exec("COMMIT");return out;}catch(e){sqlite.exec("ROLLBACK");throw e;}}};
}
async function fixture(tier="basic",media=null){
 const price={basic:"29.99",premium:"59.99",unlimited:"99.99"}[tier];
 const sqlite=new DatabaseSync(":memory:");
 for(const p of ["commerce-schema-staging","publishing-schedules-staging","checkout-ledger-staging"])sqlite.exec(fs.readFileSync("fulfillment/"+p+".sql","utf8"));
 const termsHash=await sha256(terms),scheduleHash=await sha256(schedule);
 sqlite.prepare("INSERT INTO commerce_products(product_id,title,sale_enabled,rights_cleared,independent_qa_pass) VALUES(?,?,1,1,1)").run(product,"Fixture");
 for(const fmt of ["mp3","wav"])sqlite.prepare("INSERT INTO commerce_audio_assets(product_id,format,r2_object_key,private_r2_qa_pass,independent_qa_pass,rights_cleared) VALUES(?,?,?,1,1,1)").run(product,fmt,"fixture/"+fmt);
 sqlite.prepare("INSERT INTO commerce_approved_terms VALUES(?,?,?,?)").run(version,termsHash,terms,"2026-11-23");
 sqlite.prepare("INSERT INTO commerce_publishing_schedules VALUES(?,?,?,?,?)").run(product,scheduleVersion,scheduleHash,schedule,"2026-11-23");
 const env=Object.fromEntries("CHECKOUT_ROUTES_ENABLED LIVE_CHECKOUT_ENABLED LICENSE_ISSUANCE_ENABLED REAL_AUDIO_DELIVERY_ENABLED MERCHANT_IDENTITY_VERIFIED FINAL_TERMS_PUBLISHED OWNER_FINAL_GO_LIVE_SIGNOFF RIGHTS_REVIEW_COMPLETED DELIVERY_INTEGRATION_QA_PASS PRODUCTION_PAYPAL_QA_PASS WEBHOOK_SIGNATURE_QA_PASS REFUND_AND_DISPUTE_QA_PASS BUYER_RECEIPT_SERVICE_QA_PASS PRIVACY_AND_REFUND_POLICY_APPROVED TAX_CONFIGURATION_VERIFIED".split(" ").map(f=>[f,"true"]));
 Object.assign(env,{PAYPAL_ENVIRONMENT:"live",AGREEMENT_STATUS:"LEGAL_APPROVED",APPROVED_TERMS_VERSION:version,APPROVED_TERMS_SHA256:termsHash,TAX_PRICE_MODE:"VERIFIED_FIXED_TOTAL_USD",PAYPAL_CLIENT_ID:"fake",PAYPAL_CLIENT_SECRET:"fake",PAYPAL_WEBHOOK_ID:"fake",PAYPAL_MERCHANT_ID:merchant,ORDERS_DB:adapter(sqlite),BUYER_DELIVERY_ROUTE_VERIFIED:'true',WEBHOOK_RECONCILIATION_VERIFIED:'true',INSTRUMENTAL_MASTERS:{head:async key=>({size:media?media[key].length:4096}),get:async key=>{const bytes=media?media[key]:new Uint8Array(4096);return {size:bytes.length,body:new Response(bytes).body};}}});
 let captures=0,creates=0;
 const order=status=>({id:orderId,status,links:[{rel:"approve",href:"https://www.paypal.com/checkoutnow?token="+orderId}],purchase_units:[{custom_id:product+":"+tier+":"+version,payee:{merchant_id:merchant},amount:{currency_code:"USD",value:price},payments:{captures:[{id:captureId,status:"COMPLETED",amount:{currency_code:"USD",value:price},final_capture:true}]}}]});
 const transport=async(url,opts)=>{
  if(url.endsWith("/token"))return Response.json({access_token:"fake"});
  if(url.endsWith("verify-webhook-signature"))return Response.json({verification_status:"SUCCESS"});
  if(url.endsWith("/orders")&&opts.method==="POST"){creates++;return Response.json(order("CREATED"));}
  if(url.endsWith("/capture")){captures++;return Response.json(order("COMPLETED"));}
  if(url.endsWith(orderId))return Response.json(order(captures?"COMPLETED":"APPROVED"));
  throw Error("Unexpected provider call");
 };
 return {sqlite,env,transport,service:createCheckoutService(env,{transport}),input:{accepted:true,publishingAccepted:true,buyerEmail:"buyer@example.invalid",productId:product,tier,termsVersion:version,termsHash,scheduleVersion,scheduleHash},counts:()=>({captures,creates})};
}
test("full isolated checkout records exact assent, pays once, issues one immutable license",async()=>{
 const f=await fixture(),{service,sqlite,input}=f;
 await assert.rejects(service.begin({...input,publishingAccepted:false}),/acceptance/);
 await assert.rejects(service.begin({...input,scheduleHash:"0".repeat(64)}),/unavailable/);
 const session=await service.begin({...input,priceCents:1});
 assert.equal(session.amountCents,2999);
 assert.deepEqual(f.counts(),{creates:0,captures:0});
 assert.equal(sqlite.prepare("SELECT status FROM commerce_checkout_sessions").get().status,"ACCEPTED");
 const provider=await service.create(session);
 assert.equal(provider.orderId,orderId);
 await assert.rejects(service.create(session),/already started/);
 const result=await service.capture(session);
 assert.ok(result.licenseDocument.includes(terms)&&result.licenseDocument.includes(schedule));
 const repeat=await service.capture(session);
 assert.equal(repeat.licenseDocument,result.licenseDocument);
 assert.deepEqual(f.counts(),{creates:1,captures:1});
 assert.equal(sqlite.prepare("SELECT count(*) AS n FROM commerce_licenses").get().n,1);
 assert.equal(sqlite.prepare("SELECT count(*) AS n FROM commerce_license_documents").get().n,1);
 assert.throws(()=>sqlite.exec("UPDATE commerce_license_documents SET document_text='tampered'"),/immutable/);
 await assert.rejects(service.capture({...session,sessionToken:"0".repeat(64)}),/Unknown checkout/);
 sqlite.close();
});
test("verified webhook is recorded once and does not grant audio or change payment status",async()=>{
 const f=await fixture();
 const headers=new Headers({"paypal-transmission-id":"x","paypal-transmission-time":"x","paypal-cert-url":"https://example.invalid","paypal-auth-algo":"x","paypal-transmission-sig":"x"});
 const event={id:"EVENT123",event_type:"PAYMENT.CAPTURE.REFUNDED",resource:{id:"REFUND123"}};
 await receiveVerifiedWebhook(f.env,headers,event,f.transport);
 await receiveVerifiedWebhook(f.env,headers,event,f.transport);
 assert.equal(f.sqlite.prepare("SELECT count(*) AS n FROM commerce_webhook_inbox").get().n,1);
 assert.equal(f.sqlite.prepare("SELECT count(*) AS n FROM commerce_download_grants").get().n,0);
 f.sqlite.close();
});

test("buyer session receives only paid format and cannot reset three-use grant",async()=>{
 const f=await fixture(),session=await f.service.begin(f.input);
 await f.service.create(session);
 await assert.rejects(buyerGrants(f.env,session,f.transport),/No validated/);
 await f.service.capture(session);
 await assert.rejects(buyerGrants(f.env,{...session,sessionToken:"0".repeat(64)},f.transport),/No validated/);
 const a=await buyerGrants(f.env,session,f.transport),b=await buyerGrants(f.env,session,f.transport);
 assert.equal(a.grants.length,1);assert.equal(a.grants[0].format,"mp3");assert.equal(a.grants[0].token,b.grants[0].token);
 const request=()=>new Request("https://example.invalid/api/checkout/download",{method:"POST",headers:{Authorization:"Bearer "+a.grants[0].token,Origin:"https://brua1.com"}});
 for(let i=0;i<3;i++){const res=await buyerDownload(f.env,request());assert.equal(res.status,200);assert.equal((await res.arrayBuffer()).byteLength,4096);}
 assert.equal((await buyerDownload(f.env,request())).status,403);
 const recovered=await buyerGrants(f.env,session,f.transport);
 assert.equal(recovered.licenseDocument,a.licenseDocument);
 assert.deepEqual(recovered.grants,[{format:"mp3",unavailable:true,reason:"EXPIRED_OR_EXHAUSTED"}]);
 assert.equal(f.sqlite.prepare("SELECT count(*) AS n FROM commerce_download_grants").get().n,1);
 f.sqlite.close();
});

test("verified full refund blocks delivery, revokes license, deduplicates reconciliation",async()=>{
 const f=await fixture(),session=await f.service.begin(f.input);
 await f.service.create(session);await f.service.capture(session);
 const grant=await buyerGrants(f.env,session,f.transport);
 const event={id:"EVENT-REFUND-1",event_type:"PAYMENT.CAPTURE.REFUNDED",resource:{id:"REFUND123"}};
 const verification={verified:true,event_id:event.id,type:event.event_type};
 f.sqlite.prepare("INSERT INTO commerce_webhook_inbox(event_id,event_type,resource_id,received_at) VALUES(?,?,?,?)").run(event.id,event.event_type,"REFUND123","2026-11-24");
 const transport=async url=>{
  if(url.endsWith("/refunds/REFUND123"))return Response.json({id:"REFUND123",status:"COMPLETED",supplementary_data:{related_ids:{capture_id:captureId}}});
  if(url.endsWith("/captures/"+captureId))return Response.json({id:captureId,status:"REFUNDED",amount:{currency_code:"USD",value:"29.99"},supplementary_data:{related_ids:{order_id:orderId}}});
  return f.transport(url,{method:"GET"});
 };
 assert.equal((await reconcileVerifiedEvent(f.env,event,verification,"fake",transport)).status,"REFUND_RECONCILED");
 assert.equal(f.sqlite.prepare("SELECT status FROM commerce_orders").get().status,"REFUNDED");
 assert.equal(f.sqlite.prepare("SELECT status FROM commerce_licenses").get().status,"REVOKED");
 assert.ok(f.sqlite.prepare("SELECT revoked_at FROM commerce_download_grants").get().revoked_at);
 const req=new Request("https://example.invalid/api/checkout/download",{method:"POST",headers:{Authorization:"Bearer "+grant.grants[0].token,Origin:"https://brua1.com"}});
 assert.equal((await buyerDownload(f.env,req)).status,403);
 assert.equal((await reconcileVerifiedEvent(f.env,event,verification,"fake",()=>{throw Error("duplicate must not call provider")})).status,"REFUND_RECONCILED");
 f.sqlite.close();
});

function playableFixtureMedia(){
 // Independently encoded MPEG-2 Layer III silence frame (LAME, no bit
 // reservoir); repeat 32 frames. Generated solely for QA; no master audio.
 const frame=Buffer.from("//NAxAAAAANIAAAAAExBTUUzLjEwMAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=","base64");
 const mp3=Buffer.concat(Array.from({length:32},()=>frame));
 const wav=Buffer.alloc(44+4096);
 wav.write("RIFF",0);wav.writeUInt32LE(wav.length-8,4);wav.write("WAVEfmt ",8);
 wav.writeUInt32LE(16,16);wav.writeUInt16LE(1,20);wav.writeUInt16LE(1,22);
 wav.writeUInt32LE(8000,24);wav.writeUInt32LE(16000,28);wav.writeUInt16LE(2,32);
 wav.writeUInt16LE(16,34);wav.write("data",36);wav.writeUInt32LE(4096,40);
 return {"fixture/mp3":mp3,"fixture/wav":wav};
}
for(const [tier,price,formats] of [
 ["basic",2999,["mp3"]],["premium",5999,["mp3","wav"]],["unlimited",9999,["mp3","wav"]]
]){
 test("HTTP checkout "+tier+" -> verified license -> exact playable file bytes",async()=>{
  const media=playableFixtureMedia(), f=await fixture(tier,media);
  const origin="https://brua1.com";
  const call=(path,payload,headers={})=>checkoutRoute(new Request("https://checkout.example.invalid"+path,{
   method:"POST",headers:{Origin:origin,"Content-Type":"application/json",...headers},body:JSON.stringify(payload)
  }),f.env,{transport:f.transport});
  const json=async(path,payload,status=200)=>{
   const r=await call(path,payload);assert.equal(r.status,status);
   assert.equal(r.headers.get("Access-Control-Allow-Origin"),origin);
   return r.json();
  };
  try{
   const offer=await json("/api/checkout/offer",{productId:product,tier});
   assert.equal(offer.priceCents,price);assert.equal(offer.agreement,terms);assert.equal(offer.publishingSchedule,schedule);
   const session=await json("/api/checkout/begin",{...f.input,priceCents:1});
   assert.equal(session.amountCents,price);
   await json("/api/checkout/create-order",session);
   await json("/api/checkout/grants",session,409);
   const paid=await json("/api/checkout/capture-order",session);
   assert.equal(paid.paymentVerified,true);assert.ok(paid.licenseDocument.includes(terms));
   await json("/api/checkout/grants",{...session,sessionToken:"0".repeat(64)},409);
   const delivery=await json("/api/checkout/grants",session);
   assert.equal(delivery.licenseId,paid.licenseId);
   assert.equal(delivery.licenseDocument,paid.licenseDocument);
   assert.deepEqual(delivery.grants.map(g=>g.format),formats);
   assert.ok(!JSON.stringify(delivery).includes("fixture/"));
   for(const grant of delivery.grants){
    const r=await call("/api/checkout/download",{}, {Authorization:"Bearer "+grant.token});
    assert.equal(r.status,200);assert.equal(r.headers.get("Content-Type"),grant.format==="mp3"?"audio/mpeg":"audio/wav");
    assert.ok(r.headers.get("Content-Disposition").includes("Licensed."+grant.format));
    assert.equal(r.headers.get("Cache-Control"),"private, no-store");
    assert.deepEqual(Buffer.from(await r.arrayBuffer()),media["fixture/"+grant.format]);
   }
   assert.deepEqual(f.counts(),{creates:1,captures:1});
  }finally{f.sqlite.close();}
 });
}

test("signed subscription notifications queue once, never grant access, and reject forged events",async()=>{
 const f=await fixture();
 try{
  const headers=new Headers({"paypal-transmission-id":"x","paypal-transmission-time":"x","paypal-cert-url":"https://example.invalid","paypal-auth-algo":"x","paypal-transmission-sig":"x"});
  const {SUBSCRIPTION_EVENTS}=await import("../fulfillment/paypal-webhook-provision.mjs");
  const env={...f.env,LIVE_CHECKOUT_ENABLED:"false",CHECKOUT_ROUTES_ENABLED:"false",NETWORK_SUBSCRIPTION_ENROLLMENT_ENABLED:"false",WEBHOOK_RECONCILIATION_ENABLED:"true"};
  for(const [i,type] of SUBSCRIPTION_EVENTS.entries()){
   const event={id:"NETEVENT"+i,event_type:type,resource:{id:"RESOURCE"+i,subscriber:{email_address:"private@example.invalid"}}};
   const result=await receiveVerifiedWebhook(env,headers,event,f.transport);
   assert.equal(result.network,true);
   await receiveVerifiedWebhook(env,headers,event,f.transport);
  }
  const rows=f.sqlite.prepare("SELECT * FROM commerce_webhook_inbox ORDER BY event_id").all();
  assert.equal(rows.length,10);
  assert.ok(rows.every(r=>r.status==="NETWORK_RECONCILE_REQUIRED"));
  assert.ok(!JSON.stringify(rows).includes("private@example.invalid"));
  assert.equal(f.sqlite.prepare("SELECT count(*) AS n FROM commerce_download_grants").get().n,0);
  const bad={id:"FORGED",event_type:SUBSCRIPTION_EVENTS[0],resource:{id:"I-TEST123456"}};
  await assert.rejects(receiveVerifiedWebhook(env,headers,bad,async(url,opts)=>url.endsWith("verify-webhook-signature")?Response.json({verification_status:"FAILURE"}):f.transport(url,opts)),/signature/);
  await assert.rejects(receiveVerifiedWebhook(env,headers,{...bad,id:"INVALID",resource:{}},f.transport),/resource ID/);
  assert.equal(f.sqlite.prepare("SELECT count(*) AS n FROM commerce_webhook_inbox").get().n,10);
 }finally{f.sqlite.close();}
});

test("premium license and WAV remain available after MP3 allowance is exhausted",async()=>{
 const f=await fixture("premium");
 try{
  const session=await f.service.begin(f.input);await f.service.create(session);const paid=await f.service.capture(session);
  const original=await buyerGrants(f.env,session,f.transport),mp3=original.grants.find(g=>g.format==="mp3"),wav=original.grants.find(g=>g.format==="wav");
  const download=token=>buyerDownload(f.env,new Request("https://example.invalid/api/checkout/download",{method:"POST",headers:{Authorization:"Bearer "+token,Origin:"https://brua1.com"}}));
  for(let i=0;i<3;i++){const r=await download(mp3.token);assert.equal(r.status,200);await r.arrayBuffer();}
  const recovered=await buyerGrants(f.env,session,f.transport);
  assert.equal(recovered.licenseDocument,paid.licenseDocument);
  assert.deepEqual(recovered.grants[0],{format:"mp3",unavailable:true,reason:"EXPIRED_OR_EXHAUSTED"});
  assert.deepEqual(recovered.grants[1],wav);
  assert.equal((await download(mp3.token)).status,403);
  const r=await download(wav.token);assert.equal(r.status,200);await r.arrayBuffer();
  assert.equal(f.sqlite.prepare("SELECT count(*) AS n FROM commerce_download_grants").get().n,2);
  f.sqlite.prepare("UPDATE commerce_download_grants SET expires_at_epoch=1 WHERE format='wav'").run();
  assert.ok((await buyerGrants(f.env,session,f.transport)).grants.every(g=>g.unavailable===true&&!g.token));
  f.sqlite.prepare("UPDATE commerce_licenses SET revoked_at='2026-11-29' WHERE paypal_order_id=?").run(orderId);
  await assert.rejects(buyerGrants(f.env,session,f.transport),/No validated/);
 }finally{f.sqlite.close();}
});
