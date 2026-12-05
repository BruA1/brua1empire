"""Protected gateway release: synthetic QA only, then private disabled production gateway."""
import hashlib, json, os, pathlib, re, secrets, subprocess, tempfile, time, urllib.request, urllib.error, uuid
def require(condition, reason):
    if not condition: raise SystemExit(reason)
account=os.environ["CLOUDFLARE_ACCOUNT_ID"]
token=os.environ["CLOUDFLARE_API_TOKEN"]
d1_token=os.environ.get("CLOUDFLARE_D1_API_TOKEN") or token
require(re.fullmatch(r"[a-f0-9]{32}",account),"Invalid account")
root="https://api.cloudflare.com/client/v4/accounts/"+account
prod="brua1-os-agent-gateway"
qa=prod+"-qa"
prod_db="321e8504-d46b-4f63-b657-67dc49de0683"
qa_db="76f2ffc4-249c-4203-a8c9-5df444f010e5"
def api(path,body=None):
    # Keep the Worker deployment credential separate from D1 query access.
    is_d1=path.startswith("/d1/database/")
    credential=d1_token if is_d1 else token
    # Report only an endpoint category; never log a URL, body, or credential.
    if is_d1:
        operation="D1 query" if path.endswith("/query") else "D1 metadata"
    elif path.endswith("/settings"):
        operation="Worker settings"
    elif path.endswith("/subdomain"):
        operation="Worker hostname"
    else:
        operation="Worker inventory"
    req=urllib.request.Request(root+path,headers={"Authorization":"Bearer "+credential,"Accept":"application/json","Content-Type":"application/json"},data=None if body is None else json.dumps(body).encode())
    try:
        with urllib.request.urlopen(req,timeout=30) as response: data=json.load(response)
    except urllib.error.HTTPError as e:
        hint="; verify scoped D1 credential permissions" if is_d1 and e.code in (401,403) else ""
        raise SystemExit(operation+" HTTP "+str(e.code)+hint+"; no response details logged") from None
    require(data.get("success"),"Cloudflare API rejected request")
    require((data.get("result_info") or {}).get("total_pages",1)<=1,"Incomplete account inventory")
    return data["result"]
def query(db,sql,params=()):
    rows=api("/d1/database/"+db+"/query",{"sql":sql,"params":list(params)})
    require(all(r.get("success") for r in rows),"Database request failed")
    return rows[0].get("results",[])
def settings(name):return api("/workers/scripts/"+name+"/settings")
def binding_id(b):return b.get("id") or b.get("database_id")
def check_bindings(name,db,enabled,origin,pins):
    data=settings(name)
    bindings=data["bindings"]
    require(set(b["name"] for b in bindings)=={"COMMAND_DB","OS_AGENTS_ENABLED","AGENT_GATEWAY_ORIGIN",*pins.keys()},"Unexpected gateway binding")
    d=[b for b in bindings if b["name"]=="COMMAND_DB"]
    require(len(d)==1 and d[0]["type"]=="d1" and binding_id(d[0])==db,"Gateway database mismatch")
    values={b["name"]:b.get("text") for b in bindings if b["type"]=="plain_text"}
    require(values=={"OS_AGENTS_ENABLED":enabled,"AGENT_GATEWAY_ORIGIN":origin,**pins},"Gateway variable mismatch")
def deploy(name,db,dbname,enabled,exposed,origin,pins,qa_command=None):
    directory=pathlib.Path(__file__).resolve().parent
    config=directory/("wrangler."+name+".release.toml")
    require(not config.exists(),"Temporary config already exists")
    entry="gateway-qa.mjs" if qa_command else "agent-gateway.mjs"
    if qa_command:
        pins={**pins,"OS_QA_ENABLED":"true","OS_QA_COMMAND_ID":qa_command}
    text='name = '+json.dumps(name)+'\nmain = '+json.dumps(entry)+'\ncompatibility_date = "2026-11-29"\nworkers_dev = '+str(exposed).lower()+'\npreview_urls = false\n'
    text+='\n[triggers]\ncrons = '+json.dumps(["* * * * *"] if qa_command else [])+'\n'
    text+='\n[vars]\n'
    for k,v in {"OS_AGENTS_ENABLED":enabled,"AGENT_GATEWAY_ORIGIN":origin,**pins}.items():text+=k+" = "+json.dumps(v)+"\n"
    text+='\n[[d1_databases]]\nbinding = "COMMAND_DB"\ndatabase_name = '+json.dumps(dbname)+'\ndatabase_id = '+json.dumps(db)+'\n'
    try:
        config.write_text(text)
        with tempfile.TemporaryFile() as output:
            result=subprocess.run(["npx","--yes","wrangler@4","deploy","--config",str(config)],stdout=output,stderr=output,timeout=240)
        require(result.returncode==0,"Gateway deploy failed; private configuration omitted")
    finally:config.unlink(missing_ok=True)
    check_bindings(name,db,enabled,origin,pins)
    state=api("/workers/scripts/"+name+"/subdomain")
    require(state.get("enabled") is exposed and state.get("previews_enabled") is not True,"Gateway exposure mismatch")
