import assert from 'node:assert/strict';
import { mkdir, readdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';

// Compare locally without printing or persisting any credential value.
const cwd = process.cwd();
let configuration = '';
try { configuration = await readFile(path.join(cwd, '.env.local'), 'utf8'); }
catch (error) { if (error.code !== 'ENOENT') throw error; }
const sensitiveKeys = new Set(['SESSION_SECRET', 'ADMIN_PASSWORD_SCRYPT', 'OTP_SMTP_PASSWORD', 'SEPAY_WEBHOOK_SECRET', 'SEPAY_API_KEY']);
const secrets = configuration.split(/\r?\n/).flatMap(line => {
  const match = /^\s*([A-Z_]+)\s*=\s*(.*?)\s*$/.exec(line);
  if (!match || !sensitiveKeys.has(match[1])) return [];
  const value = match[2].replace(/^(['"])(.*)\1$/, '$2');
  return value.length >= 12 ? [{ key: match[1], value }] : [];
});
const findings = [];
let scannedFiles = 0;
async function visit(directory) {
  for (const entry of await readdir(directory, { withFileTypes: true })) {
    const file = path.join(directory, entry.name);
    if (entry.isDirectory()) await visit(file);
    else if (/\.(?:json|log|md|mjs|ts|tsx|txt)$/i.test(file)) {
      scannedFiles++;
      const source = await readFile(file, 'utf8');
      for (const secret of secrets) if (source.includes(secret.value)) findings.push({ key: secret.key, file: path.relative(cwd, file) });
    }
  }
}
for (const directory of ['docs/qa', 'scripts/qa', 'lib', 'app', 'tests']) await visit(path.join(cwd, directory));
const report = { checkedAt: new Date().toISOString(), scannedFiles, comparedConfiguredSecretCount: secrets.length, findings, status: findings.length ? 'FAIL' : 'PASS', note: 'Exact-value scan of local configured secrets, not a substitute for a full security audit. No values are printed or saved.' };
await mkdir(path.join(cwd, 'docs/qa/final-local-20261118'), { recursive: true });
await writeFile(path.join(cwd, 'docs/qa/final-local-20261118/secret-artifacts.json'), JSON.stringify(report, null, 2) + '\n');
console.log(JSON.stringify(report, null, 2));
assert.equal(findings.length, 0, 'Configured secret found in source or QA artifacts');
