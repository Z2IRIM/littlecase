"""Install this release into an existing single-instance Linux Docker Compose deployment."""
import hashlib
import json
import os
from pathlib import Path
import shutil
import signal
import sqlite3
import subprocess
import sys
import tempfile
import time
import uuid
sys.path.insert(0,str(Path(__file__).resolve().parent))
import host

BASE = Path('/opt/littlecase')
RELEASE = Path(__file__).resolve().parent.parent
COMPOSE = BASE/'compose.yaml'
LAUNCHER = BASE/'console'
IMAGE = 'node@sha256:57701ab7c5e907b8a28c043c4ae5dad66156fc2016bc05602f07d688cf2c0202'


def command(*args,**kw):
    """Use fixed binaries, fail on errors and keep raw subprocess output off the terminal."""
    return subprocess.run(args,env=host.ENV,capture_output=True,check=True,**kw).stdout


def owned(path):
    """Provision an application-private directory."""
    path.mkdir(mode=0o700)
    os.chown(path,host.USER.pw_uid,host.USER.pw_gid)


def provision():
    """Use the already installed image by digest. Do not mount the Docker socket into the service."""
    if RELEASE != BASE/'releases/0.2.0' or RELEASE.stat().st_uid or Path(host.NODE).exists():
        raise ValueError()
    if json.loads(host.docker('inspect'))[0]['Config']['Image'] != IMAGE:
        raise ValueError()
    runtime = Path(host.NODE).parent
    runtime.mkdir(mode=0o755,exist_ok=True)
    runtime.chmod(0o755)
    instance = command('/usr/bin/docker','create','--pull','never','--network','none',IMAGE,'node','--version').decode().strip()
    try:
        command('/usr/bin/docker','cp',instance+':/usr/local/bin/node',host.NODE)
        os.chown(host.NODE,0,0)
        os.chmod(host.NODE,0o755)
        if command(host.NODE,'--version').strip() != b'v24.24.0':
            raise RuntimeError()
    finally:
        command('/usr/bin/docker','rm',instance)
    if not host.VAULT.exists():
        owned(host.VAULT)
    print('runtime ready',flush=True)


def app_check():
    """Probe the rehearsal application through its own isolated loopback TLS endpoint."""
    for _ in range(20):
        try:
            command('/usr/bin/docker','exec',host.SERVICE,'node','-e',
                    """require('node:https').get('https://127.0.0.1/api/session',
                    {ca:require('node:fs').readFileSync('/fixture/cert.pem')},
                    r=>process.exit(r.statusCode===401?0:1)).on('error',()=>process.exit(2))""",timeout=5)
            return True
        except subprocess.SubprocessError:
            time.sleep(.3)
    return False


def rehearsal():
    """Exercise start, interrupted activation rollback and real data exchange without touching production."""
    host.SERVICE = 'lc-check-'+uuid.uuid4().hex[:12]
    host.healthy = app_check
    with tempfile.TemporaryDirectory(dir=BASE,prefix='check-') as folder:
        test = Path(folder)
        test.chmod(0o711)
        state = test/'state'
        host.DATA = state/'data'
        host.VAULT = test/'vault'
        host.ENV.update(LC_DATA=str(host.DATA),LC_VAULT=str(host.VAULT))
        for path in (state,host.VAULT,test/'fixture'):
            owned(path)
        fixture = test/'fixture'
        command('/usr/bin/openssl','req','-x509','-newkey','rsa:2048','-nodes','-days','1',
                '-subj','/CN=localhost','-addext','subjectAltName=IP:127.0.0.1',
                '-keyout',fixture/'key.pem','-out',fixture/'cert.pem')
        for path in fixture.iterdir():
            os.chown(path,host.USER.pw_uid,host.USER.pw_gid)
        command(host.NODE,RELEASE/'server/admin.mjs','init','24','100',user=host.USER.pw_uid,
                group=host.USER.pw_gid,extra_groups=[])
        try:
            command('/usr/bin/docker','run','-d','--read-only','--network','none','--cap-drop','ALL',
                    '--security-opt','no-new-privileges','--name',host.SERVICE,'--pull','never',
                    '--user',f'{host.USER.pw_uid}:{host.USER.pw_gid}','-w','/app',
                    '-v',str(RELEASE)+':/app:ro','-v',str(state)+':/state','-v',str(fixture)+':/fixture:ro',
                    '-e','LC_DATA=/state/data','-e','LC_ORIGIN=https://127.0.0.1','-e','LC_BIND=127.0.0.1',
                    '-e','LC_TLS_KEY=/fixture/key.pem','-e','LC_TLS_CERT=/fixture/cert.pem',IMAGE,'node','server/main.mjs')
            if not app_check():
                raise RuntimeError('fixture TLS')
            # Use the actual controller for all changes and the fixture for the TLS probe.
            def call(op,**kw):
                """Fail the rehearsal on any rejected operation."""
                result = host.dispatch(dict(op=op,**kw))
                if not result.get('ok'):
                    raise RuntimeError(op)
                return result
            call('restart')
            call('issue')
            backup = call('backup')['created']
            call('verify',id=backup)
            call('policy',version=1,hours=12,mb=50)
            call('stage',id=backup)
            stage = call('status')['stage']['id']
            answers = iter([False,True])
            host.healthy = lambda: next(answers)
            try:
                call('activate',id=stage)
            except RuntimeError:
                pass
            else:
                raise RuntimeError('rollback')
            host.healthy = app_check
            if call('status')['policy']['hours'] != 12 or not app_check():
                raise RuntimeError('rollback state')
            # A failed startup can change the staged WAL, so prepare a fresh recovery copy.
            call('discard',id=stage)
            call('stage',id=backup)
            call('activate',id=call('status')['stage']['id'])
            after = call('status')
            if after['codes'] or after['policy']['hours'] != 24 or len(after['extra']) != 1:
                raise RuntimeError('swap')
            host.docker('stop')
            call('cleanup')
            if call('status')['running']:
                raise RuntimeError('offline state')
            call('start')
            print('PASS private rehearsal TLS restart backup verify rollback exchange reset offline cleanup start',flush=True)
        finally:
            subprocess.run(['/usr/bin/docker','rm','-f',host.SERVICE],env=host.ENV,capture_output=True,check=False)


