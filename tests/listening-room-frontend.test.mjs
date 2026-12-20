import {test} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
const src=fs.readFileSync(new URL('../listening-room.js',import.meta.url),'utf8');
const html=fs.readFileSync(new URL('../listening-room.html',import.meta.url),'utf8');
class Node {
 constructor(tag='element'){ this.tag=tag;this.children=[];this.textContent='';this.handlers={};this.style={setProperty(){}}; }
 append(...xs){this.children.push(...xs);}
 prepend(x){this.children=this.children.filter(v=>v!==x);this.children.unshift(x);}
 replaceChildren(...xs){this.children=xs;}
 setAttribute(k,v){this[k]=v;}
 removeAttribute(k){delete this[k];}
 addEventListener(k,v){this.handlers[k]=v;}
 load(){} pause(){} focus(){} close(){this.open=false;} showModal(){this.open=true;}
}
const content=(n)=>typeof n==='string'?n:[n.textContent,...n.children.map(content)].join(' ');
const walk=(n)=>[n,...(n.children||[]).flatMap(v=>typeof v==='string'?[]:walk(v))];
const flush=async()=>{for(let i=0;i<6;i++)await new Promise(r=>setImmediate(r));};
async function scene({session=200, feed=200, hash='#tracks'}={}){
 const nodes=new Map(),document={createElement:tag=>new Node(tag),getElementById:id=>{if(!nodes.has(id))nodes.set(id,new Node());return nodes.get(id);}}, handlers={}, calls=[];
 const window={addEventListener:(k,v)=>handlers[k]=v,scrollTo(){}},location={hash};
 const body={customer:{id:'m-1',email:'private@example.com'}},track={id:'t1',title:'Room test',genre:'Rock',artistId:'m-2',artistName:'Demo Artist',hasCover:false};
 let opts,x;
 vm.runInNewContext(src,{document,window,location,Headers,AbortController,fetch:async (resource,params)=>{
   calls.push({resource,params});
   if(resource.endsWith('/api/customer/me')){opts=session;x=body;}
   else if(resource.endsWith('/feed')){opts=feed;x={tracks:[track]};}
   else if(resource.endsWith('/me')&&resource.startsWith('/api/listening-room')){opts=200;x={artist:{id:'m-1',name:'Artist One',genre:'Rock',bio:'Testing profiles',visible:false},tracks:[]};}
   else if(resource.endsWith('/tracks')&&params.method==='POST'){opts=200;x={id:'t2'};}
   else if(resource.endsWith('/artists/m-2')){opts=200;x={artist:{id:'m-2',name:'Demo Artist',genre:'Rock',bio:'Test biography'},tracks:[track]};}
   else throw new Error('Unexpected route '+resource);
   return {ok:opts===200,status:opts,headers:{get:()=> 'application/json'},json:async()=>x};
 }});
 await flush();return {document,nodes,handlers,calls,location,view:document.getElementById('view')};
}
test('HTML is production branded and allows no credential form or autotoplay',()=>{
 assert.match(html,/\/customer-account/);
 assert.match(html,/<audio[^>]+controls/);
 assert.doesNotMatch(html,/autoplay|sample artist|demo member|password-input/i);
 assert.doesNotMatch(src,/\.innerHTML\b|localStorage|sessionStorage|demo member/);
});
test('signed-out visitor sees account link without requesting the feed',async()=>{
 const s=await scene({session:401});
 assert.match(content(s.view),/Sign in or create an account/);
 assert.equal(s.calls.length,1);
 assert.equal(s.calls[0].params.credentials,'same-origin');
});
test('public feed joins secured media and artist views without rendering account email',async()=>{
 const s=await scene();
 assert.match(content(s.view),/Room test/);
 assert.doesNotMatch(content(s.view),/private@example\.com/);
 const b=walk(s.view).find(n=>n['aria-label']==='Open player for Room test');
 b.handlers.click();
 assert.match(s.nodes.get('audio').src,/^\/api\/listening-room\/tracks\/t1\/audio$/);
 s.location.hash='#artist/m-2';s.handlers.hashchange();await flush();
 assert.match(content(s.view),/Test biography/);
 assert.equal(s.calls.at(-1).resource,'/api/listening-room/artists/m-2');
});
test('503 remains a service error, not a fake empty success',async()=>{
 const s=await scene({feed:503});
 assert.match(content(s.view),/temporarily unavailable/);
 assert.doesNotMatch(content(s.view),/No tracks have/);
});

test('uploader preserves original audio, encodes metadata and sends rights on same origin',async()=>{
 const s=await scene({hash:'#upload'}),nodes=walk(s.view);
 const form=nodes.find(n=>n.tag==='form');
 const title=nodes.find(n=>n.placeholder==='Track title');title.value='Cajun groove: reprise';
 const wav=nodes.find(n=>n.type==='file');
 wav.files=[{name:'groove.wav',size:40,slice:(a,b,type)=>({a,b,type})}];
 nodes.find(n=>n.type==='checkbox').checked=true;
 await form.handlers.submit({preventDefault(){}});
 const {resource,params}=s.calls.at(-1);
 assert.equal(resource,'/api/listening-room/tracks');
 assert.equal(params.method,'POST');
 assert.equal(params.credentials,'same-origin');
 assert.equal(params.headers.get('X-BruA1-Title'),encodeURIComponent('Cajun groove: reprise'));
 assert.equal(params.headers.get('X-BruA1-Genre'),'Rock');
 assert.equal(params.headers.get('X-BruA1-Rights'),'yes');
 assert.equal(params.headers.get('Content-Type'),'audio/wav');
 assert.deepEqual(params.body,{a:0,b:40,type:'audio/wav'});
 assert.equal(s.location.hash,'me');
});
