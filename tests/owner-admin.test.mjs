import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {DatabaseSync} from 'node:sqlite';
import {route} from '../workers/brua1-owner-admin/index.mjs';
const pair=await crypto.subtle.generateKey({name:'RSASSA-PKCS1-v1_5',modulusLength:2048,publicExponent:new Uint8Array([1,0,1]),hash:'SHA-256'},true,['sign','verify']);
const key={...await crypto.subtle.exportKey('jwk',pair.publicKey),kid:'fixture',alg:'RS256'};
const issuer='https://fixture.cloudflareaccess.com',aud='a'.repeat(64),email='owner@example.invalid',now=Math.floor(Date.now()/1000);
const envBase={OWNER_ACCESS_ISSUER:issuer,OWNER_ACCESS_AUD:aud,OWNER_EMAIL:email};
const transport=async(u,o)=>{assert.equal(u,issuer+'/cdn-cgi/access/certs');assert.equal(o.redirect,'manual');return Response.json({keys:[key]})};
const opts={now,transport};
const encode=v=>Buffer.from(JSON.stringify(v)).toString('base64url');
async function token(overrides={},head={}){const h=encode({alg:'RS256',kid:'fixture',...head}),p=encode({iss:issuer,aud:[aud],sub:'fixture-user',email,type:'app',iat:now-10,exp:now+300,...overrides}),body=h+'.'+p;const sig=await crypto.subtle.sign('RSASSA-PKCS1-v1_5',pair.privateKey,new TextEncoder().encode(body));return body+'.'+Buffer.from(sig).toString('base64url')}
const valid=await token();
const req=(path='/',jwt=valid,method='GET',host='https://admin.brua1.com',extra={})=>new Request(host+path,{method,headers:{...(jwt?{'Cf-Access-Jwt-Assertion':jwt}:{}),...extra}});
function fixture(t){const db=new DatabaseSync(':memory:');t.after(()=>db.close());return db}
const schema=await readFile(new URL('../workers/brua1-music-network/schema.sql',import.meta.url),'utf8');
const registryMigrations=await Promise.all(['../workers/brua1-music-network/listening-schema.sql','../workers/brua1-owner-admin/soundlab-beta-admissions.sql','../workers/brua1-owner-admin/soundlab-beta-requests.sql'].map(p=>readFile(new URL(p,import.meta.url),'utf8')));
function populate(t){const db=fixture(t);db.exec(schema);for(const migration of registryMigrations)db.exec(migration);const add=db.prepare('INSERT INTO network_members VALUES(?,?,?,?)');add.run('member-a','Alpha <script>','ACTIVE',now-10);add.run('member-b','Beta','SUSPENDED',now-20);add.run('member-c','Gamma','ACTIVE',now-30);db.prepare('INSERT INTO network_founding_members VALUES(?,?,?)').run('member-a','fixture',now-10);db.prepare('INSERT INTO network_memberships VALUES(?,?,?,?,?)').run('member-a',null,'TRIAL',now+3600,now);db.prepare('INSERT INTO network_memberships VALUES(?,?,?,?,?)').run('member-c','fixture-provider','ACTIVE',now+3600,now);db.prepare('INSERT INTO network_subscription_ledger(member_id,provider_subscription_id,access_until,manual_hold,revision,updated_at) VALUES(?,?,?,?,?,?)').run('member-c','fixture-provider',now+3600,0,0,now);db.prepare('INSERT INTO network_login_keys VALUES(?,?,?,NULL)').run('x'.repeat(64),'member-a',now);db.prepare('INSERT INTO network_roles VALUES(?,?)').run('member-a','producer');db.prepare('INSERT INTO network_focused_roles VALUES(?,?)').run('member-a','finish_carpenter');db.prepare('INSERT INTO network_reports(id,reporter_id,target_kind,target_id,reason,created_at) VALUES(?,?,?,?,?,?)').run('fixture-report','member-a','profile','member-b','Private report',now);return {db,env:{...envBase,NETWORK_DB:{prepare(sql){assert.match(sql,/^SELECT\b/);const stmt=db.prepare(sql);return {bind(...args){return {first:async()=>stmt.get(...args),all:async()=>({results:stmt.all(...args)})}}}}}}}}
test('unauthenticated, ordinary member bearer, forged header and alternate hostname never access data',async()=>{const locked={...envBase,NETWORK_DB:{prepare(){throw Error('must never read')}}};for(const r of [req('/api/members',''),req('/api/members','', 'GET','https://admin.brua1.com',{'Authorization':'Bearer '+ 'b'.repeat(64),'Cf-Access-Authenticated-User-Email':email}),req('/api/members',valid,'GET','https://other.workers.dev')])assert.ok([403,404].includes((await route(r,locked,opts)).status))});
test('expired, wrong email, wrong issuer, wrong audience, wrong type and forged signature rejected',async()=>{for(const c of [{exp:now-1},{email:'other@example.invalid'},{iss:'https://other.cloudflareaccess.com'},{aud:['b'.repeat(64)]},{type:'org'}])assert.equal((await route(req('/api/members',await token(c)),envBase,opts)).status,403);const parts=valid.split('.');parts[1]=encode({iss:issuer,aud:[aud],sub:'other',email,type:'app',iat:now-10,exp:now+300});assert.equal((await route(req('/api/members',parts.join('.')),envBase,opts)).status,403)});
test('missing configuration, signing key outage and write methods fail closed',async()=>{assert.equal((await route(req(),{},opts)).status,403);assert.equal((await route(req(),envBase,{now,transport:async()=>new Response(null,{status:503})})).status,403);assert.equal((await route(req('/api/members',valid,'POST'),envBase,opts)).status,405)});
test('owner sees all accounts, private opt-outs and real entitlement counts but no credentials or report contents',async t=>{const {env}=populate(t);const r=await route(req('/api/members'),env,opts);assert.equal(r.status,200);assert.match(r.headers.get('cache-control'),/no-store/);assert.equal(r.headers.get('Access-Control-Allow-Origin'),null);const d=await r.json();assert.equal(d.stats.registered,3);assert.equal(d.stats.activeAccess,2);assert.equal(d.stats.founders,1);assert.equal(d.stats.paidAccess,1);assert.equal(d.stats.openReports,1);assert.equal(d.members.length,3);assert.equal(d.members[0].directoryOptIn,0);assert.match(d.members[0].roles,/producer/);assert.match(d.members[0].roles,/finish_carpenter/);const out=JSON.stringify(d);for(const privateValue of ['fixture-provider','Private report','key_hash','token_hash','x'.repeat(64)])assert.ok(!out.includes(privateValue))});
test('search, status filter, pagination and injection remain parameterized',async t=>{const {env}=populate(t);for(const [query,total] of [['q=alpha',1],['status=SUSPENDED',1],['q=not-found',0],['q=%27%20OR%201%3D1--',0]]){const d=await (await route(req('/api/members?'+query),env,opts)).json();assert.equal(d.filteredTotal,total)}assert.equal((await route(req('/api/members?page=0'),env,opts)).status,400);assert.equal((await (await route(req('/api/members?page=2'),env,opts)).json()).members.length,0)});
test('owner HTML is private, no third-party assets or unsafe HTML rendering',async()=>{const r=await route(req(),envBase,opts);assert.equal(r.status,200);assert.match(r.headers.get('content-security-policy'),/default-src 'none'/);assert.match(r.headers.get('x-robots-tag'),/noindex/);const html=await r.text();assert.match(html,/Complete member registry/);assert.match(html,/textContent/);assert.ok(!html.includes('innerHTML'));const js=html.match(/<script nonce="[^"]+">([\s\S]*?)<\/script>/)[1];assert.doesNotThrow(()=>new Function(js))});
test('cross-site request cannot fetch registry and missing database returns generic error',async()=>{assert.equal((await route(req('/api/members',valid,'GET','https://admin.brua1.com',{'Sec-Fetch-Site':'cross-site'}),envBase,opts)).status,403);assert.equal((await route(req('/api/members'),envBase,opts)).status,503)});

test('explicit alternate production origin still requires valid owner JWT and rejects every other origin',async()=>{
 const host='https://brua1-owner-admin.fixture.workers.dev';
 const env={...envBase,OWNER_ADMIN_ORIGIN:host};
 assert.equal((await route(req('/',valid,'GET',host),env,opts)).status,200);
 assert.equal((await route(req('/','', 'GET',host),env,opts)).status,403);
 assert.equal((await route(req('/',await token({email:'other@example.invalid'}),'GET',host),env,opts)).status,403);
 assert.equal((await route(req('/',valid,'GET','https://admin.brua1.com'),env,opts)).status,404);
 assert.equal((await route(req('/',valid,'GET','https://other.workers.dev'),env,opts)).status,404);
 assert.equal((await route(req('/',valid,'GET',host),envBase,opts)).status,404);
 assert.equal((await route(req('/',valid,'GET','https://other.workers.dev'),{...envBase,OWNER_ADMIN_ORIGIN:'https://other.workers.dev'},opts)).status,404);
});

test('pinned identity mode accepts only the signed issuer, audience and owner identity',async()=>{
 const digest=async v=>Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(v))),x=>x.toString(16).padStart(2,'0')).join('');
 const host='https://brua1-owner-admin.fixture.workers.dev';
 const pinEnv={OWNER_ADMIN_ORIGIN:host,OWNER_ACCESS_ISSUER_SHA256:await digest(issuer),OWNER_ACCESS_AUD_SHA256:await digest(aud),OWNER_EMAIL_SHA256:await digest(email)};
 assert.equal((await route(req('/',valid,'GET',host),pinEnv,opts)).status,200);
 for(const claim of [{iss:'https://another.cloudflareaccess.com'},{aud:['b'.repeat(64)]},{email:'other@example.invalid'},{exp:now-1},{type:'org'}]){
  assert.equal((await route(req('/',await token(claim),'GET',host),pinEnv,{...opts,transport:async()=>{throw Error('must not fetch')}})).status,403);
 }
 assert.equal((await route(req('/','','GET',host),pinEnv,opts)).status,403);
 assert.equal((await route(req('/',valid,'GET',host),{...pinEnv,OWNER_EMAIL_SHA256:undefined},opts)).status,403);
 assert.equal((await route(req('/',valid,'GET',host),{...pinEnv,OWNER_ACCESS_AUD_SHA256:'0'.repeat(64)},opts)).status,403);
 const parts=valid.split('.');parts[1]=encode({iss:issuer,aud:[aud],sub:'forged',email,type:'app',iat:now-10,exp:now+300});
 assert.equal((await route(req('/',parts.join('.'),'GET',host),pinEnv,opts)).status,403);
 assert.equal((await route(req('/api/members',valid,'POST',host),pinEnv,opts)).status,405);
 assert.equal((await route(req('/',valid,'GET','https://another.workers.dev'),pinEnv,opts)).status,404);
});

