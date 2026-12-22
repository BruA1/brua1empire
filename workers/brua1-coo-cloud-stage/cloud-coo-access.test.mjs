import {test} from 'node:test';
import assert from 'node:assert/strict';
import {matchingAccessClient} from './cloud-coo-access.mjs';
const now=1800000000;
const issuer='https://example.cloudflareaccess.com';
const audience='a'.repeat(64);
const roles=['music_production','daily_affirmations','quality_control','music_theory','publishing','digital_asset','amazon_kdp','audience','website_seo'];
const map=Object.fromEntries(roles.map((r,i)=>[r,'fake-client-'+i]));
const env={COO_ACCESS_ISSUER:issuer,COO_ACCESS_AUDIENCE:audience,COO_ACCESS_CLIENT_IDS:JSON.stringify(map)};
const kp=await crypto.subtle.generateKey({name:'RSASSA-PKCS1-v1_5',modulusLength:2048,publicExponent:new Uint8Array([1,0,1]),hash:'SHA-256'},true,['sign','verify']);
const jwk={...await crypto.subtle.exportKey('jwk',kp.publicKey),kid:'test-key'};
const load=async()=>[jwk];
const b64=v=>Buffer.from(typeof v==='string'?v:JSON.stringify(v)).toString('base64url');
async function jwt(changes={},header={}){const h=b64({alg:'RS256',kid:'test-key',...header}),p=b64({iss:issuer,aud:[audience],type:'app',common_name:map.website_seo,iat:now-30,exp:now+60,...changes});const sig=await crypto.subtle.sign('RSASSA-PKCS1-v1_5',kp.privateKey,new TextEncoder().encode(h+'.'+p));return h+'.'+p+'.'+Buffer.from(sig).toString('base64url')}
const req=t=>new Request('https://mcp.example.com/cloud-stage/mcp',{headers:t?{'Cf-Access-Jwt-Assertion':t}:{}});
test('signed Access token bound to same bot identity',async()=>{
 const t=await jwt();assert.equal(await matchingAccessClient(req(t),env,'website_seo',now,load),true);assert.equal(await matchingAccessClient(req(t),env,'audience',now,load),false);
});
test('missing, expired, wrong audience, issuer, type and tampered signature denied',async()=>{
 assert.equal(await matchingAccessClient(req(),env,'website_seo',now,load),false);
 for(const c of [{exp:now},{aud:['b'.repeat(64)]},{iss:'https://evil.cloudflareaccess.com'},{type:'org'},{iat:now+90}])assert.equal(await matchingAccessClient(req(await jwt(c)),env,'website_seo',now,load),false,c);
 const t=await jwt();const [h,p,s]=t.split('.');const changed=s[0]==='a'?'b':'a';assert.equal(await matchingAccessClient(req(h+'.'+p+'.'+changed+s.slice(1)),env,'website_seo',now,load),false);
 assert.equal(await matchingAccessClient(req(await jwt({}, {alg:'none'})),env,'website_seo',now,load),false);
});
