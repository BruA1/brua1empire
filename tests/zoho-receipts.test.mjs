import test from "node:test";
import assert from "node:assert/strict";
import {sendZohoMail,probeZohoReceipt} from "../fulfillment/zoho-receipts.mjs";
import worker from "../workers/brua1-checkout-production/index.mjs";
const env={PAYPAL_ENVIRONMENT:"live",LIVE_CHECKOUT_ENABLED:"false",LICENSE_ISSUANCE_ENABLED:"false",REAL_AUDIO_DELIVERY_ENABLED:"false",ZOHO_SEND_MAIL_TOKEN:"Zoho-enczapikey fixture-key"};
const ref="brua1-receipt-qa-1760000000000";
test("fixed recipient, correct auth format, synthetic attachment, no tracking or secret disclosure",async()=>{
 const r=await probeZohoReceipt(env,ref,async(url,opts)=>{
  assert.equal(url,"https://cpaas.zoho.com/v1.1/email");assert.equal(opts.headers.Authorization,"Zoho-enczapikey fixture-key");assert.equal(opts.redirect,"manual");
  const p=JSON.parse(opts.body);assert.deepEqual(p.to,[{email_address:{address:"brua1@brua1.com"}}]);assert.equal(p.from.address,"brua1@brua1.com");assert.equal(p.idempotency_key,ref);assert.equal(p.track_opens,false);assert.equal(p.track_clicks,false);
  assert.match(atob(p.attachments[0].content),/No payment. No license. No audio./);
  return Response.json({message:"OK",request_id:"req-fixture",data:[{code:"EM_104",message:"OK"}]});
 });assert.deepEqual(r,{accepted:true,code:"ZOHO_ACCEPTED"});
});
test("locked test only, reject missing token and uncertain response, no raw provider payload",async()=>{
 const never=()=>{throw Error("must not send")};
 assert.equal((await probeZohoReceipt({...env,LIVE_CHECKOUT_ENABLED:"true"},ref,never)).accepted,false);
 assert.equal((await probeZohoReceipt({...env,ZOHO_SEND_MAIL_TOKEN:""},ref,never)).code,"ZOHO_KEY_MISSING_OR_INVALID");
 assert.equal((await probeZohoReceipt(env,ref,()=>Response.json({message:"OK"}))).accepted,false);
 assert.equal((await probeZohoReceipt(env,ref,()=>Response.json({error:{code:"TM_7001",message:"secret"}},{status:400}))).code,"ZOHO_DUPLICATE_REVIEW");
 assert.deepEqual(await probeZohoReceipt(env,ref,()=>new Response(null,{status:307,headers:{Location:"https://example.invalid/"}})),{accepted:false,code:"ZOHO_REDIRECT_BLOCKED"});
 const noAuth=await worker.fetch(new Request("https://test.invalid/internal/verify-zoho-receipt",{method:"POST"}),env);assert.equal(noAuth.status,401);
});

test("Zoho denial diagnostic preserves only allowlisted codes and status",async()=>{const r=await probeZohoReceipt(env,ref,()=>Response.json({error:{code:"TM_4001",message:"Sensitive provider response",details:[{code:"SERR_157",target_value:"fake-secret"},{code:"UNKNOWN_SECRET"}]}},{status:401}));assert.deepEqual(r,{accepted:false,code:"ZOHO_AUTH_OR_SENDER_DENIED",httpStatus:401,providerCode:"TM_4001",subcode:"SERR_157"});assert.ok(!JSON.stringify(r).includes("fake-secret"));});
