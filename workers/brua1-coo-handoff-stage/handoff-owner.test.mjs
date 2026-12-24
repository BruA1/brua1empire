import {test} from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {readFileSync} from 'node:fs';
import {randomUUID,generateKeyPairSync,sign,createHash} from 'node:crypto';
import {ownerHandoff} from './handoff-owner.mjs';
import {handoffOwnerStage} from './handoff-ui.mjs';
const now=1798073000, origin='https://owner-stage.example.test', issuer='https://test-owner.cloudflareaccess.com',aud='a'.repeat(64),email='owner@example.test';
const {privateKey,publicKey}=generateKeyPairSync('rsa',{modulusLength:2048});
const jwk={...publicKey.export({format:'jwk'}),kid:'test-key',alg:'RS256'};
const b64=x=>Buffer.from(JSON.stringify(x)).toString('base64url');
function jwt(overrides={}){const u=b64({alg:'RS256',kid:'test-key'})+'.'+b64({iss:issuer,aud:[aud],sub:'owner',email,type:'app',iat:now-2,exp:now+3600,...overrides});return u+'.'+sign('RSA-SHA256',Buffer.from(u),privateKey).toString('base64url')}
const h=x=>createHash('sha256').update(x).digest('hex');
function fixture(){
 const dbs=new DatabaseSync(':memory:'); dbs.exec('CREATE TABLE cloud_coo_control(singleton INTEGER PRIMARY KEY,enabled INTEGER,fresh_after INTEGER);INSERT INTO cloud_coo_control VALUES(1,1,1798072000)');
 dbs.exec(readFileSync(new URL('./handoff-schema.sql',import.meta.url),'utf8'));
 const db={prepare(sql){return{bind(...args){return{async first(){return dbs.prepare(sql).get(...args)??null},async all(){return{results:dbs.prepare(sql).all(...args)}},async run(){const r=dbs.prepare(sql).run(...args);return{success:true,meta:{changes:Number(r.changes)}}}}}}}};
 const env={COMMAND_DB:db,OWNER_ADMIN_ORIGIN:origin,OS_COO_HANDOFF_STAGE_ENABLED:'true',OWNER_ACCESS_ISSUER_SHA256:h(issuer),OWNER_ACCESS_AUD_SHA256:h(aud),OWNER_EMAIL_SHA256:h(email)};
 const opts={now,transport:async(url)=>{assert.equal(url,issuer+'/cdn-cgi/access/certs');return Response.json({keys:[jwk]})}};
 async function call(body,token=jwt(),headers={},path='/api/coo-handoff'){return ownerHandoff(new Request(origin+path,{method:body?'POST':'GET',headers:{'Cf-Access-Jwt-Assertion':token,Origin:origin,'Content-Type':'application/json',...headers},...(body?{body:JSON.stringify(body)}:{})}),env,opts)}
 return {dbs,env,call,opts};
}
const grant=()=>({action:'grant',grantId:'grant-'+randomUUID(),scope:'private_readiness_qa_preview_v1',durationHours:72,dailyLimit:9});
test('owner JWT, exact scope, replay ID, read-only projection and revocation',async()=>{const f=fixture(),x=grant();assert.equal((await f.call(x)).status,201);assert.equal((await f.call(x)).status,200);assert.equal((await f.call({...x,dailyLimit:10})).status,409);assert.equal((await f.call(grant())).status,409);const s=await (await f.call()).json();assert.equal(s.grants.length,1);assert.equal(s.grants[0].active,true);assert.equal(s.jobs.length,0);const r=await (await f.call({action:'revoke',grantId:x.grantId})).json();assert.equal(r.revoked,true);assert.equal((await(await f.call()).json()).grants[0].active,false);assert.equal((await f.call(grant())).status,201);});
test('denies wrong signed user, forged header, cross-site, inactive stage and malformed scope',async()=>{const f=fixture(),x=grant();assert.equal((await f.call(x,jwt({email:'intruder@example.test'}))).status,403);assert.equal((await f.call(x,'forged.jwt.signature')).status,403);assert.equal((await f.call(x,jwt(),{Origin:'https://evil.example'})).status,403);assert.equal((await f.call(x,jwt(),{'Sec-Fetch-Site':'cross-site'})).status,403);assert.equal((await f.call({...x,scope:'publish'})).status,400);assert.equal((await f.call({...x,owner:'fake'})).status,400);assert.equal((await f.call({...x,durationHours:73})).status,400);assert.equal((await f.call(x,jwt(),{},'/api/coo-handoff?scope=all')).status,404);f.env.OS_COO_HANDOFF_STAGE_ENABLED='false';assert.equal((await f.call(x)).status,404);assert.equal(f.dbs.prepare('SELECT count(*) n FROM coo_handoff_grants').get().n,0);});

test('owner UI has explicit unchecked consent, stage label and restrictive CSP; signed out fails',async()=>{
 const f=fixture();const req=new Request(origin+'/handoff-stage',{headers:{'Cf-Access-Jwt-Assertion':jwt()}});
 const response=await handoffOwnerStage(req,f.env,f.opts);assert.equal(response.status,200);assert.match(response.headers.get('Content-security-policy'),/frame-ancestors 'none'/);
 const body=await response.text();assert.match(body,/STAGING ONLY/);assert.match(body,/id="consent" required/);assert.match(body,/Authorize private handoffs/);
 assert.equal((await handoffOwnerStage(new Request(origin+'/handoff-stage'),f.env,f.opts)).status,403);
});
