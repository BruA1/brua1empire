// Review-only product order and assent service. No Stripe transport or public route.
import {createHash} from "node:crypto";
import {resolveStripeProduct} from "./stripe-product-readiness.mjs";
import {sessionFrom} from "../workers/brua1-music-network/customer-route.mjs";
import {scopedHash} from "../workers/brua1-music-network/password-auth.mjs";
const sha=s=>createHash("sha256").update(s).digest("hex");
const uuid=/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/;
const hex=/^[a-f0-9]{64}$/;
const get=(db,sql,...args)=>db.prepare(sql).bind(...args).first();
const write=(db,sql,...args)=>db.prepare(sql).bind(...args).run();
export async function buyer(req,env,now){
 if(new URL(req.url).origin!=="https://brua1.com"||req.method!=="POST"||req.headers.get("Origin")!=="https://brua1.com"||req.headers.get("X-BruA1-Request")!=="1"||req.headers.get("Sec-Fetch-Site")==="cross-site"||req.headers.has("Authorization"))throw Error("Invalid request origin");
 const token=sessionFrom(req);if(!token||!env.NETWORK_DB)throw Error("Sign in required");
 const b=await get(env.NETWORK_DB,"SELECT m.id,a.email FROM network_sessions s JOIN network_members m ON m.id=s.member_id JOIN network_password_accounts a ON a.member_id=m.id JOIN customer_account_consents c ON c.member_id=m.id WHERE s.token_hash=? AND s.expires_at>? AND s.revoked_at IS NULL AND m.status='ACTIVE' AND a.verified_at IS NOT NULL",scopedHash(token,"customer"),now);
 if(!b||typeof b.email!=="string")throw Error("Sign in required");return b;
}
async function offerFor(env,productId,tier){
 const p=await resolveStripeProduct(env,productId,tier),db=env.ORDERS_DB;
 const terms=await get(db,"SELECT document_text FROM commerce_approved_terms WHERE version=? AND sha256=?",p.termsVersion,p.termsHash);
 if(!terms||typeof terms.document_text!=="string"||sha(terms.document_text)!==p.termsHash)throw Error("Agreement unavailable");
 // Require exactly one approved schedule for the explicitly pinned release version.
 const version=env.APPROVED_PUBLISHING_SCHEDULE_VERSION;
 if(typeof version!=="string"||!version)throw Error("Publishing release not pinned");
 const s=await get(db,"SELECT schedule_sha256,schedule_document FROM commerce_publishing_schedules WHERE product_id=? AND schedule_version=? AND approved_at IS NOT NULL AND approved_at!='' AND (SELECT COUNT(*) FROM commerce_publishing_schedules WHERE product_id=? AND schedule_version=?)=1",productId,version,productId,version);
 if(!s||typeof s.schedule_document!=="string"||!hex.test(s.schedule_sha256)||sha(s.schedule_document)!==s.schedule_sha256)throw Error("Publishing schedule unavailable");
 const snapshot={productId:p.productId,title:p.title,tier:p.tier,priceCents:p.priceCents,currency:p.currency,formats:p.formats,termsVersion:p.termsVersion,termsHash:p.termsHash,scheduleVersion:version,scheduleHash:s.schedule_sha256};
 return {...snapshot,offerHash:sha(JSON.stringify(snapshot)),termsText:terms.document_text,scheduleText:s.schedule_document};
}
export async function productOffer(req,env,input,{now=Math.floor(Date.now()/1000)}={}){
 await buyer(req,env,now);return offerFor(env,input?.productId,input?.tier);
}
export async function acceptProductOrder(req,env,input,{now=Math.floor(Date.now()/1000)}={}){
 const b=await buyer(req,env,now);
 if(!uuid.test(input?.id||"")||input.accepted!==true||!hex.test(input.offerHash||""))throw Error("Exact affirmative acceptance required");
 const p=await offerFor(env,input.productId,input.tier);
 if(p.offerHash!==input.offerHash)throw Error("Offer changed; review again");
 const db=env.ORDERS_DB;
 await write(db,"INSERT INTO stripe_product_orders(id,member_id,buyer_email,product_id,title,tier,subtotal,currency,terms_version,terms_hash,terms_text,schedule_version,schedule_hash,schedule_text,offer_hash,accepted_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?) ON CONFLICT(id) DO NOTHING",input.id,b.id,b.email,p.productId,p.title,p.tier,p.priceCents,p.currency,p.termsVersion,p.termsHash,p.termsText,p.scheduleVersion,p.scheduleHash,p.scheduleText,p.offerHash,now);
 const o=await get(db,"SELECT id,member_id,buyer_email,product_id,tier,subtotal,currency,offer_hash,accepted_at,status FROM stripe_product_orders WHERE id=? AND member_id=?",input.id,b.id);
 if(!o||o.buyer_email!==b.email||o.offer_hash!==p.offerHash||o.product_id!==p.productId||o.tier!==p.tier||o.subtotal!==p.priceCents||o.status!=="ACCEPTED")throw Error("Order conflict");
 return {orderId:o.id,productId:o.product_id,tier:o.tier,priceCents:o.subtotal,currency:o.currency,acceptedAt:o.accepted_at,status:o.status,paymentCreated:false};
}
