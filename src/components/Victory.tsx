'use client';

import { useEffect, useRef } from 'react';

type P = {
  kind: 'rocket' | 'spark' | 'confetti';
  x: number;
  y: number;
  vx: number;
  vy: number;
  life: number;
  max: number;
  color: string;
  size: number;
  rot: number;
  vr: number;
};

const SPAWN_MS = 7000; // koliko dugo se ispaljuje vatromet
const GOLD = '#f2c94c';

/** Vatromet i konfete preko cijelog ekrana (canvas). */
function Fireworks({ color }: { color: string }) {
  const ref = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const canvas = ref.current!;
    const ctx = canvas.getContext('2d')!;
    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    let w = 0;
    let h = 0;
    const resize = () => {
      const dpr = Math.min(2, window.devicePixelRatio || 1);
      w = window.innerWidth;
      h = window.innerHeight;
      canvas.width = w * dpr;
      canvas.height = h * dpr;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    };
    resize();
    window.addEventListener('resize', resize);

    const palette = [color, color, GOLD, GOLD, '#ffffff', '#ffe9a8'];
    const pick = () => palette[Math.floor(Math.random() * palette.length)];
    const ps: P[] = [];
    const add = (p: Partial<P> & Pick<P, 'kind' | 'x' | 'y'>) =>
      ps.push({ vx: 0, vy: 0, life: 0, max: 80, color: pick(), size: 2, rot: 0, vr: 0, ...p });

    const confetti = (n: number, fromTop: boolean) => {
      for (let i = 0; i < n; i++) {
        add({
          kind: 'confetti',
          x: fromTop ? Math.random() * w : w / 2 + (Math.random() - 0.5) * 80,
          y: fromTop ? -20 - Math.random() * h * 0.5 : h * 0.45,
          vx: fromTop ? (Math.random() - 0.5) * 2 : (Math.random() - 0.5) * 16,
          vy: fromTop ? 2 + Math.random() * 3 : -6 - Math.random() * 10,
          max: 260 + Math.random() * 120,
          size: 6 + Math.random() * 6,
          rot: Math.random() * Math.PI,
          vr: (Math.random() - 0.5) * 0.3,
        });
      }
    };
    const rocket = () =>
      add({
        kind: 'rocket',
        x: w * (0.15 + Math.random() * 0.7),
        y: h + 10,
        vx: (Math.random() - 0.5) * 2,
        vy: -(h / 70 + Math.random() * 4),
        max: 200,
        size: 3,
      });
    const burst = (x: number, y: number) => {
      const c = pick();
      const n = 70 + Math.floor(Math.random() * 40);
      const speed = 3 + Math.random() * 3;
      for (let i = 0; i < n; i++) {
        const a = (i / n) * Math.PI * 2;
        const s = speed * (0.6 + Math.random() * 0.5);
        add({ kind: 'spark', x, y, vx: Math.cos(a) * s, vy: Math.sin(a) * s, max: 55 + Math.random() * 35, color: Math.random() < 0.8 ? c : '#fff', size: 2.2 });
      }
    };

    if (reduced) {
      confetti(80, true);
    } else {
      confetti(140, false); // prasak iz sredine
      confetti(120, true);
    }

    const t0 = performance.now();
    let nextRocket = t0 + 300;
    let raf = 0;
    const frame = (t: number) => {
      const spawning = t - t0 < SPAWN_MS && !reduced;
      if (spawning && t >= nextRocket) {
        rocket();
        if (Math.random() < 0.35) rocket();
        nextRocket = t + 350 + Math.random() * 500;
      }
      if (spawning && Math.random() < 0.25) confetti(2, true);

      ctx.clearRect(0, 0, w, h);
      ctx.globalCompositeOperation = 'lighter';
      for (let i = ps.length - 1; i >= 0; i--) {
        const p = ps[i];
        p.life++;
        if (p.kind === 'rocket') {
          p.x += p.vx;
          p.y += p.vy;
          p.vy += 0.12;
          // trag rakete
          add({ kind: 'spark', x: p.x, y: p.y, vx: (Math.random() - 0.5) * 0.6, vy: 1, max: 18, color: GOLD, size: 1.6 });
          if (p.vy >= -1 || p.y < h * 0.12) {
            burst(p.x, p.y);
            ps.splice(i, 1);
            continue;
          }
        } else if (p.kind === 'spark') {
          p.vx *= 0.97;
          p.vy = p.vy * 0.97 + 0.06;
          p.x += p.vx;
          p.y += p.vy;
        } else {
          p.vx *= 0.99;
          p.vy = Math.min(p.vy + 0.15, 3.5);
          p.x += p.vx + Math.sin((p.life + p.size * 10) / 12) * 0.8;
          p.y += p.vy;
          p.rot += p.vr;
        }
        if (p.life > p.max || p.y > h + 40) {
          ps.splice(i, 1);
          continue;
        }
        const fade = Math.max(0, 1 - p.life / p.max);
        if (p.kind === 'confetti') {
          ctx.globalCompositeOperation = 'source-over';
          ctx.save();
          ctx.translate(p.x, p.y);
          ctx.rotate(p.rot);
          ctx.scale(1, Math.cos(p.life / 6 + p.size)); // okretanje papirića
          ctx.globalAlpha = Math.min(1, fade * 3);
          ctx.fillStyle = p.color;
          ctx.fillRect(-p.size / 2, -p.size / 4, p.size, p.size / 2);
          ctx.restore();
          ctx.globalCompositeOperation = 'lighter';
        } else {
          ctx.globalAlpha = fade;
          ctx.fillStyle = p.color;
          ctx.beginPath();
          ctx.arc(p.x, p.y, p.size * (p.kind === 'rocket' ? 1 : 0.6 + fade * 0.6), 0, Math.PI * 2);
          ctx.fill();
        }
      }
      ctx.globalAlpha = 1;
      ctx.globalCompositeOperation = 'source-over';
      if (spawning || ps.length) raf = requestAnimationFrame(frame);
    };
    raf = requestAnimationFrame(frame);
    return () => {
      cancelAnimationFrame(raf);
      window.removeEventListener('resize', resize);
    };
  }, [color]);

  return <canvas ref={ref} className="victory-canvas" aria-hidden />;
}

