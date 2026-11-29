// Only trusted, signature-verified inbox references may reach this module.
import {refreshEnrollment} from "./enrollment.mjs";
export const NETWORK_EVENTS=Object.freeze(["BILLING.SUBSCRIPTION.CREATED","BILLING.SUBSCRIPTION.ACTIVATED","BILLING.SUBSCRIPTION.UPDATED","BILLING.SUBSCRIPTION.EXPIRED","BILLING.SUBSCRIPTION.CANCELLED","BILLING.SUBSCRIPTION.SUSPENDED","BILLING.SUBSCRIPTION.PAYMENT.FAILED","PAYMENT.SALE.COMPLETED","PAYMENT.SALE.REFUNDED","PAYMENT.SALE.REVERSED"]);
const SUB_EVENTS=new Set(NETWORK_EVENTS.slice(0,7)),SALE_EVENTS=new Set(NETWORK_EVENTS.slice(7));
const subRE=/^I-[A-Z0-9]{8,32}$/,refRE=/^[A-Za-z0-9_-]{1,128}$/;
const stmt=(db,sql,...args)=>db.prepare(sql).bind(...args);
export async function reconcileNetworkInboxReference(env,broker,reference,now){
 if(env.NETWORK_RECONCILIATION_ENABLED!=="true"||!env.NETWORK_DB)throw Error("Network reconciliation closed");
 if(reference?.status!=="NETWORK_RECONCILE_REQUIRED"||!refRE.test(reference.event_id||"")||!refRE.test(reference.resource_id||"")||!Number.isSafeInteger(now))throw Error("Invalid verified inbox reference");
 const type=reference.event_type,db=env.NETWORK_DB;
 let sub=reference.resource_id,tx=null;
 if(SALE_EVENTS.has(type)){
  if(!broker.resolveSale)return {outcome:"PROVIDER_SALE_RESOLUTION_REQUIRED"};
  const result=await broker.resolveSale(reference);
  if(!result||!refRE.test(result.saleId||""))return {outcome:"PROVIDER_SALE_RESOLUTION_REQUIRED"};
  tx=result.saleId;
  // A refund is associated with a sale ID, not the refund's own ID.
  // If provider does not supply subscription ID, match only an existing paid ledger transaction.
  if(subRE.test(result.subscriptionId||""))sub=result.subscriptionId;
  else {
   const bound=await stmt(db,"SELECT provider_subscription_id FROM network_subscription_ledger WHERE transaction_id=?",tx).first();
   if(!bound)return {outcome:"BINDING_PENDING"};
   sub=bound.provider_subscription_id;
  }
 }else if(!SUB_EVENTS.has(type)||!subRE.test(sub))throw Error("Invalid subscription event reference");
 const row=await stmt(db,"SELECT * FROM network_enrollments WHERE provider_subscription_id=?",sub).first();
 if(!row)return {outcome:"BINDING_PENDING"};
 let readBroker=broker;
 if(tx){
  readBroker={...broker,readSubscription:async binding=>{
  const data=await broker.readSubscription(binding);
  const s=data.subscription;
  if(s?.id!==sub||s.plan_id!==row.provider_plan_id||s.custom_id!==row.custom_id||s.plan_overridden===true||String(s.quantity??"1")!=="1")throw Error("Subscription binding mismatch");
  const payment=data.transactions?.find(t=>t.id===tx);
  const state=type==="PAYMENT.SALE.COMPLETED"?["COMPLETED"]:["REFUNDED","PARTIALLY_REFUNDED","REVERSED"];
  // Provider eventual consistency must not turn a refund event into an access grant.
  if(!payment||!state.includes(payment.status))throw Error("PAYMENT_READBACK_PENDING");
  return data;
  }};
 }
 try{
  const result=await refreshEnrollment(db,readBroker,row.member_id,now);
  const positive=["BILLING.SUBSCRIPTION.CREATED","BILLING.SUBSCRIPTION.ACTIVATED","BILLING.SUBSCRIPTION.UPDATED","PAYMENT.SALE.COMPLETED"].includes(type);
  if(positive&&result.status==="PAST_DUE")return {outcome:result.reason||"PAYMENT_READBACK_PENDING",status:result.status};
  return {outcome:"RECONCILED",status:result.status,accessUntil:result.accessUntil,subscriptionId:sub};
 }catch(e){if(e.message==="PAYMENT_READBACK_PENDING")return {outcome:"PAYMENT_READBACK_PENDING"};throw e;}
}
// Bounded retry queue. Failed or unbound events remain pending with retry backoff.
// Duplicate callbacks are harmless; the entitlement ledger uses revision checks.
export async function drainNetworkInbox(env,broker,now){
 if(env.NETWORK_RECONCILIATION_ENABLED!=="true"||!env.NETWORK_DB||!env.NETWORK_INBOX_DB)throw Error("Network reconciliation closed");
 const db=env.NETWORK_INBOX_DB;
 const rows=(await stmt(db,"SELECT event_id,event_type,resource_id,subscription_hint,status,attempts FROM network_verified_inbox WHERE status='NETWORK_RECONCILE_REQUIRED' AND next_attempt_at<=? ORDER BY next_attempt_at,event_id LIMIT 20",now).all()).results;
 let reconciled=0,pending=0;
 for(const row of rows){
  let result;
  try{result=await reconcileNetworkInboxReference(env,broker,row,now);}catch{result={outcome:"RETRY_REQUIRED"};}
  const done=result.outcome==="RECONCILED";
  await stmt(db,"UPDATE network_verified_inbox SET status=?,attempts=attempts+1,next_attempt_at=?,outcome=?,subscription_hint=COALESCE(subscription_hint,?) WHERE event_id=? AND attempts=? AND status='NETWORK_RECONCILE_REQUIRED'",done?"RECONCILED":"NETWORK_RECONCILE_REQUIRED",now+Math.min(3600,30*2**Math.min(row.attempts,7)),result.outcome,result.subscriptionId||null,row.event_id,row.attempts).run();
  if(done)reconciled++;else pending++;
 }
 return {reconciled,pending};
}
