// Isolated, fail-closed service inquiry endpoint. No payment or file-upload authority.
const ORIGIN='https://brua1.com';
const services=new Set(['Stereo Mastering — $35','Basic Mixing — $75','Mixing & Mastering — $125','Advanced Mixing & Mastering — $200','Custom Music Production — $250+']);
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const response=(status,value)=>Response.json(value,{status,headers:{'Cache-Control':'no-store','X-Content-Type-Options':'nosniff','Referrer-Policy':'no-referrer'}});
const digest=async s=>Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(s))),x=>x.toString(16).padStart(2,'0')).join('');
function field(x,max,required=false){
 if(typeof x!=='string'||x.length>max||/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(x)||(required&&!x.trim()))throw Error('Invalid field');
 return x.trim();
}
export function normalize(x){
 if(!x||typeof x!=='object'||Array.isArray(x)||!uuid.test(x.requestId||'')||x.rights!==true||x.understood!==true||x.contactConsent!==true)throw Error('Consent required');
 const out={artist:field(x.artist,100,true),email:field(x.email,150,true).toLowerCase(),project:field(x.project,120,true),service:field(x.service,100,true),genre:field(x.genre,80),stems:field(x.stems,4),deadline:field(x.deadline,10),refs:field(x.refs,300),notes:field(x.notes,650)};
 if(!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(out.email)||!services.has(out.service))throw Error('Invalid service or email');
 if(out.stems&&(!/^\d{1,4}$/.test(out.stems)||Number(out.stems)<1||Number(out.stems)>1000))throw Error('Invalid stems');
 if(out.deadline&&(!/^\d{4}-\d{2}-\d{2}$/.test(out.deadline)||!Number.isFinite(Date.parse(out.deadline))||new Date(out.deadline).toISOString().slice(0,10)!==out.deadline))throw Error('Invalid date');
 return out;
}
async function read(request){
 if(request.headers.get('content-type')?.split(';')[0].trim().toLowerCase()!=='application/json')throw Error('JSON required');
 const reader=request.body?.getReader();if(!reader)throw Error('Body required');let n=0;const chunks=[];
 for(;;){const {done,value}=await reader.read();if(done)break;n+=value.length;if(n>8192){await reader.cancel();throw Error('Body too large')}chunks.push(value)}
 const bytes=new Uint8Array(n);let pos=0;for(const c of chunks){bytes.set(c,pos);pos+=c.length}return JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(bytes));
}
async function verify(env,token){
 if(typeof token!=='string'||!token||token.length>2048)return false;
 const r=await fetch('https://challenges.cloudflare.com/turnstile/v0/siteverify',{method:'POST',body:new URLSearchParams({secret:env.TURNSTILE_SECRET_KEY,response:token})});
 if(!r.ok)return false;const x=await r.json();return x.success===true&&x.hostname==='brua1.com'&&x.action==='service_quote';
}
export async function quoteRoute(request,env,{challenge=verify,notify}={}){
 const url=new URL(request.url);
 if(url.origin!==ORIGIN)return response(403,{error:'Origin not allowed'});
 if(env.QUOTE_ENABLED!=='true'||!env.QUOTE_DB||!env.TURNSTILE_SITE_KEY||!env.TURNSTILE_SECRET_KEY||typeof notify!=='function')return response(503,{error:'Direct inquiries unavailable'});
 const db=env.QUOTE_DB;
 if(url.pathname==='/api/quotes/config'&&request.method==='GET'){
  try{await db.prepare('SELECT reference FROM service_quotes LIMIT 1').first();return response(200,{enabled:true,siteKey:env.TURNSTILE_SITE_KEY});}catch{return response(503,{error:'Direct inquiries unavailable'});}
 }
 if(url.pathname!=='/api/quotes')return response(404,{error:'Not found'});
 if(request.method!=='POST')return response(405,{error:'POST required'});
 if(request.headers.get('origin')!==ORIGIN)return response(403,{error:'Origin not allowed'});
 let input,data;try{input=await read(request);data=normalize(input)}catch{return response(400,{error:'Check required fields and consent'})}
 try{
  if(!await challenge(env,input.challengeToken))return response(403,{error:'Human verification required'});
  const payload=JSON.stringify(data),hash=await digest(payload),emailHash=await digest(data.email),now=Math.floor(Date.now()/1000);
  const ref='BRQ-'+input.requestId.toLowerCase();
  const previous=await db.prepare('SELECT payload_hash FROM service_quotes WHERE reference=?').bind(ref).first();
  if(previous)return previous.payload_hash===hash?response(200,{reference:ref}):response(409,{error:'Request reference conflict'});
  const result=await db.prepare("INSERT INTO service_quotes(reference,payload_hash,email_hash,payload,created_at,consent_version,notification_status) SELECT ?,?,?,?,?,?,'pending' WHERE (SELECT COUNT(*) FROM service_quotes WHERE email_hash=? AND created_at>?)<5 AND (SELECT COUNT(*) FROM service_quotes WHERE created_at>?)<100 ON CONFLICT(reference) DO NOTHING").bind(ref,hash,emailHash,payload,now,'quote-inquiry-v1',emailHash,now-3600,now-3600).run();
  if(result.meta.changes!==1){const existing=await db.prepare('SELECT payload_hash FROM service_quotes WHERE reference=?').bind(ref).first();return existing?(existing.payload_hash===hash?response(200,{reference:ref}):response(409,{error:'Request reference conflict'})):response(429,{error:'Inquiry limit reached'});}
  // Durable record exists before any notification. Failed/uncertain mail stays visible for private reconciliation; never retry blindly.
  try{await notify({reference:ref,...data});await db.prepare("UPDATE service_quotes SET notification_status='sent' WHERE reference=?").bind(ref).run()}catch{try{await db.prepare("UPDATE service_quotes SET notification_status='review' WHERE reference=?").bind(ref).run()}catch{}}
  return response(201,{reference:ref});
 }catch{return response(503,{error:'Submission not confirmed'});}
}
