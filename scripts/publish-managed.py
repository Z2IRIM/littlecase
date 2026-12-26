"""Operator-only receiver. Sent alongside publish-ios.py over the pinned management connection."""
import fcntl
import grp
import subprocess
import sys


def active_release(origin):
    """Use only this managed instance and its read-only application mount."""
    container = json.loads(subprocess.check_output(['/usr/bin/docker', 'inspect', 'littlecase']))[0]
    root = next(Path(m['Source']) for m in container['Mounts'] if m['Destination'] == '/app' and not m['RW'])
    require(root.parent == Path('/opt/littlecase/releases') and root.resolve() == root and
            root.stat().st_uid == 0 and (root/'server/updates.mjs').is_file(), 'Wrong mount')
    require('LC_ORIGIN=' + origin in container['Config']['Env'] and container['State']['Running'], 'Wrong instance')
    return root


def publish_windows(root, src, info, group):
    """Promote a fully transferred signed ZIP before atomically exposing its manifest."""
    require(info['platform'] == 'win32-x64' and re.fullmatch(fr'{NUMBER}\.{NUMBER}\.{NUMBER}', info['version']) and
            re.fullmatch('[A-Za-z0-9+/]{512}', info['signature']), 'Invalid Windows release')
    require('windows-updates' in (root/'server/updates.mjs').read_text(), 'Upgrade service first')
    folder = root/'windows-updates'
    folder.mkdir(mode=0o700, exist_ok=True)
    require(folder.resolve() == folder and folder.stat().st_uid == 0 and folder.is_dir(), 'Invalid folder')
    os.chown(folder, -1, group)
    folder.chmod(0o750)
    index = folder/'stable.json'
    package = folder/(info['sha256']+'.zip')
    require(not index.is_symlink() and not package.is_symlink(), 'Unexpected link')
    if index.exists():
        previous = json.loads(index.read_bytes())
        require(tuple(map(int, previous['version'].split('.'))) < tuple(map(int, info['version'].split('.')))
                or previous == info, 'Version already published or older')
    if package.exists():
        require(package.is_file() and package.stat().st_size == info['bytes'], 'Unexpected artifact')
        check = hashlib.sha256()
        with package.open('rb') as file:
            for block in iter(lambda: file.read(1048576), b''):
                check.update(block)
        require(check.hexdigest() == info['sha256'], 'Unexpected artifact')
    else:
        os.chown(src, -1, group)
        src.chmod(0o640)
        os.link(src, package)
    write_file(index, json.dumps(info, ensure_ascii=False).encode(), group, replace=True)


def receive():
    """Serialize with deployment and commit only an exact, complete upload to the original instance."""
    os.umask(0o077)
    stream = sys.stdin.buffer
    request = json.loads(stream.readline(65536))
    root = active_release(request['origin'])
    info = request['release']
    windows = request['platform'] == 'windows'
    require(request['platform'] in ('ios', 'windows') and re.fullmatch('[a-f0-9]{64}', info['sha256']) and
            0 < info['bytes'] <= (536870912 if windows else MAX_BYTES) and
            len(info['notes'].encode()) <= 8192 and '\0' not in info['notes'], 'Invalid metadata')
    group = grp.getgrnam('littlecase').gr_gid
    with tempfile.TemporaryDirectory(dir=root) as private:
        source = Path(private)/'archive'
        sha = hashlib.sha256()
        with source.open('xb') as file:
            remaining = info['bytes']
            while remaining:
                block = stream.read(min(remaining, 1048576))
                require(block, 'Truncated transfer')
                file.write(block)
                sha.update(block)
                remaining -= len(block)
            file.flush()
            os.fsync(file.fileno())
        require(not stream.read(1) and sha.hexdigest() == info['sha256'], 'Transfer mismatch')
        with open('/run/littlecase-console.lock', 'a') as lock:
            fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
            require(root == active_release(request['origin']), 'Service changed')
            if windows:
                publish_windows(root, source, info, group)
            else:
                info = publish(root, source.read_bytes(), info['sha256'], info['notes'], group)
    print(json.dumps({'version': info['version'], 'sha256': info['sha256']}))


receive()
