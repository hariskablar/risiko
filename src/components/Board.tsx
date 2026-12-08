'use client';

import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { MAP_HEIGHT, MAP_WIDTH, REGIONS, SEA_LINKS, TERRITORIES } from '@/lib/map';
import { COLORS, NEUTRAL, type Player } from '@/lib/game';
import { TANK_RATIO, useTankHref } from '@/lib/tank';

export type Mark = 'selected' | 'target' | 'dim' | 'from' | 'to' | undefined;

type Props = {
  owners: Map<number, { owner: number | null; armies: number }>;
  players: Player[];
  marks: Map<number, Mark>;
  lastAttack?: { from: number; to: number; won: boolean } | null;
  onPick?: (id: number) => void;
  convoys?: Convoy[];
  onConvoyDone?: (key: string) => void;
};

/** Armije koje prelaze s teritorije na teritoriju (tenkovi voze jedan za drugim). */
export type Convoy = { key: string; from: number; to: number; n: number; color: string };

// Označene teritorije se crtaju zadnje, da im okvir ne prekrije susjed.
const ORDER: Record<string, number> = { dim: 0, undefined: 1, target: 2, from: 3, to: 3, selected: 4 };

const MAX_ZOOM = 6;

// tenkovi uz broj armija: po jedan za svaku armiju, najviše 4
const TANK_W = 17;
const TANK_H = TANK_W * TANK_RATIO;
const TANK_STEP = 9; // pomak svakog sljedećeg tenka (preklapaju se)
export const MAX_TANKS = 4;

function ArmyBadge({ x, y, armies, color }: { x: number; y: number; armies: number; color: string }) {
  const n = Math.min(armies, MAX_TANKS);
  const tanksW = TANK_W + (n - 1) * TANK_STEP;
  const textW = String(armies).length * 6.6;
  const w = 4 + tanksW + 3 + textW + 6;
  const left = x - w / 2;
  const href = useTankHref(color);
  return (
    <g className="army-badge">
      <rect x={left} y={y - 10} width={w} height={20} rx={10} className="army-bg" />
      {/* zadnji tenk se crta prvi, prednji (lijevi) preko njega */}
      {Array.from({ length: n }, (_, k) => n - 1 - k).map((i) => (
        <image key={i} href={href} x={left + 4 + i * TANK_STEP} y={y - TANK_H / 2 + 0.5} width={TANK_W} height={TANK_H} />
      ))}
      <text x={left + 4 + tanksW + 3 + textW / 2} y={y + 4} className="army">
        {armies}
      </text>
    </g>
  );
}

const CONVOY_W = 24; // tenk u pokretu je malo veći
const CONVOY_DUR = 1300;
const CONVOY_GAP = 420; // razmak polazaka

