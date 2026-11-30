import test from "node:test";
import assert from "node:assert/strict";
import {DatabaseSync} from "node:sqlite";
import fs from "node:fs";
import {ensureSandboxNetworkWebhook,receiveSandboxNetworkWebhook,processSandboxNetworkInbox,handleNetworkSandbox,handleDailyRenewalSandbox,refreshExistingDailyRenewal} from "../workers/brua1-checkout-sandbox/network-test.mjs";
import {NETWORK_EVENTS} from "../workers/brua1-music-network/reconcile-inbox.mjs";
import {SUBSCRIPTION_EVENTS} from "../fulfillment/paypal-webhook-provision.mjs";
const url="https://brua1-checkout-sandbox.a1productions0527.workers.dev/api/network-webhook";
function adapter(db){
 function wrap(sql,args=[]){return {bind(...a){return wrap(sql,a)},first:async()=>db.prepare(sql).get(...args)||null,all:async()=>({results:db.prepare(sql).all(...args)}),run:async()=>({meta:{changes:Number(db.prepare(sql).run(...args).changes)}})};}
 return {prepare:wrap,batch:async items=>{db.exec("BEGIN");try{const out=[];for(const i of items)out.push(await i.run());db.exec("COMMIT");return out;}catch(e){db.exec("ROLLBACK");throw e;}}};
}
test("sandbox registers all ten events, verifies signature, automatically grants access, dedupes, and reconciles refund",async()=>{
 const db=new DatabaseSync(":memory:");db.exec(fs.readFileSync("workers/brua1-music-network/schema.sql","utf8"));
 try{
 const env={PAYPAL_ENVIRONMENT:"sandbox",ORDERS_DB:adapter(db)},now=Math.floor(Date.now()/1000),sub="I-TEST123456",plan="P-"+"A".repeat(24),custom="custom-id",saleId="SALE123456",refundId="REFUND123456",webhookId="WEBHOOK123456";
 db.prepare("INSERT INTO network_members VALUES('m','Test','ACTIVE',?)").run(now);
 db.prepare("INSERT INTO network_billing_plans VALUES('monthly',?,499,'USD',1)").run(plan);
 db.prepare("INSERT INTO network_enrollments(id,member_id,cycle,provider_plan_id,custom_id,provider_subscription_id,terms_version,created_at,status) VALUES('e','m','monthly',?,?,?,'V1',?,'APPROVAL_PENDING')").run(plan,custom,sub,now);
 const iso=t=>new Date(t*1000).toISOString(),last=iso(now-3600),next=iso(now+29*86400);
 let w=null,created=0,verified=true,paymentStatus="COMPLETED",subscriptionStatus="ACTIVE",refundCalls=0;
 const paypal=async(path,method="GET",body)=>{
  if(path==="/v1/notifications/webhooks"&&method==="GET")return {webhooks:w?[w]:[]};
  if(path==="/v1/notifications/webhooks"&&method==="POST"){created++;w={id:webhookId,...body};return w;}
  if(path==="/v1/notifications/webhooks/"+webhookId&&method==="GET")return w;
  if(path==="/v1/notifications/verify-webhook-signature"){assert.equal(body.webhook_id,webhookId);return {verification_status:verified?"SUCCESS":"FAILURE"};}
  if(path==="/v1/billing/subscriptions/"+sub)return {id:sub,plan_id:plan,custom_id:custom,status:subscriptionStatus,billing_info:{failed_payments_count:0,outstanding_balance:{currency_code:"USD",value:"0.0"},last_payment:{time:last,amount:{currency_code:"USD",value:"4.99"}},next_billing_time:next}};
  if(path.startsWith("/v1/billing/subscriptions/"+sub+"/transactions?"))return {transactions:[{id:saleId,status:paymentStatus,time:last,amount_with_breakdown:{gross_amount:{currency_code:"USD",value:"4.99"}}}]};
  if(path==="/v1/payments/refund/"+refundId)return {id:refundId,state:"completed",sale_id:saleId};
  if(path==="/v1/payments/sale/"+saleId)return {id:saleId,billing_agreement_id:sub,amount:{currency:"USD",total:"4.99"}};
  if(path==="/v1/payments/sale/"+saleId+"/refund"&&method==="POST"){refundCalls++;assert.deepEqual(body,{});return {id:refundId,sale_id:saleId,state:"completed",amount:{currency:"USD",total:"4.99"}};}
  throw Error("Unexpected provider operation "+path);
 };
 assert.deepEqual(NETWORK_EVENTS,SUBSCRIPTION_EVENTS);
 await assert.rejects(ensureSandboxNetworkWebhook({...env,PAYPAL_ENVIRONMENT:"live"},paypal),/Sandbox only/);
 assert.equal((await ensureSandboxNetworkWebhook(env,paypal)).events,10);
 await ensureSandboxNetworkWebhook(env,paypal);assert.equal(created,1);
 const receive=(id,type,resource)=>receiveSandboxNetworkWebhook(env,new Request(url,{method:"POST",headers:{"Content-Type":"application/json","paypal-transmission-id":"test","paypal-transmission-time":"test","paypal-cert-url":"https://example.invalid/cert","paypal-auth-algo":"test","paypal-transmission-sig":"test"},body:JSON.stringify({id,event_type:type,resource})}),paypal);
 verified=false;assert.equal((await receive("FORGED",NETWORK_EVENTS[1],{id:sub})).status,400);
 assert.equal(db.prepare("SELECT COUNT(*) AS n FROM network_verified_inbox").get().n,0);
 verified=true;
 paymentStatus="PENDING";
 assert.equal((await receive("ACTIVATED",NETWORK_EVENTS[1],{id:sub})).status,200);
 assert.equal(db.prepare("SELECT status FROM network_memberships WHERE member_id='m'").get().status,"PAST_DUE");
 assert.equal(db.prepare("SELECT status FROM network_verified_inbox WHERE event_id='ACTIVATED'").get().status,"NETWORK_RECONCILE_REQUIRED");
 assert.equal(db.prepare("SELECT outcome FROM network_verified_inbox WHERE event_id='ACTIVATED'").get().outcome,"NO_MATCHING_COMPLETED_PAYMENT");
 paymentStatus="COMPLETED";
 db.prepare("UPDATE network_verified_inbox SET next_attempt_at=0 WHERE event_id='ACTIVATED'").run();
 await processSandboxNetworkInbox(env,paypal);
 assert.equal(db.prepare("SELECT status FROM network_memberships WHERE member_id='m'").get().status,"ACTIVE");
 assert.equal(db.prepare("SELECT status FROM network_verified_inbox WHERE event_id='ACTIVATED'").get().status,"RECONCILED");
 await receive("ACTIVATED",NETWORK_EVENTS[1],{id:sub});
 assert.equal(db.prepare("SELECT COUNT(*) AS n FROM network_verified_inbox").get().n,1);
 await receive("PAID","PAYMENT.SALE.COMPLETED",{id:saleId,billing_agreement_id:sub});
 assert.equal(db.prepare("SELECT status FROM network_verified_inbox WHERE event_id='PAID'").get().status,"RECONCILED");
 const token="a".repeat(64),hash=Buffer.from(await crypto.subtle.digest("SHA-256",new TextEncoder().encode(token))).toString("hex");
 db.prepare("INSERT INTO network_sessions(token_hash,member_id,expires_at) VALUES(?,'m',?)").run(hash,now+3600);
 const refundRequest=(confirm=true)=>handleNetworkSandbox({env,path:"/api/network-test/refund",data:{sessionToken:token,cycle:"monthly",confirm},origin:new URL(url).origin,paypal});
 assert.equal((await refundRequest(false)).status,400);
 assert.equal((await refundRequest()).status,409);assert.equal(refundCalls,0);
 subscriptionStatus="CANCELLED";
 const reply=await refundRequest();
 assert.equal(reply.status,200);assert.equal((await reply.json()).refundConfirmed,true);assert.equal(refundCalls,1);
 // Refund response itself must not revoke: only signed callback + provider readback.
 assert.equal(db.prepare("SELECT status FROM network_memberships WHERE member_id='m'").get().status,"ACTIVE");
 await receive("CANCELLED","BILLING.SUBSCRIPTION.CANCELLED",{id:sub});
 const canceled=db.prepare("SELECT status,access_until FROM network_memberships WHERE member_id='m'").get();
 assert.equal(canceled.status,"CANCELED");
 assert.equal(canceled.access_until,Date.parse(next)/1000);
 assert.equal(db.prepare("SELECT status FROM network_verified_inbox WHERE event_id='CANCELLED'").get().status,"RECONCILED");
 // The synthetic paid member explicitly opts into community participation before chat.
 db.prepare("INSERT INTO network_profiles(member_id,display_name,directory_visible) VALUES(?,?,1)").run("m","Test");
 const chatRequest=()=>handleNetworkSandbox({env,path:"/api/network-test/chat",data:{sessionToken:token,cycle:"monthly"},origin:new URL(url).origin,paypal});
 const count=()=>db.prepare("SELECT COUNT(*) AS n FROM network_chat_messages").get().n;
 const initial=count(),paidChat=await chatRequest();
 assert.equal(paidChat.status,200);
 assert.deepEqual(await paidChat.json(),{sandbox:true,communityUnlocked:true,authorizationStatus:201});
 assert.equal(count(),initial+1);
 // Expiration is checked by the real community authorization route, not a browser flag.
 db.prepare("UPDATE network_memberships SET access_until=? WHERE member_id='m'").run(now-1);
 const expired=await chatRequest();
 assert.deepEqual(await expired.json(),{sandbox:true,communityUnlocked:false,authorizationStatus:401,reason:"ACTIVE_MEMBERSHIP_REQUIRED"});
 assert.equal(count(),initial+1);
 db.prepare("UPDATE network_memberships SET access_until=? WHERE member_id='m'").run(canceled.access_until);
 await receive("REFUND","PAYMENT.SALE.REFUNDED",{id:refundId});
 assert.equal(db.prepare("SELECT outcome FROM network_verified_inbox WHERE event_id='REFUND'").get().outcome,"PAYMENT_READBACK_PENDING");
 paymentStatus="REFUNDED";
 db.prepare("UPDATE network_verified_inbox SET next_attempt_at=0 WHERE event_id='REFUND'").run();
 await processSandboxNetworkInbox(env,paypal);
 assert.equal(db.prepare("SELECT status FROM network_verified_inbox WHERE event_id='REFUND'").get().status,"RECONCILED");
 assert.equal(db.prepare("SELECT subscription_hint FROM network_verified_inbox WHERE event_id='REFUND'").get().subscription_hint,sub);
 assert.equal((await (await refundRequest()).json()).refundConfirmed,true);assert.equal(refundCalls,1);
 assert.equal(db.prepare("SELECT status FROM network_memberships WHERE member_id='m'").get().status,"SUSPENDED");
 assert.equal(db.prepare("SELECT access_until FROM network_memberships WHERE member_id='m'").get().access_until,0);
 const beforeCount=db.prepare("SELECT COUNT(*) AS n FROM network_chat_messages").get().n;
 const chat=await handleNetworkSandbox({env,path:"/api/network-test/chat",data:{sessionToken:token,cycle:"monthly"},origin:new URL(url).origin,paypal});
 assert.equal(chat.status,200);
 assert.deepEqual(await chat.json(),{sandbox:true,communityUnlocked:false,authorizationStatus:401,reason:"ACTIVE_MEMBERSHIP_REQUIRED"});
 assert.equal(db.prepare("SELECT COUNT(*) AS n FROM network_chat_messages").get().n,beforeCount);

 }finally{db.close();}
});

