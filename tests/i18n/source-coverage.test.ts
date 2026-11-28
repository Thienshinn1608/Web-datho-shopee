import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { test } from 'node:test';
import ts from 'typescript';
import { english } from '../../lib/i18n/messages.ts';
import { translate } from '../../lib/i18n/index.ts';

const vietnamese = /[ăâđêôơưĂÂĐÊÔƠƯÀÁÃÈÉÌÍÒÓÕÙÚÝàáãèéìíòóõùúýẠ-ỹ]/u;
const root = new URL('../../', import.meta.url);
function sourceFiles(directory: string): string[] {
  return readdirSync(new URL(directory, root), { withFileTypes: true }).flatMap(entry => {
    const path = directory + '/' + entry.name;
    return entry.isDirectory() ? sourceFiles(path) : /\.tsx?$/.test(path) ? [path] : [];
  });
}
function source(path: string) {
  return ts.createSourceFile(path, readFileSync(new URL(path, root), 'utf8'), ts.ScriptTarget.Latest, true, path.endsWith('.tsx') ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
}
function assertCovered(copy: Map<string, string>) {
  const missing = [...copy].filter(([text]) => !Object.hasOwn(english, text)).map(([text, file]) => ({ text, file }));
  assert.deepEqual(missing, [], 'Current source copy needs explicit English entries');
  assert.ok(copy.size > 10);
  for (const text of copy.keys()) {
    assert.equal(translate('vi', text), text, 'Vietnamese copy must stay unchanged');
    assert.notEqual(translate('en', text), text, 'English copy must be translated: ' + text);
  }
}

test('current User and Admin source copy is covered, including dialogs, attributes and pending states', () => {
  const copy = new Map<string, string>();
  for (const file of sourceFiles('app')) {
    const tree = source(file);
    function visit(node: ts.Node) {
      if (ts.isStringLiteralLike(node) || ts.isJsxText(node)) {
        const text = ts.isJsxText(node) ? node.text.replace(/\s+/g, ' ').trim() : node.text;
        if (vietnamese.test(text)) copy.set(text, file);
      }
      ts.forEachChild(node, visit);
    }
    visit(tree);
  }
  assertCovered(copy);
});

test('validation messages returned by domain operations have explicit translations', () => {
  const copy = new Map<string, string>();
  for (const file of sourceFiles('lib').filter(path => !path.startsWith('lib/i18n/'))) {
    function visit(node: ts.Node) {
      if (ts.isNewExpression(node) && node.expression.getText().endsWith('Error')) {
        const message = node.arguments?.[0];
        if (message && ts.isStringLiteralLike(message) && vietnamese.test(message.text)) copy.set(message.text, file);
      }
      ts.forEachChild(node, visit);
    }
    visit(source(file));
  }
  assertCovered(copy);
});

test('visible static labels and accessible DOM attributes use translation bindings', () => {
  const unbound: { file: string; text: string }[] = [];
  const needsTranslation = (text: string) => Object.hasOwn(english, text) && translate('en', text) !== text;
  for (const file of sourceFiles('app').filter(path => path.endsWith('.tsx'))) {
    const tree = source(file);
    function visit(node: ts.Node) {
      if (ts.isJsxExpression(node) && node.expression && ts.isIdentifier(node.expression) && ['error', 'actionError', 'message', 'notice', 'success'].includes(node.expression.text)) {
        unbound.push({ file, text: node.expression.text });
      }
      if (ts.isCallExpression(node) && ts.isIdentifier(node.expression) && ['setError', 'setActionError', 'setMessage', 'setNotice', 'setSuccess'].includes(node.expression.text)) {
        const message = node.arguments[0];
        if (message && ts.isCallExpression(message) && ts.isIdentifier(message.expression) && message.expression.text === 't') unbound.push({ file, text: 'Store source copy and translate at render: ' + message.getText(tree) });
      }
      if (ts.isJsxAttribute(node) && node.initializer && ts.isStringLiteral(node.initializer) && needsTranslation(node.initializer.text)) {
        const tag = node.parent.parent;
        if (/^[a-z]/.test(tag.tagName.getText(tree))) unbound.push({ file, text: node.initializer.text });
      }
      if (ts.isJsxText(node)) {
        const text = node.text.replace(/\s+/g, ' ').trim();
        let parent: ts.Node | undefined = node.parent;
        let translated = false;
        while (parent) {
          if (ts.isJsxElement(parent) && ['T', 'TranslatedText', 'CommerceText'].includes(parent.openingElement.tagName.getText(tree))) translated = true;
          parent = parent.parent;
        }
        if (needsTranslation(text) && !translated) unbound.push({ file, text });
      }
      ts.forEachChild(node, visit);
    }
    visit(tree);
  }
  assert.deepEqual(unbound, []);
});

test('database system notification templates and staff permission labels are covered separately from authored content', () => {
  const copy = new Map<string, string>();
  const migration = 'lib/storage/postgres-migrations/0015_notifications.sql';
  for (const match of readFileSync(new URL(migration, root), 'utf8').matchAll(/'((?:[^']|'')*)'/g)) {
    const text = match[1].replaceAll("''", "'");
    if (vietnamese.test(text)) copy.set(text, migration);
  }
  const permissions = source('lib/admin/rbac.ts');
  function visit(node: ts.Node) {
    if (ts.isPropertyAssignment(node) && node.name.getText() === 'label' && ts.isStringLiteralLike(node.initializer)) copy.set(node.initializer.text, permissions.fileName);
    ts.forEachChild(node, visit);
  }
  visit(permissions);
  assertCovered(copy);
});
