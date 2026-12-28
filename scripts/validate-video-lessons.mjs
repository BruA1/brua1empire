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
  },
  {
    "slug": "lesson-fl-studio-detune-saw",
    "id": "1_UCLBXpceU",
    "name": "Thin Synth? Detune 3 Saws in FL Studio's 3x Osc",
    "duration": "PT35S",
    "date": "2026-11-24T22:03:29Z"
  },
  {
    "slug": "lesson-dorian-mode",
    "id": "vhM-sW53MLo",
    "name": "Dorian Mode: The Minor Scale With a Twist | BruA1 #Shorts",
    "duration": "PT54S",
    "date": "2026-11-21T13:27:00Z"
  },
  {
    "slug": "lesson-fl-studio-gain-staging",
    "id": "eQmnTovctPQ",
    "name": "Is Your Master Clipping? Gain Staging in FL Studio",
    "duration": "PT52S",
    "date": "2026-11-16T18:03:22Z"
  },
  {
    "slug": "lesson-sus2-sus4-chords",
    "id": "QziOahemSdE",
    "name": "Sus2 vs Sus4 Chords in FL Studio | BruA1 #Shorts",
    "duration": "PT54S",
    "date": "2026-11-20T14:08:51Z"
  },
  {
    "slug": "lesson-guitar-hammer-ons-pull-offs",
    "id": "j4IWR_6KVvQ",
    "name": "Hammer-Ons and Pull-Offs: Smoother Guitar Lines With One Pick",
    "duration": "PT28S",
    "date": "2026-11-25T22:02:52Z"
  },
  {
    "slug": "lesson-fl-studio-reverse-cymbal",
    "id": "dfcBpmY-Xcw",
    "name": "Reverse Cymbal Swell in FL Studio: Build Tension Into Your Drop",
    "duration": "PT28S",
    "date": "2026-11-26T13:06:01Z"
  },
  {
    "slug": "lesson-seventh-chords",
    "id": "SNli4HFGF_g",
    "name": "Major 7 vs Dominant 7 vs Minor 7 Chords | BruA1 #Shorts",
    "duration": "PT41S",
    "date": "2026-11-22T18:06:35Z"
  },
  {
    "slug": "lesson-fl-studio-808-glide",
    "id": "ByjQ8pQedFg",
    "name": "808 Glide in FL Studio: Mono + Overlapping Notes",
    "duration": "PT29S",
    "date": "2026-11-25T18:05:56Z"
  },
  {
    "slug": "lesson-fl-studio-quantize-groove",
    "id": "sP1ZytFaPzI",
    "name": "FL Studio Quantize Without Losing the Groove | BruA1 #Shorts",
    "duration": "PT53S",
    "date": "2026-11-20T18:06:45Z"
  },
  {
    "slug": "lesson-minor-pentatonic-melodies",
    "id": "2K9W7uDQWSU",
    "name": "Write Melodies With the Minor Pentatonic Scale | BruA1 #Shorts",
    "duration": "PT41S",
    "date": "2026-11-23T13:05:18Z"
  },
  {
    "slug": "lesson-fl-studio-mixer-routing",
    "id": "fzwkIGkUyPA",
    "name": "FL Studio Routing Tutorial | Cleaner Mixes with Ctrl + L #Shorts",
    "duration": "PT34S",
    "date": "2026-11-18T20:31:33Z"
  },
  {
    "slug": "lesson-fl-studio-delay-bpm",
    "id": "WI4M3PoZobM",
    "name": "Calculate Delay Time From BPM in FL Studio | BruA1 #Shorts",
    "duration": "PT51S",
    "date": "2026-11-20T22:03:36Z"
  },
  {
    "slug": "lesson-guitar-power-chords",
    "id": "zvxCQxNYH3s",
    "name": "Power Chords in 40 Seconds: The Two-Finger Rock Sound #Shorts",
    "duration": "PT44S",
    "date": "2026-12-03T18:07:37Z"
  },
  {
    "slug": "lesson-fl-studio-automation-clips",
    "id": "qXFrxTHaCLw",
    "name": "Automation Clips in FL Studio | BruA1 #Shorts",
    "duration": "PT33S",
    "date": "2026-11-22T13:05:27Z"
  },
  {
    "slug": "lesson-fl-studio-chord-stamp",
    "id": "fxEFEnbTJjM",
    "name": "FL Studio Chord Stamp: Full Chords in One Click #Shorts",
    "duration": "PT26S",
    "date": "2026-12-04T17:09:49Z"
  }
];
const origin="https://brua1.com",live=process.argv.includes("--live"),external=process.argv.includes("--external");
const get=async(url)=>{const r=await fetch(url,{signal:AbortSignal.timeout(20000)});assert.equal(r.status,200,url);return r;};
const allow=fs.readFileSync(".assetsignore","utf8").split(/\r?\n/),lc=fs.readFileSync("learning-center.html","utf8");
assert.equal(new Set(lessons.map(l=>l.id)).size,20);
for(const l of lessons){const file=l.slug+".html",url=origin+"/"+l.slug,embed="https://www.youtube-nocookie.com/embed/"+l.id,thumb="https://i.ytimg.com/vi/"+l.id+"/default.jpg";const html=live?await (await get(url)).text():fs.readFileSync(file,"utf8");assert(allow.includes("!"+file));assert(lc.includes('href="/'+l.slug+'"'));assert(fs.readFileSync("sitemap.xml","utf8").includes("<loc>"+url+"</loc>"));assert(html.includes('<link rel="canonical" href="'+url+'">'));assert.equal((html.match(/<iframe\b/g)||[]).length,1);assert(html.includes('src="'+embed+'"'));assert(html.includes("allowfullscreen"));assert(html.includes("https://www.youtube.com/watch?v="+l.id));assert(!/noindex/i.test(html));const m=html.match(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/);assert(m);const v=JSON.parse(m[1]);assert.equal(v["@type"],"VideoObject");assert.equal(v.name,l.name);assert.equal(v.embedUrl,embed);assert.equal(v.url,url);assert.equal(v.uploadDate,l.date);assert.equal(v.duration,l.duration);assert.deepEqual(v.thumbnailUrl,[thumb]);assert(v.description.length>30);if(external){const o=await (await get("https://www.youtube.com/oembed?format=json&url="+encodeURIComponent("https://www.youtube.com/watch?v="+l.id))).json();assert.equal(o.type,"video");assert(o.html.includes(l.id),"oEmbed ID mismatch");const t=await get(thumb);assert.match(t.headers.get("content-type")||"",/^image\//);await t.arrayBuffer();}console.log("PASS: "+l.slug+(external?" (YouTube oEmbed and thumbnail)":""));}
if(live){const h=await(await get(origin+"/learning-center")).text();for(const l of lessons)assert(h.includes('href="/'+l.slug+'"'));}

// The library itself must play every dedicated lesson and preserve additional legacy videos.
const extraLibraryVideos=["lneWd0WQ0nU","veQyw4krMFc","pwJKX9tx-5g","QLj9xivI_sY","iPnzSb1HenY"];
function checkLibrary(html) {
  const expected=[...lessons.map(l=>l.id),...extraLibraryVideos];
  const frames=[...html.matchAll(/<iframe\b[^>]*\bsrc="https:\/\/www\.youtube-nocookie\.com\/embed\/([A-Za-z0-9_-]{11})"[^>]*>/g)];
  assert.equal(frames.length,expected.length,"Learning Center player count");
  assert.deepEqual(frames.map(m=>m[1]).sort(),expected.sort(),"Each unique video playable in the Learning Center");
  for(const m of frames){assert(m[0].includes('loading="lazy"'));assert(m[0].includes("allowfullscreen"));assert(/title="[^"]+"/.test(m[0]));assert(!m[0].includes("autoplay=1"));assert(html.includes("https://www.youtube.com/watch?v="+m[1]),"Missing fallback link");}
  for(const l of lessons)assert(html.includes('href="/'+l.slug+'"'),"Missing dedicated lesson link");
  assert(!/<div class="hub-video" data-video=/.test(html),"Legacy click-only players must be migrated");
  console.log("PASS: "+frames.length+" unique lazy-loaded Learning Center players, fallback links and dedicated practice guides");
}
checkLibrary(lc);
if(live)checkLibrary(await (await get(origin+"/learning-center")).text());
if(external){for(const id of extraLibraryVideos){const o=await(await get("https://www.youtube.com/oembed?format=json&url="+encodeURIComponent("https://www.youtube.com/watch?v="+id))).json();assert.equal(o.type,"video");assert(o.html.includes(id));console.log("PASS: additional Learning Center video "+id);}}
