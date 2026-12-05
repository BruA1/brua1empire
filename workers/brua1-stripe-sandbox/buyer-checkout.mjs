// Test-only checkout foundation. No live keys, real licenses or private music bindings.
import {createHash} from "node:crypto";
import {syntheticAudio} from "./synthetic-audio.mjs";
import {sessionFrom} from "../brua1-music-network/customer-route.mjs";
import {scopedHash} from "../brua1-music-network/password-auth.mjs";
const ORIGIN="https://brua1.com";
const PRICE=Object.freeze({basic:2999,premium:5999,unlimited:9999});
const TERMS="BRUA1-SYNTHETIC-TEST-V1: Sandbox payment only. No enforceable license or original audio. No rights granted.";
const hash=s=>createHash("sha256").update(s).digest("hex");
const stmt=(db,sql,...args)=>db.prepare(sql).bind(...args);
const get=(db,sql,...args)=>stmt(db,sql,...args).first();
const reply=(status,data)=>Response.json(data,{status,headers:{"Cache-Control":"no-store","X-Content-Type-Options":"nosniff","Referrer-Policy":"no-referrer"}});
export const testTerms={text:TERMS,sha256:hash(TERMS)};
async function buyer(req,env,now){
 if(req.headers.has("Authorization"))return null;
 const token=sessionFrom(req);if(!token)return null;
 return get(env.NETWORK_DB,"SELECT m.id,a.email FROM network_sessions s JOIN network_members m ON m.id=s.member_id JOIN network_password_accounts a ON a.member_id=m.id JOIN customer_account_consents c ON c.member_id=m.id WHERE s.token_hash=? AND s.expires_at>? AND s.revoked_at IS NULL AND m.status='ACTIVE' AND a.verified_at IS NOT NULL",scopedHash(token,"customer"),now);
}
class StripeTestError extends Error{constructor(reference){super("Stripe test unavailable");this.reference=reference;}}
export function sandboxStripe(env,transport=fetch){
 if(typeof env.STRIPE_TEST_SECRET!=="string"||!/^(sk|rk)_test_/.test(env.STRIPE_TEST_SECRET))throw new StripeTestError("STRIPE-KEY-FORMAT");
 const call=async(path,body,key)=>{
  const r=await transport("https://api.stripe.com/v1/"+path,{method:body?"POST":"GET",redirect:"manual",headers:{Authorization:"Bearer "+env.STRIPE_TEST_SECRET,...(body?{"Content-Type":"application/x-www-form-urlencoded","Idempotency-Key":key}:{})},...(body?{body}:{})});
  if(!r.ok){let e;try{e=(await r.json()).error}catch{}const code=typeof e?.code==="string"&&/^[a-z0-9_]{1,64}$/.test(e.code)?e.code:"unknown";const param=typeof e?.param==="string"&&/^[a-z0-9_\[\]]{1,100}$/.test(e.param)?e.param:"none";throw new StripeTestError("STRIPE-"+r.status+"-"+code+"-"+param);}
  const x=await r.json();if(x.livemode!==false)throw new StripeTestError("STRIPE-NOT-TEST");return x;
 };
 return {create:(order)=>call("checkout/sessions",new URLSearchParams({mode:"payment",customer_email:order.email,client_reference_id:order.id,"metadata[environment]":"sandbox","metadata[test_purpose]":"buyer_checkout","metadata[order_id]":order.id,"metadata[terms_hash]":order.terms_hash,"line_items[0][price_data][currency]":"usd","line_items[0][price_data][unit_amount]":String(order.subtotal),"line_items[0][price_data][product_data][name]":"BruA1 synthetic "+order.tier+" license test","line_items[0][quantity]":"1","automatic_tax[enabled]":"true",success_url:ORIGIN+"/stripe-pilot?result=return&order="+order.id,cancel_url:ORIGIN+"/stripe-pilot?result=cancel&order="+order.id}),"brua1-sandbox-"+order.id),retrieve:id=>call("checkout/sessions/"+encodeURIComponent(id)+"?expand%5B%5D=payment_intent.latest_charge&expand%5B%5D=line_items")};
}
function validPaid(s,o){
 const pi=s.payment_intent,c=pi?.latest_charge,l=s.line_items?.data;
 return s.livemode===false&&s.id===o.session_id&&s.mode==="payment"&&s.client_reference_id===o.id&&s.metadata?.environment==="sandbox"&&s.metadata.order_id===o.id&&s.metadata.terms_hash===o.terms_hash&&s.customer_details?.email?.trim().toLowerCase()===o.email&&s.status==="complete"&&s.payment_status==="paid"&&s.currency==="usd"&&s.amount_subtotal===o.subtotal&&Number.isSafeInteger(s.total_details?.amount_tax)&&s.total_details.amount_tax>=0&&s.amount_total===o.subtotal+s.total_details.amount_tax&&s.total_details.amount_discount===0&&s.total_details.amount_shipping===0&&s.automatic_tax?.enabled===true&&s.automatic_tax.status==="complete"&&pi?.livemode===false&&pi.status==="succeeded"&&pi.amount_received===s.amount_total&&pi.currency==="usd"&&c?.livemode===false&&c.paid===true&&c.captured===true&&c.refunded===false&&c.disputed===false&&c.amount_refunded===0&&c.amount===s.amount_total&&c.currency==="usd"&&typeof pi.id==="string"&&pi.id.startsWith("pi_")&&l?.length===1&&s.line_items.has_more===false&&l[0].quantity===1&&l[0].amount_subtotal===o.subtotal&&l[0].currency==="usd";
}
// Reconcile against Stripe itself; signed events are notifications, not payment proof.
async function reconcile(db,o,provider,now){
 const s=await provider.retrieve(o.session_id);
 if(!validPaid(s,o)){
  if(o.status==="PAID_TEST")await stmt(db,"UPDATE stripe_buyer_test_orders SET status='REVOKED' WHERE id=? AND member_id=? AND status='PAID_TEST'",o.id,o.member_id).run();
  return {status:o.status==="PAID_TEST"?"revoked":"unpaid",s};
 }
 await stmt(db,"UPDATE stripe_buyer_test_orders SET status='PAID_TEST',payment_intent=?,paid_at=?,total=?,tax=? WHERE id=? AND member_id=? AND session_id=? AND status='PENDING'",s.payment_intent.id,now,s.amount_total,s.total_details.amount_tax,o.id,o.member_id,o.session_id).run();
 const paid=await get(db,"SELECT status,payment_intent,total FROM stripe_buyer_test_orders WHERE id=? AND member_id=?",o.id,o.member_id);
 return {status:paid?.status==="PAID_TEST"&&paid.payment_intent===s.payment_intent.id&&paid.total===s.amount_total?"paid":paid?.status==="REVOKED"?"revoked":"unpaid",s};
}
// Called ONLY by the existing raw-body Stripe signature-verified dispatcher.
export async function buyerVerifiedEvent(e,env,{stripe,now=Math.floor(Date.now()/1000)}={}){
 if(env.LIVE_CHECKOUT_ENABLED!=="false"||!env.ORDERS_DB||e?.livemode!==false||!/^evt_[A-Za-z0-9_]+$/.test(e.id||""))return reply(400,{error:"Invalid test event"});
 const x=e.data?.object,db=env.ORDERS_DB;
 const checkout=["checkout.session.completed","checkout.session.async_payment_succeeded","checkout.session.async_payment_failed"].includes(e.type);
 const charge=["charge.refunded","charge.dispute.created","charge.dispute.closed"].includes(e.type);
 if(!checkout&&!charge)return reply(200,{received:true,ignored:true});
 try{
  if(await get(db,"SELECT event_id FROM stripe_buyer_test_events WHERE event_id=?",e.id))return reply(200,{received:true,duplicate:true});
  let o;
  if(checkout){
   if(x?.object!=="checkout.session"||x.livemode!==false||x.metadata?.test_purpose!=="buyer_checkout")return reply(200,{received:true,ignored:true});
   o=await get(db,"SELECT * FROM stripe_buyer_test_orders WHERE id=? AND session_id=? AND terms_hash=?",x.metadata.order_id||"",x.id||"",x.metadata.terms_hash||"");
   if(!o)return reply(503,{error:"Order binding pending"});
  }else{
   if(x?.livemode!==false||typeof x.payment_intent!=="string")return reply(200,{received:true,ignored:true});
   o=await get(db,"SELECT * FROM stripe_buyer_test_orders WHERE payment_intent=?",x.payment_intent);
   if(!o)return reply(200,{received:true,ignored:true});
  }
  const r=o.status==="REVOKED"?{status:"revoked"}:await reconcile(db,o,stripe||sandboxStripe(env),now);
  await stmt(db,"INSERT INTO stripe_buyer_test_events(event_id,order_id,event_type,disposition,received_at) VALUES(?,?,?,?,?) ON CONFLICT(event_id) DO NOTHING",e.id,o.id,e.type,r.status,now).run();
  return reply(200,{received:true,testOnly:true,disposition:r.status});
 }catch{return reply(503,{error:"Test event reconciliation unavailable"});}
}
export async function buyerTestCheckout(req,env,{now=Math.floor(Date.now()/1000),stripe}={}){
 const u=new URL(req.url);
 if(u.origin!==ORIGIN||req.method!=="POST"||req.headers.get("Origin")!==ORIGIN||req.headers.get("X-BruA1-Request")!=="1"||req.headers.get("Sec-Fetch-Site")==="cross-site")return reply(403,{error:"Origin rejected"});
 if(env.STRIPE_BUYER_TEST_ENABLED!=="true"||env.LIVE_CHECKOUT_ENABLED!=="false"||!env.NETWORK_DB||!env.ORDERS_DB)return reply(503,{error:"Test checkout locked"});
 try{
  const user=await buyer(req,env,now);if(!user)return reply(401,{error:"Sign in required"});
  // An explicit test-owner allowlist avoids presenting sandbox checkout to real customers.
  if(!env.STRIPE_TEST_OWNER_EMAIL||user.email!==env.STRIPE_TEST_OWNER_EMAIL)return reply(403,{error:"Private test only"});
  if(req.headers.get("Content-Type")?.split(";")[0]!=="application/json")return reply(400,{error:"JSON required"});
  const reader=req.body?.getReader();if(!reader)return reply(400,{error:"Invalid request"});let length=0;const chunks=[];for(;;){const {done,value}=await reader.read();if(done)break;length+=value.length;if(length>2048){await reader.cancel();return reply(413,{error:"Invalid request"});}chunks.push(value);}const bytes=new Uint8Array(length);let offset=0;for(const c of chunks){bytes.set(c,offset);offset+=c.length;}const raw=new TextDecoder("utf-8",{fatal:true}).decode(bytes);
  const x=JSON.parse(raw);if(!x||typeof x!=="object"||Array.isArray(x)||!(/^[a-f0-9-]{36}$/).test(x.id||""))return reply(400,{error:"Invalid request"});
  const db=env.ORDERS_DB;
  if(u.pathname==="/api/stripe-test/create"){
   if(!Object.hasOwn(PRICE,x.tier)||x.accepted!==true||x.termsHash!==testTerms.sha256)return reply(400,{error:"Select tier and accept exact test terms"});
   await stmt(db,"INSERT INTO stripe_buyer_test_orders(id,member_id,email,tier,subtotal,terms_text,terms_hash,accepted_at) VALUES(?,?,?,?,?,?,?,?) ON CONFLICT(id) DO NOTHING",x.id,user.id,user.email,x.tier,PRICE[x.tier],TERMS,testTerms.sha256,now).run();
   let o=await get(db,"SELECT * FROM stripe_buyer_test_orders WHERE id=? AND member_id=?",x.id,user.id);
   if(!o||o.tier!==x.tier||o.email!==user.email||o.terms_hash!==testTerms.sha256||o.status!=="PENDING")return reply(409,{error:"Order conflict"});
   if(now-o.accepted_at>3600)return reply(409,{error:"Test checkout expired; use a new order"});
   const provider=stripe||sandboxStripe(env);
   const s=o.session_id?await provider.retrieve(o.session_id):await provider.create(o);
   if((o.session_id&&s.id!==o.session_id)||s.livemode!==false||!/^cs_test_[A-Za-z0-9]+$/.test(s.id||"")||s.client_reference_id!==o.id||s.metadata?.order_id!==o.id||s.metadata?.terms_hash!==o.terms_hash||s.amount_subtotal!==o.subtotal||s.currency!=="usd"||typeof s.url!=="string"||new URL(s.url).origin!=="https://checkout.stripe.com")return reply(502,{error:"Invalid test session"});
   await stmt(db,"UPDATE stripe_buyer_test_orders SET session_id=? WHERE id=? AND member_id=? AND session_id IS NULL AND status='PENDING'",s.id,o.id,user.id).run();
   o=await get(db,"SELECT session_id FROM stripe_buyer_test_orders WHERE id=? AND member_id=?",o.id,user.id);
   if(o?.session_id!==s.id)return reply(409,{error:"Session conflict"});
   return reply(200,{orderId:x.id,sessionId:s.id,url:s.url,testOnly:true});
  }
  if(!["/api/stripe-test/reconcile","/api/stripe-test/document","/api/stripe-test/audio"].includes(u.pathname))return reply(404,{error:"Not found"});
  const o=await get(db,"SELECT * FROM stripe_buyer_test_orders WHERE id=? AND member_id=?",x.id,user.id);
  if(!o?.session_id||o.email!==user.email||o.status==="REVOKED")return reply(404,{error:"Order unavailable"});
  const reconciliation=await reconcile(db,o,stripe||sandboxStripe(env),now),s=reconciliation.s;
  if(reconciliation.status!=="paid")return reply(409,{error:"Payment not verified"});
  if(u.pathname==="/api/stripe-test/audio"){
   const format=x.format;
   if(format!=="mp3"&&(format!=="wav"||o.tier==="basic"))return reply(403,{error:"Format not included in test tier"});
   if(hash(o.terms_text)!==o.terms_hash)return reply(409,{error:"Agreement mismatch"});
   const bytes=syntheticAudio(format);
   const claim=await stmt(db,"INSERT INTO stripe_buyer_test_audio(order_id,format,uses) SELECT id,?,1 FROM stripe_buyer_test_orders WHERE id=? AND member_id=? AND status='PAID_TEST' AND paid_at>? AND (?='mp3' OR tier IN ('premium','unlimited')) ON CONFLICT(order_id,format) DO UPDATE SET uses=uses+1 WHERE uses<3 RETURNING uses",format,o.id,user.id,now-86400,format).first();
   if(!claim)return reply(403,{error:"Test audio unavailable"});
   return new Response(bytes,{headers:{"Cache-Control":"no-store","Content-Type":format==="mp3"?"audio/mpeg":"audio/wav","Content-Disposition":"attachment; filename=BRUA1-SYNTHETIC-TEST-TONE."+format,"X-Content-Type-Options":"nosniff","Referrer-Policy":"no-referrer"}});
  }
  if(u.pathname==="/api/stripe-test/document"){
   // Only the authenticated buyer can claim the synthetic document, after fresh provider verification.
   if(hash(o.terms_text)!==o.terms_hash)return reply(409,{error:"Agreement mismatch"});
   const claim=await stmt(db,"UPDATE stripe_buyer_test_orders SET document_uses=document_uses+1 WHERE id=? AND member_id=? AND status='PAID_TEST' AND document_uses<3 AND paid_at>? RETURNING document_uses",o.id,user.id,now-86400).first();
   if(!claim)return reply(403,{error:"Test document unavailable"});
   const text=["BRUA1 LLC — TEST ONLY / NO RIGHTS GRANTED","Order: "+o.id,"Tier: "+o.tier,"Verified test payment: "+(s.amount_total/100).toFixed(2)+" USD","Agreement hash: "+o.terms_hash,"Accepted UTC: "+new Date(o.accepted_at*1000).toISOString(),o.terms_text].join("\n");
   return new Response(text,{headers:{"Cache-Control":"no-store","Content-Type":"text/plain; charset=utf-8","Content-Disposition":"attachment; filename=BRUA1-SYNTHETIC-TEST-LICENSE.txt","X-Content-Type-Options":"nosniff","Referrer-Policy":"no-referrer"}});
  }
  return reply(200,{orderId:o.id,status:"PAID_TEST",tier:o.tier,subtotal:o.subtotal,total:s.amount_total,testOnly:true,fulfillment:false,formats:o.tier==="basic"?["mp3"]:["mp3","wav"]});
 }catch(e){const ref=e instanceof StripeTestError?e.reference:"CHECKOUT-BACKEND";return reply(503,{error:"Test checkout unavailable ("+ref+")",reference:ref});}
}