def pin(raw):return hashlib.sha256(raw.encode()).hexdigest()
class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self,*args,**kwargs):return None
def post(origin,path,credential,payload,expected):
    req=urllib.request.Request(origin+path,data=json.dumps(payload).encode(),headers={"Authorization":"Bearer "+credential,"Content-Type":"application/json"},method="POST")
    try:
        with urllib.request.build_opener(NoRedirect()).open(req,timeout=25) as response:
            require(response.status==expected,"Unexpected gateway response status")
            return json.load(response)
    except urllib.error.HTTPError as e:
        require(e.code==expected,"Unexpected gateway HTTP "+str(e.code))
        return {}
def main():
    owner=settings("brua1-owner-admin")["bindings"]
    require(any(b["name"]=="COMMAND_DB" and b["type"]=="d1" and binding_id(b)==prod_db for b in owner),"Production command binding mismatch")
    require(not any(b["name"]=="NETWORK_DB" and binding_id(b) in (prod_db,qa_db) for b in owner),"Database isolation violated")
    for ident,name in [(prod_db,"brua1-os-commands"),(qa_db,"brua1-os-runtime-qa")]:
        require(api("/d1/database/"+ident)["name"]==name,"Database name mismatch")
        require(len(query(ident,"SELECT name FROM sqlite_master WHERE type='table' AND name IN ('os_commands','os_agent_runs','os_command_events')"))==3,"Runtime schema missing")
    # Additive reporting/quota tables only; no changes to existing commands or decisions.
    schema=(pathlib.Path(__file__).resolve().parent/"reporting-schema.sql").read_text()
    query(qa_db,schema)
    require(len(query(qa_db,"SELECT name FROM sqlite_master WHERE type='table' AND name IN ('os_reporting_snapshots','os_ai_daily_usage','os_brain_snapshot')"))==3,"QA reporting schema unavailable")
    query(prod_db,schema)
    require(len(query(prod_db,"SELECT name FROM sqlite_master WHERE type='table' AND name IN ('os_reporting_snapshots','os_ai_daily_usage','os_brain_snapshot')"))==3,"Production reporting schema unavailable")
    print("PASS: additive reporting and quota tables verified; no model calls or reporting data fabricated")
    sub=api("/workers/subdomain")["subdomain"]
    require(re.fullmatch(r"[a-z0-9-]+",sub),"Invalid account hostname")
    names={r["id"] for r in api("/workers/scripts")}
    qa_origin="https://"+qa+"."+sub+".workers.dev"
    prod_origin="https://"+prod+"."+sub+".workers.dev"
    # A completed release or a safely disabled QA Worker can be retried.
    # Never overwrite an enabled or differently configured gateway.
    for name,db,origin in [(qa,qa_db,qa_origin),(prod,prod_db,prod_origin)]:
        if name in names:
            check_bindings(name,db,"false",origin,{})
            state=api("/workers/scripts/"+name+"/subdomain")
            require(state.get("enabled") is False and state.get("previews_enabled") is not True,"Existing gateway exposed; inspect before retry")
    # Additive direct-command metadata. The existing QA and production identities
    # and disabled gateway checks above must pass before any schema write.
    migration=(pathlib.Path(__file__).resolve().parent/"direct-command-schema.sql").read_text()
    old_columns=["id","request_id","recipient","action","instructions","status","created_at","updated_at"]
    for ident in (qa_db,prod_db):
        columns=query(ident,"PRAGMA table_info(os_commands)")
        keys=[c["name"] for c in columns]
        require(keys in (old_columns,old_columns+["direct_command"]),"Unexpected command schema")
        before=query(ident,"SELECT COUNT(*) AS n FROM os_commands")[0]["n"]
        if keys==old_columns:
            require("brua1-os-agent-runner" not in names,"Runner already exists; inspect migration safety")
            query(ident,migration)
        cols=query(ident,"PRAGMA table_info(os_commands)")
        require([c["name"] for c in cols]==old_columns+["direct_command"],"Direct command flag absent")
        flag=cols[-1]
        require(flag["type"]=="INTEGER" and flag["notnull"]==1 and str(flag["dflt_value"])=="0","Direct command flag mismatch")
        stored=query(ident,"SELECT sql FROM sqlite_master WHERE type='table' AND name='os_commands'")[0]["sql"]
        require("CHECK(direct_command IN (0,1) AND (direct_command=0 OR action='status_report'))" in stored,"Direct command constraint missing")
        require(query(ident,"SELECT COUNT(*) AS n FROM os_commands")[0]["n"]>=before,"Existing command count decreased")
        require(not query(ident,"PRAGMA foreign_key_check"),"Command foreign key check failed")
        print("PASS: additive direct-command schema verified")
    if prod in names:
        print("PASS: existing isolated disabled production gateway verified; no overwrite")
        return
    # Retire only the known abandoned synthetic fixture from release #26.
    # Preserve its command and append the blocked transition through the existing trigger.
    prior="9be06f52-6636-4350-ae5a-10f069229d6e"
    query(qa_db,"INSERT INTO os_agent_runs(command_id,recipient,status,lease_hash,lease_until,attempts,result,updated_at) SELECT id,recipient,'blocked',?,0,1,'Retired failed release 26 synthetic fixture',? FROM os_commands WHERE id=? AND recipient='boss' AND status='queued' AND instructions='Synthetic HTTP gateway verification' AND NOT EXISTS(SELECT 1 FROM os_agent_runs WHERE command_id=?)",(hashlib.sha256(prior.encode()).hexdigest(),int(time.time()),prior,prior))
    query(qa_db,"CREATE TABLE IF NOT EXISTS os_gateway_qa(id TEXT PRIMARY KEY,state TEXT NOT NULL CHECK(state IN ('pending','running','passed','failed')),detail TEXT)")
    # Existing QA Worker was verified disabled above. Only retire exact prior private test fixtures.
    for stale in query(qa_db,"SELECT c.id,c.status FROM os_commands c JOIN os_gateway_qa q ON c.id=q.id WHERE c.instructions='Synthetic private gateway verification' AND c.recipient='boss' AND c.status IN ('queued','claimed','in_progress')"):
        prior_id=stale["id"]
        query(qa_db,"INSERT INTO os_agent_runs(command_id,recipient,status,lease_hash,lease_until,attempts,result,updated_at) SELECT id,recipient,'blocked',?,0,1,'Retired interrupted private QA fixture',? FROM os_commands WHERE id=? AND status='queued' ON CONFLICT(command_id) DO NOTHING",(hashlib.sha256(prior_id.encode()).hexdigest(),int(time.time()),prior_id))
        query(qa_db,"UPDATE os_agent_runs SET status='blocked',result='Retired interrupted private QA fixture',updated_at=? WHERE command_id=? AND status IN ('claimed','in_progress')",(int(time.time()),prior_id))
        query(qa_db,"UPDATE os_gateway_qa SET state='failed',detail='Retired interrupted private QA fixture' WHERE id=? AND state IN ('pending','running')",(prior_id,))
    require(not query(qa_db,"SELECT id FROM os_commands WHERE status IN ('queued','claimed','in_progress')"),"Unexpected active QA work; inspect before retry")
    command=str(uuid.uuid4())
    now=int(time.time())
    query(qa_db,"INSERT INTO os_gateway_qa(id,state) VALUES(?,'pending')",(command,))
    query(qa_db,"INSERT INTO os_commands(id,request_id,recipient,action,instructions,status,created_at,updated_at) VALUES(?,?,?,?,?,'queued',?,?)",(command,command,"boss","status_report","Synthetic private gateway verification",now,now))
    try:
        deploy(qa,qa_db,"brua1-os-runtime-qa","false",False,qa_origin,{},qa_command=command)
        # Cron propagation may take up to 15 minutes. No public endpoint, no edge access bypass.
        deadline=time.monotonic()+1080
        while time.monotonic()<deadline:
            row=query(qa_db,"SELECT state,detail FROM os_gateway_qa WHERE id=?",(command,))[0]
            if row["state"]=="passed":break
            require(row["state"]!="failed","Private gateway runtime QA failed: "+str(row["detail"])[:100])
            time.sleep(15)
        else: raise SystemExit("Private gateway runtime QA timed out; no production activation")
        events=query(qa_db,"SELECT status FROM os_command_events WHERE command_id=? ORDER BY event_id",(command,))
        require([r["status"] for r in events]==["queued","claimed","in_progress","completed"],"QA audit mismatch")
        print("PASS: private scheduled Cloudflare runtime identity isolation, claim/start/finish/replay and audit readback")
    finally:
        deploy(qa,qa_db,"brua1-os-runtime-qa","false",False,qa_origin,{})
        # No production credentials yet. No public route, no cron, no inference.
    deploy(prod,prod_db,"brua1-os-commands","false",False,prod_origin,{})
    print("PASS: isolated production gateway staged disabled; production commands not claimed")
if __name__=="__main__":main()
