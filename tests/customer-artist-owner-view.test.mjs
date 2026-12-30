import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";
const html=fs.readFileSync(new URL("../customer-account.html",import.meta.url),"utf8");
const js=fs.readFileSync(new URL("../customer-account.js",import.meta.url),"utf8");
async function open(profile,{directory=true,community=true,mediaReady=false,existingTrack=false,projectsReady=false,projectStatus=403,accessStatus=projectsReady?200:projectStatus,email="private@example.com"}={}){
 const elements=new Map(),calls=[];
 const get=id=>{if(!elements.has(id))elements.set(id,{id,hidden:new RegExp('id="'+id+'"[^>]*\\bhidden\\b').test(html),value:"",dataset:{},events:{},attrs:{},getAttribute(k){return this.attrs[k]||null},removeAttribute(k){delete this.attrs[k];delete this[k];},children:[],get childElementCount(){return this.children.length},append(...nodes){this.children.push(...nodes)},reportValidity:()=>true,focus(){this.focused=true},setAttribute(k,v){this.attrs[k]=v},addEventListener(k,fn){this.events[k]=fn},reset(){},replaceChildren(){this.children=[]}});return elements.get(id);};
 function fetch(url,opts){
  const key=url.split("/").pop();calls.push({key,opts});
  let data, status=200;
  if(url==="/soundlab/"){assert.equal(opts.method,"HEAD");if(accessStatus===0)return Promise.reject(Error("network"));status=accessStatus;data={};}
  else if(url==="/soundlab/api/projects"){if(!projectsReady){status=projectStatus;data={error:"Not invited"};}else data={slots:[{slot:1,occupied:true,title:"My mix",size:1024,updated:"2026-12-25T00:00:00Z"}]};}
  else if(url==="/api/listening-room/me"){if(!mediaReady){status=503;data={error:"Locked"};}else data={artist:{id:"m1",name:"Nova",hasPhoto:false},mediaShared:false,tracks:existingTrack?[{id:"t1",title:"Sample WAV",genre:"Rock"}]:[]};}
  else if(url.startsWith("/api/listening-room/")){data={};}
  else if(key==="config")data={enabled:true,privateArtistProfile:true,publicArtistDirectory:directory};
  else if(key==="me")data={customer:{displayName:"Member",email}};
  else if(key==="artist-profile"){if(opts.body)profile=JSON.parse(opts.body);data={profile,defaultName:"Member"};}
  else throw Error("Unexpected "+url);
  return Promise.resolve({ok:status===200,status,json:()=>Promise.resolve(data)});
 }
 const location={hash:"#artist-profile",search:community?"?view=community":"",origin:"https://brua1.com"};
 const document={getElementById:get,querySelectorAll:()=>[],body:{dataset:{}},createTextNode:text=>({textContent:text}),createElement:()=>({children:[],addEventListener(){},setAttribute(){},append(...nodes){this.children.push(...nodes)}})};
 new Function("document","location","fetch",js)(document,location,fetch);
 await new Promise(resolve=>setImmediate(resolve));
 return {get,calls};
}
const fakeEvent=get=>({preventDefault(){},target:get("artist-form")});
test("saved artist opens on profile view, editor hidden until clicked",async()=>{
 const {get,calls}=await open({name:"Nova Groove",genre:"Jazz",bio:"Original beats",visible:false});
 assert.equal(get("artist-profile").hidden,false);
 assert.equal(get("artist-owner-view").hidden,false);
 assert.equal(get("artist-editor").hidden,true);
 assert.equal(get("artist-form").hidden,true);
 assert.equal(get("artist-owner-name").textContent,"Nova Groove");
 assert.equal(get("artist-owner-initials").textContent,"NG");
 assert.equal(get("artist-owner-bio").textContent,"Original beats");
 assert.equal(get("artist-owner-photo").hidden,true);
 assert.match(get("artist-owner-visibility").textContent,/Private/);
 assert.deepEqual(calls.map(c=>c.key),["config","me","artist-profile","me",""]);
 get("artist-edit").events.click();
 assert.equal(get("artist-form").hidden,false);
 assert.equal(get("artist-edit").attrs["aria-expanded"],"true");
 assert.equal(get("artist-name").value,"Nova Groove");
 get("artist-name").value="Unsaved";
 get("artist-cancel").events.click();
 assert.equal(get("artist-form").hidden,true);
 assert.equal(get("artist-edit").focused,true);
 get("artist-edit").events.click();
 assert.equal(get("artist-name").value,"Nova Groove");
});
test("new artist sees real setup, then lands on profile after saving",async()=>{
 const {get,calls}=await open(null);
 assert.equal(get("artist-owner-view").hidden,true);
 assert.equal(get("artist-form").hidden,false);
 assert.equal(get("artist-cancel").hidden,true);
 assert.equal(get("artist-name").value,"Member");
 assert.equal(get("artist-visible").checked,false);
 get("artist-name").value="<Nova>";
 get("artist-genre").value="Rock";
 await get("artist-form").events.submit(fakeEvent(get));
 assert.equal(get("artist-owner-name").textContent,"<Nova>");
 assert.equal(get("artist-owner-view").hidden,false);
 assert.equal(get("artist-form").hidden,true);
 assert.equal(get("artist-owner-name").focused,true);
 assert.deepEqual(JSON.parse(calls.findLast(c=>c.key==="artist-profile").opts.body),{name:"<Nova>",genre:"Rock",bio:"",visible:false});
});
test("directory lock persists; account handling stays separate",async()=>{
 const {get,calls}=await open({name:"Doc",genre:"Hip-hop",bio:"",visible:false},{directory:false});
 get("artist-edit").events.click();
 assert.equal(get("artist-sharing").hidden,true);
 get("artist-visible").checked=true;
 await get("artist-form").events.submit(fakeEvent(get));
 assert.equal("visible" in JSON.parse(calls.findLast(c=>c.key==="artist-profile").opts.body),false);
 const normal=await open(null,{community:false});
 assert.equal(normal.get("artist-profile").hidden,true);
 assert.equal(normal.calls.some(c=>c.key==="artist-profile"),false);
});
test("media service lock hides all upload and sharing controls",async()=>{
 const {get}=await open({name:"Nova",genre:"Rock",visible:false});
 get("artist-edit").events.click();
 assert.equal(get("artist-media-editor").hidden,true);
 assert.match(get("artist-tracks-empty").textContent,/aren’t available/);
});
test("connected owner has native tracks and can upload with rights or set sharing",async()=>{
 const {get,calls}=await open({name:"Nova",genre:"Rock",visible:false},{mediaReady:true,existingTrack:true});
 assert.equal(get("artist-media-editor").hidden,true);
 assert.equal(get("artist-add-track").hidden,false);
 assert.equal(get("artist-add-track").disabled,false);
 await get("artist-add-track").events.click();
 assert.equal(get("artist-media-editor").hidden,false);
 assert.equal(get("artist-add-track").attrs["aria-expanded"],"true");
 assert.equal(get("artist-tracks-empty").hidden,true);
 get("artist-edit").events.click();
 assert.equal(get("artist-media-editor").hidden,false);
 get("artist-track-title").value="A1: Sound";
 get("artist-track-genre").value="Neo soul";
 get("artist-track-rights").checked=true;
 get("artist-track-file").files=[{name:"Track.wav",size:100,slice:(a,b,mime)=>({a,b,mime})}];
 await get("artist-track-form").events.submit({preventDefault(){},target:get("artist-track-form")});
 const upload=calls.find(c=>c.key==="tracks"&&c.opts.method==="POST");
 assert.equal(upload.opts.headers["X-BruA1-Rights"],"yes");
 assert.equal(upload.opts.headers["X-BruA1-Title"],encodeURIComponent("A1: Sound"));
 assert.equal(upload.opts.headers["Content-Type"],"audio/wav");
 assert.equal(upload.opts.credentials,"same-origin");
 get("artist-media-share").checked=true;
 await get("artist-media-sharing-form").events.submit({preventDefault(){}});
 const share=calls.find(c=>c.key==="sharing");
 assert.equal(share.opts.method,"PUT");
 assert.deepEqual(JSON.parse(share.opts.body),{shared:true});
});

