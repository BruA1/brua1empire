"""Activate only the existing owner Worker. Never query member records."""
import hashlib, json, os, pathlib, re, subprocess, tempfile, urllib.request, urllib.error, urllib.parse

def require(ok, message):
    if not ok:
        raise SystemExit(message)

account=os.environ["CLOUDFLARE_ACCOUNT_ID"]
require(re.fullmatch(r"[a-f0-9]{32}",account),"Invalid account configuration")
base="https://api.cloudflare.com/client/v4/accounts/"+account
token=os.environ["CLOUDFLARE_API_TOKEN"]
access_token=os.environ.get("CLOUDFLARE_ACCESS_API_TOKEN") or token
worker="brua1-owner-admin"
path="/workers/scripts/"+worker
def get(p,t=token):
    req=urllib.request.Request(base+p,headers={"Authorization":"Bearer "+t,"Accept":"application/json"})
    try:
        with urllib.request.urlopen(req,timeout=30) as res:
            data=json.load(res)
    except urllib.error.HTTPError as e:
        raise SystemExit("Cloudflare preflight HTTP "+str(e.code)+"; no response details logged") from None
    require(data.get("success"),"Cloudflare preflight rejected")
    info=data.get("result_info") or {}
    require(not info.get("total_pages") or info["total_pages"]<=1,"Unexpected pagination; refusing incomplete verification")
    return data["result"]

scripts=get("/workers/scripts")
matches=[s for s in scripts if s.get("id")==worker]
require(len(matches)==1,"Existing owner Worker not found")
s=matches[0]
settings=get(path+"/settings")
network=get("/workers/scripts/brua1-music-network/settings")
def d1(b):
    return b.get("database_id") or b.get("id")
ob=[b for b in settings["bindings"] if b.get("name")=="NETWORK_DB" and b.get("type")=="d1"]
nb=[b for b in network["bindings"] if b.get("name")=="NETWORK_DB" and b.get("type")=="d1"]
require(len(ob)==len(nb)==1 and d1(ob[0])==d1(nb[0]) and re.fullmatch(r"[a-f0-9-]{36}",d1(ob[0]) or ""),"Existing database binding mismatch")
# Dedicated production command DB; never bind the membership or order DB as COMMAND_DB.
command_id="321e8504-d46b-4f63-b657-67dc49de0683"
require(command_id!=d1(ob[0]),"Command database must be isolated")
existing_commands=[b for b in settings["bindings"] if b.get("name")=="COMMAND_DB"]
require(not existing_commands or (len(existing_commands)==1 and existing_commands[0].get("type")=="d1" and d1(existing_commands[0])==command_id),"Existing command binding mismatch")
# Preserve only explicitly supported read-only integration configuration.
allowed={"NETWORK_DB","COMMAND_DB","OS_COMMANDS_ENABLED","OS_OWNER_INBOX_ENABLED","OWNER_ACCESS_ISSUER","OWNER_ACCESS_AUD","OWNER_EMAIL","OWNER_ADMIN_ORIGIN","OWNER_ACCESS_ISSUER_SHA256","OWNER_ACCESS_AUD_SHA256","OWNER_EMAIL_SHA256","OS_BRAIN_ENABLED","OS_BRAIN_SHEET_ID","OS_BRAIN_SERVICE_ACCOUNT","GA4_READONLY_OAUTH","OS_COO_QA_PILOT_ENABLED","OS_COO_READONLY_PILOTS_ENABLED"}
require(all(b.get("name") in allowed for b in settings["bindings"]),"Unexpected existing binding; refusing deployment")
brain={b["name"]:b for b in settings["bindings"] if b["name"].startswith("OS_BRAIN_")}
require(all(b["type"]=="secret_text" if name=="OS_BRAIN_SERVICE_ACCOUNT" else b["type"]=="plain_text" for name,b in brain.items()),"Invalid Central Brain binding type")
require(not any(b.get("type")=="secret_text" and b.get("name") not in {"OS_BRAIN_SERVICE_ACCOUNT","GA4_READONLY_OAUTH"} for b in settings["bindings"]),"Unexpected secret configuration")
require(not any(b.get("name")=="GA4_READONLY_OAUTH" and b.get("type")!="secret_text" for b in settings["bindings"]),"Invalid GA4 secret type")
brain_vars={name:b.get("text") for name,b in brain.items() if b["type"]=="plain_text"}
# Explicitly supported review-only pilot flags. Preserve an owner's later disabled value.
pilot_names={"OS_COO_QA_PILOT_ENABLED","OS_COO_READONLY_PILOTS_ENABLED"}
pilot_bindings={b["name"]:b for b in settings["bindings"] if b["name"] in pilot_names}
require(all(b.get("type")=="plain_text" and b.get("text") in ("true","false") for b in pilot_bindings.values()),"Invalid COO review-pilot flag")
pilot_vars={name:pilot_bindings.get(name,{}).get("text","true") for name in sorted(pilot_names)}
require(brain_vars.get("OS_BRAIN_ENABLED","false") in ("true","false"),"Invalid Central Brain flag")
require("OS_BRAIN_SHEET_ID" not in brain_vars or brain_vars["OS_BRAIN_SHEET_ID"]=="1hLS13exJiuJvsa0PRcGK85OoAFlmrHKQbiVTfjwZyt0","Central Brain sheet mismatch")
require(brain_vars.get("OS_BRAIN_ENABLED")!="true" or ("OS_BRAIN_SERVICE_ACCOUNT" in brain and "OS_BRAIN_SHEET_ID" in brain_vars),"Enabled Central Brain missing configuration")
sub=get("/workers/subdomain")["subdomain"]
require(re.fullmatch(r"[a-z0-9-]+",sub),"Invalid account subdomain")
origin="https://"+worker+"."+sub+".workers.dev"
state=get(path+"/subdomain")
require(state.get("enabled") is True and state.get("previews_enabled") is not True,"Production URL must be enabled with previews disabled")
# The Access API inventory is empty in this credential context. The owner
# confirmed the Access screen, exact application audience, issuer and login
# identity. Pin those exact claims (never log or commit their raw values).
# Independently verify the signed Access token inside the Worker on every
# request; no dependency on unsigned email headers or edge-policy trust.
pins={
    "OWNER_ACCESS_ISSUER_SHA256":"65cee68c24561fba856b071b4b78851f1184405e6370a29b41edaf58e0ef89a8",
    "OWNER_ACCESS_AUD_SHA256":"032b235c5793f96c67761dc0d153278973603e8a24b326b0c60890df58ab51a0",
    "OWNER_EMAIL_SHA256":"63f134f7a95a689eadf8f0f1e2d31bed714d41eb058a2d60a04216d1eeaec4f4"
}
require(hashlib.sha256(origin.encode()).hexdigest()=="e1c283f1b54d1989991676bdedc3255a291bc31e8e45fdbec8b1945da5c95d5e","Account hostname does not match owner-confirmed production address")
print("Verified exact existing owner Worker, production hostname and database binding. Using independently validated signed identity pins; edge policy inventory remains unverified.")
class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self,*args,**kwargs): return None
def gate(suffix):
    try:
        request=urllib.request.Request(origin+suffix,headers={"User-Agent":"Mozilla/5.0","Accept":"text/html"})
        with urllib.request.build_opener(NoRedirect()).open(request,timeout=30):
            require(False,"Unexpected unauthenticated success")
    except urllib.error.HTTPError as e:
        if e.code in (301,302,303,307,308):
            u=urllib.parse.urlsplit(e.headers.get("Location") or "")
            require(u.scheme=="https" and hashlib.sha256(("https://"+u.netloc).encode()).hexdigest()==pins["OWNER_ACCESS_ISSUER_SHA256"],"Unexpected login redirect")
            return "Access login redirect"
        require(e.code in (401,403),"Unable to verify unauthenticated denial; HTTP "+str(e.code))
        return "HTTP "+str(e.code)
