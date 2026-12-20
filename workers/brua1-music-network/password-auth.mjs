import {scrypt,timingSafeEqual,createHash} from "node:crypto";
import {Buffer} from "node:buffer";
import {BETA_LIMIT} from "./founding-beta.mjs";
export const PASSWORD_TERMS="BRUA1-FOUNDING-BETA-V2";
const hex=bytes=>Buffer.from(bytes).toString("hex");
const random=(n=32)=>hex(crypto.getRandomValues(new Uint8Array(n)));
const hash=x=>createHash("sha256").update(x).digest("hex");
// Domain separation prevents storefront cookies and proof codes from being used as legacy bearer credentials.
export const scopedHash=(raw,scope="network")=>hash(scope==="customer"?"brua1-customer-v1:"+raw:raw);
const stmt=(db,sql,...a)=>db.prepare(sql).bind(...a);
const first=(db,sql,...a)=>stmt(db,sql,...a).first();
const validCode=x=>typeof x==="string"&&/^[a-f0-9]{64}$/.test(x);
const emailOf=x=>{if(typeof x!=="string")return null;const e=x.trim().toLowerCase();return e.length<=254&&/^[a-z0-9.!#$%&'*+/=?^_`{|}~-]+@[a-z0-9](?:[a-z0-9.-]*[a-z0-9])?\.[a-z]{2,63}$/.test(e)&&!e.includes("..")?e:null;};
const validPassword=p=>typeof p==="string"&&p.length>=15&&p.length<=128&&Buffer.byteLength(p)<=512;
export class PasswordRuntimeError extends Error {}
const derive=async(password,salt)=>{try{return await new Promise((resolve,reject)=>scrypt(password,Buffer.from(salt,"hex"),32,{N:32768,r:8,p:3,maxmem:64*1024*1024},(err,key)=>err?reject(err):resolve(hex(key))));}catch{throw new PasswordRuntimeError("Password computation unavailable");}};
const reject=(status,error)=>({status,data:{error}});
const ok=(data,status=200)=>({status,data});
export function passwordReady(env){return env.NETWORK_PASSWORD_AUTH_ENABLED==="true"&&typeof env.NETWORK_AUTH_EMAIL?.send==="function";}
export async function emailChallenge(db,env,input,now,ip,memberId=null,scope="network",formatEmail=null,beforeDelivery=null){
 const email=emailOf(input.email),purpose=input.purpose;
 if(!email||!["signup","upgrade","reset"].includes(purpose)||((purpose==="upgrade")!==!!memberId))return reject(400,"Invalid email or request");
 if(!passwordReady(env))return reject(503,"Email verification is unavailable");
 const id=crypto.randomUUID(),code=random(),ipHash=hash(ip||"unknown");
 await stmt(db,"DELETE FROM network_email_challenges WHERE created_at<?",now-86400).run();
 // Bound all send attempts, including failed deliveries. Do not reveal whether an email has an account.
 const result=await stmt(db,"INSERT INTO network_email_challenges(id,email,purpose,member_id,code_hash,ip_hash,created_at,expires_at) SELECT ?,?,?,?,?,?,?,? WHERE (SELECT COUNT(*) FROM network_email_challenges WHERE email=? AND created_at>?)<3 AND (SELECT COUNT(*) FROM network_email_challenges WHERE ip_hash=? AND created_at>?)<8 AND (SELECT COUNT(*) FROM network_email_challenges WHERE created_at>?)<50",id,email,purpose,memberId,scopedHash(code,scope),ipHash,now,now+900,email,now-3600,ipHash,now-3600,now-86400).run();
 if(result.meta?.changes!==1)return reject(429,"Too many requests; try later");
 const existing=await first(db,"SELECT member_id FROM network_password_accounts WHERE email=?",email);
 const linked=purpose==="upgrade"?await first(db,"SELECT member_id FROM network_password_accounts WHERE member_id=?",memberId):null;
 const eligible=purpose==="reset"?!!existing:!existing&&!linked;
 if(eligible){
  if(beforeDelivery)await beforeDelivery(id,now+900);
  try{await env.NETWORK_AUTH_EMAIL.send({from:"accounts@brua1.com",to:email,...(formatEmail?formatEmail(code):{subject:"Your BruA1 verification code",text:"Enter this code on BruA1.com within 15 minutes. Do not share it with anyone.\n\n"+code+"\n\nIf you did not request this code, ignore this message."})});}
  catch{return reject(503,"Verification email could not be sent");}
 }
 return ok({sent:true,message:"If eligible, a verification email will arrive."});
}
async function challenge(db,email,purpose,code,now,memberId=null,scope="network"){
 if(!validCode(code))return null;
 return first(db,"SELECT id FROM network_email_challenges WHERE email=? AND purpose=? AND member_id IS ? AND code_hash=? AND expires_at>? AND used_at IS NULL",email,purpose,memberId,scopedHash(code,scope),now);
}
export const CUSTOMER_TERMS="BRUA1-CUSTOMER-ACCOUNT-V1";
export async function customerRegister(db,input,now){
 const email=emailOf(input.email),name=typeof input.displayName==="string"?input.displayName.trim():"";
 if(!email||!validPassword(input.password)||!name||name.length>80||input.acceptedTerms!==true||input.termsVersion!==CUSTOMER_TERMS)return reject(400,"Valid email, password, name and consent required");
 const proof=await challenge(db,email,"signup",input.emailCode,now,null,"customer");
 if(!proof)return reject(400,"Invalid or expired verification code");
 const salt=random(16),digest=await derive(input.password,salt);
 return finishCustomerRegistration(db,{email,name,salt,digest,proofId:proof.id},now);
}
const pendingHash=v=>scopedHash("pending-signup:"+v,"customer");
export async function beginCustomerSignup(db,env,input,now,ip,formatEmail){
 const email=emailOf(input.email),name=typeof input.displayName==="string"?input.displayName.trim():"";
 if(!email||!validPassword(input.password)||!name||name.length>80||input.acceptedTerms!==true||input.termsVersion!==CUSTOMER_TERMS)return reject(400,"Valid email, password, name and consent required");
 const browser=random();
 await stmt(db,"DELETE FROM customer_pending_signups WHERE expires_at<=?",now).run();
 const r=await emailChallenge(db,env,{email,purpose:"signup"},now,ip,null,"customer",formatEmail,async(id,expires)=>{const salt=random(16),digest=await derive(input.password,salt);await stmt(db,"INSERT INTO customer_pending_signups(challenge_id,browser_hash,display_name,password_hash,salt,expires_at) VALUES(?,?,?,?,?,?)",id,pendingHash(browser),name,digest,salt,expires).run();});
 return {...r,browser};
}
export async function completeCustomerSignup(db,code,browser,now){
 if(!validCode(code)||!validCode(browser))return reject(409,"Open this link in the browser where you signed up, or finish signup below");
 const r=await first(db,"SELECT p.challenge_id,p.display_name,p.password_hash,p.salt,c.email FROM customer_pending_signups p JOIN network_email_challenges c ON c.id=p.challenge_id WHERE p.browser_hash=? AND p.expires_at>? AND c.code_hash=? AND c.purpose='signup' AND c.member_id IS NULL AND c.used_at IS NULL AND c.expires_at>?",pendingHash(browser),now,scopedHash(code,"customer"),now);
 if(!r)return reject(409,"This link can’t sign you in automatically. Finish signup below or request a new link");
 return finishCustomerRegistration(db,{email:r.email,name:r.display_name,salt:r.salt,digest:r.password_hash,proofId:r.challenge_id,pending:true},now);
}
async function finishCustomerRegistration(db,{email,name,salt,digest,proofId,pending=false},now){
 const id=crypto.randomUUID(),sessionToken=random(),expiresAt=now+43200;
 const queries=[
  stmt(db,"INSERT INTO network_members(id,display_name,status,created_at) SELECT ?,?,'ACTIVE',? WHERE NOT EXISTS(SELECT 1 FROM network_password_accounts WHERE email=?) AND EXISTS(SELECT 1 FROM network_email_challenges WHERE id=? AND used_at IS NULL AND expires_at>?)",id,name,now,email,proofId,now),
  stmt(db,"INSERT INTO network_password_accounts(member_id,email,password_hash,salt,verified_at,updated_at) SELECT id,?,?,?,?,? FROM network_members WHERE id=?",email,digest,salt,now,now,id),
  stmt(db,"INSERT INTO customer_account_consents(member_id,terms_version,accepted_at) SELECT id,?,? FROM network_members WHERE id=?",CUSTOMER_TERMS,now,id),
  stmt(db,"INSERT INTO network_sessions(token_hash,member_id,expires_at) SELECT ?,id,? FROM network_members WHERE id=?",scopedHash(sessionToken,"customer"),expiresAt,id),
  stmt(db,"UPDATE network_email_challenges SET used_at=? WHERE id=? AND EXISTS(SELECT 1 FROM network_members WHERE id=?)",now,proofId,id)
 ];
 if(pending)queries.push(stmt(db,"DELETE FROM customer_pending_signups WHERE challenge_id=? AND EXISTS(SELECT 1 FROM network_members WHERE id=?)",proofId,id));
 const rows=await db.batch(queries);
 if(rows[0]?.meta?.changes!==1)return reject(409,"Registration unavailable; sign in or request a new code");
 if(rows.some(r=>r.meta?.changes!==1))throw Error("Registration incomplete");
 return ok({sessionToken,expiresAt},201);
}
// Preserve legacy account identity, entitlements, profile and access key.
export async function legacyCustomerMember(db,key){
 if(!validCode(key))return null;
 return first(db,"SELECT m.id FROM network_login_keys k JOIN network_members m ON m.id=k.member_id JOIN network_memberships s ON s.member_id=m.id WHERE k.key_hash=? AND k.revoked_at IS NULL AND m.status='ACTIVE'",hash(key));
}
export async function customerLink(db,input,now){
 const email=emailOf(input.email),key=input.accessKey;
 if(!email||!validPassword(input.password)||!validCode(key)||input.acceptedTerms!==true||input.termsVersion!==CUSTOMER_TERMS)return reject(400,"Valid access key, email, password and consent required");
 const member=await legacyCustomerMember(db,key);
 if(!member)return reject(401,"Existing member access required");
 const id=member.id,proof=await challenge(db,email,"upgrade",input.emailCode,now,id,"customer");
 if(!proof)return reject(400,"Invalid or expired verification code");
 const salt=random(16),digest=await derive(input.password,salt),sessionToken=random(),expiresAt=now+43200;
 const rows=await db.batch([
  stmt(db,"INSERT INTO network_password_accounts(member_id,email,password_hash,salt,verified_at,updated_at) SELECT m.id,?,?,?,?,? FROM network_members m WHERE m.id=? AND m.status='ACTIVE' AND EXISTS(SELECT 1 FROM network_login_keys WHERE key_hash=? AND member_id=m.id AND revoked_at IS NULL) AND EXISTS(SELECT 1 FROM network_email_challenges WHERE id=? AND used_at IS NULL AND expires_at>?) AND NOT EXISTS(SELECT 1 FROM network_password_accounts WHERE member_id=m.id OR email=?)",email,digest,salt,now,now,id,hash(key),proof.id,now,email),
  stmt(db,"INSERT INTO customer_account_consents(member_id,terms_version,accepted_at) SELECT member_id,?,? FROM network_password_accounts WHERE member_id=? AND password_hash=?",CUSTOMER_TERMS,now,id,digest),
  stmt(db,"INSERT INTO network_sessions(token_hash,member_id,expires_at) SELECT ?,member_id,? FROM network_password_accounts WHERE member_id=? AND password_hash=?",scopedHash(sessionToken,"customer"),expiresAt,id,digest),
  stmt(db,"UPDATE network_email_challenges SET used_at=? WHERE id=? AND EXISTS(SELECT 1 FROM network_password_accounts WHERE member_id=? AND password_hash=?)",now,proof.id,id,digest)
 ]);
 if(rows[0]?.meta?.changes!==1)return reject(409,"Account already linked or verification unavailable");
 if(rows.some(row=>row.meta?.changes!==1))throw Error("Account link incomplete");
 return ok({sessionToken,expiresAt});
}
export async function passwordRegister(db,input,now){
 const email=emailOf(input.email),name=typeof input.displayName==="string"?input.displayName.trim():"";
 if(!email||!validPassword(input.password)||!name||name.length>80||input.acceptedTerms!==true||input.adultConfirmed!==true||input.termsVersion!==PASSWORD_TERMS)return reject(400,"Valid email, password, name and consent required");
 const proof=await challenge(db,email,"signup",input.emailCode,now);
 if(!proof)return reject(400,"Invalid or expired verification code");
 const id=crypto.randomUUID(),salt=random(16),digest=await derive(input.password,salt),sessionToken=random(),sessionHash=hash(sessionToken),expiresAt=now+43200;
 // Atomic D1 batch. Unique email + consumed proof + cap checked in the same transaction.
 const rows=await db.batch([
  stmt(db,"INSERT INTO network_members(id,display_name,status,created_at) SELECT ?,?,'ACTIVE',? WHERE (SELECT COUNT(*) FROM network_founding_members)<? AND NOT EXISTS(SELECT 1 FROM network_password_accounts WHERE email=?) AND EXISTS(SELECT 1 FROM network_email_challenges WHERE id=? AND used_at IS NULL AND expires_at>?)",id,name,now,BETA_LIMIT,email,proof.id,now),
  stmt(db,"INSERT INTO network_password_accounts(member_id,email,password_hash,salt,verified_at,updated_at) SELECT id,?,?,?,?,? FROM network_members WHERE id=?",email,digest,salt,now,now,id),
  stmt(db,"INSERT INTO network_founding_members(member_id,terms_version,accepted_at) SELECT id,?,? FROM network_members WHERE id=?",PASSWORD_TERMS,now,id),
  stmt(db,"INSERT INTO network_memberships(member_id,provider_subscription_id,status,access_until,updated_at) SELECT id,NULL,'TRIAL',4102444800,? FROM network_members WHERE id=?",now,id),
  stmt(db,"INSERT INTO network_sessions(token_hash,member_id,expires_at) SELECT ?,id,? FROM network_members WHERE id=?",sessionHash,expiresAt,id),
  stmt(db,"UPDATE network_email_challenges SET used_at=? WHERE id=? AND EXISTS(SELECT 1 FROM network_members WHERE id=?)",now,proof.id,id)
 ]);
 if(rows[0]?.meta?.changes!==1)return reject(409,"Registration unavailable; sign in or request a new code");
 if(rows.some(r=>r.meta?.changes!==1))throw Error("Registration incomplete");
 return ok({sessionToken,expiresAt,freeBeta:true},201);
}
export async function passwordLogin(db,input,now,ip,scope="network"){
 const email=emailOf(input.email);
 if(!email||!validPassword(input.password))return reject(401,"Invalid email or password");
 const ipHash=hash(ip||"unknown");
 await stmt(db,"DELETE FROM network_password_attempts WHERE created_at<?",now-86400).run();
 const limit=await stmt(db,"INSERT INTO network_password_attempts(id,email,ip_hash,created_at) SELECT ?,?,?,? WHERE (SELECT COUNT(*) FROM network_password_attempts WHERE email=? AND created_at>?)<8 AND (SELECT COUNT(*) FROM network_password_attempts WHERE ip_hash=? AND created_at>?)<30",crypto.randomUUID(),email,ipHash,now,email,now-900,ipHash,now-900).run();
 if(limit.meta?.changes!==1)return reject(429,"Too many attempts; try later");
 const row=await first(db,"SELECT a.member_id,a.password_hash,a.salt FROM network_password_accounts a JOIN network_members m ON m.id=a.member_id WHERE a.email=? AND m.status='ACTIVE'",email);
 const candidate=await derive(input.password,row?.salt||"0".repeat(32));
 if(!timingSafeEqual(Buffer.from(candidate,"hex"),Buffer.from(row?.password_hash||"0".repeat(64),"hex"))||!row)return reject(401,"Invalid email or password");
 const sessionToken=random(),expiresAt=now+43200;
 const result=await stmt(db,"INSERT INTO network_sessions(token_hash,member_id,expires_at) SELECT ?,a.member_id,? FROM network_password_accounts a JOIN network_members m ON m.id=a.member_id WHERE a.member_id=? AND a.password_hash=? AND m.status='ACTIVE' AND (SELECT COUNT(*) FROM network_sessions WHERE member_id=a.member_id AND expires_at>? AND revoked_at IS NULL)<10",scopedHash(sessionToken,scope),expiresAt,row.member_id,row.password_hash,now).run();
 if(result.meta?.changes!==1)return reject(401,"Sign-in unavailable");
 return ok({sessionToken,expiresAt});
}
export async function changePassword(db,input,now,memberId=null,scope="network"){
 const email=emailOf(input.email),purpose=memberId?"upgrade":"reset";
 if(!email||!validPassword(input.password))return reject(400,"Valid email and password required");
 const proof=await challenge(db,email,purpose,input.emailCode,now,memberId,scope);
 if(!proof)return reject(400,"Invalid or expired verification code");
 const salt=random(16),digest=await derive(input.password,salt),sessionToken=random(),sessionHash=scopedHash(sessionToken,scope),expiresAt=now+43200;
 const account=memberId?{member_id:memberId}:await first(db,"SELECT member_id FROM network_password_accounts WHERE email=?",email);
 if(!account)return reject(400,"Invalid or expired verification code");
 const id=account.member_id;
 // First consume only the matching proof for an active member; subsequent writes require this operation's unique hash.
 const guard="EXISTS(SELECT 1 FROM network_email_challenges WHERE id=? AND used_at IS NULL AND expires_at>?)";
 const statements=[memberId?
  stmt(db,"INSERT INTO network_password_accounts(member_id,email,password_hash,salt,verified_at,updated_at) SELECT id,?,?,?,?,? FROM network_members WHERE id=? AND status='ACTIVE' AND "+guard+" AND NOT EXISTS(SELECT 1 FROM network_password_accounts WHERE member_id=? OR email=?)",email,digest,salt,now,now,id,proof.id,now,id,email):
  stmt(db,"UPDATE network_password_accounts SET password_hash=?,salt=?,updated_at=? WHERE member_id=? AND email=? AND "+guard+" AND EXISTS(SELECT 1 FROM network_members WHERE id=? AND status='ACTIVE')",digest,salt,now,id,email,proof.id,now,id),
  stmt(db,"UPDATE network_email_challenges SET used_at=? WHERE id=? AND EXISTS(SELECT 1 FROM network_password_accounts WHERE member_id=? AND password_hash=?)",now,proof.id,id,digest),
  stmt(db,"UPDATE network_login_keys SET revoked_at=COALESCE(revoked_at,?) WHERE member_id=? AND ? != 'customer' AND EXISTS(SELECT 1 FROM network_password_accounts WHERE member_id=? AND password_hash=?)",now,id,scope,id,digest),
  stmt(db,"UPDATE network_sessions SET revoked_at=COALESCE(revoked_at,?) WHERE member_id=? AND EXISTS(SELECT 1 FROM network_password_accounts WHERE member_id=? AND password_hash=?)",now,id,id,digest),
  stmt(db,"INSERT INTO network_sessions(token_hash,member_id,expires_at) SELECT ?,member_id,? FROM network_password_accounts WHERE member_id=? AND password_hash=?",sessionHash,expiresAt,id,digest),
  stmt(db,"UPDATE network_email_challenges SET used_at=? WHERE email=? AND used_at IS NULL AND EXISTS(SELECT 1 FROM network_password_accounts WHERE member_id=? AND password_hash=?)",now,email,id,digest)];
 const results=await db.batch(statements);
 if(results[0]?.meta?.changes!==1)return reject(409,"Account already upgraded or verification unavailable");
 if(results[1]?.meta?.changes!==1||results[4]?.meta?.changes!==1)throw Error("Password change incomplete");
 return ok({sessionToken,expiresAt});
}
