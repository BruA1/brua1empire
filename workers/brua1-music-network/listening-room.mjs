import {sessionFrom} from "./customer-route.mjs";
import {scopedHash} from "./password-auth.mjs";

const ORIGIN="https://brua1.com", BASE="/api/listening-room";
const ID=/^[A-Za-z0-9-]{1,80}$/, TRID=/^[a-f0-9-]{36}$/;
const MEMBER_AUDIO_LIMIT=3, MAX_AUDIO=20*1024*1024, MAX_IMG=3*1024*1024, PILOT_LIMIT=10;
const Q=(db,sql,...args)=>db.prepare(sql).bind(...args);
const get=(db,sql,...args)=>Q(db,sql,...args).first();
const list=async(db,sql,...args)=>(await Q(db,sql,...args).all()).results;
const run=(db,sql,...args)=>Q(db,sql,...args).run();
const changed=r=>r?.meta?.changes===1;
const base={"Cache-Control":"private, no-store","X-Content-Type-Options":"nosniff","Referrer-Policy":"no-referrer","Cross-Origin-Resource-Policy":"same-origin","Content-Security-Policy":"default-src 'none'; sandbox"};
const response=(status,obj)=>Response.json(obj,{status,headers:base});
class Input extends Error{constructor(status,message){super(message);this.status=status;}}
const requireInput=(val,status,message)=>{if(!val)throw new Input(status,message);};
const text=(v,max,allowEmpty=false)=>{
 requireInput(typeof v==="string"&&v.length<=max,422,"Enter valid text.");
 const s=v.trim().normalize("NFC");requireInput((allowEmpty||s.length>0)&&s.length<=max&&!/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/u.test(s),422,"Enter valid text.");return s;
};
const header=(r,k,max)=>{try{return text(decodeURIComponent(r.headers.get(k)||""),max)}catch{throw new Input(422,"Track details are missing or invalid.");}};
async function bytes(req,max){
 const stated=Number(req.headers.get("Content-Length")||0);
 requireInput(Number.isFinite(stated)&&stated>=0&&stated<=max,413,"This file is too large.");
 const read=req.body?.getReader();requireInput(read,422,"Choose a file first.");
 const parts=[];let total=0;
 for(;;){const {done,value}=await read.read();if(done)break;total+=value.length;if(total>max){await read.cancel();throw new Input(413,"This file is too large.");}parts.push(value);}
 const out=new Uint8Array(total);let offset=0;for(const part of parts){out.set(part,offset);offset+=part.length;}return out;
}
async function json(req){
 requireInput(req.headers.get("Content-Type")?.split(";")[0].trim()==="application/json",415,"JSON required.");
 try{const data=JSON.parse(new TextDecoder("utf-8",{fatal:true}).decode(await bytes(req,4096)));requireInput(data&&typeof data==="object"&&!Array.isArray(data),422,"Invalid details.");return data;}catch(e){if(e instanceof Input)throw e;throw new Input(422,"Invalid details.");}
}
function signature(b,at,str){return [...str].every((c,j)=>b[at+j]===c.charCodeAt(0));}
export function mediaType(b,kind){
 if(kind==="image"){
  if(b.length>=57&&b[0]===137&&signature(b,1,"PNG")&&signature(b,12,"IHDR")&&signature(b,b.length-8,"IEND")){const d=new DataView(b.buffer,b.byteOffset,b.byteLength),x=d.getUint32(16),y=d.getUint32(20);if(x>0&&y>0&&x<=4096&&y<=4096)return "image/png";}
  if(b.length>=12&&b[0]===255&&b[1]===216&&b[2]===255&&b.at(-2)===255&&b.at(-1)===217)return "image/jpeg";
  if(b.length>=20&&signature(b,0,"RIFF")&&signature(b,8,"WEBP")&&["VP8 ","VP8L","VP8X"].some(s=>signature(b,12,s)))return "image/webp";
 }
 if(kind==="audio"){
  if(b.length>=44&&signature(b,0,"RIFF")&&signature(b,8,"WAVE")){
   const d=new DataView(b.buffer,b.byteOffset,b.byteLength);
   const end=d.getUint32(4,true)+8;let fmt=false,audio=false,i=12;
   if(end===b.length)for(;i+8<=end;){
    const n=d.getUint32(i+4,true),next=i+8+n+(n%2);if(next>end)break;
    if(signature(b,i,"fmt ")&&n>=16){const type=d.getUint16(i+8,true),ch=d.getUint16(i+10,true),hz=d.getUint32(i+12,true);fmt=(type===1||type===3||type===65534)&&ch>=1&&ch<=8&&hz>=8000&&hz<=384000;}
    if(signature(b,i,"data")&&n>0)audio=true;
    i=next;
   }
   if(fmt&&audio&&i===end)return "audio/wav";
  }
  if(b.length>=128){
   const start=signature(b,0,"ID3")&&b.slice(6,10).every(x=>x<128)?10+(((b[6]*128+b[7])*128+b[8])*128+b[9])+((b[5]&16)?10:0):0;
   const hasFrame=start+4<b.length&&b[start]===255&&(b[start+1]&224)===224&&(b[start+1]&24)!==8&&(b[start+1]&6)!==0&&(b[start+2]&240)!==0&&(b[start+2]&240)!==240&&(b[start+2]&12)!==12;
   if(hasFrame)return "audio/mpeg";
  }
 }
 throw new Input(415,kind==="image"?"Choose a valid JPEG, PNG, or WebP image.":"Choose a valid MP3 or WAV file.");
}
const artist=r=>({id:r.member_id,name:r.name,genre:r.genre,bio:r.bio,visible:!!r.visible,hasPhoto:!!r.photo_key});
const track=r=>({id:r.id,title:r.title,genre:r.genre,artistId:r.member_id,artistName:r.name,hasCover:!!r.cover_key});
const age=()=>Math.floor(Date.now()/1000);
function ownerOrVisible(){return "(a.member_id=? OR (a.visible=1 AND EXISTS(SELECT 1 FROM listening_media_preferences f WHERE f.member_id=a.member_id AND f.shared=1) AND NOT EXISTS(SELECT 1 FROM listening_profile_holds h WHERE h.member_id=a.member_id) AND NOT EXISTS (SELECT 1 FROM network_blocks b WHERE (b.blocker_id=? AND b.blocked_id=a.member_id) OR (b.blocker_id=a.member_id AND b.blocked_id=?))))";}
async function session(req,db,now){
 const token=sessionFrom(req);
 if(!token)return null;
 return get(db,"SELECT m.id FROM network_sessions s JOIN network_members m ON m.id=s.member_id JOIN network_password_accounts p ON p.member_id=m.id WHERE s.token_hash=? AND s.revoked_at IS NULL AND s.expires_at>? AND m.status='ACTIVE' AND p.verified_at>0",scopedHash(token,"customer"),now);
}
async function artistForVisit(db,id,who){return get(db,"SELECT a.* FROM listening_artists a JOIN network_members m ON m.id=a.member_id WHERE a.member_id=? AND m.status='ACTIVE' AND "+ownerOrVisible(),id,who,who,who);}
async function trackForVisit(db,id,who){
 return get(db,"SELECT t.*,a.name FROM listening_tracks t JOIN listening_artists a ON a.member_id=t.member_id JOIN network_members m ON m.id=a.member_id WHERE t.id=? AND t.state='ready' AND m.status='ACTIVE' AND "+ownerOrVisible(),id,who,who,who);
}
async function reserveUpload(db,id,now){
 await run(db,"INSERT OR IGNORE INTO listening_media_preferences(member_id,shared) SELECT ?,0 WHERE (SELECT COUNT(*) FROM listening_media_preferences)<?",id,PILOT_LIMIT);
 requireInput(await get(db,"SELECT shared FROM listening_media_preferences WHERE member_id=?",id),409,"The first upload pilot has reached its artist limit.");
 const r=await run(db,"INSERT INTO listening_upload_events(id,member_id,created) SELECT ?,?,? WHERE (SELECT COUNT(*) FROM listening_upload_events WHERE member_id=? AND created>?)<8 AND (SELECT COUNT(*) FROM listening_upload_events WHERE created>?)<80",crypto.randomUUID(),id,now,id,now-86400,now-86400);
 requireInput(changed(r),429,"Upload limit reached for today.");
}
export function rangeFor(h,size){
 if(!h)return null;
 const m=/^bytes=(\d*)-(\d*)$/.exec(h);if(!m||(!m[1]&&!m[2]))throw new Input(416,"Range not available.");
 const start=m[1]?Number(m[1]):Math.max(0,size-Number(m[2]));
 const end=m[1]&&m[2]?Math.min(size-1,Number(m[2])):size-1;
 if(!Number.isSafeInteger(start)||!Number.isSafeInteger(end)||start<0||start>=size||end<start)throw new Input(416,"Range not available.");
 return {offset:start,length:end-start+1,end};
}
async function serve(req,bucket,key,type,size,canRange){
 let range=null;
 try{if(canRange)range=rangeFor(req.headers.get("Range"),size);}catch(e){if(e.status===416)return new Response(null,{status:416,headers:{...base,"Content-Range":"bytes */"+size}});throw e;}
 const headers={...base,"Content-Type":type,"Content-Length":String(range?.length??size),"Content-Disposition":"inline",...(canRange?{"Accept-Ranges":"bytes"}:{})};
 if(range)headers["Content-Range"]="bytes "+range.offset+"-"+range.end+"/"+size;
 if(req.method==="HEAD"){
  if(!await bucket.head(key))return response(404,{error:"Media unavailable."});
  return new Response(null,{status:range?206:200,headers});
 }
 const object=await bucket.get(key,range?{range:{offset:range.offset,length:range.length}}:undefined);
 if(!object)return response(404,{error:"Media unavailable."});
 return new Response(object.body,{status:range?206:200,headers});
}
async function imageUpload(req,db,bucket,who,trackId,now){
 const old=trackId?await get(db,"SELECT member_id,cover_key FROM listening_tracks WHERE id=? AND state='ready'",trackId):await get(db,"SELECT member_id,photo_key FROM listening_artists WHERE member_id=?",who);
 requireInput(old?.member_id===who,404,"Not found.");
 await reserveUpload(db,who,now);
 const data=await bytes(req,MAX_IMG),type=mediaType(data,"image");
 const key=(trackId?"cover/":"avatar/")+crypto.randomUUID();
 await bucket.put(key,data,{httpMetadata:{contentType:type}});
 try{
  const update=trackId?await run(db,"UPDATE listening_tracks SET cover_key=?,cover_type=?,cover_size=? WHERE id=? AND member_id=? AND state='ready' AND cover_key IS ?",key,type,data.length,trackId,who,old.cover_key):await run(db,"UPDATE listening_artists SET photo_key=?,photo_type=?,photo_size=? WHERE member_id=? AND photo_key IS ?",key,type,data.length,who,old.photo_key);
  requireInput(changed(update),409,"This item changed. Try again.");
 }catch(e){await bucket.delete(key).catch(()=>{});throw e;}
 const prior=old.cover_key||old.photo_key;
 if(prior)await bucket.delete(prior).catch(()=>{});
 return response(200,{saved:true});
}
export function listeningPath(req){let url=new URL(req.url);return url.pathname===BASE||url.pathname.startsWith(BASE+"/");}
export async function listeningRoute(req,env,{now=age(),authenticate=session}={}){
 try{
  const url=new URL(req.url),method=req.method,p=url.pathname.slice(BASE.length),db=env.NETWORK_DB,bucket=env.LISTENING_MEDIA;
  if(url.origin!==ORIGIN||!listeningPath(req))return response(404,{error:"Not found."});
  if(env.LISTENING_ROOM_ENABLED!=="true"||!db||!bucket)return response(503,{error:"The Listening Room isn’t open yet."});
  const read=method==="GET"||method==="HEAD";
  if(!read&&(req.headers.get("Origin")!==ORIGIN||req.headers.get("Sec-Fetch-Site")==="cross-site"||req.headers.get("X-BruA1-Action")!=="1"))return response(403,{error:"Open this page on BruA1.com to continue."});
  const person=await authenticate(req,db,now);requireInput(person,401,"Sign in to the Listening Room.");
  const who=person.id,moderate=!!env.LISTENING_MODERATOR_ID&&who===env.LISTENING_MODERATOR_ID;
  if(p.startsWith("/moderation/")){
   requireInput(moderate,404,"Not found.");
   if(p==="/moderation/reports"&&method==="GET"){
    const rows=await list(db,"SELECT t.id,t.title,t.state,r.reason,r.created FROM listening_reports r JOIN listening_tracks t ON t.id=r.track_id WHERE r.resolved_at IS NULL ORDER BY r.created LIMIT 100");return response(200,{reports:rows});
   }
   const m=new RegExp("^/moderation/tracks/([a-f0-9-]{36})$").exec(p);
   if(m&&method==="POST"){
    const x=await json(req);requireInput(["hide","dismiss"].includes(x.action),422,"Choose hide or dismiss.");
    if(x.action==="hide")await run(db,"UPDATE listening_tracks SET state=\'hidden\' WHERE id=? AND state=\'ready\'",m[1]);
    await run(db,"UPDATE listening_reports SET resolved_at=? WHERE track_id=? AND resolved_at IS NULL",now,m[1]);return response(200,{resolved:true});
   }
   return response(404,{error:"Not found."});
  }
  if(p==="/me/sharing"&&method==="PUT"){
   const x=await json(req);requireInput(typeof x.shared==="boolean",422,"Choose who can see your photo and tracks.");
   const a=await get(db,"SELECT visible FROM listening_artists WHERE member_id=?",who);requireInput(a,409,"Save your artist profile first.");
   if(x.shared)requireInput(a.visible===1,409,"Opt in to the artist directory before sharing your photo or tracks.");
   const z=await run(db,"UPDATE listening_media_preferences SET shared=? WHERE member_id=?",x.shared?1:0,who);
   requireInput(changed(z)||!x.shared,409,"Upload a photo or track before sharing.");return response(200,{mediaShared:x.shared});
  }
  if(p==="/me"&&method==="GET"){
   const a=await artistForVisit(db,who,who);
   const tracks=a?await list(db,"SELECT t.*,a.name FROM listening_tracks t JOIN listening_artists a ON a.member_id=t.member_id WHERE t.member_id=? AND t.state='ready' ORDER BY t.created DESC",who):[];
   const media=a?await get(db,"SELECT shared FROM listening_media_preferences WHERE member_id=?",who):null;
   return response(200,{artist:a?artist(a):null,tracks:tracks.map(track),mediaShared:media?.shared===1,canModerate:moderate});
  }
  if(p==="/me"&&method==="PUT"){
   const x=await json(req);requireInput(typeof x.visible==="boolean",422,"Choose who can see your artist profile.");
   const n=text(x.name,60),g=text(x.genre,40),b=text(x.bio,500,true),v=x.visible?1:0;
   const saved=await run(db,"INSERT INTO listening_artists(member_id,name,genre,bio,visible) SELECT ?,?,?,?,? WHERE EXISTS (SELECT 1 FROM listening_artists WHERE member_id=?) OR (SELECT COUNT(*) FROM listening_artists)<? ON CONFLICT(member_id) DO UPDATE SET name=excluded.name,genre=excluded.genre,bio=excluded.bio,visible=excluded.visible",who,n,g,b,v,who,PILOT_LIMIT);
   requireInput(changed(saved),409,"The first Listening Room pilot is full.");
   return response(200,{artist:artist(await artistForVisit(db,who,who))});
  }
  if(p==="/me/photo"&&method==="PUT")return await imageUpload(req,db,bucket,who,null,now);
  if(p==="/artists"&&method==="GET"){
   const rows=await list(db,"SELECT a.* FROM listening_artists a JOIN network_members m ON m.id=a.member_id WHERE a.visible=1 AND EXISTS(SELECT 1 FROM listening_media_preferences f WHERE f.member_id=a.member_id AND f.shared=1) AND NOT EXISTS(SELECT 1 FROM listening_profile_holds h WHERE h.member_id=a.member_id) AND m.status='ACTIVE' AND "+ownerOrVisible()+" ORDER BY a.name COLLATE NOCASE LIMIT 50",who,who,who);
   return response(200,{artists:rows.map(artist)});
  }
  if(p==="/feed"&&method==="GET"){
   const rows=await list(db,"SELECT t.*,a.name FROM listening_tracks t JOIN listening_artists a ON a.member_id=t.member_id JOIN network_members m ON m.id=a.member_id WHERE t.state='ready' AND a.visible=1 AND EXISTS(SELECT 1 FROM listening_media_preferences f WHERE f.member_id=a.member_id AND f.shared=1) AND NOT EXISTS(SELECT 1 FROM listening_profile_holds h WHERE h.member_id=a.member_id) AND m.status='ACTIVE' AND "+ownerOrVisible()+" ORDER BY t.created DESC LIMIT 50",who,who,who);
   return response(200,{tracks:rows.map(track)});
  }
  const am=/^\/artists\/([^/]+)(\/photo)?$/.exec(p);
  if(am&&ID.test(am[1])&&read){
   const a=await artistForVisit(db,am[1],who);requireInput(a,404,"Artist unavailable.");
   if(am[2]){requireInput(a.photo_key,404,"Photo unavailable.");return await serve(req,bucket,a.photo_key,a.photo_type,a.photo_size,false);}
   if(method==="GET"){
    const ts=await list(db,"SELECT t.*,a.name FROM listening_tracks t JOIN listening_artists a ON a.member_id=t.member_id WHERE t.member_id=? AND t.state='ready' ORDER BY t.created DESC LIMIT 12",a.member_id);
    return response(200,{artist:artist(a),tracks:ts.map(track)});
   }
  }
  if(p==="/tracks"&&method==="POST"){
   requireInput(req.headers.get("X-BruA1-Rights")==="yes",422,"Confirm you have rights to share this track.");
   requireInput(await artistForVisit(db,who,who),409,"Create an artist profile first.");
   const title=header(req,"X-BruA1-Title",75),genre=header(req,"X-BruA1-Genre",40),id=crypto.randomUUID(),key="audio/"+id;
   await reserveUpload(db,who,now);
   const data=await bytes(req,MAX_AUDIO),type=mediaType(data,"audio");
   const held=await run(db,"INSERT INTO listening_tracks(id,member_id,title,genre,audio_type,audio_size,state,created) SELECT ?,?,?,?,?,?,'pending',? WHERE (SELECT COUNT(*) FROM listening_tracks WHERE member_id=?)<?",id,who,title,genre,type,data.length,now,who,MEMBER_AUDIO_LIMIT);
   requireInput(changed(held),409,"You can add up to three tracks.");
   try{await bucket.put(key,data,{httpMetadata:{contentType:type}}); const ok=await run(db,"UPDATE listening_tracks SET state='ready' WHERE id=? AND state='pending'",id);requireInput(changed(ok),409,"Could not confirm the new track.");}
   catch(e){await bucket.delete(key).catch(()=>{});await run(db,"DELETE FROM listening_tracks WHERE id=? AND state='pending'",id).catch(()=>{});throw e;}
   return response(201,{id,track:track(await trackForVisit(db,id,who))});
  }
  const tr=/^\/tracks\/([^/]+)(?:\/(audio|cover|report))?$/.exec(p);
  if(tr&&TRID.test(tr[1])){
   const [,id,part]=tr;
   if(method==="PUT"&&part==="cover")return await imageUpload(req,db,bucket,who,id,now);
   if(read&&(part==="audio"||part==="cover")){
    const t=await trackForVisit(db,id,who);requireInput(t,404,"Track unavailable.");
    if(part==="audio")return await serve(req,bucket,"audio/"+id,t.audio_type,t.audio_size,true);
    requireInput(t.cover_key,404,"Cover unavailable.");return await serve(req,bucket,t.cover_key,t.cover_type,t.cover_size,false);
   }
   if(method==="DELETE"&&!part){
    const t=await get(db,"SELECT id,cover_key FROM listening_tracks WHERE id=? AND member_id=? AND state IN('ready','hidden')",id,who);requireInput(t,404,"Track unavailable.");
    await run(db,"UPDATE listening_tracks SET state='hidden' WHERE id=? AND member_id=?",id,who);
    await bucket.delete(t.cover_key?["audio/"+id,t.cover_key]:"audio/"+id);
    await run(db,"DELETE FROM listening_tracks WHERE id=? AND member_id=? AND state='hidden'",id,who);
    return response(200,{removed:true});
   }
   if(method==="POST"&&part==="report"){
    const report=await json(req),t=await trackForVisit(db,id,who);
    requireInput(t&&t.member_id!==who,404,"Track unavailable.");
    requireInput(["rights","inappropriate","spam"].includes(report.reason),422,"Choose a report reason.");
    await run(db,"INSERT OR IGNORE INTO listening_reports(track_id,reporter_id,reason,created) SELECT ?,?,?,? WHERE (SELECT COUNT(*) FROM listening_reports WHERE reporter_id=? AND created>?)<8",id,who,report.reason,now,who,now-86400);
    requireInput(await get(db,"SELECT track_id FROM listening_reports WHERE track_id=? AND reporter_id=?",id,who),429,"Report limit reached for today.");
    return response(200,{received:true});
   }
  }
  return response(404,{error:"Not found."});
 }catch(e){if(e instanceof Input)return response(e.status,{error:e.message});return response(503,{error:"The Listening Room is temporarily unavailable."});}
}
