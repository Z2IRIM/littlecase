"""Fixed deployment operations sent by the installed desktop over a verified SSH connection."""
import base64
import fcntl
import hashlib
import http.client
import ipaddress
import json
import os
import platform
import pwd
import re
import shutil
import signal
import socket
import ssl
import subprocess
import sys
import time
import tempfile
import uuid
from pathlib import Path

BASE = Path('/opt/littlecase')
COMPOSE = BASE/'compose.yaml'
CONSOLE = BASE/'console'
PENDING = BASE/'pending.json'
DATA = Path('/var/lib/littlecase')
RUNTIME = BASE/'runtime/node'
VERSION = '0.10.0'
RELEASE = BASE/'releases'/VERSION
NODE = 'node@sha256:57701ab7c5e907b8a28c043c4ae5dad66156fc2016bc05602f07d688cf2c0202'
EDGE = 'caddy@sha256:003a97808e781aa9f7e75cc2f43d34d461099031faf5e20faefb9f61126836f0'
ENV = dict(PATH='/usr/sbin:/usr/bin:/sbin:/bin', LANG='C.UTF-8', DEBIAN_FRONTEND='noninteractive')
ALLOWED = {'server/'+k+'.mjs' for k in 'admin agents data devices events files http inbox input main maintenance push thumbnails updates'.split()}
ALLOWED.update({'server/package.json','server/package-lock.json','control/entry.py','control/host.py','control/worker.mjs','control/storage.mjs','LICENSE'})


class Problem(Exception):
    """Only fixed failure identifiers reach the desktop."""


def require(ok, code='layout'):
    """Fail before writing to an unrecognized instance."""
    if not ok:
        raise Problem(code)


def emit(**data):
    """Send structured progress without process output or credentials."""
    try:
        print(json.dumps(data), flush=True)
    except BrokenPipeError:
        sys.stdout = open(os.devnull,'w')


def run(*args, timeout=120, **kwargs):
    """Use an argument vector and keep all child diagnostics private."""
    return subprocess.run(args, env=ENV, stdin=subprocess.DEVNULL, capture_output=True,
                          timeout=timeout, check=True, **kwargs).stdout


def atom(path, body, mode=0o600):
    """Install a complete file on its original filesystem."""
    tmp = path.parent/('.next-'+uuid.uuid4().hex)
    with tmp.open('xb') as out:
        out.write(body)
    tmp.chmod(mode)
    os.replace(tmp,path)


def domain(value):
    """Accept normalized DNS names only, including ASCII IDNA labels."""
    require(isinstance(value,str) and len(value)<254 and
            re.fullmatch(r'(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}',value),'domain')
    return value


def busy(port):
    """Check reserved listening ports on this host without contacting other machines."""
    for family, address in [(socket.AF_INET,'0.0.0.0'),(socket.AF_INET6,'::')]:
        if family == socket.AF_INET6 and not socket.has_ipv6:
            continue
        try:
            with socket.socket(family,socket.SOCK_STREAM) as test:
                test.setsockopt(socket.SOL_SOCKET,socket.SO_REUSEADDR,1)
                test.bind((address,port))
        except OSError as err:
            if err.errno not in (97,99):
                return True
    return False


def addresses(name):
    """Resolve a DNS target from the VPS, independently of desktop DNS proxies."""
    try:
        return {row[4][0] for row in socket.getaddrinfo(name,None,0,socket.SOCK_STREAM)}
    except OSError:
        return set()


def instance():
    """Identify the managed container by its actual read-only mount."""
    raw = json.loads(run('/usr/bin/docker','inspect','littlecase'))[0]
    root = next((Path(m['Source']) for m in raw['Mounts'] if m['Destination']=='/app' and not m['RW']),None)
    require(root and root.parent==BASE/'releases' and re.fullmatch(r'\d+\.\d+\.\d+',root.name))
    origin = next(v[10:] for v in raw['Config']['Env'] if v.startswith('LC_ORIGIN='))
    require(origin.startswith('https://') and 'LC_WEB=1' not in raw['Config']['Env'])
    return root,origin


