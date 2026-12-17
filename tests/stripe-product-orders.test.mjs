import test from "node:test";
import assert from "node:assert/strict";
import {DatabaseSync} from "node:sqlite";
import {readFileSync} from "node:fs";
import {createHash,createHmac} from "node:crypto";
import {scopedHash} from "../workers/brua1-music-network/password-auth.mjs";
import {productOffer,acceptProductOrder} from "../fulfillment/stripe-product-orders.mjs";
import {stripeProductProvider,beginStripeProduct,verifiedProductPayment,reconcileStripeProduct,ownedStripeOrder} from "../fulfillment/stripe-product-payment.mjs";
import {stripePrivateAudio} from "../fulfillment/stripe-product-delivery.mjs";
import {issueStripeLicense,stripeLicenseDocument} from "../fulfillment/stripe-product-issuance.mjs";
import {stripeProductWebhook} from "../fulfillment/stripe-product-webhook.mjs";
import {stripeProductEvent} from "../fulfillment/stripe-product-events.mjs";
const sha=x=>createHash("sha256").update(x).digest("hex");
test("product assent binds exact approved terms and publishing schedule to verified buyer and immutable server price",async()=>{
 const db=new DatabaseSync(":memory:");
 for(const p of ["workers/brua1-music-network/schema.sql","fulfillment/commerce-schema-staging.sql","fulfillment/publishing-schedules-staging.sql","fulfillment/checkout-ledger-staging.sql","fulfillment/stripe-order-ledger.sql"])db.exec(readFileSync(p,"utf8"));
 const adapter={prepare(sql){return{bind(...args){const s=db.prepare(sql);return{first:async()=>s.get(...args)||null,run:async()=>({meta:{changes:Number(s.run(...args).changes)}})}}}}};
 const now=1796487211,id="11111111-1111-4111-8111-111111111111",token="a".repeat(64),other="b".repeat(64),terms="Fixture approved terms only",schedule="Fixture schedule only",version="BRUA1-LEGAL-APPROVED-FIXTURE",sv="FIXTURE-V1",pid="BRUA1-INS-0001";
 for(const [mid,email,t] of [["buyer","buyer@example.invalid",token],["other","other@example.invalid",other]]){
 db.prepare("INSERT INTO network_members(id,display_name,status,created_at) VALUES(?,?,'ACTIVE',?)").run(mid,mid,now);
 db.prepare("INSERT INTO network_password_accounts(member_id,email,password_hash,salt,verified_at,updated_at) VALUES(?,?,?,?,?,?)").run(mid,email,"a".repeat(64),"b".repeat(32),now,now);
 db.prepare("INSERT INTO customer_account_consents(member_id,terms_version,accepted_at) VALUES(?,?,?)").run(mid,"BRUA1-CUSTOMER-ACCOUNT-V1",now);
 db.prepare("INSERT INTO network_sessions(token_hash,member_id,expires_at) VALUES(?,?,?)").run(scopedHash(t,"customer"),mid,now+3600);
 }
 db.prepare("INSERT INTO commerce_products(product_id,title,sale_enabled,rights_cleared,independent_qa_pass) VALUES(?,'Fixture Track',1,1,1)").run(pid);
 for(const f of ["mp3","wav"])db.prepare("INSERT INTO commerce_audio_assets(product_id,format,r2_object_key,private_r2_qa_pass,independent_qa_pass,rights_cleared,size_bytes,content_sha256) VALUES(?,?,?,1,1,1,100,?)").run(pid,f,"fixture-"+f,"a".repeat(64));
 db.prepare("INSERT INTO commerce_approved_terms VALUES(?,?,?,?)").run(version,sha(terms),terms,"fixture");
 db.prepare("INSERT INTO commerce_publishing_schedules VALUES(?,?,?,?,?)").run(pid,sv,sha(schedule),schedule,"fixture");
 const flags=["CHECKOUT_ROUTES_ENABLED","LIVE_CHECKOUT_ENABLED","LICENSE_ISSUANCE_ENABLED","REAL_AUDIO_DELIVERY_ENABLED","MERCHANT_IDENTITY_VERIFIED","FINAL_TERMS_PUBLISHED","OWNER_FINAL_GO_LIVE_SIGNOFF","RIGHTS_REVIEW_COMPLETED","DELIVERY_INTEGRATION_QA_PASS","PRODUCTION_STRIPE_QA_PASS","WEBHOOK_SIGNATURE_QA_PASS","REFUND_AND_DISPUTE_QA_PASS","BUYER_RECEIPT_SERVICE_QA_PASS","PRIVACY_AND_REFUND_POLICY_APPROVED","TAX_CONFIGURATION_VERIFIED","LOCAL_OCCUPATIONAL_LICENSE_VERIFIED"];
 const env={LOCAL_SALES_TAX_REGISTRATION_VERIFIED:"true",BEAT_TAX_CODES_APPROVED:"true",BEAT_TAX_CODE_BASIC:"txcd_00000001",BEAT_TAX_CODE_PREMIUM:"txcd_00000002",BEAT_TAX_CODE_UNLIMITED:"txcd_00000003",...Object.fromEntries(flags.map(x=>[x,"true"])),STRIPE_ENVIRONMENT:"live",AGREEMENT_STATUS:"LEGAL_APPROVED",APPROVED_TERMS_VERSION:version,APPROVED_TERMS_SHA256:sha(terms),APPROVED_PUBLISHING_SCHEDULE_VERSION:sv,STRIPE_LIVE_SECRET:"sk_live_fixture",STRIPE_LIVE_WEBHOOK_SECRET:"whsec_fixture",ORDERS_DB:adapter,NETWORK_DB:adapter,INSTRUMENTAL_MASTERS:{}};
 const req=(t=token,origin="https://brua1.com")=>new Request("https://brua1.com/api/stripe-product/offer",{method:"POST",headers:{Origin:origin,"X-BruA1-Request":"1",Cookie:"__Host-brua1_customer="+t}});
 const input={id,productId:pid,tier:"premium",accepted:true};
 const o=await productOffer(req(),env,input,{now});assert.equal(o.priceCents,5999);assert.deepEqual(o.formats,["mp3","wav"]);assert.equal(o.termsText,terms);assert.equal(o.scheduleText,schedule);
 const assent={...input,offerHash:o.offerHash,priceCents:1,buyerEmail:"forged@example.invalid"};
 await assert.rejects(acceptProductOrder(req(),{...env,LIVE_CHECKOUT_ENABLED:"false"},assent,{now}));
 await assert.rejects(acceptProductOrder(req(""),env,assent,{now}));
 await assert.rejects(acceptProductOrder(req(token,"https://evil.invalid"),env,assent,{now}));
 await assert.rejects(acceptProductOrder(req(),env,{...assent,accepted:false},{now}));
 await assert.rejects(acceptProductOrder(req(),env,{...assent,offerHash:"0".repeat(64)},{now}));
 const a=await acceptProductOrder(req(),env,assent,{now});assert.equal(a.priceCents,5999);assert.equal(a.paymentCreated,false);
 assert.deepEqual(await acceptProductOrder(req(),env,assent,{now:now+1}),a);
 await assert.rejects(acceptProductOrder(req(other),env,assent,{now}));
 const row=db.prepare("SELECT * FROM stripe_product_orders").get();assert.equal(row.buyer_email,"buyer@example.invalid");assert.equal(row.terms_text,terms);assert.equal(row.schedule_text,schedule);
 assert.throws(()=>db.exec("UPDATE stripe_product_orders SET subtotal=2999,tier='basic'"));
 const session={id:"cs_live_fixture",livemode:true,mode:"payment",client_reference_id:id,metadata:{order_id:id,product_id:pid,tier:"premium",offer_hash:o.offerHash},amount_subtotal:5999,currency:"usd",url:"https://checkout.stripe.com/c/pay/fixture",status:"open",payment_status:"unpaid"};
 const provider={create:async()=>session,retrieve:async()=>session};
 // Synthetic codes and a local transport only. Never submit these examples to Stripe.
 const order=db.prepare("SELECT * FROM stripe_product_orders WHERE id=?").get(id);
 for(const change of [{LOCAL_SALES_TAX_REGISTRATION_VERIFIED:"false"},{BEAT_TAX_CODES_APPROVED:undefined},
   {["BEAT_TAX_CODE_"+order.tier.toUpperCase()]:"txcd_10202000"},
   {["BEAT_TAX_CODE_"+order.tier.toUpperCase()]:"invalid"}]){
   await assert.rejects(beginStripeProduct(req(),{...env,...change},id,{provider,now}),/Beat tax review pending/);
   assert.equal(db.prepare("SELECT status FROM stripe_product_orders WHERE id=?").get(id).status,"ACCEPTED");
 }
 for(const [tier,expected] of [["basic","txcd_00000001"],["premium","txcd_00000002"],["unlimited","txcd_00000003"]]){
   const local=stripeProductProvider(env,async(_url,{body})=>{
     assert.equal(body.get("line_items[0][price_data][product_data][tax_code]"),expected);
     assert.equal(body.get("automatic_tax[enabled]"),"true");
     return Response.json({livemode:true});
   });
   await local.create({...order,tier});
 }
 assert.equal((await beginStripeProduct(req(),env,id,{provider,now})).url,session.url);
 const pending=await ownedStripeOrder(req(),env,id,now);
 await assert.rejects(reconcileStripeProduct(env,pending,{provider,now}));
 Object.assign(session,{status:"complete",payment_status:"paid",customer_details:{email:"buyer@example.invalid"},amount_total:5999,total_details:{amount_tax:0,amount_discount:0,amount_shipping:0},automatic_tax:{enabled:true,status:"complete"},payment_intent:{id:"pi_fixture",livemode:true,status:"succeeded",currency:"usd",amount_received:5999,latest_charge:{livemode:true,paid:true,captured:true,refunded:false,disputed:false,amount_refunded:0,amount:5999,currency:"usd"}},line_items:{has_more:false,data:[{quantity:1,amount_subtotal:5999,currency:"usd"}]}});
 assert.equal(verifiedProductPayment(session,pending),true);
 assert.equal(verifiedProductPayment({...session,livemode:false},pending),false);
 assert.equal(verifiedProductPayment({...session,metadata:{...session.metadata,product_id:"BRUA1-INS-0002"}},pending),false);
 assert.equal(verifiedProductPayment({...session,amount_total:1},pending),false);
 const paid=await reconcileStripeProduct(env,pending,{provider,now});assert.equal(paid.status,"PAID");
 await assert.rejects(stripePrivateAudio(req(),env,{id,format:"mp3"},{provider,now}));
 const event={id:"evt_paid_fixture",type:"checkout.session.completed",livemode:true,data:{object:{object:"checkout.session",id:session.id,livemode:true,metadata:session.metadata}}};
 const send=async(e,key=env.STRIPE_LIVE_WEBHOOK_SECRET,stamp=now,mutate=false)=>{const body=JSON.stringify(e),sig=createHmac("sha256",key).update(stamp+"."+body).digest("hex");return stripeProductWebhook(new Request("https://brua1.com/api/stripe/webhook",{method:"POST",headers:{"Stripe-Signature":"t="+stamp+",v1="+sig},body:mutate?body+" ":body}),env,{now,dispatch:(evt,settings,opts)=>stripeProductEvent(evt,settings,{...opts,provider})});};
 assert.equal((await send(event,"whsec_wrong")).status,400);
 assert.equal((await send(event,env.STRIPE_LIVE_WEBHOOK_SECRET,now-301)).status,400);
 assert.equal((await send(event,env.STRIPE_LIVE_WEBHOOK_SECRET,now,true)).status,400);
 assert.equal((await send({...event,livemode:false})).status,400);
 assert.equal(db.prepare("SELECT COUNT(*) n FROM stripe_product_licenses").get().n,0);
 const accepted=await send(event);assert.equal(accepted.status,200);assert.equal((await accepted.json()).disposition,"issued");
 const repeated=await send(event);assert.equal((await repeated.json()).duplicate,true);
 const l=await issueStripeLicense(env,id,{provider,now});assert.equal(l.documentHash,db.prepare("SELECT document_hash FROM stripe_product_licenses WHERE order_id=?").get(id).document_hash);
 const doc=await stripeLicenseDocument(req(),env,id,{provider,now});const body=await doc.text();assert.equal(sha(body),l.documentHash);assert.match(body,/BruA1 LLC/);assert.match(body,/Fixture approved terms only/);assert.match(body,/Fixture schedule only/);assert.match(body,/buyer@example.invalid/);
 await assert.rejects(stripeLicenseDocument(req(other),env,id,{provider,now}));
 assert.equal(db.prepare("SELECT COUNT(*) n FROM stripe_product_licenses").get().n,1);
 assert.throws(()=>db.exec("UPDATE stripe_product_licenses SET document_text='tampered'"));
 db.exec("UPDATE commerce_audio_assets SET size_bytes=2048");
 let reads=0;env.INSTRUMENTAL_MASTERS={get:async key=>{reads++;assert.equal(key,"fixture-wav");return {size:2048,customMetadata:{sha256:"a".repeat(64)},body:new Response(new Uint8Array(2048)).body};}};
 await assert.rejects(stripePrivateAudio(req(other),env,{id,format:"wav"},{provider,now}));
 await assert.rejects(stripePrivateAudio(req(),env,{id,format:"flac"},{provider,now}));
 assert.equal(reads,0);
 for(let i=0;i<3;i++){const r=await stripePrivateAudio(req(),env,{id,format:"wav"},{provider,now});assert.equal(r.status,200);assert.equal((await r.arrayBuffer()).byteLength,2048);}
 await assert.rejects(stripePrivateAudio(req(),env,{id,format:"wav"},{provider,now}));
 session.payment_intent.latest_charge.amount_refunded=1;
 const refund={id:"evt_refund_fixture",type:"charge.refunded",livemode:true,data:{object:{payment_intent:"pi_fixture",livemode:true}}};
 env.LOCAL_SALES_TAX_REGISTRATION_VERIFIED="false"; // Pausing sales must not block refunds.
 const rr=await send(refund);assert.equal(rr.status,200);assert.equal((await rr.json()).disposition,"revoked");
 assert.equal(db.prepare("SELECT status FROM stripe_product_licenses WHERE order_id=?").get(id).status,"REVOKED");
 await assert.rejects(stripeLicenseDocument(req(),env,id,{provider,now}));
 await assert.rejects(stripePrivateAudio(req(),env,{id,format:"wav"},{provider,now}));
 assert.equal((await (await send(refund)).json()).duplicate,true);
 assert.equal(db.prepare("SELECT status FROM stripe_product_orders WHERE id=?").get(id).status,"REVOKED");
 assert.throws(()=>db.exec("UPDATE stripe_product_orders SET status='PAID'"));
 await assert.rejects(acceptProductOrder(req(),env,assent,{now}));
 db.close();
});
