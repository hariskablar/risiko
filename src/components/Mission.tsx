'use client';

import { useEffect, useState } from 'react';
import { MISSION_FALLBACK, missionProgress, missionText, type Player } from '@/lib/game';

type Owners = Map<number, { owner: number | null; armies: number }>;
type Mission = { id: number; effective: number };

const FLIP_MS = 1400; // koliko se karta miješa prije nego što se okrene

/** Izvlačenje zadatka na početku igre: karta se promiješa, pa okrene. */
export function MissionDraw({ mission, players, onClose }: { mission: Mission; players: Player[]; onClose: () => void }) {
  const [open, setOpen] = useState(false);
  useEffect(() => {
    const t = setTimeout(() => setOpen(true), FLIP_MS);
    return () => clearTimeout(t);
  }, []);
  useEffect(() => {
    if (!open) return;
    const k = (e: KeyboardEvent) => (e.key === 'Escape' || e.key === 'Enter') && onClose();
    window.addEventListener('keydown', k);
    return () => window.removeEventListener('keydown', k);
  }, [open, onClose]);

  return (
    <div className="mission-overlay" role="dialog" aria-label="Tajni zadatak">
      <div className="mission-stage">
        <h2>{open ? 'Tvoj tajni zadatak' : 'Izvlačiš zadatak…'}</h2>
        <div className={`mission-card ${open ? 'open' : 'shuffling'}`}>
          <div className="face back">
            <span>?</span>
            <small>Tajni zadatak</small>
          </div>
          <div className="face front">
            <div className="mission-icon" aria-hidden>
              🎯
            </div>
            <p>{missionText(mission.id, players)}</p>
            {mission.id >= 8 && <small>{MISSION_FALLBACK}</small>}
          </div>
        </div>
        <p className="muted small">Zadatak vidiš samo ti. Pobjeđuješ čim ga ispuniš na svom potezu.</p>
        <button className="btn primary" disabled={!open} onClick={onClose}>
          Zapamtio sam
        </button>
      </div>
    </div>
  );
}

/** Kartica u bočnom panelu: zadatak i napredak. */
export function MissionCard({ mission, me, owners, players }: { mission: Mission; me: number; owners: Owners; players: Player[] }) {
  const [hidden, setHidden] = useState(false);
  const steps = missionProgress(mission.effective, me, owners, players);
  const changed = mission.effective !== mission.id;
  return (
    <div className="card mission-side">
      <div className="card-title">
        🎯 Tajni zadatak
        <button className="link-btn" onClick={() => setHidden((h) => !h)}>
          {hidden ? 'Prikaži' : 'Sakrij'}
        </button>
      </div>
      {hidden ? (
        <p className="muted small">Zadatak je sakriven.</p>
      ) : (
        <>
          <p className={`mission-text ${changed ? 'struck' : ''}`}>{missionText(mission.id, players)}</p>
          {changed && <p className="mission-text">Meta je nestala. Novi zadatak: {missionText(mission.effective, players)}</p>}
          {steps.length > 0 && (
            <ul className="mission-steps">
              {steps.map((s) => (
                <li key={s.label} className={s.done ? 'done' : ''}>
                  {s.done ? '✓' : '○'} {s.label}
                </li>
              ))}
            </ul>
          )}
        </>
      )}
    </div>
  );
}