root=pathlib.Path("workers/brua1-owner-admin")
# Inbox schema is initialized inside the isolated Worker on its first valid owner save.
# Deployment no longer needs a separate remote D1 write credential for that table.
gate("/")
template=(root/"wrangler.toml.example").read_text()
require(template.count("REPLACE_WITH_VERIFIED_EXISTING_NETWORK_DATABASE_ID")==1 and 'workers_dev = false' in template and 'preview_urls = false' in template,"Unexpected template")
conf=template.replace("REPLACE_WITH_VERIFIED_EXISTING_NETWORK_DATABASE_ID",d1(ob[0])).replace("workers_dev = false","workers_dev = true")
conf+='\n[[d1_databases]]\nbinding = "COMMAND_DB"\ndatabase_name = "brua1-os-commands"\ndatabase_id = "'+command_id+'"\n'
conf+="\n[vars]\n"
for k,v in {**pins,"OWNER_ADMIN_ORIGIN":origin,"OS_COMMANDS_ENABLED":"true","OS_OWNER_INBOX_ENABLED":"true",**brain_vars,**pilot_vars}.items():
    conf+=k+" = "+json.dumps(v)+"\n"
# Wrangler prints variable values; keep its output out of public CI logs.
p=root/"wrangler.activate.toml"
try:
    p.write_text(conf)
    with tempfile.TemporaryFile() as output:
        result=subprocess.run(["npx","--yes","wrangler@4","deploy","--keep-vars","--config",str(p)],stdout=output,stderr=output,timeout=300)
    require(result.returncode==0,"Owner Worker deployment failed; private configuration omitted from logs")
finally:
    p.unlink(missing_ok=True)
# Confirm configuration readback before reporting deployment success.
new=get(path+"/settings")
stored={b.get("name"):b.get("text") for b in new["bindings"] if b.get("type")=="plain_text"}
require(all(stored.get(k)==v for k,v in {**pins,"OWNER_ADMIN_ORIGIN":origin,"OS_COMMANDS_ENABLED":"true","OS_OWNER_INBOX_ENABLED":"true"}.items()),"Identity or command flag readback mismatch")
for name,expected in (("NETWORK_DB",d1(ob[0])),("COMMAND_DB",command_id)):
    found=[b for b in new["bindings"] if b.get("name")==name and b.get("type")=="d1"]
    require(len(found)==1 and d1(found[0])==expected,"Database binding readback mismatch: "+name)
require(all(stored.get(k)==v for k,v in brain_vars.items()),"Central Brain configuration readback mismatch")
require(all(stored.get(k)==v for k,v in pilot_vars.items()),"COO review-pilot switch readback mismatch")
if "OS_BRAIN_SERVICE_ACCOUNT" in brain:
    require(any(b.get("name")=="OS_BRAIN_SERVICE_ACCOUNT" and b.get("type")=="secret_text" for b in new["bindings"]),"Central Brain secret not preserved")
if any(b.get("name")=="GA4_READONLY_OAUTH" for b in settings["bindings"]):
    require(any(b.get("name")=="GA4_READONLY_OAUTH" and b.get("type")=="secret_text" for b in new["bindings"]),"GA4 reporting secret not preserved")
print("Verified isolated COMMAND_DB binding and enabled owner-only command API.")
print("Owner Worker deployed with exact identity pins and existing database binding.")
for suffix in ("/","/api/members","/api/commands","/api/owner-inbox","/api/google-realtime"):
    print("Unauthenticated check "+suffix+": "+gate(suffix))
print("Unauthenticated requests denied. Interactive owner login still required; Access inventory not independently verified.")
