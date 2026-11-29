#!/usr/bin/env python3
"""Fetch an original DCloud standard debugging APK from official release indexes."""
import json, os, pathlib, urllib.request, urllib.parse, zipfile, tarfile, shutil
out=pathlib.Path("android-evidence")
out.mkdir(exist_ok=True)
dest=out/"android_base.apk"
def trusted(url):
    p=urllib.parse.urlparse(url)
    return p.scheme=="https" and p.hostname and (p.hostname.endswith(".dcloud.net.cn") or p.hostname.endswith(".dcloud.io"))
def get(url):
    if not trusted(url): raise RuntimeError("Non-DCloud download URL")
    r=urllib.request.urlopen(urllib.request.Request(url,headers={"User-Agent":"Mozilla/5.0 GlobalChat-CI"}),timeout=120)
    if not trusted(r.geturl()):
        r.close()
        raise RuntimeError("Untrusted redirect")
    return r
sources=[]
override=os.environ.get("DCLOUD_STANDARD_BASE_URL","").strip()
if override: sources.append(("explicit official source",override))
# Successfully extracted and verified in run 46222347028; prefer this exact source.
sources.append(("5.38.2026112503-alpha", "https://download1.dcloud.net.cn/download/HBuilderX.5.38.2026112503-alpha.linux_x64.full.tar.gz"))
linux=[]
for channel in ("alpha","release"):
    try:
        with get("https://download1.dcloud.net.cn/hbuilderx/"+channel+".json") as r:
            metadata=json.load(r)
        version=metadata["version"]
        print("Official index:",channel,version,flush=True)
        for f in metadata["files"]:
            if f.get("code") in ("win_full","win_simple"):
                sources.append((version,f["path"]))
            elif f.get("code")=="linux_full_x64":
                linux.append((version,f["path"]))
    except Exception as e:
        print("Index unavailable:",channel,type(e).__name__,str(e)[:200],flush=True)
sources+=linux
def candidate(name):
    return name.replace(chr(92),"/").endswith("/launcher/base/android_base.apk")
for label,url in dict.fromkeys(sources):
    archive=out/"base-source.archive"
    try:
        print("Probing official distribution:",label,url,flush=True)
        with get(url) as r,archive.open("wb") as f:
            shutil.copyfileobj(r,f,1024*1024)
        if zipfile.is_zipfile(archive):
            with zipfile.ZipFile(archive) as z:
                if "AndroidManifest.xml" in z.namelist():
                    shutil.copyfile(archive,dest)
                else:
                    entries=[n for n in z.namelist() if candidate(n)]
                    if len(entries)!=1: raise RuntimeError("No unique launcher/base/android_base.apk in zip")
                    with z.open(entries[0]) as src,dest.open("wb") as dst:
                        shutil.copyfileobj(src,dst)
        elif tarfile.is_tarfile(archive):
            with tarfile.open(archive,"r|*") as t:
                for member in t:
                    if member.isfile() and candidate(member.name):
                        with t.extractfile(member) as src,dest.open("wb") as dst:
                            shutil.copyfileobj(src,dst)
                        break
        if not dest.exists(): raise RuntimeError("Distribution lacks standard launcher APK")
        with zipfile.ZipFile(dest) as z:
            if "AndroidManifest.xml" not in z.namelist(): raise RuntimeError("Not an APK")
            print("APK ABIs:",sorted({n.split("/")[1] for n in z.namelist() if n.startswith("lib/") and n.count("/")>=2}),flush=True)
        print("Obtained standard base; compiler/runtime compatibility still pending:",label,flush=True)
        (out/"base-source.txt").write_text(label+"\n"+url+"\n")
        break
    except Exception as e:
        print("Base acquisition failed:",type(e).__name__,str(e)[:250],flush=True)
        dest.unlink(missing_ok=True)
    finally:
        archive.unlink(missing_ok=True)
if not dest.exists():
    raise SystemExit("BLOCKED: official indexes did not yield a standard android_base.apk; an official launcher archive is required.")
