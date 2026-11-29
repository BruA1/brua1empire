// Real PayPal SANDBOX test, guarded by existing checkout test key and sandbox-only environment.
// Shared membership enrollment/entitlement modules; isolated network_ tables in sandbox D1.
import {NETWORK_EVENTS,drainNetworkInbox} from "../brua1-music-network/reconcile-inbox.mjs";
import {beginEnrollment} from "../brua1-music-network/enrollment.mjs";
import {decideEntitlement} from "../brua1-music-network/subscription-entitlement.mjs";
import {redeemInvite} from "../brua1-music-network/auth.mjs";
import {networkRoute} from "../brua1-music-network/index.mjs";
const name="BruA1 Music Network SANDBOX QA",version="SANDBOX-QA-ONLY";
const specs=Object.freeze({daily:{label:"Daily renewal QA (3 cycles)",unit:"DAY",price:"4.99",cents:499,cycles:3,requestId:"brua1-network-sandbox-daily-qa-v1"},monthly:{label:"Monthly",unit:"MONTH",price:"4.99",cents:499,requestId:"brua1-network-sandbox-plan-v1"},annual:{label:"Annual",unit:"YEAR",price:"49.99",cents:4999,requestId:"brua1-network-sandbox-annual-v1"}});
const hex=b=>Array.from(b,x=>x.toString(16).padStart(2,"0")).join("");
const secret=()=>hex(crypto.getRandomValues(new Uint8Array(32)));
const hash=async x=>hex(new Uint8Array(await crypto.subtle.digest("SHA-256",new TextEncoder().encode(x))));
const stmt=(db,sql,...args)=>db.prepare(sql).bind(...args);
const first=(db,sql,...args)=>stmt(db,sql,...args).first();
const json=(data,status=200)=>Response.json(data,{status,headers:{"Cache-Control":"no-store","X-Content-Type-Options":"nosniff","Referrer-Policy":"no-referrer"}});
const WEBHOOK_ORIGIN="https://brua1-checkout-sandbox.a1productions0527.workers.dev",WEBHOOK_URL=WEBHOOK_ORIGIN+"/api/network-webhook";
const eventRef=/^[A-Za-z0-9_-]{1,128}$/,subRef=/^I-[A-Z0-9]{8,32}$/;
function sandboxOnly(env){if(env.PAYPAL_ENVIRONMENT!=="sandbox"||!env.ORDERS_DB)throw Error("Sandbox only");}
export async function ensureSandboxNetworkWebhook(env,paypal){
 sandboxOnly(env);
 const db=env.ORDERS_DB,stored=await first(db,"SELECT webhook_id FROM network_sandbox_webhook WHERE singleton=1");
 const listing=await paypal("/v1/notifications/webhooks");
 if(!Array.isArray(listing.webhooks))throw Error("Invalid sandbox webhook listing");
 const found=listing.webhooks.filter(w=>w.url===WEBHOOK_URL);
 if(found.length>1||stored&&found[0]?.id!==stored.webhook_id)throw Error("Webhook identity mismatch");
 let w=found[0];
 if(!w)w=await paypal("/v1/notifications/webhooks","POST",{url:WEBHOOK_URL,event_types:NETWORK_EVENTS.map(name=>({name}))},"brua1-network-sandbox-webhook-v1");
 if(!/^[A-Z0-9]{8,50}$/.test(w.id||""))throw Error("Invalid webhook ID");
 const path="/v1/notifications/webhooks/"+w.id;
 const before=await paypal(path);
 if(before.id!==w.id||before.url!==WEBHOOK_URL||!Array.isArray(before.event_types))throw Error("Webhook identity mismatch");
 const existing=before.event_types.map(t=>t.name);
 if(existing.some(n=>typeof n!=="string"))throw Error("Invalid event list");
 const missing=NETWORK_EVENTS.filter(n=>!existing.includes(n)&&!existing.includes("*"));
 if(missing.length)await paypal(path,"PATCH",[{op:"replace",path:"/event_types",value:[...new Set([...existing,...missing])].map(name=>({name}))}]);
 const after=await paypal(path),names=after.event_types?.map(t=>t.name)||[];
 if(after.id!==w.id||after.url!==WEBHOOK_URL||![...existing,...NETWORK_EVENTS].every(n=>names.includes(n)||names.includes("*")))throw Error("Webhook coverage mismatch");
 await stmt(db,"INSERT INTO network_sandbox_webhook(singleton,webhook_id) VALUES(1,?) ON CONFLICT(singleton) DO NOTHING",w.id).run();
 if((await first(db,"SELECT webhook_id FROM network_sandbox_webhook WHERE singleton=1"))?.webhook_id!==w.id)throw Error("Webhook binding mismatch");
 return {sandbox:true,verified:true,events:NETWORK_EVENTS.length,livePayments:false};
}
export async function processSandboxNetworkInbox(env,paypal){
 sandboxOnly(env);
 return drainNetworkInbox({NETWORK_RECONCILIATION_ENABLED:"true",NETWORK_DB:env.ORDERS_DB,NETWORK_INBOX_DB:env.ORDERS_DB},sandboxBroker(paypal,WEBHOOK_ORIGIN),Math.floor(Date.now()/1000));
}
export async function receiveSandboxNetworkWebhook(env,request,paypal){
 sandboxOnly(env);
 if(request.method!=="POST"||request.headers.get("Origin")||!request.headers.get("Content-Type")?.toLowerCase().startsWith("application/json"))return json({error:"Webhook POST required"},405);
 const saved=await first(env.ORDERS_DB,"SELECT webhook_id FROM network_sandbox_webhook WHERE singleton=1");
 if(!saved)return json({error:"Sandbox webhook not configured"},503);
 const reader=request.body?.getReader();if(!reader)return json({error:"Body required"},400);
 const chunks=[];let size=0;
 for(;;){const {done,value}=await reader.read();if(done)break;size+=value.length;if(size>131072){await reader.cancel();return json({error:"Too large"},413);}chunks.push(value);}
 const bytes=new Uint8Array(size);let off=0;for(const c of chunks){bytes.set(c,off);off+=c.length;}
 const event=JSON.parse(new TextDecoder("utf-8",{fatal:true}).decode(bytes));
 const headers={transmission_id:request.headers.get("paypal-transmission-id"),transmission_time:request.headers.get("paypal-transmission-time"),cert_url:request.headers.get("paypal-cert-url"),auth_algo:request.headers.get("paypal-auth-algo"),transmission_sig:request.headers.get("paypal-transmission-sig")};
 if(Object.values(headers).some(x=>!x)||!headers.cert_url.startsWith("https://"))return json({error:"Signature required"},400);
 const result=await paypal("/v1/notifications/verify-webhook-signature","POST",{...headers,webhook_id:saved.webhook_id,webhook_event:event});
 if(result.verification_status!=="SUCCESS")return json({error:"Signature invalid"},400);
 if(!NETWORK_EVENTS.includes(event.event_type))return json({accepted:true,ignored:true});
 if(!eventRef.test(event.id||"")||!eventRef.test(event.resource?.id||""))return json({error:"Invalid event reference"},400);
 const hint=subRef.test(event.resource.billing_agreement_id||"")?event.resource.billing_agreement_id:null;
 await stmt(env.ORDERS_DB,"INSERT INTO network_verified_inbox(event_id,event_type,resource_id,subscription_hint,next_attempt_at) VALUES(?,?,?,?,?) ON CONFLICT(event_id) DO NOTHING",event.id,event.event_type,event.resource.id,hint,Math.floor(Date.now()/1000)).run();
 // Once stored, retry processing on cron even if provider readback is delayed.
 try{await processSandboxNetworkInbox(env,paypal);}catch{}
 return json({accepted:true});
}

