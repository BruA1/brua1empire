// Review candidate; no public route. Only an independently verified paid order can issue.
import {createHash} from "node:crypto";
import {stripeReleaseReady,resolveStripeProduct} from "./stripe-product-readiness.mjs";
import {reconcileStripeProduct,ownedStripeOrder} from "./stripe-product-payment.mjs";
const sha=s=>createHash("sha256").update(s).digest("hex");
const get=(db,sql,...a)=>db.prepare(sql).bind(...a).first();
const run=(db,sql,...a)=>db.prepare(sql).bind(...a).run();
export async function issueStripeLicense(env,id,{provider,now=Math.floor(Date.now()/1000)}={}){
 if(!stripeReleaseReady(env))throw Error("Commercial release locked");
 const db=env.ORDERS_DB,o=await get(db,"SELECT * FROM stripe_product_orders WHERE id=?",id);
 if(!o||!["PENDING","PAID"].includes(o.status)||sha(o.terms_text)!==o.terms_hash||sha(o.schedule_text)!==o.schedule_hash)throw Error("Order unavailable");
 const p=await reconcileStripeProduct(env,o,{provider,now});
 const offer=await resolveStripeProduct(env,p.product_id,p.tier);
 if(offer.priceCents!==p.subtotal||offer.termsVersion!==p.terms_version||offer.termsHash!==p.terms_hash||env.APPROVED_PUBLISHING_SCHEDULE_VERSION!==p.schedule_version)throw Error("License release unavailable");
 const text=["BruA1 LLC — Instrumental License","License reference: "+p.id,"Licensee: "+p.buyer_email,"Instrumental: "+p.title+" ("+p.product_id+")","Tier: "+p.tier,"Currency: USD","Paid total cents: "+p.total,"Accepted UTC: "+new Date(p.accepted_at*1000).toISOString(),"Payment verified UTC: "+new Date(p.paid_at*1000).toISOString(),"Agreement version: "+p.terms_version,"Agreement SHA-256: "+p.terms_hash,"Publishing schedule version: "+p.schedule_version,"Publishing SHA-256: "+p.schedule_hash,"","ACCEPTED AGREEMENT",p.terms_text,"","ACCEPTED PUBLISHING SCHEDULE",p.schedule_text].join("\n");
 const digest=sha(text);
 await run(db,"INSERT INTO stripe_product_licenses(order_id,product_id,member_id,tier,offer_hash,document_text,document_hash,status) SELECT id,product_id,member_id,tier,offer_hash,?,?,'ISSUED' FROM stripe_product_orders WHERE id=? AND status='PAID' AND stripe_payment_intent=? ON CONFLICT(order_id) DO NOTHING",text,digest,id,p.stripe_payment_intent);
 const l=await get(db,"SELECT l.* FROM stripe_product_licenses l JOIN stripe_product_orders o ON o.id=l.order_id WHERE l.order_id=? AND l.status='ISSUED' AND o.status='PAID'",id);
 if(!l||l.document_hash!==digest||sha(l.document_text)!==digest||l.member_id!==p.member_id||l.product_id!==p.product_id||l.tier!==p.tier||l.offer_hash!==p.offer_hash)throw Error("License issuance conflict");
 return {orderId:id,productId:p.product_id,tier:p.tier,documentHash:digest};
}
export async function stripeLicenseDocument(req,env,id,options={}){
 const o=await ownedStripeOrder(req,env,id,options.now??Math.floor(Date.now()/1000));
 await issueStripeLicense(env,o.id,options);
 const l=await get(env.ORDERS_DB,"SELECT l.document_text,l.document_hash FROM stripe_product_licenses l JOIN stripe_product_orders o ON o.id=l.order_id WHERE l.order_id=? AND l.member_id=? AND l.status='ISSUED' AND o.status='PAID'",id,o.member_id);
 if(!l||sha(l.document_text)!==l.document_hash)throw Error("Document unavailable");
 return new Response(l.document_text,{headers:{"Cache-Control":"private, no-store","Content-Type":"text/plain; charset=utf-8","Content-Disposition":"attachment; filename=BruA1_"+o.product_id+"_License.txt","X-Content-Type-Options":"nosniff","Referrer-Policy":"no-referrer"}});
}
