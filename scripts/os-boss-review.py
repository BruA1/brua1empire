"""Scope and release provenance checks. Independent Boss review is advisory; CEO controls authorization."""
import json, os, re, subprocess, sys, urllib.request
BASELINE="d875ead35ca782c6e552cfcf4466abe6b3b474c5"
PREFIX="workers/brua1-owner-admin/"
EXTRA={"tests/owner-admin.test.mjs","scripts/activate-owner-admin.py"}
ADMIN_ALLOWED={PREFIX+name for name in ("dashboard.mjs","index.mjs","commands.mjs","registry.mjs","auth.mjs","commands-schema.sql")}|{"tests/owner-admin.test.mjs"}
POLICY={"scripts/os-boss-review.py",".github/workflows/os-boss-review.yml",".github/workflows/activate-owner-admin.yml",".github/workflows/owner-admin-review.yml","scripts/os-agent-proposal.py",".github/workflows/os-agent-proposals.yml",".github/CODEOWNERS","CODEOWNERS","docs/os-boss-approval.md"}
def backend(path):
    return path in EXTRA or (path.startswith(PREFIX) and path!=PREFIX+"dashboard.mjs")
def protected(path):
    return backend(path) or path in POLICY
def require(condition,reason):
    if not condition: raise RuntimeError(reason)
def admin_scope(pr,files,admin_login,boss_login):
    if not admin_login:return
    require(admin_login.lower()!=boss_login.lower(),"Secretary and Boss identities must be distinct")
    if pr["user"]["login"].lower()!=admin_login.lower():return
    for f in files:
        require(f["filename"] in ADMIN_ALLOWED and (not f.get("previous_filename") or f["previous_filename"] in ADMIN_ALLOWED),"Secretary may modify Executive Command Center source only")
def api(path):
    require(path.startswith("/repos/BruA1/brua1empire/"),"Repository scope violation")
    token=os.environ.get("GH_TOKEN")
    require(bool(token),"GitHub read token missing")
    req=urllib.request.Request("https://api.github.com"+path,headers={"Authorization":"Bearer "+token,"Accept":"application/vnd.github+json","X-GitHub-Api-Version":"2022-11-28"})
    with urllib.request.urlopen(req,timeout=30) as response: return json.load(response)
def pages(path):
    rows=[]
    for page in range(1,31):
        batch=api(path+("&" if "?" in path else "?")+f"per_page=100&page={page}")
        require(isinstance(batch,list),"Unexpected GitHub response")
        rows.extend(batch)
        if len(batch)<100:return rows
    raise RuntimeError("Incomplete paginated evidence")
def approval(pr,reviews,reviewer):
    require(bool(reviewer) and re.fullmatch(r"[A-Za-z0-9-]+(?:\[bot\])?",reviewer),"Independent Boss reviewer not configured")
    reviewer=reviewer.lower()
    require(pr["user"]["login"].lower()!=reviewer,"Self-approval forbidden")
    head=pr["head"]["sha"]
    decisions=[r for r in reviews if (r.get("user") or {}).get("login","").lower()==reviewer and r.get("state") in ("APPROVED","CHANGES_REQUESTED","DISMISSED")]
    decisions.sort(key=lambda r:(r.get("submitted_at") or "",r["id"]))
    require(bool(decisions),"Boss review required")
    latest=decisions[-1]
    require(latest["state"]=="APPROVED" and latest.get("commit_id")==head,"Approval absent, revoked, or stale: exact current head required")
    if pr.get("merged_at"):
        require(bool(latest.get("submitted_at")) and latest["submitted_at"]<=pr["merged_at"],"Approval must precede merge")
    return head
def git(*args):
    return subprocess.check_output(["git",*args],text=True).strip()
def local_tree(commit):
    rows=git("ls-tree","-r",commit).splitlines()
    return {p:(mode,sha) for line in rows if line for meta,p in [line.split("\t",1)] for mode,kind,sha in [meta.split()] if backend(p)}
