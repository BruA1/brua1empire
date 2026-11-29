// Internal reconciliation only. Caller must read an authenticated webhook inbox,
// never accept notification references directly from a public browser.
import {refreshEnrollment} from "./enrollment.mjs";
const SUB_EVENTS=new Set(["BILLING.SUBSCRIPTION.CREATED","BILLING.SUBSCRIPTION.ACTIVATED","BILLING.SUBSCRIPTION.UPDATED","BILLING.SUBSCRIPTION.EXPIRED","BILLING.SUBSCRIPTION.CANCELLED","BILLING.SUBSCRIPTION.SUSPENDED","BILLING.SUBSCRIPTION.PAYMENT.FAILED"]);
const SALE_EVENTS=new Set(["PAYMENT.SALE.COMPLETED","PAYMENT.SALE.REFUNDED","PAYMENT.SALE.REVERSED"]);
const subRE=/^I-[A-Z0-9]{8,32}$/;
const refRE=/^[A-Za-z0-9_-]{1,128}$/;
export async function reconcileNetworkInboxReference(env,broker,reference,now){
 // Disabled in production until queue transport, lifecycle QA and release signoff.
 if(env.NETWORK_RECONCILIATION_ENABLED!=="true"||!env.NETWORK_DB)throw Error("Network reconciliation closed");
 if(reference?.status!=="NETWORK_RECONCILE_REQUIRED"||!refRE.test(reference.event_id||"")||!refRE.test(reference.resource_id||"")||!Number.isSafeInteger(now))throw Error("Invalid verified inbox reference");
 const type=reference.event_type;
 // A sale/refund ID is not a subscription ID. Require authenticated provider
 // resolution and payment history reconciliation in the next integration.
 if(SALE_EVENTS.has(type))return {outcome:"PROVIDER_SALE_RESOLUTION_REQUIRED"};
 if(!SUB_EVENTS.has(type)||!subRE.test(reference.resource_id))throw Error("Invalid subscription event reference");
 const db=env.NETWORK_DB;
 const row=await db.prepare("SELECT member_id FROM network_enrollments WHERE provider_subscription_id=?").bind(reference.resource_id).first();
 // Creation can precede the local subscription binding. Leave unbound events
 // retryable; never create a member or infer ownership from a webhook.
 if(!row)return {outcome:"BINDING_PENDING"};
 const result=await refreshEnrollment(db,broker,row.member_id,now);
 return {outcome:"RECONCILED",status:result.status,accessUntil:result.accessUntil};
}
