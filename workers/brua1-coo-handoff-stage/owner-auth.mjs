// Verify Cloudflare Access application JWTs, never trust an identity header alone.
const decode=s=>{if(!/^[A-Za-z0-9_-]+$/.test(s))throw Error("Invalid JWT");return Uint8Array.from(atob(s.replace(/-/g,"+").replace(/_/g,"/").padEnd(Math.ceil(s.length/4)*4,"=")),c=>c.charCodeAt(0));};
const parse=s=>JSON.parse(new TextDecoder("utf-8",{fatal:true}).decode(decode(s)));
export async function authorized(request,env,{transport=fetch,now=Math.floor(Date.now()/1000)}={}){
 try{
  const jwt=request.headers.get("Cf-Access-Jwt-Assertion")||"";
  if(jwt.length>16384)return false;
  const parts=jwt.split(".");if(parts.length!==3)return false;
  const h=parse(parts[0]),p=parse(parts[1]);
  const digest=async v=>Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",new TextEncoder().encode(v))),x=>x.toString(16).padStart(2,"0")).join("");
  const pinNames=["OWNER_ACCESS_ISSUER_SHA256","OWNER_ACCESS_AUD_SHA256","OWNER_EMAIL_SHA256"];
  const pinMode=pinNames.some(k=>env[k]!==undefined);
  const issuer=pinMode?p.iss:env.OWNER_ACCESS_ISSUER;
  if(typeof issuer!=="string"||!/^https:\/\/[a-z0-9-]+\.cloudflareaccess\.com$/.test(issuer))return false;
  if(h.alg!=="RS256"||typeof h.kid!=="string"||h.kid.length>128||p.iss!==issuer||!Array.isArray(p.aud)||p.aud.length>16||!p.aud.every(a=>typeof a==="string"&&/^[a-f0-9]{64}$/i.test(a))||p.type!=="app"||typeof p.sub!=="string"||!p.sub||typeof p.email!=="string"||!p.email.includes("@")||!Number.isSafeInteger(p.exp)||p.exp<=now||!Number.isSafeInteger(p.iat)||p.iat>now+30||(p.nbf!==undefined&&(!Number.isSafeInteger(p.nbf)||p.nbf>now)))return false;
  if(pinMode){
   if(!pinNames.every(k=>typeof env[k]==="string"&&/^[a-f0-9]{64}$/.test(env[k])))return false;
   if(await digest(issuer)!==env.OWNER_ACCESS_ISSUER_SHA256||await digest(p.email.trim().toLowerCase())!==env.OWNER_EMAIL_SHA256)return false;
   const hashes=await Promise.all(p.aud.map(digest));if(!hashes.includes(env.OWNER_ACCESS_AUD_SHA256))return false;
  }else{
   const aud=env.OWNER_ACCESS_AUD,email=env.OWNER_EMAIL;
   if(!(/^[a-f0-9]{64}$/i.test(aud||""))||typeof email!=="string"||!email.includes("@")||!p.aud.includes(aud)||p.email.toLowerCase()!==email.trim().toLowerCase())return false;
  }
  const res=await transport(issuer+"/cdn-cgi/access/certs",{redirect:"manual",headers:{Accept:"application/json"}});
  if(!res.ok)return false;const keys=(await res.json()).keys;if(!Array.isArray(keys))return false;
  const candidates=keys.filter(k=>k.kid===h.kid&&k.kty==="RSA"&&(!k.alg||k.alg==="RS256"));if(candidates.length!==1)return false;
  const key=await crypto.subtle.importKey("jwk",candidates[0],{name:"RSASSA-PKCS1-v1_5",hash:"SHA-256"},false,["verify"]);
  return await crypto.subtle.verify("RSASSA-PKCS1-v1_5",key,decode(parts[2]),new TextEncoder().encode(parts[0]+"."+parts[1]));
 }catch{return false;}
}
