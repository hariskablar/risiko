'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { COLORS, errorText, rpc, type GameState } from '@/lib/game';

type Props = { state: GameState; refresh: () => Promise<void>; live: boolean };

export default function Lobby({ state, refresh, live }: Props) {
  const router = useRouter();
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const me = state.players.find((p) => p.seat === state.me)!;
  const link = typeof window !== 'undefined' ? `${window.location.origin}/igra/${state.game.code}` : '';
  const turn = state.game.turnSeconds;

  async function act(key: string, fn: () => Promise<unknown>, reload = true) {
    setBusy(key);
    setError(null);
    try {
      await fn();
      if (reload) await refresh();
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(null);
    }
  }

  async function copy() {
    try {
      await navigator.clipboard.writeText(link);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      setError('Kopiranje nije uspjelo; označi link i kopiraj ručno.');
    }
  }

  const share = encodeURIComponent(`Igraj Strat sa mnom: ${link}`);

  return (
    <main className="home">
      <div className="card lobby">
        <div className="lobby-head">
          <a href="/" className="brand small">
            <span className="brand-mark" aria-hidden>⬢</span> Strat
          </a>
          <span className={`live ${live ? 'on' : ''}`} title={live ? 'Povezano uživo' : 'Povezujem…'} />
        </div>
        <h1>
          Igra <span className="mono">{state.game.code}</span>
        </h1>
        <p className="muted">
          Pošalji link prijateljima. Kad se skupi 2–6 igrača, domaćin pokreće igru.
          {turn > 0 && ` Vrijeme za potez: ${turn >= 3600 ? `${turn / 3600} h` : `${turn / 60} min`}.`}
        </p>

        <div className="share">
          <input readOnly value={link} onFocus={(e) => e.target.select()} />
          <button className="btn" onClick={copy}>
            {copied ? 'Kopirano ✓' : 'Kopiraj'}
          </button>
          <a className="btn" href={`https://wa.me/?text=${share}`} target="_blank" rel="noreferrer">
            WhatsApp
          </a>
          <a className="btn" href={`viber://forward?text=${share}`}>
            Viber
          </a>
        </div>

        <h2>Igrači ({state.players.length}/6)</h2>
        <ul className="lobby-players">
          {state.players.map((p) => (
            <li key={p.seat}>
              <i className="dot" style={{ background: COLORS[p.color].fill }} />
              <span>
                {p.name}
                {p.seat === state.me && <span className="muted"> (ti)</span>}
              </span>
              {p.host && <span className="tag">domaćin</span>}
            </li>
          ))}
        </ul>

        <h2>Tvoja boja</h2>
        <div className="swatches">
          {COLORS.map((c, i) => {
            const taken = state.players.some((p) => p.color === i && p.seat !== state.me);
            return (
              <button
                key={c.name}
                className={`swatch ${me.color === i ? 'on' : ''}`}
                style={{ background: c.fill }}
                title={taken ? `${c.name} (zauzeta)` : c.name}
                aria-label={c.name}
                disabled={taken || !!busy}
                onClick={() => act('color', () => rpc('game_set_color', { p_game: state.game.id, p_color: i }))}
              />
            );
          })}
        </div>

        <div className="actions">
          {me.host ? (
            <button
              className="btn primary"
              disabled={state.players.length < 2 || !!busy}
              aria-busy={busy === 'start'}
              onClick={() => act('start', () => rpc('game_start', { p_game: state.game.id }))}
            >
              {state.players.length < 2 ? 'Čeka se drugi igrač…' : 'Pokreni igru'}
            </button>
          ) : (
            <p className="muted">Čeka se da domaćin pokrene igru…</p>
          )}
          <button
            className="btn ghost"
            disabled={!!busy}
            onClick={() =>
              act('leave', async () => {
                await rpc('game_leave', { p_game: state.game.id });
                router.push('/');
              }, false)
            }
          >
            Izađi
          </button>
        </div>
        {error && <p className="error">{error}</p>}
      </div>
    </main>
  );
}