def probe(q):
    """Read only host readiness, never initialize a database during discovery."""
    require(os.geteuid()==0,'privilege')
    require(sys.version_info>=(3,9) and platform.machine() in ('amd64','x86_64','arm64','aarch64'),'os')
    osname = platform.freedesktop_os_release().get('PRETTY_NAME','Linux') if sys.version_info>=(3,10) else 'Linux'
    info = dict(os=osname[:70],free=shutil.disk_usage('/var/lib').free,version='',exists=False)
    if BASE.exists():
        require(not BASE.is_symlink() and BASE.stat().st_uid==0)
        if PENDING.is_file():
            return dict(info,pending=True,**json.loads(PENDING.read_bytes()))
        require(CONSOLE.is_file() and COMPOSE.is_file() and RUNTIME.is_file())
        root,origin=instance()
        return dict(info,exists=True,origin=origin,installed=root.name)
    require(q.get('mode')!='recover','missing')
    require(not DATA.exists() and not DATA.is_symlink())
    name = domain(q.get('domain'))
    require(info['free']>2_000_000_000,'space')
    local=set(run('hostname','-I').decode().split())
    try:
        local.add(str(ipaddress.ip_address(q.get('host'))))
    except ValueError:
        pass
    dns=addresses(name)
    require(dns and dns.issubset(local),'dns')
    require(not busy(18443),'upstream')
    require(shutil.which('openssl') and shutil.which('systemctl'),'os')
    missing=[]
    if not Path('/usr/bin/docker').is_file():
        missing.append('docker.io')
    try:
        run('/usr/bin/docker','compose','version')
    except (OSError,subprocess.SubprocessError):
        missing.append('docker-compose-v2')
    if missing:
        require(Path('/usr/bin/apt-get').is_file() and 'Ubuntu' in osname,'runtime')
    return dict(info,ports=busy(80) or busy(443),packages=missing,origin='https://'+name)


def stage(files):
    """Publish a bounded release once and reject mismatching reuse after interruption."""
    require(set(files)==ALLOWED)
    for file in ALLOWED:
        body=base64.b64decode(files[file],validate=True)
        require(len(body)<500000)
        dest=RELEASE/file
        if dest.exists():
            require(dest.is_file() and not dest.is_symlink() and dest.read_bytes()==body)
            continue
        for folder in [BASE/'releases',RELEASE,dest.parent]:
            folder.mkdir(exist_ok=True)
            require(folder.resolve()==folder and folder.stat().st_uid==0)
            folder.chmod(0o755)
        atom(dest,body,0o644)
    install_image_runtime()


def install_image_runtime():
    """Install locked prebuilt binaries before switching the service. Never mount user data."""
    server = RELEASE/'server'
    modules = server/'node_modules'
    docker = ['/usr/bin/docker','run','--rm','--pull','never','--read-only','--cap-drop','ALL',
              '--user','65534:65534','--security-opt','no-new-privileges','-w','/runtime']
    require(not modules.is_symlink())
    if not modules.exists():
        with tempfile.TemporaryDirectory(dir=RELEASE,prefix='.install-') as folder:
            # Keep the host parent private even when other services share the container UID.
            stage = Path(folder)/'runtime'
            stage.mkdir(mode=0o700)
            os.chown(stage,65534,65534)
            for name in ('package.json','package-lock.json'):
                atom(stage/name,(server/name).read_bytes(),0o644)
            run(*docker,'--tmpfs','/tmp:rw,nosuid,nodev','-v',str(stage)+':/runtime:rw',
                NODE,'npm','ci','--cache=/tmp/npm','--ignore-scripts','--include=optional',
                '--no-audit','--no-fund','--no-bin-links',timeout=480)
            tree = stage/'node_modules'
            require(tree.is_dir() and tree.resolve()==tree)
            for item in [tree,*tree.rglob('*')]:
                require(not item.is_symlink() and (item.is_file() or item.is_dir()))
                os.chown(item,0,0)
                item.chmod(0o755 if item.is_dir() else 0o644)
            tree.rename(modules)
    require(modules.is_dir() and modules.stat().st_uid==0)
    run(*docker,'--network','none','-v',str(server)+':/runtime:ro',NODE,
        'node','--input-type=module','-e',"import './thumbnails.mjs'",timeout=30)


def launcher():
    """Use the matching private management program, never a web listener."""
    return ('#!/bin/sh\nexec /usr/bin/python3 -I -B '+str(RELEASE/'control/entry.py')+'\n').encode()


def compose(*args):
    """Operate on this instance with previously verified local image digests."""
    run('/usr/bin/docker','compose','-f',COMPOSE,*args,timeout=180)


def local_health(origin):
    """Require the expected private session endpoint and an empty public entry."""
    from urllib.parse import urlsplit
    target=urlsplit(origin)
    for path,status in [('/api/session',401),('/',404)]:
        try:
            with socket.create_connection(('127.0.0.1',target.port or 443),timeout=4) as sock:
                with ssl.create_default_context().wrap_socket(sock,server_hostname=target.hostname) as tls:
                    tls.sendall(('GET '+path+' HTTP/1.1\r\nHost: '+target.netloc+'\r\nConnection: close\r\n\r\n').encode('ascii'))
                    response=http.client.HTTPResponse(tls)
                    response.begin()
                    if response.status!=status or (status==404 and response.read(1)):
                        return False
        except (OSError,http.client.HTTPException):
            return False
    return True


