// Owner authentication is enforced by the outer Owner Admin route.
// Never grant developer privileges, sessions, passwords or membership access here.
const ID=/^[A-Za-z0-9_-]{1,100}$/;
const EMAIL=/^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const CAPACITY=25;
const reply=(status,data)=>({status,data});
const first=(db,sql,...args)=>db.prepare(sql).bind(...args).first();
const all=async(db,sql,...args)=>(await db.prepare(sql).bind(...args).all()).results;
export async function soundlabBetaAdmin(request,env,origin,now=Math.floor(Date.now()/1000)){
 const db=env.NETWORK_DB;
 if(request.headers.get('Sec-Fetch-Site')==='cross-site')return reply(403,{error:'Origin not allowed.'});
 if(!['GET','POST'].includes(request.method))return reply(405,{error:'Method not allowed.'});
 if(request.method==='POST'&&(request.headers.get('Origin')!==origin||!/^application\/json(?:;|$)/i.test(request.headers.get('Content-Type')||'')))return reply(403,{error:'Owner origin required.'});
 if(!db)return reply(503,{error:'Beta approvals unavailable.'});
 try{
  // One migration marker ensures no grants can silently omit existing invitees.
  const ready=await first(db,"SELECT COUNT(*) AS n FROM soundlab_beta_admissions WHERE source='owner'");
  if(ready.n!==1)return reply(503,{error:'Beta approvals not initialized.'});
  const capacity=async()=>Number((await first(db,"SELECT COUNT(*) AS n FROM soundlab_beta_admissions WHERE source<>'owner'")).n);
  if(request.method==='GET'){
   const tables=new Set((await all(db,"SELECT name FROM sqlite_master WHERE type='table' AND name IN ('network_sessions','soundlab_beta_activity','soundlab_bug_reports')")).map(x=>x.name));
   const url=new URL(request.url);
   if(url.searchParams.get('view')==='bugs'){
    if(!tables.has('soundlab_bug_reports'))return reply(503,{error:'Bug inbox unavailable.'});
    const page=Number(url.searchParams.get('page')||'1');if(!Number.isSafeInteger(page)||page<1||page>100000)return reply(400,{error:'Invalid page.'});
    const total=await first(db,"SELECT COUNT(*) AS n FROM soundlab_bug_reports");
    const reports=await all(db,"SELECT r.id,r.created_at AS createdAt,m.display_name AS memberName,r.workspace,r.severity,r.doing,r.problem,r.expected,r.version,r.status,r.coo_note AS cooNote FROM soundlab_bug_reports r LEFT JOIN network_members m ON m.id=r.member_id ORDER BY r.created_at DESC,r.id DESC LIMIT 25 OFFSET ?",(page-1)*25);
    return reply(200,{reports,total:total.n,page,pageSize:25});
   }
   const rows=await all(db,"SELECT b.member_id AS id,m.display_name AS name,a.email,m.status,b.source,b.approved_at AS approvedAt FROM soundlab_beta_admissions b JOIN network_members m ON m.id=b.member_id LEFT JOIN network_password_accounts a ON a.member_id=m.id ORDER BY CASE b.source WHEN 'owner' THEN 0 ELSE 1 END,b.approved_at,m.display_name LIMIT 26");
   const pending=await all(db,"SELECT r.member_id AS id,m.display_name AS name,a.email,r.requested_at AS requestedAt FROM soundlab_beta_requests r JOIN network_members m ON m.id=r.member_id JOIN network_password_accounts a ON a.member_id=m.id LEFT JOIN soundlab_beta_admissions b ON b.member_id=m.id WHERE b.member_id IS NULL AND m.status='ACTIVE' AND a.verified_at>0 ORDER BY r.requested_at,r.member_id LIMIT 1000");
   const signins=tables.has('network_sessions')?await all(db,"SELECT b.member_id AS id,MAX(s.expires_at)-43200 AS lastSignInAt FROM soundlab_beta_admissions b JOIN network_sessions s ON s.member_id=b.member_id WHERE b.source<>'owner' AND s.expires_at>=43200 GROUP BY b.member_id"):null;
   const usage=tables.has('soundlab_beta_activity')?await all(db,"SELECT b.member_id AS id,a.last_opened_at AS lastOpenedAt,a.last_interaction_at AS lastInteractionAt,a.session_started_at AS sessionStartedAt,a.session_active_seconds AS sessionActiveSeconds,a.last_project_saved_at AS lastProjectSavedAt FROM soundlab_beta_admissions b JOIN soundlab_beta_activity a ON a.member_id=b.member_id WHERE b.source<>'owner'"):null;
   const feedback=tables.has('soundlab_bug_reports')?await all(db,"SELECT b.member_id AS id,COUNT(r.id) AS feedbackCount,MAX(r.created_at) AS lastFeedbackAt FROM soundlab_beta_admissions b LEFT JOIN soundlab_bug_reports r ON r.member_id=b.member_id WHERE b.source<>'owner' GROUP BY b.member_id"):null;
   const ix=list=>new Map((list||[]).map(x=>[x.id,x]));
   const sign=ix(signins),activity=ix(usage),bugs=ix(feedback);
   for(const row of rows){if(row.source==='owner')continue;const s=sign.get(row.id),u=activity.get(row.id),f=bugs.get(row.id);row.engagement={lastSignInAt:s?.lastSignInAt??null,lastOpenedAt:u?.lastOpenedAt||null,lastInteractionAt:u?.lastInteractionAt||null,lastProjectSavedAt:u?.lastProjectSavedAt||null,sessionActiveSeconds:u?.lastInteractionAt?u.sessionActiveSeconds:null,sessionStartedAt:u?.sessionStartedAt||null,feedbackCount:f?.feedbackCount??null,lastFeedbackAt:f?.lastFeedbackAt??null};}
   return reply(200,{members:rows,pending,count:await capacity(),capacity:CAPACITY});
  }
  const length=Number(request.headers.get("Content-Length")||0);if(length>1024)return reply(400,{error:"Invalid submission."});
  const reader=request.body?.getReader();if(!reader)return reply(400,{error:"Invalid submission."});let received=0,bytes="";const decoder=new TextDecoder();while(true){const {done,value}=await reader.read();if(done)break;received+=value.byteLength;if(received>1024){await reader.cancel();return reply(400,{error:"Invalid submission."})}bytes+=decoder.decode(value,{stream:true})}bytes+=decoder.decode();
  if(bytes.length>1024)return reply(400,{error:'Invalid submission.'});
  let body;try{body=JSON.parse(bytes)}catch{return reply(400,{error:'Invalid submission.'})}
  if(!body||typeof body!=='object'||Array.isArray(body)||!['lookup','approve'].includes(body.action)||typeof body.email!=='string')return reply(400,{error:'Invalid submission.'});
  const expected=body.action==='approve'?['action','email','memberId']:['action','email'];
  if(Object.keys(body).length!==expected.length||Object.keys(body).some(k=>!expected.includes(k)))return reply(400,{error:'Invalid submission.'});
  const email=body.email.trim().toLowerCase();
  if(email.length>254||!EMAIL.test(email)||(body.action==='approve'&&(typeof body.memberId!=='string'||!ID.test(body.memberId))))return reply(400,{error:'Enter a valid registered email.'});
  const member=await first(db,"SELECT m.id,m.display_name AS name,a.email,m.status,a.verified_at AS verifiedAt,b.source FROM network_password_accounts a JOIN network_members m ON m.id=a.member_id LEFT JOIN soundlab_beta_admissions b ON b.member_id=m.id WHERE a.email=?",email);
  if(!member||member.status!=='ACTIVE'||!(member.verifiedAt>0))return reply(404,{error:'No active, email-verified member found. Ask them to finish registration first.'});
  if(body.action==='lookup')return reply(200,{member:{id:member.id,name:member.name,email:member.email,approved:!!member.source},count:await capacity(),capacity:CAPACITY});
  if(member.id!==body.memberId)return reply(409,{error:'Member changed. Look up the email again.'});
  // Single atomic conditional write; capacity and exact membership are checked in SQL.
  await db.prepare("INSERT OR IGNORE INTO soundlab_beta_admissions(member_id,source,approved_at) SELECT m.id,'dashboard',? FROM network_members m JOIN network_password_accounts a ON a.member_id=m.id WHERE m.id=? AND a.email=? AND m.status='ACTIVE' AND a.verified_at>0 AND (SELECT COUNT(*) FROM soundlab_beta_admissions WHERE source<>'owner')<?").bind(now,member.id,email,CAPACITY).run();
  const saved=await first(db,"SELECT b.source FROM soundlab_beta_admissions b JOIN network_members m ON m.id=b.member_id JOIN network_password_accounts a ON a.member_id=m.id WHERE b.member_id=? AND a.email=? AND m.status='ACTIVE' AND a.verified_at>0",member.id,email);
  if(!saved)return reply(409,{error:'No approval recorded. Check capacity or member status.'});
  return reply(200,{approved:true,member:{id:member.id,name:member.name,email:member.email},count:await capacity(),capacity:CAPACITY});
 }catch{return reply(503,{error:'Beta approval unavailable. No success is confirmed.'})}
}
