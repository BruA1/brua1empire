import {scopedHash} from "./password-auth.mjs";
const HOST="https://brua1.com",ROOT="/api/community-chat";
const CHANNELS={general:"General chat",producers:"Producers / FL Studio",education:"Education & tutorials",collaborations:"Collaborations",opportunities:"Opportunities",feedback:"Music feedback"};
const why=new Set(["harassment","spam","rights","personal information","other"]);
const sec={"Cache-Control":"private, no-store","X-Content-Type-Options":"nosniff","Referrer-Policy":"no-referrer","Cross-Origin-Resource-Policy":"same-origin"};
const reply=(status,v)=>Response.json(v,{status,headers:sec});
const q=(db,s,...a)=>db.prepare(s).bind(...a);
const excluded="NOT EXISTS(SELECT 1 FROM network_blocks b WHERE (b.blocker_id=? AND b.blocked_id=c.author_id) OR (b.blocker_id=c.author_id AND b.blocked_id=?))";
const idOK=v=>typeof v==="string"&&/^[a-f0-9-]{36}$/.test(v);
async function member(r,db,now){
 const cs=(r.headers.get("Cookie")||"").split(";").map(s=>s.trim()).filter(s=>s.startsWith("__Host-brua1_customer="));
 const v=cs.length===1?cs[0].slice("__Host-brua1_customer=".length):"";
 if(!/^[a-f0-9]{64}$/.test(v))return null;
 return q(db,"SELECT m.id FROM network_members m JOIN network_sessions s ON s.member_id=m.id JOIN network_password_accounts a ON a.member_id=m.id WHERE m.status='ACTIVE' AND a.verified_at>0 AND s.expires_at>? AND s.revoked_at IS NULL AND s.token_hash=?",now,scopedHash(v,"customer")).first();
}
async function json(r){
 if(r.headers.get("Content-Type")?.split(";")[0].trim().toLowerCase()!=="application/json")return null;
 const stream=r.body?.getReader();if(!stream)return null;
 const t=new TextDecoder("utf-8",{fatal:true});let n=0,s="";
 try{for(;;){const {done,value}=await stream.read();if(done)break;n+=value.length;if(n>4096){await stream.cancel();return null;}s+=t.decode(value,{stream:true});}s+=t.decode();const d=JSON.parse(s);return d&&typeof d==="object"&&!Array.isArray(d)?d:null;}catch{return null;}
}
export async function communityChat(r,env,now=Math.floor(Date.now()/1000)){
 const u=new URL(r.url),path=u.pathname.slice(ROOT.length),db=env.NETWORK_DB;
 if(u.origin!==HOST||!u.pathname.startsWith(ROOT+"/"))return reply(404,{error:"Not found"});
 if(!db||env.COMMUNITY_CHAT_ENABLED!=="true")return reply(503,{error:"Chat rooms are temporarily unavailable"});
 if(!["GET","POST"].includes(r.method))return reply(405,{error:"Method not supported"});
 if(r.method==="POST"&&(r.headers.get("Origin")!==HOST||r.headers.get("Sec-Fetch-Site")==="cross-site"||r.headers.get("X-BruA1-Action")!=="1"))return reply(403,{error:"Open BruA1.com to continue"});
 try{
  const me=await member(r,db,now);if(!me)return reply(401,{error:"Sign in to join the chat"});
  const moderator=me.id===env.CHAT_MODERATOR_ID;
  if(path==="/reports"&&r.method==="GET"){
   if(!moderator)return reply(404,{error:"Not found"});
   const rows=(await q(db,"SELECT c.id,c.channel_id AS room,c.body,COUNT(*) AS reports FROM network_reports x JOIN network_chat_messages c ON c.id=x.target_id WHERE x.target_kind='chat' AND x.status='OPEN' AND c.hidden=0 GROUP BY c.id ORDER BY MAX(x.created_at) DESC LIMIT 30").all()).results;
   return reply(200,{reports:rows});
  }
  const p=/^\/rooms\/([a-z]+)(?:\/(report|remove|dismiss))?$/.exec(path);
  if(!p||!Object.hasOwn(CHANNELS,p[1]))return reply(404,{error:"Chat room not found"});
  const [,room,action]=p;
  const enabled=await q(db,"SELECT enabled FROM network_channels WHERE id=?",room).first();
  if(!enabled?.enabled)return reply(404,{error:"Chat room is closed"});
  if(r.method==="GET"&&!action){
   const list=(await q(db,"SELECT c.id,c.body,c.created_at AS sentAt,COALESCE(p.name,m.display_name) AS author,(c.author_id=?) AS mine FROM network_chat_messages c JOIN network_members m ON m.id=c.author_id LEFT JOIN listening_artists p ON p.member_id=m.id WHERE c.channel_id=? AND c.hidden=0 AND m.status='ACTIVE' AND "+excluded+" ORDER BY c.created_at DESC,c.rowid DESC LIMIT 60",me.id,room,me.id,me.id).all()).results;
   return reply(200,{room,title:CHANNELS[room],moderator,messages:list.reverse().map(m=>({...m,mine:!!m.mine}))});
  }
  if(r.method!=="POST")return reply(405,{error:"Method not supported"});
  const body=await json(r);if(!body)return reply(400,{error:"Invalid message or action"});
  if(!action){
   const msg=typeof body.text==="string"?body.text.trim().normalize("NFC"):"";
   if(!msg||msg.length>1000||/[\u0000-\u0008\u000b-\u001f\u007f]/u.test(msg))return reply(422,{error:"Enter a message between 1 and 1,000 characters"});
   const x=await q(db,"INSERT INTO network_chat_messages(id,channel_id,author_id,body,created_at) SELECT ?,?,?,?,? WHERE NOT EXISTS(SELECT 1 FROM network_chat_messages WHERE author_id=? AND created_at>?) AND (SELECT COUNT(*) FROM network_chat_messages WHERE author_id=? AND created_at>?)<25",crypto.randomUUID(),room,me.id,msg,now,me.id,now-3,me.id,now-300).run();
   return x.meta?.changes===1?reply(201,{sent:true}):reply(429,{error:"You’re sending too quickly. Wait a few seconds and retry."});
  }
  if(!idOK(body.id))return reply(400,{error:"Invalid message"});
  if(action==="remove"||action==="dismiss"){
   if(action==="dismiss"&&!moderator)return reply(404,{error:"Not found"});
   if(action==="remove"){
    const x=await q(db,"UPDATE network_chat_messages SET hidden=1 WHERE id=? AND channel_id=? AND hidden=0 AND (author_id=? OR ?=1)",body.id,room,me.id,moderator?1:0).run();
    if(x.meta?.changes!==1)return reply(404,{error:"Message not found"});
   }
   await q(db,"UPDATE network_reports SET status='RESOLVED' WHERE target_kind='chat' AND target_id IN (SELECT id FROM network_chat_messages WHERE id=? AND channel_id=?)",body.id,room).run();
   return reply(200,{resolved:true});
  }
  if(!why.has(body.reason))return reply(422,{error:"Choose a report reason"});
  const m=await q(db,"SELECT c.id FROM network_chat_messages c WHERE c.id=? AND c.channel_id=? AND c.hidden=0 AND c.author_id<>? AND "+excluded,body.id,room,me.id,me.id,me.id).first();
  if(!m)return reply(404,{error:"Message not found"});
  const x=await q(db,"INSERT INTO network_reports(id,reporter_id,target_kind,target_id,reason,status,created_at) SELECT ?,?,'chat',?,?,'OPEN',? WHERE NOT EXISTS(SELECT 1 FROM network_reports WHERE reporter_id=? AND target_kind='chat' AND target_id=?) AND (SELECT COUNT(*) FROM network_reports WHERE reporter_id=? AND created_at>?)<10",crypto.randomUUID(),me.id,body.id,body.reason,now,me.id,body.id,me.id,now-86400).run();
  if(x.meta?.changes!==1&&!await q(db,"SELECT id FROM network_reports WHERE reporter_id=? AND target_kind='chat' AND target_id=?",me.id,body.id).first())return reply(429,{error:"Report limit reached for today"});
  return reply(200,{reported:true});
 }catch{return reply(503,{error:"Chat is temporarily unavailable. Try again shortly."});}
}
export default {fetch(request,env){return communityChat(request,env);}};
