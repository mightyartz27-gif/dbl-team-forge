// Quick update check: fetches only the character and equipment list pages and compares their
// fingerprint with the one saved by the last full import (src/data/generated/source-signature.json).
// Prints the result and, inside GitHub Actions, sets the step output `changed=true|false`.
import fs from 'node:fs/promises';
import path from 'node:path';
import { listSignature } from './signature.mjs';

const BASE = 'https://dblegends.net';
const UA = 'DBL-Team-Forge-Ingest/1.0 (+community team builder; credits dblegends.net)';
const get = async (url) => {
  const r = await fetch(url, { headers: { 'User-Agent': UA } });
  if (!r.ok) throw new Error(`${url}: HTTP ${r.status}`);
  return r.text();
};
const output = async (changed, reason) => {
  console.log(`changed=${changed} (${reason})`);
  if (process.env.GITHUB_OUTPUT) await fs.appendFile(process.env.GITHUB_OUTPUT, `changed=${changed}\n`);
};

try {
  const [chars, equips] = await Promise.all([get(`${BASE}/characters`), get(`${BASE}/equipment`)]);
  const now = listSignature(chars, equips);
  if (!now.characters || !now.equipment) {
    // the list pages changed layout: a full import will either work or stop with a clear message
    await output(true, `could not read the list pages (characters ${now.characters}, equipment ${now.equipment})`);
  } else {
    let saved = null;
    try { saved = JSON.parse(await fs.readFile(path.resolve('src/data/generated/source-signature.json'), 'utf8')); } catch { /* first run */ }
    if (!saved) await output(true, 'no saved fingerprint yet');
    else if (saved.hash !== now.hash) await output(true, `site changed: ${saved.characters}→${now.characters} characters, ${saved.equipment}→${now.equipment} equipment`);
    else await output(false, `no change: ${now.characters} characters, ${now.equipment} equipment`);
  }
} catch (e) {
  console.error('Quick check failed:', e.message);
  await output(false, 'check failed, will retry next time');
}