test('executive hub preserves live membership and labels external feeds accurately',async()=>{
 const res=await route(req(),envBase,opts);
 assert.equal(res.status,200);
 const html=await res.text();
 assert.match(html,/Executive command center/);
 for(const id of ['membership','commerce','analytics','bots','content','publishing','brain','infrastructure','compliance','security']) assert.ok(html.includes('id="'+id+'"'));
 assert.match(html,/External portal · feed pending/);
 assert.match(html,/Embedded live feeds require separately authorized integrations/);
 assert.match(html,/\/api\/members\?/);
 assert.match(html,/rel="noopener noreferrer"/);
 assert.equal((await route(req('/',''),envBase,opts)).status,403);
 assert.equal((await route(req('/',await token({email:'other@example.invalid'})),envBase,opts)).status,403);
});


const commandSchema=await readFile(new URL('../workers/brua1-owner-admin/commands-schema.sql',import.meta.url),'utf8');
const agentSchema=await readFile(new URL('../workers/brua1-owner-admin/agent-runtime-schema.sql',import.meta.url),'utf8');
const {agentRoute}=await import('../workers/brua1-owner-admin/agent-gateway.mjs');
function commandFixture(t){
 const db=fixture(t);db.exec(commandSchema);db.exec(agentSchema);db.exec(agentSchema);
 const binding={prepare(sql){const stmt=db.prepare(sql);return {bind(...args){return {first:async()=>stmt.get(...args),all:async()=>({results:stmt.all(...args)}),run:async()=>stmt.run(...args)}}}}};
 return {db,env:{...envBase,COMMAND_DB:binding,OS_COMMANDS_ENABLED:'true'}};
}
const sample=()=>({recipient:'boss',action:'dashboard_review',instructions:'Inspect dashboard navigation.',requestId:crypto.randomUUID()});
function submit(body,origin='https://admin.brua1.com',jwt=valid){return new Request('https://admin.brua1.com/api/commands',{method:'POST',headers:{'Cf-Access-Jwt-Assertion':jwt,'Content-Type':'application/json',Origin:origin},body:JSON.stringify(body)})}
test('commands reject unauthorized, cross-origin, disabled and absent storage',async t=>{
 const {db,env}=commandFixture(t);
 for(const [request,config,status] of [[submit(sample(),'https://admin.brua1.com',''),env,403],[submit(sample(),'https://evil.example'),env,403],[submit(sample()),{...env,OS_COMMANDS_ENABLED:'false'},503],[submit(sample()),{...env,COMMAND_DB:undefined},503],[submit(sample()),{...env,NETWORK_DB:env.COMMAND_DB},503],[req('/api/commands',valid,'GET','https://admin.brua1.com',{'Sec-Fetch-Site':'cross-site'}),env,403]])assert.equal((await route(request,config,opts)).status,status);
 assert.equal(db.prepare('SELECT count(*) AS n FROM os_commands').get().n,0);
});
test('invalid scope, credentials, malformed inputs and oversized messages rejected',async t=>{
 const {db,env}=commandFixture(t);
 for(const invalid of [{recipient:'public'},{action:'shell'},{instructions:''},{instructions:'a'.repeat(2001)},{instructions:'password: dummysecret'},{requestId:'bad'},{extra:true}]){
  assert.equal((await route(submit({...sample(),...invalid}),env,opts)).status,400);
 }
 assert.equal(db.prepare('SELECT count(*) AS n FROM os_commands').get().n,0);
});
test('owner queues and reads back exactly one audited command; retries idempotent and conflicts rejected',async t=>{
 const {db,env}=commandFixture(t),body=sample();
 const responses=await Promise.all([route(submit(body),env,opts),route(submit(body),env,opts)]);
 for(const r of responses)assert.equal(r.status,202);
 const [a,b]=await Promise.all(responses.map(r=>r.json()));assert.deepEqual(a,b);assert.equal(a.status,'queued');
 assert.equal((await route(submit({...body,instructions:'Different'}),env,opts)).status,409);
 const row=await (await route(req('/api/commands/'+a.id),env,opts)).json();assert.equal(row.instructions,body.instructions);assert.equal(row.status,'queued');
 const list=await (await route(req('/api/commands?limit=1'),env,opts)).json();assert.equal(list.commands.length,1);
 assert.equal(db.prepare('SELECT count(*) AS n FROM os_command_events').get().n,1);
 assert.equal((await route(req('/api/commands?limit=51'),env,opts)).status,400);
});
test('command submission rate is bounded and existing request retries remain available',async t=>{
 const {db,env}=commandFixture(t),body=sample();
 assert.equal((await route(submit(body),env,opts)).status,202);
 for(let i=0;i<9;i++)assert.equal((await route(submit(sample()),env,opts)).status,202);
 assert.equal((await route(submit(sample()),env,opts)).status,429);
 assert.equal((await route(submit(body),env,opts)).status,202);
 assert.equal(db.prepare('SELECT count(*) AS n FROM os_commands').get().n,10);
});

import './os-approvals.test.mjs';
test('approval route is owner-authenticated and records a real exact-revision decision',async t=>{
 const db=fixture(t);db.exec(await readFile(new URL('../workers/brua1-owner-admin/approval-schema.sql',import.meta.url),'utf8'));
 const binding={prepare(sql){const s=db.prepare(sql);const wrap=(args=[])=>({bind:(...a)=>wrap(a),first:async()=>s.get(...args),all:async()=>({results:s.all(...args)}),run:async()=>s.run(...args)});return wrap();}};
 const env={...envBase,COMMAND_DB:binding,OS_COMMANDS_ENABLED:'true'};
 const body={id:'paypal',revision:'v1',decision:'approved'};
 const post=(jwt=valid,origin='https://admin.brua1.com')=>new Request('https://admin.brua1.com/api/approvals',{method:'POST',headers:{'Cf-Access-Jwt-Assertion':jwt,Origin:origin,'Content-Type':'application/json'},body:JSON.stringify(body)});
 assert.equal((await route(post(''),env,opts)).status,403);
 assert.equal((await route(post(valid,'https://evil.example'),env,opts)).status,403);
 assert.equal(db.prepare('SELECT count(*) AS n FROM os_approval_decisions').get().n,0);
 assert.equal((await route(req('/api/approvals',''),env,opts)).status,403);
 assert.equal((await route(post(),env,opts)).status,200);
 const result=await (await route(req('/api/approvals'),env,opts)).json();
 assert.equal(result.approvals.find(a=>a.id==='paypal').decision,'approved');
 assert.equal(db.prepare('SELECT count(*) AS n FROM os_approval_decisions').get().n,1);
});

test('dashboard approval queue moves confirmed decisions to history and keeps unresolved health visible',async()=>{
 const {runInNewContext}=await import('node:vm');
 const {dashboard}=await import('../workers/brua1-owner-admin/dashboard.mjs');
 const nodes=new Map();const make=()=>({value:'',textContent:'',disabled:false,children:[],append(...items){for(const x of items){if(x.parent)x.parent.children=x.parent.children.filter(y=>y!==x);x.parent=this;this.children.push(x)}},replaceChildren(){this.children=[]},addEventListener(){}});
 const get=id=>{if(!nodes.has(id))nodes.set(id,make());return nodes.get(id)};
 let rows=[{id:'pending',revision:'v2',title:'Pending decision',scope:'Read only',decision:null},{id:'done',revision:'v1',title:'Completed decision',scope:'Read only',decision:'approved',decidedAt:1700000000}];
 let fail=false;
 const fetch=async(path,opts={})=>{
 if(path==='/api/approvals'&&opts.method==='POST'){const body=JSON.parse(opts.body);rows=rows.map(r=>r.id===body.id&&r.revision===body.revision?{...r,decision:body.decision,decidedAt:1700000000}:r);return {ok:true,json:async()=>body};}
 if(path==='/api/approvals')return {ok:!fail,status:fail?503:200,json:async()=>({approvals:rows})};
 if(path.startsWith('/api/commands'))return {ok:true,json:async()=>({commands:[]})};
 return {ok:false,status:503};
 };
 const html=dashboard('fixture');const script=html.match(/<script nonce="[^"]+">([\s\S]*?)<\/script>/)[1];
 assert.match(html,/<details><summary id="approval-history-summary">/);assert.match(html,/<details><summary>Verified system health/);
 runInNewContext(script,{document:{getElementById:get,createElement:make,querySelectorAll:()=>[]},fetch,URLSearchParams});
 await new Promise(resolve=>setImmediate(resolve));
 assert.equal(get('approval-list').children.length,1);assert.equal(get('approval-history').children.length,1);
 assert.match(get('approval-notice').textContent,/1 outstanding executive decision/);
 assert.ok(get('health-unresolved').children.includes(get('health-members')));assert.ok(!nodes.has('command-form'));assert.ok(!nodes.has('command-search'));
 await get('approval-list').children[0].children.at(-1).children[0].onclick();
 assert.equal(get('approval-list').children.length,0);assert.equal(get('approval-history').children.length,2);assert.equal(get('approval-notice').textContent,'All caught up — No outstanding executive decisions');
 rows=Array.from({length:100},(_,i)=>({id:'fixture'+i,revision:'v1',decision:'approved'}));await get('approval-refresh').onclick();assert.match(get('approval-notice').textContent,/older requests may exist/);
 fail=true;await get('approval-refresh').onclick();assert.match(get('approval-notice').textContent,/unavailable/);
});

