import test from "node:test";
import assert from "node:assert/strict";
import {stripeReleaseReady,resolveStripeProduct} from "../fulfillment/stripe-product-readiness.mjs";
const flags=["CHECKOUT_ROUTES_ENABLED","LIVE_CHECKOUT_ENABLED","LICENSE_ISSUANCE_ENABLED","REAL_AUDIO_DELIVERY_ENABLED","MERCHANT_IDENTITY_VERIFIED","FINAL_TERMS_PUBLISHED","OWNER_FINAL_GO_LIVE_SIGNOFF","RIGHTS_REVIEW_COMPLETED","DELIVERY_INTEGRATION_QA_PASS","PRODUCTION_STRIPE_QA_PASS","WEBHOOK_SIGNATURE_QA_PASS","REFUND_AND_DISPUTE_QA_PASS","BUYER_RECEIPT_SERVICE_QA_PASS","PRIVACY_AND_REFUND_POLICY_APPROVED","TAX_CONFIGURATION_VERIFIED","LOCAL_OCCUPATIONAL_LICENSE_VERIFIED"];
test("Stripe product gate fails closed, excludes holds and resolves server price/format only for cleared assets",async()=>{
 let queries=0,product=true,wav=true;
 const db={prepare(sql){return{bind(...args){return{first:async()=>{queries++;return sql.includes("commerce_products")?(product?{product_id:args[0],title:"Fixture"}:null):(args[1]==="wav"&&!wav?null:{size_bytes:100,content_sha256:"a".repeat(64)});}}}}}};
 const env={...Object.fromEntries(flags.map(x=>[x,"true"])),STRIPE_ENVIRONMENT:"live",AGREEMENT_STATUS:"LEGAL_APPROVED",APPROVED_TERMS_VERSION:"BRUA1-LEGAL-APPROVED-FIXTURE",APPROVED_TERMS_SHA256:"a".repeat(64),STRIPE_LIVE_SECRET:"sk_live_fixture",STRIPE_LIVE_WEBHOOK_SECRET:"whsec_fixture",ORDERS_DB:db,NETWORK_DB:{},INSTRUMENTAL_MASTERS:{}};
 assert.equal(stripeReleaseReady(env),true);
 for(const f of flags)assert.equal(stripeReleaseReady({...env,[f]:"false"}),false);
 assert.equal(stripeReleaseReady({...env,STRIPE_LIVE_SECRET:"sk_test_fixture"}),false);
 await assert.rejects(resolveStripeProduct({...env,LOCAL_OCCUPATIONAL_LICENSE_VERIFIED:"false"},"BRUA1-INS-0001","basic"));
 for(const p of ["BRUA1-INS-0004","BRUA1-INS-0019","BRUA1-INS-0026"])await assert.rejects(resolveStripeProduct(env,p,"basic"));
 assert.equal(queries,0);
 const offer=await resolveStripeProduct(env,"BRUA1-INS-0001","premium");assert.equal(offer.priceCents,5999);assert.deepEqual(offer.formats,["mp3","wav"]);
 wav=false;await assert.rejects(resolveStripeProduct(env,"BRUA1-INS-0001","unlimited"));assert.deepEqual((await resolveStripeProduct(env,"BRUA1-INS-0001","basic")).formats,["mp3"]);
 product=false;await assert.rejects(resolveStripeProduct(env,"BRUA1-INS-0001","basic"));
});
