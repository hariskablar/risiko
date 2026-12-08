'use client';

import { useEffect, useState } from 'react';
import { COLORS, NEUTRAL, territoryName, type Player } from '@/lib/game';
import { Battle } from './Battle';

const PIPS: Record<number, number[]> = { 1: [4], 2: [0, 8], 3: [0, 4, 8], 4: [0, 2, 6, 8], 5: [0, 2, 4, 6, 8], 6: [0, 2, 3, 5, 6, 8] };

export function Die({ value, kind, className = '' }: { value: number; kind: 'a' | 'd'; className?: string }) {
  return (
    <span className={`die ${kind} ${className}`} aria-label={String(value)}>
      {Array.from({ length: 9 }, (_, i) => (
        <i key={i} className={PIPS[value]?.includes(i) ? 'pip' : ''} />
      ))}
    </span>
  );
}

export type AttackResult = {
  id?: number;
  from: number;
  to: number;
  won: boolean;
  al: number;
  dl: number;
  rounds: number;
  last: { a: number[]; d: number[] };
};

export type Roll = {
  key: number;
  from: number;
  to: number;
  nA: number;
  nD: number;
  seat: number | null;
  defender: number | null;
  result: AttackResult | null;
};

const MIN_ROLL_MS = 3000; // kocke se vrte najmanje ovoliko
const SHOW_MS = 10000; // rezultat ostaje na ekranu
const GIVE_UP_MS = 20000; // ako rezultat nikad ne stigne

const rnd = () => 1 + Math.floor(Math.random() * 6);

export function DiceOverlay({ roll, players, onClose, onSettled }: { roll: Roll; players: Player[]; onClose: () => void; onSettled?: () => void }) {
  const [faces, setFaces] = useState(() => ({ a: Array.from({ length: roll.nA }, rnd), d: Array.from({ length: roll.nD }, rnd) }));
  const [minDone, setMinDone] = useState(false);
  const settled = minDone && roll.result !== null;

  const [started] = useState(() => Date.now());
  const [slow, setSlow] = useState(false);

  useEffect(() => {
    const t = setTimeout(() => setMinDone(true), MIN_ROLL_MS);
    return () => clearTimeout(t);
  }, []);

  // odustani samo ako rezultat nikako ne stiže
  useEffect(() => {
    if (settled) return;
    const g = setTimeout(onClose, GIVE_UP_MS);
    return () => clearTimeout(g);
  }, [settled, onClose]);

  // lica se mijenjaju sve sporije, kao kocka koja se smiruje
  useEffect(() => {
    if (settled) return;
    const nA = roll.result?.last.a.length ?? roll.nA;
    const nD = roll.result?.last.d.length ?? roll.nD;
    let t: ReturnType<typeof setTimeout>;
    const tick = () => {
      setFaces({ a: Array.from({ length: nA }, rnd), d: Array.from({ length: nD }, rnd) });
      const f = Math.min(1, (Date.now() - started) / MIN_ROLL_MS);
      setSlow(f > 0.6);
      t = setTimeout(tick, 80 + 340 * f * f);
    };
    t = setTimeout(tick, 80);
    return () => clearTimeout(t);
  }, [settled, roll.result, roll.nA, roll.nD, started]);

  useEffect(() => {
    if (!settled) return;
    onSettled?.();
    const t = setTimeout(onClose, SHOW_MS);
    return () => clearTimeout(t);
  }, [settled, onClose, onSettled]);

  useEffect(() => {
    const k = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', k);
    return () => window.removeEventListener('keydown', k);
  }, [onClose]);

  const r = roll.result;
  const a = settled ? [...r!.last.a].sort((x, y) => y - x) : faces.a;
  const d = settled ? [...r!.last.d].sort((x, y) => y - x) : faces.d;
  const pairs = Math.min(a.length, d.length);
  const outcome = (side: 'a' | 'd', i: number) => {
    if (!settled || i >= pairs) return settled ? 'idle' : slow ? 'tumbling slow' : 'tumbling';
    const aWins = a[i] > d[i];
    return (side === 'a') === aWins ? 'win' : 'lose';
  };

  const pl = (seat: number | null) => players.find((p) => p.seat === seat);
  const att = pl(roll.seat);
  const def = pl(roll.defender);
  const col = (p?: Player) => (p ? COLORS[p.color].fill : NEUTRAL);
  // gubici zadnjeg bacanja, za tenkove na bojnom polju
  const aLost = settled ? Array.from({ length: pairs }, (_, i) => a[i] > d[i]).filter((w) => !w).length : 0;

  return (
    <div className="dice-overlay" onClick={onClose} role="dialog" aria-live="polite" aria-label="Bacanje kocki">
      <div className={`dice-panel ${settled ? (r!.won ? 'won' : 'done') : ''}`} onClick={(e) => e.stopPropagation()}>
        <button type="button" className="dice-close" onClick={onClose} aria-label="Zatvori" title="Zatvori (Esc)">
          ×
        </button>
        <Battle
          nA={a.length}
          nD={d.length}
          aColor={col(att)}
          dColor={col(def)}
          result={settled ? { aLost, dLost: pairs - aLost, won: r!.won } : null}
        />
        <div className="dice-sides">
          <div className="side-col">
            <div className="side-name" style={{ color: col(att) }}>
              {att?.name ?? 'Napadač'}
            </div>
            <div className="side-terr">{territoryName(roll.from)}</div>
            <div className="dice-line">
              {a.map((v, i) => (
                <Die key={`${settled}-${i}`} value={v} kind="a" className={outcome('a', i)} />
              ))}
            </div>
            {settled && <div className="loss">{r!.al > 0 ? `−${r!.al}` : '0'}</div>}
          </div>
          <span className="vs big">⚔</span>
          <div className="side-col">
            <div className="side-name" style={{ color: col(def) }}>
              {def?.name ?? 'Neutralno'}
            </div>
            <div className="side-terr">{territoryName(roll.to)}</div>
            <div className="dice-line">
              {d.map((v, i) => (
                <Die key={`${settled}-${i}`} value={v} kind="d" className={outcome('d', i)} />
              ))}
            </div>
            {settled && <div className="loss">{r!.dl > 0 ? `−${r!.dl}` : '0'}</div>}
          </div>
        </div>
        <div className="dice-verdict">
          {!settled
            ? 'Bacanje…'
            : r!.won
              ? `Osvojeno: ${territoryName(roll.to)}!`
              : r!.al > r!.dl
                ? 'Branilac je odbio napad.'
                : r!.al < r!.dl
                  ? 'Napadač dobija bacanje.'
                  : 'Neriješeno — obje strane gube.'}
          {settled && r!.rounds > 1 && <small> · {r!.rounds} bacanja (prikazano zadnje)</small>}
        </div>
        {settled && (
          <div className="dice-footer">
            <div className="dice-timer" style={{ animationDuration: `${SHOW_MS}ms` }} />
            <button type="button" className="btn sm" onClick={onClose}>
              Zatvori
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
