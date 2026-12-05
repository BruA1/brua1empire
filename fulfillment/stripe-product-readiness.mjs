// Provider-neutral catalog eligibility for the forthcoming Stripe production adapter.
const HELD=new Set(["BRUA1-INS-0004","BRUA1-INS-0019","BRUA1-INS-0026"]);
const PRICE=Object.freeze({basic:2999,premium:5999,unlimited:9999});
const FORMATS=Object.freeze({basic:["mp3"],premium:["mp3","wav"],unlimited:["mp3","wav"]});
const hash=/^[a-f0-9]{64}$/;
const required=["CHECKOUT_ROUTES_ENABLED","LIVE_CHECKOUT_ENABLED","LICENSE_ISSUANCE_ENABLED","REAL_AUDIO_DELIVERY_ENABLED","MERCHANT_IDENTITY_VERIFIED","FINAL_TERMS_PUBLISHED","OWNER_FINAL_GO_LIVE_SIGNOFF","RIGHTS_REVIEW_COMPLETED","DELIVERY_INTEGRATION_QA_PASS","PRODUCTION_STRIPE_QA_PASS","WEBHOOK_SIGNATURE_QA_PASS","REFUND_AND_DISPUTE_QA_PASS","BUYER_RECEIPT_SERVICE_QA_PASS","PRIVACY_AND_REFUND_POLICY_APPROVED","TAX_CONFIGURATION_VERIFIED","LOCAL_OCCUPATIONAL_LICENSE_VERIFIED"];
// Deliberately unused by public routes until the full Stripe production adapter is reviewed.
export function stripeReleaseReady(env){
 return required.every(k=>env?.[k]==="true")&&env.STRIPE_ENVIRONMENT==="live"&&env.AGREEMENT_STATUS==="LEGAL_APPROVED"&&/^BRUA1-LEGAL-APPROVED-[A-Z0-9_-]+$/.test(env.APPROVED_TERMS_VERSION||"")&&hash.test(env.APPROVED_TERMS_SHA256||"")&&/^(sk|rk)_live_/.test(env.STRIPE_LIVE_SECRET||"")&&/^whsec_/.test(env.STRIPE_LIVE_WEBHOOK_SECRET||"")&&!!env.ORDERS_DB&&!!env.NETWORK_DB&&!!env.INSTRUMENTAL_MASTERS;
}
export async function resolveStripeProduct(env,productId,tier){
 if(!stripeReleaseReady(env))throw Error("Commercial release locked");
 if(!/^BRUA1-INS-\d{4}$/.test(productId)||HELD.has(productId)||!Object.hasOwn(PRICE,tier))throw Error("Product unavailable");
 const db=env.ORDERS_DB;
 const product=await db.prepare("SELECT product_id,title FROM commerce_products WHERE product_id=? AND sale_enabled=1 AND rights_cleared=1 AND independent_qa_pass=1").bind(productId).first();
 if(!product)throw Error("Product unavailable");
 for(const format of FORMATS[tier]){
  const asset=await db.prepare("SELECT size_bytes,content_sha256 FROM commerce_audio_assets WHERE product_id=? AND format=? AND private_r2_qa_pass=1 AND independent_qa_pass=1 AND rights_cleared=1").bind(productId,format).first();
  if(!asset||!Number.isSafeInteger(asset.size_bytes)||asset.size_bytes<=0||!hash.test(asset.content_sha256||""))throw Error("Product unavailable");
 }
 return Object.freeze({productId,tier,title:product.title,priceCents:PRICE[tier],currency:"USD",formats:Object.freeze([...FORMATS[tier]]),termsVersion:env.APPROVED_TERMS_VERSION,termsHash:env.APPROVED_TERMS_SHA256});
}