def healthy(origin,attempts=15):
    """Bound the wait for a service restart or certificate issuance."""
    for _ in range(attempts):
        if local_health(origin):
            return True
        time.sleep(1)
    return False


def carry_updates(current, channel, suffix, limit):
    """Retain only the channel's current manifest and digest-verified archive."""
    source=current/channel
    if not source.exists() and not source.is_symlink():
        return
    require(source.resolve()==source and source.is_dir() and source.stat().st_uid==0)
    manifest=source/'stable.json'
    if not manifest.exists() and not manifest.is_symlink():
        return
    require(manifest.resolve()==manifest and manifest.is_file() and manifest.stat().st_size<=32768)
    raw=manifest.read_bytes()
    meta=json.loads(raw)
    sha=meta['sha256']
    require(re.fullmatch('[0-9a-f]{64}',sha))
    if suffix=='.ipa':
        require(meta.get('bundleID')=='org.littlecase.mobile')
    else:
        require(meta.get('platform')=='win32-x64' and re.fullmatch('[A-Za-z0-9+/]{512}',meta['signature']))
    archive=source/(sha+suffix)
    require(archive.resolve()==archive and archive.is_file() and 0<archive.stat().st_size==meta['bytes']<=limit)
    target=RELEASE/channel
    target.mkdir(mode=0o750,exist_ok=True)
    require(target.resolve()==target and target.is_dir() and target.stat().st_uid==0)
    os.chown(target,0,source.stat().st_gid)
    target.chmod(0o750)
    for file in (archive,manifest):
        dest=target/file.name
        require(file.stat().st_uid==0 and dest.resolve()==dest)
        digest=sha if file==archive else hashlib.sha256(raw).hexdigest()
        if not dest.exists():
            tmp=target/('.next-'+uuid.uuid4().hex)
            try:
                shutil.copyfile(file,tmp)
                require(file_hash(tmp)==digest)
                os.chown(tmp,0,file.stat().st_gid)
                tmp.chmod(0o640)
                os.replace(tmp,dest)
            finally:
                tmp.unlink(missing_ok=True)
        require(dest.is_file() and dest.stat().st_uid==0 and file_hash(dest)==digest)
    require(manifest.read_bytes()==raw,'changed')


def file_hash(path):
    """Stream large updates instead of holding the entire archive in memory."""
    h=hashlib.sha256()
    with path.open('rb') as stream:
        for block in iter(lambda:stream.read(1024*1024),b''):
            h.update(block)
    return h.hexdigest()


def upgrade(q, *, configure=None):
    """Apply a trusted local adapter, if supplied, inside the same program rollback boundary."""
    current,origin=instance()
    require(q['origin']==origin and q['before']==current.name and current.name in ('0.2.0','0.3.0','0.4.0','0.5.0','0.6.0','0.7.0','0.8.0','0.9.0'),'changed')
    require(not PENDING.exists() and not CONSOLE.is_symlink() and not COMPOSE.is_symlink())
    original=COMPOSE.read_bytes()
    old=(str(current)+':/app:ro').encode()
    require(original.count(old)==1 and original.count(b':/app:ro')==1)
    updated=original.replace(old,(str(RELEASE)+':/app:ro').encode())
    if configure is not None:
        updated=configure(updated)
    previous=CONSOLE.read_bytes()
    require(len(previous)<4096)
    require(all(p.stat().st_uid==0 and p.resolve()==p for p in [BASE,BASE/'releases',CONSOLE,COMPOSE]))
    emit(step='release')
    stage(q['files'])
    carry_updates(current,'ios-updates','.ipa',268435456)
    carry_updates(current,'windows-updates','.zip',536870912)
    for p in (RELEASE/'server').glob('*.mjs'):
        run(RUNTIME,'--check',p)
    sys.path.insert(0,str(RELEASE/'control'))
    import host
    before=host.dispatch(dict(op='status'))
    require(before['ok'] and before['integrity'] and before['https'] and before['running'],'health')
    require(not any(d['kind']=='browser' and not d['state'] for d in before['people']),'browsers')
    rollback=BASE/('previous-'+uuid.uuid4().hex)
    rollback.mkdir(mode=0o700)
    atom(rollback/'compose.yaml',original)
    atom(rollback/'console',previous,0o700)
    require(COMPOSE.read_bytes()==original and CONSOLE.read_bytes()==previous,'changed')
    try:
        emit(step='switch')
        atom(COMPOSE,updated)
        compose('config','--quiet')
        compose('up','-d','--pull','never','--no-deps','app')
        emit(step='check')
        require(instance()==(RELEASE,origin) and healthy(origin),'health')
        atom(CONSOLE,launcher(),0o700)
        after=host.dispatch(dict(op='status'))
        require(after['ok'] and after['integrity'] and before['policy']==after['policy'])
        require({p['id'] for p in before['people']}.issubset({p['id'] for p in after['people']}))
        require(host.worker(dict(op='upgrade',phase='completed'))['ok'])
        return dict(origin=origin,installed=VERSION)
    except Exception:
        emit(step='rollback')
        atom(COMPOSE,original)
        atom(CONSOLE,previous,0o700)
        compose('up','-d','--pull','never','--no-deps','app')
        require(host.healthy() and instance()==(current,origin),'rollback-failed')
        host.worker(dict(op='upgrade',phase='failed'))
        raise Problem('rolled-back')

