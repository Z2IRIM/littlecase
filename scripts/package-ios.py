"""Build a device IPA for external signing. No Apple credentials or profiles are used."""
import hashlib
import plistlib
import shutil
import subprocess
import tempfile
import zipfile
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
IOS = ROOT / "ios"
PLACEHOLDER = "LCRESIGN00"
TARGETS = [
    ("Share", "PlugIns/LittleCaseShare.appex", ".Share"),
    ("Widget", "PlugIns/LittleCaseRecent.appex", ".Widget"),
    ("App", "", ""),
]


def run(*args):
    """Run a local tool without copying Xcode paths or account information into logs."""
    result = subprocess.run(args, stdout=subprocess.PIPE, stderr=subprocess.PIPE)
    if result.returncode:
        raise SystemExit(f"{args[0]} failed ({result.returncode})")
    return result.stdout


def bundle_info(bundle):
    """Read the built product, where Xcode has already resolved the bundle identifiers."""
    return plistlib.loads((bundle / "Info.plist").read_bytes())


def claims(folder, identifier, base):
    """Carry the project's requested capabilities in a replaceable local signature."""
    rights = plistlib.loads((IOS / folder / "Access.entitlements").read_bytes())
    rights["application-identifier"] = PLACEHOLDER + "." + identifier
    rights["com.apple.developer.team-identifier"] = PLACEHOLDER
    rights["keychain-access-groups"] = [PLACEHOLDER + "." + base]
    if folder == "App":
        rights["aps-environment"] = "production"
    return rights


def prepare(app, stage):
    """Sign the nested extensions first so the outer seal covers their final contents."""
    base = bundle_info(app)["CFBundleIdentifier"]
    for folder, subpath, suffix in TARGETS:
        bundle = app / subpath
        info = bundle_info(bundle)
        info.pop("LittleCaseKeychainGroup", None)
        (bundle / "Info.plist").write_bytes(plistlib.dumps(info, fmt=plistlib.FMT_BINARY))
        entitlements = stage / (folder + ".plist")
        entitlements.write_bytes(plistlib.dumps(claims(folder, base + suffix, base)))
        run("codesign", "--force", "--sign", "-", "--timestamp=none",
            "--generate-entitlement-der", "--entitlements", entitlements, bundle)


def verify(app):
    """Check the extracted device binaries, nested seals, shared group and push request."""
    base = bundle_info(app)["CFBundleIdentifier"]
    run("codesign", "--verify", "--strict", "--deep", app)
    for folder, subpath, suffix in TARGETS:
        bundle = app / subpath
        info = bundle_info(bundle)
        binary = bundle / info["CFBundleExecutable"]
        data = binary.read_bytes()
        if b"/Users/" in data or bytes(ROOT) in data or b"LittleCase.SigningCheck" not in data:
            raise SystemExit(f"{folder} contains build paths or lacks the re-signing configuration")
        # Request the plist representation instead of codesign's human-readable summary.
        rights = plistlib.loads(run("codesign", "-d", "--entitlements", ":-", bundle))
        if (info["CFBundleIdentifier"] != base + suffix
                or info["CFBundleSupportedPlatforms"] != ["iPhoneOS"]
                or run("xcrun", "lipo", "-archs", binary).strip() != b"arm64"
                or b"platform IOS" not in run("xcrun", "vtool", "-show-build", binary)
                or rights != claims(folder, base + suffix, base)
                or (bundle / "embedded.mobileprovision").exists()):
            raise SystemExit(f"{folder} failed device or entitlement checks")
        print(f"{folder} iPhoneOS arm64 and local entitlements OK")


def main():
    """Export only the Payload directory and verify it again before publishing."""
    out = ROOT / "release"
    out.mkdir(exist_ok=True)
    with tempfile.TemporaryDirectory(dir=out) as tmp:
        stage = Path(tmp)
        derived = stage / "DerivedData"
        run("xcodebuild", "-project", IOS / "LittleCase.xcodeproj", "-scheme", "LittleCase",
            "-configuration", "Release", "-destination", "generic/platform=iOS",
            "-derivedDataPath", derived, "CODE_SIGNING_ALLOWED=NO",
            "DEBUG_INFORMATION_FORMAT=dwarf-with-dsym", "COPY_PHASE_STRIP=YES",
            "DEPLOYMENT_POSTPROCESSING=YES", "STRIP_INSTALLED_PRODUCT=YES",
            "SWIFT_ACTIVE_COMPILATION_CONDITIONS=$(inherited) LITTLECASE_RESIGN", "build")
        payload = stage / "Payload"
        app = payload / "LittleCase.app"
        run("ditto", "--norsrc", "--noextattr", derived / "Build/Products/Release-iphoneos/LittleCase.app", app)
        prepare(app, stage)
        ipa = stage / "archive.ipa"
        run("ditto", "-c", "-k", "--keepParent", "--norsrc", "--noextattr", payload, ipa)
        with zipfile.ZipFile(ipa) as archive:
            if archive.testzip() or any(not n.startswith("Payload/") for n in archive.namelist()):
                raise SystemExit("Unexpected IPA contents")
        unpacked = stage / "check"
        run("ditto", "-xk", ipa, unpacked)
        verify(unpacked / "Payload/LittleCase.app")
        version = bundle_info(app)["CFBundleShortVersionString"]
        dest = out / f"LittleCase-{version}-iPhone-resign.ipa"
        with ipa.open("rb") as source, dest.open("xb") as target:
            shutil.copyfileobj(source, target)
        print(dest.name, "requires external signing before installation")
        print(hashlib.sha256(dest.read_bytes()).hexdigest())


if __name__ == "__main__":
    main()
