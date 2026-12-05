// Same-origin review candidate; do not deploy before approved release configuration.
import {stripeReleaseReady} from "./stripe-product-readiness.mjs";
import {buyer,productOffer,acceptProductOrder} from "./stripe-product-orders.mjs";
import {beginStripeProduct,ownedStripeOrder} from "./stripe-product-payment.mjs";
import {issueStripeLicense,stripeLicenseDocument} from "./stripe-product-issuance.mjs";
import {stripePrivateAudio} from "./stripe-product-delivery.mjs";
import {stripeProductWebhook} from "./stripe-product-webhook.mjs";
const reply=(status,data)=>Response.json(data,{status,headers:{"Cache-Control":"private, no-store","X-Content-Type-Options":"nosniff","Referrer-Policy":"no-referrer"}});
async function read(req){if(req.headers.get("Content-Type")?.split(";")[0]!=="application/json")throw Error("JSON required");const reader=req.body?.getReader();if(!reader)throw Error("Body required");const chunks=[];let n=0;for(;;){const {done,value}=await reader.read();if(done)break;n+=value.length;if(n>8192){await reader.cancel();throw Error("Body too large");}chunks.push(value);}const bytes=new Uint8Array(n);let i=0;for(const b of chunks){bytes.set(b,i);i+=b.length;}const x=JSON.parse(new TextDecoder("utf-8",{fatal:true}).decode(bytes));if(!x||typeof x!=="object"||Array.isArray(x))throw Error("Invalid body");return x;}
export async function stripeProductRoute(req,env,options={}){
 const u=new URL(req.url),prefix="/api/stripe-product/";
 if(u.pathname==="/api/stripe/webhook")return stripeProductWebhook(req,env,options);
 if(!u.pathname.startsWith(prefix))return null;
 if(u.origin!=="https://brua1.com"||req.method!=="POST"||req.headers.get("Origin")!==u.origin||req.headers.get("X-BruA1-Request")!=="1"||req.headers.get("Sec-Fetch-Site")==="cross-site")return reply(403,{error:"Request rejected"});
 if(!stripeReleaseReady(env))return reply(503,{error:"Commerce not open"});
 const now=options.now??Math.floor(Date.now()/1000),opts={...options,now};
 let b;try{b=await buyer(req,env,now);}catch{return reply(401,{error:"Sign in required"});}
 try{
  const x=await read(req),action=u.pathname.slice(prefix.length);
  if(action==="offer")return reply(200,await productOffer(req,env,x,opts));
  if(action==="accept")return reply(200,await acceptProductOrder(req,env,x,opts));
  if(action==="begin")return reply(200,await beginStripeProduct(req,env,x.id,opts));
  if(action==="library"){
   const rows=await env.ORDERS_DB.prepare("SELECT o.id,o.product_id,o.title,o.tier,o.subtotal,o.total,o.status,o.accepted_at,l.status AS license_status FROM stripe_product_orders o LEFT JOIN stripe_product_licenses l ON l.order_id=o.id WHERE o.member_id=? AND o.buyer_email=? ORDER BY o.accepted_at DESC LIMIT 100").bind(b.id,b.email).all();
   return reply(200,{orders:rows.results.map(o=>({id:o.id,productId:o.product_id,title:o.title,tier:o.tier,subtotal:o.subtotal,total:o.total,status:o.status,acceptedAt:o.accepted_at,licenseReady:o.status==="PAID"&&o.license_status==="ISSUED"}))});
  }
  if(action==="verify"){const o=await ownedStripeOrder(req,env,x.id,now);await issueStripeLicense(env,o.id,opts);return reply(200,{orderId:o.id,verified:true});}
  if(action==="document")return await stripeLicenseDocument(req,env,x.id,opts);
  if(action==="audio")return await stripePrivateAudio(req,env,{id:x.id,format:x.format},opts);
  return reply(404,{error:"Not found"});
 }catch{return reply(409,{error:"Order or delivery unavailable. If charged, do not pay again; contact BruA1 support."});}
}