def prepare_runtime(packages,proxy):
    """Only install missing distro packages and pull immutable manifest lists."""
    if packages:
        run('/usr/bin/apt-get','update',timeout=360)
        versions=[]
        for name in packages:
            available=run('/usr/bin/apt-cache','policy',name).decode()
            match=re.search(r'Candidate: ([0-9][\w.+:~-]*)',available)
            require(match,'runtime')
            versions.append(name+'='+match[1])
        run('/usr/bin/apt-get','install','--no-remove','--no-install-recommends','-y',*versions,timeout=600)
    try:
        run('/usr/bin/docker','info',timeout=15)
    except subprocess.CalledProcessError:
        require(bool(packages),'runtime')
        run('systemctl','enable','--now','docker')
    for image in ([NODE] if proxy else [NODE,EDGE]):
        run('/usr/bin/docker','pull',image,timeout=600)
    names=run('/usr/bin/docker','ps','-a','--format','{{.Names}}').decode().splitlines()
    require('littlecase' not in names and 'littlecase-edge' not in names,'layout')


def create_runtime():
    """Reuse the same Node runtime as the container for unprivileged offline maintenance."""
    RUNTIME.parent.mkdir(exist_ok=True)
    RUNTIME.parent.chmod(0o755)
    container=run('/usr/bin/docker','create','--pull','never','--network','none',NODE,'node','--version').decode().strip()
    require(re.fullmatch('[0-9a-f]{64}',container))
    try:
        run('/usr/bin/docker','cp',container+':/usr/local/bin/node',RUNTIME)
        os.chown(RUNTIME,0,0)
        RUNTIME.chmod(0o755)
        require(run(RUNTIME,'--version').strip()==b'v24.24.0','runtime')
    finally:
        run('/usr/bin/docker','rm',container)


def create_stack(plan,who):
    """Keep the upstream on loopback and verify its TLS certificate in the reverse proxy."""
    certs=BASE/'tls'
    certs.mkdir(exist_ok=True)
    certs.chmod(0o755)
    cert=certs/'upstream.crt'
    key=certs/'upstream.key'
    if not cert.exists() or not key.exists():
        run('openssl','req','-x509','-newkey','rsa:3072','-nodes','-days','3650',
            '-subj','/CN=127.0.0.1','-addext','subjectAltName=IP:127.0.0.1',
            '-keyout',key,'-out',cert)
    cert.chmod(0o644)
    os.chown(key,who.pw_uid,who.pw_gid)
    key.chmod(0o600)
    app=dict(image=NODE,container_name='littlecase',user=f'{who.pw_uid}:{who.pw_gid}',
             working_dir='/app',command=['node','server/main.mjs'],restart='unless-stopped',
             ports=['127.0.0.1:18443:443'],read_only=True,cap_drop=['ALL'],
             security_opt=['no-new-privileges:true'],sysctls={'net.ipv4.ip_unprivileged_port_start':'0'},
             environment=dict(LC_ORIGIN=plan['origin'],LC_DATA='/state/data',LC_BIND='0.0.0.0',
                              LC_TLS_KEY='/tls/upstream.key',LC_TLS_CERT='/tls/upstream.crt'),
             volumes=[str(RELEASE)+':/app:ro',str(DATA)+':/state',str(certs)+':/tls:ro'])
    services={'app':app}
    if not plan['proxy']:
        site=domain(plan['domain'])+''' {
    reverse_proxy https://127.0.0.1:18443 {
        header_up Host {host}
        flush_interval -1
        transport http {
            tls_trust_pool file /etc/caddy/upstream.crt
        }
    }
}
'''
        atom(BASE/'Caddyfile',site.encode(),0o644)
        services['edge']=dict(image=EDGE,container_name='littlecase-edge',restart='unless-stopped',
                              network_mode='host',security_opt=['no-new-privileges:true'],
                              volumes=[str(BASE/'Caddyfile')+':/etc/caddy/Caddyfile:ro',str(cert)+':/etc/caddy/upstream.crt:ro',
                                       str(BASE/'edge-data')+':/data',str(BASE/'edge-config')+':/config'])
    atom(COMPOSE,json.dumps(dict(services=services)).encode())
    compose('config','--quiet')


