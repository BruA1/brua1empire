// Local simulator only. Not allowlisted or deployed. All inputs and outbound mail are synthetic.
import {emailChallenge,customerRegister,passwordLogin,changePassword,scopedHash} from "../../workers/brua1-music-network/password-auth.mjs";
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
  return Response.json(out);
 }catch(e){return Response.json({...out,error:e.constructor.name},{status:500});}
}};