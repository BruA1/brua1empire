// Private, nonce-gated integration probe. Actual R2, synthetic in-memory entitlement.
// Never returns audio to caller, creates an order, or enables a live sale.
import {streamLicensedAudio} from "./private-delivery.mjs";
import {sha256} from "./production-checkout-service.mjs";
import manifest from "./private-master-key-digests.json" with {type:"json"};
import {HELD_PRODUCTS} from "./paypal-payment-gates.mjs";
export async function probePilotDelivery(env,{expected=manifest.assets,id="BRUA1-INS-0001"}={}){
 if(["LIVE_CHECKOUT_ENABLED","CHECKOUT_ROUTES_ENABLED","REAL_AUDIO_DELIVERY_ENABLED","LICENSE_ISSUANCE_ENABLED"].some(k=>env[k]!=="false"))throw Error("Release lock required");
 if(!/^BRUA1-INS-\d{4}$/.test(id)||HELD_PRODUCTS.includes(id)||expected.filter(a=>a.product_id===id).length!==2)throw Error("Track not in eligible manifest");
 const db=env.ORDERS_DB,bucket=env.INSTRUMENTAL_MASTERS;
 if(!db||!bucket)throw Error("Missing bindings");
 const rows=(await db.prepare("SELECT a.format,a.r2_object_key,a.size_bytes,a.content_sha256,a.private_r2_qa_pass,p.sale_enabled,p.title FROM commerce_audio_assets a JOIN commerce_products p ON p.product_id=a.product_id WHERE a.product_id=? ORDER BY a.format").bind(id).all()).results;
 if(rows.length!==2||rows[0].format!=="mp3"||rows[1].format!=="wav")throw Error("Incomplete pilot");
 for(const a of rows){
  if(a.sale_enabled!==0||!a.title||(id==="BRUA1-INS-0001"&&a.title!=="108 in the Shade")||a.private_r2_qa_pass!==1||!/^[a-f0-9]{64}$/.test(a.content_sha256||"")||!Number.isSafeInteger(a.size_bytes)||a.size_bytes<2048||a.size_bytes>48*1024*1024)throw Error("Pilot storage evidence missing");
  const match=expected.filter(x=>x.product_id===id&&x.format===a.format);
  if(match.length!==1||await sha256(a.r2_object_key)!==match[0].key_sha256)throw Error("Unexpected mapping");
  const raw=Array.from(crypto.getRandomValues(new Uint8Array(32)),v=>v.toString(16).padStart(2,"0")).join("");
  const hash=await sha256(raw),now=Math.floor(Date.now()/1000),version="BRUA1-LEGAL-APPROVED-ISOLATED-TEST-FIXTURE";
  // These flags exist only on a synthetic record. They are never written to D1.
  const fixture={token_hash:hash,product_id:id,format:a.format,expires_at_epoch:now+900,max_downloads:3,download_count:0,grant_revoked:null,license_status:"ISSUED",license_revoked:null,agreement_version:version,license_product:id,license_tier:"premium",order_status:"COMPLETED",order_product:id,refunded_at:null,chargeback_at:null,order_revoked:null,sale_enabled:1,r2_object_key:a.r2_object_key,rights_cleared:1,independent_qa_pass:1,private_r2_qa_pass:1};
  let reads=0,claims=0;
  const fakeDb={prepare(sql){return {bind(...args){
   if(sql.startsWith("SELECT g.token_hash,"))return {first:async()=>args[0]===hash?{...fixture}:null};
   if(sql.startsWith("UPDATE commerce_download_grants SET download_count=download_count+1 "))return {run:async()=>{
    if(args[0]!==hash||args[2]!==version||args[3]!==a.r2_object_key||fixture.download_count>=3||fixture.grant_revoked)return {meta:{changes:0}};
    claims++;fixture.download_count++;return {meta:{changes:1}};
   }};
   throw Error("Unexpected fixture query");
  }}}};
  const restrictedBucket={get:async key=>{if(key!==a.r2_object_key)throw Error("Unexpected object");reads++;return bucket.get(key)}};
  const cfg={enabled:true,owner_signed_off:true,environment:"production",agreement_status:"LEGAL_APPROVED",approved_terms_published:true,approved_terms_version:version,allowed_origin:"https://brua1.com"};
  const invoke=(token=raw)=>streamLicensedAudio({request:new Request("https://brua1.com/api/download",{method:"POST",headers:{Authorization:"Bearer "+token,Origin:"https://brua1.com"}}),env:{ORDERS_DB:fakeDb,INSTRUMENTAL_MASTERS:restrictedBucket},config:cfg});
  if((await invoke("0".repeat(64))).status!==403||reads!==0)throw Error("Invalid token not blocked");
  const response=await invoke();
  if(response.status!==200||response.headers.get("Content-Type")!==(a.format==="mp3"?"audio/mpeg":"audio/wav")||response.headers.get("Content-Length")!==String(a.size_bytes)||response.headers.get("Cache-Control")!=="private, no-store"||!response.headers.get("Content-Disposition")?.endsWith("_Licensed."+a.format+'"'))throw Error("Delivery response mismatch");
  const bytes=await response.arrayBuffer();
  const actual=Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",bytes)),v=>v.toString(16).padStart(2,"0")).join("");
  if(bytes.byteLength!==a.size_bytes||actual!==a.content_sha256||claims!==1||reads!==1)throw Error("Delivered byte verification failed");
  fixture.grant_revoked="fixture";
  if((await invoke()).status!==403||reads!==1)throw Error("Revoked token not blocked");
  fixture.grant_revoked=null;fixture.download_count=3;
  if((await invoke()).status!==403||reads!==1)throw Error("Exhausted token not blocked");
 }
 return {verified:true,files:2,scope:"REAL_R2_STREAM_SYNTHETIC_IN_MEMORY_ENTITLEMENT",productionOrdersWritten:false,livePaymentTested:false,publicDeliveryEnabled:false};
}