test('Central Brain feed is authenticated, read-only, bounded, and fails closed',async()=>{
 const tabs=[
 ['Bot Dispatch Center',['Task ID','Assigned Bot','Priority','Command / Instructions','Status','Approval Required','Due (Central)','Last Checked (Central)','Result / Output Link','Notes']],
 ['QA Review Log',['Content ID','Review date','Issues identified','Severity','Recommended corrections','Review outcome','Resolution status']],
 ['Approval Queue & Error Log',['Date','Owner/Agent','Type','Source Content ID','Item / Equipment','Lesson Context','Suggested Product Category','Status','Assigned To','Approved Link','Resolution / Notes']],
 ['Bot Accountability Dashboard',['Section','Protocol / Rule','Owner / Evidence','Status / Notes']],
 ['COO Publishing Approvals',['Content ID','Version / Asset','QA Outcome','COO Decision','Decision Date (Chicago)','Authorized By','Publishing Status','Platform Confirmation URL','Conditions / Notes','Source QA Row']],
 ['Boss–Admin Development Bridge',['Message ID','Created (CT)','Sender','Recipient','Priority','Directive / message','Status','Response / evidence','GitHub reference','Updated (CT)']]
 ];
 const id='fixture-sheet-id-1234567890123',env={...envBase,OS_BRAIN_ENABLED:'true',OS_BRAIN_SHEET_ID:id,OS_BRAIN_SERVICE_ACCOUNT:'fixture-credential'};
 let calls=0,broken=false;
 const brain={tokenProvider:async(raw)=>{assert.equal(raw,'fixture-credential');return 'fixture-token'},fetcher:async(url,o)=>{
 calls++;const u=new URL(url);assert.equal(u.origin,'https://sheets.googleapis.com');assert.equal(u.pathname,'/v4/spreadsheets/'+id+'/values:batchGet');assert.equal(o.method,'GET');assert.equal(o.headers.Authorization,'Bearer fixture-token');assert.equal(o.redirect,'error');assert.equal(u.searchParams.getAll('ranges').length,6);
 const ranges=u.searchParams.getAll('ranges');return Response.json({valueRanges:tabs.map(([tab,headers],i)=>({range:ranges[i],values:[...(i===3?[[],[],[]]:[]),broken&&i===0?['changed']:headers,['fixture-row','fixture-bot','high','private-instructions','OPEN','YES','tomorrow','today','private-link',i===0?'private-notes':'updated']]}))});
 }};
 const opt={...opts,brain};
 assert.equal((await route(req('/api/central-brain',''),env,opt)).status,403);
 assert.equal((await route(req('/api/central-brain',valid,'POST'),env,opt)).status,405);
 assert.equal((await route(req('/api/central-brain?sheet=other'),env,opt)).status,403);
 assert.equal((await route(req('/api/central-brain',valid,'GET','https://admin.brua1.com',{'Sec-Fetch-Site':'cross-site'}),env,opt)).status,403);
 assert.equal((await route(req('/api/central-brain'),{...env,OS_BRAIN_ENABLED:'false'},opt)).status,503);
 assert.equal(calls,0);
 const response=await route(req('/api/central-brain'),env,opt);assert.equal(response.status,200);assert.match(response.headers.get('cache-control'),/no-store/);
 const data=await response.json();assert.equal(data.sources.length,6);assert.equal(data.sources[0].observed,1);assert.equal(data.sources[0].statusCounts.OPEN,1);assert.equal(data.sources[3].rows[0].row,5);
 const serialized=JSON.stringify(data);for(const secret of ['fixture-token','fixture-credential','private-notes'])assert.ok(!serialized.includes(secret));
 broken=true;assert.equal((await route(req('/api/central-brain'),env,opt)).status,503);
});

test('owner intake records exactly one immutable request without deciding it',async t=>{
 const db=fixture(t);db.exec(await readFile(new URL('../workers/brua1-owner-admin/approval-schema.sql',import.meta.url),'utf8'));
 const binding={prepare(sql){const s=db.prepare(sql);const wrap=(args=[])=>({bind:(...a)=>wrap(a),first:async()=>s.get(...args),all:async()=>({results:s.all(...args)}),run:async()=>s.run(...args)});return wrap();}};
 const env={...envBase,COMMAND_DB:binding,OS_COMMANDS_ENABLED:'true'};
 const body={department:'qa',priority:'high',sourceId:'QA-001',revision:'a'.repeat(64),title:'Review release',action:'Approve exact video',evidence:'QA Review Log row 15'};
 const post=(data=body,jwt=valid,origin='https://admin.brua1.com')=>new Request('https://admin.brua1.com/api/approval-intake',{method:'POST',headers:{'Cf-Access-Jwt-Assertion':jwt,Origin:origin,'Content-Type':'application/json'},body:JSON.stringify(data)});
 assert.equal((await route(post(body,''),env,opts)).status,403);
 assert.equal((await route(post(body,valid,'https://evil.example'),env,opts)).status,403);
 assert.equal((await route(post({...body,revision:'latest'}),env,opts)).status,400);
 assert.equal((await route(post({...body,evidence:'token: fixture-secret'}),env,opts)).status,400);
 assert.equal((await route(post({...body,department:'unknown'}),env,opts)).status,400);
 assert.equal((await route(post({...body,decision:'approved'}),env,opts)).status,400);
 assert.equal((await route(req('/api/approval-intake'),env,opts)).status,405);
 for(let i=0;i<2;i++)assert.equal((await route(post(),env,opts)).status,200);
 assert.equal((await route(post({...body,action:'Different scope'}),env,opts)).status,409);
 assert.equal(db.prepare("SELECT count(*) AS n FROM os_approval_requests WHERE id='intake-qa-qa-001'").get().n,1);
 assert.equal(db.prepare('SELECT count(*) AS n FROM os_approval_decisions').get().n,0);
 const data=await (await route(req('/api/approvals'),env,opts)).json();const item=data.approvals.find(x=>x.id==='intake-qa-qa-001');assert.equal(item.decision,null);assert.match(item.scope,/QA Review Log row 15/);
 assert.equal((await route(post({...body,revision:'b'.repeat(64)}),env,opts)).status,200);
});