def remote_tree(commit):
    commit_data=api("/repos/BruA1/brua1empire/git/commits/"+commit)
    result=api("/repos/BruA1/brua1empire/git/trees/"+commit_data["tree"]["sha"]+"?recursive=1")
    require(not result.get("truncated"),"Incomplete approved tree")
    return {r["path"]:(r["mode"],r["sha"]) for r in result["tree"] if r["type"]=="blob" and backend(r["path"])}
def check_pr(number):
    root="/repos/BruA1/brua1empire/pulls/"+str(number)
    pr=api(root)
    require(pr["base"]["ref"]=="main","Not main-targeted")
    files=pages(root+"/files")
    require(len(files)==pr["changed_files"],"Incomplete PR file evidence")
    admin_scope(pr,files,os.getenv("OS_ADMIN_DEVELOPER_LOGIN",""),os.getenv("OS_BOSS_REVIEWER_LOGIN",""))
    if not any(protected(f["filename"]) or protected(f.get("previous_filename","")) for f in files):
        print("PASS: No protected backend or review-policy files changed");return
    # CEO may override the procedural Boss review. Do not fake a GitHub approval.
    reviewer=os.getenv("OS_BOSS_REVIEWER_LOGIN","")
    if reviewer:
        try:
            approval(pr,pages(root+"/reviews"),reviewer)
            print("INFO: Independent Boss approval verified for exact PR head")
        except RuntimeError as exc:
            print("ADVISORY: "+str(exc))
    else:
        print("ADVISORY: Independent Boss reviewer not configured; use CEO/Boss bridge authorization")
    print("PASS: Scope check; authorization remains a separate procedural record")
def changed_paths(before,after):
    return {p for p in before.keys()|after.keys() if before.get(p)!=after.get(p)}
def verify_merge_delta(before,after,branch_base,head):
    # The exact PR may be based on an older main. Verify its changes, not
    # unrelated files inherited from the actual first parent of the merge.
    delta=changed_paths(before,after)
    proposed=changed_paths(branch_base,head)
    require(delta<=proposed,"Protected merge introduced a change absent from the exact PR")
    require(all(after.get(p)==head.get(p) for p in delta),"Protected merged file differs from exact PR revision")
    # A PR must not silently discard any protected change it proposed.
    require(all(after.get(p)==head.get(p) for p in proposed),"Protected PR change omitted or altered during merge")
def check_deployment():
    current=local_tree("HEAD")
    baseline=local_tree(BASELINE)
    if current==baseline:
        print("PASS: Backend tree unchanged from previously deployed baseline");return
    commits=git("rev-list","--first-parent",BASELINE+"..HEAD").splitlines()
    require(len(commits)<=500,"Review history exceeds bounded verification")
    require(bool(commits) and git("rev-parse",commits[-1]+"^1")==BASELINE,"Baseline not on first-parent history")
    verified=0
    for changed in reversed(commits):
        before=local_tree(changed+"^1")
        after=local_tree(changed)
        if before==after:continue
        parents=git("rev-list","--parents","-n","1",changed).split()[1:]
        require(len(parents) in (1,2),"Unsupported protected merge parent count")
        prs=pages("/repos/BruA1/brua1empire/commits/"+changed+"/pulls")
        candidates=[p for p in prs if p.get("merged_at") and p.get("merge_commit_sha")==changed and p["base"]["ref"]=="main"]
        require(len(candidates)==1,"No unique reviewed merge for changed backend")
        pr=candidates[0]
        head=pr["head"]["sha"]
        require(re.fullmatch(r"[0-9a-f]{40}",head),"Invalid PR revision")
        proposed=remote_tree(head)
        if len(parents)==2:
            require(head==parents[1],"Exact PR head does not match merge parent")
            require(proposed==local_tree(head),"Remote exact PR tree differs from local history")
            base=git("merge-base",parents[0],head)
            branch_base=local_tree(base)
        else:
            # GitHub squash merges have one parent. Require the unique merged PR
            # and compare its exact source against the actual merge base.
            comparison=api("/repos/BruA1/brua1empire/compare/"+parents[0]+"..."+head)
            base=comparison["merge_base_commit"]["sha"]
            require(re.fullmatch(r"[0-9a-f]{40}",base),"Invalid squash PR merge base")
            branch_base=remote_tree(base)
            require(branch_base==local_tree(base),"Remote squash merge base differs from local history")
        verify_merge_delta(before,after,branch_base,proposed)
        verified+=1
        print("PASS: Protected merge PR #"+str(pr["number"])+" exact source delta verified")
    require(verified>0,"No attributable protected backend commit")
    print("PASS: All protected merge deltas verified; protected release authorization still required")
