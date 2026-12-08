// Mapa igre: svijet od 42 teritorije u 6 kontinenata (oblici iz assets/world-map.svg).
// Susjedstva su zadana ručno (BORDERS); prolazi preko mora se crtaju isprekidanom linijom (SEA_LINKS).
// Isti podaci idu u bazu: `node scripts/gen-map-sql.ts` piše supabase/migrations/0002_map.sql.

import { MAP_HEIGHT, MAP_WIDTH, SHAPES } from './map-shapes.ts';

export { MAP_HEIGHT, MAP_WIDTH };

export type Region = { id: number; key: string; name: string; bonus: number; tint: string };
export type Territory = {
  id: number;
  key: string; // id putanje u SVG-u
  region: number;
  name: string;
  short: string; // kraći naziv za mapu
  d: string; // SVG putanja
  x: number; // tačka za broj armija i naziv
  y: number;
  neighbors: number[];
};

export const REGIONS: Region[] = [
  { id: 0, key: 'na', name: 'Sjeverna Amerika', bonus: 5, tint: '#e7b85e' },
  { id: 1, key: 'sa', name: 'Južna Amerika', bonus: 2, tint: '#d97a67' },
  { id: 2, key: 'eu', name: 'Evropa', bonus: 5, tint: '#779dcc' },
  { id: 3, key: 'af', name: 'Afrika', bonus: 3, tint: '#d6b45d' },
  { id: 4, key: 'as', name: 'Azija', bonus: 7, tint: '#83b58b' },
  { id: 5, key: 'oc', name: 'Okeanija', bonus: 2, tint: '#a78bc8' },
];

// [ključ u SVG-u, oblast, naziv, kraći naziv za mapu]
const LIST: [string, string, string, string?][] = [
  ['alaska', 'na', 'Aljaska'],
  ['northwest-territory', 'na', 'Sjeverozapadna teritorija', 'Sjeverozapad'],
  ['greenland', 'na', 'Grenland'],
  ['alberta', 'na', 'Alberta'],
  ['ontario', 'na', 'Ontario'],
  ['quebec', 'na', 'Kvebek'],
  ['western-united-states', 'na', 'Zapadne SAD'],
  ['eastern-united-states', 'na', 'Istočne SAD'],
  ['central-america', 'na', 'Srednja Amerika', 'Sr. Amerika'],
  ['venezuela', 'sa', 'Venecuela'],
  ['peru', 'sa', 'Peru'],
  ['brazil', 'sa', 'Brazil'],
  ['argentina', 'sa', 'Argentina'],
  ['iceland', 'eu', 'Island'],
  ['great-britain', 'eu', 'Velika Britanija', 'V. Britanija'],
  ['scandinavia', 'eu', 'Skandinavija'],
  ['northern-europe', 'eu', 'Sjeverna Evropa', 'Sj. Evropa'],
  ['western-europe', 'eu', 'Zapadna Evropa', 'Zap. Evropa'],
  ['southern-europe', 'eu', 'Južna Evropa', 'J. Evropa'],
  ['ukraine', 'eu', 'Ukrajina'],
  ['north-africa', 'af', 'Sjeverna Afrika', 'Sj. Afrika'],
  ['egypt', 'af', 'Egipat'],
  ['east-africa', 'af', 'Istočna Afrika', 'I. Afrika'],
  ['congo', 'af', 'Kongo'],
  ['south-africa', 'af', 'Južna Afrika', 'J. Afrika'],
  ['madagascar', 'af', 'Madagaskar'],
  ['ural', 'as', 'Ural'],
  ['siberia', 'as', 'Sibir'],
  ['yakutsk', 'as', 'Jakutsk'],
  ['kamchatka', 'as', 'Kamčatka'],
  ['irkutsk', 'as', 'Irkutsk'],
  ['mongolia', 'as', 'Mongolija'],
  ['japan', 'as', 'Japan'],
  ['afghanistan', 'as', 'Afganistan'],
  ['middle-east', 'as', 'Bliski istok', 'Bl. istok'],
  ['india', 'as', 'Indija'],
  ['china', 'as', 'Kina'],
  ['siam', 'as', 'Sijam'],
  ['indonesia', 'oc', 'Indonezija'],
  ['new-guinea', 'oc', 'Nova Gvineja', 'N. Gvineja'],
  ['western-australia', 'oc', 'Zapadna Australija', 'Zap. Australija'],
  ['eastern-australia', 'oc', 'Istočna Australija', 'I. Australija'],
];

