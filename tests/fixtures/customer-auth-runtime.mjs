// Local simulator only. Not allowlisted or deployed. All inputs and outbound mail are synthetic.
import {emailChallenge,customerRegister,passwordLogin,changePassword,scopedHash,customerLink} from "../../workers/brua1-music-network/password-auth.mjs";
import {login as legacyLogin} from "../../workers/brua1-music-network/auth.mjs";
export default {async fetch(req,env){
 const db=env.NETWORK_DB,now=Math.floor(Date.now()/1000),email="runtime-fixture@example.invalid",password="A disposable runtime fixture passphrase 123",next="Another disposable runtime fixture 456";
 let code;
 const mail={NETWORK_PASSWORD_AUTH_ENABLED:"true",NETWORK_AUTH_EMAIL:{send:async m=>{code=m.text.match(/[a-f0-9]{64}/)[0];}}};
 const out={};
 try{
  const issued=await emailChallenge(db,mail,{email,purpose:"signup"},now,"192.0.2.1",null,"customer");out.emailCode=issued.status;
  const input={email,displayName:"Runtime fixture",password,emailCode:code,acceptedTerms:true,termsVersion:"BRUA1-CUSTOMER-ACCOUNT-V1"};
  const start=Date.now(),created=await customerRegister(db,input,now);out.register=created.status;out.registrationMs=Date.now()-start;
  if(created.status!==201)return Response.json(out);
  out.replay=(await customerRegister(db,input,now)).status;
  const login=await passwordLogin(db,{email,password},now,"192.0.2.1","customer");out.login=login.status;
  out.resetCode=(await emailChallenge(db,mail,{email,purpose:"reset"},now,"192.0.2.1",null,"customer")).status;
  const reset=await changePassword(db,{email,emailCode:code,password:next},now,null,"customer");out.reset=reset.status;
  out.oldPassword=(await passwordLogin(db,{email,password},now,"192.0.2.1","customer")).status;
  out.newPassword=(await passwordLogin(db,{email,password:next},now,"192.0.2.1","customer")).status;
  const old=await db.prepare("SELECT revoked_at FROM network_sessions WHERE token_hash=?").bind(scopedHash(created.data.sessionToken,"customer")).first();out.revoked=old.revoked_at!==null;
  out.memberships=(await db.prepare("SELECT COUNT(*) n FROM network_memberships").first()).n;
  out.accounts=(await db.prepare("SELECT COUNT(*) n FROM network_password_accounts").first()).n;
  // Synthetic legacy identities in the local-only D1 simulator.
  const linkedEmail="linked-runtime@example.invalid",legacyId="runtime-legacy",otherId="runtime-other";
  const legacyKey="a".repeat(64),otherKey="b".repeat(64);
  for(const [id,key] of [[legacyId,legacyKey],[otherId,otherKey]]){
   await db.prepare("INSERT INTO network_members(id,display_name,status,created_at) VALUES(?,?,'ACTIVE',?)").bind(id,"Synthetic legacy",now).run();
   await db.prepare("INSERT INTO network_memberships(member_id,status,access_until,updated_at) VALUES(?,'TRIAL',?,?)").bind(id,now+86400,now).run();
   await db.prepare("INSERT INTO network_login_keys(key_hash,member_id,created_at) VALUES(?,?,?)").bind(scopedHash(key),id,now).run();
  }
  out.linkCode=(await emailChallenge(db,mail,{email:linkedEmail,purpose:"upgrade"},now,"192.0.2.2",legacyId,"customer")).status;
  const proof=code;
  out.otherCode=(await emailChallenge(db,mail,{email:linkedEmail,purpose:"upgrade"},now,"192.0.2.2",otherId,"customer")).status;
  const otherProof=code;
  const link={email:linkedEmail,password,accessKey:legacyKey,emailCode:proof,acceptedTerms:true,termsVersion:"BRUA1-CUSTOMER-ACCOUNT-V1"};
  out.wrongMember=(await customerLink(db,{...link,accessKey:otherKey},now)).status;
  out.link=(await customerLink(db,link,now)).status;
  out.duplicateLink=(await customerLink(db,{...link,accessKey:otherKey,emailCode:otherProof},now)).status;
  out.linkReplay=(await customerLink(db,link,now)).status;
  out.linkedIdentity=(await db.prepare("SELECT member_id FROM network_password_accounts WHERE email=?").bind(linkedEmail).first()).member_id===legacyId;
  out.linkedLegacyLogin=!!(await legacyLogin(db,legacyKey,now));
  out.unchangedOtherLogin=!!(await legacyLogin(db,otherKey,now));
  out.linkedResetCode=(await emailChallenge(db,mail,{email:linkedEmail,purpose:"reset"},now,"192.0.2.2",null,"customer")).status;
  out.linkedReset=(await changePassword(db,{email:linkedEmail,emailCode:code,password:next},now,null,"customer")).status;
  out.linkedLegacyAfterReset=!!(await legacyLogin(db,legacyKey,now));
  out.finalMembers=(await db.prepare("SELECT COUNT(*) n FROM network_members").first()).n;
  out.finalMemberships=(await db.prepare("SELECT COUNT(*) n FROM network_memberships").first()).n;
  out.finalAccounts=(await db.prepare("SELECT COUNT(*) n FROM network_password_accounts").first()).n;
  return Response.json(out);
 }catch(e){return Response.json({...out,error:e.constructor.name},{status:500});}
}};