'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { configured, ensureSession, supabase } from '@/lib/supabase';
import { errorText, rpc, type GameState } from '@/lib/game';
import { loadName, saveName } from './Home';
import Lobby from './Lobby';
import Play from './Play';
import Setup from './Setup';

// Ulaz u igru po kodu, učitavanje stanja i praćenje promjena (Supabase Realtime + rezervno osvježavanje).
export default function GameScreen({ code }: { code: string }) {
  const [gameId, setGameId] = useState<string | null>(null);
  const [state, setState] = useState<GameState | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [askName, setAskName] = useState(false);
  const [name, setName] = useState('');
  const [live, setLive] = useState(false);
  const version = useRef(-1);
  const loading = useRef(false);
  const again = useRef(false);

  const join = useCallback(
    async (n: string) => {
      setError(null);
      try {
        await ensureSession();
        const id = await rpc<string>('game_join', { p_code: code, p_name: n });
        setAskName(false);
        setGameId(id);
      } catch (e) {
        const msg = e instanceof Error ? e.message : '';
        if (msg.includes('name_required')) setAskName(true);
        else setError(errorText(e));
      }
    },
    [code],
  );

  useEffect(() => {
    if (!configured) return;
    const n = loadName();
    setName(n);
    void join(n);
  }, [join]);

  const refresh = useCallback(async () => {
    if (!gameId) return;
    if (loading.current) {
      again.current = true;
      return;
    }
    loading.current = true;
    try {
      do {
        again.current = false;
        const s = await rpc<GameState>('game_state', { p_game: gameId });
        if (s.game.version >= version.current) {
          version.current = s.game.version;
          setState(s);
        }
      } while (again.current);
    } catch (e) {
      setError(errorText(e));
    } finally {
      loading.current = false;
    }
  }, [gameId]);

  useEffect(() => {
    if (!gameId) return;
    void refresh();
    const sb = supabase();
    const channel = sb
      .channel(`game-${gameId}`)
      .on('postgres_changes', { event: 'UPDATE', schema: 'public', table: 'games', filter: `id=eq.${gameId}` }, (payload) => {
        const v = Number((payload.new as { version?: number }).version ?? 0);
        if (v > version.current) void refresh();
      })
      .subscribe((status) => setLive(status === 'SUBSCRIBED'));
    const onVisible = () => document.visibilityState === 'visible' && void refresh();
    document.addEventListener('visibilitychange', onVisible);
    window.addEventListener('focus', onVisible);
    // rezerva ako Realtime zakaže: rjeđe kad je veza živa
    const timer = setInterval(() => document.visibilityState === 'visible' && void refresh(), 12000);
    return () => {
      void sb.removeChannel(channel);
      document.removeEventListener('visibilitychange', onVisible);
      window.removeEventListener('focus', onVisible);
      clearInterval(timer);
    };
  }, [gameId, refresh]);

  if (!configured) return <Setup />;

  if (askName) {
    return (
      <main className="home">
        <form
          className="card narrow"
          onSubmit={(e) => {
            e.preventDefault();
            if (!name.trim()) return;
            saveName(name.trim());
            void join(name.trim());
          }}
        >
          <div className="brand small">
            <span className="brand-mark" aria-hidden>⬢</span> Strat
          </div>
          <h1>Igra {code}</h1>
          <p className="muted">Pozvan si u igru. Kako da te zovu ostali igrači?</p>
          <label className="field">
            <span>Tvoje ime</span>
            <input autoFocus value={name} maxLength={20} onChange={(e) => setName(e.target.value)} />
          </label>
          <button className="btn primary wide" type="submit">
            Uđi u igru
          </button>
          {error && <p className="error">{error}</p>}
        </form>
      </main>
    );
  }

  if (error && !state) {
    return (
      <main className="home">
        <div className="card narrow">
          <h1>Igra {code}</h1>
          <p className="error">{error}</p>
          <a className="btn" href="/">
            Na početnu
          </a>
        </div>
      </main>
    );
  }

  if (!state) {
    return (
      <main className="home">
        <div className="loading">
          <span className="spinner" /> Učitavam igru…
        </div>
      </main>
    );
  }

  return state.game.status === 'lobby' ? (
    <Lobby state={state} refresh={refresh} live={live} />
  ) : (
    <Play state={state} refresh={refresh} live={live} />
  );
}