/** Kolona tenkova od jedne do druge teritorije; javlja koliko je armija krenulo i stiglo. */
function ConvoyRun({ c, onProgress }: { c: Convoy; onProgress: (key: string, sent: number, arrived: number) => void }) {
  const refs = useRef<(SVGGElement | null)[]>([]);
  const k = Math.min(c.n, MAX_TANKS);
  const from = TERRITORIES[c.from];
  const to = TERRITORIES[c.to];
  let [x1, y1, x2, y2] = [from.x, from.y - 14, to.x, to.y - 14];
  // Aljaska – Kamčatka: preko ruba mape
  const wrap = Math.abs(x2 - x1) > MAP_WIDTH / 2;
  if (wrap) x2 += x2 > x1 ? -MAP_WIDTH : MAP_WIDTH;
  const right = x2 > x1;

  useEffect(() => {
    // armije se dijele na tenkove (npr. 7 armija = 4 tenka: 2+2+2+1)
    const share = Array.from({ length: k }, (_, i) => Math.floor(c.n / k) + (i < c.n % k ? 1 : 0));
    let sent = 0;
    let arrived = 0;
    let alive = true;
    const timers: ReturnType<typeof setTimeout>[] = [];
    const tx = (x: number, y: number) => ({ transform: `translate(${x}px, ${y}px)` });
    const frames: Keyframe[] = [];
    if (wrap) {
      const edge = right ? MAP_WIDTH : 0;
      const t = (edge - x1) / (x2 - x1);
      const ye = y1 + (y2 - y1) * t;
      const back = right ? -MAP_WIDTH : MAP_WIDTH;
      frames.push({ ...tx(x1, y1), offset: 0 }, { ...tx(edge + (right ? 20 : -20), ye), offset: t }, { ...tx(edge + back - (right ? 20 : -20), ye), offset: t }, { ...tx(x2 + back, y2), offset: 1 });
    } else frames.push(tx(x1, y1), tx(x2, y2));
    const anims = refs.current.map((el, i) => {
      if (!el) return null;
      const a = el.animate(frames, { duration: CONVOY_DUR, delay: i * CONVOY_GAP, easing: 'cubic-bezier(.45,0,.35,1)', fill: 'both' });
      timers.push(
        setTimeout(() => {
          sent += share[i];
          onProgress(c.key, sent, arrived);
        }, i * CONVOY_GAP),
      );
      a.finished
        .then(() => {
          if (!alive) return;
          arrived += share[i];
          onProgress(c.key, sent, arrived);
        })
        .catch(() => undefined);
      return a;
    });
    return () => {
      alive = false;
      timers.forEach(clearTimeout);
      anims.forEach((a) => a?.cancel());
    };
    // kolona se pokreće jednom po ključu
  }, [c.key]);

  const href = useTankHref(c.color);
  const h = CONVOY_W * TANK_RATIO;
  return (
    <g className="convoy" aria-hidden>
      {Array.from({ length: k }, (_, i) => (
        <g key={i} ref={(el) => void (refs.current[i] = el)} style={{ transform: `translate(${x1}px, ${y1}px)` }}>
          <g className="convoy-tank" style={{ animationDelay: `${-i * 90}ms` }}>
            <ellipse cx={0} cy={h * 0.32} rx={CONVOY_W * 0.42} ry={h * 0.16} className="convoy-dust" />
            <image href={href} x={-CONVOY_W / 2} y={-h / 2} width={CONVOY_W} height={h} transform={right ? 'scale(-1,1)' : undefined} />
          </g>
        </g>
      ))}
    </g>
  );
}

const DRAG_PX = 5; // pomak nakon kojeg klik postaje povlačenje

type View = { x: number; y: number; w: number };

function clampView(v: View): View {
  const w = Math.min(MAP_WIDTH, Math.max(MAP_WIDTH / MAX_ZOOM, v.w));
  const h = (w * MAP_HEIGHT) / MAP_WIDTH;
  return { w, x: Math.min(MAP_WIDTH - w, Math.max(0, v.x)), y: Math.min(MAP_HEIGHT - h, Math.max(0, v.y)) };
}

