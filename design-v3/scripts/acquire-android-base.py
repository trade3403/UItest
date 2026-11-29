#!/usr/bin/env python3
"""Fetch only a DCloud standard debug base; do not re-sign or patch it."""
import os, pathlib, urllib.request, urllib.parse, zipfile, shutil
out=pathlib.Path("android-evidence")
out.mkdir(exist_ok=True)
dest=out/"android_base.apk"
# Candidate based on published HBuilderX 5.37 release and official Windows
# archive naming. Availability and runtime compatibility must be verified.
sources=[os.environ.get("DCLOUD_STANDARD_BASE_URL","").strip(),
         "https://download1.dcloud.net.cn/download/HBuilderX.5.37.2026112003.zip"]
def trusted(url):
    p=urllib.parse.urlparse(url)
    return p.scheme=="https" and p.hostname and (p.hostname.endswith(".dcloud.net.cn") or p.hostname.endswith(".dcloud.io"))
for url in dict.fromkeys(x for x in sources if x):
    if not trusted(url):
        raise SystemExit("Only an official DCloud HTTPS source is accepted")
    archive=out/"base-source.zip"
    try:
        print("Probing official DCloud distribution:",urllib.parse.urlparse(url).hostname,flush=True)
        with urllib.request.urlopen(url,timeout=90) as r:
            if not trusted(r.geturl()): raise RuntimeError("Untrusted redirect")
            with archive.open("wb") as f:
                shutil.copyfileobj(r,f)
        with zipfile.ZipFile(archive) as z:
            if "AndroidManifest.xml" in z.namelist():
                shutil.copyfile(archive,dest)
            else:
                entries=[n for n in z.namelist() if n.replace("\\","/").endswith("/launcher/base/android_base.apk")]
                if len(entries)!=1: raise RuntimeError("Distribution does not include a unique standard Android base; launcher plugin may be separate")
                with z.open(entries[0]) as src,dest.open("wb") as dst: shutil.copyfileobj(src,dst)
        with zipfile.ZipFile(dest) as z:
            if "AndroidManifest.xml" not in z.namelist(): raise RuntimeError("Not an APK")
        print("Obtained standard base; compatibility pending",flush=True)
        break
    except Exception as e:
        print("Base acquisition failed:",type(e).__name__,str(e)[:250],flush=True)
        dest.unlink(missing_ok=True)
    finally:
        archive.unlink(missing_ok=True)
if not dest.exists():
    raise SystemExit("BLOCKED: no official standard android_base.apk obtained. Set DCLOUD_STANDARD_BASE_URL to the official launcher base/archive.")
