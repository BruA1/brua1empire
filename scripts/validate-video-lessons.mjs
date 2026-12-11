import fs from "node:fs";
import assert from "node:assert/strict";
const lessons=[
  {
    "slug": "lesson-guitar-i-iv-v-chords",
    "id": "UaLkwHseeao",
    "name": "Three Chords, Endless Songs: The I–IV–V Progression (Beginner Guitar Lesson)",
    "duration": "PT5M15S",
    "date": "2026-11-29T15:04:42Z"
  },
  {
    "slug": "lesson-guitar-rhythm-counting",
    "id": "zAVKYqDDY-w",
    "name": "Rhythm and Counting: Feel the Beat Before You Play Fast (Beginner Guitar Lesson)",
    "duration": "PT5M1S",
    "date": "2026-11-28T18:33:13Z"
  },
  {
    "slug": "lesson-guitar-standard-tuning",
    "id": "KKwn0nNx8NU",
    "name": "Why Guitar Is Tuned in Fourths: The Fifth-Fret Trick (Beginner Guitar Theory)",
    "duration": "PT4M45S",
    "date": "2026-12-01T15:07:04Z"
  },
  {
    "slug": "lesson-fl-studio-3d-sound",
    "id": "7vuhaQqWatU",
    "name": "How to Create 3D Sound in FL Studio | EQ, Reverb & Stereo Mixing",
    "duration": "PT9M23S",
    "date": "2017-07-11T02:21:19Z"
  },
  {
    "slug": "lesson-fl-studio-808-bass",
    "id": "4176CFd_Gz0",
    "name": "How to Make Hard-Hitting 808 Bass in FL Studio | 3xOsc Tutorial",
    "duration": "PT6M58S",
    "date": "2017-01-11T22:37:46Z"
  }
];
const origin="https://brua1.com",live=process.argv.includes("--live"),external=process.argv.includes("--external");
const get=async(url)=>{const r=await fetch(url,{signal:AbortSignal.timeout(20000)});assert.equal(r.status,200,url);return r;};
const allow=fs.readFileSync(".assetsignore","utf8").split(/\r?\n/),lc=fs.readFileSync("learning-center.html","utf8");
assert.equal(new Set(lessons.map(l=>l.id)).size,5);
for(const l of lessons){const file=l.slug+".html",url=origin+"/"+l.slug,embed="https://www.youtube-nocookie.com/embed/"+l.id,thumb="https://i.ytimg.com/vi/"+l.id+"/default.jpg";const html=live?await (await get(url)).text():fs.readFileSync(file,"utf8");assert(allow.includes("!"+file));assert(lc.includes('href="/'+l.slug+'"'));assert(html.includes('<link rel="canonical" href="'+url+'">'));assert.equal((html.match(/<iframe\b/g)||[]).length,1);assert(html.includes('src="'+embed+'"'));assert(html.includes("allowfullscreen"));assert(html.includes("https://www.youtube.com/watch?v="+l.id));assert(!/noindex/i.test(html));const m=html.match(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/);assert(m);const v=JSON.parse(m[1]);assert.equal(v["@type"],"VideoObject");assert.equal(v.name,l.name);assert.equal(v.embedUrl,embed);assert.equal(v.url,url);assert.equal(v.uploadDate,l.date);assert.equal(v.duration,l.duration);assert.deepEqual(v.thumbnailUrl,[thumb]);assert(v.description.length>30);if(external){const o=await (await get("https://www.youtube.com/oembed?format=json&url="+encodeURIComponent("https://www.youtube.com/watch?v="+l.id))).json();assert.equal(o.type,"video");assert(o.html.includes(l.id),"oEmbed ID mismatch");const t=await get(thumb);assert.match(t.headers.get("content-type")||"",/^image\//);await t.arrayBuffer();}console.log("PASS: "+l.slug+(external?" (YouTube oEmbed and thumbnail)":""));}
if(live){const h=await(await get(origin+"/learning-center")).text();for(const l of lessons)assert(h.includes('href="/'+l.slug+'"'));}
