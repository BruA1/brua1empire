import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";
const html=fs.readFileSync(new URL("../customer-account.html",import.meta.url),"utf8");
const js=fs.readFileSync(new URL("../customer-account.js",import.meta.url),"utf8");
async function open(profile,{directory=true,community=true,mediaReady=false,existingTrack=false,projectsReady=false,projectStatus=403,accessStatus=projectsReady?200:projectStatus,email="private@example.com"}={}){
 const elements=new Map(),calls=[];let requestStatus="not_requested";
 const get=id=>{if(!elements.has(id))elements.set(id,{id,hidden:new RegExp('id="'+id+'"[^>]*\\bhidden\\b').test(html),value:"",dataset:{},events:{},attrs:{},getAttribute(k){return this.attrs[k]||null},removeAttribute(k){delete this.attrs[k];delete this[k];},children:[],get childElementCount(){return this.children.length},append(...nodes){this.children.push(...nodes)},reportValidity:()=>true,focus(){this.focused=true},setAttribute(k,v){this.attrs[k]=v},addEventListener(k,fn){this.events[k]=fn},reset(){},replaceChildren(){this.children=[]}});return elements.get(id);};
 function fetch(url,opts){
  const key=url.split("/").pop();calls.push({key,opts});
  let data, status=200;
  if(url==="/soundlab/"){assert.equal(opts.method,"HEAD");if(accessStatus===0)return Promise.reject(Error("network"));status=accessStatus;data={};}
  else if(url==="/soundlab/api/projects"){if(!projectsReady){status=projectStatus;data={error:"Not invited"};}else data={slots:[{slot:1,occupied:true,title:"My mix",size:1024,updated:"2026-12-25T00:00:00Z"}]};}
  else if(url==="/api/listening-room/me"){if(!mediaReady){status=503;data={error:"Locked"};}else data={artist:{id:"m1",name:"Nova",hasPhoto:false},mediaShared:false,tracks:existingTrack?[{id:"t1",title:"Sample WAV",genre:"Rock"}]:[]};}
  else if(url.startsWith("/api/listening-room/")){data={};}
  else if(key==="soundlab-beta-request"){if(opts.method==="POST"){assert.deepEqual(JSON.parse(opts.body),{});assert.equal(opts.headers["X-BruA1-Request"],"1");requestStatus="requested";}data={status:requestStatus,requestedAt:requestStatus==="requested"?123:null};}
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
 assert.deepEqual(calls.map(c=>c.key),["config","me","artist-profile","me","","soundlab-beta-request"]);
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

async function openSignup({step="",failure=0,signed=false,alreadySignedIn=false,handoff=true}={}){
 const elements=new Map(),calls=[],urls=[],events={};let loggedIn=alreadySignedIn,rendered=0,removed=0,reset=0;
 const get=id=>{if(!elements.has(id))elements.set(id,{id,hidden:new RegExp('id="'+id+'"[^>]*\\bhidden\\b').test(html),value:"",checked:false,events:{},attrs:{},dataset:{},children:[],addEventListener(k,fn){this.events[k]=fn},setAttribute(k,v){this.attrs[k]=v},removeAttribute(k){delete this.attrs[k]},getAttribute(k){return this.attrs[k]||null},append(...nodes){this.children.push(...nodes)},replaceChildren(){this.children=[]},reportValidity(){return true},focus(){this.focused=true},reset(){reset++;for(const name of ["email","display-name","password","confirm-password","email-code","legacy-key"])get(name).value="";get("terms").checked=false}});return elements.get(id);};
 const location={pathname:"/customer-account",hash:signed?"#confirm="+"a".repeat(64):"",search:"?view=community"+(step?"&step="+step:""),origin:"https://brua1.com",replace:u=>urls.push(u)};
 const history={replaceState(a,b,u){urls.push(u)}};
 const document={getElementById:get,querySelectorAll:()=>[],body:{dataset:{}},visibilityState:"visible",head:{append(s){s.onload?.()}},createElement:()=>({}),createTextNode:text=>({textContent:text}),addEventListener(k,f){events[k]=f},removeEventListener(){}};
 const window={turnstile:{render(_,opts){rendered++;opts.callback("fixture-human-token");return 4},reset(){},remove(){removed++}}};
 const response=(status,body)=>Promise.resolve({ok:status>=200&&status<300,status,json:()=>Promise.resolve(body)});
 const fetch=(url,opts)=>{const key=url.split("/").pop();calls.push({key,body:opts?.body?JSON.parse(opts.body):null});
 if(key==="config")return response(200,{enabled:true,communityEmailLink:true,communitySignupHandoff:handoff,privateArtistProfile:false,siteKey:"fixture",termsVersion:"fixture-terms"});
 if(key==="me")return loggedIn?response(200,{customer:{displayName:"Test",email:"fixture@example.invalid"}}):response(401,{error:"Sign in"});
 if(key==="start-registration"||key==="email-code")return response(failure||200,failure?{error:"Fixture signup rejected"}:{message:"If eligible, a verification email will arrive."});
 if(key==="confirm-registration"){loggedIn=true;return response(201,{ok:true})}
 if(url==="/soundlab/")return response(403,{error:"Not invited"});
 return response(404,{error:"Unknown fixture route"});
 };
 new Function("document","location","fetch","window","history",js)(document,location,fetch,window,history);
 await new Promise(resolve=>setImmediate(resolve));
 const fill=()=>{get("email").value="fixture@example.invalid";get("display-name").value="Test Artist";get("password").value="Long synthetic test password";get("confirm-password").value=get("password").value;get("terms").checked=true;};
 return {get,calls,urls,fill,submit:async()=>{await get("account-form").events.submit({preventDefault(){}});await new Promise(resolve=>setImmediate(resolve));},stats:()=>({rendered,removed,reset})};
}
test("community signup success replaces the form with a dedicated check-email screen",async()=>{
 const t=await openSignup();assert.equal(t.get("entry").hidden,false);assert.equal(t.get("signup-confirmation").hidden,true);
 t.fill();await t.submit();assert.deepEqual(t.calls.map(c=>c.key),["config","me","start-registration"]);
 assert.equal(t.get("entry").hidden,true);assert.equal(t.get("member-benefits").hidden,true);
 assert.equal(t.get("signup-confirmation").hidden,false);assert.equal(t.get("signup-confirmation-title").focused,true);
 assert.deepEqual(t.urls,["/customer-account?view=community&step=check-email"]);assert.equal(t.get("password").value,"");assert.equal(t.get("email").value,"");assert.equal(t.stats().removed,1);
 assert.match(html,/Check your email/);assert.match(html,/spam or junk/);assert.match(html,/same browser and on the same device/);assert.match(html,/step=signin/);assert.match(html,/within 15 minutes/);
});
test("failed signup stays on the form with the actual error",async()=>{
 const t=await openSignup({failure:400});t.fill();await t.submit();assert.equal(t.get("entry").hidden,false);assert.equal(t.get("signup-confirmation").hidden,true);assert.match(t.get("status").textContent,/Fixture signup rejected/);assert.deepEqual(t.urls,[]);
});
test("refresh of check-email page does not submit another registration or render human challenge",async()=>{
 const t=await openSignup({step:"check-email"});assert.deepEqual(t.calls.map(c=>c.key),["config","me"]);assert.equal(t.stats().rendered,0);assert.equal(t.get("signup-confirmation").hidden,false);assert.equal(t.get("entry").hidden,true);
});
test("verified member and confirmation-link arrival bypass the pending page; sign-in link opens login",async()=>{
 const signed=await openSignup({signed:true});assert.deepEqual(signed.calls.map(c=>c.key),["config","me","confirm-registration","me","","soundlab-beta-request"]);assert.equal(signed.get("dashboard").hidden,false);assert.equal(signed.get("signup-confirmation").hidden,true);assert.match(signed.urls[0],/step=confirm/);
 const existing=await openSignup({step:"check-email",alreadySignedIn:true});assert.equal(existing.get("dashboard").hidden,false);assert.equal(existing.get("signup-confirmation").hidden,true);
 const signin=await openSignup({step:"signin"});assert.equal(signin.get("form-title").textContent,"Sign in");assert.equal(signin.get("entry").hidden,false);assert.equal(signin.get("signup-confirmation").hidden,true);
});

test("beta request button records private application without granting access",async()=>{const {get,calls}=await open({name:"Nova",genre:"Jazz",bio:"",visible:false});assert.equal(get("soundlab-beta-submit").disabled,false);assert.equal(calls.filter(c=>c.key==="soundlab-beta-request"&&c.opts.method==="POST").length,0);await get("soundlab-beta-submit").events.click();assert.equal(get("soundlab-beta-submit").disabled,true);assert.match(get("soundlab-beta-status").textContent,/awaiting BruA1 approval/);assert.equal(calls.filter(c=>c.key==="soundlab-beta-request"&&c.opts.method==="POST").length,1);assert.equal(get("soundlab-projects").hidden,true);});
