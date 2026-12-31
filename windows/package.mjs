import { candidateEvidence, checkCandidate } from './candidate.mjs';
import { verifyRelease } from '../src/updates/signed.ts';
import { execFileSync, spawnSync } from 'node:child_process';
import { createHash, X509Certificate } from 'node:crypto';
import { cpSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { buildIssuer } from '../scripts/issuer-config.mjs';
import { validateRelease } from '../src/updates/releases.ts';

const sha = b => createHash('sha256').update(b).digest('hex');
const version = process.env.SOLEDESK_VERSION || JSON.parse(readFileSync('package.json')).version;
const numeric = version.replace('-test.', '.');
if (!/^\d+\.\d+\.\d+-test\.\d+$/.test(version) ||
  numeric.split('.').some(s => String(Number(s)) !== s || Number(s) > 65535)) {
  throw Error('Expected a four-part TEST version with each field in 0..65535');
}
const issuer = buildIssuer();
const edition = issuer ? 'Licensed' : 'Evaluation';
const output = 'build/windows/' + edition;
const folder = mkdtempSync(join(tmpdir(), 'sole-win-'));
const local = f => join(folder, f);
const run = (cmd, args, env = {}) => execFileSync(cmd, args,
  { cwd: folder, stdio: 'inherit', env: { ...process.env, ...env } });

try {
  const manifest = readFileSync('dist/release.json');
  const release = validateRelease(JSON.parse(manifest));
  if (release.issuer !== issuer || release.version !== version) throw Error('Check issuer and build version.');
  await verifyRelease(release,issuer);
  const allowed = /^\/(assets\/[\w-]+\.(js|css|woff2)|src\/assets\/images\/shoe_[\w]+\.jpg|index\.html|manifest\.webmanifest|icon\.svg|apple-touch-icon\.png|pwa-(192x192|512x512|maskable-512x512)\.png)$/;
  for (const [name,hash] of Object.entries(release.files)) {
    if (!allowed.test(name) || sha(readFileSync('dist'+name)) !== hash) throw Error('Unexpected or changed asset '+name);
  }
  for (const entry of readdirSync('dist',{recursive:true,withFileTypes:true})) {
    if (entry.isDirectory()) continue;
    const path = join(entry.parentPath,entry.name).slice(4);
    if (!entry.isFile() || (!['/sw.js','/release.json'].includes(path) && !Object.hasOwn(release.files,path))) {
      throw Error('Unlisted package file '+path);
    }
  }
  const worker = sha(readFileSync('dist/sw.js'));
  if (worker !== release.worker) throw Error('Service worker changed after build.');
  const payload = sha(manifest);
  cpSync('windows/counter',folder,{recursive:true});
  cpSync('dist',local('payload'),{recursive:true});
  for (const file of ['installer.nsi','sign.sh']) cpSync('windows/'+file,local(file));
  const flags = '-s -w -X main.manifestHash='+sha(manifest)+' -X main.workerHash='+worker;
  const build = ['build','-buildvcs=false','-trimpath','-tags','packaged'];
  run('go',['test','-v']);
  run('go',[...build,'-ldflags',flags,'-o','smoke','.'],{CGO_ENABLED:'0'});

  cpSync('public/pwa-512x512.png',local('brand.png'));
  run('convert',['brand.png','-define','icon:auto-resize=256,128,64,48,32,24,16','SoleDesk.ico']);
  writeFileSync(local('app.rc'),`1 ICON "SoleDesk.ico"
1 VERSIONINFO
FILEVERSION ${numeric.replaceAll('.',',')}
PRODUCTVERSION ${numeric.replaceAll('.',',')}
BEGIN
 BLOCK "StringFileInfo"
 BEGIN
  BLOCK "040904b0"
  BEGIN
   VALUE "CompanyName", "RS Nextward"
   VALUE "FileDescription", "SoleDesk TEST ${edition}"
   VALUE "ProductName", "SoleDesk TEST"
   VALUE "FileVersion", "${version}"
  END
 END
 BLOCK "VarFileInfo"
 BEGIN
  VALUE "Translation", 0x409, 1200
 END
END`);
  run('x86_64-w64-mingw32-windres',['--preprocessor=cpp','-i','app.rc','-O','coff','-o','app_windows_amd64.syso']);
  run('go',[...build,'-ldflags',flags+' -H windowsgui','-o','SoleDesk.exe','.'],
    {GOOS:'windows',GOARCH:'amd64',CGO_ENABLED:'0'});

  // A disposable signing identity only. Never use an issuer or install a trust root.
  run('openssl',['req','-x509','-newkey','rsa:3072','-sha256','-nodes','-days','7',
    '-subj','/CN=SoleDesk TEST ONLY - Untrusted','-addext','extendedKeyUsage=codeSigning',
    '-addext','basicConstraints=critical,CA:FALSE','-addext','keyUsage=critical,digitalSignature',
    '-keyout','test.key','-out','test.crt']);
  run('bash',['sign.sh','SoleDesk.exe']);
  run('makensis',['-V2','-DEDITION='+edition,'-DVERSION='+version,'-DNUMERIC='+numeric,
    '-DPUBLISHER='+sha(issuer),'-DPAYLOAD='+payload,'installer.nsi']);
  const name = 'SoleDesk-'+version+'-'+edition+'-x64-Setup.exe';
  const bytes = readFileSync(local('SoleDeskInstaller.exe'));
  const cert = new X509Certificate(readFileSync(local('test.crt')));
  // Check the final file after NSIS has finished and exercise a negative control.
  const verify = ['verify','-CAfile','test.crt','-in'];
  run('osslsigncode',[...verify,'SoleDeskInstaller.exe']);
  const damaged = Buffer.from(bytes);
  damaged[Math.floor(bytes.length / 2)] ^= 1;
  writeFileSync(local('damaged.exe'),damaged);
  const failure = spawnSync('osslsigncode',[...verify,'damaged.exe'],{cwd:folder});
  if (failure.status !== 1) throw Error('Expected a verification failure for changed installer.');
  console.log('PASS modified installer rejected');
  mkdirSync(output,{recursive:true});
  execFileSync(process.execPath,['tests/device-check.mjs'],{stdio:'inherit'});
  cpSync('build/SoleDesk-Device-Check.html',join(output,'SoleDesk-Device-Check.html'));
  cpSync(local('smoke'),'build/smoke-'+edition);
  writeFileSync(join(output,name),bytes);
  writeFileSync(join(output,name+'.sha256'),sha(bytes)+'  '+name+'\n');
  writeFileSync(join(output,'TEST-signer.txt'),cert.fingerprint256.replaceAll(':','')+'\n');
  const inputs = {
    version, edition, manifest, signer:cert.fingerprint256.replaceAll(':',''),
    setup:bytes, launcher:readFileSync(local('SoleDesk.exe')),
    kit:readFileSync('build/SoleDesk-Device-Check.html'),
  };
  const evidence = join(output,'TEST-candidate.json');
  writeFileSync(evidence,JSON.stringify(candidateEvidence(inputs),null,2)+'\n');
  checkCandidate(JSON.parse(readFileSync(evidence)),{
    ...inputs,setup:readFileSync(join(output,name)),kit:readFileSync(join(output,'SoleDesk-Device-Check.html')),
  });
  console.log('PASS TEST candidate evidence and package readback');
  console.log('TEST only. Never install the test certificate. Package:',join(output,name));
} finally {
  rmSync(folder,{force:true,recursive:true});
}
