import {authorized} from './owner-auth.mjs';
import {authorizeGrant,revokeGrant,sweepHandoffs} from './handoff.mjs';
const LIMIT=2048;
const headers={'Cache-Control':'private, no-store','X-Content-Type-Options':'nosniff','X-Robots-Tag':'noindex','Cross-Origin-Resource-Policy':'same-origin'};
const res=(data,status=200)=>Response.json(data,{status,headers});
const q=(db,sql,...a)=>db.prepare(sql).bind(...a);
const strict=(x,keys)=>x&&typeof x==='object'&&!Array.isArray(x)&&Object.keys(x).sort().join(',')===keys.sort().join(',');
const idOK=id=>typeof id==='string'&&/^grant-[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(id);
const fixedScope='private_readiness_qa_preview_v1';
async function smallBody(req){
 if(!/^application\/json(?:\s*;|$)/i.test(req.headers.get('Content-Type')??'')||!req.body)return null;
 const reader=req.body.getReader(),parts=[];let n=0;
 try{for(;;){const {done,value}=await reader.read();if(done)break;n+=value.byteLength;if(n>LIMIT){await reader.cancel();return null}parts.push(value)}const bytes=new Uint8Array(n);let off=0;for(const p of parts){bytes.set(p,off);off+=p.byteLength}return JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(bytes))}catch{return null}finally{reader.releaseLock()}
}
export async function ownerHandoff(req,env,opts={}){
 const now=opts.now??Math.floor(Date.now()/1000),url=new URL(req.url),origin=env.OWNER_ADMIN_ORIGIN,db=env.COMMAND_DB;
 // Stage only: no enabled flag means this route cannot exist on the production host.
 if(env.OS_COO_HANDOFF_STAGE_ENABLED!=='true'||!origin||url.origin!==origin||url.pathname!=='/api/coo-handoff'||url.search||!db||db===env.NETWORK_DB)return res({error:'Not available'},404);
 if(req.headers.get('Sec-Fetch-Site')==='cross-site'||(req.method==='POST'&&req.headers.get('Origin')!==origin))return res({error:'Origin not allowed'},403);
 if(!await authorized(req,env,{...opts,now}))return res({error:'Owner sign-in required'},403);
 // Owner identity is established by the pinned single-owner Access JWT, never a request field.
 const owner={role:'owner',authenticated:true,id:'configured-owner'};
 try{
  if(req.method==='GET'){
   const g=(await q(db,'SELECT g.id,g.created_at,g.expires_at,g.daily_limit,g.epoch,g.scope,r.revoked_at FROM coo_handoff_grants g LEFT JOIN coo_handoff_revocations r ON r.grant_id=g.id WHERE g.owner_principal=? ORDER BY g.created_at DESC LIMIT 20',owner.id).all()).results;
   const c=await q(db,'SELECT enabled,fresh_after FROM cloud_coo_control WHERE singleton=1').first();
   // This is a bounded read-only projection. No source URLs, file contents, credentials, or grants from other owners.
   const jobs=(await q(db,`SELECT p.writer,p.source_task,j.id,j.stage,j.department,j.state,j.updated_at,j.expires_at,j.event_no,j.verdict FROM coo_handoff_jobs j JOIN coo_handoff_packages p ON p.id=j.package_id JOIN coo_handoff_grants g ON g.id=p.grant_id WHERE g.owner_principal=? ORDER BY j.updated_at DESC,j.id LIMIT 100`,owner.id).all()).results;
   return res({scope:fixedScope,engineEnabled:c?.enabled===1,grants:g.map(x=>({...x,active:c?.enabled===1&&x.epoch===c.fresh_after&&x.expires_at>now&&x.revoked_at==null})),jobs});
  }
  if(req.method!=='POST')return res({error:'Method not allowed'},405);
  const x=await smallBody(req);
  if(x?.action==='grant'){
   if(!strict(x,['action','grantId','scope','durationHours','dailyLimit'])||!idOK(x.grantId)||x.scope!==fixedScope||!Number.isSafeInteger(x.durationHours)||x.durationHours<1||x.durationHours>72||!Number.isSafeInteger(x.dailyLimit)||x.dailyLimit<1||x.dailyLimit>12)return res({error:'Invalid bounded grant'},400);
   const old=await q(db,'SELECT * FROM coo_handoff_grants WHERE id=? AND owner_principal=?',x.grantId,owner.id).first();
   if(old){if(old.scope!==x.scope||old.daily_limit!==x.dailyLimit||old.expires_at-old.created_at!==x.durationHours*3600)return res({error:'Grant ID already used'},409);return res({grant:{id:old.id,expiresAt:old.expires_at,dailyLimit:old.daily_limit},duplicate:true});}
   // Explicit one-time grant; cannot silently top up by overlapping standing authority.
   const current=await q(db,"SELECT g.id FROM coo_handoff_grants g JOIN cloud_coo_control c ON c.singleton=1 AND c.fresh_after=g.epoch LEFT JOIN coo_handoff_revocations r ON r.grant_id=g.id WHERE g.owner_principal=? AND g.expires_at>? AND r.grant_id IS NULL LIMIT 1",owner.id,now).first();
   if(current)return res({error:'Revoke or wait for current grant to expire first'},409);
   return res({grant:await authorizeGrant(db,owner,{id:x.grantId,dailyLimit:x.dailyLimit,expiresAt:now+x.durationHours*3600},now)},201);
  }
  if(x?.action==='revoke'){
   if(!strict(x,['action','grantId'])||!idOK(x.grantId))return res({error:'Invalid grant ID'},400);
   const known=await q(db,'SELECT id FROM coo_handoff_grants WHERE id=? AND owner_principal=?',x.grantId,owner.id).first();
   if(!known)return res({error:'Grant not found'},404);
   await revokeGrant(db,owner,x.grantId,now);
   await sweepHandoffs(db,now);
   const receipt=await q(db,'SELECT revoked_at FROM coo_handoff_revocations WHERE grant_id=?',x.grantId).first();
   if(!receipt)return res({error:'Revocation not verified'},503);
   return res({revoked:true,grantId:x.grantId,at:receipt.revoked_at});
  }
  return res({error:'Invalid action'},400);
 }catch{return res({error:'Private handoff service unavailable or request rejected'},409)}
}
