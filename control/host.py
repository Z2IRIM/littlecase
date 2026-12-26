"""Root-owned SSH command. No HTTP listener, login credentials, shell execution or caller-defined paths."""
import datetime
import fcntl
import json
import os
import pwd
import re
import signal
import socket
import ssl
import subprocess
import sys
import time
from pathlib import Path
from urllib.parse import urlsplit

ROOT = Path(__file__).resolve().parent
DATA = Path('/var/lib/littlecase/data')
NODE = '/opt/littlecase/runtime/node'
SERVICE = 'littlecase'
USER = pwd.getpwnam(SERVICE)
ENV = dict(PATH='/usr/bin:/bin', LC_DATA=str(DATA), LANG='C.UTF-8')
COMMANDS = {'status','issue','cancel','revoke','reset','policy','cleanup','start','restart','check'}


def docker(*args):
    """Only operate on the one configured application container."""
    return subprocess.run(['/usr/bin/docker',*args,SERVICE],env=ENV,stdin=subprocess.DEVNULL,
                          capture_output=True,check=True,timeout=60).stdout


def observe():
    """Read only the service identity, startup time and HTTPS status into the response."""
    app = json.loads(docker('inspect'))[0]
    state = app['State']
    origin = next(v[10:] for v in app['Config']['Env'] if v.startswith('LC_ORIGIN='))
    url = urlsplit(origin)
    if url.scheme != 'https' or not url.hostname or url.username or url.password or url.path not in ('','/') or url.query or url.fragment:
        raise ValueError()
    started = datetime.datetime.fromisoformat(state['StartedAt']).timestamp() if state['Running'] else 0
    online = False
    if state['Running']:
        try:
            with socket.create_connection(('127.0.0.1',url.port or 443),timeout=3) as connection:
                with ssl.create_default_context().wrap_socket(connection,server_hostname=url.hostname) as tls:
                    tls.sendall(('GET /api/session HTTP/1.1\r\nHost: '+url.netloc+'\r\nConnection: close\r\n\r\n').encode('ascii'))
                    online = tls.makefile('rb').readline(256).split()[1:2] == [b'401']
        except OSError:
            pass
    release = next((Path(m['Source']).name for m in app['Mounts'] if m['Destination']=='/app'), '')
    return dict(origin=origin,running=state['Running'],started=int(started*1000),https=online,
                version=release if re.fullmatch(r'[0-9]+[.][0-9]+[.][0-9]+',release) else '',
                web=any(item=='LC_WEB=1' for item in app['Config']['Env']))


def worker(request):
    """Run all database and file access as the application user, without supplemental groups."""
    response = subprocess.run([NODE,str(ROOT/'worker.mjs')],user=USER.pw_uid,group=USER.pw_gid,
                              extra_groups=[],env=ENV,cwd='/',input=json.dumps(request).encode(),
                              capture_output=True,check=True)
    return json.loads(response.stdout)


def healthy():
    """Wait for the application to serve an authenticated route through the real TLS proxy."""
    for _ in range(20):
        if observe()['https']:
            return True
        time.sleep(.5)
    return False


def offline(request,running):
    """Release the writer lock for a manual expiry sweep, then resume the service."""
    try:
        if running:
            docker('stop')
        return worker(request)
    finally:
        if running:
            docker('start')
            if not healthy():
                raise RuntimeError()


def dispatch(request):
    """Reject internal phases and serialize jobs across SSH sessions."""
    op = request.get('op')
    if op not in COMMANDS or set(request)-{'op','id','version','hours','mb','filter','result','page'}:
        raise ValueError()
    before = observe()
    try:
        if op == 'status':
            return {**worker(request),**before}
        if op == 'cleanup':
            return offline(request,before['running'])
        if op in ('start','restart','check'):
            if op == 'restart':
                docker('restart')
            elif op == 'start':
                docker('start')
            if not healthy():
                raise RuntimeError()
            return worker(dict(op=op,phase='completed'))
        return worker(request)
    except Exception:
        worker(dict(op=op,phase='failed'))
        raise


def main():
    """Process newline-delimited requests from the pinned SSH connection, never repeat writes."""
    os.umask(0o077)
    signal.signal(signal.SIGHUP,signal.SIG_IGN)
    with open('/run/littlecase-console.lock','a') as lock:
        while True:
            line = sys.stdin.buffer.readline(8193)
            if not line or len(line)>8192 or not line.endswith(b'\n'):
                break
            try:
                fcntl.flock(lock,fcntl.LOCK_EX)
                result = dispatch(json.loads(line))
            except Exception:
                result = dict(ok=False,error='操作或服务复核未完成，请重新检查服务状态。')
            finally:
                fcntl.flock(lock,fcntl.LOCK_UN)
            try:
                print(json.dumps(result,ensure_ascii=False),flush=True)
            except BrokenPipeError:
                break


if __name__ == '__main__':
    main()
