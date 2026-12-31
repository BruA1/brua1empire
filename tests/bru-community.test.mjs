import fs from 'node:fs';
import assert from 'node:assert/strict';
import {test} from 'node:test';
const html=fs.readdirSync('.').filter(n=>n.endsWith('.html'));
test('Every public website HTML page includes exactly one shared BRU loader and stylesheet',()=>{assert.ok(html.length>=30);for(const f of html){const s=fs.readFileSync(f,'utf8');assert.equal((s.match(/src="\/bru-community.js\?v=1"/g)||[]).length,1,f);assert.equal((s.match(/href="\/bru-community.css\?v=1"/g)||[]).length,1,f)}});
test('Public assets allowlist adds only the companion shell',()=>{const s=fs.readFileSync('.assetsignore','utf8');assert.match(s,/^!bru-community.js$/m);assert.match(s,/^!bru-community.css$/m);assert.doesNotMatch(s,/^!.*bru-community-knowledge\.json$/m);assert.doesNotMatch(s,/^!.*bru-local-model\.js$/m)});
test('BRU page shell checks authenticated member and protected knowledge before mounting; no cloud inference or personal book load',()=>{const s=fs.readFileSync('bru-community.js','utf8');assert.match(s,/fetch\('\/api\/customer\/me'/);assert.match(s,/fetch\('\/soundlab\/bru-community-knowledge.json'/);assert.match(s,/knowledge=installAtlas\(d\);mount\(id,saved\)/);assert.match(s,/x.member!==id/);assert.match(s,/sessionStorage.removeItem\(STORAGE\)/);assert.match(s,/new Worker\('\/soundlab\/bru-local-model.js/);assert.doesNotMatch(s,/openai\.com\/v1|api\.elevenlabs|private-studio\.felinearrow/);assert.doesNotMatch(s,/localStorage\./)});

test('Exact educational calculations remain deterministic and correctly spelled',()=>{
 const s=fs.readFileSync('bru-community.js','utf8');
 const start=s.indexOf('const exactCommunityTheory=');const end=s.indexOf('const ignore=',start);
 assert.ok(start>=0&&end>start);const theory=Function(s.slice(start,end)+'return exactCommunityTheory')();
 const examples=[
  ['Spell F# major seventh chord','F# – A# – C# – E#'],['Spell Bb harmonic minor scale','Bb – C – Db – Eb – F – Gb – A – Bb'],
  ['What notes are in D Dorian mode?','D – E – F – G – A – B – C – D'],['Spell Ab diminished triad','Ab – Cb – Ebb'],
  ['Spell C dominant seventh chord','C – E – G – Bb'],['Spell E lydian mode','E – F# – G# – A# – B – C# – D# – E'],
  ['Spell G augmented triad','G – B – D#'],['Spell C minor-major seventh chord','C – Eb – G – B'],
  ['Spell F# minor seventh chord','F# – A – C# – E'],['Spell Db mixolydian scale','Db – Eb – F – Gb – Ab – Bb – Cb – Db']
 ];
 for(const [q,v] of examples)assert.ok(theory(q)?.text.includes(v),q);
 assert.equal(theory('Compare C major and C minor chords'),null);
});
test('Audio calculator checks delay subdivisions, tuning, period and static compression',()=>{
 const s=fs.readFileSync('bru-community.js','utf8'),i=s.indexOf('function exactAudioMath('),j=s.indexOf('function refs(q)',i);
 const calculate=Function(s.slice(i,j)+'return exactAudioMath')();
 const examples=[
 ['At 120 BPM, what is a dotted eighth note delay in ms?','375 ms'],['Quarter note delay time at 100 BPM','600 ms'],
 ['Eighth triplet delay time at 90 BPM','222.2222 ms'],['Sixteenth note delay time at 150 BPM','100 ms'],
 ['What is the period of 440 Hz?','2.2727 ms'],['What is the period of 1000 Hz?','1 ms'],
 ['What is the frequency of C4 at A4 = 440 Hz?','261.6256 Hz'],['What is the frequency of A5 at A4 = 432 Hz?','864 Hz'],
 ['Compressor input -10 dB threshold -20 dB ratio 4:1','gain reduction: 7.5 dB'],
 ['Compressor input -30 dB threshold -20 dB ratio 4:1','gain reduction: 0 dB']
 ];
 for(const [q,v] of examples)assert.ok(calculate(q)?.text.includes(v),q);
 assert.equal(calculate('Compare quarter note and eighth note delay at 120 BPM'),null);
 assert.equal(calculate('Compressor input -10 dB threshold -20 dB ratio 0:1'),null);
 assert.equal(calculate('Tell me about guitar tone'),null);
});
test('Full website reference remains a verified developer-only protected route',()=>{
 const s=fs.readFileSync('bru-community.js','utf8');
 assert.match(s,/fetch\('\/soundlab\/bru-verified-reference.js\?v=001',\{method:'HEAD',credentials:'same-origin',cache:'no-store',redirect:'error'\}\)/);
 assert.match(s,/if\(!auth.ok\)\{clearDeveloperReference/);
 assert.match(s,/new Worker\('\/soundlab\/bru-semantic-worker.js\?v=005'/);
 assert.match(s,/if\(devScope\?\.member!==expected\|\|!devScope.allowed\|\|member!==expected/);
 assert.match(s,/function remove\(\)\{clearDeveloperReference\(\);unload/);
});
