// Separate, write-only status ingress. No command endpoints or membership binding.
const enc=new TextEncoder();
const hex=/^[a-f0-9]{64}$/;
const id=/^[A-Za-z0-9][A-Za-z0-9_.:-]{0,99}$/;
const health=new Set(['healthy','stale','unknown','unhealthy','offline','error','busy','degraded']);
const MAX=20000;
const reply=(status,data)=>Response.json(data,{status,headers:{'Cache-Control':'private, no-store','X-Content-Type-Options':'nosniff','X-Robots-Tag':'noindex, nofollow'}});
const error=(status,message)=>reply(status,{error:message});
const keys=(v,k)=>v!==null&&typeof v==='object'&&!Array.isArray(v)&&Object.keys(v).sort().join(',')===k;
const timestamp=v=>Number.isSafeInteger(v)&&v>0;
export function validateCOOStatus(data,now){
 if(!keys(data,'observed_at,workers')||!timestamp(data.observed_at)||data.observed_at>now+60||!Array.isArray(data.workers)||data.workers.length>64)return null;
 const unique=new Set();
 for(const w of data.workers){
  if(!keys(w,'department,has_error,health,last_heartbeat,last_task_id,status,worker_id')||
   typeof w.worker_id!=='string'||!id.test(w.worker_id)||unique.has(w.worker_id)||
   typeof w.department!=='string'||!id.test(w.department)||
   !health.has(w.status)||!health.has(w.health)||typeof w.has_error!=='boolean'||
   !(w.last_heartbeat===null||timestamp(w.last_heartbeat)&&w.last_heartbeat<=data.observed_at+60)||
   !(w.last_task_id===null||typeof w.last_task_id==='string'&&id.test(w.last_task_id)))return null;
  unique.add(w.worker_id);
 }
 return data;
}
async function authorized(request,env){
 const pin=env.COO_STATUS_TOKEN_SHA256;
 const match=/^Bearer ([A-Za-z0-9_-]{43,128})$/.exec(request.headers.get('Authorization')||'');
 if(!hex.test(pin||'')||!match)return false;
 const hash=new Uint8Array(await crypto.subtle.digest('SHA-256',enc.encode(match[1])));
 const expected=Uint8Array.from(pin.match(/../g),x=>parseInt(x,16));
 let diff=0;for(let i=0;i<32;i++)diff|=hash[i]^expected[i];
 return diff===0;
}
async function readBody(request){
 if(!/^application\/json(?:\s*;|$)/i.test(request.headers.get('Content-Type')||'')||!request.body||Number(request.headers.get('Content-Length')||0)>MAX)return null;
 const reader=request.body.getReader(),chunks=[];let n=0;
 try{while(true){const {done,value}=await reader.read();if(done)break;n+=value.length;if(n>MAX){await reader.cancel();return null}chunks.push(value)}
  const bytes=new Uint8Array(n);let i=0;for(const c of chunks){bytes.set(c,i);i+=c.length}return JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(bytes));
 }catch{return null}finally{reader.releaseLock()}
}
export async function cooStatusRoute(request,env,{now=Math.floor(Date.now()/1000)}={}){
 const url=new URL(request.url);
 if(!/^https:\/\/[a-z0-9.-]+$/.test(env.COO_STATUS_ORIGIN||'')||url.origin!==env.COO_STATUS_ORIGIN||url.pathname!=='/status'||url.search||request.method!=='POST')return error(404,'Not found');
 if(env.OS_COO_STATUS_ENABLED!=='true'||!env.COMMAND_DB||env.NETWORK_DB)return error(503,'Status intake unavailable');
 if(request.headers.has('Origin')||request.headers.has('Cookie')||(request.headers.has('Sec-Fetch-Site')&&request.headers.get('Sec-Fetch-Site')!=='none'))return error(403,'Browser intake prohibited');
 if(!await authorized(request,env))return error(403,'Status authentication required');
 const data=validateCOOStatus(await readBody(request),now);
 if(!data||data.observed_at<now-300)return error(400,'Invalid or expired observation');
 const payload=JSON.stringify({workers:data.workers});
 if(payload.length>MAX)return error(400,'Observation too large');
 try{
  const db=env.COMMAND_DB;
  const stored=await db.prepare("INSERT INTO os_coo_engine_health(singleton,observed_at,received_at,payload) VALUES(1,?,?,?) ON CONFLICT(singleton) DO UPDATE SET observed_at=excluded.observed_at,received_at=excluded.received_at,payload=excluded.payload WHERE excluded.observed_at>os_coo_engine_health.observed_at RETURNING observed_at").bind(data.observed_at,now,payload).first();
  if(!stored){const current=await db.prepare("SELECT observed_at,payload FROM os_coo_engine_health WHERE singleton=1").bind().first();if(current?.observed_at!==data.observed_at||current?.payload!==payload)return error(409,'Observation superseded or conflicting')}
  return reply(200,{state:'recorded',observed_at:data.observed_at});
 }catch{return error(503,'Status storage unavailable')}
}
export default {fetch:(request,env)=>cooStatusRoute(request,env)};