async function findProduct(paypal){
 const found=[];
 for(let page=1;page<=100;page++){const r=await paypal("/v1/catalogs/products?page_size=20&page="+page+"&total_required=true");if(!Array.isArray(r.products))throw Error("Invalid catalog response");found.push(...r.products.filter(p=>p.name===name));if(!r.links?.some(l=>l.rel==="next")&&!(r.total_pages>page))break;if(page===100)throw Error("Catalog limit");}
 if(found.length>1)throw Error("Duplicate sandbox products");
 const product=found[0]||await paypal("/v1/catalogs/products","POST",{name,type:"SERVICE",description:"SANDBOX membership test. No real money."},"brua1-network-sandbox-product-v1");
 if(!/^PROD-[A-Z0-9]{17}$/.test(product.id))throw Error("Invalid product");
 const checked=await paypal("/v1/catalogs/products/"+product.id);if(checked.name!==name||checked.type!=="SERVICE")throw Error("Wrong product");
 return product.id;
}
export async function ensurePlan(paypal,cycle="monthly"){
 if(!Object.hasOwn(specs,cycle))throw Error("Invalid test cycle");
 const spec=specs[cycle],planName=name+" "+spec.label;
 const product=await findProduct(paypal),list=await paypal("/v1/billing/plans?product_id="+product+"&page_size=20&page=1&total_required=true");
 if(!Array.isArray(list.plans)||list.total_pages>1||list.links?.some(l=>l.rel==="next"))throw Error("Invalid plan list");
 const found=list.plans.filter(p=>p.name===planName);if(found.length>1)throw Error("Duplicate sandbox plans");
 const result=found[0]||await paypal("/v1/billing/plans","POST",{product_id:product,name:planName,status:"ACTIVE",description:"SANDBOX only, "+cycle+" test",billing_cycles:[{frequency:{interval_unit:spec.unit,interval_count:1},tenure_type:"REGULAR",sequence:1,total_cycles:spec.cycles??0,pricing_scheme:{fixed_price:{currency_code:"USD",value:spec.price}}}],payment_preferences:{auto_bill_outstanding:false,setup_fee:{currency_code:"USD",value:"0.00"},setup_fee_failure_action:"CANCEL",payment_failure_threshold:1},quantity_supported:false},spec.requestId);
 if(!/^P-[A-Z0-9]{24}$/.test(result.id))throw Error("Invalid plan");
 const p=await paypal("/v1/billing/plans/"+result.id),c=p.billing_cycles?.[0];
 if(p.id!==result.id||p.product_id!==product||p.name!==planName||p.status!=="ACTIVE"||p.billing_cycles?.length!==1||c?.tenure_type!=="REGULAR"||c.total_cycles!==(spec.cycles??0)||c.frequency?.interval_unit!==spec.unit||c.frequency?.interval_count!==1||c.pricing_scheme?.fixed_price?.currency_code!=="USD"||Number(c.pricing_scheme?.fixed_price?.value)!==Number(spec.price))throw Error("Wrong sandbox plan");
 return p.id;
}
function sandboxBroker(paypal,origin,cycle="monthly"){
 async function read(x){
  if(!/^I-[A-Z0-9]{8,32}$/.test(x.subscriptionId||""))throw Error("Invalid test subscription");
  const path="/v1/billing/subscriptions/"+x.subscriptionId,s=await paypal(path);
  if(s.id!==x.subscriptionId||s.plan_id!==x.planId||s.custom_id!==x.customId||s.plan_overridden===true)throw Error("Binding mismatch");
  return {path,s};
 }
 return {sandbox:true,
  resolveSale:async reference=>{
   let saleId=reference.resource_id;
   if(reference.event_type==="PAYMENT.SALE.REFUNDED"){
    const refund=await paypal("/v1/payments/refund/"+saleId);
    if(refund.id!==saleId||!["completed","COMPLETED"].includes(refund.state)||!eventRef.test(refund.sale_id||""))return null;
    saleId=refund.sale_id;
   }
   const sale=await paypal("/v1/payments/sale/"+saleId);
   if(sale.id!==saleId)return null;
   const providerSub=sale.billing_agreement_id;
   if(providerSub&&reference.subscription_hint&&providerSub!==reference.subscription_hint)throw Error("Sale subscription mismatch");
   return {saleId,subscriptionId:subRef.test(providerSub||"")?providerSub:reference.subscription_hint};
  },
  createSubscription:async x=>{
   const r=await paypal("/v1/billing/subscriptions","POST",{plan_id:x.planId,custom_id:x.customId,quantity:"1",application_context:{brand_name:"BruA1 SANDBOX",shipping_preference:"NO_SHIPPING",user_action:"SUBSCRIBE_NOW",payment_method:{payee_preferred:"IMMEDIATE_PAYMENT_REQUIRED"},return_url:origin+"/network-test?cycle="+cycle+"&returned=1",cancel_url:origin+"/network-test?cycle="+cycle+"&canceled=1"}},x.requestId);
   if(!/^I-[A-Z0-9]{8,32}$/.test(r.id||""))throw Error("Invalid subscription");
   const checked=await paypal("/v1/billing/subscriptions/"+r.id);if(checked.plan_id!==x.planId||checked.custom_id!==x.customId)throw Error("Binding mismatch");
   return {...checked,links:r.links};
  },
  readSubscription:async x=>{
   const {path,s}=await read(x),last=Date.parse(s.billing_info?.last_payment?.time);
   if(!Number.isFinite(last))return {subscription:s,transactions:[]};
   const end=Math.min(Date.now(),last+86400000);if(end<last)throw Error("Future payment");
   const t=await paypal(path+"/transactions?start_time="+encodeURIComponent(new Date(last-86400000).toISOString())+"&end_time="+encodeURIComponent(new Date(end).toISOString()));
   if(!Array.isArray(t.transactions)||t.total_pages>1||t.links?.some(l=>l.rel==="next"))throw Error("Incomplete transactions");
   return {subscription:s,transactions:t.transactions};
  },
  cancelSubscription:async x=>{const {path,s}=await read(x);if(!["CANCELLED","EXPIRED"].includes(s.status))await paypal(path+"/cancel","POST",{reason:"Completed BruA1 sandbox test"});return {cancellationRequested:true};}
 };
}
export async function handleNetworkSandbox({env,path,data,origin,paypal}){
 if(env.PAYPAL_ENVIRONMENT!=="sandbox"||!env.ORDERS_DB)return json({error:"Sandbox only"},503);
 const cycle=data.cycle??"monthly";
 if(!["monthly","annual"].includes(cycle))return json({error:"Invalid test cycle"},400);
 const db=env.ORDERS_DB,now=Math.floor(Date.now()/1000),broker=sandboxBroker(paypal,origin,cycle);
 if(path==="/api/network-test/start"){
  if(data.sandboxAcknowledged!==true)return json({error:"Confirm sandbox test"},400);
  await ensureSandboxNetworkWebhook(env,paypal);
  const plan=await ensurePlan(paypal,cycle);
  await stmt(db,"INSERT INTO network_billing_plans VALUES(?,?,?,'USD',1) ON CONFLICT(cycle) DO NOTHING",cycle,plan,specs[cycle].cents).run();
  const saved=await first(db,"SELECT * FROM network_billing_plans WHERE cycle=?",cycle);
  if(saved?.provider_plan_id!==plan||saved.price_cents!==specs[cycle].cents||saved.enrollment_enabled!==1)throw Error("Sandbox plan mismatch");
  const id=crypto.randomUUID(),inv=secret();
  await db.batch([stmt(db,"INSERT INTO network_members VALUES(?,?,'INVITED',?)",id,"Sandbox QA member",now),stmt(db,"INSERT INTO network_invites VALUES(?,?,?,NULL)",await hash(inv),id,now+600)]);
  const auth=await redeemInvite(db,inv,now);
  const r=await beginEnrollment(db,broker,id,{cycle,acceptedTerms:true,termsVersion:version},version,now);
  return json({sandbox:true,...r,sessionToken:auth.sessionToken});
 }
 if(!/^[a-f0-9]{64}$/.test(data.sessionToken||""))return json({error:"Test session required"},401);
 const member=await first(db,"SELECT m.id FROM network_members m JOIN network_sessions s ON s.member_id=m.id WHERE s.token_hash=? AND s.expires_at>? AND s.revoked_at IS NULL AND m.status='ACTIVE'",await hash(data.sessionToken),now);
 if(!member)return json({error:"Test session expired"},401);
 const current=await first(db,"SELECT cycle FROM network_enrollments WHERE member_id=?",member.id);
 if(current?.cycle!==cycle)return json({error:"Test session billing cycle mismatch"},409);
 if(path==="/api/network-test/refresh"){
  const row=await first(db,"SELECT * FROM network_enrollments WHERE member_id=?",member.id);
  const sub=row?.provider_subscription_id;
  if(!sub)return json({sandbox:true,status:"WAITING_FOR_SUBSCRIPTION",accessUntil:0});
  // Recover only this session's previously processed positive events from the older
  // implementation. Never reopen cancellation, failure, refund or reversal events.
  await stmt(db,"UPDATE network_verified_inbox SET status='NETWORK_RECONCILE_REQUIRED',next_attempt_at=? WHERE status='RECONCILED' AND outcome='RECONCILED' AND event_type IN ('BILLING.SUBSCRIPTION.CREATED','BILLING.SUBSCRIPTION.ACTIVATED','BILLING.SUBSCRIPTION.UPDATED','PAYMENT.SALE.COMPLETED') AND (resource_id=? OR subscription_hint=?) AND EXISTS(SELECT 1 FROM network_memberships WHERE member_id=? AND status='PAST_DUE' AND access_until=0) AND NOT EXISTS(SELECT 1 FROM network_subscription_ledger WHERE member_id=? AND (transaction_id IS NOT NULL OR manual_hold=1))",now,sub,sub,member.id,member.id).run();
  await processSandboxNetworkInbox(env,paypal);
  const membership=await first(db,"SELECT status,access_until FROM network_memberships WHERE member_id=?",member.id);
  const ledger=await first(db,"SELECT * FROM network_subscription_ledger WHERE member_id=?",member.id);
  const events=await first(db,"SELECT COUNT(*) AS n FROM network_verified_inbox WHERE status='RECONCILED' AND (resource_id=? OR subscription_hint=?)",sub,sub);
  const pending=await first(db,"SELECT COUNT(*) AS n FROM network_verified_inbox WHERE status='NETWORK_RECONCILE_REQUIRED' AND (resource_id=? OR subscription_hint=?)",sub,sub);
  let diagnostics={reason:"PROVIDER_READBACK_UNAVAILABLE"};
  try{
   const binding={memberId:member.id,subscriptionId:sub,planId:row.provider_plan_id,customId:row.custom_id,cycle:row.cycle};
   const data=await broker.readSubscription(binding);
   const info=data.subscription.billing_info||{};
   const decision=decideEntitlement({binding,...data,prior:{transactionId:ledger?.transaction_id,accessUntil:ledger?.access_until,manualHold:!!ledger?.manual_hold},now:Math.floor(Date.now()/1000)});
   const last=Date.parse(info.last_payment?.time);
   diagnostics={reason:decision.reason,providerStatus:data.subscription.status,failedPaymentCount:info.failed_payments_count??null,outstandingBalance:info.outstanding_balance??null,lastPaymentAmount:info.last_payment?.amount??null,transactions:data.transactions.length,transactionStates:[...new Set(data.transactions.map(t=>t.status))],nearestPaymentTimeDifferenceSeconds:Number.isFinite(last)&&data.transactions.length?Math.min(...data.transactions.map(t=>Math.abs(Date.parse(t.time)-last)/1000)):null,hasNextBillingTime:!!info.next_billing_time};
  }catch{}
  return json({sandbox:true,status:membership?.status||"WAITING_FOR_SIGNED_WEBHOOK",accessUntil:membership?.access_until||0,signedEventsReconciled:events?.n||0,pendingSignedEvents:pending?.n||0,diagnostics});
 }
 if(path==="/api/network-test/cancel"){
  if(data.confirm!==true)return json({error:"Confirmation required"},400);
  const row=await first(db,"SELECT provider_subscription_id,provider_plan_id,custom_id FROM network_enrollments WHERE member_id=?",member.id);
  if(!row?.provider_subscription_id)throw Error("No subscription");
  const binding={subscriptionId:row.provider_subscription_id,planId:row.provider_plan_id,customId:row.custom_id};
  await broker.cancelSubscription(binding);
  const read=await broker.readSubscription(binding);
  // Do not refresh entitlement here: the signed callback and queue must perform the change.
  return json({sandbox:true,cancellationConfirmed:["CANCELLED","EXPIRED"].includes(read.subscription?.status),waitingForSignedWebhook:true});
 }
 if(path==="/api/network-test/refund"){
  if(data.confirm!==true)return json({error:"Confirm full sandbox refund"},400);
  const row=await first(db,"SELECT * FROM network_enrollments WHERE member_id=?",member.id);
  const ledger=await first(db,"SELECT * FROM network_subscription_ledger WHERE member_id=?",member.id);
  if(!row?.provider_subscription_id||!eventRef.test(ledger?.transaction_id||"")||ledger.provider_subscription_id!==row.provider_subscription_id)return json({error:"No verified sandbox payment"},409);
  const binding={subscriptionId:row.provider_subscription_id,planId:row.provider_plan_id,customId:row.custom_id};
  const read=await broker.readSubscription(binding);
  if(read.subscription.status!=="CANCELLED")return json({error:"Cancel this sandbox subscription first"},409);
  const tx=read.transactions.filter(t=>t.id===ledger.transaction_id);
  const value=tx[0]?.amount_with_breakdown?.gross_amount;
  if(tx.length!==1||value?.currency_code!=="USD"||value.value!==specs[cycle].price)return json({error:"Exact sandbox payment not verified"},409);
  if(tx[0].status==="REFUNDED")return json({sandbox:true,refundConfirmed:true,waitingForSignedWebhook:true});
  if(tx[0].status!=="COMPLETED")return json({error:"Payment is not eligible for a full test refund"},409);
  const sale=await paypal("/v1/payments/sale/"+ledger.transaction_id);
  if(sale.id!==ledger.transaction_id||(sale.billing_agreement_id&&sale.billing_agreement_id!==row.provider_subscription_id)||sale.amount?.currency!=="USD"||sale.amount?.total!==specs[cycle].price)return json({error:"Sandbox sale mismatch"},409);
  // No client-supplied amount or sale ID. Stable idempotency key for this exact sale.
  const key="qa-refund-"+(await hash(ledger.transaction_id)).slice(0,32);
  const refund=await paypal("/v1/payments/sale/"+ledger.transaction_id+"/refund","POST",{},key);
  if(!eventRef.test(refund.id||"")||refund.sale_id!==ledger.transaction_id||refund.amount?.currency!=="USD"||refund.amount?.total!==specs[cycle].price)return json({error:"Refund readback needs review; do not retry blindly"},409);
  return json({sandbox:true,refundConfirmed:refund.state==="completed",waitingForSignedWebhook:true});
 }
 if(path==="/api/network-test/chat"){
  const r=await networkRoute(new Request("https://internal.invalid/api/network/chat",{method:"POST",headers:{Origin:"https://brua1.com",Authorization:"Bearer "+data.sessionToken,"Content-Type":"application/json"},body:JSON.stringify({channel:"general",body:"Verified sandbox subscription QA message"})}),{NETWORK_DB:db,NETWORK_MEMBER_API_ENABLED:"true"});
  if(r.status===201)return json({sandbox:true,communityUnlocked:true,authorizationStatus:201});
  const detail=await r.json().catch(()=>({}));
  if(r.status===401&&detail.error==="Active membership required")return json({sandbox:true,communityUnlocked:false,authorizationStatus:401,reason:"ACTIVE_MEMBERSHIP_REQUIRED"});
  return json({error:"Community access test inconclusive",authorizationStatus:r.status},502);
 }
 return json({error:"Unknown sandbox operation"},404);
}
export function networkTestHtml(){return new Response(`<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>BruA1 Music Network — PayPal Sandbox Test</title><style>body{background:#11151e;color:#f5f5f5;font:16px/1.6 system-ui;max-width:650px;margin:30px auto;padding:20px}input,button{font:inherit;padding:10px;margin:8px 0}button{background:#e5b66b;color:#17140e;border:0;border-radius:6px}label{display:block}pre{white-space:pre-wrap}</style><script defer src="/network-test.js"></script><h1>Music Network subscription test</h1><p><strong>SANDBOX ONLY. No real money or live membership.</strong> Use a PayPal sandbox personal buyer account, not your real PayPal account.</p><label>Private sandbox test key <input id="key" type="password" autocomplete="off"></label><label><input id="accept" type="checkbox"> I understand this is a <span id="plan-label">$4.99 monthly</span> sandbox subscription.</label><button id="start">Create test subscription</button><button id="verify">Check automatic webhook activation</button><button id="chat">Test community access</button><button id="cancel">Cancel sandbox subscription</button><button id="refund">Refund canceled sandbox payment</button><pre id="result" role="status">Ready.</pre></html>`,{headers:{"Content-Type":"text/html; charset=utf-8","Cache-Control":"no-store","Referrer-Policy":"no-referrer","Content-Security-Policy":"default-src 'none'; script-src 'self'; style-src 'unsafe-inline'; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'"}})}
export function networkTestJs(){return new Response(`"use strict";const el=id=>document.getElementById(id),result=el("result");const cycle=new URLSearchParams(location.search).get("cycle")==="annual"?"annual":"monthly",sessionKey=cycle==="annual"?"brua1-sandbox-network-annual":"brua1-sandbox-network";el("plan-label").textContent=cycle==="annual"?"$49.99 annual":"$4.99 monthly";let session=sessionStorage.getItem(sessionKey)||"";if(session)result.textContent="Existing "+cycle+" test session. Check automatic webhook activation.";async function send(action,extra={}){if(!el("key").value)throw Error("Enter the private sandbox test key.");const r=await fetch("/api/network-test/"+action,{method:"POST",headers:{Authorization:"Bearer "+el("key").value,"Content-Type":"application/json"},body:JSON.stringify({sessionToken:session,cycle,...extra})});const x=await r.json();if(!r.ok)throw Error(x.error||"Test failed");return x}function act(id,fn){el(id).addEventListener("click",async()=>{el(id).disabled=true;try{await fn()}catch(e){result.textContent=e.message}finally{el(id).disabled=false}})}act("start",async()=>{if(session)throw Error("Existing test session; verify or cancel it first.");if(!el("accept").checked)throw Error("Confirm test notice.");const x=await send("start",{sandboxAcknowledged:true});session=x.sessionToken;sessionStorage.setItem(sessionKey,session);const u=new URL(x.approvalUrl);if(u.protocol!=="https:"||u.hostname!=="www.sandbox.paypal.com")throw Error("Invalid sandbox URL");location.assign(u.href)});act("verify",async()=>{const x=await send("refresh");result.textContent=JSON.stringify(x,null,2)});act("chat",async()=>{const x=await send("chat");result.textContent=x.communityUnlocked?"PASS: Verified sandbox member can post in chat." :x.authorizationStatus===401&&x.reason==="ACTIVE_MEMBERSHIP_REQUIRED"?"PASS: Community access denied — active membership required.":"INCONCLUSIVE: Unexpected community response."});act("refund",async()=>{if(!confirm("Issue a full refund of this canceled SANDBOX payment? No real money."))return;const x=await send("refund",{confirm:true});result.textContent=JSON.stringify(x,null,2)});act("cancel",async()=>{if(!confirm("Cancel future sandbox renewals?"))return;const x=await send("cancel",{confirm:true});result.textContent=JSON.stringify(x,null,2)});`,{headers:{"Content-Type":"text/javascript; charset=utf-8","Cache-Control":"no-store","X-Content-Type-Options":"nosniff"}})}

