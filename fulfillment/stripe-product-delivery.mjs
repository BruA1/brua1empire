// Review-only private audio adapter. No public route or original file test.
import {createHash} from "node:crypto";
import {ownedStripeOrder,reconcileStripeProduct} from "./stripe-product-payment.mjs";
const sha=s=>createHash("sha256").update(s).digest("hex");
const get=(db,sql,...a)=>db.prepare(sql).bind(...a).first();
const formats={basic:["mp3"],premium:["mp3","wav"],unlimited:["mp3","wav"]};
export async function stripePrivateAudio(req,env,{id,format},{provider,now=Math.floor(Date.now()/1000)}={}){
 const o=await ownedStripeOrder(req,env,id,now);
 if(!formats[o.tier]?.includes(format))throw Error("Format unavailable");
 const paid=await reconcileStripeProduct(env,o,{provider,now}),db=env.ORDERS_DB;
 const license=await get(db,"SELECT * FROM stripe_product_licenses WHERE order_id=? AND status='ISSUED'",id);
 if(!license||license.product_id!==o.product_id||license.tier!==o.tier||license.member_id!==o.member_id||license.offer_hash!==o.offer_hash||sha(license.document_text)!==license.document_hash)throw Error("Issued license unavailable");
 const asset=await get(db,"SELECT a.* FROM commerce_audio_assets a JOIN commerce_products p ON p.product_id=a.product_id WHERE a.product_id=? AND a.format=? AND p.sale_enabled=1 AND p.rights_cleared=1 AND p.independent_qa_pass=1 AND a.rights_cleared=1 AND a.independent_qa_pass=1 AND a.private_r2_qa_pass=1",o.product_id,format);
 if(!asset||!asset.r2_object_key||!Number.isSafeInteger(asset.size_bytes)||asset.size_bytes<1024||!/^[a-f0-9]{64}$/.test(asset.content_sha256||""))throw Error("Asset unavailable");
 const media=await env.INSTRUMENTAL_MASTERS.get(asset.r2_object_key);
 if(!media?.body||media.size!==asset.size_bytes||media.customMetadata?.sha256!==asset.content_sha256){await media?.body?.cancel();throw Error("Asset integrity unavailable");}
 const claim=await get(db,"INSERT INTO stripe_product_downloads(order_id,format,uses) SELECT o.id,?,1 FROM stripe_product_orders o JOIN stripe_product_licenses l ON l.order_id=o.id JOIN commerce_products p ON p.product_id=o.product_id JOIN commerce_audio_assets a ON a.product_id=p.product_id AND a.format=? WHERE o.id=? AND o.member_id=? AND o.status='PAID' AND o.stripe_payment_intent=? AND l.status='ISSUED' AND l.document_hash=? AND l.product_id=o.product_id AND l.tier=o.tier AND l.member_id=o.member_id AND l.offer_hash=o.offer_hash AND p.sale_enabled=1 AND p.rights_cleared=1 AND p.independent_qa_pass=1 AND a.rights_cleared=1 AND a.independent_qa_pass=1 AND a.private_r2_qa_pass=1 AND a.r2_object_key=? AND a.content_sha256=? AND a.size_bytes=? AND (?='mp3' OR o.tier IN ('premium','unlimited')) ON CONFLICT(order_id,format) DO UPDATE SET uses=uses+1 WHERE uses<3 RETURNING uses",format,format,id,o.member_id,paid.stripe_payment_intent,license.document_hash,asset.r2_object_key,asset.content_sha256,asset.size_bytes,format);
 if(!claim){await media.body.cancel();throw Error("Download unavailable");}
 return new Response(media.body,{headers:{"Cache-Control":"private, no-store","Content-Type":format==="mp3"?"audio/mpeg":"audio/wav","Content-Length":String(media.size),"Content-Disposition":"attachment; filename=BruA1_"+o.product_id+"."+format,"X-Content-Type-Options":"nosniff","Referrer-Policy":"no-referrer"}});
}
