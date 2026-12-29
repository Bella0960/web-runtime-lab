"""Synthetic no-deployment experiment; no product source, secrets or live data."""
import hashlib, json, os, shutil, stat, subprocess, sys, tempfile, time, uuid
from pathlib import Path

EXPECTED = {"index.html": b"synthetic html", "worker.js": b"synthetic worker", "assets/app.js": b"synthetic asset"}
NORMAL = """from pathlib import Path
p=Path('/out')
(p/'assets').mkdir()
(p/'assets').chmod(0o777)
(p/'index.html').write_bytes(b'synthetic html')
(p/'worker.js').write_bytes(b'synthetic worker')
(p/'assets/app.js').write_bytes(b'synthetic asset')
"""
def digest(data): return hashlib.sha256(data).hexdigest()
def check(label, ok):
    if not ok: raise AssertionError(label)
    print("PASS " + label, flush=True)
def call(args, **kw): return subprocess.run(args, capture_output=True, text=True, **kw)
def manifest(root):
    result={}
    for p in sorted(root.rglob("*")):
        rel=p.relative_to(root).as_posix()
        info=p.lstat()
        if stat.S_ISDIR(info.st_mode):
            if rel not in {"assets"}: raise ValueError("extra-directory")
            continue
        if not stat.S_ISREG(info.st_mode) or info.st_nlink != 1 or info.st_size > 1024*1024:
            raise ValueError("non-regular, linked or oversized file")
        if rel not in EXPECTED: raise ValueError("unexpected path")
        data=p.read_bytes()
        if data != EXPECTED[rel]: raise ValueError("unexpected bytes")
        result[rel]=digest(data)
    if set(result)!=set(EXPECTED): raise ValueError("missing path")
    return result
def seal(root, dest):
    proof=manifest(root)
    dest.mkdir(mode=0o700)
    for rel in sorted(proof):
        p=dest/rel
        p.parent.mkdir(parents=True, exist_ok=True)
        with p.open("xb") as file: file.write((root/rel).read_bytes())
        p.chmod(0o600)
    if manifest(dest)!=proof: raise ValueError("sealed copy mismatch")
    return proof
def reject(fn):
    try: fn()
    except (ValueError, OSError): return True
    return False

image="python:3.12-slim"
subprocess.run(["docker","pull",image],check=True,stdout=subprocess.DEVNULL)
image_id=subprocess.check_output(["docker","image","inspect","--format","{{.Id}}",image],text=True).strip()
print("Synthetic container image:",image_id,flush=True)
with tempfile.TemporaryDirectory(prefix="qa-boundary-") as td:
    root=Path(td); control=root/"control";control.mkdir(mode=0o700)
    (control/"synthetic.txt").write_text("synthetic-only")
    def run(label, code, timeout=20):
        out=root/label;out.mkdir();out.chmod(0o777)
        name="qa-boundary-"+uuid.uuid4().hex
        args=["docker","run","--rm","--name",name,"--user","65534:65534","--network","none","--read-only","--cap-drop","ALL","--security-opt","no-new-privileges:true","--pids-limit","64","--memory","256m","--cpus","1","--tmpfs","/tmp:rw,noexec,nosuid,size=8m","--mount",f"type=bind,src={out},dst=/out",image_id,"python","-c",code]
        try: result=call(args,timeout=timeout)
        except subprocess.TimeoutExpired: 
            call(["docker","rm","-f",name],timeout=15)
            raise
        finally:
            # Neither the container nor its processes may survive sealing.
            call(["docker","rm","-f",name],timeout=15)
        check(label+"-container-terminated",call(["docker","inspect",name]).returncode!=0)
        check(label+"-actual-exit-zero",result.returncode==0)
        return out,result.stdout
    probes="""import os, pathlib
assert os.getuid()==65534
assert not os.path.exists('/var/run/docker.sock')
assert not os.path.exists('/control')
assert 'DEPLOY_TOKEN' not in os.environ and 'GITHUB_TOKEN' not in os.environ
status=pathlib.Path('/proc/self/status').read_text()
assert 'CapEff:\\t0000000000000000' in status
assert 'NoNewPrivs:\\t1' in status
try: os.rename('/out','/tmp/renamed')
except OSError: pass
else: raise AssertionError('mount replacement allowed')
"""
    out,_=run("normal",probes+NORMAL)
    check("controller-not-mounted", (control/"synthetic.txt").read_text()=="synthetic-only")
    sealed=control/"sealed"
    proof=seal(out,sealed)
    check("complete-byte-copy",manifest(sealed)==proof)
    (out/"worker.js").unlink()
    (out/"worker.js").write_bytes(b"late mutation")
    check("source-mutation-does-not-alter-seal",manifest(sealed)==proof)
    (sealed/"worker.js").write_bytes(b"wrong final bytes")
    check("sealed-byte-mutation-rejected",reject(lambda:manifest(sealed)))
    for label, payload in [
        ("extra", "Path('/out/extra').write_text('x')"),
        ("missing", "Path('/out/worker.js').unlink()"),
        ("symlink", "Path('/out/worker.js').unlink(); Path('/out/worker.js').symlink_to('/etc/passwd')"),
        ("fifo", "import os; Path('/out/worker.js').unlink(); os.mkfifo('/out/worker.js')"),
        ("hardlink", "import os; os.link('/out/worker.js','/out/link')"),
        ("changed", "Path('/out/worker.js').write_text('changed')"),
    ]:
        bad,_=run(label,NORMAL+payload)
        check(label+"-rejected",reject(lambda:seal(bad,control/("sealed-"+label))))
    late,_=run("independent-session",NORMAL+"""
import subprocess,sys
subprocess.Popen([sys.executable,'-c',"import time;time.sleep(2);open('/out/worker.js','wb').write(b'late')"],start_new_session=True,stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL)
""")
    before=seal(late,control/"late-sealed")
    time.sleep(3)
    check("independent-session-late-write-blocked",manifest(late)==before and manifest(control/"late-sealed")==before)
    # This exercises strict bookkeeping with real synthetic exit statuses;
    # it is explicitly not official product gate coverage.
    plan=[f"fixture-{i:02d}" for i in range(1,52)]
    records=[{"id":gate,"exit":call([sys.executable,"-c","raise SystemExit(0)"]).returncode} for gate in plan]
    def valid(rows):
        return len(rows)==51 and [r.get("id") for r in rows]==plan and all(type(r.get("exit")) is int and r["exit"]==0 for r in rows)
    check("synthetic-fixed-plan",valid(records))
    for label, rows in [
        ("empty",[]),("short",records[:-1]),("duplicate",records[:-1]+[records[0]]),
        ("wrong-id",records[:-1]+[{"id":"wrong","exit":0}]),
        ("failed",records[:-1]+[{"id":plan[-1],"exit":1}]),("extra",records+[records[0]])]:
        check("gate-"+label+"-rejected",not valid(rows))
print("Synthetic CI isolation experiment passed; no product gates or deployment attempted.")
