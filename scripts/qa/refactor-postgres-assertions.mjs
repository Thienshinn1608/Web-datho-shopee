import ts from 'typescript';
import { readFile, writeFile } from 'node:fs/promises';

const files = ['acceptance', 'legacy-acceptance', 'legacy-support-acceptance', 'account-lookup-acceptance', 'cart-revalidation-acceptance', 'shipping-acceptance', 'live-sales-acceptance'].map(name => 'scripts/qa/' + name + '.mjs');
for (const file of files) {
  let source = await readFile(file, 'utf8');
  source = source.replace(/import \{ DatabaseSync \} from 'node:sqlite';\r?\n/, "import { withQaPostgres } from './postgres-assertions.mjs';\n");
  source = source.replace(/const (read|database) = (?:\(callback\)|callback) => \{\s*const db = new DatabaseSync\([\s\S]*?finally \{ db\.close\(\); \}\s*\};/g, 'const $1 = callback => withQaPostgres(sandbox, callback);');
  let sf = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true, ts.ScriptKind.JS);
  const edits = [];
  function sqlVisit(node) {
    if (ts.isCallExpression(node) && ts.isPropertyAccessExpression(node.expression) && node.expression.expression.getText(sf) === 'db' && ['prepare', 'exec'].includes(node.expression.name.text)) {
      const arg = node.arguments[0];
      if (!arg || !(ts.isStringLiteral(arg) || ts.isNoSubstitutionTemplateLiteral(arg))) throw new Error('Review dynamic SQL in ' + file);
      let sql = arg.text.replace(/\b[a-z][A-Za-z0-9_]*\b/g, word => word.replace(/[A-Z]/g, letter => '_' + letter.toLowerCase()));
      let index = 0; sql = sql.replace(/\?/g, () => '$' + (++index));
      if (sql === 'BEGIN IMMEDIATE') sql = 'BEGIN';
      edits.push({ start: arg.getStart(sf), end: arg.getEnd(), text: JSON.stringify(sql) });
    }
    ts.forEachChild(node, sqlVisit);
  }
  sqlVisit(sf);
  for (const edit of edits.sort((a,b) => b.start-a.start)) source = source.slice(0,edit.start)+edit.text+source.slice(edit.end);
  sf = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true, ts.ScriptKind.JS);
  const inserts = new Map();
  const local = new Set(['read','database','inventory','reservation','auditCount','snapshot','clone','ticket']);
  const add = (at,text) => { if (!inserts.has(at)) inserts.set(at,text); };
  function markAsync(node) {
    let current = node.parent;
    while (current && !ts.isFunctionLike(current)) current = current.parent;
    if (current && !current.modifiers?.some(mod => mod.kind === ts.SyntaxKind.AsyncKeyword)) add(current.getStart(sf), 'async ');
  }
  function awaitCall(node) {
    if (ts.isAwaitExpression(node.parent)) return;
    add(node.getStart(sf), '(await '); add(node.getEnd(), ')'); markAsync(node);
  }
  function visit(node) {
    if (ts.isCallExpression(node)) {
      const expr = node.expression;
      if (ts.isIdentifier(expr) && local.has(expr.text)) awaitCall(node);
      if (ts.isPropertyAccessExpression(expr) && ['get','all','run'].includes(expr.name.text) && ts.isCallExpression(expr.expression) && ts.isPropertyAccessExpression(expr.expression.expression) && expr.expression.expression.getText(sf) === 'db.prepare') awaitCall(node);
      if (ts.isPropertyAccessExpression(expr) && expr.getText(sf) === 'db.exec') awaitCall(node);
    }
    ts.forEachChild(node, visit);
  }
  visit(sf);
  for (const [at,text] of [...inserts].sort((a,b) => b[0]-a[0])) source = source.slice(0,at)+text+source.slice(at);
  await writeFile(file, source);
}
console.log('Ported six HTTP assertion helpers to parameterized PostgreSQL.');
