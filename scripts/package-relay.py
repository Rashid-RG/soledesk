"""Build a reproducible standalone TEST archive from an explicit allowlist."""
from hashlib import sha256
import json
from pathlib import Path
from zipfile import ZipFile, ZipInfo, ZIP_DEFLATED

ROOT = Path(__file__).resolve().parent.parent
FILES = ('scripts/relay.mjs', 'scripts/relay-vault.mjs', 'deploy/relay.env.example',
         'deploy/soledesk-relay.service', 'deploy/README.md')


def package():
    version = json.loads((ROOT / 'package.json').read_text())['version']
    if '-test.' not in version:
        raise ValueError('TEST releases only')
    target = ROOT / 'build' / f'SoleDesk-Relay-{version}.zip'
    target.parent.mkdir(exist_ok=True)
    entries = {name: (ROOT / name).read_bytes() for name in FILES}
    entries['SHA256SUMS'] = ''.join(f'{sha256(content).hexdigest()}  {name}\n'
                                    for name, content in entries.items()).encode()
    with ZipFile(target, 'w') as archive:
        for name, content in entries.items():
            archive.writestr(ZipInfo(name), content, compress_type=ZIP_DEFLATED)
    return target


if __name__ == '__main__':
    print(package())
