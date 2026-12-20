'use strict';
(() => {
const API='/api/listening-room', ACCOUNT='/customer-account?view=community';
const artistId=/^[A-Za-z0-9-]{1,80}$/, trackId=/^[a-f0-9-]{36}$/;
const $=id=>document.getElementById(id), view=$('view'), notice=$('global-status'), player=$('player'), audio=$('audio'), dialog=$('dialog');
let controller, turn=0, playing=null;
const text=(tag,value,cls)=>{const e=document.createElement(tag);if(value!=null)e.textContent=value;if(cls)e.className=cls;return e;};
const mount=(el,...nodes)=>{el.append(...nodes);return el;};
const btn=(name,fn,cls='quiet')=>{const b=text('button',name,cls);b.type='button';b.addEventListener('click',fn);return b;};
const link=(name,url,cls)=>{const n=text('a',name,cls);n.href=url;return n;};
const pathId=(id)=>encodeURIComponent(id);
const hasText=(x)=>typeof x==='string';
const validArtist=(a)=>Boolean(a&&artistId.test(a.id||'')&&hasText(a.name)&&hasText(a.genre)&&hasText(a.bio));
const validTrack=(t)=>Boolean(t&&trackId.test(t.id||'')&&artistId.test(t.artistId||'')&&hasText(t.title)&&hasText(t.genre)&&hasText(t.artistName));
function readList(data,name,valid){
 if(!Array.isArray(data?.[name]))throw Error('The Listening Room returned an incomplete response.');
 return data[name].filter(valid);
}
class ServiceError extends Error{
 constructor(status){super(({401:'Sign in to the BruA1 Music Network to listen.',403:'This action isn’t available for your account.',404:'This artist or track is no longer available.',429:'Too many requests. Try again in a moment.',503:'The Listening Room isn’t open yet. Please check back later.'})[status]||'Couldn’t load the Listening Room. Please try again.');this.status=status;}
}
async function api(resource,{signal,report}={}){
 const response=await fetch(API+resource,{method:report?'POST':'GET',credentials:'same-origin',cache:'no-store',redirect:'error',signal,
  ...(report?{headers:{'Content-Type':'application/json','X-BruA1-Action':'1','X-BruA1-Request':'1'},body:JSON.stringify({reason:report})}:{})});
 if(!response.ok)throw new ServiceError(response.status);
 if(!response.headers.get('Content-Type')?.includes('application/json'))throw Error('The Listening Room returned an incomplete response.');
 return response.json();
}
function head(key,title){
 const h=text('h2',title);h.tabIndex=-1;
 return mount(text('div',null,'section-head'),mount(text('div'),text('div',key,'eyebrow'),h));
}
function stop(){
 audio.pause();audio.removeAttribute('src');audio.load();playing=null;player.hidden=true;$('audio-error').hidden=true;
}
function play(track){
 if(playing!==track.id){stop();audio.src=API+'/tracks/'+pathId(track.id)+'/audio';playing=track.id;}
 $('playing-title').textContent=track.title;
 player.hidden=false;audio.focus({preventScroll:true});notice.textContent='Press Play on the track player.';
}
function showAudioError(){
 if(!playing)return;$('audio-error').hidden=false;$('audio-error').textContent='This recording couldn’t play. It may have been removed, or you may need to sign in again.';
}
$('close-player').addEventListener('click',stop);audio.addEventListener('error',showAudioError);
function image(holder,url,alt){
 const im=text('img');im.hidden=true;im.alt=alt;im.loading='lazy';im.decoding='async';
 im.addEventListener('load',()=>{holder.replaceChildren(im);im.hidden=false;},{once:true});
 im.addEventListener('error',()=>im.remove(),{once:true});
 im.src=API+url;holder.append(im);
}
function avatar(a){
 const initials=a.name.trim().split(/\s+/).slice(0,2).map(w=>Array.from(w)[0]||'').join('').toUpperCase();
 const box=text('div',initials||'A1','avatar');
 if(a.hasPhoto===true)image(box,'/artists/'+pathId(a.id)+'/photo','');
 return box;
}
function reportDialog(track){
 const header=text('h2','Report '+track.title);header.id='dialog-heading';
 const reason=text('select');reason.id='report-reason';
 for(const [value,name] of [['rights','Rights concern'],['inappropriate','Inappropriate content'],['spam','Spam or misleading content']]){
  const option=text('option',name);option.value=value;reason.append(option);
 }
 const label=text('label','Why are you reporting this track?');label.htmlFor='report-reason';
 const status=text('p');status.id='report-status';status.setAttribute('role','status');
 const send=btn('Send report',async()=>{
   if(send.disabled)return;
   send.disabled=true;status.textContent='Sending report…';
   try{
    const result=await api('/tracks/'+pathId(track.id)+'/report',{report:reason.value||'rights'});
    if(result.received!==true)throw Error('Could not confirm receipt. Please try again.');
    if(dialog.open)dialog.close();notice.textContent='Report sent to BruA1.';
   }catch(error){status.textContent=error.message;}finally{send.disabled=false;}
 },'primary');
 $('dialog-content').replaceChildren(header,label,reason,mount(text('div',null,'actions'),send),status);
 dialog.showModal();reason.focus();
}
function nameLink(name,id){return btn(name,()=>show('artist',id,{focus:true}),'artist artist-button');}
function trackCard(t){
 const art=text('div','A1','art');const colors=['#943d77','#2e8277','#a25e3d'];art.style.setProperty('--tone',colors[t.id.charCodeAt(0)%colors.length]);
 if(t.hasCover===true)image(art,'/tracks/'+pathId(t.id)+'/cover','');
 const playable=btn('▶ Open player',()=>play(t),'primary');playable.setAttribute('aria-label','Open player for '+t.title);
 return mount(text('article',null,'card'),art,text('h3',t.title),nameLink(t.artistName,t.artistId),
  mount(text('div',null,'cardrow'),playable,btn('Report',()=>reportDialog(t)),text('span',t.genre,'tag')));
}
function artistCard(a){
 const card=mount(text('article',null,'card'),avatar(a),text('h3',a.name),text('p',a.genre,'muted'));
 return mount(card,...(a.bio?[text('p',a.bio,'muted')]:[]),nameLink('View '+a.name+'’s profile',a.id));
}
function artistsList(artists){
 const control=text('input');control.type='search';control.placeholder='Artist name or genre';control.maxLength=80;
 const filter=mount(text('div',null,'member-find'),mount(text('label','Find an artist'),control));
 const results=text('div',null,'cards'),empty=text('p','No artists match that search.','muted');empty.hidden=true;
 function update(){
  const q=control.value.trim().toLocaleLowerCase();
  const matching=q?artists.filter(a=>(a.name+' '+a.genre).toLocaleLowerCase().includes(q)):artists;
  results.replaceChildren(...matching.map(artistCard));empty.hidden=matching.length!==0;
 }
 control.addEventListener('input',update);update();
 return [filter,results,empty];
}
async function show(screen,id,{focus=false}={}){
 controller?.abort();controller=new AbortController();const signal=controller.signal, request=++turn;
 const title=screen==='tracks'?'New tracks':screen==='artists'?'Artists':'Artist profile';
 notice.textContent='';
 $('hero').hidden=screen!=='tracks';
 $('nav-tracks').setAttribute('aria-pressed',String(screen==='tracks'));$('nav-artists').setAttribute('aria-pressed',String(screen==='artists'||screen==='artist'));
 view.setAttribute('aria-busy','true');view.replaceChildren(head('MUSIC NETWORK',title),text('p','Loading…','muted'));
 try{
   const data=await api(screen==='tracks'?'/feed':screen==='artists'?'/artists':'/artists/'+pathId(id),{signal});
   if(request!==turn)return;
   $('hero-action').textContent='Manage my artist profile';
   let nodes;
   if(screen==='tracks'){
     const tracks=readList(data,'tracks',validTrack);
     nodes=[head('DISCOVER',title),...(tracks.length?[mount(text('div',null,'cards'),...tracks.map(trackCard))]:[text('p','No members have shared tracks yet.','muted')])];
   }else if(screen==='artists'){
     const artists=readList(data,'artists',validArtist);
     nodes=[head('MEET THE COMMUNITY',title),...(artists.length?artistsList(artists):[text('p','No artists have shared profiles yet.','muted')])];
   }else{
     const a=data.artist;if(!validArtist(a))throw new ServiceError(404);
     const tracks=readList(data,'tracks',validTrack),artistHeading=text('h2',a.name);artistHeading.tabIndex=-1;
     nodes=[btn('Back to artists',()=>show('artists',null,{focus:true}),'quiet'),
       mount(text('div',null,'profilehead'),avatar(a),mount(text('div'),text('p','BRUA1 ARTIST','eyebrow'),artistHeading,text('p',a.genre,'muted'))),
       ...(a.bio?[text('p',a.bio,'muted')]:[]),head('DISCOGRAPHY','Tracks'),
       tracks.length?mount(text('div',null,'cards'),...tracks.map(trackCard)):text('p','This artist hasn’t shared any tracks yet.','muted')];
   }
   view.replaceChildren(...nodes);if(focus)view.querySelector('h2')?.focus();
 }catch(error){
   if(request!==turn||error?.name==='AbortError')return;
   const signedOut=error.status===401;const login=link('Sign in or create an account',ACCOUNT,'primary action-link');
   if(signedOut||error.status===503)stop();
   if(signedOut)$('hero-action').textContent='Sign in or create an account';
   const retry=btn('Try again',()=>show(screen,id,{focus:true}));
   view.replaceChildren(head('MUSIC NETWORK',title),mount(text('div',null,'list-error'),text('p',error.message||'Could not load this page.'),signedOut?login:screen==='artist'&&error.status===404?btn('See all artists',()=>show('artists',null,{focus:true})):retry));
   if(focus)view.querySelector('h2')?.focus();
 }finally{if(request===turn)view.setAttribute('aria-busy','false');}
}
$('nav-tracks').addEventListener('click',()=>show('tracks',null,{focus:true}));
$('nav-artists').addEventListener('click',()=>show('artists',null,{focus:true}));
void show('tracks');
})();
