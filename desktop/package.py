"""Assemble a verified WebView2 Windows archive or an Electron macOS archive."""
import argparse
import hashlib
import json
import plistlib
import shutil
import stat
import os
import subprocess
import tempfile
import zipfile
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
DESKTOP = ROOT / "desktop"
MANIFEST = json.loads((DESKTOP / "package.json").read_text(encoding="utf8"))
RUNTIME = MANIFEST["devDependencies"]["electron"]
VERSION = MANIFEST["version"]


def copy_mac(archive, output):
    """Retain Electron resources, file permissions and framework symlinks."""
    for item in archive.infolist():
        name = item.filename
        if name.endswith("default_app.asar") or name.endswith("electron.d.ts"):
            continue
        if name.startswith("Electron.app/"):
            name = name.replace("Electron.app/", "LittleCase.app/", 1)
        if name.startswith("LittleCase.app/Contents/_CodeSignature/"):
            continue
        with archive.open(item) as stream:
            item.filename = name
            if name == "LittleCase.app/Contents/Info.plist":
                plist = plistlib.loads(stream.read())
                plist.update(CFBundleIdentifier="org.littlecase.desktop", CFBundleName="LittleCase",
                             CFBundleDisplayName="LittleCase", CFBundleVersion=VERSION, CFBundleShortVersionString=VERSION)
                output.writestr(item, plistlib.dumps(plist))
            else:
                with output.open(item, "w") as dest:
                    shutil.copyfileobj(stream, dest, 1024 * 1024)


def copy_windows(archive, output, cache):
    """Include the self-contained WebView2 host and only the pinned JS runtime and licenses."""
    exe = cache/"native/LittleCase.exe"
    check = subprocess.check_output(["powershell.exe", "-NonInteractive", "-NoProfile", "-Command",
                                     "(Get-Item -LiteralPath $env:LC_BUILD_EXE).VersionInfo.ProductVersion"],
                                    env={**os.environ,"LC_BUILD_EXE":str(exe.resolve())},text=True)
    if check.strip().split("+")[0] != VERSION:
        raise SystemExit("Windows host version mismatch")
    output.write(exe,"LittleCase/LittleCase.exe")
    for part in ("node.exe","LICENSE"):
        with archive.open("node-v24.24.0-win-x64/"+part) as src, output.open("LittleCase/runtime/"+part,"w") as dest:
            shutil.copyfileobj(src,dest)
    home=Path(os.environ.get("NUGET_PACKAGES",Path.home()/".nuget/packages"))
    packages={"microsoft.netcore.app.runtime.win-x64/10.0.16":["LICENSE.TXT","THIRD-PARTY-NOTICES.TXT"],
              "microsoft.windowsdesktop.app.runtime.win-x64/10.0.16":["LICENSE"],
              "microsoft.web.webview2/1.0.3719.77":["LICENSE.txt","NOTICE.txt"]}
    for name,licenses in packages.items():
        for filename in licenses:
            output.write(home/name/filename,"LittleCase/licenses/"+name.split("/")[0]+"-"+filename)


