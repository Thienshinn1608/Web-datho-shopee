import { readFile, writeFile, readdir } from 'node:fs/promises';
import { join, relative } from 'node:path';

// Intentionally only changes application imports. Legacy SQLite regression
// fixtures and the type-only compatibility contract remain explicit.
const changed = [];
async function visit(directory) {
  for (const item of await readdir(directory, { withFileTypes: true })) {
    const path = join(directory, item.name);
    if (item.isDirectory()) await visit(path);
    else if (/\.tsx?$/.test(item.name) && item.name !== 'contract.ts') {
      const before = await readFile(path, 'utf8');
      const after = before.replace(/(['"])([^'"\r\n]*storage\/)db(\.ts)?\1/g, '$1$2runtime$3$1');
      if (after !== before) {
        await writeFile(path, after);
        changed.push(relative(process.cwd(), path));
      }
    }
  }
}
await visit('app');
await visit('lib');
console.log(JSON.stringify({ changed }, null, 2));
