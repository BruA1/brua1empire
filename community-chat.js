"use strict";
(()=>{const d=id=>document.getElementById(id), links=[...document.querySelectorAll("[data-room]")], rooms=new Set(links.map(a=>a.dataset.room));
let room=new URLSearchParams(location.search).get("channel");if(!rooms.has(room))room="general";
const active=links.find(a=>a.dataset.room===room);active.setAttribute("aria-current","page");d("room-title").textContent=active.textContent;
d("chat-login").href="/customer-account?view=community&chat="+encodeURIComponent(room);
const api="/api/community-chat", route="/rooms/"+encodeURIComponent(room), status=d("chat-status"), list=d("chat-messages");
const reasons=["harassment","spam","rights","personal information","other"];
let waiting=false,byId="",timer=0,sending=false,moderator=false;
async function call(p,body){const x=await fetch(api+p,{method:body?"POST":"GET",credentials:"same-origin",cache:"no-store",headers:body?{"Content-Type":"application/json","X-BruA1-Action":"1"}:{},...(body?{body:JSON.stringify(body)}:{})});const r=await x.json().catch(()=>({}));if(!x.ok){const e=Error(r.error||"Chat is temporarily unavailable.");e.status=x.status;throw e;}return r;}
function e(tag,label){const v=document.createElement(tag);if(label!==undefined)v.textContent=label;return v;}
function button(label,fn){const b=e("button",label);b.type="button";b.addEventListener("click",fn);return b;}
async function doAction(p,v,label){try{await call(route+p,v);await refresh();status.textContent=label;}catch(err){status.textContent=err.message;}}
function render(m){
 const serial=JSON.stringify(m);if(serial===byId)return;byId=serial;
 const atBottom=list.scrollHeight-list.scrollTop-list.clientHeight<65||!list.firstChild;
 list.replaceChildren();
 if(!m.length)list.append(e("p","No messages yet. Start the conversation."));
 for(const x of m){
  const row=e("article");row.className="chat-message";
  const when=e("time"," · "+new Date(x.sentAt*1000).toLocaleString());
  row.append(e("strong",x.author),when,e("p",x.body));
  if(x.mine||moderator)row.append(button("Remove",()=>{if(window.confirm("Remove this message from the room?"))void doAction("/remove",{id:x.id},"Message removed.");}));
  if(!x.mine){const controls=e("details"),summary=e("summary","Report"),select=e("select");
   select.setAttribute("aria-label","Report reason");for(const r of reasons){const o=e("option",r);o.value=r;select.append(o);}
   controls.append(summary,select,button("Send report",()=>void doAction("/report",{id:x.id,reason:select.value},"Report sent to BruA1.")));row.append(controls);
  }
  list.append(row);
 }
 if(atBottom)list.scrollTop=list.scrollHeight;
}
async function refresh(){
 if(waiting||document.hidden)return;waiting=true;
 try{const data=await call(route);moderator=data.moderator===true;d("chat-moderation").hidden=!moderator;d("chat-signed-out").hidden=true;d("chat-form").hidden=false;status.textContent="Messages update automatically.";render(data.messages);}
 catch(err){status.textContent=err.message;if(err.status===401||err.status===404){d("chat-form").hidden=true;d("chat-moderation").hidden=true;list.replaceChildren();byId="";}d("chat-signed-out").hidden=err.status!==401;}
 finally{waiting=false;}
}
function schedule(){clearTimeout(timer);if(!document.hidden&&d("chat-signed-out").hidden)timer=setTimeout(async()=>{await refresh();schedule();},12000);}
document.addEventListener("visibilitychange",()=>{clearTimeout(timer);if(!document.hidden)void refresh().then(schedule);});
window.addEventListener("pagehide",()=>clearTimeout(timer));
window.addEventListener("pageshow",()=>void refresh().then(schedule));
d("chat-form").addEventListener("submit",async ev=>{
 ev.preventDefault();if(sending)return;const input=d("chat-input"), original=input.value, text=original.trim();if(!text)return;
 sending=true;d("chat-send").disabled=true;
 try{await call(route,{text});if(input.value===original)input.value="";byId="";await refresh();}catch(err){status.textContent=err.message;}finally{sending=false;d("chat-send").disabled=false;}
});
d("read-chat-reports").addEventListener("click",async()=>{if(!moderator)return;try{const r=await call("/reports"),box=d("chat-reports");box.replaceChildren();if(!r.reports.length)box.append(e("p","No open reports."));for(const x of r.reports){if(!rooms.has(x.room))continue;const row=e("article");row.append(e("p",x.room+" · "+x.body));for(const [p,label] of [["/remove","Hide message"],["/dismiss","Dismiss reports"]])row.append(button(label,async()=>{try{await call("/rooms/"+x.room+p,{id:x.id});row.remove();await refresh();}catch(err){status.textContent=err.message;}}));box.append(row);}}catch(err){status.textContent=err.message;}});
void refresh().then(schedule);
})();