def selftest():
    p={"user":{"login":"admin-agent"},"head":{"sha":"a"*40}}
    good={"id":1,"user":{"login":"boss-agent"},"state":"APPROVED","commit_id":"a"*40,"submitted_at":"2026-11-29T00:00:00Z"}
    assert approval(p,[good],"boss-agent")=="a"*40
    for reviews,reviewer,pr in [([],"boss-agent",p),([good],"",p),([good],"admin-agent",p),([{**good,"commit_id":"b"*40}],"boss-agent",p),([good,{**good,"id":2,"state":"CHANGES_REQUESTED"}],"boss-agent",p),([good,{**good,"id":2,"state":"DISMISSED"}],"boss-agent",p)]:
        try: approval(pr,reviews,reviewer)
        except RuntimeError: pass
        else: raise AssertionError("Invalid approval accepted")
    assert backend(PREFIX+"auth.mjs") and protected(".github/workflows/os-boss-review.yml")
    assert not backend(PREFIX+"dashboard.mjs") and not protected("index.html")
    # A review after merge is not pre-merge authorization.
    try: approval({**p,"merged_at":"2026-11-28T00:00:00Z"},[good],"boss-agent")
    except RuntimeError: pass
    else: raise AssertionError("Post-merge approval accepted")
    for path in ADMIN_ALLOWED:
        admin_scope(p,[{"filename":path}],"admin-agent","boss-agent")
    for f in [{"filename":"index.html"},{"filename":"workers/brua1-music-network/index.mjs"},{"filename":".github/workflows/activate-owner-admin.yml"},{"filename":PREFIX+"index.mjs","previous_filename":"shop.html"},{"filename":"scripts/os-boss-review.py"}]:
        try: admin_scope(p,[f],"admin-agent","boss-agent")
        except RuntimeError: pass
        else: raise AssertionError("Secretary outside-scope file accepted")
    # Parallel PRs may preserve unrelated merged changes, but may not alter
    # proposed content, inject a protected file, or silently drop a PR delta.
    base={"a":("100644","old"),"b":("100644","old")}
    first={"a":("100644","new-a"),"b":("100644","old")}
    head={"a":("100644","old"),"b":("100644","new-b")}
    merged={"a":("100644","new-a"),"b":("100644","new-b")}
    verify_merge_delta(first,merged,base,head)
    verify_merge_delta(base,{"a":base["a"]},base,{"a":base["a"]})
    for bad in [first,{**merged,"b":("100644","tampered")},{**merged,"c":("100644","injected")},{**merged,"a":base["a"]}]:
        try: verify_merge_delta(first,bad,base,head)
        except RuntimeError: pass
        else: raise AssertionError("Invalid protected merge accepted")
    print("PASS: exact approval and Executive Command Center-only scope tests")
if __name__=="__main__":
    try:
        if sys.argv[1]=="--self-test":selftest()
        elif sys.argv[1]=="--pr":check_pr(int(sys.argv[2]))
        elif sys.argv[1]=="--deploy":check_deployment()
        elif sys.argv[1]=="--needs-release-approval":print("true" if local_tree("HEAD")!=local_tree(BASELINE) else "false")
        else:raise RuntimeError("Unknown mode")
    except Exception as e:
        print("BLOCKED:",str(e) if isinstance(e,RuntimeError) else type(e).__name__)
        sys.exit(1)