/** Pomjeranje (povlačenje) i zumiranje (točkić, dva prsta, dugmad) mape preko viewBox-a. */
function usePanZoom() {
  const svgRef = useRef<SVGSVGElement>(null);
  const view = useRef<View>({ x: 0, y: 0, w: MAP_WIDTH });
  const anim = useRef(0);

  const apply = useCallback((v: View) => {
    view.current = clampView(v);
    const { x, y, w } = view.current;
    const svg = svgRef.current;
    if (!svg) return;
    svg.setAttribute('viewBox', `${x} ${y} ${w} ${(w * MAP_HEIGHT) / MAP_WIDTH}`);
    svg.classList.toggle('zoomed', w < MAP_WIDTH - 0.5);
  }, []);

  // ekranska tačka -> koordinate mape
  const toMap = useCallback((cx: number, cy: number) => {
    const r = svgRef.current!.getBoundingClientRect();
    const { x, y, w } = view.current;
    return { x: x + ((cx - r.left) / r.width) * w, y: y + ((cy - r.top) / r.height) * ((w * MAP_HEIGHT) / MAP_WIDTH) };
  }, []);

  const zoomAt = useCallback(
    (factor: number, px: number, py: number) => {
      const { x, y, w } = view.current;
      const nw = Math.min(MAP_WIDTH, Math.max(MAP_WIDTH / MAX_ZOOM, w / factor));
      const k = nw / w;
      apply({ w: nw, x: px - (px - x) * k, y: py - (py - y) * k });
    },
    [apply],
  );

  // glatki prelaz za dugmad
  const animateTo = useCallback(
    (target: View) => {
      cancelAnimationFrame(anim.current);
      const from = { ...view.current };
      const to = clampView(target);
      const t0 = performance.now();
      const step = (t: number) => {
        const p = Math.min(1, (t - t0) / 220);
        const e = 1 - (1 - p) ** 3;
        apply({ x: from.x + (to.x - from.x) * e, y: from.y + (to.y - from.y) * e, w: from.w + (to.w - from.w) * e });
        if (p < 1) anim.current = requestAnimationFrame(step);
      };
      anim.current = requestAnimationFrame(step);
    },
    [apply],
  );

  const zoomBy = useCallback(
    (factor: number) => {
      const { x, y, w } = view.current;
      const h = (w * MAP_HEIGHT) / MAP_WIDTH;
      const nw = w / factor;
      const nh = (nw * MAP_HEIGHT) / MAP_WIDTH;
      animateTo({ w: nw, x: x + (w - nw) / 2, y: y + (h - nh) / 2 });
    },
    [animateTo],
  );
  const reset = useCallback(() => animateTo({ x: 0, y: 0, w: MAP_WIDTH }), [animateTo]);

  useEffect(() => {
    const svg = svgRef.current;
    if (!svg) return;
    const pts = new Map<number, { x: number; y: number }>();
    let start: { x: number; y: number } | null = null;
    let dragging = false;
    let suppressClick = false;
    let pinch: { dist: number } | null = null;

    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      cancelAnimationFrame(anim.current);
      const p = toMap(e.clientX, e.clientY);
      // ctrl + točkić = pinch na touchpadu (male vrijednosti)
      const delta = (e.deltaMode === 1 ? e.deltaY * 16 : e.deltaY) * (e.ctrlKey ? 8 : 1);
      zoomAt(Math.exp(-delta * 0.0015), p.x, p.y);
    };
    const onDown = (e: PointerEvent) => {
      if (e.pointerType === 'mouse') {
        if (e.button !== 0) return;
        pts.clear(); // pointerup izvan mape se ne vidi; miš je uvijek jedan
      }
      cancelAnimationFrame(anim.current);
      pts.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (pts.size === 1) {
        start = { x: e.clientX, y: e.clientY };
        dragging = false;
        suppressClick = false;
      } else if (pts.size === 2) {
        const [a, b] = [...pts.values()];
        pinch = { dist: Math.hypot(a.x - b.x, a.y - b.y) };
        dragging = true;
        suppressClick = true;
      }
    };
    const onMove = (e: PointerEvent) => {
      const prev = pts.get(e.pointerId);
      if (!prev) return;
      const cur = { x: e.clientX, y: e.clientY };
      pts.set(e.pointerId, cur);
      const r = svg.getBoundingClientRect();
      const scale = view.current.w / r.width; // map jedinica po pikselu
      if (pts.size >= 2 && pinch) {
        const [a, b] = [...pts.values()];
        const dist = Math.hypot(a.x - b.x, a.y - b.y);
        const mid = toMap((a.x + b.x) / 2, (a.y + b.y) / 2);
        // pomak sredine prati pomjerenu tačku
        const { x, y } = view.current;
        apply({ ...view.current, x: x - ((cur.x - prev.x) / 2) * scale, y: y - ((cur.y - prev.y) / 2) * scale });
        if (pinch.dist > 0) zoomAt(dist / pinch.dist, mid.x, mid.y);
        pinch.dist = dist;
        return;
      }
      if (!dragging && start && Math.hypot(cur.x - start.x, cur.y - start.y) > DRAG_PX) {
        dragging = true;
        suppressClick = true;
        svg.setPointerCapture(e.pointerId);
        svg.classList.add('dragging');
      }
      if (dragging) {
        const { x, y } = view.current;
        apply({ ...view.current, x: x - (cur.x - prev.x) * scale, y: y - (cur.y - prev.y) * scale });
      }
    };
    const onUp = (e: PointerEvent) => {
      pts.delete(e.pointerId);
      if (pts.size < 2) pinch = null;
      if (pts.size === 0) {
        dragging = false;
        start = null;
        svg.classList.remove('dragging');
      }
    };
    // klik nakon povlačenja ne bira teritoriju
    const onClick = (e: MouseEvent) => {
      if (suppressClick) {
        e.stopPropagation();
        e.preventDefault();
        suppressClick = false;
      }
    };

    svg.addEventListener('wheel', onWheel, { passive: false });
    svg.addEventListener('pointerdown', onDown);
    svg.addEventListener('pointermove', onMove);
    svg.addEventListener('pointerup', onUp);
    svg.addEventListener('pointercancel', onUp);
    svg.addEventListener('click', onClick, true);
    return () => {
      svg.removeEventListener('wheel', onWheel);
      svg.removeEventListener('pointerdown', onDown);
      svg.removeEventListener('pointermove', onMove);
      svg.removeEventListener('pointerup', onUp);
      svg.removeEventListener('pointercancel', onUp);
      svg.removeEventListener('click', onClick, true);
      cancelAnimationFrame(anim.current);
    };
  }, [apply, toMap, zoomAt]);

  return { svgRef, zoomBy, reset };
}

