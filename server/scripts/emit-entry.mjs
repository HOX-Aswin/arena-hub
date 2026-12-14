import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const entryPath = resolve(__dirname, '../dist/index.js');

mkdirSync(dirname(entryPath), { recursive: true });
writeFileSync(entryPath, "import './server/src/index.js';\n", 'utf8');
