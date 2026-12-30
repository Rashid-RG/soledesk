"""Exercise only the packaged TEST relay with disposable TLS and temporary disk."""
import concurrent.futures
import hashlib
import http.client
import json
import os
from pathlib import Path
import secrets
import ssl
import subprocess
import sys
import tempfile
import time
import zipfile


def drill(root):
    package = subprocess.check_output([sys.executable, 'scripts/package-relay.py'], text=True).strip()
    with zipfile.ZipFile(package) as archive:
        assert set(archive.namelist()) == {'scripts/relay.mjs', 'scripts/relay-vault.mjs',
            'deploy/README.md', 'deploy/relay.env.example', 'deploy/soledesk-relay.service', 'SHA256SUMS'}
        archive.extractall(root)
    for line in (root/'SHA256SUMS').read_text().splitlines():
        digest, name = line.split('  ')
        assert hashlib.sha256((root/name).read_bytes()).hexdigest() == digest
    cert, private = root/'cert.pem', root/'tls.key'
    subprocess.run(['openssl', 'req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '1',
                    '-subj', '/CN=127.0.0.1', '-addext', 'subjectAltName=IP:127.0.0.1',
                    '-keyout', private, '-out', cert], check=True, stderr=subprocess.DEVNULL)
    context = ssl.create_default_context(cafile=str(cert))
    vault = root/'archives'
    vault.mkdir()
    database = root/'shop.sqlite'
    origin = 'http://127.0.0.1:48761'
    ids = [secrets.token_hex(32) for _ in range(12)]
    env = dict(os.environ, PORT='0', SOLEDESK_RELAY_DB=str(database),
               SOLEDESK_TLS_CERT=str(cert), SOLEDESK_TLS_KEY=str(private), SOLEDESK_BIND='127.0.0.1',
               SOLEDESK_BACKUP_KEY=str(root/'backup.key'), SOLEDESK_BACKUP_DIR=str(vault),
               SOLEDESK_BACKUP_MINUTES='60', SOLEDESK_BACKUP_KEEP='168',
               SOLEDESK_ORIGINS=origin, SOLEDESK_MONITOR_ID=ids[0])
    cmd = ['node', '--disable-warning=ExperimentalWarning', 'scripts/relay.mjs']

    def cli(*args, fail=False):
        output = subprocess.run([*cmd, *args], cwd=root, env=env, capture_output=True, text=True, timeout=10)
        assert (output.returncode != 0) == fail, output.stderr
        return output.stdout.strip()

    def start():
        proc = subprocess.Popen([*cmd, 'host'], cwd=root, env=env, stdout=subprocess.PIPE, text=True)
        port = int(proc.stdout.readline().strip().split(':')[-1])
        return proc, port

    def connection():
        return http.client.HTTPSConnection('127.0.0.1', port, timeout=10, context=context)

    def request(path, token='', body=None, source=origin):
        conn = connection()
        try:
            conn.request('GET' if body is None else 'POST', '/v1/'+path, body,
                         {'Authorization':'Bearer '+token, 'Origin':source})
            res = conn.getresponse()
            return res.status, dict(res.getheaders()), res.read()
        finally:
            conn.close()

    cli('keygen')
    cli('host', fail=True)
    assert not database.exists()
    cli('init')
    cli('init', fail=True)
    tickets = [cli('register', i) for i in ids]
    proc, port = start()
    devices = [i+'.'+secrets.token_hex(32) for i in ids]

    def upload(i):
        secret = devices[i].split('.')[1]
        assert request('claim', tickets[i], secret.encode())[0] == 204
        peer = ids[(i+1) % len(ids)]
        payload = secrets.token_bytes(65536)
        header = json.dumps(dict(revision=12, base=0, parts=[
            dict(to=ids[i], size=len(payload)), dict(to=peer, size=len(payload))])).encode()
        bundle = len(header).to_bytes(4, 'big')+header+payload+payload
        for _ in range(10):
            status, headers, _ = request('push', devices[i], bundle)
            if status == 503:
                time.sleep(.1)
                continue
            assert status == 204 and headers['X-Checksum'] == hashlib.sha256(payload).hexdigest()
            return payload
        raise AssertionError('Backpressure did not clear')

    try:
        assert request('ready')[::2] == (204,b'')
        assert request('ready', source='https://wrong.invalid')[0] == 403
        assert request('health')[0] == 401
        with concurrent.futures.ThreadPoolExecutor(max_workers=12) as pool:
            messages = list(pool.map(upload, range(len(ids))))
        assert request('health', devices[1])[0] == 403
        for _ in range(50):
            health = json.loads(request('health', devices[0])[2])
            if health['vault']['verified']:
                break
            time.sleep(.1)
        assert health['vault']['verified'] and len(health['devices']) == len(ids)
        assert all(row['revision']==12 for row in health['devices'])
        print('PASS extracted zip, trusted local TLS, exact origins, automatic archive and 12 clients')
        pending = connection()
        pending.request('POST', '/v1/push', b'incomplete', {
            'Authorization':'Bearer '+devices[0], 'Content-Length':'65536'})
        proc.kill()
        proc.wait(timeout=5)
        proc.stdout.close()
        pending.close()
        proc, port = start()
        for i, token in enumerate(devices):
            assert request('state', token)[1]['X-Revision'] == '12'
            assert request('mail/'+ids[i-1]+'/0', token)[2] == messages[i-1]
        archive = cli('backup')
        cli('verify', archive)
        print('PASS interrupted upload, abrupt stop, durable messages and encrypted readback')
    finally:
        proc.terminate()
        proc.wait(timeout=10)
        proc.stdout.close()
    restored = root/'isolated'
    cli('restore', archive, str(restored))
    env['SOLEDESK_RELAY_DB'] = str(restored/'relay.sqlite')
    cli('host', fail=True)
    cli('release', 'OLD-SERVER-ISOLATED')
    ticket = cli('replace', ids[0])
    proc, port = start()
    try:
        assert request('state', devices[0])[0] == 410
        assert request('state', devices[1])[0] == 423
        assert request('preview', ticket)[2] == messages[0]
        print('PASS isolated recovery, disabled credentials and replacement preview')
    finally:
        proc.terminate()
        proc.wait(timeout=10)
        proc.stdout.close()


if __name__=='__main__':
    with tempfile.TemporaryDirectory() as folder:
        drill(Path(folder))
