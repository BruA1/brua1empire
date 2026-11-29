// Trusted live signed inbox only. Do not expose this consumer to browsers.
import {productionReconciliationBroker} from "./network-paypal-broker.mjs";
import {drainNetworkInbox,NETWORK_EVENTS} from "../workers/brua1-music-network/reconcile-inbox.mjs";
const plans={monthly:"P-3058357093604013FNMCTNIQ",annual:"P-3PD2803530443734KNMCTNIY"};
const stmt=(db,sql,...args)=>db.prepare(sql).bind(...args);
export async function checkProductionNetworkBinding(env){
 if(env.PAYPAL_ENVIRONMENT!=="live"||!env.NETWORK_DB||!env.ORDERS_DB||env.NETWORK_DB===env.ORDERS_DB)throw Error("Distinct production bindings required");
 const rows=(await stmt(env.NETWORK_DB,"SELECT cycle,provider_plan_id,price_cents,currency,enrollment_enabled FROM network_billing_plans ORDER BY cycle").all()).results;
 if(rows.length!==2||!rows.every(r=>plans[r.cycle]===r.provider_plan_id&&r.currency==="USD"&&r.price_cents===(r.cycle==="monthly"?499:4999)))throw Error("Unexpected membership plan mapping");
 const existing=await stmt(env.ORDERS_DB,"SELECT COUNT(*) AS n FROM network_verified_inbox").first();
 const eligible=await stmt(env.NETWORK_DB,"SELECT COUNT(*) AS n FROM network_enrollments WHERE provider_subscription_id IS NOT NULL").first();
 return {verified:true,queueReady:Number.isInteger(existing?.n),boundEnrollments:eligible.n,reconciliationEnabled:env.NETWORK_RECONCILIATION_ENABLED==="true",enrollmentEnabled:env.NETWORK_SUBSCRIPTION_ENROLLMENT_ENABLED==="true"};
}
export async function processProductionNetworkInbox(env,now=Math.floor(Date.now()/1000),transport=fetch){
 if(env.NETWORK_RECONCILIATION_ENABLED!=="true")throw Error("Reconciliation closed");
 const ready=await checkProductionNetworkBinding(env);
 if(!ready.queueReady)throw Error("Queue missing");
 const db=env.ORDERS_DB,marks=NETWORK_EVENTS.map(()=>"?").join(",");
 // Source rows exist only after PayPal signature verification. No browser input.
 await stmt(db,"INSERT INTO network_verified_inbox(event_id,event_type,resource_id,next_attempt_at) SELECT c.event_id,c.event_type,c.resource_id,? FROM commerce_webhook_inbox c WHERE c.status='NETWORK_RECONCILE_REQUIRED' AND c.resource_id IS NOT NULL AND c.event_type IN ("+marks+") AND NOT EXISTS(SELECT 1 FROM network_verified_inbox n WHERE n.event_id=c.event_id) ORDER BY c.received_at,c.event_id LIMIT 20 ON CONFLICT(event_id) DO NOTHING",now,...NETWORK_EVENTS).run();
 return drainNetworkInbox({...env,NETWORK_INBOX_DB:db},productionReconciliationBroker(env,transport),now);
}
