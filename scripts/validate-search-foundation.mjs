import fs from "node:fs";import assert from "node:assert/strict";
const sitemap=fs.readFileSync("sitemap.xml","utf8"),robots=fs.readFileSync("robots.txt","utf8"),allow=fs.readFileSync(".assetsignore","utf8");const urls=[...sitemap.matchAll(/<loc>([^<]+)<\/loc>/g)].map(x=>x[1]);
const pages={"index.html":"https://brua1.com/","instrumentals.html":"https://brua1.com/instrumentals","learning-center.html":"https://brua1.com/learning-center","music-network.html":"https://brua1.com/music-network","fl-studio-resources.html":"https://brua1.com/fl-studio-resources","fl-studio-shortcuts.html":"https://brua1.com/fl-studio-shortcuts","fl-studio-beginners-guide.html":"https://brua1.com/fl-studio-beginners-guide","fl-studio-mixing-guide.html":"https://brua1.com/fl-studio-mixing-guide","founding-members.html":"https://brua1.com/founding-members","books.html":"https://brua1.com/books","shop.html":"https://brua1.com/shop","services.html":"https://brua1.com/services"};
Object.assign(pages,{"lesson-guitar-i-iv-v-chords.html":"https://brua1.com/lesson-guitar-i-iv-v-chords","lesson-guitar-rhythm-counting.html":"https://brua1.com/lesson-guitar-rhythm-counting","lesson-guitar-standard-tuning.html":"https://brua1.com/lesson-guitar-standard-tuning","lesson-fl-studio-3d-sound.html":"https://brua1.com/lesson-fl-studio-3d-sound","lesson-fl-studio-808-bass.html":"https://brua1.com/lesson-fl-studio-808-bass"});
Object.assign(pages,{"lesson-fl-studio-detune-saw.html":"https://brua1.com/lesson-fl-studio-detune-saw","lesson-dorian-mode.html":"https://brua1.com/lesson-dorian-mode","lesson-fl-studio-gain-staging.html":"https://brua1.com/lesson-fl-studio-gain-staging","lesson-sus2-sus4-chords.html":"https://brua1.com/lesson-sus2-sus4-chords","lesson-guitar-hammer-ons-pull-offs.html":"https://brua1.com/lesson-guitar-hammer-ons-pull-offs","lesson-fl-studio-reverse-cymbal.html":"https://brua1.com/lesson-fl-studio-reverse-cymbal","lesson-seventh-chords.html":"https://brua1.com/lesson-seventh-chords","lesson-fl-studio-808-glide.html":"https://brua1.com/lesson-fl-studio-808-glide","lesson-fl-studio-quantize-groove.html":"https://brua1.com/lesson-fl-studio-quantize-groove","lesson-minor-pentatonic-melodies.html":"https://brua1.com/lesson-minor-pentatonic-melodies","lesson-fl-studio-mixer-routing.html":"https://brua1.com/lesson-fl-studio-mixer-routing","lesson-fl-studio-delay-bpm.html":"https://brua1.com/lesson-fl-studio-delay-bpm","lesson-guitar-power-chords.html":"https://brua1.com/lesson-guitar-power-chords","lesson-fl-studio-automation-clips.html":"https://brua1.com/lesson-fl-studio-automation-clips","lesson-fl-studio-chord-stamp.html":"https://brua1.com/lesson-fl-studio-chord-stamp"});
assert.deepEqual(urls,Object.values(pages));for(const [p,url] of Object.entries(pages)){const head=fs.readFileSync(p,"utf8").split("</head>")[0];assert(head.includes('<link rel="canonical" href="'+url+'">'));assert.match(head,/<meta name="description" content="[^"]+">/);assert(!/<meta name="robots" content="[^"]*noindex/.test(head));}
assert.match(fs.readFileSync("membership-terms.html","utf8"),/<meta name="robots" content="noindex">/);assert(!sitemap.includes("membership-terms"));assert(robots.includes("Sitemap: https://brua1.com/sitemap.xml"));assert(allow.includes("!robots.txt")&&allow.includes("!sitemap.xml"));for(const p of ["books.html","shop.html"])assert(allow.includes("!"+p));console.log("PASS: Thirty-two canonical public pages; draft terms excluded; no private URLs.");

for(const p of ["fl-studio-resources.html","fl-studio-shortcuts.html","fl-studio-beginners-guide.html","fl-studio-mixing-guide.html","resources.css","resources.js"])assert(allow.includes("!"+p));for(const p of ["fl-studio-resources.html","fl-studio-shortcuts.html","fl-studio-beginners-guide.html","fl-studio-mixing-guide.html"]){const h=fs.readFileSync(p,"utf8");assert(h.includes('href="resources.css"'));assert(h.includes('href="music-network.html?channel=general#member-account"'));}assert(fs.readFileSync("index.html","utf8").includes('href="fl-studio-resources.html"'));assert(fs.readFileSync("learning-center.html","utf8").includes('href="fl-studio-resources.html"'));

for(const p of ["founding-members.html","founding-members.css","founding-members.js"])assert(allow.includes("!"+p));const campaign=fs.readFileSync("founding-members.html","utf8");assert(campaign.includes('href="/music-network#member-account"'));assert(campaign.includes('No card required or automatic subscription'));assert(campaign.includes('property="og:image"'));assert(campaign.includes('id="share"'));assert(campaign.includes('id="copy"'));

import { createHash } from "node:crypto";
const banner="https://brua1.com/assets/brua1-website-banner-2026.jpg";const bannerHash="6fb69fe63b48def41dac1f97334643be902533859d9826844a8fd5fa644eb2ef";assert.equal(createHash("sha256").update(fs.readFileSync("assets/brua1-website-banner-2026.jpg")).digest("hex"),bannerHash);assert(allow.includes("!assets/brua1-website-banner-2026.jpg"));for(const p of Object.keys(pages)){const h=fs.readFileSync(p,"utf8").split("</head>")[0];assert.equal((h.match(/<meta property="og:image" /g)||[]).length,1);assert(h.includes('<meta property="og:image" content="'+banner+'">'));assert(h.includes('<meta name="twitter:image" content="'+banner+'">'));}console.log("PASS: exact owner-supplied social banner on thirty-two indexable pages.");

// Verify the owner-supplied, square favicon and public asset routing.
const favicon=fs.readFileSync("assets/brua1-favicon.png");
assert.equal(favicon.subarray(0,8).toString("hex"),"89504e470d0a1a0a");
assert.equal(favicon.readUInt32BE(16),96);assert.equal(favicon.readUInt32BE(20),96);
assert.equal(createHash("sha256").update(favicon).digest("hex"),"f030c5aa7c0c33cc6c6d39b4dd134c5a8488bb70a6d7130b95ca290b81fc2b3a");
assert(allow.includes("!assets/")&&allow.includes("!assets/*.png"));
assert(fs.readFileSync("index.html","utf8").split("</head>")[0].includes('<link rel="icon" type="image/png" sizes="96x96" href="/assets/brua1-favicon.png">'));
console.log("PASS: 96x96 BruA1 favicon, exact asset hash and public homepage link.");

const localHome=fs.readFileSync("index.html","utf8"),localServices=fs.readFileSync("services.html","utf8");
function checkLocalSeo(home,services){
 assert(home.includes("<title>Music Producer &amp; Audio Engineering in Monroe, LA | BruA1</title>"));
 assert(services.includes("<title>Mixing &amp; Mastering, Audio Engineering in Monroe, LA | BruA1</title>"));
 for(const page of [home,services]){
  assert(page.includes("Monroe, Louisiana"));assert(page.includes("https://maps.google.com/maps?cid=7668787561585075708"));assert(page.includes('<script src="/analytics.js" defer></script>'));
 }
 assert(services.includes('id="local-audio"'));assert(services.includes('id="quote-form"'));
 const orgs=[...home.matchAll(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/g)].map(m=>JSON.parse(m[1]));
 const org=orgs.find(x=>x["@id"]==="https://brua1.com/#organization");
 assert(org&&org.areaServed.some(x=>x.name==="Monroe"));assert(org.sameAs.includes("https://maps.google.com/maps?cid=7668787561585075708"));
 const service=JSON.parse(services.match(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/)[1]);
 assert.equal(service["@type"],"Service");assert.equal(service.provider["@id"],org["@id"]);assert(service.areaServed.some(x=>x.name==="Ouachita Parish, Louisiana"));
 assert(service.serviceType.includes("Recording studio services"));assert(service.serviceType.includes("Live sound engineering"));assert(home.includes("recording studio services"));assert(services.includes("Live sound engineer:"));assert(!service.address&&!org.address,"No unverified storefront address");
 console.log("PASS: Monroe music production and audio engineering metadata, visible service copy, shared organization identity and existing inquiry route");
}
checkLocalSeo(localHome,localServices);
if(process.argv.includes("--live")){
 const get=async url=>{const r=await fetch(url,{signal:AbortSignal.timeout(20000)});assert.equal(r.status,200,url);return r.text();};
 checkLocalSeo(await get("https://brua1.com/"),await get("https://brua1.com/services"));
}
