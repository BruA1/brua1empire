"""Read only the two existing isolated Music Network plan mappings. No D1 writes."""
import json, os, re, urllib.request
account=os.environ["CLOUDFLARE_ACCOUNT_ID"]
token=os.environ["CLOUDFLARE_D1_API_TOKEN"]
base="https://api.cloudflare.com/client/v4/accounts/"+account+"/d1/database"
def call(url,data=None):
    req=urllib.request.Request(url,data=None if data is None else json.dumps(data).encode(),headers={"Authorization":"Bearer "+token,"Content-Type":"application/json"})
    with urllib.request.urlopen(req,timeout=30) as r:
        x=json.load(r)
    assert x["success"]
    return x["result"]
matches=[d for d in call(base+"?name=brua1-music-network") if d["name"]=="brua1-music-network"]
assert len(matches)==1
uid=matches[0]["uuid"]
assert re.fullmatch(r"[0-9a-f-]{36}",uid) and not uid.startswith("aaf4b1d0-7d1b-437a")
results=call(base+"/"+uid+"/query",{"sql":"SELECT cycle, provider_plan_id, price_cents, currency, enrollment_enabled FROM network_billing_plans ORDER BY cycle","params":[]})
assert len(results)==1 and results[0]["success"]
rows=results[0]["results"]
assert len(rows)==2 and {r["cycle"]:r["price_cents"] for r in rows}=={"monthly":499,"annual":4999}
assert all(r["currency"]=="USD" and r["enrollment_enabled"]==0 and re.fullmatch(r"P-[A-Z0-9]{24}",r["provider_plan_id"]) for r in rows)
assert len({r["provider_plan_id"] for r in rows})==2
# Cross-check the two owner-activated plan IDs; never substitute other plans.
assert {r["cycle"]:r["provider_plan_id"] for r in rows}=={
    "monthly":"P-3058357093604013FNMCTNIQ",
    "annual":"P-3PD2803530443734KNMCTNIY",
}, "Owner-approved plan IDs differ from D1 mappings"
print(json.dumps(rows))