const agentHost='https://agent-fixture.invalid';
const bossToken='a'.repeat(64),adminToken='b'.repeat(64);
const sha256=async s=>Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(s))),x=>x.toString(16).padStart(2,'0')).join('');
async function agentFixture(t){
 const {db,env}=commandFixture(t);
 const agents={COMMAND_DB:env.COMMAND_DB,OS_AGENTS_ENABLED:'true',AGENT_GATEWAY_ORIGIN:agentHost,AGENT_BOSS_SHA256:await sha256(bossToken),AGENT_ADMIN_SHA256:await sha256(adminToken)};
 const call=(path,data={},token=bossToken,now=1000,override={},headers={})=>agentRoute(new Request(agentHost+path,{method:'POST',headers:{'Content-Type':'application/json',Authorization:'Bearer '+token,...headers},body:JSON.stringify(data)}),{...agents,...override},{now});
 const enqueue=async recipient=>(await (await route(submit({...sample(),recipient}),env,opts)).json()).id;
 return {db,env,agents,call,enqueue};
}
test('agent gateway fails closed on missing credentials, duplicate identities, disabled service, browser and member binding',async t=>{
 const {call,enqueue,agents,db}=await agentFixture(t);await enqueue('boss');
 for(const [token,over,headers,expected] of [
  ['x'.repeat(64),{}, {},403],[bossToken,{AGENT_ADMIN_SHA256:agents.AGENT_BOSS_SHA256},{},403],
  [bossToken,{OS_AGENTS_ENABLED:'false'},{},503],[bossToken,{NETWORK_DB:{}},{},503],
  [bossToken,{},{Origin:agentHost},403],[bossToken,{},{Cookie:'x=1'},403],[bossToken,{},{'Sec-Fetch-Site':'same-origin'},403]
 ])assert.equal((await call('/claim',{},token,1000,over,headers)).status,expected);
 assert.equal(db.prepare('SELECT count(*) AS n FROM os_agent_runs').get().n,0);
});
test('role isolation, concurrent claims, lease proof, start/finish retry and owner result readback',async t=>{
 const {call,enqueue,env,db}=await agentFixture(t);
 const bossId=await enqueue('boss'),adminId=await enqueue('website_admin');
 await enqueue('boss');
 const both=await Promise.all([call('/claim'),call('/claim')]);const got=await Promise.all(both.map(r=>r.json()));
 assert.equal(got.filter(x=>x.command).length,1);const c=got.find(x=>x.command).command;assert.equal(c.recipient,'boss');assert.equal(c.attempts,1);
 const a=(await (await call('/claim',{},adminToken)).json()).command;assert.equal(a.id,adminId);
 const lease={id:c.id,leaseToken:c.leaseToken};
 assert.equal((await call('/start',lease,adminToken)).status,409);
 assert.equal((await call('/start',{...lease,leaseToken:'0'.repeat(64)})).status,409);
 assert.equal((await call('/finish',{...lease,status:'completed',result:'Review done'})).status,409);
 assert.equal((await call('/start',lease)).status,200);assert.equal((await call('/start',lease)).status,200);
 assert.equal((await call('/finish',{...lease,status:'completed',result:'password: dummysecret'})).status,400);
 const done={...lease,status:'completed',result:'Review done'};
 assert.equal((await call('/finish',done)).status,200);assert.equal((await call('/finish',done)).status,200);
 assert.equal((await call('/finish',{...done,result:'Changed'})).status,409);
 const read=await (await route(req('/api/commands/'+c.id),env,opts)).json();
 assert.equal(read.result,'Review done');assert.equal(read.status,'completed');assert.equal(read.attempts,1);assert.ok(!JSON.stringify(read).includes(c.leaseToken));
 assert.deepEqual(db.prepare('SELECT status FROM os_command_events WHERE command_id=? ORDER BY event_id').all(c.id).map(x=>x.status),['queued','claimed','in_progress','completed']);
 assert.equal(db.prepare('SELECT count(*) AS n FROM os_agent_runs WHERE recipient=?').get('boss').n,1);
});
test('expired unstarted leases retry at most three times; expired started work is blocked rather than repeated',async t=>{
 const {call,enqueue,db}=await agentFixture(t);
 const id=await enqueue('boss');
 const one=(await (await call('/claim',{},bossToken,1000)).json()).command;assert.equal(one.id,id);
 const two=(await (await call('/claim',{},bossToken,1900)).json()).command;assert.equal(two.attempts,2);
 assert.equal((await call('/start',{id,leaseToken:one.leaseToken},bossToken,1900)).status,409);
 const three=(await (await call('/claim',{},bossToken,2800)).json()).command;assert.equal(three.attempts,3);
 assert.equal((await (await call('/claim',{},bossToken,3700)).json()).command,null);
 assert.equal(db.prepare('SELECT status FROM os_commands WHERE id=?').get(id).status,'failed');
 const second=await enqueue('boss');const c=(await (await call('/claim',{},bossToken,4000)).json()).command;assert.equal(c.id,second);
 assert.equal((await call('/start',{id:second,leaseToken:c.leaseToken},bossToken,4001)).status,200);
 assert.equal((await (await call('/claim',{},bossToken,4900)).json()).command,null);
 assert.equal(db.prepare('SELECT status FROM os_commands WHERE id=?').get(second).status,'blocked');
 assert.equal((await call('/finish',{id:second,leaseToken:c.leaseToken,status:'completed',result:'Late result'},bossToken,4900)).status,409);
});

test('existing owner commands stay readable before runtime migration; gateway fails closed until installed',async t=>{
 const db=fixture(t);db.exec(commandSchema);
 const binding={prepare(sql){const s=db.prepare(sql);const wrap=(args=[])=>({bind:(...a)=>wrap(a),first:async()=>s.get(...args),all:async()=>({results:s.all(...args)}),run:async()=>s.run(...args)});return wrap();}};
 const env={...envBase,COMMAND_DB:binding,OS_COMMANDS_ENABLED:'true'};
 const created=await (await route(submit(sample()),env,opts)).json();assert.equal(created.status,'queued');
 const before=await (await route(req('/api/commands/'+created.id),env,opts)).json();
 assert.equal(before.status,'queued');assert.equal(before.result,undefined);
 const list=await (await route(req('/api/commands'),env,opts)).json();assert.equal(list.commands.length,1);
 const agentEnv={COMMAND_DB:binding,OS_AGENTS_ENABLED:'true',AGENT_GATEWAY_ORIGIN:agentHost,AGENT_BOSS_SHA256:await sha256(bossToken),AGENT_ADMIN_SHA256:await sha256(adminToken)};
 const claim=()=>agentRoute(new Request(agentHost+'/claim',{method:'POST',headers:{Authorization:'Bearer '+bossToken,'Content-Type':'application/json'},body:'{}'}),agentEnv);
 assert.equal((await claim()).status,503);
 db.exec(agentSchema);db.exec(agentSchema);
 const after=await (await route(req('/api/commands/'+created.id),env,opts)).json();
 assert.equal(after.status,'queued');assert.equal(after.result,null);assert.equal(after.attempts,0);
 assert.equal((await (await claim()).json()).command.id,created.id);
});

import './os-agent-transport.test.mjs';

const reportingSchema=await readFile(new URL('../workers/brua1-owner-admin/reporting-schema.sql',import.meta.url),'utf8');
const consolidatedApprovalsSchema=await readFile(new URL('../workers/brua1-owner-admin/approval-schema.sql',import.meta.url),'utf8');
const {runGatewayQA}=await import('../workers/brua1-owner-admin/gateway-qa.mjs');
const {runScheduledAgents}=await import('../workers/brua1-owner-admin/agent-runner.mjs');
const {projectBrain}=await import('../workers/brua1-owner-admin/central-brain.mjs');
function consolidatedFixture(t){
 const {db,env}=commandFixture(t);db.exec(consolidatedApprovalsSchema);db.exec(reportingSchema);db.exec(reportingSchema);
 return {db,env};
}
test('unified system health is owner-only, reports counts and labels stale snapshots without inventing provider data',async t=>{
 const {db,env}=consolidatedFixture(t);
 await route(submit(sample()),env,opts);
 db.prepare('INSERT INTO os_reporting_snapshots VALUES(?,?,?)').run('metricool',now-7200,JSON.stringify({scope:'Synthetic fixture, not live',metrics:[{label:'Scheduled videos',value:6}]}));
 db.prepare('INSERT INTO os_reporting_snapshots VALUES(?,?,?)').run('paypal',now,JSON.stringify({scope:'Invalid',metrics:[{label:'password: fake',value:1}]}));
 assert.equal((await route(req('/api/system-health',''),env,opts)).status,403);
 assert.equal((await route(req('/api/system-health',valid,'POST'),env,opts)).status,405);
 assert.equal((await route(req('/api/system-health?source=other'),env,opts)).status,403);
 const x=await (await route(req('/api/system-health'),env,opts)).json();
 assert.equal(x.commandCounts.queued,1);assert.equal(x.pendingApprovals,4);assert.equal(x.recordedRuns,0);
 assert.equal(x.snapshots.metricool.state,'stale_snapshot');assert.equal(x.snapshots.metricool.metrics[0].value,6);
 assert.equal(x.snapshots.paypal.state,'not_connected');
});
test('private real-runtime QA harness exercises isolated command lifecycle without network or inference',async t=>{
 const {db,env}=consolidatedFixture(t),id=crypto.randomUUID();
 db.exec("CREATE TABLE os_gateway_qa(id TEXT PRIMARY KEY,state TEXT NOT NULL,detail TEXT)");
 db.prepare("INSERT INTO os_gateway_qa(id,state) VALUES(?,'pending')").run(id);
 db.prepare("INSERT INTO os_commands VALUES(?,?,?,?,?,'queued',?,?)").run(id,id,'boss','status_report','Synthetic private gateway verification',now,now);
 const qa={COMMAND_DB:env.COMMAND_DB,OS_QA_ENABLED:'true',OS_QA_COMMAND_ID:id,OS_AGENTS_ENABLED:'false',AGENT_GATEWAY_ORIGIN:'https://fixture.workers.dev'};
 await Promise.all([runGatewayQA(qa),runGatewayQA(qa)]);
 assert.equal(db.prepare('SELECT state FROM os_gateway_qa WHERE id=?').get(id).state,'passed');
 assert.deepEqual(db.prepare('SELECT status FROM os_command_events WHERE command_id=? ORDER BY event_id').all(id).map(x=>x.status),['queued','claimed','in_progress','completed']);
 assert.equal(db.prepare('SELECT COUNT(*) AS n FROM os_ai_daily_usage').get().n,0);
});
test('optional runner is disabled by default; explicit mock inference is bounded and never writes code',async t=>{
 const {db,env}=consolidatedFixture(t);let calls=0;
 const model={run:async(_model,body)=>{calls++;assert.equal(body.max_tokens,400);assert.match(body.messages[0].content,/read-only/);return {response:'Verified reporting assessment.'}}};
 const ready={COMMAND_DB:env.COMMAND_DB,AI:model,OS_AGENTS_ENABLED:'true',OS_RUNNER_ENABLED:'true',OS_AI_MODEL:'@cf/fixture/model',OS_AI_DAILY_CALLS:'1',AGENT_GATEWAY_ORIGIN:'https://fixture.workers.dev'};
 const first={...sample(),action:'dashboard_fix'};await route(submit(first),env,opts);
 const second={...sample(),recipient:'website_admin',action:'status_report'};await route(submit(second),env,opts);
 assert.equal((await runScheduledAgents({...ready,OS_RUNNER_ENABLED:'false'})).state,'disabled');assert.equal(calls,0);
 await runScheduledAgents(ready,{now});
 assert.equal(calls,1);assert.equal(db.prepare("SELECT status FROM os_commands WHERE request_id=?").get(first.requestId).status,'approval_required');
 assert.equal(db.prepare("SELECT status FROM os_commands WHERE request_id=?").get(second.requestId).status,'completed');
 await route(submit({...sample(),action:'status_report'}),env,opts);await runScheduledAgents(ready,{now});assert.equal(calls,1);
});
test('approval pages retain global counts and urgent requests are prioritized',async t=>{
 const {db,env}=consolidatedFixture(t);
 const insert=db.prepare('INSERT INTO os_approval_requests VALUES(?,?,?,?,?)');
 for(let i=0;i<103;i++)insert.run('fixture-'+i,'v1','Fixture','Review',now+i);
 insert.run('intake-qa-urgent','v1','Urgent','Department: qa | Priority: urgent | Source: urgent | Requested action: Review | Evidence reference: fixture',1);
 const a=await (await route(req('/api/approvals'),env,opts)).json();const b=await (await route(req('/api/approvals?page=2'),env,opts)).json();
 assert.equal(a.total,108);assert.equal(b.pendingTotal,108);assert.equal(a.approvals[0].id,'intake-qa-urgent');assert.equal(b.approvals.length,8);assert.equal(b.integrationApprovals.length,4);
 assert.equal((await route(req('/api/approvals?page=0'),env,opts)).status,400);
});