type Props = {
  won: boolean; // da li sam ja pobjednik
  winnerName: string;
  color: string;
  detail: string; // npr. ispunjeni zadatak
  onClose: () => void;
};

export function Victory({ won, winnerName, color, detail, onClose }: Props) {
  useEffect(() => {
    const k = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', k);
    return () => window.removeEventListener('keydown', k);
  }, [onClose]);

  const title = won ? 'POBJEDA!' : 'KRAJ IGRE';
  return (
    <div className="victory" role="dialog" aria-label={title} style={{ ['--win' as string]: color }}>
      <Fireworks color={color} />
      <div className="victory-rays" aria-hidden />
      <div className="victory-content">
        <div className="victory-trophy" aria-hidden>
          {won ? '🏆' : '🎖️'}
        </div>
        <h1 className="victory-title">
          {[...title].map((ch, i) => (
            <span key={i} style={{ animationDelay: `${0.5 + i * 0.07}s` }}>
              {ch === ' ' ? ' ' : ch}
            </span>
          ))}
        </h1>
        <p className="victory-name">
          {won ? (
            'Osvojio si svijet!'
          ) : (
            <>
              Pobijedio je <b style={{ color }}>{winnerName}</b>
            </>
          )}
        </p>
        {detail && <p className="victory-detail">{detail}</p>}
        <div className="victory-actions">
          <button className="btn" onClick={onClose}>
            Pogledaj mapu
          </button>
          <a className="btn primary" href="/">
            Nova igra
          </a>
        </div>
      </div>
    </div>
  );
}
