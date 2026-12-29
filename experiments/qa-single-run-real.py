"""Independent no-deployment experiment. Full reviewed gate plan; no live publish.
Static artifact identity only; worker bundling and release guards remain future work.
Never publish raw candidate logs or real build artifacts.
"""
import hashlib, json, os, posixpath, re, shutil, subprocess, tarfile, tempfile, time, uuid
from pathlib import Path
BASE=Path(__file__).parent
CONFIG=json.loads((BASE/"qa-single-run-plan.json").read_text())
SHA=CONFIG["candidate"]; GATES=CONFIG["gates"]
assert SHA=="e65dfa273b83a7c60c2771d668c16b24797a2e4e" and len(GATES)==51
assert GATES[19]==["npx","playwright","install","--with-deps","chromium"]
assert GATES[37]==["node","scripts/qa-install-webkit.mjs"]
IMAGE="mcr.microsoft.com/playwright:v1.64.1-noble"
REPO="https://github.com/Bella0960/q7v2k9n4x6r8.git"
BRANCH="integration/group-album-1229"
CWD="/work/candidate"
def say(s): print(s,flush=True)
def run(cmd, **kw): return subprocess.run(cmd, **kw)
def sha_bytes(b): return hashlib.sha256(b).hexdigest()
def archive_manifest(path):
    """No extraction; validate regular files and safe paths; hash exact bytes."""
    found={}; dirs=set(); total=0
    with tarfile.open(path,"r:*") as t:
        for item in t:
            name=item.name.rstrip("/")
            if name=="dist" and item.isdir(): continue
            if not name.startswith("dist/") or any(v in ("",".","..") for v in name.split("/")):
                raise RuntimeError("unsafe archive path")
            if name in found or name in dirs: raise RuntimeError("duplicate archive path")
            if item.isdir(): dirs.add(name);continue
            if not item.isfile() or item.issym() or item.islnk(): raise RuntimeError("not regular archive file")
            if item.size<0 or item.size>1024**3: raise RuntimeError("unexpected file size")
            total+=item.size
            if total>5*1024**3: raise RuntimeError("artifact too large")
            f=t.extractfile(item)
            if f is None: raise RuntimeError("missing file bytes")
            h=hashlib.sha256(); count=0
            for b in iter(lambda:f.read(1024*1024),b""): h.update(b);count+=len(b)
            if count!=item.size: raise RuntimeError("truncated archive")
            found[name]=(count,h.hexdigest())
    if "dist/index.html" not in found or "dist/account/index.html" not in found:
        raise RuntimeError("expected built entry missing")
    return found,total
def snapshot(name, path):
    t=time.monotonic()
    with path.open("xb") as f:
        r=run(["docker","cp",name+":"+CWD+"/dist","-"],stdout=f,stderr=subprocess.DEVNULL,timeout=300)
    if r.returncode!=0:raise RuntimeError("artifact export failed")
    m,total=archive_manifest(path)
    say(f"STATIC_SNAPSHOT files={len(m)} bytes={total} seconds={time.monotonic()-t:.2f}")
    return m
