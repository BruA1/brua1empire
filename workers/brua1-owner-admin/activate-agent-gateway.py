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
def deploy(name,db,dbname,enabled,exposed,origin,pins):
    directory=pathlib.Path(__file__).resolve().parent
    config=directory/("wrangler."+name+".release.toml")
    require(not config.exists(),"Temporary config already exists")
    text='name = '+json.dumps(name)+'\nmain = "agent-gateway.mjs"\ncompatibility_date = "2026-11-29"\nworkers_dev = '+str(exposed).lower()+'\npreview_urls = false\n'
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
    if prod in names:
        print("PASS: existing isolated disabled production gateway verified; no overwrite")
        return
    boss,admin=secrets.token_urlsafe(48),secrets.token_urlsafe(48)
    pins={"AGENT_BOSS_SHA256":pin(boss),"AGENT_ADMIN_SHA256":pin(admin)}
    command=str(uuid.uuid4())
    # QA-only fixture, no customer information and no production command mutation.
    require(not query(qa_db,"SELECT id FROM os_commands WHERE recipient='boss' AND status IN ('queued','claimed','in_progress')"),"Unexpected existing QA work")
    now=int(time.time())
    query(qa_db,"INSERT INTO os_commands(id,request_id,recipient,action,instructions,status,created_at,updated_at) VALUES(?,?,?,?,?,'queued',?,?)",(command,command,"boss","status_report","Synthetic HTTP gateway verification",str(now),str(now)))
    try:
        deploy(qa,qa_db,"brua1-os-runtime-qa","true",True,qa_origin,pins)
        post(qa_origin,"/claim",secrets.token_urlsafe(48),{},403)
        require(post(qa_origin,"/claim",admin,{},200).get("command") is None,"Wrong role received QA command")
        claim=post(qa_origin,"/claim",boss,{},200)["command"]
        require(claim["id"]==command and claim["recipient"]=="boss","Wrong QA command")
        lease={"id":command,"leaseToken":claim["leaseToken"]}
        post(qa_origin,"/start",admin,lease,409)
        post(qa_origin,"/start",boss,lease,200)
        finish={**lease,"status":"completed","result":"Synthetic gateway HTTP verification passed"}
        post(qa_origin,"/finish",boss,finish,200)
        post(qa_origin,"/finish",boss,finish,200)
        events=query(qa_db,"SELECT status FROM os_command_events WHERE command_id=? ORDER BY event_id",(command,))
        require([r["status"] for r in events]==["queued","claimed","in_progress","completed"],"QA audit mismatch")
        print("PASS: actual QA gateway HTTP identity isolation, claim/start/finish and audit readback")
    finally:
        # Disable endpoint and rotate away ephemeral QA pins even if verification failed.
        deploy(qa,qa_db,"brua1-os-runtime-qa","false",False,qa_origin,{})
    # No production credentials yet. No public route, no cron, no inference.
    deploy(prod,prod_db,"brua1-os-commands","false",False,prod_origin,{})
    print("PASS: isolated production gateway staged disabled; production commands not claimed")
if __name__=="__main__":main()
