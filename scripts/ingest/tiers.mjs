// Rating Match tier list ingestion.
// Finds the newest "The Newest Rating Match Tier List Is Here!" news post on dblegends.net
// (a mirror of the official in-game notice), parses every tier, the bonus table and the
// LEGENDS LIMITED bonus, and writes src/data/generated/pvp.json.
// If anything fails, the previous pvp.json is kept, so the app never loses its tier data.
import fs from 'node:fs/promises';
import path from 'node:path';

const BASE = 'https://dblegends.net';
const OUT = path.resolve('src/data/generated/pvp.json');
const UA = 'DBL-Team-Forge-Ingest/1.0 (+community team builder; credits dblegends.net)';
const SCAN = Number(process.env.TIER_SCAN || 150); // how many news ids below the newest to check
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const decode = (s) => s.replace(/&quot;/g, '"').replace(/&#039;/g, "'").replace(/&amp;/g, '&').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();

async function get(url) {
  const res = await fetch(url, { headers: { 'User-Agent': UA } });
  return res.ok ? res.text() : null;
}

// Tier names as written in the official notice (case-insensitive). FESTIVAL appeared in December 2026.
const TIER_KEYS = { festival: 'festival', featured: 'featured', 'tier z': 'Z', 'tier s': 'S', 'tier a': 'A', 'tier b': 'B', 'tier c': 'C' };
const tierKey = (name) => TIER_KEYS[name.toLowerCase().replace(/\s+/g, ' ').trim()];
/** GitHub Actions shows this as a yellow warning on the run, so a silent failure can't happen again. */
const warn = (msg) => console.log(process.env.GITHUB_ACTIONS ? `::warning title=PvP tier list::${msg}` : `WARNING: ${msg}`);

export function parseTierPost(html, url) {
  if (!/Rating Match Tier List/i.test(html)) return null;
  const title = decode((html.match(/<h2 class='news-detail__title'>([\s\S]*?)<\/h2>/) || [])[1] || 'Rating Match Tier List');
  const start = decode((html.match(/season beginning on\s*<strong>([\s\S]*?)<\/strong>/) || [])[1] || '');
  const seasons = +((html.match(/apply for (\d+) season/) || [])[1] || 1);
  const listStart = html.indexOf('List of Tiers');
  const bonusStart = html.indexOf('Bonus Effect Sizes');
  if (listStart < 0 || bonusStart < 0) return null;
  const list = html.slice(listStart, bonusStart);

  const headers = {};
  // header cells may carry extra attributes (a style was added in Dec 2026)
  for (const m of list.matchAll(/<tr class="Cl_(\d+)[^"]*"[^>]*>\s*<td[^>]*class="tierHeader"[^>]*>([\s\S]*?)<\/td>\s*<\/tr>/g)) headers[m[1]] = tierKey(decode(m[2]));
  const tiers = {};
  const unknownHeaders = new Set();
  for (const m of list.matchAll(/<tr class="tierCl_(\d+)"[^>]*>([\s\S]*?)<\/tr>/g)) {
    const tier = headers[m[1]];
    if (!tier && !unknownHeaders.has(m[1])) { unknownHeaders.add(m[1]); }
    const code = (m[2].match(/>\s*(DBL[^<\s]+)\s*</) || [])[1];
    if (tier && code) tiers[code.toUpperCase()] = tier;
  }

  const bonusHtml = html.slice(bonusStart, html.indexOf('</table>', bonusStart));
  const pct = (txt, label) => { const m = txt.match(new RegExp(label + '[^+]*\\+(\\d+(?:\\.\\d+)?)\\s*[％%]')); return m ? +m[1] : 0; };
  const bonus = {};
  const side = (h) => ({ dmg: pct(h, 'Inflicted Damage UP'), guard: pct(h, 'Damage Guard UP'), llBonus: /LEGENDS LIMITED-Exclusive Bonus/i.test(h) });
  for (const row of bonusHtml.matchAll(/<tr[^>]*>([\s\S]*?)<\/tr>/g)) {
    const cells = [...row[1].matchAll(/<td[^>]*>([\s\S]*?)<\/td>/g)].map((c) => c[1]);
    if (cells.length < 2) continue; // header row
    const tier = tierKey(decode(cells[0]));
    if (!tier) { warn(`unknown tier "${decode(cells[0])}" in the bonus table`); continue; }
    // one merged cell (colspan) = the same bonus before and after Zenkai Awakening
    bonus[tier] = { pre: side(cells[1]), post: side(cells[2] ?? cells[1]) };
  }

  const llStart = html.indexOf('LEGENDS LIMITED-Exclusive Bonus</h1>');
  const llBands = [];
  if (llStart >= 0) {
    const llHtml = html.slice(llStart, html.indexOf('</table>', llStart));
    for (const r of llHtml.matchAll(/<tr>\s*<td>([\s\S]*?)<\/td>\s*<td>([\s\S]*?)<\/td>\s*<\/tr>/g)) {
      const v = decode(r[2]).match(/\+(\d+(?:\.\d+)?)%/);
      if (v) llBands.push({ stars: decode(r[1]), value: +v[1] });
    }
  }
  if (unknownHeaders.size) warn(`tier groups ${[...unknownHeaders].join(', ')} have an unknown name and were skipped`);
  if (Object.keys(tiers).length < 50 || Object.keys(bonus).length < 5) { // looks wrong: keep previous data, but say so
    warn(`${url} looks like a tier list but could not be read (${Object.keys(tiers).length} cards, ${Object.keys(bonus).length} tiers). The page layout probably changed; previous tiers kept.`);
    return null;
  }
  return { source: 'Official Rating Match tier notice (via dblegends.net)', url, title, seasonStart: start, seasons, fetchedAt: new Date().toISOString(), bonus, llBands, tiers };
}

/** Write the tier-list cards that the character data doesn't contain yet (used by the daily workflow). */
async function reportUnknown(tiers) {
  try {
    const chars = JSON.parse(await fs.readFile(path.resolve('src/data/generated/characters.json'), 'utf8'));
    const known = new Set(chars.map((c) => String(c.card).toUpperCase()));
    const unknown = Object.keys(tiers || {}).filter((k) => !known.has(k));
    await fs.mkdir(path.resolve('.cache'), { recursive: true });
    await fs.writeFile(path.resolve('.cache/tier-unknown.txt'), unknown.join('\n'));
    if (unknown.length) console.log(`Tier list mentions ${unknown.length} character(s) not in the character data yet: ${unknown.join(', ')}`);
  } catch { /* no character data yet */ }
}

async function main() {
  let previous = null;
  try { previous = JSON.parse(await fs.readFile(OUT, 'utf8')); } catch { /* first run */ }
  const index = await get(`${BASE}/news`);
  const ids = index ? [...index.matchAll(/news\/(\d+)/g)].map((m) => +m[1]) : [];
  const newest = Math.max(...ids, previous?.newsId ?? 0);
  const floor = Math.max(previous?.newsId ?? 0, newest - SCAN);
  console.log(`Scanning news ${newest} → ${floor} for the Rating Match tier list…`);
  let found = null;
  for (let id = newest; id >= floor && !found; id--) {
    const html = await get(`${BASE}/news/${id}`);
    await sleep(150);
    if (!html || !/<title>[^<]*Rating Match Tier List/i.test(html)) continue;
    const parsed = parseTierPost(html, `${BASE}/news/${id}`);
    if (parsed) found = { ...parsed, newsId: id };
  }
  if (!found) {
    console.log(previous ? `No newer tier post; keeping ${previous.url}` : 'No tier post found (PvP mode will be unavailable).');
    await reportUnknown(previous?.tiers);
    return;
  }
  if (previous && previous.newsId === found.newsId && JSON.stringify(previous.tiers) === JSON.stringify(found.tiers)) {
    console.log(`Tier list unchanged (${found.url}).`);
    await reportUnknown(found.tiers);
    return;
  }
  await fs.writeFile(OUT, JSON.stringify(found, null, 1));
  const counts = Object.values(found.tiers).reduce((a, t) => ((a[t] = (a[t] || 0) + 1), a), {});
  console.log(`Saved tier list from ${found.url}: season from ${found.seasonStart}`, counts);
  await reportUnknown(found.tiers);
}

if (import.meta.url === `file://${process.argv[1]}`) main().catch((e) => { console.error('Tier ingestion failed, keeping previous data:', e.message); });
