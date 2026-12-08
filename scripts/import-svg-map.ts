// Uvozi oblike teritorija iz assets/world-map.svg u src/lib/map-shapes.ts (putanje i tačke za natpise).
// Pokreni poslije izmjene SVG-a: node scripts/import-svg-map.ts
import { readFileSync, writeFileSync } from 'node:fs';

const svg = readFileSync(new URL('../assets/world-map.svg', import.meta.url), 'utf8');
const view = svg.match(/viewBox="0 0 (\d+) (\d+)"/);
if (!view) throw new Error('SVG nema viewBox');

const paths = [...svg.matchAll(/<path id="([^"]+)" class="territory"[^>]*? d="([^"]+)"/g)].map((m) => ({
  key: m[1],
  d: m[2].replace(/\s+/g, ' ').trim(),
}));
const labels = [...svg.matchAll(/<text class="label" x="([\d.]+)" y="([\d.]+)">([^<]+)<\/text>/g)];
const names = new Map([...svg.matchAll(/<path id="([^"]+)"[^>]*? data-name="([^"]+)"/g)].map((m) => [m[2], m[1]]));

const shapes: Record<string, { d: string; x: number; y: number }> = {};
for (const p of paths) shapes[p.key] = { d: p.d, x: 0, y: 0 };
for (const [, x, y, name] of labels) {
  const key = names.get(name);
  if (!key) throw new Error(`Natpis bez teritorije: ${name}`);
  shapes[key].x = Number(x);
  shapes[key].y = Number(y);
}

const out =
  '// Generisano iz assets/world-map.svg skriptom scripts/import-svg-map.ts, ne mijenjati ručno.\n' +
  `export const MAP_WIDTH = ${view[1]};\nexport const MAP_HEIGHT = ${view[2]};\n\n` +
  '// d = SVG putanja teritorije, x/y = tačka za broj armija i naziv.\n' +
  'export const SHAPES: Record<string, { d: string; x: number; y: number }> = {\n' +
  Object.entries(shapes)
    .map(([k, s]) => `  '${k}': { x: ${s.x}, y: ${s.y}, d: '${s.d}' },`)
    .join('\n') +
  '\n};\n';
writeFileSync(new URL('../src/lib/map-shapes.ts', import.meta.url), out);
console.log(`Oblici: ${paths.length} teritorija, ${labels.length} natpisa.`);
