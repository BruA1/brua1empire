import test from "node:test";
import assert from "node:assert/strict";
import {DatabaseSync} from "node:sqlite";
import {readFileSync} from "node:fs";
import {scopedHash} from "../workers/brua1-music-network/password-auth.mjs";
import {buyerTestCheckout,testTerms,sandboxStripe,buyerVerifiedEvent} from "../workers/brua1-stripe-sandbox/buyer-checkout.mjs";
async function checkTestDocument(response,id,tier,total){
 assert.equal(response.status,200);
 assert.equal(response.headers.get("cache-control"),"no-store");
 const lines=(await response.text()).split("\n");
 for(const line of [
   "BRUA1 LLC — TEST ONLY / NO RIGHTS GRANTED",
   "Order: "+id,"Tier: "+tier,
   "Verified test payment: "+(total/100).toFixed(2)+" USD",
   "Agreement hash: "+testTerms.sha256
 ])assert.ok(lines.includes(line), "Missing test document field: "+line);
}

test("test checkout binds server price and exact assent to verified buyer, rejects tampering and revokes refunded order",async()=>{
 const db=new DatabaseSync(":memory:");
 db.exec(readFileSync("workers/brua1-music-network/schema.sql","utf8"));db.exec(readFileSync("workers/brua1-stripe-sandbox/buyer-schema.sql","utf8"));
 const adapter={prepare(sql){return{bind(...args){const s=db.prepare(sql);return{first:async()=>s.get(...args)||null,run:async()=>({meta:{changes:Number(s.run(...args).changes)}})}}}}};
 const now=1796439000,id="11111111-1111-4111-8111-111111111111",email="fixture@example.invalid",token="a".repeat(64),other="b".repeat(64);
 for(const [mid,e,t] of [["buyer",email,token],["other","other@example.invalid",other]]){
 db.prepare("INSERT INTO network_members(id,display_name,status,created_at) VALUES(?,?,'ACTIVE',?)").run(mid,mid,now);
 db.prepare("INSERT INTO network_password_accounts(member_id,email,password_hash,salt,verified_at,updated_at) VALUES(?,?,?,?,?,?)").run(mid,e,"a".repeat(64),"b".repeat(32),now,now);
 db.prepare("INSERT INTO customer_account_consents(member_id,terms_version,accepted_at) VALUES(?,?,?)").run(mid,"BRUA1-CUSTOMER-ACCOUNT-V1",now);
 db.prepare("INSERT INTO network_sessions(token_hash,member_id,expires_at) VALUES(?,?,?)").run(scopedHash(t,"customer"),mid,now+3600);
 }
 const env={NETWORK_DB:adapter,ORDERS_DB:adapter,STRIPE_BUYER_TEST_ENABLED:"true",LIVE_CHECKOUT_ENABLED:"false",STRIPE_TEST_OWNER_EMAIL:email};
 let creates=0,retrieves=0,session;
 const stripe={create:async o=>{creates++;assert.equal(o.subtotal,2999);assert.equal(o.email,email);session={id:"cs_test_fixture",livemode:false,mode:"payment",client_reference_id:o.id,metadata:{environment:"sandbox",test_purpose:"buyer_checkout",order_id:o.id,terms_hash:o.terms_hash},amount_subtotal:o.subtotal,currency:"usd",url:"https://checkout.stripe.com/c/pay/cs_test_fixture",customer_details:{email},status:"complete",payment_status:"paid",amount_total:3299,total_details:{amount_tax:300,amount_discount:0,amount_shipping:0},automatic_tax:{enabled:true,status:"complete"},payment_intent:{id:"pi_fixture",livemode:false,status:"succeeded",amount_received:3299,currency:"usd",latest_charge:{livemode:false,paid:true,captured:true,refunded:false,disputed:false,amount_refunded:0,amount:3299,currency:"usd"}},line_items:{has_more:false,data:[{quantity:1,amount_subtotal:2999,currency:"usd"}]}};return session;},retrieve:async()=>{retrieves++;return session;}};
 const call=(path,x,t=token,override={},headers={})=>buyerTestCheckout(new Request("https://brua1.com/api/stripe-test/"+path,{method:"POST",headers:{Origin:"https://brua1.com","X-BruA1-Request":"1","Content-Type":"application/json",Cookie:"__Host-brua1_customer="+t,...headers},body:JSON.stringify(x)}),{...env,...override},{now,stripe});
 const data={id,tier:"basic",accepted:true,termsHash:testTerms.sha256,subtotal:1,email:"forged@example.invalid"};
 assert.equal((await call("create",data,token,{LIVE_CHECKOUT_ENABLED:"true"})).status,503);
 assert.equal((await call("create",data,token,{}, {Origin:"https://evil.invalid"})).status,403);
 assert.equal((await call("create",data,"")).status,401);
 assert.equal((await call("create",data,other)).status,403);
 assert.equal((await call("create",{...data,termsHash:"bad"})).status,400);
 assert.equal((await call("create",data)).status,200);
 assert.equal((await call("create",data)).status,200);assert.equal(creates,1);assert.equal(retrieves,1);
 assert.equal((await call("create",{...data,tier:"premium"})).status,409);
 assert.equal(db.prepare("SELECT COUNT(*) n FROM stripe_buyer_test_orders").get().n,1);
 assert.equal((await call("reconcile",{id},other)).status,403);assert.equal(retrieves,1);
 session.payment_status="unpaid";assert.equal((await call("reconcile",{id})).status,409);session.payment_status="paid";
 session.amount_total=1;assert.equal((await call("reconcile",{id})).status,409);session.amount_total=3299;
 const evt={id:"evt_buyer_fixture",livemode:false,type:"checkout.session.completed",data:{object:{object:"checkout.session",id:session.id,livemode:false,metadata:session.metadata}}};
 assert.equal((await buyerVerifiedEvent(evt,env,{stripe,now})).status,200);
 assert.equal((await (await buyerVerifiedEvent(evt,env,{stripe,now})).json()).duplicate,true);
 assert.equal(db.prepare("SELECT COUNT(*) n FROM stripe_buyer_test_events").get().n,1);
 assert.equal((await call("reconcile",{id})).status,200);assert.equal((await call("reconcile",{id})).status,200);
 assert.equal(db.prepare("SELECT status FROM stripe_buyer_test_orders").get().status,"PAID_TEST");
 assert.equal((await call("document",{id},other)).status,403);
 for(let n=0;n<3;n++)await checkTestDocument(await call("document",{id}),id,"basic",3299);
 assert.equal((await call("document",{id})).status,403);
 assert.equal((await call("audio",{id,format:"mp3"},other)).status,403);
 assert.equal((await call("audio",{id,format:"wav"})).status,403);
 for(let n=0;n<3;n++){const r=await call("audio",{id,format:"mp3"});assert.equal(r.status,200);assert.equal(r.headers.get("content-type"),"audio/mpeg");assert.equal((await r.arrayBuffer()).byteLength,648);}
 assert.equal((await call("audio",{id,format:"mp3"})).status,403);
 session.payment_intent.latest_charge.refunded=true;
 const refund={id:"evt_refund_fixture",type:"charge.refunded",livemode:false,data:{object:{livemode:false,payment_intent:session.payment_intent.id}}};
 assert.equal((await buyerVerifiedEvent(refund,env,{stripe,now})).status,200);
 assert.equal((await call("document",{id})).status,404);
 assert.equal((await call("audio",{id,format:"mp3"})).status,404);assert.equal((await call("reconcile",{id})).status,404);
 assert.equal(db.prepare("SELECT status FROM stripe_buyer_test_orders").get().status,"REVOKED");
 assert.throws(()=>sandboxStripe({STRIPE_TEST_SECRET:"sk_live_fake"}));
 db.close();
});

