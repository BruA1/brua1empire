"""Prepare ONLY the new isolated owner Worker. No member queries or database writes."""
import json, os, pathlib, re, urllib.request, urllib.error
account=os.environ["CLOUDFLARE_ACCOUNT_ID"]
assert re.fullmatch(r"[a-f0-9]{32}",account)
base="https://api.cloudflare.com/client/v4/accounts/"+account
def get(path, token):
 req=urllib.request.Request(base+path,headers={"Authorization":"Bearer "+token,"Accept":"application/json"})
 try:
  with urllib.request.urlopen(req,timeout=30) as response:
   data=json.load(response)
 except urllib.error.HTTPError as e:
  raise RuntimeError("Cloudflare readback HTTP "+str(e.code)) from None
 if not data.get("success"):
  raise RuntimeError("Cloudflare readback failed")
 return data["result"]
worker_token=os.environ["CLOUDFLARE_API_TOKEN"]
d1_token=os.environ["CLOUDFLARE_D1_API_TOKEN"]
# Refuse to overwrite an existing owner service; future releases use a separate reviewed workflow.
scripts=get("/workers/scripts",worker_token)
assert isinstance(scripts,list)
assert all(isinstance(s,dict) and isinstance(s.get("id"),str) for s in scripts)
assert not any(s["id"]=="brua1-owner-admin" for s in scripts), "Owner Worker already exists; refusing replacement"
settings=get("/workers/scripts/brua1-music-network/settings",worker_token)
bindings=[b for b in settings["bindings"] if b.get("name")=="NETWORK_DB" and b.get("type")=="d1"]
assert len(bindings)==1
matches=[d for d in get("/d1/database?name=brua1-music-network",d1_token) if d.get("name")=="brua1-music-network"]
assert len(matches)==1
uuid=matches[0]["uuid"]
assert re.fullmatch(r"[a-f0-9-]{36}",uuid)
assert (bindings[0].get("database_id") or bindings[0].get("id"))==uuid, "Database binding mismatch"
p=pathlib.Path("workers/brua1-owner-admin/wrangler.toml.example")
conf=p.read_text()
assert 'name = "brua1-owner-admin"' in conf and 'workers_dev = false' in conf and 'preview_urls = false' in conf
assert "routes =" not in conf and "[[routes]]" not in conf
assert conf.count("REPLACE_WITH_VERIFIED_EXISTING_NETWORK_DATABASE_ID")==1
p.with_name("wrangler.stage.toml").write_text(conf.replace("REPLACE_WITH_VERIFIED_EXISTING_NETWORK_DATABASE_ID",uuid))
print("Verified existing community database binding. New private Worker config prepared. No member data read.")
