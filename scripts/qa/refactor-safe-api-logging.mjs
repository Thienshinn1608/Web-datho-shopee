import { readdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
const changed = [];
async function visit(directory) {
  for (const entry of await readdir(directory, { withFileTypes: true })) {
    const file = join(directory, entry.name);
    if (entry.isDirectory()) await visit(file);
    else if (entry.name.endsWith('.ts')) {
      const before = await readFile(file, 'utf8');
      let after = before.replace(/console\.error\(('(?:[^'\\]|\\.)*'), error\);/g, 'reportServerError($1, error);').replace(/console\.error\(error\);/g, "reportServerError('Request failed', error);");
      if (after !== before) {
        after = "import { reportServerError } from '@/lib/shared/log';\n" + after;
        await writeFile(file, after); changed.push(file);
      }
    }
  }
}
await visit('app/(api)');
console.log(JSON.stringify({ changed }));
