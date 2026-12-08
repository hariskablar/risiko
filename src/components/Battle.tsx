'use client';

import { useMemo, type CSSProperties } from 'react';
import { TANK_RATIO, useTankHref } from '@/lib/tank';

// Bojno polje iznad kocki: napadač lijevo (okrenut desno), branilac desno (okrenut lijevo).
const VW = 480;
const VH = 140;
const TW = 92; // širina tenka
const TH = TW * TANK_RATIO;
const STEP_Y = 34; // tenkovi stoje u koso postavljenoj koloni
const STEP_X = 24;
const SIDE = 18;
const MUZZLE_Y = 0.71; // visina cijevi na slici tenka
const CYCLE = 1.5; // s, jedan pucanj po tenku

type Pos = { x: number; y: number };

function layout(n: number, side: 'a' | 'd'): Pos[] {
  const top = (VH - (TH + (n - 1) * STEP_Y)) / 2;
  return Array.from({ length: n }, (_, i) => {
    const off = SIDE + (i % 2) * STEP_X;
    return { x: side === 'a' ? off : VW - off - TW, y: top + i * STEP_Y };
  });
}

type Props = {
  nA: number;
  nD: number;
  aColor: string;
  dColor: string;
  /** null dok se kocke vrte */
  result: { aLost: number; dLost: number; won: boolean } | null;
};

export function Battle({ nA, nD, aColor, dColor, result }: Props) {
  const A = layout(nA, 'a');
  const D = layout(nD, 'd');
  const fighting = result === null;
  const aHref = useTankHref(aColor);
  const dHref = useTankHref(dColor);

  // svaki tenk gađa jednog protivnika; male nasumične razlike da ne izgleda mehanički
  const shots = useMemo(() => {
    const out: { key: string; from: Pos; to: Pos; delay: number; face: 1 | -1 }[] = [];
    const jitter = () => (Math.random() - 0.5) * 14;
    A.forEach((p, i) => {
      const t = D[i % D.length];
      out.push({
        key: `a${i}`,
        from: { x: p.x + TW * 0.99, y: p.y + TH * MUZZLE_Y },
        to: { x: t.x + TW * 0.45 + jitter(), y: t.y + TH * 0.55 + jitter() / 2 },
        delay: i * 0.42 + Math.random() * 0.15,
        face: 1,
      });
    });
    D.forEach((p, i) => {
      const t = A[i % A.length];
      out.push({
        key: `d${i}`,
        from: { x: p.x + TW * 0.01, y: p.y + TH * MUZZLE_Y },
        to: { x: t.x + TW * 0.55 + jitter(), y: t.y + TH * 0.55 + jitter() / 2 },
        delay: 0.75 + i * 0.42 + Math.random() * 0.15,
        face: -1,
      });
    });
    return out;
    // raspored zavisi samo od broja tenkova
  }, [nA, nD]);

  // gubici zadnjeg bacanja: gore stoje oni koji su ostali, izgorjeli su zadnji u koloni
  const deadA = (i: number) => !!result && i >= nA - result.aLost;
  const deadD = (i: number) => !!result && (result.won || i >= nD - result.dLost);

  const tank = (p: Pos, i: number, side: 'a' | 'd', dead: boolean) => {
    const delay = shots.find((s) => s.key === `${side}${i}`)!.delay;
    return (
      <g
        key={`${side}${i}`}
        className={`btank ${side} ${dead ? 'dead' : ''} ${result?.won && side === 'a' ? 'advance' : ''}`}
        style={{ '--d': `${delay}s`, '--cyc': `${CYCLE}s`, '--i': i } as CSSProperties}
      >
        <g className="recoil">
          <image
            href={side === 'a' ? aHref : dHref}
            x={p.x}
            y={p.y}
            width={TW}
            height={TH}
            transform={side === 'a' ? `translate(${2 * p.x + TW} 0) scale(-1 1)` : undefined}
          />
        </g>
        {dead && (
          <g className="wreck" transform={`translate(${p.x + TW / 2} ${p.y + TH * 0.45})`}>
            <circle r={26} className="blast" />
            <circle r={14} className="blast core" />
            {[0, 1, 2].map((k) => (
              <circle key={k} r={7} cx={(k - 1) * 9} className="smoke" style={{ animationDelay: `${0.5 + k * 0.45}s` }} />
            ))}
          </g>
        )}
      </g>
    );
  };

  return (
    <svg className={`battle ${fighting ? 'fighting' : 'over'}`} viewBox={`0 0 ${VW} ${VH}`} aria-hidden>
      <defs>
        <radialGradient id="b-fire">
          <stop offset="0" stopColor="#fff6c8" />
          <stop offset=".35" stopColor="#ffcf4a" />
          <stop offset=".7" stopColor="#ff6a1a" stopOpacity=".85" />
          <stop offset="1" stopColor="#c0260f" stopOpacity="0" />
        </radialGradient>
        <linearGradient id="b-ground" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#1c2a1f" stopOpacity="0" />
          <stop offset="1" stopColor="#2a3a26" stopOpacity=".55" />
        </linearGradient>
      </defs>
      <rect width={VW} height={VH} rx={12} fill="url(#b-ground)" />
      <g className="field">
        {A.map((p, i) => tank(p, i, 'a', deadA(i)))}
        {D.map((p, i) => tank(p, i, 'd', deadD(i)))}
        {fighting &&
          shots.map((s) => (
            <g
              key={s.key}
              className="shot"
              style={
                {
                  '--d': `${s.delay}s`,
                  '--cyc': `${CYCLE}s`,
                  '--dx': `${s.to.x - s.from.x}px`,
                  '--dy': `${s.to.y - s.from.y}px`,
                } as CSSProperties
              }
            >
              <g transform={`translate(${s.from.x} ${s.from.y}) scale(${s.face} 1)`}>
                <polygon className="flash" points="0,0 6,-5 9,-2 16,0 9,2 6,5" />
              </g>
              <circle className="shell" cx={s.from.x} cy={s.from.y} r={2.2} />
              <circle className="hit" cx={s.to.x} cy={s.to.y} r={13} />
            </g>
          ))}
      </g>
    </svg>
  );
}
