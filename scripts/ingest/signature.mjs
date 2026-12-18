// A small fingerprint of the two list pages on dblegends.net (all characters, all equipment).
// It changes when a character or equipment piece is added or removed, or when a character's
// Zenkai flag or tags change — exactly what an event or new banner does. Comparing it is cheap
// (2 requests), so the quick check can run every few hours without downloading every page.
import crypto from 'node:crypto';

export function listSignature(charactersHtml, equipmentHtml) {
  const chars = [...charactersHtml.matchAll(/<a href="character\/(\d+)"[^>]*?data-zenkai="(\d)"[^>]*?data-tags="([^"]*)"/g)]
    .map((m) => `${m[1]}:${m[2]}:${m[3].trim().split(/\s+/).sort().join(',')}`)
    .sort();
  const equips = [...new Set([...equipmentHtml.matchAll(/href="\/?equip\/(\d+)"/g)].map((m) => m[1]))].sort();
  const hash = crypto.createHash('sha256').update(chars.join('|') + '#' + equips.join('|')).digest('hex');
  return { hash, characters: chars.length, equipment: equips.length };
}