const dailyOrigin=WEBHOOK_ORIGIN, dailyPath="/renewal-test";
const dailyRow=db=>first(db,"SELECT * FROM network_daily_renewal_qa WHERE singleton=1");
function dailyApproval(value){
 const u=new URL(value);
 if(u.origin!=="https://www.sandbox.paypal.com"||u.pathname!=="/webapps/billing/subscriptions"||u.username||u.password)throw Error("Wrong approval URL");
 return u.href;
}
const exactDailyAmount=v=>v?.currency_code==="USD"&&v.value==="4.99";
// The separate finite QA plan uses the existing $4.99 entitlement evaluator,
// but never creates a network member or changes the production plan schema.
export async function handleDailyRenewalSandbox({env,path,data,origin,paypal}){
 sandboxOnly(env);
 if(origin!==dailyOrigin)return json({error:"Sandbox origin required"},403);
 const db=env.ORDERS_DB,now=Math.floor(Date.now()/1000);
 let row=await dailyRow(db);
 if(path==="/api/renewal-test/start"){
  if(data.sandboxAcknowledged!==true)return json({error:"Confirm the finite daily sandbox test"},400);
  if(!row){
   await ensureSandboxNetworkWebhook(env,paypal);
   const plan=await ensurePlan(paypal,"daily");
   await stmt(db,"INSERT INTO network_daily_renewal_qa(singleton,request_id,provider_plan_id,created_at) VALUES(1,?,?,?) ON CONFLICT(singleton) DO NOTHING",crypto.randomUUID(),plan,now).run();
   row=await dailyRow(db);
  }
  if(!row.provider_subscription_id){
   if(now-row.created_at>3600)return json({error:"Existing QA creation unresolved; operator review required"},409);
   const r=await paypal("/v1/billing/subscriptions","POST",{plan_id:row.provider_plan_id,custom_id:row.request_id,quantity:"1",application_context:{brand_name:"BruA1 SANDBOX renewal QA",shipping_preference:"NO_SHIPPING",user_action:"SUBSCRIBE_NOW",payment_method:{payee_preferred:"IMMEDIATE_PAYMENT_REQUIRED"},return_url:origin+dailyPath,cancel_url:origin+dailyPath}},row.request_id);
   if(!subRef.test(r.id||""))throw Error("Unexpected QA subscription");
   const verified=await paypal("/v1/billing/subscriptions/"+r.id);
   if(verified.id!==r.id||verified.plan_id!==row.provider_plan_id||verified.custom_id!==row.request_id||verified.status!=="APPROVAL_PENDING"||verified.plan_overridden===true||String(verified.quantity??"1")!=="1")throw Error("Unexpected QA subscription binding");
   const approval=dailyApproval(r.links?.find(l=>l.rel==="approve")?.href||"");
   await stmt(db,"UPDATE network_daily_renewal_qa SET provider_subscription_id=?,approval_url=? WHERE singleton=1 AND provider_subscription_id IS NULL AND request_id=?",r.id,approval,row.request_id).run();
   row=await dailyRow(db);
   if(row.provider_subscription_id!==r.id)throw Error("QA binding conflict");
  }
 }
 if(!row?.provider_subscription_id)return json({error:"Create the daily sandbox test first"},409);
 const sub=await paypal("/v1/billing/subscriptions/"+row.provider_subscription_id);
 if(sub.id!==row.provider_subscription_id||sub.plan_id!==row.provider_plan_id||sub.custom_id!==row.request_id||sub.plan_overridden===true||String(sub.quantity??"1")!=="1")throw Error("Daily subscription binding mismatch");
 if(path==="/api/renewal-test/start"){
  if(sub.status!=="APPROVAL_PENDING")return json({error:"Test already created. Check renewal instead."},409);
  return json({sandbox:true,approvalUrl:dailyApproval(row.approval_url)});
 }
 if(path==="/api/renewal-test/cancel"){
  if(data.confirm!==true)return json({error:"Confirm cancellation"},400);
  if(!["CANCELLED","EXPIRED"].includes(sub.status))await paypal("/v1/billing/subscriptions/"+sub.id+"/cancel","POST",{reason:"Finished finite sandbox renewal QA"});
  const checked=await paypal("/v1/billing/subscriptions/"+sub.id);
  if(checked.id!==sub.id||checked.plan_id!==row.provider_plan_id||checked.custom_id!==row.request_id)throw Error("Cancellation binding mismatch");
  return json({sandbox:true,cancellationConfirmed:["CANCELLED","EXPIRED"].includes(checked.status)});
 }
 if(path!=="/api/renewal-test/check")return json({error:"Unknown daily test operation"},404);
 // Read all three possible transactions within the finite test window.
 if(now-row.created_at>7*86400)return json({sandbox:true,providerStatus:sub.status,renewalVerified:!!row.renewal_transaction_id,firstAccessUntil:row.first_access_until,renewalAccessUntil:row.renewal_access_until,testWindowClosed:true});
 const txs=await paypal("/v1/billing/subscriptions/"+sub.id+"/transactions?start_time="+encodeURIComponent(new Date((row.created_at-3600)*1000).toISOString())+"&end_time="+encodeURIComponent(new Date(now*1000).toISOString()));
 if(!Array.isArray(txs.transactions)||txs.total_pages>1||txs.links?.some(l=>l.rel==="next"))throw Error("Incomplete daily QA transaction list");
 const paid=txs.transactions.filter(t=>t.status==="COMPLETED"&&eventRef.test(t.id||"")&&exactDailyAmount(t.amount_with_breakdown?.gross_amount)&&Number.isFinite(Date.parse(t.time))).sort((a,b)=>Date.parse(a.time)-Date.parse(b.time));
 const signed=[];
 for(const t of paid){
  const ev=await first(db,"SELECT event_id,subscription_hint FROM network_verified_inbox WHERE event_type='PAYMENT.SALE.COMPLETED' AND resource_id=? LIMIT 1",t.id);
  if(ev&&(!ev.subscription_hint||ev.subscription_hint===sub.id))signed.push(t);
 }
 const binding={cycle:"monthly",memberId:"sandbox-daily-qa",subscriptionId:sub.id,planId:row.provider_plan_id,customId:row.request_id};
 const prior=row.first_transaction_id?{transactionId:row.first_transaction_id,accessUntil:row.first_access_until}:undefined;
 const d=decideEntitlement({binding,subscription:sub,transactions:txs.transactions,prior,now});
 const last=Date.parse(sub.billing_info?.last_payment?.time)/1000,period=d.accessUntil-last;
 const valid=d.status==="ACTIVE"&&period>0&&period<=2*86400&&signed.some(t=>t.id===d.transactionId);
 if(valid&&!row.first_transaction_id&&paid.length===1){
  await stmt(db,"UPDATE network_daily_renewal_qa SET first_transaction_id=?,first_access_until=? WHERE singleton=1 AND first_transaction_id IS NULL",d.transactionId,d.accessUntil).run();
 }else if(valid&&row.first_transaction_id&&paid.length===2&&signed.some(t=>t.id===row.first_transaction_id)&&d.transactionId!==row.first_transaction_id&&d.accessUntil>row.first_access_until&&paid[0].id===row.first_transaction_id&&paid[1].id===d.transactionId&&Date.parse(paid[1].time)-Date.parse(paid[0].time)>=20*3600000){
  await stmt(db,"UPDATE network_daily_renewal_qa SET renewal_transaction_id=?,renewal_access_until=? WHERE singleton=1 AND renewal_transaction_id IS NULL",d.transactionId,d.accessUntil).run();
 }
 row=await dailyRow(db);
 return json({sandbox:true,providerStatus:sub.status,completedPayments:paid.length,signedPaymentEvents:signed.length,firstPaymentVerified:!!row.first_transaction_id,firstAccessUntil:row.first_access_until,renewalVerified:!!row.renewal_transaction_id,renewalAccessUntil:row.renewal_access_until,diagnostic:d.reason,nextBillingTime:sub.billing_info?.next_billing_time||null});
}

 // Poll only the already-authorized finite sandbox subscription. No provider
 // creation, cancellation, refund, charge or production entitlement mutation.
