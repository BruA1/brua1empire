import test from "node:test";
import assert from "node:assert/strict";
import {provisionWebhook,auditExistingWebhook,extendExistingWebhookForNetwork,SUBSCRIPTION_EVENTS} from "../fulfillment/paypal-webhook-provision.mjs";
const env={PAYPAL_ENVIRONMENT:"live",LIVE_CHECKOUT_ENABLED:"false",CHECKOUT_ROUTES_ENABLED:"false",REAL_AUDIO_DELIVERY_ENABLED:"false",PAYPAL_CLIENT_ID:"fixture",PAYPAL_CLIENT_SECRET:"fixture"};
const webhook={id:"TESTWEBHOOK123",url:"https://brua1-checkout-production.a1productions0527.workers.dev/api/paypal/webhook",event_types:["PAYMENT.CAPTURE.COMPLETED","PAYMENT.CAPTURE.REFUNDED","PAYMENT.CAPTURE.REVERSED","CUSTOMER.DISPUTE.CREATED"].map(name=>({name}))};
test("registers exact webhook and reads it back without accessing payment endpoints",async()=>{
 let created=0;let found=false;
 const transport=async(url,opts)=>{
  if(url.endsWith("/token"))return Response.json({access_token:"fixture"});
  if(url.endsWith("/webhooks")&&opts.method==="POST"){created++;found=true;assert.deepEqual(JSON.parse(opts.body).event_types,webhook.event_types);return Response.json(webhook);}
  if(url.endsWith("/webhooks"))return Response.json({webhooks:found?[webhook]:[]});
  if(url.endsWith(webhook.id))return Response.json(webhook);
  throw Error("Unexpected API");
 };
 assert.equal((await provisionWebhook(env,transport)).verified,true);
 assert.equal((await provisionWebhook(env,transport)).verified,true);
 assert.equal(created,1);
 await assert.rejects(provisionWebhook({...env,LIVE_CHECKOUT_ENABLED:"true"},transport),/lock/);
});

test("read-only webhook inventory verifies existing ID and preserves commerce events",async()=>{
 const calls=[];
 const locked={...env,NETWORK_SUBSCRIPTION_ENROLLMENT_ENABLED:"false",PAYPAL_WEBHOOK_ID:webhook.id};
 let listing=[webhook], detail=webhook;
 const transport=async(url,opts)=>{
  calls.push([url,opts.method]);
  if(url.endsWith("/token"))return Response.json({access_token:"fixture"});
  assert.equal(opts.method,"GET");
  if(url.endsWith("/webhooks"))return Response.json({webhooks:listing});
  if(url.endsWith("/"+webhook.id))return Response.json(detail);
  throw Error("Unexpected API");
 };
 const result=await auditExistingWebhook(locked,transport);
 assert.equal(result.verified,true);
 assert.equal(result.webhookChanged,false);
 assert.equal(result.missingSubscriptionEvents.length,10);
 assert.equal(result.subscriptionEventCoverageComplete,false);
 assert.equal(calls.length,3);
 detail={...webhook,event_types:[...webhook.event_types,...result.missingSubscriptionEvents.map(name=>({name}))]};
 assert.equal((await auditExistingWebhook(locked,transport)).subscriptionEventCoverageComplete,true);
 detail={...webhook,event_types:[]};
 await assert.rejects(auditExistingWebhook(locked,transport),/commerce webhook mismatch/);
 listing=[webhook,webhook];
 await assert.rejects(auditExistingWebhook(locked,transport),/not uniquely/);
 const n=calls.length;
 await assert.rejects(auditExistingWebhook({...locked,NETWORK_SUBSCRIPTION_ENROLLMENT_ENABLED:"true"},transport),/lock/);
 assert.equal(calls.length,n);
 assert.ok(calls.every(([url,method])=>method==="GET"||url.endsWith("/token")&&method==="POST"));
});

test("live subscription webhook extension preserves all original events and is idempotent",async()=>{
 const locked={...env,NETWORK_SUBSCRIPTION_ENROLLMENT_ENABLED:"false",PAYPAL_WEBHOOK_ID:webhook.id};
 let detail={...webhook,event_types:[...webhook.event_types,{name:"PAYMENT.CAPTURE.PENDING"}]},patches=0;
 const transport=async(url,opts)=>{
  if(url.endsWith("/token"))return Response.json({access_token:"fixture"});
  if(url.endsWith("/webhooks")){assert.equal(opts.method,"GET");return Response.json({webhooks:[detail]});}
  assert.ok(url.endsWith("/"+webhook.id));
  if(opts.method==="PATCH"){
   patches++;
   const [op]=JSON.parse(opts.body);assert.equal(op.op,"replace");assert.equal(op.path,"/event_types");
   for(const e of detail.event_types)assert.ok(op.value.some(x=>x.name===e.name));
   detail={...detail,event_types:op.value};return Response.json(detail);
  }
  assert.equal(opts.method,"GET");return Response.json(detail);
 };
 const first=await extendExistingWebhookForNetwork(locked,transport);
 assert.equal(first.registeredSubscriptionEvents,10);assert.equal(first.subscriptionEventCoverageComplete,true);assert.equal(first.webhookChanged,true);
 assert.ok(SUBSCRIPTION_EVENTS.every(n=>detail.event_types.some(x=>x.name===n)));
 assert.equal((await extendExistingWebhookForNetwork(locked,transport)).webhookChanged,false);
 assert.equal(patches,1);
 await assert.rejects(extendExistingWebhookForNetwork({...locked,NETWORK_SUBSCRIPTION_ENROLLMENT_ENABLED:"true"},()=>{throw Error("Unexpected network")}),/lock/);
 await assert.rejects(extendExistingWebhookForNetwork({...locked,PAYPAL_WEBHOOK_ID:"WRONGWEBHOOK123"},transport),/not uniquely/);
 assert.equal(patches,1);
});
