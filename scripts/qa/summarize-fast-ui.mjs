import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

const directory = path.resolve('docs/qa/thienstore-ui/fast-ui-20261119');
const names = fs.readdirSync(directory).filter(name => /^route-verified-.+\.json$/.test(name)).sort();
const matrices = names.map(file => {
  const data = JSON.parse(fs.readFileSync(path.join(directory, file), 'utf8'));
  if (!Array.isArray(data.results) || !data.results.length) throw new Error('Missing matrix results: ' + file);
  const results = data.results;
  return { file, checkedAt: data.checkedAt, checks: results.length, passed: results.filter(row => row.status === 'PASS').length, failed: results.filter(row => row.status !== 'PASS'), results };
});
const routes = new Map();
for (const matrix of matrices) for (const result of matrix.results) {
  const route = routes.get(result.name) || { name: result.name, path: result.path, checks: [] };
  route.checks.push({ file: matrix.file, width: result.width, height: result.height, theme: result.theme, locale: result.locale, status: result.status });
  routes.set(result.name, route);
}
const manifest = JSON.parse(fs.readFileSync(path.join(directory, 'application-source-manifest.json'), 'utf8'));
const drift = manifest.files.filter(entry => !fs.existsSync(entry.file) || crypto.createHash('sha256').update(fs.readFileSync(entry.file)).digest('hex') !== entry.sha256).map(entry => entry.file);
const expectedChecks = 234, expectedMatrices = 9;
const totalChecks = matrices.reduce((sum, matrix) => sum + matrix.checks, 0);
const passedChecks = matrices.reduce((sum, matrix) => sum + matrix.passed, 0);
const summary = { checkedAt: new Date().toISOString(), scope: 'DEVELOPMENT_SOURCE_POSTGRESQL_SYNTHETIC', expectedMatrices, expectedChecks, completedMatrices: matrices.length, totalChecks, passedChecks, failedChecks: totalChecks - passedChecks, sourceFiles: manifest.files.length, sourceDrift: drift, status: matrices.length === expectedMatrices && totalChecks === expectedChecks && passedChecks === totalChecks && drift.length === 0 ? 'PASS' : 'INCOMPLETE_OR_FAIL', matrices: matrices.map(({results, ...matrix}) => matrix), routes: [...routes.values()] };
fs.writeFileSync(path.join(directory, 'route-coverage-summary.json'), JSON.stringify(summary, null, 2) + '\n');
const lines = ['# Final route coverage', '', 'Generated from actual browser result files. Route-open checks do not prove every CRUD or business state.', '', 'Status: **' + summary.status + '**. ' + passedChecks + '/' + totalChecks + ' checks passed; expected ' + expectedChecks + ' checks in ' + expectedMatrices + ' matrices.', '', 'Source manifest: ' + manifest.files.length + ' files; application drift: ' + drift.length + '.', '', '| Matrix | PASS / checked | Timestamp UTC |', '| --- | --- | --- |'];
for (const matrix of matrices) lines.push('| [' + matrix.file + '](' + matrix.file + ') | ' + matrix.passed + ' / ' + matrix.checks + ' | ' + matrix.checkedAt + ' |');
lines.push('', '| Route | Path | PASS / checked | Viewports | Themes | Locales |', '| --- | --- | --- | --- | --- | --- |');
for (const route of routes.values()) {
  const unique = key => [...new Set(route.checks.map(check => check[key]).filter(Boolean))].join(', ');
  lines.push('| ' + route.name + ' | `' + route.path + '` | ' + route.checks.filter(check => check.status === 'PASS').length + ' / ' + route.checks.length + ' | ' + unique('width') + ' | ' + unique('theme') + ' | ' + unique('locale') + ' |');
}
lines.push('', 'Each check asserts HTTP/route, h1, one global header and main, document bounds, actual theme/locale, loaded images, JavaScript exceptions and console errors. Dedicated interaction and CRUD JSON reports provide separate evidence. Screenshots are in `after/`.', '');
fs.writeFileSync(path.join(directory, 'ROUTE_COVERAGE.md'), lines.join('\n'));
console.log(JSON.stringify({status: summary.status, matrices: matrices.length, checks: totalChecks, passed: passedChecks, failed: summary.failedChecks, sourceDrift: drift}));
