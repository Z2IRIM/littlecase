"""Assemble an offline, host-independent management client using the verified desktop runtime."""
import hashlib
import json
import shutil
import zipfile
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
DESKTOP = json.loads((ROOT/'desktop/package.json').read_text(encoding='utf8'))
VERSION = DESKTOP['version']


def bundle(source,sha256,destination):
    """Reuse only the verified runtime and omit all inbox, account and project configuration."""
    with source.open('rb') as file:
        if hashlib.file_digest(file,'sha256').hexdigest()!=sha256:
            raise ValueError('Invalid desktop archive')
    with zipfile.ZipFile(source) as archive, zipfile.ZipFile(destination,'x',zipfile.ZIP_DEFLATED,compresslevel=4) as output:
        if archive.read('LittleCase/version').decode().strip()!=DESKTOP['devDependencies']['electron']:
            raise ValueError('Incorrect Electron version')
        prefix = 'LittleCase/resources/app/'
        for item in archive.infolist():
            if not item.filename.startswith('LittleCase/') or item.filename.startswith(prefix):
                continue
            with archive.open(item) as data:
                item.filename=item.filename.replace('LittleCase/','LittleCaseConsole/',1).replace('LittleCase.exe','LittleCaseConsole.exe')
                with output.open(item,'w') as target:
                    shutil.copyfileobj(data,target,1024*1024)
        app='LittleCaseConsole/resources/app/'
        manifest=dict(name='littlecase-console',productName='LittleCaseConsole',version=VERSION,
                      main='control/main.mjs',license='GPL-3.0-only')
        output.writestr(app+'package.json',json.dumps(manifest))
        for name in ['control/main.mjs','control/preload.cjs','LICENSE']:
            output.write(ROOT/name,app+name)
        output.write(ROOT/'node_modules/qr/LICENSE-MIT',app+'licenses/qr.txt')
        for path in (ROOT/'control/ui/dist').rglob('*'):
            if path.is_file():
                output.write(path,app+path.relative_to(ROOT).as_posix())
    with zipfile.ZipFile(destination) as check:
        check.getinfo(app+'control/ui/dist/index.html')
        if check.testzip():
            raise ValueError('Invalid package')


if __name__=='__main__':
    import argparse
    parser=argparse.ArgumentParser()
    parser.add_argument('archive',type=Path)
    parser.add_argument('sha256')
    args=parser.parse_args()
    bundle(args.archive,args.sha256,ROOT/'release'/f'LittleCaseConsole-{VERSION}-win32-x64.zip')