// Kopnene granice: teritorija → susjedi (dovoljno je navesti svaki par jednom).
const BORDERS: Record<string, string[]> = {
  alaska: ['northwest-territory', 'alberta'],
  'northwest-territory': ['alberta', 'ontario'],
  alberta: ['ontario', 'western-united-states'],
  ontario: ['quebec', 'western-united-states', 'eastern-united-states'],
  quebec: ['eastern-united-states'],
  'western-united-states': ['eastern-united-states', 'central-america'],
  'eastern-united-states': ['central-america'],
  'central-america': ['venezuela'],
  venezuela: ['peru', 'brazil'],
  peru: ['brazil', 'argentina'],
  brazil: ['argentina'],
  scandinavia: ['ukraine'],
  'northern-europe': ['scandinavia', 'ukraine', 'southern-europe', 'western-europe'],
  'great-britain': ['western-europe'],
  'western-europe': ['southern-europe', 'north-africa'],
  'southern-europe': ['ukraine', 'middle-east'],
  ukraine: ['ural', 'afghanistan', 'middle-east'],
  'north-africa': ['egypt', 'east-africa', 'congo'],
  egypt: ['east-africa', 'middle-east'],
  'east-africa': ['congo', 'south-africa', 'middle-east'],
  congo: ['south-africa'],
  ural: ['siberia', 'china', 'afghanistan'],
  siberia: ['yakutsk', 'irkutsk', 'mongolia', 'china'],
  yakutsk: ['kamchatka', 'irkutsk'],
  kamchatka: ['irkutsk'],
  irkutsk: ['mongolia'],
  mongolia: ['china'],
  afghanistan: ['china', 'india', 'middle-east'],
  'middle-east': ['india'],
  india: ['china', 'siam'],
  china: ['siam'],
  siam: ['indonesia'],
  indonesia: ['new-guinea'],
  'western-australia': ['eastern-australia'],
};

// Prolazi preko mora (Kamčatka ima i komad na lijevom rubu mape, uz Aljasku).
const SEA: [string, string][] = [
  ['alaska', 'kamchatka'],
  ['northwest-territory', 'greenland'],
  ['ontario', 'greenland'],
  ['quebec', 'greenland'],
  ['greenland', 'iceland'],
  ['brazil', 'north-africa'],
  ['iceland', 'great-britain'],
  ['iceland', 'scandinavia'],
  ['great-britain', 'scandinavia'],
  ['great-britain', 'northern-europe'],
  ['southern-europe', 'north-africa'],
  ['southern-europe', 'egypt'],
  ['east-africa', 'madagascar'],
  ['south-africa', 'madagascar'],
  ['kamchatka', 'japan'],
  ['mongolia', 'japan'],
  ['indonesia', 'western-australia'],
  ['new-guinea', 'western-australia'],
  ['new-guinea', 'eastern-australia'],
];

function build(): Territory[] {
  const index = new Map(LIST.map(([key], i) => [key, i]));
  const idOf = (key: string) => {
    const id = index.get(key);
    if (id === undefined) throw new Error(`Nepoznata teritorija ${key}`);
    return id;
  };
  const list: Territory[] = LIST.map(([key, region, name, short], id) => {
    const shape = SHAPES[key];
    if (!shape) throw new Error(`Teritorija ${key} nema oblik u SVG-u`);
    const r = REGIONS.find((x) => x.key === region);
    if (!r) throw new Error(`Nepoznata oblast ${region}`);
    return { id, key, region: r.id, name, short: short ?? name, d: shape.d, x: shape.x, y: shape.y, neighbors: [] };
  });
  if (list.length !== Object.keys(SHAPES).length) throw new Error('SVG i spisak teritorija se ne slažu');
  const link = (a: number, b: number) => {
    if (a === b) throw new Error(`Teritorija ${a} je sama sebi susjed`);
    if (!list[a].neighbors.includes(b)) list[a].neighbors.push(b);
    if (!list[b].neighbors.includes(a)) list[b].neighbors.push(a);
  };
  for (const [a, ns] of Object.entries(BORDERS)) for (const b of ns) link(idOf(a), idOf(b));
  for (const [a, b] of SEA) link(idOf(a), idOf(b));
  for (const t of list) t.neighbors.sort((x, y) => x - y);
  return list;
}

export const TERRITORIES: Territory[] = build();

// Linija prolaza ide između najbližih tačaka dviju obala (malo produžena da se vidi i preko uskog moreuza).
function seaLine(a: Territory, b: Territory): [number, number, number, number] {
  const pts = (t: Territory) => [...t.d.matchAll(/(-?[\d.]+),(-?[\d.]+)/g)].map((m) => [Number(m[1]), Number(m[2])]);
  const pb = pts(b);
  let best = [0, 0, 0, 0];
  let min = Infinity;
  for (const [x1, y1] of pts(a)) {
    for (const [x2, y2] of pb) {
      const d = (x1 - x2) ** 2 + (y1 - y2) ** 2;
      if (d < min) [min, best] = [d, [x1, y1, x2, y2]];
    }
  }
  const [x1, y1, x2, y2] = best;
  const len = Math.sqrt(min) || 1;
  const ext = Math.max(0, (16 - len) / 2);
  const [ux, uy] = len > 0.01 ? [(x2 - x1) / len, (y2 - y1) / len] : [1, 0];
  return [x1 - ux * ext, y1 - uy * ext, x2 + ux * ext, y2 + uy * ext];
}

const byKey = (key: string) => TERRITORIES.find((t) => t.key === key)!;
export const SEA_LINKS: { a: number; b: number; line: [number, number, number, number] }[] = SEA.map(([a, b]) => ({
  a: byKey(a).id,
  b: byKey(b).id,
  line: seaLine(byKey(a), byKey(b)),
}));

// Sve teritorije do kojih se može doći kroz vlastite teritorije (za premještanje).
export function reachable(from: number, owned: (id: number) => boolean): Set<number> {
  const seen = new Set<number>([from]);
  const queue = [from];
  while (queue.length) {
    const cur = queue.shift()!;
    for (const n of TERRITORIES[cur].neighbors) {
      if (!seen.has(n) && owned(n)) {
        seen.add(n);
        queue.push(n);
      }
    }
  }
  seen.delete(from);
  return seen;
}
