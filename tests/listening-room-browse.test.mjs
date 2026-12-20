import assert from 'node:assert/strict';
import fs from 'node:fs';
import {test} from 'node:test';
import vm from 'node:vm';
const js=fs.readFileSync(new URL('../listening-room.js',import.meta.url),'utf8');
const html=fs.readFileSync(new URL('../listening-room.html',import.meta.url),'utf8');
const tid='83d47831-318e-4b67-b4a4-336505107100', aid='private-artist-1';
const track={id:tid,artistId:aid,artistName:'Jazz Sample',title:'Night Loop',genre:'Jazz',hasCover:false};
const artist={id:aid,name:'Jazz Sample',genre:'Jazz',bio:'<script>not markup</script>',hasPhoto:false};
class MockElement {
 constructor(tag='div'){this.tag=tag;this.children=[];this.textContent='';this.value='';this.events={};this.attrs={};this.style={setProperty(){}};}
 append(...nodes){this.children.push(...nodes);}
 replaceChildren(...nodes){this.children=nodes;}
 setAttribute(k,v){this.attrs[k]=v;}
 removeAttribute(k){delete this.attrs[k];delete this[k];}
 addEventListener(k,fn){this.events[k]=fn;}
 querySelector(tag){return flat(this).find(x=>x.tag===tag);}
 pause(){}
 load(){}
 focus(){}
 showModal(){this.open=true;}
 close(){this.open=false;}
}
const flat=(x)=>typeof x==='string'?[]:[x,...(x.children||[]).flatMap(flat)];
const content=x=>typeof x==='string'?x:[x.textContent,...x.children.map(content)].join(' ');
const flush=async()=>{for(let i=0;i<4;i++)await new Promise(r=>setImmediate(r));};
async function scene({feed=200,artists=200,visit=200,report=200}={}){
 const nodes=new Map(),calls=[];
 const get=id=>{if(!nodes.has(id))nodes.set(id,new MockElement());return nodes.get(id);};
 vm.runInNewContext(js,{document:{createElement:tag=>new MockElement(tag),getElementById:get},AbortController,fetch:async (url,opts)=>{
   calls.push({url,opts});
   const room='/api/listening-room';
   let n=404,x={};
   if(url===room+'/feed'){n=feed;x={tracks:[track]};}
   if(url===room+'/artists'){n=artists;x={artists:[artist]};}
   if(url===room+'/artists/'+aid){n=visit;x={artist,tracks:[track]};}
   if(url===room+'/tracks/'+tid+'/report'){n=report;x={received:true};}
   return {ok:n===200,status:n,headers:{get:()=> 'application/json'},json:async()=>x};
 }});
 await flush();return {get,calls,view:get('view')};
}
test('browse shell has no sample profiles, uploader, local credentials or autoplay',()=>{
 assert.doesNotMatch(html,/sample artist|demo member|<input type="file"|autoplay|data-id/i);
 assert.doesNotMatch(js,/\.innerHTML\b|localStorage|sessionStorage/);
 assert.match(html,/customer-account\?view=community/);
});
test('401 and 503 expose no track metadata and remain distinguishable',async()=>{
 for(const status of [401,503]){
  const s=await scene({feed:status});
  assert.equal(s.calls.length,1);
  assert.equal(s.calls[0].opts.credentials,'same-origin');
  assert.doesNotMatch(content(s.view),/Night Loop|Jazz Sample|No members have shared tracks/);
  assert.match(content(s.view),status===401?/Sign in or create an account/:/isn’t open yet/);
  assert.equal(s.get('audio').src,undefined);
 }
});
test('track and artist selection work without putting a raw member id on a public anchor',async()=>{
 const s=await scene();
 assert.match(content(s.view),/Night Loop/);
 assert.equal(s.get('audio').src,undefined);
 const play=flat(s.view).find(e=>e.attrs['aria-label']==='Open player for Night Loop');
 play.events.click();
 assert.equal(s.get('audio').src,'/api/listening-room/tracks/'+tid+'/audio');
 const artistButton=flat(s.view).find(x=>x.tag==='button'&&x.textContent==='Jazz Sample');
 assert.equal(artistButton.href,undefined);
 await artistButton.events.click();await flush();
 assert.equal(s.calls.at(-1).url,'/api/listening-room/artists/'+aid);
 assert.match(content(s.view),/<script>not markup<\/script>/);
 assert.equal(flat(s.view).some(e=>e.tag==='script'),false);
});
test('member can filter artists and submit a report only through authenticated API',async()=>{
 const s=await scene();
 await s.get('nav-artists').events.click();
 const search=flat(s.view).find(e=>e.type==='search');
 search.value='absent';search.events.input();assert.equal(flat(s.view).some(e=>e.textContent==='Jazz Sample'),false);
 search.value='jazz';search.events.input();
 await flat(s.view).find(e=>e.textContent==='View Jazz Sample’s profile').events.click();
 const reportButton=flat(s.view).find(e=>e.textContent==='Report');reportButton.events.click();
 const picker=flat(s.get('dialog-content')).find(e=>e.id==='report-reason');picker.value='spam';
 await flat(s.get('dialog-content')).find(e=>e.textContent==='Send report').events.click();
 const {url,opts}=s.calls.at(-1);assert.equal(url,'/api/listening-room/tracks/'+tid+'/report');
 assert.equal(opts.method,'POST');assert.equal(opts.credentials,'same-origin');assert.equal(opts.headers['X-BruA1-Action'],'1');
 assert.deepEqual(JSON.parse(opts.body),{reason:'spam'});
 assert.equal(s.get('global-status').textContent,'Report sent to BruA1.');
});
