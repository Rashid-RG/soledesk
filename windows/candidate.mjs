// Evidence for a TEST handover only. These checksums do not establish publisher trust.
import { createHash } from 'node:crypto';
const hash = bytes => createHash('sha256').update(bytes).digest('hex');

export function candidateEvidence({version,edition,signer,setup,launcher,kit,manifest}) {
  if (!/^\d+\.\d+\.\d+-test\.\d+$/.test(version) || !['Evaluation','Licensed'].includes(edition) ||
      !/^[0-9A-F]{64}$/.test(signer)) throw Error('Expected a TEST version, edition and signer.');
  const release = JSON.parse(manifest);
  if (version !== release.version || Boolean(release.issuer) !== (edition === 'Licensed')) {
    throw Error('Release and Windows candidate differ.');
  }
  return {
    format:1, channel:'TEST', version, edition, commercialRelease:false,
    signing:'Disposable TEST certificate', signer,
    database:release.database, schema:release.schema,
    sha256:{setup:hash(setup), launcher:hash(launcher), deviceCheck:hash(kit), payload:hash(manifest)},
  };
}

export function checkCandidate(evidence, files) {
  const expected = candidateEvidence(files);
  for (const [key,value] of Object.entries(expected)) {
    if (key !== 'sha256' && evidence[key] !== value) throw Error('Incorrect candidate field '+key);
  }
  for (const [name,digest] of Object.entries(expected.sha256)) {
    if (evidence.sha256?.[name] !== digest) throw Error('Candidate changed: '+name);
  }
}