def integrity(directory):
    """Compare counts without emitting identifiers, credentials or item contents."""
    with sqlite3.connect((directory/'case.sqlite').as_uri()+'?mode=ro',uri=True) as db:
        if db.execute('PRAGMA integrity_check').fetchone()[0]!='ok':
            raise RuntimeError()
        return tuple(db.execute('SELECT count(*) FROM '+table).fetchone()[0]
                     for table in ('devices','credentials','items','objects','policies'))


def switch(compose):
    """Recreate only the inbox service, leaving TLS termination, data and all other services untouched."""
    tmp = BASE/('.compose-'+uuid.uuid4().hex)
    tmp.write_bytes(compose)
    shutil.copystat(COMPOSE,tmp)
    os.replace(tmp,COMPOSE)
    command('/usr/bin/docker','compose','-f',COMPOSE,'up','-d','--pull','never','--no-deps','app',timeout=120)
    if not host.healthy():
        raise RuntimeError('TLS')


def upgrade():
    """Keep a root-only rollback copy before switching release mounts. Never overwrite live data."""
    original = COMPOSE.read_bytes()
    old = b'/opt/littlecase/releases/0.1.0:/app:ro'
    if (hashlib.sha256(original).hexdigest() != sys.argv[2] or original.count(old)!=1
            or LAUNCHER.exists() or not host.observe()['https'] or RELEASE!=BASE/'releases/0.2.0'):
        raise ValueError()
    new = original.replace(old,str(RELEASE).encode()+b':/app:ro')
    rollback = BASE/'rollback-0.1.0'
    rollback.mkdir(mode=0o700)
    (rollback/'compose.yaml').write_bytes(original)
    try:
        host.docker('stop')
        counts = integrity(host.DATA)
        shutil.copytree(host.DATA,rollback/'data',symlinks=True)
        if integrity(rollback/'data') != counts:
            raise RuntimeError('snapshot')
        switch(new)
        status = host.dispatch(dict(op='status'))
        if not status['ok'] or not status['integrity'] or not status['https']:
            raise RuntimeError('probe')
        if any(after<before for after,before in zip(integrity(host.DATA),counts)):
            raise RuntimeError('data check')
        with LAUNCHER.open('x') as script:
            script.write('#!/bin/sh\nexec /usr/bin/python3 -I -B '+str(RELEASE/'control/entry.py')+'\n')
        LAUNCHER.chmod(0o700)
        if not host.dispatch(dict(op='check'))['ok']:
            raise RuntimeError('console')
        print('PASS deployed 0.2.0, original retained, TLS + SQLite + counts + console checked',flush=True)
    except Exception:
        if LAUNCHER.exists():
            LAUNCHER.unlink()
        switch(original)
        print('rollback completed',flush=True)
        raise


if __name__=='__main__':
    signal.signal(signal.SIGHUP,signal.SIG_IGN)
    os.umask(0o077)
    if os.geteuid()!=0 or sys.argv[1] not in ('provision','rehearsal','upgrade'):
        raise SystemExit(2)
    {'provision':provision,'rehearsal':rehearsal,'upgrade':upgrade}[sys.argv[1]]()
