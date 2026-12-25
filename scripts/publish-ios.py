"""Publish a locally verified, unsigned iPhone release into a trusted service tree."""
import argparse
import hashlib
import io
import json
import os
import plistlib
import re
import tempfile
import zipfile
from pathlib import Path

APP = 'Payload/LittleCase.app/'
BUNDLE = 'org.littlecase.mobile'
PARTS = {'': '', 'PlugIns/LittleCaseShare.appex/': '.Share',
         'PlugIns/LittleCaseRecent.appex/': '.Widget'}
NUMBER = r'(?:0|[1-9][0-9]{0,8})'
MAX_BYTES = 256 * 1024 * 1024


def require(condition, message):
    """Stop before advancing the release pointer if any invariant fails."""
    if not condition:
        raise ValueError(message)


def metadata(payload, expected, notes):
    """Check the build digest first and extract only the three product property lists."""
    digest = hashlib.sha256(payload).hexdigest()
    require(0 < len(payload) <= MAX_BYTES and digest == expected, 'IPA size or digest mismatch')
    require(len(notes.encode()) <= 8192 and '\0' not in notes, 'Invalid notes')
    with zipfile.ZipFile(io.BytesIO(payload)) as ipa:
        names = ipa.namelist()
        require(len(set(names)) == len(names) and not any(n.endswith('embedded.mobileprovision') for n in names),
                'Expected a package for re-signing')
        require({n for n in names if n.endswith(('.app/Info.plist', '.appex/Info.plist'))}
                == {APP + path + 'Info.plist' for path in PARTS}, 'Unexpected bundle layout')
        versions = set()
        for path, suffix in PARTS.items():
            entry = ipa.getinfo(APP + path + 'Info.plist')
            require(entry.file_size <= 262144, 'Unexpected Info.plist size')
            info = plistlib.loads(ipa.read(entry))
            require(info['CFBundleIdentifier'] == BUNDLE + suffix and
                    info['CFBundleSupportedPlatforms'] == ['iPhoneOS'] and
                    APP + path + info['CFBundleExecutable'] in names, 'Incorrect device product')
            versions.add((info['CFBundleShortVersionString'], info['CFBundleVersion'], info['MinimumOSVersion']))
        require(len(versions) == 1, 'App and extensions must match')
        version, build, minimum = versions.pop()
        require(re.fullmatch(fr'{NUMBER}\.{NUMBER}\.{NUMBER}', version) and
                re.fullmatch(fr'{NUMBER}\.{NUMBER}(?:\.{NUMBER})?', minimum) and
                re.fullmatch('[1-9][0-9]{0,8}', build), 'Invalid version')
        return dict(bundleID=BUNDLE, version=version, build=int(build), minimumOS=minimum,
                    bytes=len(payload), sha256=digest, notes=notes)


def order(info):
    """Match AppVersion's numerical ordering, including same-version rebuilds."""
    return (*map(int, info['version'].split('.')), info['build'])


def write_file(path, content, group, replace=False):
    """Write on the destination filesystem and publish the complete file atomically."""
    f = tempfile.NamedTemporaryFile(dir=path.parent, delete=False)
    temp = Path(f.name)
    try:
        with f:
            f.write(content)
            f.flush()
            os.fsync(f.fileno())
        if group is not None:
            os.chown(temp, -1, group)
            temp.chmod(0o640)
        if replace:
            os.replace(temp, path)
        elif os.name == 'nt':
            os.rename(temp, path)  # Windows rename never replaces an existing destination.
        else:
            os.link(temp, path)
    finally:
        temp.unlink(missing_ok=True)


def publish(root, payload, expected, notes, group=None):
    """Keep installed artifacts immutable and switch stable.json only after the IPA is ready."""
    info = metadata(payload, expected, notes)
    root = root.absolute()
    require(root.resolve() == root and (root / 'server/updates.mjs').is_file(), 'Invalid service tree')
    folder = root / 'ios-updates'
    folder.mkdir(mode=0o700, exist_ok=True)
    require(folder.resolve() == folder and folder.is_dir(), 'Invalid publication folder')
    if group is not None:
        require(folder.stat().st_uid == os.geteuid(), 'Unexpected folder owner')
        os.chown(folder, -1, group)
        folder.chmod(0o750)
    index = folder / 'stable.json'
    package = folder / (expected + '.ipa')
    require(not index.is_symlink() and not package.is_symlink(), 'Unexpected symbolic link')
    if index.exists():
        previous = json.loads(index.read_bytes())
        require(order(previous) < order(info) or previous == info, 'Version already published or older')
    if package.exists():
        require(package.is_file() and package.stat().st_size == len(payload) and
                hashlib.sha256(package.read_bytes()).hexdigest() == expected, 'Existing IPA differs')
    else:
        write_file(package, payload, group)
    write_file(index, json.dumps(info, ensure_ascii=False, indent=2).encode(), group, replace=True)
    return info


def main():
    """Run on the service host, using the SHA-256 printed by the trusted device build."""
    cli = argparse.ArgumentParser(description=__doc__)
    cli.add_argument('root', type=Path, help='Service directory containing server/')
    cli.add_argument('ipa', type=Path)
    cli.add_argument('sha256')
    cli.add_argument('notes', type=Path, help='UTF-8 release notes')
    cli.add_argument('--group', help='Service group for a separate, read-only runtime user')
    args = cli.parse_args()
    group = None
    if args.group:
        import grp
        group = grp.getgrnam(args.group).gr_gid
    require(args.ipa.stat().st_size <= MAX_BYTES, 'IPA too large')
    info = publish(args.root, args.ipa.read_bytes(), args.sha256,
                   args.notes.read_text(encoding='utf-8-sig').strip(), group)
    print(info['version'], info['build'], info['bytes'], info['sha256'])


if __name__ == '__main__':
    main()
