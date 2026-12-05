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
assert(page.includes("Stripe checkout coming soon"),"Live checkout must remain disabled");
assert(!/paypal/i.test(page),"Legacy payment UI must not return");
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


const checkoutCode=allScripts.find(s=>s.includes('const LIVE_ORIGIN='));
assert(checkoutCode);
const code=checkoutCode.slice(0,checkoutCode.indexOf("function updateCheckoutPreview()"));
const offer={productId:"BRUA1-INS-0001",tier:"basic",priceCents:2999,currency:"USD",offerHash:"a".repeat(64),termsText:"Fixture terms",scheduleText:"Fixture schedule"};
function browser({locked=false,guest=false,origin="https://brua1.com",destination="https://checkout.stripe.com/c/pay/fixture"}={}){
 const elements=new Map(),calls=[],redirects=[],storage=new Map();
 const node=()=>({handlers:{},hidden:true,checked:false,disabled:false,addEventListener(k,f){this.handlers[k]=f;},setAttribute(){},textContent:""});
 const document={getElementById(id){if(!elements.has(id))elements.set(id,node());return elements.get(id);}};
 const location={origin,assign(u){redirects.push(u);}};
 const fetch=async(url,opts)=>{const p=new URL(url).pathname,body=opts.body?JSON.parse(opts.body):null;calls.push({p,body,opts});if(p==="/api/customer/me")return guest?new Response(null,{status:401}):Response.json({customer:{id:"fixture",email:"buyer@example.invalid"}});if(locked)return new Response(null,{status:503});if(p.endsWith("/offer"))return Response.json(offer);if(p.endsWith("/accept"))return Response.json({...offer,orderId:body.id});if(p.endsWith("/begin"))return Response.json({orderId:body.id,url:destination});throw Error("Unexpected network request");};
 const ctx=createContext({document,location,fetch,URL,URLSearchParams,crypto:{randomUUID:()=>"11111111-1111-4111-8111-111111111111"},sessionStorage:{getItem:k=>storage.get(k)||null,setItem:(k,v)=>storage.set(k,v)}});
 new Script(code).runInContext(ctx);return {e:id=>document.getElementById(id),calls,redirects,run:s=>new Script(s).runInContext(ctx)};
}
const load='loadOffer({id:"BRUA1-INS-0001"},{tier:"basic",price_cents:2999})';
const b=browser();await b.run(load);assert.equal(b.e("stripePurchase").disabled,true);b.e("previewAck").checked=true;b.run("updatePayButton()");assert.equal(b.e("stripePurchase").disabled,true);b.e("publishingAck").checked=true;b.run("updatePayButton()");assert.equal(b.e("stripePurchase").disabled,false);await b.e("stripePurchase").handlers.click();assert.equal(b.redirects.length,1);assert.equal(b.calls.find(x=>x.p.endsWith("/accept")).body.offerHash,offer.offerHash);
const locked=browser({locked:true});await locked.run(load);assert.equal(locked.e("stripePurchase").disabled,true);
const guest=browser({guest:true});await guest.run(load);assert.equal(guest.e("checkoutAccount").hidden,false);assert.equal(guest.calls.length,1);
const preview=browser({origin:"https://preview.invalid"});await preview.run(load);assert.equal(preview.calls.length,0);
const bad=browser({destination:"https://evil.invalid/c/pay/fixture"});await bad.run(load);bad.e("previewAck").checked=true;bad.e("publishingAck").checked=true;bad.run("updatePayButton()");await bad.e("stripePurchase").handlers.click();assert.equal(bad.redirects.length,0);
console.log("PASS: Stripe interface guest/lock, exact assent, same-origin calls and safe redirect; mocked HTTP only.");
