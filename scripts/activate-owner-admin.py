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
require(all(b.get("name") in {"NETWORK_DB","OWNER_ACCESS_ISSUER","OWNER_ACCESS_AUD","OWNER_EMAIL","OWNER_ADMIN_ORIGIN"} for b in settings["bindings"]),"Unexpected existing binding; refusing deployment")
require(all(b.get("type")!="secret_text" for b in settings["bindings"]),"Existing secret configuration requires manual preservation")
sub=get("/workers/subdomain")["subdomain"]
require(re.fullmatch(r"[a-z0-9-]+",sub),"Invalid account subdomain")
origin="https://"+worker+"."+sub+".workers.dev"
state=get(path+"/subdomain")
require(state.get("enabled") is True and state.get("previews_enabled") is not True,"Production URL must be enabled with previews disabled")
# Match the owner-confirmed audience without publishing its raw value in this public repo.
expected_aud_hash="032b235c5793f96c67761dc0d153278973603e8a24b326b0c60890df58ab51a0"
def digest(value):
    return hashlib.sha256(value.encode()).hexdigest()
def is_expected_aud(value):
    return isinstance(value,str) and bool(re.fullmatch(r"[a-f0-9]{64}",value)) and digest(value)==expected_aud_hash
class LookupRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self,*args,**kwargs): return None
try:
    with urllib.request.build_opener(LookupRedirect()).open(origin,timeout=30):
        require(False,"Unexpected unauthenticated success")
except urllib.error.HTTPError as e:
    require(e.code in (301,302,303,307,308),"Expected Access redirect missing")
    location=e.headers.get("Location") or ""
    redirect=urllib.parse.urlsplit(location)
    require(redirect.scheme=="https" and re.fullmatch(r"[a-z0-9-]+\\.cloudflareaccess\\.com",redirect.hostname or ""),"Unexpected login redirect origin")
    values=urllib.parse.parse_qs(redirect.query)
    candidates=[v for key in ("kid","aud") for v in values.get(key,[]) if is_expected_aud(v)]
# The list endpoint accepts an exact audience filter. Fall back to a bounded list
# and compare the same pinned hash if the edge does not expose the audience.
apps=get("/access/apps?aud="+urllib.parse.quote(candidates[0])+"&per_page=100",access_token) if candidates else get("/access/apps?per_page=1000",access_token)
matching=[a for a in apps if is_expected_aud(a.get("aud"))]
require(len(matching)==1,"Owner-confirmed audience not returned by Access API")
app=matching[0]
aud=app["aud"]
workers=get("/workers/workers?per_page=100")
owner_workers=[w for w in workers if w.get("name")==worker]
require(len(owner_workers)==1 and isinstance(owner_workers[0].get("id"),str),"Immutable owner Worker ID not found")
worker_id=owner_workers[0]["id"]
dest=app.get("destinations") or []
require(len(dest)==1 and dest[0].get("type")=="worker" and dest[0].get("worker_id")==worker_id and not dest[0].get("overrides"),"Audience found but exact all-traffic Worker destination not verified")
policies=get("/access/apps/"+app["id"]+"/policies?per_page=100",access_token)
require(len(policies)==1,"Unexpected number of Access policies")
policy=policies[0]
require(policy.get("name")=="BruA1 Owner Only" and policy.get("decision")=="allow","Owner-only policy mismatch")
rules=policy.get("include") or []
require(1<=len(rules)<=2 and all(set(r)=={"email"} and isinstance(r["email"].get("email"),str) for r in rules),"Access policy is not restricted to individual addresses")
emails=[r["email"]["email"].strip().lower() for r in rules]
# Current owner authenticates via the existing Google-backed Cloudflare account.
gmail=[e for e in emails if e.endswith("@gmail.com")]
require(len(gmail)==1 and digest(gmail[0])=="63f134f7a95a689eadf8f0f1e2d31bed714d41eb058a2d60a04216d1eeaec4f4" and all(digest(e) in {"63f134f7a95a689eadf8f0f1e2d31bed714d41eb058a2d60a04216d1eeaec4f4","23796cf4f37aa96586dabe9ad83b9bc1f3432ce90b960d3a97bfa4f3974c37c9"} for e in emails),"Expected individual owner login not found")
org=get("/access/organizations",access_token)
issuer=org.get("auth_domain","")
if not issuer.startswith("https://"): issuer="https://"+issuer
issuer=issuer.rstrip("/")
require(re.fullmatch(r"https://[a-z0-9-]+\.cloudflareaccess\.com",issuer),"Invalid Access issuer")
print("Preflight passed: existing owner Worker, isolated database, production URL and owner-only Access policy verified. No member records queried.")
# Confirm unauthenticated access is intercepted before changing code.
class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self,*args,**kwargs): return None
def gate():
    try:
        with urllib.request.build_opener(NoRedirect()).open(origin,timeout=30):
            require(False,"Unexpected unauthenticated success")
    except urllib.error.HTTPError as e:
        require(e.code in (301,302,303,307,308) and (e.headers.get("Location") or "").startswith(issuer+"/"),"Expected Access login redirect missing")
gate()
root=pathlib.Path("workers/brua1-owner-admin")
template=(root/"wrangler.toml.example").read_text()
require(template.count("REPLACE_WITH_VERIFIED_EXISTING_NETWORK_DATABASE_ID")==1 and 'workers_dev = false' in template and 'preview_urls = false' in template,"Unexpected template")
conf=template.replace("REPLACE_WITH_VERIFIED_EXISTING_NETWORK_DATABASE_ID",d1(ob[0])).replace("workers_dev = false","workers_dev = true")
conf+="\n[vars]\n"
for k,v in {"OWNER_ACCESS_ISSUER":issuer,"OWNER_ACCESS_AUD":aud,"OWNER_EMAIL":gmail[0],"OWNER_ADMIN_ORIGIN":origin}.items():
    conf+=k+" = "+json.dumps(v)+"\n"
# Wrangler prints variable values; keep its output out of public CI logs.
p=root/"wrangler.activate.toml"
try:
    p.write_text(conf)
    with tempfile.TemporaryFile() as output:
        result=subprocess.run(["npx","--yes","wrangler@4","deploy","--config",str(p)],stdout=output,stderr=output,timeout=300)
    require(result.returncode==0,"Owner Worker deployment failed; private configuration omitted from logs")
finally:
    p.unlink(missing_ok=True)
gate()
print("Owner Worker deployed; unauthenticated Access redirect verified. Interactive owner login still required.")