with tempfile.TemporaryDirectory(prefix="qa-real-experiment-") as td:
    tmp=Path(td); name="qa-real-"+uuid.uuid4().hex
    say("Pull isolated Playwright image")
    run(["docker","pull",IMAGE],check=True,stdout=subprocess.DEVNULL)
    image_id=subprocess.check_output(["docker","image","inspect","--format","{{.Id}}",IMAGE],text=True).strip()
    say("ISOLATED_IMAGE_ID "+image_id)
    try:
        # No host mounts, no Docker socket, no secrets, no privileged mode.
        # Root exists only inside isolated container for reviewed OS/browser provisioning.
        run(["docker","run","-d","--name",name,"--init","--security-opt","no-new-privileges:true","--pids-limit","2048","--memory","6g","--shm-size","1g",image_id,"sleep","7200"],check=True,stdout=subprocess.DEVNULL)
        host_node=Path(shutil.which("node")).resolve()
        if host_node.parent.name!="bin" or subprocess.check_output([str(host_node),"--version"],text=True).strip()!="v22.23.5": raise RuntimeError("trusted Node toolchain mismatch")
        run(["docker","cp",str(host_node.parent.parent),name+":/opt/verified-node"],check=True,stdout=subprocess.DEVNULL)
        def execute(args,user="pwuser",cwd=CWD,timeout=4200,log=None):
            cmd=["docker","exec","--user",user,"--workdir",cwd,"--env","CI=true","--env","PATH=/opt/verified-node/bin:/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin","--env","HOME="+("/root" if user=="root" else "/home/pwuser"),name]+args
            if log is None:
                r=run(cmd,capture_output=True,text=True,timeout=timeout)
                if r.returncode!=0:raise RuntimeError("isolated setup failed")
                return r.stdout.strip()
            with log.open("wb") as f:
                r=run(cmd,stdout=f,stderr=subprocess.STDOUT,timeout=timeout)
            return r.returncode
        # The standard hosted runner already contains bzip2; the Playwright image does not.
        # Install only that missing OS decompressor before the original 51 gates.
        execute(["sh","-c","command -v bzip2 >/dev/null 2>&1 || (apt-get update -qq && apt-get install -y --no-install-recommends bzip2)"],user="root",cwd="/",timeout=300)
        execute(["bzip2","--help"],cwd="/",timeout=30)
        say("ISOLATED_BZIP2_READY")
        execute(["sh","-c","mkdir -p /work && chown pwuser:pwuser /work"],user="root",cwd="/")
        node=execute(["node","-p","process.versions.node"],cwd="/work")
        say("ISOLATED_NODE "+node)
        if node!="22.23.5": raise RuntimeError("Node version differs from approved runner")
        execute(["git","clone","--no-checkout",REPO,"candidate"],cwd="/work",timeout=180)
        execute(["git","fetch","--no-tags","origin",SHA],timeout=180)
        execute(["git","checkout","-b",BRANCH,SHA])
        if execute(["git","rev-parse","HEAD"])!=SHA or execute(["git","status","--porcelain"])!="":
            raise RuntimeError("candidate identity or cleanliness mismatch")
        if execute(["git","ls-remote","--heads","origin",BRANCH]).split()[0]!=SHA:
            raise RuntimeError("candidate branch moved")
        say("EXACT_CANDIDATE "+SHA)
        # No host secret values or repo credentials are passed. Test user is non-root.
        execute(["python3","-c","import os; assert os.getuid()!=0; assert not os.path.exists('/var/run/docker.sock'); assert 'CLOUDFLARE_API_TOKEN' not in os.environ and 'GITHUB_TOKEN' not in os.environ"])
        say("ISOLATED_USER_NO_DEPLOY_CREDS")
        first=None; records=[]; start=time.monotonic()
        for num,args in enumerate(GATES,1):
            t=time.monotonic();say(f"REAL_GATE:{num}/51:start")
            # Only the unchanged browser OS provisioning gates need container-root.
            user="root" if num in (20,38) else "pwuser"
            rc=execute(args,user=user,log=tmp/f"gate-{num}.log")
            if rc==0 and num==20:
                exists=execute(["node","-e","console.log(require('fs').existsSync('tests/moments-publication.browser.mjs'))"])
                if exists=="true":
                    rc=execute(["node","tests/moments-publication.browser.mjs"],log=tmp/"gate-20-supplemental.log")
                    say("REAL_SUPPLEMENTAL:"+("pass" if rc==0 else "fail"))
            records.append((num,rc))
            say(f"REAL_GATE:{num}/51:"+("pass" if rc==0 else "fail")+f":{time.monotonic()-t:.2f}s")
            if rc!=0:
                # Only test filename and line number from structured TAP stack.
                for fp in [tmp/f"gate-{num}.log",tmp/"gate-20-supplemental.log"]:
                    if not fp.exists():continue
                    tail=fp.read_bytes()[-2*1024*1024:].decode("utf8","replace")
                    for match in sorted(set(re.findall(r"tests/[A-Za-z0-9_.-]+\\.(?:mjs|js):[0-9]+",tail)))[:12]:
                        say("FAIL_LOCATION "+match)
                    # Fixed categories only; never print raw candidate logs or URLs.
                    cats={
                        "missing-curl": r"spawnSync curl ENOENT|curl: not found",
                        "missing-bzip2": r"bzip2.*(?:not found|Cannot exec|No such file)",
                        "missing-command": r"ENOENT|command not found|not found",
                        "permission": r"EACCES|Permission denied|EPERM",
                        "network": r"curl: \([0-9]+\)|Could not resolve|Failed to connect|ETIMEDOUT|ECONNRESET",
                        "voice-integrity": r"voice archive hash mismatch|Voice model integrity failure|Foreign voice model integrity|Foreign pack manifest mismatch|Voice identity mismatch",
                        "archive": r"tar:|archive hash mismatch",
                        "vite-resolve": r"Could not resolve|RollupError|failed to load config",
                        "memory": r"heap out of memory|Killed|ENOMEM",
                        "disk": r"ENOSPC|No space left",
                        "build-assertion": r"AssertionError|ERR_ASSERTION",
                        "syntax": r"SyntaxError|TypeError|ReferenceError",
                        "npm-error": r"npm ERR!|npm error|npm WARN"
                    }
                    for label,pattern in cats.items():
                        if re.search(pattern,tail,re.I):say("FAIL_CATEGORY "+label)
                    for f in ("prepare-builtin-voice-pack.mjs","prepare-foreign-voice-pack.mjs","postbuild.mjs","vite.config.js","transpile-chrome61.mjs","stamp-pwa-release.mjs"):
                        if f in tail:say("BUILD_STAGE_REFERENCE "+f)
                for proc in ("curl","tar","bzip2","git","node","npm"):
                    available=execute(["sh","-c","command -v "+proc+" >/dev/null 2>&1 && printf present || printf absent"])
                    say("TOOL_"+proc.upper()+" "+available)
                raise RuntimeError(f"required real gate {num} failed")
            if num==13:first=snapshot(name,tmp/"first.tar")
        if records!=[(i,0) for i in range(1,52)]:raise RuntimeError("gate ledger mismatch")
        if execute(["git","status","--porcelain"])!="":raise RuntimeError("tests modified tracked source")
        if execute(["git","rev-parse","HEAD"])!=SHA:raise RuntimeError("candidate changed")
        completed=time.monotonic()
        say(f"REAL_GATES_ALL_PASS elapsed={completed-start:.2f}s")
        # Stop entire namespace before exporting private immutable bytes.
        run(["docker","stop","--time","3",name],check=True,stdout=subprocess.DEVNULL)
        if subprocess.check_output(["docker","inspect","--format","{{.State.Running}}",name],text=True).strip()!="false":
            raise RuntimeError("verification container survived")
        final=snapshot(name,tmp/"final-sealed.tar")
        if first!=final:
            say(f"STATIC_ARTIFACT_CHANGED after-build-vs-final changed={sum(first.get(k)!=final.get(k) for k in set(first)|set(final))}")
            raise RuntimeError("first test build differs from final sealed tree; not reusable")
        say(f"STATIC_ARTIFACT_BYTE_IDENTICAL validation-to-seal={time.monotonic()-completed:.2f}s")
        say("NO_DEPLOYMENT; worker bundle and release safety checks not yet implemented")
    finally:
        run(["docker","rm","-f",name],stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL)
