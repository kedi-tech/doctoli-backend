/**
 * Syntax check of every source file (`node --check`), the JavaScript stand-in for a compile step.
 *   npm run check
 */
import { readdirSync } from 'node:fs';
import { join } from 'node:path';
import { execFileSync } from 'node:child_process';

const walk = (dir) =>
  readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(join(dir, e.name)) : e.name.endsWith('.js') ? [join(dir, e.name)] : []));

const files = ['src', 'test', 'scripts', 'prisma'].flatMap(walk);
let failed = 0;
for (const file of files) {
  try {
    execFileSync(process.execPath, ['--check', file], { stdio: 'pipe' });
  } catch (err) {
    failed++;
    process.stderr.write(err.stderr.toString());
  }
}
console.log(failed ? `${failed} fichier(s) en erreur sur ${files.length}` : `${files.length} fichiers OK`);
process.exit(failed ? 1 : 0);
