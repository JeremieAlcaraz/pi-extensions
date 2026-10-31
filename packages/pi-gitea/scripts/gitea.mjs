#!/usr/bin/env node
import { loadAuth, createClient, GiteaError } from './api.mjs';
import { pathToFileURL } from 'node:url';
import { resolve } from 'node:path';

// Intentionally small: no issue creation, claim, close or credential-printing command.
export async function main(args, { output = console.log, error = console.error, authLoader = loadAuth, clientFactory = createClient } = {}) {
  if (args.length === 1 && args[0] === '--help') {
    output('Usage: node scripts/gitea.mjs status --origin HTTPS_ORIGIN --repo OWNER/REPO --issue NUMBER --to STATUS [--apply --expected-fingerprint SHA256]\nDry-run par défaut ; aucune création de label implicite.');
    return 0;
  }
  try {
    if (args[0] !== 'status') throw new GiteaError('INVALID_COMMAND');
    const values = {}, allowed = new Set(['--origin', '--repo', '--issue', '--to', '--apply', '--expected-fingerprint']);
    for (let i = 1; i < args.length; i++) {
      const key = args[i];
      if (!allowed.has(key) || Object.hasOwn(values, key)) throw new GiteaError('INVALID_ARGUMENT');
      if (key === '--apply') values[key] = true;
      else {
        if (!args[i + 1] || args[i + 1].startsWith('--')) throw new GiteaError('INVALID_ARGUMENT');
        values[key] = args[++i];
      }
    }
    if (!values['--origin'] || !values['--repo'] || !/^[1-9]\d*$/.test(values['--issue'] ?? '') || !values['--to']) throw new GiteaError('MISSING_ARGUMENT');
    if (values['--apply'] && !/^[a-f0-9]{64}$/.test(values['--expected-fingerprint'] ?? '')) throw new GiteaError('APPROVED_PLAN_REQUIRED');
    const auth = await authLoader({ expectedOrigin: values['--origin'] });
    const client = clientFactory({ auth, repo: values['--repo'] });
    const result = await client.setIssueStatus(Number(values['--issue']), values['--to'], { apply: values['--apply'] === true, expectedFingerprint: values['--expected-fingerprint'] });
    output(JSON.stringify(result)); return 0;
  } catch (cause) {
    // Never echo arbitrary exceptions, config lines, argv or HTTP bodies.
    const known = cause instanceof GiteaError;
    error(JSON.stringify({ code: known ? cause.code : 'UNEXPECTED_ERROR', outcome: known ? cause.outcome : 'unknown', ...(known && cause.status ? { status: cause.status } : {}) }));
    return 1;
  }
}
if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) process.exitCode = await main(process.argv.slice(2));
