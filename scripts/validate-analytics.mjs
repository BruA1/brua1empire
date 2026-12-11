import fs from "node:fs";
import assert from "node:assert/strict";
import vm from "node:vm";
const source=fs.readFileSync("analytics.js","utf8"), marker='<script src="/analytics.js" defer></script>',style='<link rel="stylesheet" href="/analytics.css">';
const urls=[...fs.readFileSync("sitemap.xml","utf8").matchAll(/<loc>([^<]+)<\/loc>/g)].map(m=>m[1]).filter(u=>!u.endsWith("/music-network"));
const get=async url=>{const r=await fetch(url,{signal:AbortSignal.timeout(20000)});assert.equal(r.status,200,url);return r.text();};
const live=process.argv.includes("--live");
for(const url of urls){const p=new URL(url).pathname;const h=live?await get(url):fs.readFileSync(p==="/"?"index.html":p.slice(1)+".html","utf8");assert.equal(h.split(marker).length,2,url);assert(h.includes(style),url);assert(!/https:\/\/www\.googletagmanager\.com\/gtag\/js/i.test(h),url);}
for(const p of ["music-network","customer-account","membership-terms"]){const h=live?await get("https://brua1.com/"+p):fs.readFileSync(p+".html","utf8");assert(!h.includes(marker),p);}
if(live){assert.equal(await get("https://brua1.com/analytics.js"),source);assert.equal(await get("https://brua1.com/analytics.css"),fs.readFileSync("analytics.css","utf8"));}
assert(fs.readFileSync(".assetsignore","utf8").split(/\r?\n/).includes("!analytics.js"));
function run({choice=null,query="",hash="",gpc=false,path="/learning-center"}={}){
 const stored=new Map(choice?[["brua1-analytics-consent-v1",choice]]:[]),nodes=[],loaded=[],events={};let reload=0;
 const element=tag=>({tag,children:[],events:{},hidden:false,append(...items){this.children.push(...items);},setAttribute(k,v){this[k]=v;},addEventListener(k,f){this.events[k]=f;}});
 const doc={readyState:"complete",referrer:"https://www.google.com/search?q=private",cookie:"",getElementById:()=>null,createElement:tag=>{const e=element(tag);nodes.push(e);return e;},head:{appendChild:e=>loaded.push(e)},body:{appendChild:e=>{}}};
 const loc={hostname:"brua1.com",origin:"https://brua1.com",pathname:path,search:query,hash,reload(){reload++;}};
 const w={addEventListener:(k,f)=>events[k]=f};
 vm.runInNewContext(source,{window:w,document:doc,location:loc,navigator:{globalPrivacyControl:gpc},localStorage:{getItem:k=>stored.get(k)??null,setItem:(k,v)=>stored.set(k,v)},URL,URLSearchParams,Date});
 const click=label=>nodes.find(x=>x.textContent===label).events.click();
 return {w,loaded,stored,click,reload:()=>reload};
}
let x=run();assert.equal(x.loaded.length,0);x.click("Decline analytics");assert.equal(x.loaded.length,0);assert.equal(x.stored.get("brua1-analytics-consent-v1"),"denied");
x=run();x.click("Allow analytics");assert.equal(x.loaded.length,1);assert.equal(x.loaded[0].src,"https://www.googletagmanager.com/gtag/js?id=G-KMCY26ZNZS");const calls=x.w.dataLayer.map(a=>Array.from(a));assert.equal(calls.filter(a=>a[0]==="event"&&a[1]==="page_view").length,1);assert.equal(calls.find(a=>a[0]==="config")[2].allow_google_signals,false);assert.equal(calls.find(a=>a[0]==="config")[2].allow_ad_personalization_signals,false);x.click("Decline analytics");assert.equal(x.w["ga-disable-G-KMCY26ZNZS"],true);assert.equal(x.reload(),1);
for(const args of [{choice:"denied"},{choice:"granted",gpc:true},{choice:"granted",query:"?token=secret"},{choice:"granted",hash:"#member-account"},{choice:"granted",path:"/music-network"}])assert.equal(run(args).loaded.length,0);
x=run({choice:"granted",query:"?utm_source=facebook&utm_medium=organic_social&utm_campaign=learning_center_launch"});assert.equal(x.loaded.length,1);assert.equal(x.w.dataLayer.map(a=>Array.from(a)).find(a=>a[0]==="event")[2].page_location,"https://brua1.com/learning-center?utm_source=facebook&utm_medium=organic_social&utm_campaign=learning_center_launch");
console.log("PASS: "+urls.length+" public pages with one consent-gated GA4 loader; private workspace excluded; simulated consent, opt-out, privacy signals and URL controls"+(live?" (live source verified)":""));