function Board({ owners: real, players, marks, lastAttack, onPick, convoys = [], onConvoyDone }: Props) {
  const { svgRef, zoomBy, reset } = usePanZoom();
  const colorOf = (seat: number | null) => {
    if (seat === null) return NEUTRAL;
    const p = players.find((x) => x.seat === seat);
    return p ? COLORS[p.color].fill : NEUTRAL;
  };
  // dok kolona vozi, izvor još drži armije koje nisu krenule, a cilj dobija samo one koje su stigle
  const [progress, setProgress] = useState<Record<string, { sent: number; arrived: number }>>({});
  const onProgress = useCallback(
    (key: string, sent: number, arrived: number) => {
      setProgress((p) => ({ ...p, [key]: { sent, arrived } }));
      const c = convoyRef.current.find((x) => x.key === key);
      if (c && arrived >= c.n) onConvoyDone?.(key);
    },
    [onConvoyDone],
  );
  const convoyRef = useRef(convoys);
  convoyRef.current = convoys;
  const owners = useMemo(() => {
    if (!convoys.length) return real;
    const m = new Map(real);
    for (const c of convoys) {
      const p = progress[c.key] ?? { sent: 0, arrived: 0 };
      const a = m.get(c.from);
      const b = m.get(c.to);
      if (a) m.set(c.from, { ...a, armies: a.armies + c.n - p.sent });
      if (b) m.set(c.to, { ...b, armies: b.armies - (c.n - p.arrived) });
    }
    return m;
  }, [real, convoys, progress]);

  const sorted = [...TERRITORIES].sort((a, b) => ORDER[String(marks.get(a.id))] - ORDER[String(marks.get(b.id))]);

  return (
    <div className="board-view">
      <div className="zoom-controls">
        <button type="button" onClick={() => zoomBy(1.6)} title="Zumiraj" aria-label="Zumiraj">
          +
        </button>
        <button type="button" onClick={() => zoomBy(1 / 1.6)} title="Odzumiraj" aria-label="Odzumiraj">
          −
        </button>
        <button type="button" onClick={reset} title="Cijela mapa" aria-label="Cijela mapa">
          ⤢
        </button>
      </div>
      <svg ref={svgRef} className="board" viewBox={`0 0 ${MAP_WIDTH} ${MAP_HEIGHT}`} role="img" aria-label="Mapa">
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
                {o && o.armies > 0 && (
                  <ArmyBadge x={t.x} y={t.y - 14} armies={o.armies} color={colorOf(o.owner)} />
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
        {convoys.map((c) => (
          <ConvoyRun key={c.key} c={c} onProgress={onProgress} />
        ))}
      </svg>
    </div>
  );
}

export default memo(Board);
