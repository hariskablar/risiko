// Piše supabase/migrations/0002_map.sql, 0003, 0004 i supabase/setup.sql (0001 + 0002 + 0005 u jednom fajlu za SQL Editor)
// iz src/lib/map.ts. Pokreni poslije svake izmjene mape: node scripts/gen-map-sql.ts
import { readFileSync, writeFileSync } from 'node:fs';
import { REGIONS, TERRITORIES } from '../src/lib/map.ts';

const q = (s: string) => `'${s.replace(/'/g, "''")}'`;
const lines = [
  '-- 0002: mapa (generisano iz src/lib/map.ts skriptom scripts/gen-map-sql.ts, ne mijenjati ručno).',
  'delete from public.map_territories;',
  'delete from public.map_regions;',
  'insert into public.map_regions (id, name, bonus) values',
  REGIONS.map((r) => `  (${r.id}, ${q(r.name)}, ${r.bonus})`).join(',\n') + ';',
  'insert into public.map_territories (id, region, name, neighbors) values',
  TERRITORIES.map((t) => `  (${t.id}, ${t.region}, ${q(t.name)}, '{${t.neighbors.join(',')}}')`).join(',\n') + ';',
  '',
];
const map = lines.join('\n');
writeFileSync(new URL('../supabase/migrations/0002_map.sql', import.meta.url), map);
// Za bazu koja je već postavljena sa starom mapom: stare igre ne odgovaraju novim teritorijama, pa se brišu.
writeFileSync(
  new URL('../supabase/migrations/0003_world_map.sql', import.meta.url),
  [
    '-- 0003: prelazak postojeće baze na mapu svijeta (42 teritorije).',
    '-- Generisano skriptom scripts/gen-map-sql.ts. Pokreni u Supabase → SQL Editor samo na bazi koja već ima 0001 i 0002.',
    '-- PAŽNJA: briše sve postojeće igre, jer su napravljene na staroj mapi.',
    'begin;',
    'delete from public.games;',
    ...lines.slice(1),
    'commit;',
    '',
  ].join('\n'),
);
// Usklađivanje mape u bazi s src/lib/map.ts bez brisanja igara (npr. kad se promijene susjedi).
writeFileSync(
  new URL('../supabase/migrations/0004_sync_map.sql', import.meta.url),
  [
    '-- 0004: usklađuje oblasti i susjede u bazi sa src/lib/map.ts. NE briše igre; može se pokretati više puta.',
    '-- Generisano skriptom scripts/gen-map-sql.ts. Pokreni u Supabase → SQL Editor kad server javlja',
    '-- „Teritorije nisu susjedne.” za teritorije koje su na mapi susjedne.',
    'begin;',
    'insert into public.map_regions (id, name, bonus) values',
    REGIONS.map((r) => `  (${r.id}, ${q(r.name)}, ${r.bonus})`).join(',\n'),
    'on conflict (id) do update set name = excluded.name, bonus = excluded.bonus;',
    'insert into public.map_territories (id, region, name, neighbors) values',
    TERRITORIES.map((t) => `  (${t.id}, ${t.region}, ${q(t.name)}, '{${t.neighbors.join(',')}}')`).join(',\n'),
    'on conflict (id) do update set region = excluded.region, name = excluded.name, neighbors = excluded.neighbors;',
    'commit;',
    '',
  ].join('\n'),
);
const schema = readFileSync(new URL('../supabase/migrations/0001_strat.sql', import.meta.url), 'utf8');
const missions = readFileSync(new URL('../supabase/migrations/0005_missions.sql', import.meta.url), 'utf8');
writeFileSync(
  new URL('../supabase/setup.sql', import.meta.url),
  '-- Strat: cijela baza u jednom fajlu (0001 + 0002 + 0005). Zalijepi u Supabase → SQL Editor → Run.\n' +
    '-- Generisano skriptom scripts/gen-map-sql.ts.\n\n' + schema + '\n' + map + '\n' + missions,
);
console.log(`Mapa: ${REGIONS.length} oblasti, ${TERRITORIES.length} teritorija.`);