export async function refreshExistingDailyRenewal(env,paypal){
 sandboxOnly(env);
 const row=await dailyRow(env.ORDERS_DB);
 if(!row?.provider_subscription_id)return {sandbox:true,state:"NOT_STARTED",renewalVerified:false};
 if(row.renewal_transaction_id&&row.renewal_access_until>row.first_access_until)return {sandbox:true,state:"VERIFIED",renewalVerified:true};
 if(Math.floor(Date.now()/1000)-row.created_at>7*86400)return {sandbox:true,state:"WINDOW_CLOSED",renewalVerified:false};
 const readOnly=async(path,method="GET",body,key)=>{
  if(method!=="GET"||body!==undefined||key!==undefined)throw Error("Renewal poll is read-only at provider");
  return paypal(path,method);
 };
 const response=await handleDailyRenewalSandbox({env,path:"/api/renewal-test/check",data:{},origin:dailyOrigin,paypal:readOnly});
 if(!response.ok)throw Error("Sandbox renewal check unavailable");
 const result=await response.json();
 return {sandbox:true,state:result.renewalVerified?"VERIFIED":(["CANCELLED","EXPIRED"].includes(result.providerStatus)?"ENDED":"PENDING"),firstPaymentVerified:result.firstPaymentVerified===true,renewalVerified:result.renewalVerified===true};
}

