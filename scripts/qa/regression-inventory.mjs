import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdir, readdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';

// Read-only comparison of committed test titles after the route/library move.
// Execution results remain a separate requirement; matching names are not PASS.
const cwd = process.cwd();
const git = (...args) => execFileSync('git', ['-c', 'safe.directory=' + cwd.replaceAll('\\', '/'), ...args], { cwd, encoding: 'utf8' });
const titles = source => [...source.matchAll(/\btest\(\s*(['"])(.*?)\1/g)].map(match => match[2]);
const baseline = git('ls-tree', '-r', '--name-only', 'HEAD', 'tests').trim().split(/\r?\n/).filter(file => file.endsWith('.test.ts'));
const currentFiles = [];
async function visit(directory) {
  for (const entry of await readdir(directory, { withFileTypes: true })) {
    const file = path.join(directory, entry.name);
    if (entry.isDirectory()) await visit(file);
    else if (file.endsWith('.test.ts')) currentFiles.push(file);
  }
}
await visit(path.join(cwd, 'tests'));
const current = new Map();
for (const file of currentFiles) for (const title of titles(await readFile(file, 'utf8'))) current.set(title, path.relative(cwd, file).replaceAll('\\', '/'));
const tests = baseline.flatMap(file => titles(git('show', 'HEAD:' + file)).map(title => ({ title, originalFile: file, currentFile: current.get(title) ?? null })));
const missing = tests.filter(test => !test.currentFile);
const report = { checkedAt: new Date().toISOString(), head: git('rev-parse', 'HEAD').trim(), committedTests: tests.length, retainedTests: tests.length - missing.length, currentNamedTests: current.size, missing, tests, note: 'Title retention only. The session-start baseline of 60 includes pre-existing uncommitted tests and is separately verified by the complete test run.' };
const outputDirectory = path.join(cwd, 'docs/qa/final-local-20261118');
await mkdir(outputDirectory, { recursive: true });
await writeFile(path.join(outputDirectory, 'regression-inventory.json'), JSON.stringify(report, null, 2) + '\n');
console.log(JSON.stringify({ committedTests: report.committedTests, retainedTests: report.retainedTests, currentNamedTests: report.currentNamedTests, missing }, null, 2));
assert.equal(missing.length, 0, 'A committed regression test title was removed');
