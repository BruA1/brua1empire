// Called only by the production raw-body signature verifier.
import {stripeReleaseReady} from "./stripe-product-readiness.mjs";
import {issueStripeLicense} from "./stripe-product-issuance.mjs";
import {reconcileStripeProduct} from "./stripe-product-payment.mjs";
const get=(db,sql,...a)=>db.prepare(sql).bind(...a).first();
const run=(db,sql,...a)=>db.prepare(sql).bind(...a).run();
const reply=(status,data)=>Response.json(data,{status,headers:{"Cache-Control":"no-store"}});
export async function stripeProductEvent(e,env,{provider,now=Math.floor(Date.now()/1000)}={}){
 if(!stripeReleaseReady(env)||e?.livemode!==true||!/^evt_[A-Za-z0-9_]+$/.test(e.id||""))return reply(503,{error:"Event unavailable"});
 const x=e.data?.object,db=env.ORDERS_DB;
 const checkout=["checkout.session.completed","checkout.session.async_payment_succeeded","checkout.session.async_payment_failed"].includes(e.type);
 const refund=["charge.refunded","charge.dispute.created","charge.dispute.closed"].includes(e.type);
 if(!checkout&&!refund)return reply(200,{ignored:true});
 try{
  if(await get(db,"SELECT event_id FROM stripe_product_events WHERE event_id=?",e.id))return reply(200,{received:true,duplicate:true});
  let o;
  if(checkout){
   if(x?.object!=="checkout.session"||x.livemode!==true||!x.metadata?.order_id)return reply(200,{ignored:true});
   o=await get(db,"SELECT * FROM stripe_product_orders WHERE id=? AND stripe_session_id=? AND offer_hash=? AND product_id=? AND tier=?",x.metadata.order_id,x.id,x.metadata.offer_hash||"",x.metadata.product_id||"",x.metadata.tier||"");
   if(!o)return reply(503,{error:"Order binding pending"});
  }else{
   if(typeof x?.payment_intent!=="string")return reply(503,{error:"Payment binding pending"});
   o=await get(db,"SELECT * FROM stripe_product_orders WHERE stripe_payment_intent=?",x.payment_intent);
   if(!o)return reply(503,{error:"Payment binding pending"});
  }
  let disposition;
  if(o.status==="REVOKED")disposition="revoked";
  else{
   try{
    if(refund){await reconcileStripeProduct(env,o,{provider,now});return reply(503,{error:"Refund or dispute reconciliation pending"});}
    await issueStripeLicense(env,o.id,{provider,now});disposition="issued";
   }catch{
    const current=await get(db,"SELECT status FROM stripe_product_orders WHERE id=?",o.id);
    if(current?.status==="REVOKED")disposition="revoked";
    else if(e.type==="checkout.session.async_payment_failed"&&current?.status==="PENDING")disposition="unpaid";
    else return reply(503,{error:"Reconciliation pending"});
   }
  }
  await run(db,"INSERT INTO stripe_product_events(event_id,event_type,order_id,disposition,received_at) VALUES(?,?,?,?,?) ON CONFLICT(event_id) DO NOTHING",e.id,e.type,o.id,disposition,now);
  return reply(200,{received:true,disposition});
 }catch{return reply(503,{error:"Reconciliation unavailable"});}
}
