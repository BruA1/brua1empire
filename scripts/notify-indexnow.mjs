// IndexNow public ownership key; intentionally hosted as a public text file.
import fs from "node:fs";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
const host = "brua1.com";
const origin = "https://" + host;
const key = "88cfb59bf888478bbd85362c55eec40f";
const keyFile = key + ".txt";
const keyLocation = origin + "/" + keyFile;
const git = (...args) => execFileSync("git", args, {encoding:"utf8",stdio:["ignore","pipe","pipe"]});
function urls(xml) {
  const found = [...xml.matchAll(/<loc>([^<]+)<\/loc>/g)].map(m=>m[1]);
  assert(found.length && new Set(found).size === found.length, "Invalid/duplicate sitemap URLs");
  for(const url of found) {
    const u = new URL(url);
    assert(u.origin === origin && !u.username && !u.password && !u.search && !u.hash && /^\/[a-z0-9/-]*$/.test(u.pathname), "Noncanonical or private URL");
  }
  return found;
}
const pageFile = url => new URL(url).pathname === "/" ? "index.html" : new URL(url).pathname.slice(1)+".html";
const current = urls(fs.readFileSync("sitemap.xml","utf8"));
assert.equal(fs.readFileSync(keyFile,"utf8"),key);
assert(fs.readFileSync(".assetsignore","utf8").split(/\r?\n/).includes("!"+keyFile));
for(const url of current) {
  const f=pageFile(url);
  assert(fs.existsSync(f), "Missing public HTML for "+url);
  const head=fs.readFileSync(f,"utf8").split("</head>")[0];
  assert(head.includes('<link rel="canonical" href="'+url+'">'),"Canonical mismatch");
  assert(!/<meta name="robots" content="[^"]*noindex/i.test(head),"Noindex URL");
}
if(process.argv.includes("--check")) {console.log("IndexNow preflight passed: "+current.length+" canonical URLs");process.exit(0);}
if(process.env.INDEXNOW_EVENT!=="push") {console.log("No automatic notification on manual redeploy.");process.exit(0);}
const before=process.env.INDEXNOW_BEFORE||"";
assert(/^[a-f0-9]{40}$/.test(before)&&!/^0+$/.test(before),"Missing valid prior revision; no notifications sent");
git("merge-base","--is-ancestor",before,"HEAD");
const previous=urls(git("show",before+":sitemap.xml"));
const changed=new Set(git("diff","--name-only",before,"HEAD").split("\n").filter(Boolean));
let bootstrap=false;
try {git("cat-file","-e",before+":"+keyFile);} catch {bootstrap=true;}
const shared=[...changed].some(p=>/^(style\.css|hub\.css|hub\.js|script\.js|resources\.css|resources\.js|brua1-artwork\.css|assets\/brua1-website-banner-2026\.jpg)$/.test(p));
const notify=current.filter(url=>bootstrap||!previous.includes(url)||changed.has(pageFile(url))||shared||((changed.has("catalog/instrumentals.json")||changed.has("catalog/public-license-options.json"))&&[origin+"/",origin+"/instrumentals",origin+"/shop"].includes(url)));
for(const url of previous) if(!current.includes(url)) notify.push(url);
if(!notify.length){console.log("No public URL changes; no IndexNow submission.");process.exit(0);}
const live=await fetch(keyLocation,{signal:AbortSignal.timeout(20000),redirect:"error"});
assert.equal(live.status,200,"Public key HTTP status");
assert.equal(await live.text(),key,"Public key body mismatch");
const response=await fetch("https://api.indexnow.org/indexnow",{method:"POST",headers:{"Content-Type":"application/json; charset=utf-8"},body:JSON.stringify({host,key,keyLocation,urlList:notify}),signal:AbortSignal.timeout(30000),redirect:"error"});
console.log("IndexNow HTTP "+response.status+" for "+notify.length+" URLs: "+notify.join(", "));
if(![200,202].includes(response.status)) throw Error("IndexNow did not accept submission; review HTTP status before retrying");
if(response.status===202)console.log("Received; key validation pending. Not proof of indexing.");