def bundle(output, mac):
    """Ship the local renderer, native bridge, vault, license and platform installation entry."""
    app = "LittleCase.app/Contents/Resources/app/" if mac else "LittleCase/resources/app/"
    manifest = {k: MANIFEST[k] for k in ("name", "description", "version", "license", "author")}
    service = json.loads((ROOT/"package.json").read_text(encoding="utf8"))
    manifest.update(main="desktop/main.mjs", productName="LittleCase", serviceVersion=service["version"])
    output.writestr(app+"package.json", json.dumps(manifest, ensure_ascii=False))
    files = ["desktop/transport.mjs", "plugin/vault.mjs", "LICENSE"]
    files += ["desktop/"+name+".mjs" for name in ("setup","channel","ssh","inbox-cache","transfer-meter",
                                                "transfer-stream","updates","update-release")]
    files += ["desktop/update-key.json"]
    if mac:
        files += ["desktop/main.mjs","desktop/preload.cjs","desktop/management.mjs","desktop/panel.mjs","control/preload.cjs"]
    else:
        # Older signed updaters require desktop/main.mjs as the package entry point.
        output.writestr(app+"desktop/main.mjs","import './webview/backend.mjs'\n")
        files += ["desktop/webview/backend.mjs","desktop/webview/stream.mjs"]
    files += ["control/"+name for name in ("entry.py","host.py","provision.py","worker.mjs","storage.mjs")]
    files += ["server/package.json","server/package-lock.json"]
    files += [p.relative_to(ROOT).as_posix() for p in (ROOT/"server").glob("*.mjs")]
    files += [p.relative_to(ROOT).as_posix() for p in (ROOT/"control/ui/dist").rglob("*") if p.is_file()]
    if "control/ui/dist/index.html" not in files:
        raise SystemExit("Build the private console first")
    if mac:
        askpass = zipfile.ZipInfo(app+"desktop/askpass.command")
        askpass.create_system = 3
        askpass.external_attr = (stat.S_IFREG | 0o755) << 16
        output.writestr(askpass, (DESKTOP/"askpass.command").read_text(encoding="utf8").encode())
        files.append("plugin/keychain.swift")
        installer = zipfile.ZipInfo("Install-LittleCase.command")
        installer.create_system = 3
        installer.external_attr = (stat.S_IFREG | 0o755) << 16
        output.writestr(installer, (DESKTOP / installer.filename).read_text(encoding="utf8").replace("\r\n","\n"))
    else:
        compiler = Path(os.environ["SystemRoot"])/"Microsoft.NET/Framework64/v4.0.30319/csc.exe"
        with tempfile.TemporaryDirectory() as tmp:
            helper = Path(tmp)/"askpass.exe"
            subprocess.run([compiler, "/nologo", "/target:winexe", "/codepage:65001", "/out:"+str(helper),
                            "/r:System.Drawing.dll","/r:System.Windows.Forms.dll", DESKTOP/"askpass.cs"],check=True)
            output.write(helper,app+"desktop/askpass.exe")
            installer = Path(tmp)/"install-update.exe"
            subprocess.run([compiler, "/nologo", "/target:winexe", "/codepage:65001", "/out:"+str(installer),
                            "/r:System.IO.Compression.dll", "/r:System.Web.Extensions.dll",
                            DESKTOP/"install-update.cs"], check=True)
            output.write(installer,app+"desktop/install-update.exe")
        script = (DESKTOP/"Install-LittleCase.ps1").read_text(encoding="utf-8-sig")
        output.writestr("Install-LittleCase.ps1",script.encode("utf-8-sig"))
    files += [p.relative_to(ROOT).as_posix() for p in (ROOT/"web/dist").rglob("*") if p.is_file()]
    if "web/dist/index.html" not in files:
        raise SystemExit("Build the web client first")
    for name in files:
        output.write(ROOT / name, app + name)
    output.write(ROOT/"node_modules/qr/LICENSE-MIT", app+"licenses/qr.txt")


def main():
    """Fail closed on incomplete artifacts, unknown runtimes and output collisions."""
    parser = argparse.ArgumentParser()
    parser.add_argument("platform", choices=["win32-x64", "darwin-arm64", "darwin-x64"])
    parser.add_argument("cache", type=Path)
    args = parser.parse_args()
    mac = args.platform.startswith("darwin")
    if mac:
        artifact = f"electron-v{RUNTIME}-{args.platform}.zip"
        expected = json.loads((DESKTOP/"node_modules/electron/checksums.json").read_text(encoding="utf8"))[artifact]
    else:
        artifact = "node-v24.24.0-win-x64.zip"
        expected = "97cde0e6f2bfc44422cdb37ea507ca06f257b8bd70852ee532d44684e46561fc"
    source = args.cache / artifact
    with source.open("rb") as data:
        if hashlib.file_digest(data, "sha256").hexdigest() != expected:
            raise SystemExit("Unverified runtime")
    target = ROOT / "release" / f"LittleCase-{VERSION}-{args.platform}.zip"
    target.parent.mkdir(exist_ok=True)
    with zipfile.ZipFile(source) as archive, zipfile.ZipFile(target, "x", zipfile.ZIP_DEFLATED) as output:
        if mac:
            copy_mac(archive, output)
        else:
            copy_windows(archive, output, args.cache)
        bundle(output, mac)
    with zipfile.ZipFile(target) as archive:
        if archive.testzip() is not None:
            raise SystemExit("Archive verification failed")
    print(target.name, target.stat().st_size)


if __name__ == "__main__":
    main()