test("SoundLab profile library appears only for an authorized beta account and links to its private project",async()=>{const invited=await open({name:"Nova",genre:"Jazz",bio:"",visible:false},{projectsReady:true});assert.equal(invited.get("soundlab-projects").hidden,false);const row=invited.get("soundlab-profile-list").children[0];assert.equal(row.children[0].textContent,"My mix");assert.equal(row.children[0].href,"/soundlab/?project=1");const denied=await open({name:"Other",genre:"Jazz",bio:"",visible:false});assert.equal(denied.get("soundlab-projects").hidden,true);});


test("signed-in uninvited community member can voluntarily request beta with registered email",async()=>{const {get,calls}=await open({name:"Nova",genre:"Jazz",bio:"",visible:false},{email:"nova+studio@example.com"});assert.equal(get("soundlab-beta-request").hidden,false);const u=new URL(get("soundlab-beta-email").href);assert.equal(u.protocol,"mailto:");assert.equal(u.pathname,"brua1@brua1.com");assert.equal(u.searchParams.get("subject"),"SoundLab Beta Access Request");assert.match(u.searchParams.get("body"),/My registered community email: nova\+studio@example\.com/);assert.equal(u.searchParams.has("bcc"),false);assert.equal(calls.some(c=>c.opts?.method==="POST"||c.opts?.method==="PUT"),false);assert.equal(get("soundlab-projects").hidden,true);});
test("invited profiles retain private projects; request hidden for invited, non-community or expired session",async()=>{assert.equal((await open(null,{projectsReady:true})).get("soundlab-beta-request").hidden,true);assert.equal((await open(null,{community:false})).get("soundlab-beta-request").hidden,true);assert.equal((await open(null,{projectStatus:401})).get("soundlab-beta-request").hidden,true);});
test("request draft handles invalid account email safely and offers manual fallback",async()=>{const {get}=await open(null,{email:"x@example.com\\r\\nBcc: bad@example.com"});const u=new URL(get("soundlab-beta-email").href);assert.equal(u.pathname,"brua1@brua1.com");assert.equal(u.searchParams.has("bcc"),false);assert.match(u.searchParams.get("body"),/\[enter your account email\]/);assert.match(html,/If your email app does not open/);});

test("approved beta can open even if private project storage is temporarily unavailable",async()=>{const {get}=await open(null,{accessStatus:200,projectStatus:503});assert.equal(get("soundlab-beta-request").hidden,true);assert.equal(get("soundlab-beta-check").hidden,true);assert.equal(get("soundlab-projects").hidden,false);assert.match(get("soundlab-profile-status").textContent,/beta access is approved/);});
test("temporary access-check failures never imply an invitation is missing",async()=>{for(const status of [0,404,429,503]){const {get,calls}=await open(null,{accessStatus:status});assert.equal(get("soundlab-beta-request").hidden,true);assert.equal(get("soundlab-projects").hidden,true);assert.equal(get("soundlab-beta-check").hidden,false);assert.match(get("soundlab-beta-check-status").textContent,/could not be checked/);assert.equal(calls.some(x=>x.key==="projects"),false);}});
test("expired access offers sign-in rather than a new invitation",async()=>{const {get}=await open(null,{accessStatus:401});assert.equal(get("soundlab-beta-request").hidden,true);assert.equal(get("soundlab-beta-check").hidden,false);assert.match(get("soundlab-beta-check-status").textContent,/sign in again/);});
