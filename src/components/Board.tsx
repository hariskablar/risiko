'use client';

import { memo } from 'react';
import { MAP_HEIGHT, MAP_WIDTH, REGIONS, SEA_LINKS, TERRITORIES } from '@/lib/map';
import { COLORS, NEUTRAL, type Player } from '@/lib/game';

export type Mark = 'selected' | 'target' | 'dim' | 'from' | 'to' | undefined;

type Props = {
  owners: Map<number, { owner: number | null; armies: number }>;
  players: Player[];
  marks: Map<number, Mark>;
  lastAttack?: { from: number; to: number; won: boolean } | null;
  onPick?: (id: number) => void;
};

// Označene teritorije se crtaju zadnje, da im okvir ne prekrije susjed.
const ORDER: Record<string, number> = { dim: 0, undefined: 1, target: 2, from: 3, to: 3, selected: 4 };

function Board({ owners, players, marks, lastAttack, onPick }: Props) {
  const colorOf = (seat: number | null) => {
    if (seat === null) return NEUTRAL;
    const p = players.find((x) => x.seat === seat);
    return p ? COLORS[p.color].fill : NEUTRAL;
  };
  const sorted = [...TERRITORIES].sort((a, b) => ORDER[String(marks.get(a.id))] - ORDER[String(marks.get(b.id))]);

  return (
    <svg className="board" viewBox={`0 0 ${MAP_WIDTH} ${MAP_HEIGHT}`} role="img" aria-label="Mapa">
      <defs>
        <pattern id="waves" width="24" height="12" patternUnits="userSpaceOnUse">
          <path d="M0 6 Q6 2 12 6 T24 6" fill="none" stroke="rgba(255,255,255,.05)" strokeWidth="1.2" />
        </pattern>
        <marker id="arrow" viewBox="0 0 10 10" refX="7" refY="5" markerWidth="5" markerHeight="5" orient="auto-start-reverse">
          <path d="M0 0 L10 5 L0 10 z" fill="#fff" />
        </marker>
      </defs>
      <rect width={MAP_WIDTH} height={MAP_HEIGHT} fill="url(#waves)" />

      {SEA_LINKS.map(({ a, b, line: [x1, y1, x2, y2] }) => (
        <line key={`${a}-${b}`} x1={x1} y1={y1} x2={x2} y2={y2} className="sea-link" />
      ))}

      {/* boja kontinenta kao rub oko svake teritorije */}
      <g className="region-edges" aria-hidden>
        {TERRITORIES.map((t) => (
          <path key={t.id} d={t.d} fillRule="evenodd" stroke={REGIONS[t.region].tint} />
        ))}
      </g>

      {sorted.map((t) => {
        const o = owners.get(t.id);
        const mark = marks.get(t.id);
        const clickable = !!onPick && mark !== 'dim';
        return (
          <g
            key={t.id}
            className={`terr ${mark ?? ''} ${clickable ? 'clickable' : ''}`}
            onClick={clickable ? () => onPick!(t.id) : undefined}
            data-id={t.id}
          >
            <title>{`${t.name} (${REGIONS[t.region].name})${o ? ` — ${o.armies} armija` : ''}`}</title>
            <path d={t.d} fillRule="evenodd" fill={o ? colorOf(o.owner) : '#2a3442'} className="shape" />
          </g>
        );
      })}

      <g className="labels" aria-hidden>
        {TERRITORIES.map((t) => {
          const o = owners.get(t.id);
          return (
            <g key={t.id} className={marks.get(t.id) === 'dim' ? 'dim' : undefined}>
              {o && (
                <>
                  <circle cx={t.x} cy={t.y - 14} r={10} className="army-bg" />
                  <text x={t.x} y={t.y - 10} className="army">
                    {o.armies}
                  </text>
                </>
              )}
              <text x={t.x} y={t.y + 5} className="tname">
                {t.short}
              </text>
            </g>
          );
        })}
      </g>

      {lastAttack && (() => {
        const from = TERRITORIES[lastAttack.from];
        const to = TERRITORIES[lastAttack.to];
        let [x1, y1, x2, y2] = [from.x, from.y - 14, to.x, to.y - 14];
        let k = 0.28;
        // Aljaska – Kamčatka: preko ruba mape, strelica ide preko prolaza
        if (Math.abs(x2 - x1) > MAP_WIDTH / 2) {
          const sea = SEA_LINKS.find((s) => (s.a === from.id && s.b === to.id) || (s.b === from.id && s.a === to.id))!;
          [x1, y1, x2, y2] = sea.a === from.id ? sea.line : [sea.line[2], sea.line[3], sea.line[0], sea.line[1]];
          k = -0.6;
        }
        return (
          <line
            x1={x1 + (x2 - x1) * k}
            y1={y1 + (y2 - y1) * k}
            x2={x2 - (x2 - x1) * k}
            y2={y2 - (y2 - y1) * k}
            className={`attack-arrow ${lastAttack.won ? 'won' : ''}`}
            markerEnd="url(#arrow)"
          />
        );
      })()}
    </svg>
  );
}

export default memo(Board);