export function dailyTestHtml(){return new Response(`<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>BruA1 recurring payment QA</title><style>body{background:#11151e;color:#f5f5f5;font:16px/1.6 system-ui;max-width:650px;margin:30px auto;padding:20px}input,button{font:inherit;padding:10px;margin:8px 0}button{background:#e5b66b;color:#17140e;border:0;border-radius:6px}label{display:block}pre{white-space:pre-wrap}</style><script defer src="/renewal-test.js"></script><h1>Daily recurring payment QA</h1><p><strong>SANDBOX ONLY — no real money.</strong> Separate $4.99 daily plan, maximum three test payments. No production membership or existing plan changes. Use the sandbox buyer account.</p><p>Check the first payment immediately after approval. Check again after the next scheduled daily payment. The server saves evidence; closing the tab does not lose it.</p><label>Private sandbox test key <input id="key" type="password" autocomplete="off"></label><label><input id="accept" type="checkbox"> I authorize this finite daily sandbox test.</label><button id="start">Create daily test subscription</button><button id="check">Check first payment / renewal</button><button id="cancel">Cancel daily test</button><pre id="result" role="status">Ready.</pre></html>`,{headers:{"Content-Type":"text/html; charset=utf-8","Cache-Control":"no-store","Referrer-Policy":"no-referrer","Content-Security-Policy":"default-src 'none'; script-src 'self'; style-src 'unsafe-inline'; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'"}});}
export function dailyTestJs(){return new Response(`"use strict";const el=id=>document.getElementById(id);async function send(action,data={}){if(!el("key").value)throw Error("Enter private test key.");const r=await fetch("/api/renewal-test/"+action,{method:"POST",headers:{Authorization:"Bearer "+el("key").value,"Content-Type":"application/json"},body:JSON.stringify(data)});const x=await r.json();if(!r.ok)throw Error(x.error||"Test unavailable");return x}function act(id,fn){el(id).addEventListener("click",async()=>{el(id).disabled=true;try{await fn()}catch(e){el("result").textContent=e.message}finally{el(id).disabled=false}})}act("start",async()=>{if(!el("accept").checked)throw Error("Confirm sandbox test.");const x=await send("start",{sandboxAcknowledged:true});const u=new URL(x.approvalUrl);if(u.origin!=="https://www.sandbox.paypal.com")throw Error("Wrong sandbox URL");location.assign(u.href)});act("check",async()=>{el("result").textContent=JSON.stringify(await send("check"),null,2)});act("cancel",async()=>{if(confirm("Stop remaining daily sandbox payments?"))el("result").textContent=JSON.stringify(await send("cancel",{confirm:true}),null,2)});`,{headers:{"Content-Type":"text/javascript; charset=utf-8","Cache-Control":"no-store","X-Content-Type-Options":"nosniff"}});}
