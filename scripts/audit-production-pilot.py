"""Read-only production pilot audit. Never print private keys, terms or customer data."""
import hashlib,json,os,re,sqlite3,sys,urllib.request
from pathlib import Path
PRODUCT="BRUA1-INS-0001"
HELD=("BRUA1-INS-0004","BRUA1-INS-0019","BRUA1-INS-0026")
SQL={
"inventory":("SELECT COUNT(*) AS tracks, COALESCE(SUM(sale_enabled),0) AS enabled, COALESCE(SUM(CASE WHEN product_id IN (?,?,?) THEN 1 ELSE 0 END),0) AS held FROM commerce_products",HELD),
"pilot":("SELECT sale_enabled,rights_cleared,independent_qa_pass FROM commerce_products WHERE product_id=? AND title=?", (PRODUCT,"108 in the Shade")),
"assets":("SELECT format, size_bytes, private_r2_qa_pass, independent_qa_pass, rights_cleared FROM commerce_audio_assets WHERE product_id=? ORDER BY format",(PRODUCT,)),
"schedule":("SELECT schedule_sha256,schedule_document FROM commerce_publishing_schedules WHERE product_id=?",(PRODUCT,)),
"terms":("SELECT version,sha256,document_text FROM commerce_approved_terms",()),
}
def verified_hash(text,digest):
    return isinstance(text,str) and hashlib.sha256(text.encode()).hexdigest()==digest
def audit(query):
    inv=query(*SQL["inventory"])[0]
    pilot=query(*SQL["pilot"])
    assets=query(*SQL["assets"])
    schedules=query(*SQL["schedule"])
    terms=query(*SQL["terms"])
    assert inv["tracks"]==36 and inv["enabled"]==0 and inv["held"]==0, "Unexpected inventory or active sales; stop"
    assert len(pilot)==1 and pilot[0]["sale_enabled"]==0, "Pilot not uniquely identified and locked"
    print("PASS: 36 tracks disabled; three held tracks excluded; 108 in the Shade identified")
    result={
       "pilot_mp3_and_wav_mapped":len(assets)==2 and {a["format"] for a in assets}=={"mp3","wav"} and all((a["size_bytes"] or 0)>2048 for a in assets),
       "pilot_product_rights_cleared":pilot[0]["rights_cleared"]==1,
       "pilot_product_independent_qa":pilot[0]["independent_qa_pass"]==1,
       "pilot_assets_r2_qa":len(assets)==2 and all(a["private_r2_qa_pass"]==1 for a in assets),
       "pilot_assets_rights_cleared":len(assets)==2 and all(a["rights_cleared"]==1 for a in assets),
       "pilot_assets_independent_qa":len(assets)==2 and all(a["independent_qa_pass"]==1 for a in assets),
       "pilot_single_valid_publishing_schedule":len(schedules)==1 and verified_hash(schedules[0]["schedule_document"],schedules[0]["schedule_sha256"]),
       "approved_terms_candidate_present":any(re.fullmatch(r"BRUA1-LEGAL-APPROVED-[A-Z0-9_-]+",t["version"]) and verified_hash(t["document_text"],t["sha256"]) for t in terms),
    }
    for k,v in result.items(): print(k+": "+("PRESENT" if v else "NOT VERIFIED"))
    print("No database writes, no audio released, no PayPal requests. Tax, policy, rights evidence and owner approval are separate release gates.")
    return result
def selftest():
    c=sqlite3.connect(":memory:")
    c.row_factory=sqlite3.Row
    for p in ("commerce-schema-staging","publishing-schedules-staging","checkout-ledger-staging"):
        c.executescript(Path("fulfillment/"+p+".sql").read_text())
    c.execute("INSERT INTO commerce_products(product_id,title) VALUES(?,?)",(PRODUCT,"108 in the Shade"))
    c.executemany("INSERT INTO commerce_products(product_id,title) VALUES(?,?)",[(f"FIXTURE-{i}","Fixture") for i in range(35)])
    c.execute("INSERT INTO commerce_audio_assets(product_id,format,r2_object_key,size_bytes) VALUES(?,?,?,?)",(PRODUCT,"mp3","fixture",4096))
    c.execute("INSERT INTO commerce_audio_assets(product_id,format,r2_object_key,size_bytes) VALUES(?,?,?,?)",(PRODUCT,"wav","fixture",4096))
    query=lambda sql,params: [dict(r) for r in c.execute(sql,params)]
    r=audit(query)
    assert r["pilot_mp3_and_wav_mapped"] and not r["approved_terms_candidate_present"] and not r["pilot_product_rights_cleared"]
    c.execute("UPDATE commerce_products SET sale_enabled=1 WHERE product_id=?",(PRODUCT,))
    try: audit(query)
    except AssertionError: print("PASS: audit refuses unexpected active sales")
    else: raise AssertionError("Active sale not rejected")
def remote():
    account=os.environ["CLOUDFLARE_ACCOUNT_ID"];token=os.environ["CLOUDFLARE_D1_API_TOKEN"]
    base="https://api.cloudflare.com/client/v4/accounts/"+account+"/d1/database"
    def call(url,body=None):
        req=urllib.request.Request(url,data=None if body is None else json.dumps(body).encode(),headers={"Authorization":"Bearer "+token,"Content-Type":"application/json"})
        with urllib.request.urlopen(req,timeout=30) as resp: p=json.load(resp)
        assert p.get("success"),"Cloudflare D1 request failed"
        return p["result"]
    db=[x for x in call(base+"?name=brua1-orders-production") if x.get("name")=="brua1-orders-production"]
    assert len(db)==1 and re.fullmatch(r"aaf4b1d0-7d1b-437a-[0-9a-f]{4}-[0-9a-f]{12}",db[0]["uuid"]), "Wrong database"
    def query(sql,params):
        assert (sql,params) in SQL.values() and sql.startswith("SELECT ") and ";" not in sql
        r=call(base+"/"+db[0]["uuid"]+"/query",{"sql":sql,"params":list(params)})
        assert len(r)==1 and r[0].get("success"),"Read query failed"
        return r[0]["results"]
    audit(query)
if __name__=="__main__":
    if sys.argv[1:]==["--selftest"]: selftest()
    elif sys.argv[1:]==["--remote"]:
        try: remote()
        except Exception as e: sys.exit("Read-only pilot audit stopped: "+type(e).__name__)
    else: sys.exit("Specify --selftest or --remote")
