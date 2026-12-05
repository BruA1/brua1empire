// Separate agent-only Worker. No owner authentication bypass, membership binding, or code execution.
const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const HEX=/^[a-f0-9]{64}$/;
const enc=new TextEncoder();
const digest=async v=>Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',enc.encode(v))),x=>x.toString(16).padStart(2,'0')).join('');
const opaque=()=>Array.from(crypto.getRandomValues(new Uint8Array(32)),x=>x.toString(16).padStart(2,'0')).join('');
function equal(a,b){let diff=0;for(let i=0;i<64;i++)diff|=a.charCodeAt(i)^b.charCodeAt(i);return diff===0;}
const json=(data,status=200)=>Response.json(data,{status,headers:{'Cache-Control':'private, no-store','X-Content-Type-Options':'nosniff','X-Robots-Tag':'noindex, nofollow','Referrer-Policy':'no-referrer'}});
const error=(message,status)=>json({error:message},status);
const sensitive=/-----BEGIN |\b(?:Bearer\s+\S+|gh[pousr]_[A-Za-z0-9]+|sk-[A-Za-z0-9_-]{16,}|(?:password|api[_ -]?key|secret|token)\s*[:=]\s*\S+)/i;
async function body(request){
 if(!/^application\/json(?:\s*;|$)/i.test(request.headers.get('Content-Type')||'')||!request.body||Number(request.headers.get('Content-Length')||0)>20000)return null;
 const reader=request.body.getReader(),parts=[];let n=0;
 try{while(true){const {done,value}=await reader.read();if(done)break;n+=value.length;if(n>20000){await reader.cancel();return null;}parts.push(value);}
 const bytes=new Uint8Array(n);let i=0;for(const p of parts){bytes.set(p,i);i+=p.length;}
 const obj=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(bytes));return obj&&typeof obj==='object'&&!Array.isArray(obj)?obj:null;
 }catch{return null;}finally{reader.releaseLock();}
}
async function role(request,env){
 const boss=env.AGENT_BOSS_SHA256,admin=env.AGENT_ADMIN_SHA256;
 if(!HEX.test(boss||'')||!HEX.test(admin||'')||equal(boss,admin))return null;
 const match=/^Bearer ([A-Za-z0-9_-]{43,128})$/.exec(request.headers.get('Authorization')||'');
 if(!match)return null;
 const hash=await digest(match[1]),isBoss=equal(hash,boss),isAdmin=equal(hash,admin);
 return isBoss?'boss':isAdmin?'website_admin':null;
}
const terminal=new Set(['completed','blocked','failed','approval_required']);
const leaseSeconds=900;
export async function agentRoute(request,env,{now=Math.floor(Date.now()/1000)}={}){
 const url=new URL(request.url);
 if(typeof env.AGENT_GATEWAY_ORIGIN!=='string'||!/^https:\/\/[a-z0-9.-]+$/.test(env.AGENT_GATEWAY_ORIGIN)||url.origin!==env.AGENT_GATEWAY_ORIGIN)return error('Not found',404);
 if(env.OS_AGENTS_ENABLED!=='true'||!env.COMMAND_DB||env.NETWORK_DB)return error('Agent gateway unavailable',503);
 if(request.headers.has('Origin')||request.headers.has('Cookie')||request.headers.get('Sec-Fetch-Site')==='cross-site')return error('Browser requests not accepted',403);
 if(request.headers.get('Sec-Fetch-Site')&&request.headers.get('Sec-Fetch-Site')!=='none')return error('Browser requests not accepted',403);
 const recipient=await role(request,env);
 if(!recipient)return error('Agent authentication required',403);
 if(request.method!=='POST'||!['/claim','/start','/finish'].includes(url.pathname))return error('Not found',404);
 const data=await body(request);if(!data)return error('Invalid request',400);
 const keys=Object.keys(data).sort().join(',');
 const db=env.COMMAND_DB;
 try{
 if(url.pathname==='/claim'){
  if(keys!=='')return error('Invalid claim',400);
  // Never automatically repeat an execution with an unknown outcome.
  await db.prepare("UPDATE os_agent_runs SET status='blocked',result='Lease expired during execution; review before retry.',updated_at=? WHERE recipient=? AND status='in_progress' AND lease_until<=?").bind(now,recipient,now).run();
  await db.prepare("UPDATE os_agent_runs SET status='failed',result='Claim retry limit reached; owner review required.',updated_at=? WHERE recipient=? AND status='claimed' AND lease_until<=? AND attempts>=3").bind(now,recipient,now).run();
  // Direct executive commands require a separate authorized agent handoff.
  // The current gateway/read-only runner must never claim them as status reports.
  const info=await db.prepare('PRAGMA table_info(os_commands)').bind().all();
  const standardOnly=info.results.some(x=>x.name==='direct_command')?' AND c.direct_command=0':'';
  const token=opaque(),hash=await digest(token),until=now+leaseSeconds;
  // One active lease per role. A single atomic SQLite statement prevents competing claims.
  const claimed=await db.prepare(`INSERT INTO os_agent_runs(command_id,recipient,status,lease_hash,lease_until,attempts,result,updated_at)
   SELECT c.id,c.recipient,'claimed',?,?,1,NULL,? FROM os_commands c LEFT JOIN os_agent_runs r ON r.command_id=c.id
   WHERE c.recipient=? AND ((c.status='queued' AND r.command_id IS NULL) OR (r.status='claimed' AND r.lease_until<=? AND r.attempts<3))
   ${standardOnly}
   AND NOT EXISTS(SELECT 1 FROM os_agent_runs active WHERE active.recipient=c.recipient AND active.status IN ('claimed','in_progress') AND active.lease_until>?)
   ORDER BY c.created_at,c.id LIMIT 1
   ON CONFLICT(command_id) DO UPDATE SET status='claimed',lease_hash=excluded.lease_hash,lease_until=excluded.lease_until,attempts=os_agent_runs.attempts+1,result=NULL,updated_at=excluded.updated_at
   WHERE os_agent_runs.status='claimed' AND os_agent_runs.lease_until<=? AND os_agent_runs.attempts<3
   RETURNING command_id AS id,attempts,lease_until AS leaseUntil`).bind(hash,until,now,recipient,now,now,now).first();
  if(!claimed)return json({command:null});
  const c=await db.prepare('SELECT id,recipient,action,instructions FROM os_commands WHERE id=? AND recipient=?').bind(claimed.id,recipient).first();
  if(!c)return error('Agent gateway unavailable',503);
  return json({command:{...c,...claimed,status:'claimed',leaseToken:token}});
 }
 if(typeof data.id!=='string'||!UUID.test(data.id)||typeof data.leaseToken!=='string'||!HEX.test(data.leaseToken))return error('Invalid lease request',400);
 const hash=await digest(data.leaseToken);
 const lookup=()=>db.prepare('SELECT status,lease_until AS leaseUntil,result FROM os_agent_runs WHERE command_id=? AND recipient=? AND lease_hash=?').bind(data.id,recipient,hash).first();
 if(url.pathname==='/start'){
  if(keys!=='id,leaseToken')return error('Invalid start',400);
  const row=await db.prepare("UPDATE os_agent_runs SET status='in_progress',updated_at=? WHERE command_id=? AND recipient=? AND lease_hash=? AND status='claimed' AND lease_until>? RETURNING status,lease_until AS leaseUntil").bind(now,data.id,recipient,hash,now).first()||await lookup();
  return row&&row.status==='in_progress'&&row.leaseUntil>now?json({id:data.id,status:row.status,leaseUntil:row.leaseUntil}):error('Lease unavailable',409);
 }
 if(keys!=='id,leaseToken,result,status'||!terminal.has(data.status)||typeof data.result!=='string')return error('Invalid result',400);
 const result=data.result.trim();
 if(!result||result.length>4000||sensitive.test(result)||/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/.test(result))return error('Invalid result: remove credentials',400);
 const row=await db.prepare("UPDATE os_agent_runs SET status=?,result=?,updated_at=? WHERE command_id=? AND recipient=? AND lease_hash=? AND status='in_progress' AND lease_until>? RETURNING status,result").bind(data.status,result,now,data.id,recipient,hash,now).first()||await lookup();
 return row&&row.status===data.status&&row.result===result?json({id:data.id,status:row.status}):error('Lease unavailable or result conflict',409);
 }catch{return error('Agent gateway unavailable',503);}
}
export default {fetch:(request,env)=>agentRoute(request,env)};
