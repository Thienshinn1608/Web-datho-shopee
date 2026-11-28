import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { mkdir, readdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';

const cwd = process.cwd();
const mode = process.argv[2] ?? 'create';
assert.ok(['create', 'verify'].includes(mode));
const directory = path.resolve(cwd, process.argv[3] ?? 'docs/qa/continuation-local-20261118');
assert.ok(directory.startsWith(path.resolve(cwd, 'docs/qa') + path.sep), 'Reports must remain in docs/qa');
const git = (...args) => execFileSync('git', ['-c', 'safe.directory=' + cwd.replaceAll('\\', '/'), ...args], { cwd, encoding: 'utf8' }).trim();
const files = [];
async function visit(directory) {
  for (const item of await readdir(path.join(cwd, directory), { withFileTypes: true })) {
    const file = path.join(directory, item.name);
    if (item.isDirectory()) await visit(file);
    else files.push(file);
  }
}
for (const directory of ['app', 'lib', 'public', 'tests', 'scripts']) await visit(directory);
files.push('package.json', 'package-lock.json', 'next.config.ts', 'tsconfig.json', 'eslint.config.mjs', '.env.example');
const entries = [];
for (const file of files.sort()) entries.push({ path: file.replaceAll('\\', '/'), sha256: createHash('sha256').update(await readFile(path.join(cwd, file))).digest('hex') });
const buildDirectory = path.resolve(cwd, process.env.NEXT_BUILD_DIR || '.next');
assert.ok(buildDirectory.startsWith(cwd + path.sep), 'Build evidence must stay inside the project');
const manifest = { checkedAtUtc: new Date().toISOString(), buildDirectory: path.relative(cwd, buildDirectory).replaceAll('\\', '/'), buildId: (await readFile(path.join(buildDirectory, 'BUILD_ID'), 'utf8')).trim(), branch: git('branch', '--show-current'), head: git('rev-parse', '--short', 'HEAD'), entries };
await mkdir(directory, { recursive: true });
const output = async (file, value) => writeFile(path.join(directory, file), JSON.stringify(value, null, 2) + String.fromCharCode(10));
if (mode === 'create') {
  await output('source-manifest.json', manifest);
  const titles = source => [...source.matchAll(/\btest\(\s*(['"])(.*?)\1/g)].map(match => match[2]);
  const current = new Set();
  for (const file of files.filter(file => file.endsWith('.test.ts'))) for (const title of titles(await readFile(path.join(cwd, file), 'utf8'))) current.add(title);
  const committed = git('ls-tree', '-r', '--name-only', 'HEAD', 'tests').split(/\r?\n/).filter(file => file.endsWith('.test.ts')).flatMap(file => titles(git('show', 'HEAD:' + file)));
  const decode = buffer => buffer[0] === 255 && buffer[1] === 254 ? buffer.toString('utf16le').replace(/^\uFEFF/, '') : buffer.toString('utf8');
  const previousLog = process.argv[4] ?? 'docs/qa/continuation-local-20261118/npm-test.log';
  const previousPath = path.resolve(cwd, previousLog);
  assert.ok(previousPath.startsWith(path.resolve(cwd, 'docs/qa') + path.sep), 'Previous test evidence must remain in docs/qa');
  const previous = decode(await readFile(previousPath));
  const previousTitles = [...previous.matchAll(/^✔ (.+?) \(\d+(?:\.\d+)?ms\)$/gm)].map(match => match[1]);
  const executed = decode(await readFile(path.join(directory, 'npm-test.log')));
  const executedTitles = new Set([...executed.matchAll(/^✔ (.+?) \(\d+(?:\.\d+)?ms\)$/gm)].map(match => match[1]));
  const missingCommitted = committed.filter(title => !current.has(title));
  const missingPrevious = previousTitles.filter(title => !executedTitles.has(title));
  const retention = { checkedAtUtc: manifest.checkedAtUtc, committedTests: committed.length, retainedCommittedTests: committed.length - missingCommitted.length, previousLog, previousExecutedTests: previousTitles.length, retainedPreviousTests: previousTitles.length - missingPrevious.length, currentNamedTests: current.size, currentExecutedTests: executedTitles.size, missingCommitted, missingPrevious, note: 'Committed literal titles are compared to source; prior accepted executed titles are compared to the new execution log so dynamically generated OTP cases remain covered. Title retention alone is not acceptance.' };
  await output('regression-inventory.json', retention);
  assert.ok(previousTitles.length >= 208, 'The accepted 208-case baseline must be available'); assert.deepEqual(missingCommitted, []); assert.deepEqual(missingPrevious, []);
  console.log(JSON.stringify({ buildId: manifest.buildId, entries: entries.length, ...retention }));
} else {
  const original = JSON.parse(await readFile(path.join(directory, 'source-manifest.json'), 'utf8'));
  const before = new Map(original.entries.map(entry => [entry.path, entry.sha256]));
  const after = new Map(entries.map(entry => [entry.path, entry.sha256]));
  const changed = [...new Set([...before.keys(), ...after.keys()])].filter(file => before.get(file) !== after.get(file));
  const verification = { checkedAtUtc: manifest.checkedAtUtc, buildId: manifest.buildId, sourceCount: entries.length, changed, status: changed.length === 0 && manifest.buildId === original.buildId ? 'PASS' : 'FAIL' };
  await output('source-verification.json', verification); console.log(JSON.stringify(verification));
  assert.equal(verification.status, 'PASS');
}
