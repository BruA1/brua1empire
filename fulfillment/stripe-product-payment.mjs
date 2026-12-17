// Review-only: no public route or production deployment.
import {createHash} from "node:crypto";
import {buyer} from "./stripe-product-orders.mjs";
import {stripeReleaseReady,resolveStripeProduct} from "./stripe-product-readiness.mjs";
const sha=s=>createHash("sha256").update(s).digest("hex");
const get=(db,sql,...a)=>db.prepare(sql).bind(...a).first();
const run=(db,sql,...a)=>db.prepare(sql).bind(...a).run();
const uuid=/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/;
// Only gate new purchases. Existing payment lookups and refund handling must still work.
function approvedBeatTaxCode(env,tier){
 const code={basic:env.BEAT_TAX_CODE_BASIC,premium:env.BEAT_TAX_CODE_PREMIUM,unlimited:env.BEAT_TAX_CODE_UNLIMITED}[tier];
 if(env.LOCAL_SALES_TAX_REGISTRATION_VERIFIED!=="true"||env.BEAT_TAX_CODES_APPROVED!=="true"||
    typeof code!=="string"||!/^txcd_[0-9]{8}$/.test(code)||code==="txcd_10202000"){
   throw Error("Beat tax review pending");
 }
 return code;
}
export function stripeProductProvider(env,transport=fetch){
 if(!stripeReleaseReady(env))throw Error("Commercial release locked");
 async function call(path,body,key){
  const r=await transport("https://api.stripe.com/v1/"+path,{method:body?"POST":"GET",redirect:"manual",headers:{Authorization:"Bearer "+env.STRIPE_LIVE_SECRET,...(body?{"Content-Type":"application/x-www-form-urlencoded","Idempotency-Key":key}:{})},...(body?{body}:{})});
  if(!r.ok)throw Error("Payment provider unavailable");const s=await r.json();if(s.livemode!==true)throw Error("Provider mode mismatch");return s;
 }
 return {create:o=>call("checkout/sessions",new URLSearchParams({mode:"payment",customer_email:o.buyer_email,client_reference_id:o.id,"metadata[order_id]":o.id,"metadata[product_id]":o.product_id,"metadata[tier]":o.tier,"metadata[offer_hash]":o.offer_hash,"payment_intent_data[metadata][order_id]":o.id,"payment_intent_data[metadata][offer_hash]":o.offer_hash,"line_items[0][price_data][currency]":"usd","line_items[0][price_data][unit_amount]":String(o.subtotal),"line_items[0][price_data][product_data][tax_code]":approvedBeatTaxCode(env,o.tier),"line_items[0][price_data][product_data][name]":o.title+" — "+o.tier,"line_items[0][quantity]":"1","automatic_tax[enabled]":"true","adaptive_pricing[enabled]":"false",success_url:"https://brua1.com/customer-account?order="+o.id,cancel_url:"https://brua1.com/customer-account?checkout=canceled"}),"brua1-product-"+o.id),retrieve:id=>call("checkout/sessions/"+encodeURIComponent(id)+"?expand%5B%5D=payment_intent.latest_charge&expand%5B%5D=line_items")};
}
function bound(s,o){return s?.livemode===true&&/^cs_live_[A-Za-z0-9]+$/.test(s.id||"")&&s.mode==="payment"&&s.client_reference_id===o.id&&s.metadata?.order_id===o.id&&s.metadata.product_id===o.product_id&&s.metadata.tier===o.tier&&s.metadata.offer_hash===o.offer_hash&&s.amount_subtotal===o.subtotal&&s.currency==="usd";}
export function verifiedProductPayment(s,o){
 const p=s?.payment_intent,c=p?.latest_charge,l=s?.line_items?.data,t=s?.total_details;
 return !!(bound(s,o)&&s.id===o.stripe_session_id&&s.customer_details?.email?.trim().toLowerCase()===o.buyer_email&&s.status==="complete"&&s.payment_status==="paid"&&Number.isSafeInteger(t?.amount_tax)&&t.amount_tax>=0&&t.amount_discount===0&&t.amount_shipping===0&&s.amount_total===o.subtotal+t.amount_tax&&s.automatic_tax?.enabled===true&&s.automatic_tax.status==="complete"&&p?.livemode===true&&/^pi_[A-Za-z0-9]+$/.test(p.id||"")&&p.status==="succeeded"&&p.currency==="usd"&&p.amount_received===s.amount_total&&c?.livemode===true&&c.paid===true&&c.captured===true&&c.refunded===false&&c.disputed===false&&c.amount_refunded===0&&c.amount===s.amount_total&&c.currency==="usd"&&l?.length===1&&s.line_items.has_more===false&&l[0].quantity===1&&l[0].amount_subtotal===o.subtotal&&l[0].currency==="usd");
}
export async function ownedStripeOrder(req,env,id,now){
 if(!stripeReleaseReady(env)||!uuid.test(id||""))throw Error("Order unavailable");
 const b=await buyer(req,env,now),o=await get(env.ORDERS_DB,"SELECT * FROM stripe_product_orders WHERE id=? AND member_id=?",id,b.id);
 if(!o||o.buyer_email!==b.email||o.status==="REVOKED"||o.status==="HOLD"||sha(o.terms_text)!==o.terms_hash||sha(o.schedule_text)!==o.schedule_hash)throw Error("Order unavailable");return o;
}
export async function beginStripeProduct(req,env,id,{now=Math.floor(Date.now()/1000),provider}={}){
 const o=await ownedStripeOrder(req,env,id,now),db=env.ORDERS_DB;
 if(!["ACCEPTED","CREATING","PENDING"].includes(o.status)||now-o.accepted_at>3600)throw Error("Order unavailable");
 const p=await resolveStripeProduct(env,o.product_id,o.tier);
 if(p.priceCents!==o.subtotal||p.termsHash!==o.terms_hash||p.termsVersion!==o.terms_version||env.APPROVED_PUBLISHING_SCHEDULE_VERSION!==o.schedule_version)throw Error("Offer changed");
 approvedBeatTaxCode(env,o.tier);
 const api=provider||stripeProductProvider(env);
 await run(db,"UPDATE stripe_product_orders SET status='CREATING' WHERE id=? AND status='ACCEPTED'",o.id);
 const s=o.stripe_session_id?await api.retrieve(o.stripe_session_id):await api.create(o);
 if(!bound(s,o)||s.status!=="open"||s.payment_status!=="unpaid"||typeof s.url!=="string"||new URL(s.url).origin!=="https://checkout.stripe.com")throw Error("Invalid checkout session");
 await run(db,"UPDATE stripe_product_orders SET stripe_session_id=?,status='PENDING' WHERE id=? AND status IN ('CREATING','PENDING') AND (stripe_session_id IS NULL OR stripe_session_id=?)",s.id,o.id,s.id);
 const saved=await get(db,"SELECT stripe_session_id,status FROM stripe_product_orders WHERE id=?",o.id);
 if(saved?.stripe_session_id!==s.id||saved.status!=="PENDING")throw Error("Session conflict");
 return {orderId:o.id,url:s.url};
}
export async function reconcileStripeProduct(env,o,{provider,now=Math.floor(Date.now()/1000)}={}){
 if(!stripeReleaseReady(env)||!o?.stripe_session_id||!["PENDING","PAID"].includes(o.status))throw Error("Order unavailable");
 const db=env.ORDERS_DB,s=await (provider||stripeProductProvider(env)).retrieve(o.stripe_session_id);
 if(!verifiedProductPayment(s,o)){
  if(o.status==="PAID")await run(db,"UPDATE stripe_product_orders SET status='REVOKED',revoked_at=? WHERE id=? AND status='PAID'",now,o.id);
  throw Error("Payment not verified");
 }
 await run(db,"UPDATE stripe_product_orders SET status='PAID',stripe_payment_intent=?,total=?,tax=?,paid_at=? WHERE id=? AND status='PENDING' AND stripe_session_id=?",s.payment_intent.id,s.amount_total,s.total_details.amount_tax,now,o.id,s.id);
 const paid=await get(db,"SELECT * FROM stripe_product_orders WHERE id=?",o.id);
 if(paid?.status!=="PAID"||paid.stripe_payment_intent!==s.payment_intent.id||paid.total!==s.amount_total||paid.tax!==s.total_details.amount_tax)throw Error("Payment conflict");
 return paid;
}
