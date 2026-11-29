import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import {DatabaseSync} from "node:sqlite";
import {checkProductionNetworkBinding,processProductionNetworkInbox} from "../fulfillment/production-network-reconciliation.mjs";
import {productionReconciliationBroker,networkProviderOperation} from "../fulfillment/network-paypal-broker.mjs";
function adapter(db){
 function wrap(sql,args=[]){return {bind(...a){return wrap(sql,a)},first:async()=>db.prepare(sql).get(...args)||null,all:async()=>({results:db.prepare(sql).all(...args)}),run:async()=>({meta:{changes:Number(db.prepare(sql).run(...args).changes)}})};}
 return {prepare:wrap,batch:async items=>{db.exec("BEGIN");try{const out=[];for(const i of items)out.push(await i.run());db.exec("COMMIT");return out;}catch(e){db.exec("ROLLBACK");throw e;}}};
}
test("production inbox reconciles verified activation, renewal and reversal across isolated databases while enrollment is locked",async()=>{
 const orders=new DatabaseSync(":memory:"),network=new DatabaseSync(":memory:");
 try{
 orders.exec("CREATE TABLE commerce_webhook_inbox(event_id TEXT PRIMARY KEY,event_type TEXT,resource_id TEXT,received_at TEXT,status TEXT)");
 orders.exec(fs.readFileSync("fulfillment/network-inbox-production.sql","utf8"));
 network.exec(fs.readFileSync("workers/brua1-music-network/schema.sql","utf8"));
 let now=Math.floor(Date.now()/1000),last=now-60,next=last+30*86400,tx="SALE1",state="COMPLETED",calls=0;
 const sub="I-TEST123456",plan="P-3058357093604013FNMCTNIQ",custom="12345678-1234-1234-1234-123456789abc",iso=x=>new Date(x*1000).toISOString();
 network.prepare("INSERT INTO network_billing_plans VALUES('monthly',?,499,'USD',0)").run(plan);
 network.prepare("INSERT INTO network_billing_plans VALUES('annual','P-3PD2803530443734KNMCTNIY',4999,'USD',0)").run();
 network.prepare("INSERT INTO network_members VALUES('m','Paid fixture','ACTIVE',?)").run(now);
 network.prepare("INSERT INTO network_members VALUES('beta','Beta fixture','ACTIVE',?)").run(now);
 network.prepare("INSERT INTO network_memberships VALUES('beta',NULL,'TRIAL',?,?)").run(now+86400,now);
 network.prepare("INSERT INTO network_enrollments(id,member_id,cycle,provider_plan_id,custom_id,provider_subscription_id,terms_version,created_at,status) VALUES('e','m','monthly',?,?,?,'V1',?,'APPROVAL_PENDING')").run(plan,custom,sub,now);
 const env={PAYPAL_ENVIRONMENT:"live",NETWORK_RECONCILIATION_ENABLED:"true",NETWORK_SUBSCRIPTION_ENROLLMENT_ENABLED:"false",PAYPAL_CLIENT_ID:"fixture",PAYPAL_CLIENT_SECRET:"fixture",NETWORK_DB:adapter(network),ORDERS_DB:adapter(orders)};
 const transport=async(url,opts)=>{
  calls++;assert.ok(url.startsWith("https://api-m.paypal.com/"));
  const p=new URL(url).pathname;
  if(p==="/v1/oauth2/token"){assert.equal(opts.method,"POST");return Response.json({access_token:"fixture"});}
  assert.equal(opts.method,"GET","reconciliation may not mutate provider");
  if(p==="/v1/billing/subscriptions/"+sub)return Response.json({id:sub,plan_id:plan,custom_id:custom,status:"ACTIVE",billing_info:{failed_payments_count:0,outstanding_balance:{currency_code:"USD",value:"0.0"},last_payment:{time:iso(last),amount:{currency_code:"USD",value:"4.99"}},next_billing_time:iso(next)}});
  if(p.endsWith("/transactions"))return Response.json({transactions:[{id:tx,status:state,time:iso(last),amount_with_breakdown:{gross_amount:{currency_code:"USD",value:"4.99"}}}]});
  if(p==="/v1/payments/sale/"+tx)return Response.json({id:tx,billing_agreement_id:sub});
  throw Error("Unexpected provider endpoint");
 };
 const add=(id,type,resource,status="NETWORK_RECONCILE_REQUIRED")=>orders.prepare("INSERT INTO commerce_webhook_inbox VALUES(?,?,?,?,?)").run(id,type,resource,iso(now),status);
 const membership=()=>network.prepare("SELECT status,access_until FROM network_memberships WHERE member_id='m'").get();
 const before=await checkProductionNetworkBinding(env);assert.equal(before.boundEnrollments,1);assert.equal(before.enrollmentEnabled,false);assert.equal(before.queueReady,true);
 await assert.rejects(processProductionNetworkInbox({...env,NETWORK_RECONCILIATION_ENABLED:"false"},now,transport),/closed/);
 await assert.rejects(networkProviderOperation(env,"create",{},transport),/closed/);assert.equal(calls,0);
 add("ignored","BILLING.SUBSCRIPTION.ACTIVATED",sub,"UNVERIFIED");
 add("commerce","PAYMENT.CAPTURE.COMPLETED","CAPTURE");
 add("unbound","BILLING.SUBSCRIPTION.CREATED","I-UNBOUND123");
 add("activate","BILLING.SUBSCRIPTION.ACTIVATED",sub);
 await processProductionNetworkInbox(env,now,transport);
 assert.equal(membership().status,"ACTIVE");assert.equal(membership().access_until,next);
 assert.equal(orders.prepare("SELECT COUNT(*) AS n FROM network_verified_inbox").get().n,2);
 assert.equal(orders.prepare("SELECT outcome FROM network_verified_inbox WHERE event_id='unbound'").get().outcome,"BINDING_PENDING");
 const prior=next;
 // Simulate renewal with historical initial payment and a new settled sale now.
 // Keep last payment within the real broker's permitted readback window.
 last=now-10;next=last+31*86400;tx="SALE2";assert.ok(next>prior);
 add("renew","PAYMENT.SALE.COMPLETED",tx);
 await processProductionNetworkInbox(env,now,transport);
 assert.equal(membership().status,"ACTIVE");assert.equal(membership().access_until,next);
 const rev=network.prepare("SELECT revision FROM network_subscription_ledger WHERE member_id='m'").get().revision;
 await processProductionNetworkInbox(env,now,transport);
 assert.equal(network.prepare("SELECT revision FROM network_subscription_ledger WHERE member_id='m'").get().revision,rev);
 state="REVERSED";add("reverse","PAYMENT.SALE.REVERSED",tx);
 await processProductionNetworkInbox(env,now,transport);
 assert.equal(membership().status,"SUSPENDED");assert.equal(membership().access_until,0);
 assert.equal(orders.prepare("SELECT status FROM network_verified_inbox WHERE event_id='reverse'").get().status,"RECONCILED");
 assert.equal(network.prepare("SELECT status FROM network_memberships WHERE member_id='beta'").get().status,"TRIAL");
 assert.equal(network.prepare("SELECT COUNT(*) AS n FROM network_enrollments").get().n,1);
 assert.equal(orders.prepare("SELECT status FROM commerce_webhook_inbox WHERE event_id='commerce'").get().status,"NETWORK_RECONCILE_REQUIRED");
 await assert.rejects(productionReconciliationBroker({...env,NETWORK_RECONCILIATION_ENABLED:"false"},transport).readSubscription({}),/closed/);
 }finally{orders.close();network.close();}
});
