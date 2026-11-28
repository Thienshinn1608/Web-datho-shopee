import assert from 'node:assert/strict';
import { readdir, readFile, writeFile, mkdir } from 'node:fs/promises';
import { resolve, join, relative, dirname, sep } from 'node:path';

const project = process.cwd();
const build = resolve(project, process.env.NEXT_BUILD_DIR || '.next');
assert.ok(build.startsWith(project + sep), 'Build directory must stay inside project');
const report = resolve(project, process.argv[2] || 'docs/qa/thienstore-ui/production-pg-20261119');
assert.ok(report.startsWith(resolve(project, 'docs/qa') + sep));
const traces = [];
async function visit(directory) {
  for (const item of await readdir(directory, { withFileTypes: true })) {
    const file = join(directory, item.name);
    if (item.isDirectory()) await visit(file);
    else if (item.name.endsWith('.nft.json')) traces.push(file);
  }
}
await visit(build);
assert.ok(traces.length > 0, 'No production traces found');
const forbidden = [];
let migrationTraceCount = 0;
const migrations = (await readdir(join(project, 'lib/storage/postgres-migrations'))).filter(name => name.endsWith('.sql')).sort();
for (const file of traces) {
  const trace = JSON.parse(await readFile(file, 'utf8'));
  const normalize = path => path.split(String.fromCharCode(92)).join('/');
  const paths = trace.files.map(name => normalize(relative(project, resolve(dirname(file), name))));
  for (const path of paths) {
    if (path.startsWith('.env') || ['.qa-private/', 'data/', 'docs/qa/', 'img_check/', '.git/'].some(prefix => path.startsWith(prefix))) forbidden.push({ trace: normalize(relative(build, file)), path });
  }
  const found = paths.filter(path => path.startsWith('lib/storage/postgres-migrations/')).map(path => path.split('/').at(-1)).sort();
  if (found.length) { assert.deepEqual(found, migrations, 'Incomplete migration set in ' + relative(build, file)); migrationTraceCount++; }
}
assert.ok(migrationTraceCount > 0, 'SQL migrations missing from production traces');
const result = { checkedAt: new Date().toISOString(), buildId: (await readFile(join(build, 'BUILD_ID'), 'utf8')).trim(), traceCount: traces.length, migrationTraceCount, migrationCount: migrations.length, forbidden, status: forbidden.length === 0 ? 'PASS' : 'FAIL' };
await mkdir(report, { recursive: true });
await writeFile(join(report, 'artifact-traces.json'), JSON.stringify(result, null, 2) + String.fromCharCode(10));
console.log(JSON.stringify(result));
assert.deepEqual(forbidden, [], 'Private local files must not be traced into production artifacts');
