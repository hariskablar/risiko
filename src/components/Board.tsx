'use client';

import { memo, useCallback, useEffect, useRef } from 'react';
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

const MAX_ZOOM = 6;

// tenkići uz broj armija: 1 (do 4), 2 (5–9) ili 3 (10+)
const TANK_W = 17;
const TANK_H = 10.5;
const TANK_STEP = 12.5; // pomak svakog sljedećeg tenka
const tanksFor = (armies: number) => (armies >= 10 ? 3 : armies >= 5 ? 2 : 1);

function ArmyBadge({ x, y, armies, color }: { x: number; y: number; armies: number; color: string }) {
  const n = tanksFor(armies);
  const tanksW = TANK_W + (n - 1) * TANK_STEP;
  const textW = String(armies).length * 6.6;
  const w = 5 + tanksW + 3 + textW + 6;
  const left = x - w / 2;
  return (
    <g className="army-badge">
      <rect x={left} y={y - 10} width={w} height={20} rx={10} className="army-bg" />
      {Array.from({ length: n }, (_, i) => (
        <use key={i} href="#tank" x={left + 5 + i * TANK_STEP} y={y - TANK_H / 2 - 0.5} width={TANK_W} height={TANK_H} fill={color} />
      ))}
      <text x={left + 5 + tanksW + 3 + textW / 2} y={y + 4} className="army">
        {armies}
      </text>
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

function Board({ owners, players, marks, lastAttack, onPick }: Props) {
  const { svgRef, zoomBy, reset } = usePanZoom();
  const colorOf = (seat: number | null) => {
    if (seat === null) return NEUTRAL;
    const p = players.find((x) => x.seat === seat);
    return p ? COLORS[p.color].fill : NEUTRAL;
  };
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
          <symbol id="tank" viewBox="0 0 26 16">
            <rect x="1" y="10" width="24" height="5.5" rx="2.75" fill="#141c26" />
            <g fill="#c9d2dc">
              <circle cx="5" cy="12.75" r="1.3" />
              <circle cx="10.3" cy="12.75" r="1.3" />
              <circle cx="15.6" cy="12.75" r="1.3" />
              <circle cx="21" cy="12.75" r="1.3" />
            </g>
            <g stroke="rgba(0,0,0,.55)" strokeWidth="0.8">
              <rect x="3" y="7" width="20" height="4" rx="1.2" />
              <rect x="16" y="4.1" width="9.5" height="2" rx="1" />
              <rect x="7.5" y="2.5" width="10" height="5.5" rx="2.2" />
            </g>
          </symbol>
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
      </svg>
    </div>
  );
}

export default memo(Board);