test("annual and monthly sandbox plans remain separate, exact and idempotent",async()=>{
 const {ensurePlan}=await import("../workers/brua1-checkout-sandbox/network-test.mjs");
 const name="BruA1 Music Network SANDBOX QA",product={id:"PROD-"+"A".repeat(17),name,type:"SERVICE"},plans=[];
 const paypal=async(path,method="GET",body,key)=>{
  if(path.startsWith("/v1/catalogs/products?"))return {products:[product]};
  if(path==="/v1/catalogs/products/"+product.id)return product;
  if(path.startsWith("/v1/billing/plans?"))return {plans};
  if(path==="/v1/billing/plans"&&method==="POST"){assert.ok(key);const plan={...body,id:"P-"+String(plans.length+1).repeat(24)};plans.push(plan);return plan;}
  if(path.startsWith("/v1/billing/plans/"))return plans.find(p=>path.endsWith(p.id));
  throw Error("Unexpected provider call");
 };
 const monthly=await ensurePlan(paypal,"monthly"),annual=await ensurePlan(paypal,"annual");
 assert.notEqual(monthly,annual);
 assert.equal(await ensurePlan(paypal,"monthly"),monthly);assert.equal(await ensurePlan(paypal,"annual"),annual);
 assert.equal(plans.length,2);
 assert.deepEqual(plans.map(p=>[p.billing_cycles[0].frequency.interval_unit,p.billing_cycles[0].pricing_scheme.fixed_price.value]),[["MONTH","4.99"],["YEAR","49.99"]]);
 const daily=await ensurePlan(paypal,"daily");
 assert.notEqual(daily,monthly);assert.notEqual(daily,annual);
 assert.equal(await ensurePlan(paypal,"daily"),daily);
 assert.equal(plans.length,3);assert.equal(plans[2].billing_cycles[0].frequency.interval_unit,"DAY");assert.equal(plans[2].billing_cycles[0].total_cycles,3);
 await assert.rejects(ensurePlan(paypal,"weekly"),/Invalid test cycle/);
 plans[1].billing_cycles[0].pricing_scheme.fixed_price.value="4.99";
 await assert.rejects(ensurePlan(paypal,"annual"),/Wrong sandbox plan/);
});

