"""No-deployment Worker packaging experiment; exact previously verified candidate.
No candidate output is published, and no cloud credentials are present.
This is packaging evidence only, not a rerun of the full 51 gates.
"""
import hashlib,json,os,shutil,subprocess,tarfile,tempfile,time,uuid
from pathlib import Path
SHA="e65dfa273b83a7c60c2771d668c16b24797a2e4e"
BRANCH="integration/group-album-1229"
REPO="https://github.com/Bella0960/q7v2k9n4x6r8.git"
IMAGE="mcr.microsoft.com/playwright:v1.64.1-noble"
CWD="/work/candidate"
WRANGLER="4.161.0"
def say(s):print(s,flush=True)
def run(c,**kw):return subprocess.run(c,**kw)
def snap(container,remote,local,root):
    with local.open("xb") as f:
        r=run(["docker","cp",container+":"+remote,"-"],stdout=f,stderr=subprocess.DEVNULL,timeout=300)
    if r.returncode:raise RuntimeError("private archive failed")
    result={};dirs=set()
    with tarfile.open(local,"r:*") as t:
        for x in t:
            n=x.name.rstrip("/")
            if n==root and x.isdir():continue
            if not n.startswith(root+"/") or any(k in ("",".","..") for k in n.split("/")):raise RuntimeError("unsafe path")
            n=n[len(root)+1:]
            if n in result or n in dirs:raise RuntimeError("duplicate path")
            if x.isdir():dirs.add(n);continue
            if not x.isfile() or x.islnk() or x.issym():raise RuntimeError("nonregular artifact")
            if x.size>1024**3:raise RuntimeError("file too large")
            f=t.extractfile(x);h=hashlib.sha256();size=0
            for part in iter(lambda:f.read(1024*1024),b""):h.update(part);size+=len(part)
            if size!=x.size:raise RuntimeError("truncated artifact")
            result[n]=(size,h.hexdigest())
    if not result:raise RuntimeError("empty archive")
    return result