test('runner rejects missing model binding, unsafe configuration and any membership binding before claiming',async t=>{
 const {db,env}=consolidatedFixture(t);
 const body=sample();await route(submit(body),env,opts);
 let calls=0;
 const ready={COMMAND_DB:env.COMMAND_DB,AI:{run:async()=>{calls++;throw Error('must not invoke')}},OS_AGENTS_ENABLED:'true',OS_RUNNER_ENABLED:'true',OS_AI_MODEL:'@cf/fixture/model',OS_AI_DAILY_CALLS:'1',AGENT_GATEWAY_ORIGIN:'https://fixture.workers.dev'};
 for(const change of [{AI:undefined},{NETWORK_DB:{}},{OS_AGENTS_ENABLED:'false'},{OS_AI_MODEL:'https://untrusted.example'},{OS_AI_DAILY_CALLS:'0'},{OS_AI_DAILY_CALLS:'21'},{OS_AI_DAILY_CALLS:'1.5'},{AGENT_GATEWAY_ORIGIN:'https://fixture.workers.dev/path'}]){
  assert.equal((await runScheduledAgents({...ready,...change},{now})).state,'disabled');
 }
 assert.equal(calls,0);assert.equal(db.prepare('SELECT COUNT(*) AS n FROM os_agent_runs').get().n,0);
 assert.equal(db.prepare('SELECT COUNT(*) AS n FROM os_ai_daily_usage').get().n,0);
 assert.equal(db.prepare('SELECT status FROM os_commands WHERE request_id=?').get(body.requestId).status,'queued');
});
test('runner records model failures without retrying or exposing provider errors',async t=>{
 const {db,env}=consolidatedFixture(t);
 const body={...sample(),action:'status_report'};await route(submit(body),env,opts);
 let calls=0;
 const ready={COMMAND_DB:env.COMMAND_DB,AI:{run:async()=>{calls++;throw Error('Synthetic private provider failure')}},OS_AGENTS_ENABLED:'true',OS_RUNNER_ENABLED:'true',OS_AI_MODEL:'@cf/fixture/model',OS_AI_DAILY_CALLS:'2',AGENT_GATEWAY_ORIGIN:'https://fixture.workers.dev'};
 await runScheduledAgents(ready,{now});await runScheduledAgents(ready,{now});
 assert.equal(calls,1);
 const c=db.prepare('SELECT id,status FROM os_commands WHERE request_id=?').get(body.requestId);
 assert.equal(c.status,'failed');
 const run=db.prepare('SELECT result,attempts FROM os_agent_runs WHERE command_id=?').get(c.id);
 assert.equal(run.result,'Model response unavailable; no action performed.');assert.equal(run.attempts,1);
 assert.equal(db.prepare('SELECT calls FROM os_ai_daily_usage').get().calls,1);
});
test('two simultaneous runners share one persistent model quota; results are readable by owner',async t=>{
 const {db,env}=consolidatedFixture(t);
 for(const recipient of ['boss','website_admin'])await route(submit({...sample(),recipient,action:'status_report'}),env,opts);
 let calls=0;
 const ready={COMMAND_DB:env.COMMAND_DB,AI:{run:async()=>{calls++;return {response:'Synthetic read-only assessment.'}}},OS_AGENTS_ENABLED:'true',OS_RUNNER_ENABLED:'true',OS_AI_MODEL:'@cf/fixture/model',OS_AI_DAILY_CALLS:'1',AGENT_GATEWAY_ORIGIN:'https://fixture.workers.dev'};
 await Promise.all([runScheduledAgents(ready,{now}),runScheduledAgents(ready,{now})]);
 assert.equal(calls,1);assert.equal(db.prepare('SELECT calls FROM os_ai_daily_usage').get().calls,1);
 const c=db.prepare("SELECT id FROM os_commands WHERE status='completed'").all();
 assert.equal(c.length,1);
 const response=await route(req('/api/commands/'+c[0].id),env,opts);
 assert.equal(response.status,200);
 const result=await response.json();
 assert.equal(result.status,'completed');assert.match(result.result,/Read-only AI assessment; no external action performed/);
 assert.ok(!JSON.stringify(result).includes('lease_hash'));
});
test('model text resembling credentials is blocked instead of recorded',async t=>{
 const {db,env}=consolidatedFixture(t);
 const body={...sample(),action:'status_report'};await route(submit(body),env,opts);
 const ready={COMMAND_DB:env.COMMAND_DB,AI:{run:async()=>({response:'password: synthetic-fixture'})},OS_AGENTS_ENABLED:'true',OS_RUNNER_ENABLED:'true',OS_AI_MODEL:'@cf/fixture/model',OS_AI_DAILY_CALLS:'1',AGENT_GATEWAY_ORIGIN:'https://fixture.workers.dev'};
 await runScheduledAgents(ready,{now});
 const c=db.prepare('SELECT id,status FROM os_commands WHERE request_id=?').get(body.requestId);
 assert.equal(c.status,'blocked');
 assert.equal(db.prepare('SELECT result FROM os_agent_runs WHERE command_id=?').get(c.id).result,'Model response could not be safely recorded; owner review required.');
});

const directSchema=await readFile(new URL('../workers/brua1-owner-admin/direct-command-schema.sql',import.meta.url),'utf8');
test('direct command is owner-only, distinct, audited, idempotent and backward compatible',async t=>{
 const {db,env}=consolidatedFixture(t);
 const old=sample();const original=await (await route(submit(old),env,opts)).json();
 const body={...sample(),action:'direct_command',instructions:'Coordinate with Website Admin. Review pending tasks and report blockers.'};
 assert.equal((await route(submit(body),env,opts)).status,503);
 db.exec(directSchema);
 assert.equal((await route(submit(body,'https://admin.brua1.com',''),env,opts)).status,403);
 assert.equal((await route(submit(body,'https://other.example'),env,opts)).status,403);
 const result=await route(submit(body),env,opts);assert.equal(result.status,202);
 const created=await result.json();assert.equal(created.status,'queued');
 assert.deepEqual(await (await route(submit(body),env,opts)).json(),created);
 assert.equal((await route(submit({...body,action:'status_report'}),env,opts)).status,409);
 const direct=await (await route(req('/api/commands/'+created.id),env,opts)).json();
 assert.equal(direct.action,'direct_command');assert.equal(direct.instructions,body.instructions);assert.equal(direct.attempts,0);
 const previous=await (await route(req('/api/commands/'+original.id),env,opts)).json();
 assert.equal(previous.action,old.action);assert.equal(previous.status,'queued');
 assert.equal(db.prepare('SELECT COUNT(*) AS n FROM os_command_events').get().n,2);
 assert.equal(db.prepare('SELECT COUNT(*) AS n FROM os_agent_runs').get().n,0);
 assert.equal(db.prepare('SELECT direct_command FROM os_commands WHERE id=?').get(created.id).direct_command,1);
 assert.doesNotMatch(await (await route(req(),env,opts)).text(),/id="command-form"|<option value="direct_command">/);
});
test('direct command stays queued while read-only runner processes ordinary commands',async t=>{
 const {db,env}=consolidatedFixture(t);db.exec(directSchema);
 const direct=await (await route(submit({...sample(),action:'direct_command'}),env,opts)).json();
 const status=await (await route(submit({...sample(),action:'status_report'}),env,opts)).json();
 let calls=0;
 const ready={COMMAND_DB:env.COMMAND_DB,AI:{run:async()=>{calls++;return {response:'Synthetic read-only assessment.'}}},OS_AGENTS_ENABLED:'true',OS_RUNNER_ENABLED:'true',OS_AI_MODEL:'@cf/fixture/model',OS_AI_DAILY_CALLS:'2',AGENT_GATEWAY_ORIGIN:'https://fixture.workers.dev'};
 await runScheduledAgents(ready,{now});
 assert.equal(calls,1);
 assert.equal(db.prepare('SELECT status FROM os_commands WHERE id=?').get(direct.id).status,'queued');
 assert.equal(db.prepare('SELECT status FROM os_commands WHERE id=?').get(status.id).status,'completed');
 assert.equal(db.prepare('SELECT COUNT(*) AS n FROM os_agent_runs WHERE command_id=?').get(direct.id).n,0);
});

