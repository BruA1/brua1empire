// The private owner inbox stores addressed work without feeding the retired runner.
export const inboxRecipients=Object.freeze({"bruno":"Bruno — COO","worker_boss":"Worker Boss","music_production":"Music Production","music_theory_writer":"Five-Minute Music Theory Writer","music_theory_production":"Music Theory Production","quality_control":"Quality Control & Compliance","publishing":"Publishing & Scheduling","affiliate":"Amazon Affiliate","audience":"Audience Intelligence & Analytics","asset_rights":"Digital Asset & Rights","daily_affirmations":"Daily Affirmations","website_seo":"Website & SEO","kdp_coo":"KDP COO"});
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const actions=new Set(["dashboard_review","dashboard_fix","status_report","direct_command"]);
const result=(status,data)=>({status,data}),bad=(status,error)=>result(status,{error});
const q=(db,sql,...args)=>db.prepare(sql).bind(...args);
const projection="id,request_id AS requestId,recipient,action,instructions,created_at AS createdAt,created_at AS updatedAt";
const schema=Object.freeze(["CREATE TABLE IF NOT EXISTS os_owner_inbox (\n id TEXT PRIMARY KEY, request_id TEXT NOT NULL UNIQUE, recipient TEXT NOT NULL,\n action TEXT NOT NULL CHECK(action IN('dashboard_review','dashboard_fix','status_report','direct_command')),\n instructions TEXT NOT NULL, created_at INTEGER NOT NULL\n)","CREATE INDEX IF NOT EXISTS os_owner_inbox_created ON os_owner_inbox(created_at DESC,id DESC)"]);
async function initializeInbox(db){
 const results=await db.batch(schema.map(sql=>db.prepare(sql)));
 if(results.length!==schema.length||results.some(r=>!r.success))throw Error('Inbox initialization failed');
}
export async function hasOwnerInbox(db){return !!db&&!!await q(db,"SELECT name FROM sqlite_master WHERE type='table' AND name='os_owner_inbox'").first();}
async function body(request){
 if(request.headers.get("Content-Type")?.split(";")[0].trim().toLowerCase()!=="application/json")return null;
 const reader=request.body?.getReader();if(!reader)return null;let n=0,s="";const d=new TextDecoder("utf-8",{fatal:true});
 try{for(;;){const {done,value}=await reader.read();if(done)break;n+=value.byteLength;if(n>10000){await reader.cancel();return null;}s+=d.decode(value,{stream:true});}return JSON.parse(s+d.decode());}catch{return null;}finally{reader.releaseLock();}
}
const publicRow=r=>({...r,status:"queued",delivery:"saved_only",attempts:0,result:null});
const label=new Set(["acknowledged","completed","blocked"]);
async function attachReceipts(db,rows,now){
 const fallback=rows.map(publicRow);
 if(!rows.length||!rows.some(r=>r.recipient==="bruno"))return fallback;
 try{
  if(!await q(db,"SELECT name FROM sqlite_master WHERE type='table' AND name='os_owner_inbox_receipts'").first())return fallback;
  const ids=rows.filter(r=>r.recipient==="bruno").map(r=>r.id);
  const receiptRows=await q(db,"SELECT command_id,recipient,state,received_at,updated_at,result FROM os_owner_inbox_receipts WHERE recipient='bruno' AND command_id IN ("+ids.map(()=>"?").join(",")+")",...ids).all();
  const receipts=new Map(receiptRows.results.map(r=>[r.command_id,r]));
  return fallback.map(row=>{
   const r=receipts.get(row.id);
   if(row.recipient!=="bruno"||!r||r.recipient!==row.recipient||!label.has(r.state)||!Number.isSafeInteger(r.received_at)||!Number.isSafeInteger(r.updated_at)||r.received_at<row.createdAt||r.received_at>r.updated_at||r.updated_at>now+60)return row;
   const safe=typeof r.result==="string"&&r.result.length<=1600&&!/-----BEGIN |\\b(?:Bearer\\s+\\S+|gh[pousr]_[A-Za-z0-9]+|sk-[A-Za-z0-9_-]{16,}|(?:password|api[_ -]?key|token|secret)\\s*[:=]\\s*\\S+)/i.test(r.result)?r.result:null;
   if(r.state==="completed"&&!safe)return row;
   return {...row,status:r.state,delivery:"bruno_receipt",attempts:1,result:safe,updatedAt:r.updated_at,receivedAt:r.received_at};
  });
 }catch{return fallback;}
}
export async function ownerInbox(request,env,origin,now=Math.floor(Date.now()/1000)){
 if(request.headers.get("Sec-Fetch-Site")==="cross-site"||(request.method==="POST"&&request.headers.get("Origin")!==origin))return bad(403,"Origin not allowed");
 const db=env.COMMAND_DB;if(env.OS_COMMANDS_ENABLED!=="true"||!db||db===env.NETWORK_DB)return bad(503,"Inbox unavailable");
 try{
  if(request.method==="GET"){
   if(!(await hasOwnerInbox(db)))return result(200,{commands:[],delivery:"saved_only"});
   const items=await q(db,"SELECT "+projection+" FROM os_owner_inbox ORDER BY created_at DESC,id DESC LIMIT 50").all();
   return result(200,{commands:await attachReceipts(db,items.results,now),delivery:"saved_only"});
  }
  if(request.method!=="POST")return bad(405,"Method not allowed");
  const x=await body(request);
  if(!x||typeof x!=="object"||Array.isArray(x)||Object.keys(x).sort().join(",")!=="action,instructions,recipient,requestId"||!Object.hasOwn(inboxRecipients,x.recipient)||!actions.has(x.action)||typeof x.requestId!=="string"||!uuid.test(x.requestId)||typeof x.instructions!=="string")return bad(400,"Invalid command");
  const detail=x.instructions.trim();
  if(!detail||detail.length>2000||/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(detail)||/-----BEGIN |\b(?:Bearer\s+\S+|gh[pousr]_[A-Za-z0-9]+|sk-[A-Za-z0-9_-]{16,}|(?:password|api[_ -]?key|secret|token)\s*[:=]\s*\S+)/i.test(detail))return bad(400,"Invalid command: do not include credentials");
  // Provision only after the owner and same-origin command have been validated.
  if(!(await hasOwnerInbox(db)))await initializeInbox(db);
  const requestId=x.requestId.toLowerCase();
  const find=()=>q(db,"SELECT "+projection+" FROM os_owner_inbox WHERE request_id=?",requestId).first();
  let row=await find();
  if(!row){await q(db,"INSERT INTO os_owner_inbox(id,request_id,recipient,action,instructions,created_at) SELECT ?,?,?,?,?,? WHERE (SELECT COUNT(*) FROM os_owner_inbox WHERE created_at>?)<10 ON CONFLICT(request_id) DO NOTHING",crypto.randomUUID(),requestId,x.recipient,x.action,detail,now,now-60).run();row=await find();}
  if(!row)return bad(429,"Inbox rate limit reached");
  if(row.recipient!==x.recipient||row.action!==x.action||row.instructions!==detail)return bad(409,"Request already used for different instructions");
  return result(202,{id:row.id,status:"queued",delivery:"saved_only",createdAt:row.createdAt});
 }catch{return bad(503,"Inbox unavailable");}
}
export async function communityOperations(request,env,now=Math.floor(Date.now()/1000)){
 if(request.method!=="GET")return bad(405,"Read-only overview");
 if(new URL(request.url).search||request.headers.get("Sec-Fetch-Site")==="cross-site")return bad(403,"Origin not allowed");
 const db=env.NETWORK_DB;if(!db||db===env.COMMAND_DB)return bad(503,"Community analytics unavailable");
 const read=async(sql,...args)=>{try{const x=await q(db,sql,...args).first();return Number.isSafeInteger(x?.n)&&x.n>=0?x.n:null;}catch{return null;}};
 const metrics=Object.fromEntries(await Promise.all(Object.entries({
  verifiedAccounts:read("SELECT COUNT(*) AS n FROM network_password_accounts a JOIN network_members m ON m.id=a.member_id WHERE a.verified_at>0 AND m.status='ACTIVE'"),
  artistProfiles:read("SELECT COUNT(*) AS n FROM listening_artists p JOIN network_members m ON m.id=p.member_id JOIN network_password_accounts a ON a.member_id=p.member_id WHERE m.status='ACTIVE' AND a.verified_at>0"),
  publicListings:read("SELECT COUNT(*) AS n FROM listening_artists p JOIN network_members m ON m.id=p.member_id JOIN network_password_accounts a ON a.member_id=p.member_id LEFT JOIN listening_profile_holds h ON h.member_id=p.member_id WHERE p.visible=1 AND m.status='ACTIVE' AND a.verified_at>0 AND h.member_id IS NULL"),
  tracksReady:read("SELECT COUNT(*) AS n FROM listening_tracks WHERE state='ready'"),
  chatLast24Hours:read("SELECT COUNT(*) AS n FROM network_chat_messages WHERE hidden=0 AND created_at>=?",now-86400),
  openChatReports:read("SELECT COUNT(*) AS n FROM network_reports WHERE status='OPEN' AND target_kind='chat'"),
  openTrackReports:read("SELECT COUNT(*) AS n FROM listening_reports WHERE resolved_at IS NULL"),
 }).map(async([k,val])=>[k,await val])));
 return result(200,{readAt:now,source:"BruA1 community database",metrics});
}
