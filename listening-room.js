'use strict';
(() => {
const $=id=>document.getElementById(id), view=$('view'), status=$('global-status'), dlg=$('dialog'), audio=$('audio');
const ROOM='/api/listening-room', ACCOUNT='/customer-account', MiB=1024*1024;
const genres=['Hip-hop','Lo-fi hip-hop','R&B','Neo-soul','Electronic','Rock','Jazz','Gospel','Country','Pop','Classical','Other'];
let member=null, authState='checking', routeVersion=0, controller, currentTrack='', accountError='';
const el=(tag,text,cls)=>{const x=document.createElement(tag);if(text!==undefined&&text!==null)x.textContent=text;if(cls)x.className=cls;return x;};
const mount=(node,...children)=>{node.append(...children);return node;};
const link=(label,href,cls)=>{const a=el('a',label,cls);a.href=href;return a;};
const button=(label,fn,cls='quiet')=>{const b=el('button',label,cls);b.type='button';b.addEventListener('click',fn);return b;};
const field=(attrs={})=>Object.assign(el('input'),attrs);
const label=(title,control)=>mount(el('label'),title,control);
const submit=(name)=>{const b=el('button',name,'primary');b.type='submit';return b;};
const notice=(s)=>{status.textContent=s;};
const idPath=(id)=>encodeURIComponent(String(id));
const path=(resource)=>ROOM+resource;
const media=(resource)=>path(resource);
function dlgContent(title,...nodes){const h=el('h2',title);h.id='dialog-heading';$('dialog-content').replaceChildren(h,...nodes);if(!dlg.open)dlg.showModal();}
function head(k,title,sub){return mount(el('div',null,'section-head'),mount(el('div'),el('div',k,'eyebrow'),el('h2',title)),...(sub?[el('span',sub,'muted')]:[]));}
const grid=(arr)=>mount(el('div',null,'cards'),...arr);
const empty=(s)=>el('p',s,'empty');
const signIn=()=>link('Sign in or create an account',ACCOUNT,'primary action-link');
const retry=()=>button('Try again',()=>account());
function describeStatus(http){
 if(http===400||http===422)return 'Check the entered details and file formats.';
 if(http===401)return 'Your session expired. Sign in and try again.';
 if(http===403)return 'Your account cannot make this change right now.';
 if(http===404)return 'That track or profile is no longer available.';
 if(http===409)return 'This change conflicts with an existing profile or track. Refresh and try again.';
 if(http===413)return 'That file is too large. Choose a smaller file.';
 if(http===415)return 'That file format is not supported.';
 if(http===429)return 'Too many requests. Wait a few minutes and try again.';
 if(http===503)return 'The Listening Room is temporarily unavailable. Please try again later.';
 return 'The request didn’t go through. Please try again.';
}
class RequestError extends Error{constructor(http){super(describeStatus(http));this.http=http;}}
async function api(base,resource,opts={}){
 const headers=new Headers(opts.headers);
 if(opts.method&&opts.method!=='GET'){
   headers.set('X-BruA1-Request','1');headers.set('X-BruA1-Action','1');
 }
 const r=await fetch(base+resource,{...opts,headers,credentials:'same-origin',cache:'no-store',redirect:'error'});
 if(!r.ok)throw new RequestError(r.status);
 if(r.status===204)return null;
 if(!r.headers.get('Content-Type')?.toLowerCase().includes('application/json'))throw new Error('Unexpected response. Please try again.');
 return r.json();
}
const get=(resource,signal)=>api(ROOM,resource,{signal});
const change=(resource,method,data)=>api(ROOM,resource,{method,headers:{'Content-Type':'application/json'},body:JSON.stringify(data)});
const raw=(resource,method,f,extra={})=>api(ROOM,resource,{method,headers:{...(f.type?{'Content-Type':f.type}:{}),...extra},body:f});
function stop(){
 currentTrack='';
 audio.pause();
 audio.removeAttribute('src');
 audio.load();
 $('player').hidden=true;
 $('audio-error').hidden=true;
}
async function play(t){
 stop();
 currentTrack=t.id;
 $('playing-title').textContent=t.title;
 $('player').hidden=false;
 const source=media('/tracks/'+idPath(t.id)+'/audio');
 // Setting the source exposes native pause/seek/volume controls without autoplay.
 audio.src=source;
 audio.focus({preventScroll:true});
 notice('Press Play on the track player.');
}
audio.addEventListener('error',()=>{if(!currentTrack)return;const box=$('audio-error');box.hidden=false;box.textContent='Could not play this track. It may have been removed, or you may need to sign in again.';});
$('close-player').addEventListener('click',stop);
const artistURL=(id)=>'#artist/'+idPath(id);
function initials(s){return String(s||'A1').trim().split(/\s+/).slice(0,2).map(w=>Array.from(w)[0]||'').join('').toUpperCase();}
function picture(parent,src,alt){
 const im=el('img');im.loading='lazy';im.decoding='async';im.alt=alt;im.hidden=true;
 im.addEventListener('load',()=>{parent.replaceChildren(im);im.hidden=false;},{once:true});
 im.src=src;parent.append(im);
}
function avatar(a){
 const p=el('div',initials(a.name),'avatar');
 if(a.hasPhoto&&a.id)picture(p,media('/artists/'+idPath(a.id)+'/photo'),a.name+' profile photo');
 return p;
}
function guard(handler){return async e=>{
 try{await handler(e)}catch(error){if(error?.name==='AbortError')return;if(error?.http===401){member=null;authState='anonymous';stop();void render();}notice(error?.message||'That action did not finish. Please try again.');}
};}
function report(t){
 const reasons=el('select');for(const [code,name] of [['rights','I have a rights concern'],['inappropriate','Inappropriate content'],['spam','Spam or misleading upload']]){
   const x=el('option',name);x.value=code;reasons.append(x);
 }
 const send=button('Send report',guard(async ()=>{
   send.disabled=true;try{await change('/tracks/'+idPath(t.id)+'/report','POST',{reason:reasons.value});dlg.close();notice('Report sent to the BruA1 moderation queue.');}finally{send.disabled=false;}
 }),'primary');
 dlgContent('Report '+t.title,el('p','Choose the reason that best matches the issue.','muted'),label('Reason for reporting',reasons),send);
}
function remove(t){
 const removeTrack=button('Remove track',guard(async()=>{
   removeTrack.disabled=true;try{
     const p='/tracks/'+idPath(t.id);
     const r=await fetch(path(p),{method:'DELETE',credentials:'same-origin',cache:'no-store',redirect:'error',headers:{'X-BruA1-Request':'1','X-BruA1-Action':'1'}});
     if(!r.ok)throw new RequestError(r.status);
     if(currentTrack===t.id)stop();
     dlg.close();await render();notice('Track removed.');
   }finally{removeTrack.disabled=false;}
 }),'primary');
 dlgContent('Remove '+t.title+'?',el('p','It will no longer be playable or appear on your profile.'),removeTrack);
}
function mediaInput(title,kinds,max,fn,ok){
 const f=el('form',null,'cover-form small-media'), pick=field({type:'file',accept:kinds.map(x=>'.'+x).join(','),required:true}), save=submit(title);
 f.append(label(title+' ('+kinds.filter(x=>x!=='jpeg').map(x=>x.toUpperCase()).join(', ')+'; up to '+max+' MB)',pick),save);
 f.addEventListener('submit',guard(async e=>{
   e.preventDefault();save.disabled=true;try{
     const file=validFile(pick,kinds,max);await fn(file);await render();notice(ok);
   }finally{save.disabled=false;}
 }));return f;
}
function validFile(input,kinds,max){
 const file=input.files?.[0];if(!file||!file.size)throw Error('Choose a nonempty file.');
 const extension=file.name.split('.').pop().toLowerCase();
 if(!kinds.includes(extension))throw Error('Use one of the listed file formats.');
 if(file.size>max*MiB)throw Error('Choose a file up to '+max+' MB.');
 // The server authenticates the request and validates size and actual file content.
 const mime={jpg:'image/jpeg',jpeg:'image/jpeg',png:'image/png',webp:'image/webp',mp3:'audio/mpeg',wav:'audio/wav'}[extension];
 return file.slice(0,file.size,mime);
}
function trackCard(t,manage=false,artistName=''){
 const card=el('article',null,'card'), art=el('div','A1','art');
 const palette=['#943d77','#2e8277','#a25e3d'];
 art.style.setProperty('--tone',palette[(String(t.id).charCodeAt(0)||0)%palette.length]);
 if(t.hasCover)picture(art,media('/tracks/'+idPath(t.id)+'/cover'),'Cover art for '+t.title);
 const playButton=button('▶ Open player',()=>play(t),'primary');
 playButton.setAttribute('aria-label','Open player for '+t.title);
 card.append(art,el('h3',t.title),link(t.artistName||artistName||'View artist profile',artistURL(t.artistId||member?.id),'artist'),
   mount(el('div',null,'cardrow'),playButton,manage?button('Remove',()=>remove(t),'quiet remove'):button('Report',()=>report(t)),el('span',t.genre,'tag')));
 if(manage)card.append(mediaInput(t.hasCover?'Replace cover art':'Add cover art',['jpg','jpeg','png','webp'],3,file=>raw('/tracks/'+idPath(t.id)+'/cover','PUT',file),'Cover art saved.'));
 return card;
}
function artistCard(a){return mount(el('article',null,'card'),avatar(a),el('h3',a.name),el('p',a.genre,'muted'),...(a.bio?[el('p',a.bio,'muted')]:[]),link('View '+a.name+'’s profile',artistURL(a.id),'artist'));}
function artistPage(a,tracks){
 const info=mount(el('div'),el('div','ARTIST PROFILE','eyebrow'),el('h2',a.name),el('p',a.genre,'muted'));
 view.append(link('Back to artists','#artists','artist'),mount(el('div',null,'profilehead'),avatar(a),info));
 if(a.bio)view.append(el('p',a.bio,'muted'));
 if(a.id===member?.id)view.append(link('Manage my profile','#me','quiet action-link'));
 view.append(head('DISCOGRAPHY','Tracks',tracks.length+' '+(tracks.length===1?'track':'tracks')),tracks.length?grid(tracks.map(t=>trackCard(t,false,a.name))):empty('This artist hasn’t shared any tracks yet.'));
}
function genrePick(value=''){
 const s=el('select');s.required=true;
 const blank=el('option','Choose a genre');blank.value='';blank.disabled=true;s.append(blank);
 for(const name of [...new Set([...(value?[value]:[]),...genres])]){
  const o=el('option',name);o.value=name;s.append(o);
 }s.value=value;return s;
}
function profileForm(a){
 const form=el('form',null,'formbox'), name=field({type:'text',required:true,maxLength:60,value:a?.name||'',autocomplete:'nickname'}),
       genre=genrePick(a?.genre||''),bio=el('textarea'),share=field({type:'checkbox',checked:!!a?.visible}),save=submit('Save artist profile');
 bio.value=a?.bio||'';bio.maxLength=420;bio.rows=4;
 const visibility=label('Show my profile and tracks to signed-in members',share);visibility.className='check';visibility.prepend(share);
 form.append(label('Artist name',name),label('Main genre',genre),label('Short bio',bio),visibility,
   el('p','Your login email is not part of your artist profile. Leave the box unchecked to keep your profile and tracks private.','muted'),save);
 form.addEventListener('submit',guard(async e=>{
  e.preventDefault();save.disabled=true;try{
   if(!name.value.trim())throw Error('Enter an artist name.');
   await change('/me','PUT',{name:name.value.trim(),genre:genre.value,bio:bio.value.trim(),visible:share.checked});await render();notice('Artist profile saved.');
  }finally{save.disabled=false;}
 }));
 return form;
}
function uploadForm(a){
 const f=el('form',null,'formbox'),title=field({required:true,maxLength:75,type:'text',placeholder:'Track title'}),genre=genrePick(a.genre||''),
 clip=field({type:'file',required:true,accept:'.mp3,.wav'}),rights=field({type:'checkbox',required:true}), save=submit('Upload track');
 const ch=label('I own this track or have permission to share it on BruA1.',rights);ch.className='check';ch.prepend(rights);
 f.append(el('p',a.visible?'Your uploaded track can be discovered by signed-in members.': 'Your profile is private. Only you can listen until you make it visible to members.','muted'),
 label('Track title',title),label('Genre',genre),label('Audio file (MP3 or WAV, up to 20 MB)',clip),ch,save);
 f.addEventListener('submit',guard(async e=>{
  e.preventDefault();save.disabled=true;notice('Uploading track…');
  try{
   if(!title.value.trim())throw Error('Enter a track title.');
   if(!rights.checked)throw Error('Confirm you have permission to share this track.');
   await raw('/tracks','POST',validFile(clip,['mp3','wav'],20),{'X-BruA1-Title':encodeURIComponent(title.value.trim()),'X-BruA1-Genre':encodeURIComponent(genre.value),'X-BruA1-Rights':'yes'});
   if(location.hash==='#upload')location.hash='me';
   notice('Track uploaded. You can add cover art from My profile.');
  }finally{save.disabled=false;}
 }));
 return f;
}
function accountNeeded(title){
 return [head('MEMBERS ONLY',title),el('p','Sign in with your BruA1 account to see artist profiles and listen to their tracks.','muted'),signIn()];
}
async function render(){
 controller?.abort();controller=new AbortController();const signal=controller.signal,n=++routeVersion;
 const p=location.hash.slice(1)||'tracks';view.replaceChildren();view.setAttribute('aria-busy','false');
 $('hero').hidden=p!=='tracks';
 for(const name of ['tracks','artists']){const nav=$('nav-'+name);if(p===name)nav.setAttribute('aria-current','page');else nav.removeAttribute('aria-current');}
 $('account-link').href=member?'#me':ACCOUNT;$('account-link').textContent=member?'My profile':'Sign in';
 const ha=$('hero-action');ha.href=member?'#upload':ACCOUNT;ha.textContent=member?'Upload your music':'Sign in or create an account';
 if(authState==='checking'){view.append(head('MUSIC NETWORK','Checking your account…'));return;}
 if(authState==='unavailable'){view.append(head('MUSIC NETWORK','Listening Room unavailable'),el('p',accountError,'empty alert'),retry());return;}
 const names={tracks:'New tracks',artists:'Artists',me:'My profile',upload:'Upload a track'};
 const title=names[p]||'Artist profile';
 if(!member){view.append(...accountNeeded(title));return;}
 view.setAttribute('aria-busy','true');view.append(head('MUSIC NETWORK',title),empty('Loading…'));
 try{
  if(p==='tracks'){
   const data=await get('/feed',signal);if(n!==routeVersion)return;
   const tracks=data.tracks||[];view.replaceChildren(head('DISCOVER','New tracks','Music shared by BruA1 members'),tracks.length?grid(tracks.map(t=>trackCard(t))):empty('No tracks have been shared yet.'));
   if(!tracks.length)view.append(link('Upload your first track','#upload','primary action-link'));
  }else if(p==='artists'){
   const data=await get('/artists',signal);if(n!==routeVersion)return;
   const artists=data.artists||[];view.replaceChildren(head('MEET THE COMMUNITY','Artists'),artists.length?grid(artists.map(artistCard)):empty('No artist profiles are listed yet.'));
  }else if(p==='me'||p==='upload'){
   const data=await get('/me',signal);if(n!==routeVersion)return;
   const a=data.artist,tracks=data.tracks||[];view.replaceChildren(head('YOUR STUDIO',title));
   if(p==='upload'){
     if(a)view.append(uploadForm(a));else view.append(empty('Create your artist profile first, then you can upload a track.'),link('Create artist profile','#me','primary action-link'));
   }else{
     if(a)view.append(mount(el('div',null,'profilehead'),avatar(a),mount(el('div'),el('h2',a.name),el('p',a.visible?'Visible to signed-in members':'Private profile','muted'))));
     view.append(profileForm(a));
     if(a){
        view.append(mount(el('div',null,'formbox recent'),mediaInput(a.hasPhoto?'Replace profile photo':'Add profile photo',['jpg','jpeg','png','webp'],3,file=>raw('/me/photo','PUT',file),'Profile photo saved.')));
        view.append(head('YOUR LIBRARY','Your tracks',tracks.length+' of 3 tracks'),tracks.length?grid(tracks.map(t=>trackCard(t,true,a.name))):empty('You haven’t uploaded a track yet.'));
        view.append(mount(el('div',null,'actions'),link('Upload track','#upload','primary action-link')));
     }
   }
  }else if(p.startsWith('artist/')&&p.length>7){
   let id;try{id=decodeURIComponent(p.slice(7));}catch{throw new RequestError(404);}
   if(!/^[A-Za-z0-9_-]{1,100}$/.test(id))throw new RequestError(404);
   const data=await get('/artists/'+idPath(id),signal);if(n!==routeVersion)return;
   view.replaceChildren();artistPage(data.artist,data.tracks||[]);
  }else{location.hash='tracks';}
 }catch(error){
  if(n!==routeVersion||error?.name==='AbortError')return;
  if(error?.http===401){authState='anonymous';member=null;stop();view.replaceChildren(...accountNeeded(title));return;}
  view.replaceChildren(head('MUSIC NETWORK',title),el('p',error?.message||'Could not load this page.','empty alert'),button('Try again',()=>render()));
 }finally{if(n===routeVersion)view.setAttribute('aria-busy','false');}
}
async function account(){
 authState='checking';void render();
 try{const result=await api('/api/customer','/me');if(!result?.customer?.id)throw Error('Account response was incomplete. Please try again.');member=result.customer;authState='authenticated';}
 catch(error){member=null;if(error?.http===401){authState='anonymous';}else{authState='unavailable';accountError=error?.message||'Could not verify your account. Please try again.';}}
 await render();
}
window.addEventListener('hashchange',()=>{if(dlg.open)dlg.close();window.scrollTo(0,0);void render();});
void account();
})();