test('dedicated platform charts render actual observations, gaps, metric switching and unavailable Amazon reports',async()=>{
 const {runInNewContext}=await import('node:vm');
 const {analyticsScript}=await import('../workers/brua1-owner-admin/analytics-ui.mjs');
 const nodes=new Map(),make=tag=>({tag,children:[],attrs:{},textContent:'',value:'',append(...n){this.children.push(...n)},replaceChildren(){this.children=[]},setAttribute(k,v){this.attrs[k]=v}});
 const get=id=>{if(!nodes.has(id))nodes.set(id,make('div'));return nodes.get(id)};
 const ctx={document:{createElement:make,createElementNS:(_ns,tag)=>make(tag)},el:get,date:()=> 'fixture date'};
 const metricool={state:'snapshot',observedAt:1700000000,metrics:[{label:'youtube Subscribers (latest 20261127)',value:1100},{label:'youtube Video views (5/7 days reported)',value:4687},{label:'youtube daily views 2026-11-23',value:'[733,737,1868,675,674,null,null]'},{label:'youtube daily audience 2026-11-23',value:'[1100,1100,1100,1100,1100,null,null]'}]};
 runInNewContext(analyticsScript,ctx);
 ctx.renderPlatformAnalytics({metricool},{google_analytics:{state:'snapshot',observedAt:1700000000,periodStart:'2026-12-13',periodEnd:'2026-12-19',metrics:{active_users:0,sessions:4}}});
 const cards=get('analytics-cards').children;
 assert.equal(cards.length,7);assert.equal(cards[0].children[0].textContent,'Google Analytics');assert.equal(cards[1].children[0].textContent,'YouTube');
 const walk=(n)=>[n,...n.children.flatMap(walk)];
 assert.ok(walk(cards[0]).some(n=>n.textContent==='Sessions'));assert.ok(walk(cards[0]).some(n=>n.textContent==='0'));
 const yt=walk(cards[1]);assert.equal(yt.filter(n=>n.tag==='rect').length,5);
 assert.equal(yt.filter(n=>n.tag==='text'&&n.textContent==='—').length,2);
 assert.ok(yt.some(n=>n.textContent==='4,687'));assert.ok(yt.some(n=>n.textContent==='1,100'));
 const picker=yt.find(n=>n.tag==='select');picker.value='audience';picker.onchange();assert.equal(walk(cards[1]).filter(n=>n.tag==='rect').length,5);
 metricool.metrics.push({label:'youtube daily counter change 2026-11-23',value:'[120,130,140,150,160,170,180]'});ctx.renderPlatformAnalytics({metricool},{});const counterCard=get('analytics-cards').children[1],counterPicker=walk(counterCard).find(n=>n.tag==='select');assert.equal(counterPicker.value,'counter');assert.equal(walk(counterCard).filter(n=>n.tag==='rect').length,7);assert.ok(walk(counterCard).some(n=>n.textContent.includes('Not the official daily Studio')));counterPicker.value='views';counterPicker.onchange();assert.equal(walk(counterCard).filter(n=>n.tag==='rect').length,5);
 assert.ok(walk(cards[4]).some(n=>n.textContent==='No verified report connected'));
 assert.equal(ctx.analyticsSeries([{label:'youtube daily views 2026-11-23',value:'[1,-2,3,4,5,6,7]'}],'youtube','views'),null);
 assert.equal(ctx.analyticsSeries([{label:'youtube daily views 2026-02-30',value:'[1,2,3,4,5,6,7]'}],'youtube','views'),null);
 ctx.renderPlatformAnalytics(null);assert.equal(get('analytics-cards').children.length,7);assert.match(get('analytics-notice').textContent,/No verified/);
 const html=await (await route(req(),envBase,opts)).text();assert.equal((html.match(/id="analytics"/g)||[]).length,1);assert.match(html,/Business analytics/);assert.match(html,/<a href="#analytics">Analytics<\/a>/);
});

test('expense panel replaces obsolete PayPal display and retains collapsed technical checks',async()=>{
 const html=await (await route(req(),envBase,opts)).text();
 const integration=html.match(/<section class="panel" id="integrations"[\s\S]*?<\/section>/)[0];
 assert.equal((integration.match(/class="integration-row"/g)||[]).length,3);
 for(const id of ['integration-approval-central-brain','integration-approval-metricool','integration-approval-agent-execution','brain-connection-status','metricool-connection-status','runner-connection-status','expense-monthly','expense-plan','expense-receipts','expense-rows','expense-other'])assert.equal((integration.match(new RegExp('id="'+id+'"','g'))||[]).length,1);
 for(const href of ['#brain','#bots','#analytics'])assert.ok(integration.includes('href="'+href+'"'));
 assert.ok(!integration.includes('id="metricool-report"'));assert.ok(!integration.includes('id="paypal-report"'));assert.doesNotMatch(html,/id="executive-briefing"|id="brain-sources"|loadBrain|id="system-counts"/);assert.match(html,/id="refresh-all"/);assert.match(html,/id="analytics-readback"/);assert.match(html,/setInterval\(\(\)=>\{if\(!document.hidden\)\{loadSystem\(\);loadCommunityOps\(\);\}\},60000\)/);assert.match(html,/<section id="security"[\s\S]*?<\/section><section aria-labelledby="os-departments">[\s\S]*?<\/section><\/main>/);assert.match(html,/id="soundlab-beta-approvals"/);assert.doesNotMatch(html,/id="google-realtime"|People on the site now|loadGoogleRealtime/);assert.match(html,/Business analytics/);
 assert.match(html,/<article class="department" id="commerce">[\s\S]*?Expense tracker[\s\S]*?<\/article>/);assert.doesNotMatch(html,/id="paypal-report"|id="paypal-connection-status"|Open PayPal/);
 assert.match(html,/<article class="department" id="content">[\s\S]*?id="metricool-report"[\s\S]*?<\/article>/);
 assert.match(integration,/<summary>Technical checks &amp; connection details<\/summary>/);
 assert.match(integration,/Approval does not activate a connection/);
 for(const id of ['metricool-report','health-verified','health-unresolved'])assert.equal((html.match(new RegExp('id="'+id+'"','g'))||[]).length,1);
});

test('owner inbox cutover rejects new legacy commands even before initialization',async()=>{
 const r=await route(submit(sample()),{...envBase,OS_COMMANDS_ENABLED:'true',OS_OWNER_INBOX_ENABLED:'true'},opts);
 assert.equal(r.status,405);assert.match((await r.json()).error,/current owner inbox/);
});

test('COO health intake is a distinct authenticated status-only path; owner sees bounded and stale reports',async t=>{
 const {db,env}=consolidatedFixture(t);
 const {cooStatusRoute}=await import('../workers/brua1-owner-admin/coo-status-gateway.mjs');
 const origin='https://coo-status.example.invalid';
 const tokenValue='z'.repeat(64);
 const pin=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(tokenValue))),x=>x.toString(16).padStart(2,'0')).join('');
 const gateway={COMMAND_DB:env.COMMAND_DB,COO_STATUS_ORIGIN:origin,COO_STATUS_TOKEN_SHA256:pin,OS_COO_STATUS_ENABLED:'true'};
 const snapshot={observed_at:now,workers:[{worker_id:'sim-music-fixture',department:'music_production_content',status:'healthy',health:'stale',last_heartbeat:now-90,last_task_id:'LOCAL-FIXTURE-001',has_error:false}]};
 const submitStatus=(data=snapshot,headers={},path='/status')=>new Request(origin+path,{method:'POST',headers:{'Content-Type':'application/json','Authorization':'Bearer '+tokenValue,...headers},body:JSON.stringify(data)});
 assert.equal((await cooStatusRoute(submitStatus(),gateway,{now})).status,503);
 let status=await (await route(req('/api/system-health'),env,opts)).json();assert.equal(status.cooEngine.state,'not_connected');
 db.exec(await readFile(new URL('../workers/brua1-owner-admin/coo-status-schema.sql',import.meta.url),'utf8'));
 assert.equal((await cooStatusRoute(submitStatus(),{...gateway,OS_COO_STATUS_ENABLED:'false'},{now})).status,503);
 assert.equal((await cooStatusRoute(submitStatus(snapshot,{Authorization:'Bearer '+'q'.repeat(64)}),gateway,{now})).status,403);
 assert.equal((await cooStatusRoute(submitStatus(snapshot,{Origin:origin}),gateway,{now})).status,403);
 assert.equal((await cooStatusRoute(submitStatus(snapshot,{},'/claim'),gateway,{now})).status,404);
 assert.equal((await cooStatusRoute(submitStatus({...snapshot,workers:[{...snapshot.workers[0],last_error:'do not upload raw errors'}]}),gateway,{now})).status,400);
 assert.equal((await cooStatusRoute(submitStatus({...snapshot,observed_at:now+61}),gateway,{now})).status,400);
 assert.equal((await cooStatusRoute(submitStatus({...snapshot,observed_at:now-301}),gateway,{now})).status,400);
 assert.equal((await cooStatusRoute(submitStatus(),gateway,{now})).status,200);
 assert.equal((await cooStatusRoute(submitStatus(),gateway,{now})).status,200);
 assert.equal((await cooStatusRoute(submitStatus({...snapshot,observed_at:now-1}),gateway,{now})).status,409);
 assert.equal((await cooStatusRoute(submitStatus({...snapshot,workers:[]}),gateway,{now})).status,409);
 assert.equal((await route(req('/api/system-health',''),env,opts)).status,403);
 status=await (await route(req('/api/system-health'),env,opts)).json();
 assert.equal(status.cooEngine.state,'snapshot');assert.equal(status.cooEngine.workers[0].health,'stale');
 assert.equal(status.cooEngine.workers[0].last_task_id,'LOCAL-FIXTURE-001');
 const stale=await (await route(req('/api/system-health'),env,opts)).json();
 assert.equal(stale.cooEngine.observedAt,now);
 const {systemHealth}=await import('../workers/brua1-owner-admin/system-health.mjs');
 assert.equal((await systemHealth(req('/api/system-health'),env,now+901)).data.cooEngine.state,'stale_snapshot');
 assert.equal(db.prepare('SELECT COUNT(*) AS n FROM os_commands').get().n,0);
 const html=await (await route(req(),env,opts)).text();assert.doesNotMatch(html,/COO Engine — cloud and legacy status|COO Engine — approved cloud assignments|coo-health-status|id="coo-dispatch"|loadCooDispatch/);assert.doesNotMatch(html,/Executive AI Command Center|Recent commands|id="command-form"|loadCommands/);assert.match(html,/Approval Center/);
});