def fresh(q):
    """Track first-install progress separately and never reinitialize an existing store."""
    info=probe(q)
    require(not info.get('exists'),'changed')
    if not info.get('pending'):
        require(q['op']=='install' and q['origin']==info['origin'],'changed')
        require(type(q['proxy']) is bool and (not info['ports'] or q['proxy']),'ports')
        require(all(type(q[k]) is int and 0<q[k]<=high for k,high in [('hours',2_000_000_000),('mb',9_000_000_000)]),'policy')
        try:
            pwd.getpwnam('littlecase')
            raise Problem('layout')
        except KeyError:
            pass
        emit(step='runtime')
        prepare_runtime(info['packages'],q['proxy'])
        BASE.mkdir(mode=0o755)
        BASE.chmod(0o755)
        plan={key:q[key] for key in ['origin','domain','proxy','hours','mb']}
        plan['phase']='prepare'
        atom(PENDING,json.dumps(plan).encode())
    else:
        plan=json.loads(PENDING.read_bytes())
        require(q['op']=='resume' and plan['origin']==q['origin'],'changed')
    emit(step='release')
    stage(q['files'])
    if plan['phase']=='prepare':
        create_runtime()
        try:
            who=pwd.getpwnam('littlecase')
            require(who.pw_uid>0 and who.pw_shell=='/usr/sbin/nologin' and who.pw_dir==str(DATA))
        except KeyError:
            run('useradd','--system','--user-group','--no-create-home','--home-dir',DATA,'--shell','/usr/sbin/nologin','littlecase')
            who=pwd.getpwnam('littlecase')
        DATA.mkdir(mode=0o700,exist_ok=True)
        require(DATA.resolve()==DATA and DATA.stat().st_uid in (0,who.pw_uid))
        os.chown(DATA,who.pw_uid,who.pw_gid)
        DATA.chmod(0o700)
        create_stack(plan,who)
        emit(step='database')
        if not (DATA/'data').exists():
            subprocess.run([RUNTIME,RELEASE/'server/admin.mjs','init',str(plan['hours']),str(plan['mb'])],
                           env=dict(ENV,LC_DATA=str(DATA/'data')),user=who.pw_uid,group=who.pw_gid,extra_groups=[],
                           stdin=subprocess.DEVNULL,capture_output=True,check=True,cwd='/',timeout=45)
        require((DATA/'data/case.sqlite').is_file())
        atom(CONSOLE,launcher(),0o700)
        plan['phase']='start'
        atom(PENDING,json.dumps(plan).encode())
    emit(step='start')
    compose('up','-d','--pull','never')
    emit(step='certificate')
    if not healthy(plan['origin'],3 if plan['proxy'] else 30):
        return dict(pending=True,**plan)
    require(instance()==(RELEASE,plan['origin']),'health')
    sys.path.insert(0,str(RELEASE/'control'))
    import host
    require(host.dispatch(dict(op='status'))['integrity'],'health')
    PENDING.unlink()
    return dict(origin=plan['origin'],installed=VERSION,exists=True)


def main(payload):
    """Execute one bounded job. A lost SSH channel must never trigger a second write."""
    os.umask(0o077)
    signal.signal(signal.SIGHUP,signal.SIG_IGN)
    try:
        q=json.loads(base64.b64decode(payload,validate=True))
        if q['op']=='probe':
            result=probe(q)
        else:
            require(os.geteuid()==0,'privilege')
            with open('/run/littlecase-console.lock','a') as lock:
                fcntl.flock(lock,fcntl.LOCK_EX|fcntl.LOCK_NB)
                if q['op']=='upgrade':
                    result=upgrade(q)
                else:
                    require(q['op'] in ('install','resume'))
                    result=fresh(q)
        emit(ok=True,**result)
    except Problem as err:
        emit(ok=False,reason=str(err))
    except BlockingIOError:
        emit(ok=False,reason='busy')
    except Exception:
        emit(ok=False,reason='incomplete')
