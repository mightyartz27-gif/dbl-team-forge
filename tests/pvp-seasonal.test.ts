import { describe, expect, it } from 'vitest';
import characters from '../src/data/generated/characters.json';
import equipment from '../src/data/generated/equipment.json';
import tags from '../src/data/generated/tags.json';
import meta from '../src/data/generated/meta.json';
import pvp from '../src/data/generated/pvp.json';
import type { GameData, PvpData } from '../src/data/types';
import { Db } from '../src/engine/db';
import { generateTeams } from '../src/engine/generator';
import { activeTiers, DEFAULT_TIER_FILTER, tierBonusFor, tierKey } from '../src/engine/pvp';
import { computeSheet } from '../src/engine/stats';
import { newMember } from '../src/engine/zAbilities';

// Seasonal tiers (FESTIVAL) appear and disappear. Build three seasons from the real data:
// the current one as published, one with FESTIVAL removed entirely, and a broken one where
// a unit is listed in a tier that has no bonus row.
const real = pvp as unknown as PvpData;
const withoutFestival: PvpData = {
  ...real,
  bonus: Object.fromEntries(Object.entries(real.bonus).filter(([k]) => k !== 'festival')),
  tiers: Object.fromEntries(Object.entries(real.tiers).map(([c, t]) => [c, t === 'festival' ? 'featured' : t])) as PvpData['tiers'],
};
const tierWithoutBonus: PvpData = { ...withoutFestival, tiers: { ...withoutFestival.tiers, [Object.keys(withoutFestival.tiers)[0]]: 'festival' } };

const seasons: [string, PvpData][] = [['current season', real], ['season without FESTIVAL', withoutFestival], ['tier listed without a bonus row', tierWithoutBonus]];

describe('seasonal PvP tiers never break the logic', () => {
  for (const [label, season] of seasons) {
    it(label, () => {
      const db = new Db({ characters, equipment, tags, meta, pvp: season } as unknown as GameData);
      const pool = db.data.characters.map((c) => c.id);
      const allowed = new Set(DEFAULT_TIER_FILTER); // still contains 'festival', like a saved filter would
      const fighterPool = pool.filter((id) => allowed.has(tierKey(db, id) as never));
      const res = generateTeams(db, { locked: [], pool, fighterPool, priorities: ['balanced'], ruleset: 'rating' });
      expect(res.length).toBeGreaterThan(0);
      for (const id of pool) { const c = db.char(id); expect(() => tierBonusFor(db, newMember(id, c))).not.toThrow(); }
      const fes = Object.keys(season.tiers).filter((k) => season.tiers[k] === 'festival');
      console.log(label.padEnd(32), 'tiers shown:', activeTiers(season).join(','), '| FESTIVAL units:', fes.length, '| team found:', res[0].team.slots.slice(0, 3).map((m) => db.char(m!.charId).name).join(' / '));
      if (label === 'season without FESTIVAL') expect(activeTiers(season)).not.toContain('festival');
      if (label === 'tier listed without a bonus row') {
        const c = db.data.characters.find((x) => x.card.toUpperCase() === fes[0])!;
        const sheet = computeSheet({ slots: [newMember(c.id, c), null, null, null, null, null], leader: 0, ruleset: 'rating' }, db);
        expect(sheet.members[0]!.tier).toBeNull(); // no bonus, no crash
      }
    });
  }
});