test('COO dispatch pilot exact approval, separate machine identity and monotonic receipts',async t=>{
 const {dispatchOwner,dispatchMachine,revisionFor}=await import('../workers/brua1-owner-admin/coo-dispatch.mjs');
 const db=fixture(t);db.exec(await readFile(new URL('../workers/brua1-owner-admin/approval-schema.sql',import.meta.url),'utf8'));
 const schema=await readFile(new URL('../workers/brua1-owner-admin/coo-dispatch-schema.sql',import.meta.url),'utf8');db.exec(schema);db.exec(schema);
 db.exec("CREATE TABLE os_owner_inbox(id TEXT); INSERT INTO os_owner_inbox VALUES ('legacy');");
 const bind={prepare(sql){return {bind(...args){const p=db.prepare(sql);return {sql,args,first:async()=>p.get(...args)??null,all:async()=>({results:p.all(...args)}),run:async()=>p.run(...args)}}}},batch:async statements=>{db.exec('BEGIN');try{for(const s of statements)db.prepare(s.sql).run(...s.args);db.exec('COMMIT');return statements.map(()=>({success:true}));}catch(e){db.exec('ROLLBACK');throw e;}}};
 const origin='https://admin.brua1.com',host='https://coo-dispatch.example.invalid',token='D'.repeat(43);
 const baseEnv={COMMAND_DB:bind,OS_COMMANDS_ENABLED:'true'},machineEnv={COMMAND_DB:bind,OS_COO_DISPATCH_ENABLED:'true',COO_DISPATCH_ORIGIN:host,COO_DISPATCH_TOKEN_SHA256:Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(token))),x=>x.toString(16).padStart(2,'0')).join('')};
 const submit=(body,header=origin)=>dispatchOwner(new Request(origin+'/api/coo-dispatch',{method:'POST',headers:{Origin:header,'Content-Type':'application/json'},body:JSON.stringify(body)}),baseEnv,origin,now);
 const machine=(path,body={},extra={},env=machineEnv)=>dispatchMachine(new Request(host+path,{method:'POST',headers:{Authorization:'Bearer '+token,'Content-Type':'application/json',...extra},body:JSON.stringify(body)}),env,now);
 const a={requestId:crypto.randomUUID(),recipient:'music_production',topic:'Gain staging for guitar recording'};
 assert.equal((await route(req('/api/coo-dispatch',''),{...envBase,COMMAND_DB:bind},opts)).status,403);
 assert.equal((await submit(a,'https://other.invalid')).status,403);
 assert.equal((await submit({...a,recipient:'publishing'})).status,400);
 assert.equal((await submit({...a,topic:'token: secret'})).status,400);
 const created=await submit(a);assert.equal(created.status,202);
 const {id,revision,decision}=created.data.assignment;assert.equal(decision,null);assert.equal(revision,await revisionFor(id,a.recipient,a.topic));
 assert.equal((await submit(a)).data.assignment.id,id);
 assert.equal((await submit({...a,topic:'Changed'})).status,409);
 assert.equal((await submit({...a,requestId:crypto.randomUUID()})).status,409);
 assert.equal((await machine('/poll',{}, {},{...machineEnv,OS_COO_DISPATCH_ENABLED:'false'})).status,503);
 assert.equal((await machine('/poll',{}, {Authorization:'Bearer '+'X'.repeat(43)})).status,403);
 assert.equal((await machine('/poll',{}, {Origin:origin})).status,403);
 assert.equal((await machine('/claim')).status,404);
 assert.equal((await machine('/poll',{}, {},{...machineEnv,NETWORK_DB:{}})).status,503);
 assert.deepEqual(await (await machine('/poll')).json(),{assignments:[]});
 const receipt={id,revision,event_id:2,state:'offered',evidence_count:0};
 assert.equal((await machine('/receipt',receipt)).status,409);
 const approved=await route(new Request(origin+'/api/approvals',{method:'POST',headers:{Origin:origin,'Content-Type':'application/json','Cf-Access-Jwt-Assertion':valid},body:JSON.stringify({id,revision,decision:'approved'})}),{...envBase,...baseEnv},opts);
 assert.equal(approved.status,200);
 assert.deepEqual((await (await machine('/poll')).json()).assignments.map(x=>x.id),[id]);
 assert.equal((await machine('/receipt',{...receipt,revision:'0'.repeat(64)})).status,409);
 assert.equal((await machine('/receipt',receipt)).status,200);
 assert.equal((await machine('/receipt',receipt)).status,200);
 assert.equal((await machine('/receipt',{...receipt,state:'claimed'})).status,409);
 assert.equal((await machine('/receipt',{...receipt,event_id:3,state:'claimed'})).status,200);
 assert.equal((await machine('/receipt',{...receipt,event_id:4,state:'offered'})).status,409);
 assert.equal((await machine('/receipt',{...receipt,event_id:4,state:'completed'})).status,400);
 const completed={...receipt,event_id:5,state:'completed',evidence_count:1};
 assert.equal((await machine('/receipt',completed)).status,200);
 assert.equal((await machine('/receipt',completed)).status,200);
 assert.equal((await machine('/receipt',{...completed,event_id:6,state:'failed',evidence_count:0})).status,409);
 assert.deepEqual(await (await machine('/poll')).json(),{assignments:[]});
 const listed=await dispatchOwner(new Request(origin+'/api/coo-dispatch'),baseEnv,origin,now);
 assert.equal(listed.data.assignments[0].state,'completed');
 assert.equal(db.prepare('SELECT count(*) n FROM os_owner_inbox').get().n,1);
 assert.throws(()=>db.prepare("UPDATE os_coo_dispatch SET topic='changed' WHERE id=?").run(id));
});

test('authenticated owner API retains cloud queue and nine receipt-backed statuses; obsolete panels removed',async t=>{
 const {db,env}=consolidatedFixture(t);
 db.exec(await readFile(new URL('../workers/brua1-owner-admin/coo-dispatch-schema.sql',import.meta.url),'utf8'));
 db.exec(await readFile(new URL('../workers/brua1-owner-admin/coo-dispatch-nine-dept-migration.sql',import.meta.url),'utf8'));
 // Isolated shape of the separately deployed cloud ledger, not a production migration.
 db.exec(`CREATE TABLE cloud_coo_control(singleton INTEGER PRIMARY KEY,enabled INTEGER NOT NULL,fresh_after INTEGER NOT NULL);
 INSERT INTO cloud_coo_control VALUES(1,0,0);
 CREATE TABLE cloud_coo_tasks(id TEXT PRIMARY KEY, revision TEXT NOT NULL, department TEXT NOT NULL, idempotency_key TEXT, inputs TEXT, approved_at INTEGER NOT NULL, expires_at INTEGER NOT NULL, state TEXT NOT NULL, worker TEXT, lease_until INTEGER, event_id INTEGER NOT NULL, updated_at INTEGER NOT NULL, progress INTEGER NOT NULL, evidence TEXT NOT NULL, output_location TEXT);
 CREATE TRIGGER fixture_cloud_projection AFTER INSERT ON cloud_coo_tasks BEGIN
 INSERT INTO os_coo_dispatch_receipts(id,revision,event_id,state,evidence_count,received_at) VALUES(NEW.id,NEW.revision,NEW.event_id,NEW.state,json_array_length(NEW.evidence),NEW.updated_at); END;`);
 db.prepare('UPDATE cloud_coo_control SET enabled=1,fresh_after=? WHERE singleton=1').run(now-100);
 const add=(recipient,department,status,approved,updated,lease,revoked=false)=>{
   const id='coo-'+crypto.randomUUID(),revision='b'.repeat(64);
   db.prepare('INSERT INTO os_approval_requests VALUES(?,?,?,?,?)').run(id,revision,'Fixture title','Fixture scope',approved-1);
   db.prepare('INSERT INTO os_approval_decisions VALUES(?,?,?,?)').run(id,revision,'approved',approved);
   db.prepare('INSERT INTO os_coo_dispatch VALUES(?,?,?,?,?)').run(id,revision,recipient,'fixture '+id,approved-1);
   const evidence=status==='completed'?JSON.stringify([{evidence_type:'private report',uri:'https://drive.google.com/file/d/FixtureFile01234567890/view',sha256:'a'.repeat(64)}]):'[]';
   db.prepare('INSERT INTO cloud_coo_tasks(id,revision,department,idempotency_key,inputs,approved_at,expires_at,state,worker,lease_until,event_id,updated_at,progress,evidence,output_location) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)').run(id,revision,department,'fixture-'+id,'{}',approved,now+3600,status,status==='offered'?null:'fixture-worker',lease,2,updated,status==='completed'?100:0,evidence,status==='completed'?'https://drive.google.com/file/d/FixtureFile01234567890/view':null);
   if(revoked)db.prepare('INSERT INTO cloud_coo_revocations VALUES(?,?,?)').run(id,'fixture revoked',now);
 };
 add('amazon_kdp','amazon_kdp_affiliate','completed',now-150,now-110,now+100);
 add('publishing','publishing_scheduling','completed',now-90,now-20,now+100);
 add('audience','audience_intelligence_analytics','claimed',now-80,now-40,now-10);
 add('website_seo','website_seo_management','completed',now-80,now-10,now+100,true);
 assert.equal((await route(req('/api/system-health',''),env,opts)).status,403);
 let {cooEngine:h}=await (await route(req('/api/system-health'),env,opts)).json();
 assert.equal(h.state,'cloud_enabled');assert.equal(h.completedDepartments,2);assert.equal(h.completedSinceCutoverDepartments,1);assert.equal(h.departments.length,9);
 assert.equal(h.departments.find(d=>d.department==='audience_intelligence_analytics').expiredActive,1);
 assert.equal(h.departments.find(d=>d.department==='website_seo_management').counts.completed,0);
 assert.equal(h.departments.find(d=>d.department==='music_theory_production').latestReceipt,null);
 assert.ok(!JSON.stringify(h).includes('fixture-worker'));assert.ok(!JSON.stringify(h).includes('idempotency_key'));
 db.exec('UPDATE cloud_coo_control SET enabled=0 WHERE singleton=1');
 ({cooEngine:h}=await (await route(req('/api/system-health'),env,opts)).json());
 assert.equal(h.state,'cloud_paused');assert.equal(h.completedDepartments,2);
 const html=await (await route(req(),env,opts)).text();
 assert.doesNotMatch(html,/Cloud queue enabled|not a live worker heartbeat|awaiting local import|id="coo-dispatch"/);assert.doesNotMatch(html,/Executive AI Command Center|Recent commands|id="command-form"|loadCommands/);assert.match(html,/Approval Center/);
});

