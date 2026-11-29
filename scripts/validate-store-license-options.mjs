import fs from "node:fs";
import assert from "node:assert/strict";
import {Script,createContext} from "node:vm";

const publicCatalog=JSON.parse(fs.readFileSync("catalog/instrumentals.json","utf8"));
const choices=JSON.parse(fs.readFileSync("catalog/public-license-options.json","utf8"));
const staged=JSON.parse(fs.readFileSync("catalog/store-skus-staging.json","utf8"));
const readiness=JSON.parse(fs.readFileSync("catalog/fulfillment-readiness.json","utf8"));
const page=fs.readFileSync("instrumentals.html","utf8");
const heldIds=new Set(["BRUA1-INS-0004","BRUA1-INS-0019","BRUA1-INS-0026"]);
const tiers={basic:{price:2999,years:5,formats:["mp3"]},premium:{price:5999,years:10,formats:["mp3","wav"]},unlimited:{price:9999,years:10,formats:["mp3","wav"]}};
assert.equal(publicCatalog.checkoutEnabled,false);
assert.equal(readiness.products.filter(p=>p.sale_enabled).length,0);
assert.equal(choices.checkout_enabled,false);
assert.equal(choices.agreement_status,"DRAFT_V2_PENDING_FINAL_REVIEW");
assert.equal(choices.items.length,39);
assert.equal(new Set(choices.items.map(i=>i.id)).size,39);
assert.equal(staged.skus.length,108);
assert.equal(publicCatalog.tracks.length,39);
assert(page.includes('fetch("catalog/instrumentals.json"'));
assert(page.includes('fetch("catalog/public-license-options.json"'));
assert(page.includes('audio.controls=true'),"Playback controls must remain on each track");
assert(page.includes('action.textContent="Request "+licenseText[option.tier]+" license"'),"Inquiries must be track/tier specific");
assert(page.includes("PayPal checkout coming soon"),"Live checkout must remain disabled");
assert(!page.includes("api-m.paypal.com"),"No production payment client embedded");
const c=new Map(publicCatalog.tracks.map(t=>[t.id,t]));
const l=new Map(readiness.products.map(t=>[t.product_id,t]));
const sku=new Map(staged.skus.map(s=>[s.sku,s]));
let licensed=0,held=0,optionCount=0;
for(const item of choices.items){
  const track=c.get(item.id),inventory=l.get(item.id);
  assert(track&&inventory,"Public license entry maps to existing instrumental: "+item.id);
  assert.equal(item.title,track.title);
  assert.equal(track.listing_status,"licensing_inquiry_only");
  assert.equal(item.checkout_enabled,false);
  assert(typeof track.preview==="string"&&track.preview.endsWith(".mp3"),"Audio preview remains available: "+item.title);
  assert(!/r2_object_key|access[_-]?key|secret|private/i.test(JSON.stringify(item)),"Private storage data must never appear");
  if(heldIds.has(item.id)){
    held++;
    assert.equal(item.availability,"listening_only");
    assert.deepEqual(item.options,[]);
    assert.equal(inventory.owner_hold,true);
    assert.equal(inventory.pilot_batch_candidate,false);
    assert(!staged.skus.some(s=>s.product_id===item.id),"Held track must not have SKU");
  }else{
    licensed++;
    assert.equal(item.availability,"license_options_preview");
    assert.equal(inventory.pilot_batch_candidate,true);
    assert.equal(item.options.length,3);
    assert.equal(inventory.r2_private_mp3_header_pass,true);
    assert.equal(inventory.r2_private_wav_header_pass,true);
    for(const option of item.options){
      optionCount++;
      const expected=tiers[option.tier],record=sku.get(option.sku);
      assert(expected&&record,"Tier must have an exact staged SKU");
      assert.equal(option.sku,item.id+"-"+option.tier.toUpperCase());
      assert.equal(option.price_cents,expected.price);
      assert.equal(option.price_cents,record.price_cents);
      assert.equal(option.duration_years,expected.years);
      assert.deepEqual(option.formats,expected.formats);
      assert.equal(option.currency,"USD");
      assert.equal(option.status,"inquiry_only");
      assert.equal(record.checkout_enabled,false);
      assert.equal(record.fulfillment_enabled,false);
    }
  }
}
assert.equal(licensed,36);
assert.equal(held,3);
assert.equal(optionCount,108);
const allScripts=[...page.matchAll(/<script(?:\s[^>]*)?>([\s\S]*?)<\/script>/g)].map(x=>x[1]);
for(const body of allScripts) if(body.trim())new Script(body);
console.log("PASS: 39 playable previews unchanged, 36 sets of 3 visible license options, 3 listening-only holds, 108 safe staged SKUs, public checkout OFF.");

 // Execute the actual inline storefront checkout code with isolated DOM, session
 // storage and mocked HTTP responses. No calls to a real merchant or R2.
 const checkoutCode=allScripts.find(s=>s.includes('const SESSION_KEY='));
 assert(checkoutCode,"Checkout script missing");
 const code=checkoutCode.slice(0,checkoutCode.indexOf("function updateCheckoutPreview()"));
 assert(code.includes("handlePayPalReturn();"));
 const key="brua1-checkout-session-v1",orderId="TESTORDER12345";
 const session={sessionId:"a".repeat(36),sessionToken:"b".repeat(64),amountCents:2999,currency:"USD"};
 const offer={productId:"BRUA1-INS-0001",tier:"basic",priceCents:2999,currency:"USD",agreement:"Test agreement",publishingSchedule:"Test schedule",termsVersion:"TEST",termsHash:"c".repeat(64),scheduleVersion:"TEST",scheduleHash:"d".repeat(64)};
 const receipt={orderId,licenseId:"TEST-LICENSE",paymentVerified:true,licenseDocument:"Test issued license"};
 const grant={format:"mp3",token:"e".repeat(64),expiresAtEpoch:Math.floor(Date.now()/1000)+900,maxDownloads:3};
 function browser({origin="https://brua1.com",query="",storage=new Map(),locked=false,grants=[grant]}={}){
   const elements=new Map(),calls=[],redirects=[],downloads=[],blobs=[];
   function node(){return {children:[],handlers:{},value:"",checked:false,disabled:false,hidden:true,validity:{valid:true},textContent:"",
     addEventListener(name,fn){this.handlers[name]=fn;},setAttribute(){},replaceChildren(){this.children=[];},append(...items){this.children.push(...items);},scrollIntoView(){},remove(){},
     click(){downloads.push(this.download);}};}
   const document={getElementById(id){if(!elements.has(id))elements.set(id,node());return elements.get(id);},createElement:node,body:node()};
   const location={origin,search:query,pathname:"/instrumentals",assign(u){redirects.push(u);}};
   const history={replaceState(){location.search="";}};
   const sessionStorage={getItem:k=>storage.get(k)??null,setItem:(k,v)=>storage.set(k,v),removeItem:k=>storage.delete(k)};
   class TestURL extends URL{static createObjectURL(blob){blobs.push(blob);return "blob:test";}static revokeObjectURL(){}}
   const fetch=async(url,options)=>{
     const p=new URL(url).pathname;calls.push({p,body:options.body?JSON.parse(options.body):null,headers:options.headers});
     if(locked)return new Response(null,{status:503});
     const responses={"/api/checkout/offer":offer,"/api/checkout/begin":session,"/api/create-order":{orderId,approve:"https://www.paypal.com/checkoutnow?token="+orderId},"/api/capture-order":receipt,"/api/checkout/grants":{licenseId:receipt.licenseId,licenseDocument:receipt.licenseDocument,grants}};
     if(p==="/api/checkout/download")return new Response(new Uint8Array([1,2,3]),{headers:{"Content-Type":"audio/mpeg"}});
     assert(Object.hasOwn(responses,p),"Unexpected network request "+p);return Response.json(responses[p]);
   };
   const ctx=createContext({document,location,history,sessionStorage,URL:TestURL,URLSearchParams,Blob,fetch,setTimeout:()=>0,console});
   new Script(code).runInContext(ctx);
   return {ctx,e:id=>document.getElementById(id),calls,redirects,downloads,blobs,storage,location,run:s=>new Script(s).runInContext(ctx),buttons:()=>document.getElementById("purchaseActions").children};
 }
 const first=browser();
 await first.run('loadOffer({id:"BRUA1-INS-0001"},{tier:"basic",price_cents:2999})');
 assert.equal(first.e("paypalPurchase").disabled,true);
 first.e("buyerEmail").value="buyer@example.invalid";first.e("previewAck").checked=true;
 first.run("updatePayButton()");assert.equal(first.e("paypalPurchase").disabled,true);
 first.e("publishingAck").checked=true;first.run("updatePayButton()");assert.equal(first.e("paypalPurchase").disabled,false);
 await first.e("paypalPurchase").handlers.click();
 assert.equal(first.redirects.length,1);assert.equal(JSON.parse(first.storage.get(key)).phase,"awaitingApproval");
 assert.equal(first.calls.filter(c=>c.p==="/api/create-order").length,1);
 const returned=browser({storage:first.storage,query:"?checkout=return&token="+orderId});
 await new Promise(resolve=>setImmediate(resolve));
 assert.equal(JSON.parse(returned.storage.get(key)).phase,"delivered");
 assert(returned.buttons().some(b=>b.textContent==="Download licensing agreement"));
 const download=returned.buttons().find(b=>b.textContent==="Download MP3");assert(download);
 assert(!returned.buttons().some(b=>b.textContent==="Download WAV"));
 await download.handlers.click();
 assert.equal(returned.downloads[0],"BruA1-BRUA1-INS-0001-Licensed.mp3");
 assert.equal(returned.blobs[0].size,3);
 const recovered=browser({storage:first.storage});
 assert(recovered.buttons().some(b=>b.textContent==="Recover license and downloads"));
 await recovered.buttons().find(b=>b.textContent==="Recover license and downloads").handlers.click();
 assert(recovered.buttons().some(b=>b.textContent==="Download MP3"));
 assert(!recovered.calls.some(c=>c.p==="/api/create-order"));
 const premiumStorage=new Map([[key,JSON.stringify({...session,tier:"premium",productId:offer.productId,orderId,phase:"delivered"})]]);
 const partial=browser({storage:premiumStorage,grants:[{format:"mp3",unavailable:true,reason:"EXPIRED_OR_EXHAUSTED"},{...grant,format:"wav"}]});
 await partial.buttons().find(b=>b.textContent==="Recover license and downloads").handlers.click();
 assert(partial.buttons().some(b=>b.textContent==="Download licensing agreement"));
 assert(partial.buttons().some(b=>b.textContent==="Download WAV"));
 assert(!partial.buttons().some(b=>b.textContent==="Download MP3"));
 assert(partial.e("purchaseStatus").textContent.includes("expired or been exhausted"));
 const bad=browser({storage:first.storage,query:"?checkout=return&token=WRONGORDER"});
 assert.equal(bad.calls.length,0);
 const wrongFormat=browser({storage:first.storage,grants:[grant,{...grant,format:"wav"}]});
 await wrongFormat.buttons().find(b=>b.textContent==="Recover license and downloads").handlers.click();
 assert(!wrongFormat.buttons().some(b=>b.textContent==="Download WAV"));
 assert(!wrongFormat.buttons().some(b=>b.textContent==="Download MP3"));
 const preview=browser({origin:"https://preview.example.invalid"});
 await preview.run('loadOffer({id:"BRUA1-INS-0001"},{tier:"basic",price_cents:2999})');
 assert.equal(preview.calls.length,0);assert.equal(preview.e("paypalPurchase").disabled,true);
 const locked=browser({locked:true});
 await locked.run('loadOffer({id:"BRUA1-INS-0001"},{tier:"basic",price_cents:2999})');
 assert.equal(locked.e("paypalPurchase").disabled,true);
 console.log("PASS: storefront assent, PayPal redirect, matched return, secure download, refresh recovery, wrong format and locked preview; mocked HTTP only.");
