/** Writes docs/openapi.json from the live route definitions. */
import { writeFileSync, mkdirSync } from 'node:fs';
import { buildApp } from '../src/app.js';

const app = await buildApp({ logger: false });
await app.ready();
mkdirSync('docs', { recursive: true });
writeFileSync('docs/openapi.json', JSON.stringify(app.swagger(), null, 2));
const doc = app.swagger();
const ops = Object.values(doc.paths).reduce((n, p) => n + Object.keys(p).length, 0);
console.log(`docs/openapi.json written (${Object.keys(doc.paths).length} paths, ${ops} operations)`);
await app.close();