test('provider projection distinguishes weekly and month-to-date website reporting',async()=>{const {projectProviderReport}=await import('../workers/brua1-owner-admin/provider-analytics.mjs');const now=1798710000,row={source:'google_analytics',observed_at:now,period_start:'2026-12-23',period_end:'2026-12-29',payload:JSON.stringify({active_users:12,sessions:39,screen_page_views:121,month_to_date:{period_start:'2026-12-01',period_end:'2026-12-29',observed_at:now,metrics:{active_users:20,sessions:51,screen_page_views:200}}})};const projected=projectProviderReport(row,now);assert.equal(projected.metrics.active_users,12);assert.equal(projected.monthToDate.metrics.active_users,20);assert.equal(projected.monthToDate.periodStart,'2026-12-01');const invalid=JSON.parse(row.payload);invalid.month_to_date.metrics.private='no';assert.equal(projectProviderReport({...row,payload:JSON.stringify(invalid)},now).monthToDate,undefined);const onsite=projectProviderReport({...row,source:'amazon_storefront',payload:JSON.stringify({clicks:22,shipped_items:0,onsite_commission_usd:0})},now);assert.equal(onsite.metrics.clicks,22);});

test('expense snapshot validates amounts, separates recurring budget and receipts, and rejects invalid data',async()=>{const {validateExpenseReport}=await import('../workers/brua1-owner-admin/system-health.mjs');const now=Date.parse('2026-12-31T20:00:00Z')/1000;const item=(id,cycle,chargeCents,confidence)=>({id,vendor:id,purpose:'Fixture',cycle,chargeCents,nextRenewal:'2027-01-01',lastCharge:'2026-12-01',confidence,note:'Fixture only'});const data={currency:'USD',receiptMonth:'2026-12',notes:'Fixture source',subscriptions:[item('monthly','monthly',1000,'receipt'),item('annual','annual',2401,'ledger'),item('pending','monthly',500,'pending'),item('unknown','unknown',null,'pending')],charges:[{id:'paid',vendor:'Fixture',date:'2026-12-01',amountCents:1000,kind:'subscription',note:'Fixture'},{id:'one-time',vendor:'Fixture',date:'2026-12-02',amountCents:321,kind:'other',note:'Fixture'}]};const row={observed_at:now,report_month:'2026-12',payload:JSON.stringify(data)};const r=validateExpenseReport(row,now);assert.equal(r.monthlyCents,1200);assert.equal(r.pendingRecurringCents,500);assert.equal(r.planningMonthlyCents,1700);assert.equal(r.receiptTotalCents,1321);assert.equal(r.subscriptions[3].monthlyCents,null);assert.equal(validateExpenseReport({...row,observed_at:now+61},now),null);for(const altered of [{...data,charges:[...data.charges,data.charges[0]]},{...data,subscriptions:[item('bad','monthly',-1,'receipt')]},{...data,charges:[{...data.charges[0],date:'2026-11-01'}]}])assert.equal(validateExpenseReport({...row,payload:JSON.stringify(altered)},now),null);});

test('expense renewal groups have a separate date subtotal, individual prices and unknown-date group',async()=>{
 const {dashboard}=await import('../workers/brua1-owner-admin/dashboard.mjs');
 const {runInNewContext}=await import('node:vm');
 const html=dashboard('fixture');
 const start=html.indexOf('const expenseMoneyText='),end=html.indexOf('let systemSeq=',start);
 assert.ok(start>=0&&end>start);
 const make=()=>({textContent:'',children:[],append(...items){this.children.push(...items)},replaceChildren(){this.children=[]}});
 const elements=new Map(),el=id=>{if(!elements.has(id))elements.set(id,make());return elements.get(id)};
 const cell=(tr,value)=>{const td=make();td.textContent=value;tr.append(td);return td};
 const item=(vendor,nextRenewal,chargeCents,confidence='receipt')=>({vendor,purpose:'Fixture',cycle:'monthly',chargeCents,monthlyCents:chargeCents,nextRenewal,lastCharge:null,confidence,note:'Fixture'});
 const report={observedAt:1,receiptMonth:'2026-12',monthlyCents:6800,planningMonthlyCents:6800,pendingRecurringCents:0,receiptTotalCents:0,notes:'Fixture',charges:[],subscriptions:[item('Beta','2027-01-27',2300),item('Alpha','2027-01-06',1500),item('Gamma','2027-01-27',3000),item('Undated',null,null,'pending')]};
 runInNewContext(html.slice(start,end)+'\nrenderExpenseReport(report);',{el,cell,document:{createElement:make},date:()=>'',report});
 const rows=el('expense-rows').children,headings=rows.filter(r=>r.className==='expense-date-group').map(r=>r.children[0].textContent);
 assert.deepEqual(headings,['January 6, 2027 (estimated) · Total due $15.00','January 27, 2027 (estimated) · Total due $53.00','Due date not verified']);
 assert.equal(rows.find(r=>r.children[0]?.textContent==='Beta').children[2].textContent,'$23.00');
 assert.equal(rows.find(r=>r.children[0]?.textContent==='Gamma').children[2].textContent,'$30.00');
 assert.equal(rows.filter(r=>r.className!=='expense-date-group').length,4);
});

test('GA4 traffic breakdown exposes only validated aggregate labels, data and dates',async()=>{
 const {projectProviderReport}=await import('../workers/brua1-owner-admin/provider-analytics.mjs');
 const now=Date.parse('2026-12-31T21:00:00Z')/1000,entry=(label,sessions,screen_page_views)=>({label,sessions,screen_page_views});
 const b={period_start:'2026-12-01',period_end:'2026-12-30',observed_at:now,channels:[entry('Organic Search',3,4),entry('Direct',9,12)],devices:[entry('mobile',8,10),entry('desktop',4,6)]};
 const row={source:'google_analytics',observed_at:now,period_start:'2026-12-24',period_end:'2026-12-30',payload:JSON.stringify({sessions:12,traffic_breakdowns:b})};
 const good=projectProviderReport(row,now);assert.equal(good.trafficBreakdowns.channels[0].label,'Direct');assert.equal(good.trafficBreakdowns.devices[0].sessions,8);assert.equal(good.trafficBreakdowns.periodStart,'2026-12-01');
 for(const changed of [{...b,observed_at:now+100},{...b,channels:[entry('private@example.invalid',2,3)]},{...b,devices:[entry('mobile',-1,2)]},{...b,channels:[entry('Direct',2,3),entry('Direct',4,5)]},{...b,channels:[{...entry('Direct',2,3),extra:'hidden'}]}]){
  const p=projectProviderReport({...row,payload:JSON.stringify({sessions:12,traffic_breakdowns:changed})},now);assert.equal(p.metrics.sessions,12);assert.equal(p.trafficBreakdowns,undefined);
 }
});

test('registry labels only the verified owner and designated developer; names do not confer roles',async t=>{const {db,env}=populate(t);const members=[['owner-fixture','Owner','ACTIVE','owner',1],['bdc24bf5-2c1e-42b5-9811-29ff4d3ff54a','Magn507','ACTIVE','existing',1],['tester-fixture','Magn507','ACTIVE','existing',1],['inactive-fixture','Other','SUSPENDED','existing',1]];let i=0;for(const [id,n,status,source,verified] of members){db.prepare('INSERT INTO network_members VALUES(?,?,?,?)').run(id,n,status,now-100-i);db.prepare('INSERT INTO network_password_accounts VALUES(?,?,?,?,?,?)').run(id,'role'+i+'@example.invalid','b'.repeat(64),'a'.repeat(32),verified,1);db.prepare('INSERT INTO soundlab_beta_admissions VALUES(?,?,?)').run(id,source,1);i++}const result=await route(req('/api/members'),env,opts);assert.equal(result.status,200);const byId=Object.fromEntries((await result.json()).members.map(r=>[r.id,r]));for(const [id,role,beta] of [['owner-fixture','Owner / Admin','Owner / Developer'],['bdc24bf5-2c1e-42b5-9811-29ff4d3ff54a','Admin','Beta Developer'],['tester-fixture','Beta Tester','Beta Tester'],['inactive-fixture','Inactive','Inactive']]){assert.equal(byId[id].communityRole,role);assert.equal(byId[id].betaStatus,beta)}assert.equal(db.prepare('SELECT COUNT(*) AS n FROM soundlab_beta_admissions').get().n,4);assert.equal(db.prepare("SELECT COUNT(*) AS n FROM network_roles WHERE member_id='bdc24bf5-2c1e-42b5-9811-29ff4d3ff54a'").get().n,0);assert.equal((await route(req('/api/members',''),env,opts)).status,403);});
