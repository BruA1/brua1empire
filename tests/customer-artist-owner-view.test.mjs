import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";
const html=fs.readFileSync(new URL("../customer-account.html",import.meta.url),"utf8");
const js=fs.readFileSync(new URL("../customer-account.js",import.meta.url),"utf8");
async function open(profile,{directory=true,community=true}={}){
 const elements=new Map(),calls=[];
 const get=id=>{if(!elements.has(id))elements.set(id,{id,hidden:new RegExp('id="'+id+'"[^>]*\\bhidden\\b').test(html),value:"",dataset:{},events:{},attrs:{},reportValidity:()=>true,focus(){this.focused=true},setAttribute(k,v){this.attrs[k]=v},addEventListener(k,fn){this.events[k]=fn},reset(){},replaceChildren(){}});return elements.get(id);};
 function fetch(url,opts){
  const key=url.split("/").pop();calls.push({key,opts});
  let data;
  if(key==="config")data={enabled:true,privateArtistProfile:true,publicArtistDirectory:directory};
  else if(key==="me")data={customer:{displayName:"Member",email:"private@example.com"}};
  else if(key==="artist-profile"){if(opts.body)profile=JSON.parse(opts.body);data={profile,defaultName:"Member"};}
  else throw Error("Unexpected "+url);
  return Promise.resolve({ok:true,json:()=>Promise.resolve(data)});
 }
 const location={hash:"#artist-profile",search:community?"?view=community":"",origin:"https://brua1.com"};
 const document={getElementById:get,querySelectorAll:()=>[],body:{dataset:{}}};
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
 assert.deepEqual(calls.map(c=>c.key),["config","me","artist-profile"]);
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
 assert.deepEqual(JSON.parse(calls.at(-1).opts.body),{name:"<Nova>",genre:"Rock",bio:"",visible:false});
});
test("directory lock persists; account handling stays separate",async()=>{
 const {get,calls}=await open({name:"Doc",genre:"Hip-hop",bio:"",visible:false},{directory:false});
 get("artist-edit").events.click();
 assert.equal(get("artist-sharing").hidden,true);
 get("artist-visible").checked=true;
 await get("artist-form").events.submit(fakeEvent(get));
 assert.equal("visible" in JSON.parse(calls.at(-1).opts.body),false);
 const normal=await open(null,{community:false});
 assert.equal(normal.get("artist-profile").hidden,true);
 assert.equal(normal.calls.some(c=>c.key==="artist-profile"),false);
});