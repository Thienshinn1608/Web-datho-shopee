import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { startSandbox, project } from './sandbox.mjs';

const sandbox = await startSandbox({ port: 3101, trustProxyHeaders: false });
const results = [];
try {
  for (const fixture of [
    { name: 'customer', endpoint: '/api/user/login', limit: 10, data: (index) => ({ identifier: `spoof-${index}@example.test`, password: 'Wrong-password-123!' }) },
    { name: 'admin', endpoint: '/api/admin/login', limit: 5, data: (index) => ({ username: `spoof-${index}`, password: 'wrong' }) },
  ]) {
    for (let index = 0; index <= fixture.limit; index++) {
      const response = await fetch(sandbox.baseUrl + fixture.endpoint, { method: 'POST', headers: { 'content-type': 'application/json', origin: sandbox.baseUrl, 'x-forwarded-for': '203.0.113.' + (index + 1) }, body: JSON.stringify(fixture.data(index)), signal: AbortSignal.timeout(10000) });
      await response.text(); assert.equal(response.status, index === fixture.limit ? 429 : 401);
    }
    results.push({ name: fixture.name + ' throttles spoofed XFF without trusted-proxy configuration', status: 'PASS' });
  }
} finally {
  const directory = join(project, 'docs', 'qa', 'untrusted-proxy-' + new Date().toISOString().replace(/[:.]/g, '-'));
  await mkdir(directory, { recursive: true }); await writeFile(join(directory, 'results.json'), JSON.stringify({ baseUrl: sandbox.baseUrl, trustProxyHeaders: false, results }, null, 2) + '\n');
  console.log(JSON.stringify({ evidenceDirectory: directory, results })); await sandbox.stop();
}