test("daily renewal QA requires distinct signed settled payments and retains evidence without a browser session",async(t)=>{
 const db=new DatabaseSync(":memory:");
 db.exec(fs.readFileSync("workers/brua1-music-network/schema.sql","utf8"));
 db.exec(fs.readFileSync("workers/brua1-checkout-sandbox/schema-matrix.sql","utf8"));
 try{
  const now=Math.floor(Date.now()/1000),firstAt=now-25*3600,renewedAt=firstAt+86400;
  const origin=new URL(url).origin,sub="I-DAILY123456",plan="P-"+"D".repeat(24),custom="daily-test-qa",iso=x=>new Date(x*1000).toISOString();
  let last=firstAt,next=firstAt+86400,providerStatus="ACTIVE",transactions=[],cancelCalls=0;
  t.mock.method(Date,"now",()=> (firstAt+3600)*1000);
  db.prepare("INSERT INTO network_daily_renewal_qa(singleton,request_id,provider_plan_id,provider_subscription_id,created_at) VALUES(1,?,?,?,?)").run(custom,plan,sub,firstAt-60);
  const env={PAYPAL_ENVIRONMENT:"sandbox",ORDERS_DB:adapter(db)};
  const paypal=async(path,method="GET")=>{
   if(path==="/v1/billing/subscriptions/"+sub)return {id:sub,plan_id:plan,custom_id:custom,status:providerStatus,billing_info:{failed_payments_count:0,outstanding_balance:{currency_code:"USD",value:"0.00"},last_payment:{time:iso(last),amount:{currency_code:"USD",value:"4.99"}},next_billing_time:iso(next)}};
   if(path.startsWith("/v1/billing/subscriptions/"+sub+"/transactions?"))return {transactions};
   if(path==="/v1/billing/subscriptions/"+sub+"/cancel"&&method==="POST"){cancelCalls++;providerStatus="CANCELLED";return {};}
   throw Error("Unexpected provider operation "+path);
  };
  const call=(action="check",data={})=>handleDailyRenewalSandbox({env,path:"/api/renewal-test/"+action,data,origin,paypal});
  const payment=(id,at)=>({id,time:iso(at),status:"COMPLETED",amount_with_breakdown:{gross_amount:{currency_code:"USD",value:"4.99"}}});
  const signed=(id)=>db.prepare("INSERT INTO network_verified_inbox(event_id,event_type,resource_id,subscription_hint,next_attempt_at) VALUES(?,'PAYMENT.SALE.COMPLETED',?,?,?)").run("EVENT-"+id,id,sub,now);
  transactions=[payment("FIRST",firstAt)];
  assert.equal((await (await call()).json()).firstPaymentVerified,false);
  signed("FIRST");
  const first=await (await call()).json();
  assert.equal(first.firstPaymentVerified,true);assert.equal(first.firstAccessUntil,next);assert.equal(first.renewalVerified,false);
  // Subsequent request has no session token. Only server-stored binding is used.
  t.mock.method(Date,"now",()=>now*1000);
  last=renewedAt;next=last+86400;transactions.push(payment("SECOND",last));
  assert.equal((await (await call()).json()).renewalVerified,false);
  signed("SECOND");
  const automatic=await refreshExistingDailyRenewal(env,async(path,method="GET",body)=>{assert.equal(method,"GET");assert.equal(body,undefined);return paypal(path,method)});
  assert.equal(automatic.renewalVerified,true);
  assert.equal((await refreshExistingDailyRenewal(env,()=>{throw Error("No provider call after verified")})).state,"VERIFIED");
  const result=await (await call()).json();
  assert.equal(result.renewalVerified,true);assert.equal(result.completedPayments,2);assert.equal(result.signedPaymentEvents,2);assert.equal(result.renewalAccessUntil,next);
  assert.equal((await (await call()).json()).renewalVerified,true);
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM network_members").get().n,0);
  assert.equal((await call("start",{sandboxAcknowledged:true})).status,409);
  assert.equal((await call("cancel")).status,400);
  assert.equal((await (await call("cancel",{confirm:true})).json()).cancellationConfirmed,true);assert.equal(cancelCalls,1);
  assert.equal((await (await call("cancel",{confirm:true})).json()).cancellationConfirmed,true);assert.equal(cancelCalls,1);
  await assert.rejects(handleDailyRenewalSandbox({env:{...env,PAYPAL_ENVIRONMENT:"live"},path:"/api/renewal-test/check",data:{},origin,paypal}),/Sandbox only/);
 }finally{db.close();}
});

test("automatic renewal poll never initializes a subscription or touches live environment",async()=>{
 const db=new DatabaseSync(":memory:");
 try{
 db.exec(fs.readFileSync("workers/brua1-checkout-sandbox/schema-matrix.sql","utf8"));
 const env={PAYPAL_ENVIRONMENT:"sandbox",ORDERS_DB:adapter(db)};
 const noCalls=()=>{throw Error("Unexpected provider call")};
 assert.equal((await refreshExistingDailyRenewal(env,noCalls)).state,"NOT_STARTED");
 await assert.rejects(refreshExistingDailyRenewal({...env,PAYPAL_ENVIRONMENT:"live"},noCalls),/Sandbox only/);
 }finally{db.close();}
});