test("Premium and Unlimited grant MP3 and valid WAV only to the paid owner, and refund revokes both",async()=>{
 const db=new DatabaseSync(":memory:");
 db.exec(readFileSync("workers/brua1-music-network/schema.sql","utf8"));
 db.exec(readFileSync("workers/brua1-stripe-sandbox/buyer-schema.sql","utf8"));
 const adapter={prepare(sql){return{bind(...args){const s=db.prepare(sql);return{first:async()=>s.get(...args)||null,run:async()=>({meta:{changes:Number(s.run(...args).changes)}})}}}}};
 const now=1796439000,email="premium@example.invalid",token="a".repeat(64),other="b".repeat(64);
 for(const [mid,e,t] of [["buyer",email,token],["other","other@example.invalid",other]]){
 db.prepare("INSERT INTO network_members(id,display_name,status,created_at) VALUES(?,?,'ACTIVE',?)").run(mid,mid,now);
 db.prepare("INSERT INTO network_password_accounts(member_id,email,password_hash,salt,verified_at,updated_at) VALUES(?,?,?,?,?,?)").run(mid,e,"a".repeat(64),"b".repeat(32),now,now);
 db.prepare("INSERT INTO customer_account_consents(member_id,terms_version,accepted_at) VALUES(?,?,?)").run(mid,"BRUA1-CUSTOMER-ACCOUNT-V1",now);
 db.prepare("INSERT INTO network_sessions(token_hash,member_id,expires_at) VALUES(?,?,?)").run(scopedHash(t,"customer"),mid,now+3600);
 }
 const env={NETWORK_DB:adapter,ORDERS_DB:adapter,STRIPE_BUYER_TEST_ENABLED:"true",LIVE_CHECKOUT_ENABLED:"false",STRIPE_TEST_OWNER_EMAIL:email};
 for(const [tier,subtotal,id] of [["premium",5999,"22222222-2222-4222-8222-222222222222"],["unlimited",9999,"33333333-3333-4333-8333-333333333333"]]){
 let session;
 const stripe={create:async o=>{assert.equal(o.subtotal,subtotal);return session={id:"cs_test_"+tier,livemode:false,mode:"payment",client_reference_id:o.id,metadata:{environment:"sandbox",test_purpose:"buyer_checkout",order_id:o.id,terms_hash:o.terms_hash},amount_subtotal:subtotal,currency:"usd",url:"https://checkout.stripe.com/c/pay/cs_test_"+tier,customer_details:{email},status:"complete",payment_status:"unpaid",amount_total:subtotal,total_details:{amount_tax:0,amount_discount:0,amount_shipping:0},automatic_tax:{enabled:true,status:"complete"},payment_intent:{id:"pi_"+tier,livemode:false,status:"succeeded",amount_received:subtotal,currency:"usd",latest_charge:{livemode:false,paid:true,captured:true,refunded:false,disputed:false,amount_refunded:0,amount:subtotal,currency:"usd"}},line_items:{has_more:false,data:[{quantity:1,amount_subtotal:subtotal,currency:"usd"}]}}},retrieve:async()=>session};
 const call=(path,x,t=token)=>buyerTestCheckout(new Request("https://brua1.com/api/stripe-test/"+path,{method:"POST",headers:{Origin:"https://brua1.com","X-BruA1-Request":"1","Content-Type":"application/json",Cookie:"__Host-brua1_customer="+t},body:JSON.stringify(x)}),env,{now,stripe});
 assert.equal((await call("create",{id,tier,accepted:true,termsHash:testTerms.sha256})).status,200);
 assert.equal((await call("audio",{id,format:"wav"})).status,409);
 assert.equal((await call("document",{id})).status,409);
 session.payment_status="paid";
 const event={id:"evt_"+tier,livemode:false,type:"checkout.session.completed",data:{object:{object:"checkout.session",id:session.id,livemode:false,metadata:session.metadata}}};
 assert.equal((await buyerVerifiedEvent(event,env,{stripe,now})).status,200);
 assert.equal((await (await buyerVerifiedEvent(event,env,{stripe,now})).json()).duplicate,true);
 assert.equal((await call("document",{id},other)).status,403);
 await checkTestDocument(await call("document",{id}),id,tier,subtotal);
 const summary=await (await call("reconcile",{id})).json();assert.deepEqual(summary.formats,["mp3","wav"]);assert.equal(summary.tier,tier);assert.equal(summary.total,subtotal);
 assert.equal((await call("audio",{id,format:"wav"},other)).status,403);
 assert.equal((await call("audio",{id,format:"flac"})).status,403);
 const mp3=await call("audio",{id,format:"mp3"});assert.equal(mp3.status,200);assert.equal(mp3.headers.get("content-type"),"audio/mpeg");
 for(let i=0;i<3;i++){const wav=await call("audio",{id,format:"wav"});assert.equal(wav.status,200);assert.equal(wav.headers.get("content-type"),"audio/wav");const bytes=new Uint8Array(await wav.arrayBuffer());assert.equal(new TextDecoder().decode(bytes.slice(0,4)),"RIFF");assert.equal(new TextDecoder().decode(bytes.slice(8,12)),"WAVE");assert.equal(bytes.length,16044);}
 assert.equal((await call("audio",{id,format:"wav"})).status,403);
 session.payment_intent.latest_charge.amount_refunded=1;
 const refund={id:"evt_refund_"+tier,livemode:false,type:"charge.refunded",data:{object:{livemode:false,payment_intent:session.payment_intent.id}}};
 assert.equal((await buyerVerifiedEvent(refund,env,{stripe,now})).status,200);
 assert.equal((await call("document",{id})).status,404);
 assert.equal((await call("audio",{id,format:"mp3"})).status,404);
 assert.equal((await call("audio",{id,format:"wav"})).status,404);
 }
 db.close();
});