with tempfile.TemporaryDirectory(prefix="qa-worker-dry-") as td:
    tmp=Path(td);name="qa-worker-"+uuid.uuid4().hex
    run(["docker","pull",IMAGE],check=True,stdout=subprocess.DEVNULL)
    img=subprocess.check_output(["docker","image","inspect","--format","{{.Id}}",IMAGE],text=True).strip()
    try:
        run(["docker","run","-d","--name",name,"--init","--security-opt","no-new-privileges:true","--pids-limit","2048","--memory","6g","--shm-size","1g",img,"sleep","7200"],check=True,stdout=subprocess.DEVNULL)
        host=Path(shutil.which("node")).resolve()
        if subprocess.check_output([str(host),"--version"],text=True).strip()!="v22.23.5":raise RuntimeError("Node version mismatch")
        run(["docker","cp",str(host.parent.parent),name+":/opt/verified-node"],check=True,stdout=subprocess.DEVNULL)
        def exec_(args,stage,user="pwuser",cwd=CWD,timeout=900):
            cmd=["docker","exec","--user",user,"--workdir",cwd,"--env","CI=true","--env","WRANGLER_SEND_METRICS=false","--env","PATH=/opt/verified-node/bin:/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin","--env","HOME="+("/root" if user=="root" else "/home/pwuser"),name]+args
            t=time.monotonic();r=run(cmd,capture_output=True,timeout=timeout)
            if r.returncode:
                # Fixed failure categories only, no raw logs/config.
                raw=(r.stdout+r.stderr).decode("utf8","replace").lower()
                for k in ["enoent","permission denied","could not resolve","failed to connect","not found","dry run","bzip2","out of memory","invalid argument","unexpected","no-bundle"]:
                    if k in raw:say("FAIL_CLASS "+k)
                raise RuntimeError("failed stage "+stage)
            say("STAGE "+stage+" pass "+str(round(time.monotonic()-t,2)))
            return r.stdout.decode("utf8","replace").strip()
        exec_(["sh","-c","command -v bzip2 >/dev/null || (apt-get update -qq && apt-get install -y --no-install-recommends bzip2); mkdir -p /work; chown pwuser:pwuser /work"],"tooling",user="root",cwd="/",timeout=300)
        exec_(["git","clone","--no-checkout",REPO,"candidate"],"checkout",cwd="/work")
        exec_(["git","fetch","--no-tags","origin",SHA],"fetch")
        exec_(["git","checkout","-b",BRANCH,SHA],"pin")
        if exec_(["git","rev-parse","HEAD"],"head")!=SHA or exec_(["git","status","--porcelain"],"clean")!="":raise RuntimeError("wrong candidate")
        exec_(["python3","-c","import os; assert os.getuid()!=0; assert not os.path.exists('/var/run/docker.sock'); assert 'CLOUDFLARE_API_TOKEN' not in os.environ and 'GITHUB_TOKEN' not in os.environ"],"no_credentials")
        exec_(["npm","ci","--no-audit","--no-fund"],"deps")
        exec_(["npm","run","build"],"build")
        a=snap(name,CWD+"/dist",tmp/"before.tar","dist")
        # This is identical to the current release receipt stamp, not a deployment.
        exec_(["node","-e","require('fs').writeFileSync('dist/qa-build-receipt.json',JSON.stringify({sourceCommit:process.argv[1]})+'\\n')",SHA],"stamp")
        b=snap(name,CWD+"/dist",tmp/"stamped.tar","dist")
        expected=(len(json.dumps({"sourceCommit":SHA},separators=(",",":")).encode()+b"\n"),hashlib.sha256(json.dumps({"sourceCommit":SHA},separators=(",",":")).encode()+b"\n").hexdigest())
        if b.get("qa-build-receipt.json")!=expected or any(b.get(k)!=v for k,v in a.items()) or set(b)!=set(a)|{"qa-build-receipt.json"}:raise RuntimeError("receipt altered static tree")
        say("STATIC_ONLY_RECEIPT_ADDED files="+str(len(b)))
        cmd=["npx","--yes","wrangler@"+WRANGLER]
        version=exec_(cmd+["--version"],"wrangler_version")
        if WRANGLER not in version:raise RuntimeError("Wrangler version differs")
        # No deploy invocation without --dry-run anywhere in this experiment.
        exec_(cmd+["deploy","--config","wrangler.qa.jsonc","--dry-run","--outdir","/work/bundle-first"],"original_worker_dry_run")
        original=snap(name,"/work/bundle-first",tmp/"original.tar","bundle-first")
        # Only the documented Worker entry override; original QA config unchanged.
        if "worker.js" not in original:raise RuntimeError("expected Worker entry missing")
        exec_(cmd+["deploy","/work/bundle-first/worker.js","--config","wrangler.qa.jsonc","--no-bundle","--dry-run","--outdir","/work/bundle-replay"],"sealed_worker_dry_run")
        replay=snap(name,"/work/bundle-replay",tmp/"replay.tar","bundle-replay")
        if original["worker.js"]!=replay.get("worker.js"):raise RuntimeError("Worker bytes changed on replay")
        # Every JS/module payload must be identical; sourcemap/readme metadata are reported separately.
        def payload(m):return {k:v for k,v in m.items() if not k.endswith(".map") and k.lower()!="readme.md"}
        if payload(original)!=payload(replay):raise RuntimeError("module payload changed")
        say("WORKER_PAYLOAD_BYTE_IDENTICAL files="+str(len(payload(original)))+" all_output_identical="+str(original==replay))
        if exec_(["git","status","--porcelain"],"source_clean")!="":raise RuntimeError("tracked source changed")
        finished=time.monotonic()
        run(["docker","stop","--time","3",name],check=True,stdout=subprocess.DEVNULL)
        if subprocess.check_output(["docker","inspect","--format","{{.State.Running}}",name],text=True).strip()!="false":raise RuntimeError("container alive")
        final=snap(name,CWD+"/dist",tmp/"final.tar","dist")
        sealed=snap(name,"/work/bundle-first",tmp/"sealed.tar","bundle-first")
        if final!=b or sealed!=original:raise RuntimeError("after-stop artifact changed")
        say("SEALED_STATIC_AND_WORKER_BYTE_IDENTICAL seconds="+str(round(time.monotonic()-finished,2)))
        say("NO_DEPLOYMENT; packaging only, existing live QA guards still required")
    finally:run(["docker","rm","-f",name],stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL)
