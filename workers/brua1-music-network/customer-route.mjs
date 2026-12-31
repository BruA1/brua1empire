import {createHash} from "node:crypto";
import {CUSTOMER_TERMS,emailChallenge,customerRegister,beginCustomerSignup,completeCustomerSignup,passwordLogin,changePassword,scopedHash,PasswordRuntimeError,legacyCustomerMember,customerLink} from "./password-auth.mjs";
const ORIGIN="https://brua1.com",COOKIE="__Host-brua1_customer",PENDING="__Host-brua1_pending_signup",TOKEN=/^[a-f0-9]{64}$/;
const hash=x=>scopedHash(x,"customer");
const artistOwner=(db,token,now)=>token?db.prepare("SELECT m.id,m.display_name FROM network_sessions s JOIN network_members m ON m.id=s.member_id JOIN network_password_accounts a ON a.member_id=m.id WHERE s.token_hash=? AND s.expires_at>? AND s.revoked_at IS NULL AND m.status='ACTIVE' AND a.verified_at>0").bind(hash(token),now).first():null;
async function betaRequest(db,token,now,input){
 const member=await artistOwner(db,token,now);
 if(!member)return response(401,{error:"Sign in to request beta access"});
 if(input!==undefined){
  if(!input||typeof input!=="object"||Array.isArray(input)||Object.keys(input).length!==0)return response(400,{error:"Invalid beta request"});
  await db.prepare("INSERT OR IGNORE INTO soundlab_beta_requests(member_id,requested_at) SELECT m.id,? FROM network_sessions s JOIN network_members m ON m.id=s.member_id JOIN network_password_accounts a ON a.member_id=m.id WHERE s.token_hash=? AND m.id=? AND s.expires_at>? AND s.revoked_at IS NULL AND m.status='ACTIVE' AND a.verified_at>0 AND NOT EXISTS(SELECT 1 FROM soundlab_beta_admissions b WHERE b.member_id=m.id)").bind(now,hash(token),member.id,now).run();
 }
 const row=await db.prepare("SELECT b.source,r.requested_at AS requestedAt FROM network_sessions s JOIN network_members m ON m.id=s.member_id JOIN network_password_accounts a ON a.member_id=m.id LEFT JOIN soundlab_beta_admissions b ON b.member_id=m.id LEFT JOIN soundlab_beta_requests r ON r.member_id=m.id WHERE s.token_hash=? AND m.id=? AND s.expires_at>? AND s.revoked_at IS NULL AND m.status='ACTIVE' AND a.verified_at>0").bind(hash(token),member.id,now).first();
 if(!row)return response(401,{error:"Your sign-in expired; sign in again"});
 return response(200,{status:row.source?'approved':row.requestedAt?'requested':'not_requested',requestedAt:row.requestedAt??null});
}
function profileText(value,min,max){
 if(typeof value!=="string")return null;
 const v=value.trim().normalize("NFC");
 return v.length>=min&&v.length<=max&&!/[\u0000-\u0008\u000b-\u001f\u007f]/u.test(v)?v:null;
}
async function artistProfile(db,token,now,input){
 const member=await artistOwner(db,token,now);
 if(!member)return response(401,{error:"Sign in to edit your artist profile"});
 if(input!==undefined){
  if(Object.keys(input).some(k=>!["name","genre","bio","visible"].includes(k)))return response(400,{error:"Unexpected profile field"});
  const name=profileText(input.name,1,60),genre=profileText(input.genre,1,40),bio=profileText(input.bio,0,500);
  if(input.visible!==undefined&&typeof input.visible!=="boolean")return response(422,{error:"Choose whether to publish your artist profile"});
  if(name===null||genre===null||bio===null)return response(422,{error:"Enter an artist name and genre, and keep your bio within 500 characters"});
  const z=await db.prepare("INSERT INTO listening_artists(member_id,name,genre,bio,visible) SELECT ?,?,?,?,COALESCE(?,0) WHERE EXISTS(SELECT 1 FROM network_sessions s JOIN network_members m ON m.id=s.member_id JOIN network_password_accounts a ON a.member_id=m.id WHERE s.token_hash=? AND s.member_id=? AND s.expires_at>? AND s.revoked_at IS NULL AND m.status='ACTIVE' AND a.verified_at>0) ON CONFLICT(member_id) DO UPDATE SET name=excluded.name,genre=excluded.genre,bio=excluded.bio,visible=COALESCE(?,listening_artists.visible)").bind(member.id,name,genre,bio,input.visible===undefined?null:Number(input.visible),hash(token),member.id,now,input.visible===undefined?null:Number(input.visible)).run();
  if(z.meta?.changes!==1)return response(401,{error:"Your sign-in expired; sign in again"});
 }
 const saved=await db.prepare("SELECT name,genre,bio,visible FROM listening_artists WHERE member_id=?").bind(member.id).first();
 return response(200,{profile:saved?{name:saved.name,genre:saved.genre,bio:saved.bio,visible:saved.visible===1}:null,defaultName:member.display_name});
}
async function logout(db,raw,now){if(TOKEN.test(raw||""))await db.prepare("UPDATE network_sessions SET revoked_at=COALESCE(revoked_at,?) WHERE token_hash=?").bind(now,hash(raw)).run();}
const response=(status,data,cookie)=>Response.json(data,{status,headers:{"Cache-Control":"no-store","X-Content-Type-Options":"nosniff","Referrer-Policy":"no-referrer",...(cookie?{"Set-Cookie":cookie}:{})}});
const cookie=(token,age)=>COOKIE+"="+token+"; Path=/; Secure; HttpOnly; SameSite=Strict; Max-Age="+age;
const pendingCookie=raw=>PENDING+"="+raw+"; Path=/; Secure; HttpOnly; SameSite=Strict; Max-Age="+(raw?900:0);
function pendingFrom(request){const a=(request.headers.get("Cookie")||"").split(";").map(x=>x.trim()).filter(x=>x.startsWith(PENDING+"="));return a.length===1?a[0].slice(PENDING.length+1):null;}
const confirmMail=code=>({subject:"Confirm your BruA1 email",text:"Confirm your email and build your BruA1 artist profile:\n\n"+ORIGIN+"/customer-account?view=community#confirm="+code+"\n\nOpen the link in the browser you used to sign up. It expires in 15 minutes. If you didn’t request it, ignore this email."});
const emailEnv=env=>({...env,NETWORK_PASSWORD_AUTH_ENABLED:"true",NETWORK_AUTH_EMAIL:{send:async m=>{const r=await env.CUSTOMER_AUTH_EMAIL.send({...m,from:"accounts@notify.brua1.com"});if(!r?.messageId)throw Error("Email acceptance unavailable");}}});
export function sessionFrom(request){
 const matches=(request.headers.get("Cookie")||"").split(";").map(x=>x.trim()).filter(x=>x.startsWith(COOKIE+"="));
 if(matches.length!==1)return null;const token=matches[0].slice(COOKIE.length+1);return TOKEN.test(token)?token:null;
}
export function sessionResponse(result,now){
 if(result.status>=400)return response(result.status,result.data);
 const {sessionToken,expiresAt}=result.data;
 if(!TOKEN.test(sessionToken||"")||!Number.isFinite(expiresAt)||expiresAt<=now)return response(503,{error:"Session unavailable"});
 return response(result.status,{authenticated:true,expiresAt},cookie(sessionToken,Math.min(43200,expiresAt-now)));
}
async function read(req){
 if(req.headers.get("Content-Type")?.split(";")[0].trim().toLowerCase()!=="application/json")throw Error("JSON required");
 const reader=req.body?.getReader();if(!reader)throw Error("Body required");let n=0;const chunks=[];
 for(;;){const {done,value}=await reader.read();if(done)break;n+=value.length;if(n>8192){await reader.cancel();throw Error("Body too large")}chunks.push(value)}
 const bytes=new Uint8Array(n);let i=0;for(const b of chunks){bytes.set(b,i);i+=b.length}const x=JSON.parse(new TextDecoder("utf-8",{fatal:true}).decode(bytes));if(!x||typeof x!=="object"||Array.isArray(x))throw Error("Object required");return x;
}
export async function breached(password,transport=fetch){
 if(typeof password!=="string"||password.length<15||password.length>128||new TextEncoder().encode(password).length>512)return true;
 const digest=createHash("sha1").update(password).digest("hex").toUpperCase();
 const r=await transport("https://api.pwnedpasswords.com/range/"+digest.slice(0,5),{headers:{"Add-Padding":"true","User-Agent":"BruA1-Account-Security"},redirect:"manual"});
 if(!r.ok)throw Error("Password screening unavailable");
 const body=await r.text();if(body.length>100000||!body.trim())throw Error("Invalid screening response");
 const rows=body.trim().split(/\r?\n/);if(rows.some(x=>!/^[A-F0-9]{35}:\d+$/i.test(x)))throw Error("Invalid screening response");
 return rows.some(x=>x.slice(0,35).toUpperCase()===digest.slice(5)&&Number(x.slice(36))>0);
}
async function human(env,token){
 if(typeof token!=="string"||!token||token.length>2048)return false;
 const r=await fetch("https://challenges.cloudflare.com/turnstile/v0/siteverify",{method:"POST",body:new URLSearchParams({secret:env.CUSTOMER_TURNSTILE_SECRET,response:token})});
 if(!r.ok)return false;const x=await r.json();return x.success===true&&x.hostname==="brua1.com"&&x.action==="customer_auth";
}
export async function customerRoute(request,env,{verifyHuman=human,screen=breached,now=Math.floor(Date.now()/1000)}={}){
 const u=new URL(request.url),p=u.pathname;
 if(u.origin!==ORIGIN)return response(403,{error:"Origin not allowed"});
 if(env.CUSTOMER_AUTH_ENABLED!=="true"||env.CUSTOMER_EMAIL_ALL_RECIPIENTS_VERIFIED!=="true"||!env.NETWORK_DB||!env.CUSTOMER_TURNSTILE_SITE_KEY||!env.CUSTOMER_TURNSTILE_SECRET||typeof env.CUSTOMER_AUTH_EMAIL?.send!=="function")return response(503,{error:"Customer accounts are not open yet"});
 const db=env.NETWORK_DB;
 if(request.headers.has("Authorization"))return response(403,{error:"Customer cookie required"});
 if(request.method==="GET"&&p==="/api/customer/config")return response(200,{enabled:true,siteKey:env.CUSTOMER_TURNSTILE_SITE_KEY,termsVersion:CUSTOMER_TERMS,communityEmailLink:true,privateArtistProfile:true,publicArtistDirectory:true,communitySignupHandoff:true});
 if(request.method==="GET"&&p==="/api/customer/artist-directory"){try{const raw=u.searchParams.get("page")??"0";if(!/^\d{1,4}$/.test(raw))return response(400,{error:"Invalid directory page"});const q=await db.prepare("SELECT p.name,p.genre,p.bio FROM listening_artists p JOIN network_members m ON m.id=p.member_id JOIN network_password_accounts a ON a.member_id=p.member_id LEFT JOIN listening_profile_holds h ON h.member_id=p.member_id WHERE p.visible=1 AND m.status=\'ACTIVE\' AND a.verified_at>0 AND h.member_id IS NULL ORDER BY p.name COLLATE NOCASE,p.member_id LIMIT 25 OFFSET ?").bind(Number(raw)*24).all();const rows=q.results??[];return response(200,{artists:rows.slice(0,24),more:rows.length>24});}catch{return response(503,{error:"Directory temporarily unavailable"});}}
 const token=sessionFrom(request);
 if(request.method==="GET"&&p==="/api/customer/soundlab-beta-request"){if(request.headers.get("Sec-Fetch-Site")==="cross-site")return response(403,{error:"Cross-origin request rejected"});try{return await betaRequest(db,token,now)}catch{return response(503,{error:"Beta request unavailable"})}}
 if(request.method==="GET"&&p==="/api/customer/artist-profile"){try{return await artistProfile(db,token,now)}catch{return response(503,{error:"Artist profile unavailable"})}}
 if(request.method==="GET"&&p==="/api/customer/me"){
  if(!token)return response(401,{error:"Sign in required"});
  const row=await db.prepare("SELECT m.id,m.display_name,a.email FROM network_sessions s JOIN network_members m ON m.id=s.member_id JOIN network_password_accounts a ON a.member_id=m.id WHERE s.token_hash=? AND s.expires_at>? AND s.revoked_at IS NULL AND m.status='ACTIVE'").bind(hash(token),now).first();
  return row?response(200,{customer:{id:row.id,displayName:row.display_name,email:row.email}}):response(401,{error:"Sign in required"});
 }
 if(request.method!=="POST")return response(405,{error:"POST required"});
 if(request.headers.get("Origin")!==ORIGIN||request.headers.get("X-BruA1-Request")!=="1"||request.headers.get("Sec-Fetch-Site")==="cross-site")return response(403,{error:"Cross-origin request rejected"});
 let x;try{x=await read(request)}catch{return response(400,{error:"Invalid request"})}
 try{
  if(p==="/api/customer/artist-profile")return await artistProfile(db,token,now,x);
  if(p==="/api/customer/soundlab-beta-request")return await betaRequest(db,token,now,x);
  if(p==="/api/customer/logout"){if(token)await logout(db,token,now);return response(200,{loggedOut:true},cookie("",0));}
  if(p==="/api/customer/confirm-registration"){
   if(token)return response(409,{error:"Already signed in; reopen your account page"});
   const r=await completeCustomerSignup(db,x.confirmation,pendingFrom(request),now);
   const res=sessionResponse(r,now);if(r.status<400)res.headers.append("Set-Cookie",pendingCookie(""));return res;
  }
  if(!["/api/customer/start-registration","/api/customer/email-code","/api/customer/register","/api/customer/link","/api/customer/login","/api/customer/reset"].includes(p))return response(404,{error:"Not found"});
  if(!await verifyHuman(env,x.challengeToken))return response(403,{error:"Human verification required"});
  const ip=request.headers.get("CF-Connecting-IP")||"unknown";
  if(p==="/api/customer/start-registration"){
   if(token)return response(409,{error:"Already signed in"});
   try{if(await screen(x.password))return response(400,{error:"Choose a different password of at least 15 characters"});}
   catch{return response(503,{error:"Password safety screening is temporarily unavailable. Please try again later.",reference:"AUTH-SCREEN"});}
   const r=await beginCustomerSignup(db,emailEnv(env),x,now,ip,confirmMail);
   return r.status>=400&&r.status!==503?response(r.status,r.data):response(200,{message:"If eligible, a verification email will arrive."},r.browser?pendingCookie(r.browser):undefined);
  }
  if(p==="/api/customer/email-code"){
   if(!["signup","reset","upgrade"].includes(x.purpose))return response(400,{error:"Invalid request"});
   const legacy=x.purpose==="upgrade"?await legacyCustomerMember(db,x.accessKey):null;
   if(x.purpose==="upgrade"&&!legacy)return response(401,{error:"Existing member access required"});
   const adapter={send:async m=>{const r=await env.CUSTOMER_AUTH_EMAIL.send({...m,from:"accounts@notify.brua1.com"});if(!r?.messageId)throw Error("Email acceptance unavailable")}};
   const r=await emailChallenge(db,{...env,NETWORK_PASSWORD_AUTH_ENABLED:"true",NETWORK_AUTH_EMAIL:adapter},x,now,ip,legacy?.id||null,"customer",x.purpose==="signup"&&x.delivery==="link" ? code=>({subject:"Confirm your BruA1 email",text:"Confirm your email to finish creating your BruA1 community account:\n\n"+ORIGIN+"/customer-account?view=community#confirm="+code+"\n\nThis link expires in 15 minutes. If you didn’t request it, ignore this email."}) : null);
   // Keep eligible and ineligible email responses identical, including sender failure.
   return r.status===503?response(200,{message:"If eligible, a verification email will arrive."}):response(r.status,r.data);
  }
  if(p!=="/api/customer/login"){
   try{if(await screen(x.password))return response(400,{error:"Choose a different password of at least 15 characters"});}
   catch{return response(503,{error:"Password safety screening is temporarily unavailable. Please try again later.",reference:"AUTH-SCREEN"});}
  }
  const r=p==="/api/customer/register"?await customerRegister(db,x,now):p==="/api/customer/link"?await customerLink(db,x,now):p==="/api/customer/reset"?await changePassword(db,x,now,null,"customer"):await passwordLogin(db,x,now,ip,"customer");
  if(r.status<400&&token)await logout(db,token,now);
  return sessionResponse(r,now);
 }catch(e){return response(503,{error:"Account service unavailable. Try again later.",reference:e instanceof PasswordRuntimeError?"AUTH-KDF":"AUTH-BACKEND"});}
}
