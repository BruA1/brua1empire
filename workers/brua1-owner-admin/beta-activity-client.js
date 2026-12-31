(()=>{'use strict';if(window.__bruBetaActivity)return;window.__bruBetaActivity=true;
let interacted=false,visitSent=false,disabled=false,inFlight=false;
const send=async kind=>{if(disabled||inFlight||document.visibilityState!=='visible')return;inFlight=true;try{const r=await fetch('/soundlab/api/beta-activity',{method:'POST',headers:{'X-BruA1-Beta-Activity':kind},credentials:'same-origin',cache:'no-store',redirect:'error'});if(r.status===401||r.status===403)disabled=true;if(r.ok&&kind==='visit')visitSent=true;}catch{}finally{inFlight=false;}};
const onActivity=e=>{if(e.isTrusted&&document.visibilityState==='visible')interacted=true;};
for(const type of ['pointerdown','keydown','input','change','touchstart'])document.addEventListener(type,onActivity,{passive:true,capture:true});
const tick=()=>{if(document.visibilityState!=='visible'){interacted=false;return;}if(!visitSent){void send('visit');return;}if(interacted){interacted=false;void send('active');}};
document.addEventListener('visibilitychange',()=>{if(document.visibilityState!=='visible')interacted=false;else if(!visitSent)void send('visit');});
void send('visit');setInterval(tick,30000);
})();