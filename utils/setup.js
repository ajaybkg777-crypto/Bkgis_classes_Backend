import { readFile, writeFile } from 'node:fs/promises';
import { randomBytes } from 'node:crypto';
import { parse } from 'dotenv';

// Local development only. Existing credentials and database URI are preserved.
const target = new URL('../.env', import.meta.url);
let contents;
try { contents = await readFile(target, 'utf8'); }
catch (error) { if (error.code !== 'ENOENT') throw error; contents = await readFile(new URL('../.env.example', import.meta.url), 'utf8'); }
const current = parse(contents);
if (current.NODE_ENV === 'production' || process.env.NODE_ENV === 'production') throw new Error('Provision production secrets through your deployment environment');
function set(key, value) {
  const pattern = new RegExp('^' + key + '=.*$', 'm');
  contents = pattern.test(contents) ? contents.replace(pattern, key + '=' + value) : contents.trimEnd() + '\n' + key + '=' + value + '\n';
}
if (!current.JWT_SECRET || Buffer.byteLength(current.JWT_SECRET) < 32 || /^(change|replace|your|secret)/i.test(current.JWT_SECRET)) set('JWT_SECRET', randomBytes(48).toString('hex'));
if (!current.FILE_ENCRYPTION_KEY) set('FILE_ENCRYPTION_KEY', randomBytes(32).toString('hex'));
const origins = new Set((current.CLIENT_ORIGINS || '').split(',').map(value => value.trim()).filter(Boolean));
for (const origin of ['http://127.0.0.1:5173', 'http://127.0.0.1:5174', 'http://localhost:5173', 'http://localhost:5174']) origins.add(origin);
set('CLIENT_ORIGINS', [...origins].join(','));
const template = parse(await readFile(new URL('../.env.example', import.meta.url), 'utf8'));
for (const [key,value] of Object.entries(template)) if (!Object.hasOwn(parse(contents),key)) set(key,value);
await writeFile(target, contents, { mode: 0o600 });
console.log('Local backend configuration ready. Secrets were not printed. Run npm run create:admin to provision a staff account.');
