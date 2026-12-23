// Optional second barrier for the protected, real-bot pilot. Never trust a bare
// client ID or an unsigned Access header. No fallback to bearer-only on a real hostname.
const b64=s=>Uint8Array.from(atob(s.replace(/-/g,'+').replace(/_/g,'/').padEnd(Math.ceil(s.length/4)*4,'=')),c=>c.charCodeAt(0));
const parse=s=>JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(b64(s)));
const domain=/^https:\/\/[a-z0-9-]+\.cloudflareaccess\.com$/;
let cache;
async function remoteKeys(issuer,now){
 if(cache?.issuer===issuer&&cache.exp>now)return cache.keys;
 const r=await fetch(issuer+'/cdn-cgi/access/certs',{redirect:'error'});
 if(!r.ok)throw Error('Access signing keys unavailable');
 const j=await r.json();if(!Array.isArray(j.keys)||j.keys.length>20)throw Error('Unexpected signing keys');
 cache={issuer,exp:now+300,keys:j.keys};return j.keys;
}
export async function matchingAccessClient(req,env,role,now,loadKeys=remoteKeys) {
 try {
  const issuer=env.COO_ACCESS_ISSUER,audience=env.COO_ACCESS_AUDIENCE;
  if(!domain.test(issuer??'')||!(/^[a-f0-9]{64}$/).test(audience??''))return false;
  const map=JSON.parse(env.COO_ACCESS_CLIENT_IDS??'{}');
  // Every role must have a distinct Access identity. No wildcard.
  if(typeof map!=='object'||!map||Array.isArray(map)||Object.keys(map).length!==9||new Set(Object.values(map)).size!==9||Object.values(map).some(x=>typeof x!=='string'||x.length<8||x.length>200)||!Object.hasOwn(map,role))return false;
  const t=req.headers.get('Cf-Access-Jwt-Assertion')??'';
  if(t.length>8192||!(/^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/).test(t))return false;
  const [h,p,s]=t.split('.'),head=parse(h),payload=parse(p);
  if(head.alg!=='RS256'||typeof head.kid!=='string'||head.kid.length>200||payload.iss!==issuer||payload.type!=='app'||payload.common_name!==map[role]||!(payload.aud===audience||Array.isArray(payload.aud)&&payload.aud.includes(audience))||!Number.isSafeInteger(payload.exp)||payload.exp<=now||!Number.isSafeInteger(payload.iat)||payload.iat>now+30||(payload.nbf!==undefined&&(!Number.isSafeInteger(payload.nbf)||payload.nbf>now)))return false;
  let keys=await loadKeys(issuer,now);
  let jwk=keys.find(x=>x.kid===head.kid&&x.kty==='RSA');
  if(!jwk&&loadKeys===remoteKeys){cache=null;keys=await loadKeys(issuer,now);jwk=keys.find(x=>x.kid===head.kid&&x.kty==='RSA')}
  if(!jwk)return false;
  const key=await crypto.subtle.importKey('jwk',jwk,{name:'RSASSA-PKCS1-v1_5',hash:'SHA-256'},false,['verify']);
  return await crypto.subtle.verify('RSASSA-PKCS1-v1_5',key,b64(s),new TextEncoder().encode(h+'.'+p));
 }catch{return false}
}

