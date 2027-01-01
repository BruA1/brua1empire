"use strict";
(()=>{const d=id=>document.getElementById(id),form=d("account-form"),submit=d("submit"),send=d("send-code"),status=d("status");const params=new URLSearchParams(location.search),signedLink=/^#confirm=([a-f0-9]{64})$/.exec(location.hash||""),community=!!signedLink||params.get("view")==="community",resumeFromMail=!!signedLink||community&&params.get("step")==="confirm",checkEmailStep=community&&!signedLink&&params.get("step")==="check-email";let mode="login",config,proof="",widget=null,busy=false;
 const call=async(path,body)=>{const r=await fetch("/api/customer/"+path,{method:body===undefined?"GET":"POST",credentials:"same-origin",cache:"no-store",headers:body===undefined?{}:{"Content-Type":"application/json","X-BruA1-Request":"1"},...(body===undefined?{}:{body:JSON.stringify(body)})});const x=await r.json();if(!r.ok)throw Error((x.error||"Account request unavailable")+(typeof x.reference==="string"&&/^AUTH-[A-Z]+$/.test(x.reference)?" ("+x.reference+")":""));return x;};
 if(community){if(document.body?.dataset)document.body.dataset.accountView="community";document.title="Community account | BruA1";d("account-heading").textContent="My BruA1 community account";d("legacy-mode").hidden=true;d("legacy-help").hidden=true;d("store-library").hidden=true;d("community-dashboard").hidden=false;}
 const confirmation=signedLink?.[1]||"";
 function pageOpened(){return typeof document.visibilityState==="string"&&document.visibilityState!=="visible"?new Promise(resolve=>{const f=()=>{if(document.visibilityState==="visible"){document.removeEventListener("visibilitychange",f);resolve();}};document.addEventListener("visibilitychange",f);}):Promise.resolve();}
 if(signedLink)history.replaceState(null,"",location.pathname+"?view=community&step=confirm");
 function showSignupConfirmation({updateUrl=false}={}){
  d("entry").hidden=true;d("member-benefits").hidden=true;d("dashboard").hidden=true;d("signup-confirmation").hidden=false;
  d("account-heading").textContent="Confirm your BruA1 account";document.title="Check your email | BruA1";d("availability").textContent="Check your email to finish joining the community.";
  form.reset();proof="";if(widget!==null){try{window.turnstile?.remove?.(widget)}catch{}widget=null;}ready();
  if(updateUrl)history.replaceState(null,"","/customer-account?view=community&step=check-email");
  d("signup-confirmation-title").focus();
 }
 function finishing(){return linkSignup()&&!!confirmation;}
 function linkSignup(){return community&&config?.communityEmailLink===true&&mode==="signup";}
 function ready(){submit.disabled=busy||!proof||(linkSignup()&&resumeFromMail&&!confirmation);send.disabled=busy||!proof;}
 function resetChallenge(){proof="";if(widget!==null)window.turnstile.reset(widget);ready();}
 function setMode(next){if(busy)return;mode=next;const signup=mode==="signup",link=mode==="link",code=mode!=="login";d("legacy-wrap").hidden=!link;d("legacy-key").required=link;d("legacy-key").value="";d("account-actions").hidden=linkSignup()&&resumeFromMail;d("signup-reopen-help").hidden=!(linkSignup()&&resumeFromMail&&!confirmation);d("form-title").textContent=finishing()?"Finish creating your account":signup?"Create account":link?"Link existing membership":code?"Reset password":"Sign in";submit.textContent=finishing()?"Finish signup":signup?"Create account":link?"Link membership":code?"Save new password":"Sign in";d("name-wrap").hidden=!signup;d("display-name").required=signup;d("code-wrap").hidden=!code||linkSignup();d("code-label").hidden=linkSignup();d("email-code").required=code&&!linkSignup();d("send-code").textContent=linkSignup()?"Send confirmation link":"Send email code";d("email-instructions").textContent=linkSignup()?"Enter your email and select Send confirmation link. Open the link from BruA1 to finish signing up.":"Request a verification code, then complete a fresh security check to continue.";d("signup-link-help").hidden=!linkSignup()||!confirmation;d("confirm-wrap").hidden=!code;d("confirm-password").required=code;d("terms-wrap").hidden=!(signup||link);d("terms").required=signup||link;d("password").autocomplete=code?"new-password":"current-password";d("password").value="";d("confirm-password").value="";d("email-code").value="";d("terms").checked=false;status.textContent="";resetChallenge();}
 async function showAccount(){const x=await call("me");document.dispatchEvent?.(new Event("brua1-member-session-changed"));const chat=params.get("chat");if(community&&!signedLink&&["general","producers","education","collaborations","opportunities","feedback"].includes(chat)){location.replace("/community-chat?channel="+encodeURIComponent(chat));return true;}d("customer-name").textContent=x.customer.displayName;d("customer-email").textContent=x.customer.email;d("entry").hidden=true;d("signup-confirmation").hidden=true;d("dashboard").hidden=false;d("availability").textContent="Signed in securely.";form.reset();if(!community)await loadLibrary();else if(config?.privateArtistProfile){try{renderArtist(await call("artist-profile"));if(artistState?.profile)await loadArtistMedia({quiet:true});}catch{d("artist-status").textContent="Your profile couldn’t load. Reload this page to try again.";d("artist-profile").hidden=false;}}if(community){prepareSoundLabBetaRequest(x.customer.email);void loadSoundLabProjects();}return true;}
 function prepareSoundLabBetaRequest(email){const pane=d("soundlab-beta-request"),link=d("soundlab-beta-email");if(!pane||!link)return;const address=String(email||"").trim(),valid=address.length<=254&&/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(address);const body=valid?"Hello BruA1,\n\nI would like to join the SoundLab beta.\n\nMy registered community email: "+address+"\n\nThank you!":"Hello BruA1,\n\nI would like to join the SoundLab beta.\n\nMy registered community email: [enter your account email]\n\nThank you!";link.href="mailto:brua1@brua1.com?subject="+encodeURIComponent("SoundLab Beta Access Request")+"&body="+encodeURIComponent(body);pane.hidden=true;}
 async function memberBetaRequest(submit=false){const button=d("soundlab-beta-submit"),status=d("soundlab-beta-status");if(!button||!status)return;button.disabled=true;status.textContent=submit?"Submitting your request…":"Checking request status…";try{const r=await call("soundlab-beta-request",submit?{}:undefined);if(r.status==="approved"){status.textContent="Beta access approved. Refresh to open SoundLab.";button.textContent="Approved";}else if(r.status==="requested"){status.textContent="Request submitted · awaiting BruA1 approval.";button.textContent="Request submitted";}else if(r.status==="not_requested"){status.textContent="Request access using your existing community account.";button.textContent="Request SoundLab Beta Access";button.disabled=false;}else throw Error("Invalid response.");}catch(e){status.textContent="Could not verify your request. Refresh to retry, or email BruA1.";button.disabled=false;}}
 d("soundlab-beta-submit")?.addEventListener("click",()=>memberBetaRequest(true));
 async function loadSoundLabProjects(){
  const pane=d("soundlab-projects"),list=d("soundlab-profile-list"),request=d("soundlab-beta-request"),checking=d("soundlab-beta-check"),message=d("soundlab-beta-check-status"),opts={credentials:"same-origin",cache:"no-store",redirect:"error"};
  request.hidden=true;pane.hidden=true;checking.hidden=false;message.textContent="Checking your SoundLab beta access…";
  try{
   const access=await fetch("/soundlab/",{...opts,method:"HEAD"});
   if(access.status===403){checking.hidden=true;request.hidden=false;await memberBetaRequest();return;}
   if(access.status===401){message.textContent="Your SoundLab sign-in could not be verified. Open SoundLab to sign in again.";return;}
   if(!access.ok){message.textContent="SoundLab access could not be checked right now. Try opening SoundLab or refresh your profile.";return;}
   checking.hidden=true;pane.hidden=false;list.replaceChildren();
   d("soundlab-profile-status").textContent="Your beta access is approved. Loading private projects…";
   try{
    const r=await fetch("/soundlab/api/projects",opts);
    if(!r.ok)throw Error("Projects unavailable");
    const data=await r.json();if(!Array.isArray(data.slots))throw Error("Projects unavailable");
    for(const project of data.slots.filter(x=>x.occupied&&Number.isInteger(x.slot)&&x.slot>=1&&x.slot<=5)){const row=document.createElement("p"),a=document.createElement("a");a.href="/soundlab/?project="+project.slot;a.textContent=String(project.title);row.append(a,document.createTextNode(" · "+(project.size/1048576).toFixed(1)+" MB · "+new Date(project.updated).toLocaleDateString()));list.append(row);}
    d("soundlab-profile-status").textContent=list.childElementCount?list.childElementCount+" private saved projects":"No saved projects yet. Open SoundLab to create one.";
   }catch{d("soundlab-profile-status").textContent="Your beta access is approved. Private projects couldn’t load right now; you can still open SoundLab.";}
  }catch{message.textContent="SoundLab access could not be checked right now. Try opening SoundLab or refresh your profile.";}
 }
 let artistState=null;
 const mediaRoot="/api/listening-room",idPattern=/^[A-Za-z0-9_-]{1,100}$/;
 let artistMedia=null, artistMediaRead=0, mediaBusy=false, photoRevision=0;
 function mediaError(status){return ({401:"Your session expired. Sign in again to continue.",403:"Your account can’t make that change right now.",404:"This file is no longer available.",409:"The change conflicts with an existing file or limit. Reload your profile to check.",413:"That file is too large.",415:"That file format isn’t supported.",422:"Check your track details or file, then try again.",429:"Too many requests. Wait a few minutes before trying again.",503:"Photo and music uploads are unavailable right now."})[status]||"The media request couldn’t finish. Try again.";}
 async function mediaCall(path,{method="GET",body,headers={}}={}){const r=await fetch(mediaRoot+path,{method,credentials:"same-origin",cache:"no-store",redirect:"error",headers:method==="GET"?headers:{"X-BruA1-Action":"1","X-BruA1-Request":"1",...headers},...(body===undefined?{}:{body})});if(!r.ok){let message=mediaError(r.status);if(path==="/me/photo"){try{const x=await r.json();const safe=new Set(["Choose a valid JPEG, PNG, or WebP image.","This file is too large.","Choose a file first.","The first upload pilot has reached its artist limit.","Upload limit reached for today.","This item changed. Try again.","The Listening Room is temporarily unavailable.","Not found."]);if(safe.has(x.error))message=x.error==="Not found."?"Save your artist profile first, then try again.":x.error;}catch{}}const err=Error(message);err.http=r.status;throw err;}return method==="GET"?r.json():null;}
 const artistNode=(tag,msg,cls)=>{const e=document.createElement(tag);if(msg!=null)e.textContent=msg;if(cls)e.className=cls;return e;};
 function syncArtistMediaEditor(){const open=!!artistMedia?.artist&&!d("artist-form").hidden;d("artist-media-editor").hidden=!open;d("artist-add-track").setAttribute("aria-expanded",String(open));}
 function renderArtistMedia(){
  const a=artistMedia?.artist,photo=d("artist-owner-photo"),list=d("artist-owner-track-list"),manage=d("artist-track-management"),empty=d("artist-tracks-empty");const tracks=artistMedia?.tracks||[];
  const add=d("artist-add-track"),count=d("artist-track-count");add.hidden=!a;add.disabled=tracks.length>=3;count.hidden=!a;count.textContent=tracks.length+" of 3 tracks";
  list.replaceChildren();manage.replaceChildren();empty.hidden=tracks.length>0;empty.textContent=artistMedia?(a?"No tracks uploaded yet.":"Save your profile before uploading tracks."):"Photo and music uploads aren’t available here yet.";
  if(a?.hasPhoto&&idPattern.test(a.id||"")){
   const source=mediaRoot+"/artists/"+encodeURIComponent(a.id)+"/photo"+(photoRevision?"?v="+photoRevision:"");
   if(photo.getAttribute("src")!==source){photo.hidden=true;d("artist-owner-initials").hidden=false;photo.src=source;}
  }else{photo.hidden=true;photo.removeAttribute("src");d("artist-owner-initials").hidden=false;}
  d("artist-media-share").checked=artistMedia?.mediaShared===true;
  for(const track of tracks){
   const row=artistNode("article",null,"artist-media-track"),title=artistNode("strong",track.title),summary=artistNode("p",track.genre,"muted");
   const audio=artistNode("audio");audio.controls=true;audio.preload="none";audio.src=mediaRoot+"/tracks/"+encodeURIComponent(track.id)+"/audio";audio.setAttribute("aria-label","Play "+track.title);audio.addEventListener("error",()=>{if(audio.error)summary.textContent="This track couldn’t play. Sign in again or retry later.";});
   row.append(title,summary,audio);list.append(row);
   const control=artistNode("div",null,"artist-media-track"),b=artistNode("button","Remove "+track.title,"artist-button-secondary");b.type="button";
   b.addEventListener("click",async()=>{if(mediaBusy||!window.confirm("Remove this track from your profile?"))return;await changeArtistMedia(b,"Removing track…","Track removed.",()=>mediaCall("/tracks/"+encodeURIComponent(track.id),{method:"DELETE"}));});control.append(b);manage.append(control);
  }
  syncArtistMediaEditor();
 }
 async function loadArtistMedia({quiet=false}={}){
  const read=++artistMediaRead;
  try{
   const x=await mediaCall("/me");
   if(read!==artistMediaRead)return false;
   if(typeof x?.mediaShared!=="boolean"||!Array.isArray(x.tracks)||(!x.artist&&x.tracks.length))throw Error("The media service returned incomplete data.");
   if(x.artist&&(!idPattern.test(x.artist.id||"")||typeof x.artist.hasPhoto!=="boolean"))throw Error("The media service returned incomplete artist data.");
   const tracks=x.tracks.filter(t=>t&&idPattern.test(t.id||"")&&typeof t.title==="string"&&typeof t.genre==="string");
   artistMedia={artist:x.artist||null,tracks,mediaShared:x.mediaShared};
   renderArtistMedia();return Boolean(artistMedia.artist);
  }catch(err){if(read!==artistMediaRead)return false;artistMedia=null;renderArtistMedia();if(!quiet)d("artist-status").textContent=err.message;return false;}
 }
 async function changeArtistMedia(button,progress,success,change){
  if(mediaBusy||!artistMedia?.artist)return;
  const msg=d("artist-media-status");mediaBusy=true;button.disabled=true;d("artist-save").disabled=true;d("artist-cancel").disabled=true;msg.textContent=progress;
  try{
   await change();
   if(await loadArtistMedia({quiet:true})){msg.textContent=success;d("artist-status").textContent=success;}
   else d("artist-status").textContent="Your change was submitted. Reload your profile to confirm it before trying again.";
  }catch(err){msg.textContent=err.message;}
  finally{button.disabled=false;d("artist-save").disabled=false;d("artist-cancel").disabled=false;mediaBusy=false;}
 }
 function artistFile(input,formats,maxMB){
  const f=input.files?.[0];if(!f||!f.size)throw Error("Choose a nonempty file.");
  const ext=f.name.split(".").pop().toLowerCase();const mime=Object.hasOwn(formats,ext)?formats[ext]:null;if(!mime)throw Error("Choose one of the listed file formats.");
  if(f.size>maxMB*1024*1024)throw Error("Choose a file up to "+maxMB+" MB.");
  return {body:f.slice(0,f.size,mime),type:mime};
 }
 // Normalize camera photos to a small, safe, oriented raster image before upload.
 // The server still enforces its existing 3 MB limit and validates image bytes.
 async function profilePhoto(input){
  const file=input.files?.[0];if(!file||!file.size)throw Error("Choose a nonempty photo.");
  if(file.size>25*1024*1024)throw Error("Choose a photo up to 25 MB.");
  const ext=file.name.split(".").pop().toLowerCase(),allowed=/^(jpe?g|png|webp|heic|heif|avif|gif|bmp)$/;
  if(!allowed.test(ext)&&!/^image\/(jpeg|png|webp|heic|heif|avif|gif|bmp)$/.test(file.type))throw Error("Choose a camera photo or a JPEG, PNG, or WebP image.");
  let image,objectUrl;
  try{
   if(typeof createImageBitmap==="function"){try{image=await createImageBitmap(file,{imageOrientation:"from-image"});}catch{}}
   if(!image){objectUrl=URL.createObjectURL(file);image=new Image();await new Promise((resolve,reject)=>{image.onload=resolve;image.onerror=reject;image.src=objectUrl;});}
   const w=image.width||image.naturalWidth,h=image.height||image.naturalHeight;
   if(!Number.isFinite(w)||!Number.isFinite(h)||w<1||h<1)throw Error("Photo could not be read.");
   const scale=Math.min(1,1024/Math.max(w,h)),canvas=document.createElement("canvas");
   canvas.width=Math.max(1,Math.round(w*scale));canvas.height=Math.max(1,Math.round(h*scale));
   const ctx=canvas.getContext("2d");if(!ctx)throw Error("Photo could not be prepared.");
   ctx.fillStyle="#ffffff";ctx.fillRect(0,0,canvas.width,canvas.height);ctx.drawImage(image,0,0,canvas.width,canvas.height);
   let body;
   for(const quality of [0.9,0.75,0.6]){body=await new Promise(resolve=>canvas.toBlob(resolve,"image/jpeg",quality));if(body?.size&&body.type==="image/jpeg"&&body.size<=3*1024*1024)return {body,type:"image/jpeg"};}
   throw Error("Photo could not be prepared.");
  }catch{throw Error("This photo could not be opened. Try saving it as JPEG or PNG, then upload it again.");}
  finally{image?.close?.();if(objectUrl)URL.revokeObjectURL(objectUrl);}
 }
 const audioTypes={mp3:"audio/mpeg",wav:"audio/wav"};
 d("artist-owner-photo").addEventListener("load",()=>{const photo=d("artist-owner-photo");if(!artistMedia?.artist?.hasPhoto)return;photo.hidden=false;d("artist-owner-initials").hidden=true;});
 d("artist-owner-photo").addEventListener("error",()=>{d("artist-owner-photo").hidden=true;d("artist-owner-initials").hidden=false;});
 d("artist-photo-form").addEventListener("submit",async e=>{e.preventDefault();if(!e.target.reportValidity())return;await changeArtistMedia(d("artist-photo-save"),"Uploading photo…","Profile photo uploaded.",async()=>{const file=await profilePhoto(d("artist-photo-file"));await mediaCall("/me/photo",{method:"PUT",body:file.body,headers:{"Content-Type":file.type}});photoRevision=Date.now();e.target.reset();});});
 d("artist-track-form").addEventListener("submit",async e=>{e.preventDefault();if(!e.target.reportValidity())return;await changeArtistMedia(d("artist-track-save"),"Uploading track…","Track uploaded.",async()=>{const name=d("artist-track-title").value.trim(),genre=d("artist-track-genre").value.trim();if(!name||!genre||!d("artist-track-rights").checked)throw Error("Add a title and genre and confirm permission to share.");const file=artistFile(d("artist-track-file"),audioTypes,20);await mediaCall("/tracks",{method:"POST",body:file.body,headers:{"Content-Type":file.type,"X-BruA1-Title":encodeURIComponent(name),"X-BruA1-Genre":encodeURIComponent(genre),"X-BruA1-Rights":"yes"}});e.target.reset();});});
 d("artist-media-sharing-form").addEventListener("submit",async e=>{e.preventDefault();await changeArtistMedia(d("artist-media-sharing-save"),"Saving sharing…","Media sharing saved.",()=>mediaCall("/me/sharing",{method:"PUT",body:JSON.stringify({shared:d("artist-media-share").checked}),headers:{"Content-Type":"application/json"}}));});
 function fillArtistEditor(){const p=artistState?.profile;d("artist-name").value=p?.name??artistState?.defaultName??"";d("artist-genre").value=p?.genre??"";d("artist-bio").value=p?.bio??"";d("artist-sharing").hidden=!config?.publicArtistDirectory;d("artist-visible").checked=!!p?.visible;}
 function setArtistEditor(open,focus=false){const saved=!!artistState?.profile;d("artist-owner-view").hidden=!saved;d("artist-editor").hidden=!open;d("artist-form").hidden=!open;d("artist-edit").hidden=!saved;d("artist-edit").setAttribute("aria-expanded",String(open));d("artist-cancel").hidden=!saved;syncArtistMediaEditor();d("artist-editor-title").textContent=saved?"Edit artist profile":"Set up your artist profile";if(open){fillArtistEditor();if(focus)d("artist-name").focus();}else if(focus&&saved)d("artist-edit").focus();}
 function renderArtist(x,{saved=false}={}){artistState=x;const p=x.profile;d("artist-profile").hidden=false;d("artist-guide").textContent=p?"Update the details on your profile. You can manage directory visibility below when it’s available.":"Save the basics first. Your profile starts private.";if(p){d("artist-owner-initials").textContent=(p.name||"A1").trim().split(/\s+/).slice(0,2).map(w=>Array.from(w)[0]||"").join("").toUpperCase();d("artist-owner-name").textContent=p.name;d("artist-owner-genre").textContent=p.genre;d("artist-owner-bio").textContent=p.bio||"No bio added yet.";d("artist-owner-visibility").textContent=p.visible?"Listed in the public music directory.":"Private profile · only you can see it here.";}setArtistEditor(!p);d("artist-status").textContent=saved?"Artist profile saved.":"";if(saved&&p)d("artist-owner-name").focus({preventScroll:true});}
 d("artist-add-track").addEventListener("click",()=>{if(!artistMedia?.artist||artistMedia.tracks.length>=3||mediaBusy)return;if(d("artist-form").hidden)setArtistEditor(true);d("artist-track-title").focus();});
 d("artist-edit").addEventListener("click",()=>{d("artist-status").textContent="";setArtistEditor(true,true);});
 d("artist-cancel").addEventListener("click",()=>{if(d("artist-save").disabled)return;d("artist-status").textContent="";d("artist-photo-form").reset();d("artist-track-form").reset();d("artist-media-status").textContent="";d("artist-media-share").checked=artistMedia?.mediaShared===true;setArtistEditor(false,true);});
 d("artist-form").addEventListener("submit",async e=>{e.preventDefault();const b=d("artist-save"),c=d("artist-cancel"),s=d("artist-status");if(b.disabled||!e.target.reportValidity())return;b.disabled=true;c.disabled=true;s.textContent="Saving…";try{renderArtist(await call("artist-profile",{name:d("artist-name").value,genre:d("artist-genre").value,bio:d("artist-bio").value,...(config?.publicArtistDirectory?{visible:d("artist-visible").checked}:{})}),{saved:true});await loadArtistMedia({quiet:true});}catch(err){s.textContent=err.message;}finally{b.disabled=false;c.disabled=false;}});
 const orderKey="brua1-stripe-order-v1";
 let libraryBusy=false;
 async function commerce(action,body){if(location.origin!=="https://brua1.com")throw Error("Preview only");const r=await fetch("/api/stripe-product/"+action,{method:"POST",credentials:"same-origin",cache:"no-store",redirect:"error",headers:{"Content-Type":"application/json","X-BruA1-Request":"1"},body:JSON.stringify(body)});if(!r.ok)throw Error("Order service unavailable");return r;}
 async function download(action,order,format){const r=await commerce(action,{id:order.id,...(format?{format}:{})});const type=action==="document"?"text/plain":format==="mp3"?"audio/mpeg":"audio/wav";if(!r.headers.get("Content-Type")?.startsWith(type))throw Error("Unexpected file");const blob=await r.blob();if(!blob.size)throw Error("Empty file");const url=URL.createObjectURL(blob),a=document.createElement("a");a.href=url;a.download="BruA1_"+order.productId+(format?"."+format:"_License.txt");document.body.append(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),10000);}
 async function loadLibrary(){
 if(libraryBusy)return;libraryBusy=true;const list=d("purchase-library"),status=d("library-status");list.replaceChildren();status.textContent="Checking your purchases…";
 try{
 const returned=new URLSearchParams(location.search).get("order");
 if(returned&&/^[a-f0-9-]{36}$/.test(returned)){try{await commerce("verify",{id:returned});}catch{}history.replaceState(null,"",location.pathname);}
 const data=await (await commerce("library",{})).json();if(!Array.isArray(data.orders))throw Error("Invalid orders");
 const pending=JSON.parse(sessionStorage.getItem(orderKey)||"null");
 if(pending&&data.orders.some(o=>o.id===pending.id&&["PAID","REVOKED"].includes(o.status)))sessionStorage.removeItem(orderKey);
 status.textContent=data.orders.length?"Your purchase history. Downloads require current payment verification.":"No purchases yet.";
 for(const o of data.orders){
 if(!/^[a-f0-9-]{36}$/.test(o.id)||!/^BRUA1-INS-\d{4}$/.test(o.productId)||!["basic","premium","unlimited"].includes(o.tier))continue;
 const card=document.createElement("article");card.className="purchase-card";const title=document.createElement("h4");title.textContent=o.title+" · "+o.tier;const detail=document.createElement("p");detail.textContent="$"+((o.total??o.subtotal)/100).toFixed(2)+" USD · "+o.status;const ref=document.createElement("small");ref.textContent="Order "+o.id;card.append(title,detail,ref,document.createElement("br"));
 const button=(label,fn)=>{const b=document.createElement("button");b.type="button";b.textContent=label;b.addEventListener("click",async()=>{b.disabled=true;try{await fn();}catch{status.textContent="Order or download unavailable. Do not pay again if charged. Contact brua1@brua1.com.";}finally{b.disabled=false;}});card.append(b);};
 if(o.status==="PAID"&&o.licenseReady){button("Download license",()=>download("document",o));button("Download MP3",()=>download("audio",o,"mp3"));if(o.tier!=="basic")button("Download WAV",()=>download("audio",o,"wav"));}
 else if(["PENDING","PAID","CREATING"].includes(o.status))button("Verify existing payment",async()=>{await commerce("verify",{id:o.id});await loadLibrary();});
 if(["ACCEPTED","CREATING","PENDING"].includes(o.status))button("Resume checkout",async()=>{const x=await(await commerce("begin",{id:o.id})).json();const u=new URL(x.url);if(x.orderId!==o.id||u.origin!=="https://checkout.stripe.com"||!u.pathname.startsWith("/c/pay/")||u.username||u.password)throw Error("Invalid checkout");location.assign(u.href);});
 list.append(card);
 }
 }catch{status.textContent="Online purchasing is not open yet. You can still browse instrumentals and request licensing.";}finally{libraryBusy=false;}
 }
 d("refresh-library").addEventListener("click",loadLibrary);
 function loadChallenge(){return new Promise((resolve,reject)=>{const s=document.createElement("script");s.src="https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit";s.async=true;s.onload=resolve;s.onerror=reject;document.head.append(s);});}
 document.querySelectorAll("[data-mode]").forEach(b=>b.addEventListener("click",()=>setMode(b.dataset.mode)));
 send.addEventListener("click",async()=>{if(busy||!proof||mode==="login"||linkSignup()||!d("email").reportValidity()||(mode==="link"&&!d("legacy-key").reportValidity()))return;busy=true;ready();status.textContent=linkSignup()?"Requesting a confirmation link…":"Requesting code…";try{await call("email-code",{email:d("email").value,purpose:mode==="signup"?"signup":mode==="link"?"upgrade":"reset",...(linkSignup()?{delivery:"link"}:{}),...(mode==="link"?{accessKey:d("legacy-key").value.trim().toLowerCase()}:{}),challengeToken:proof});status.textContent=linkSignup()?"Check your inbox or spam folder for a confirmation email from BruA1.":"If eligible, check your email for a code. Complete a fresh security check before continuing.";}catch(e){status.textContent=e.message;}finally{busy=false;resetChallenge();}});
 form.addEventListener("submit",async e=>{e.preventDefault();if(busy||!proof||(linkSignup()&&resumeFromMail&&!confirmation)||!form.reportValidity())return;if(mode!=="login"&&d("password").value!==d("confirm-password").value){status.textContent="Passwords do not match.";return;}busy=true;ready();try{if(linkSignup()&&!confirmation){if(config.communitySignupHandoff){await call("start-registration",{email:d("email").value,displayName:d("display-name").value,password:d("password").value,acceptedTerms:d("terms").checked,termsVersion:config.termsVersion,challengeToken:proof});}else await call("email-code",{email:d("email").value,purpose:"signup",delivery:"link",challengeToken:proof});showSignupConfirmation({updateUrl:true});return;}await call(mode==="signup"?"register":mode,{email:d("email").value,password:d("password").value,displayName:d("display-name").value,emailCode:linkSignup()?confirmation:d("email-code").value.trim().toLowerCase(),acceptedTerms:d("terms").checked,termsVersion:config.termsVersion,...(mode==="link"?{accessKey:d("legacy-key").value.trim().toLowerCase()}:{}),challengeToken:proof});await showAccount();}catch(e){status.textContent=linkSignup()&&e.message==="Invalid or expired verification code"?"This confirmation link expired, was used, or doesn’t match this email. Request a fresh link and use the same email.":e.message;}finally{d("password").value="";d("confirm-password").value="";d("legacy-key").value="";busy=false;resetChallenge();}});
 d("logout").addEventListener("click",async()=>{try{await call("logout",{});location.reload();}catch(e){d("dashboard-status").textContent=e.message;}});
 (async()=>{try{config=await call("config");if(config.enabled!==true)throw Error();if(community)setMode(params.has("chat")||params.get("step")==="signin"?"login":"signup");try{if(await showAccount())return;}catch{}if(checkEmailStep){showSignupConfirmation();return;}if(confirmation&&config.communitySignupHandoff){d("availability").textContent="Confirming your email and opening your artist profile…";await pageOpened();try{await call("confirm-registration",{confirmation});if(await showAccount())return;}catch{}}await loadChallenge();widget=window.turnstile.render("#challenge",{sitekey:config.siteKey,action:"customer_auth",callback:t=>{proof=t;if(status.textContent==="Security verification unavailable. Reload and retry.")status.textContent="";ready();},"expired-callback":()=>{proof="";ready();},"error-callback":()=>{proof="";ready();status.textContent="Security verification unavailable. Reload and retry.";}});d("entry").hidden=false;d("availability").textContent=finishing()?"You’re on the last step. Use the same email and complete the form below.":linkSignup()&&resumeFromMail?"Reopen your original BruA1 confirmation email to finish signup.":community&&config.communityEmailLink?"Fill out the form and select Create account. BruA1 will email you a confirmation link.":community?"Create a free account with your email and your own password. No member key or payment needed.":"Create or sign in to your verified account.";}catch{d("availability").textContent=community?"Account signup is temporarily unavailable. Please try again later.":"Customer accounts are not open yet. You can still browse and request quotes.";}})();
})();