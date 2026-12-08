'use client';

import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { configured, ensureSession } from '@/lib/supabase';
import { errorText, rpc } from '@/lib/game';
import { REGIONS } from '@/lib/map';
import Setup from './Setup';

type MyGame = { code: string; status: 'lobby' | 'playing' | 'finished'; players: number; myTurn: boolean; won: boolean };

const TURN_OPTIONS = [
  { value: 0, label: 'Bez ograničenja' },
  { value: 60, label: '1 minuta' },
  { value: 120, label: '2 minute' },
  { value: 300, label: '5 minuta' },
  { value: 86400, label: '24 sata (dopisno)' },
];

export const NAME_KEY = 'strat-name';

export function loadName(): string {
  try {
    return localStorage.getItem(NAME_KEY) ?? '';
  } catch {
    return '';
  }
}
export function saveName(name: string) {
  try {
    localStorage.setItem(NAME_KEY, name);
  } catch {
    // privatni prozor: ime se samo ne pamti
  }
}

export default function Home() {
  const router = useRouter();
  const [name, setName] = useState('');
  const [code, setCode] = useState('');
  const [turn, setTurn] = useState(120);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [games, setGames] = useState<MyGame[]>([]);

  useEffect(() => {
    setName(loadName());
    if (!configured) return;
    ensureSession()
      .then(() => rpc<MyGame[]>('my_games'))
      .then(setGames)
      .catch((e) => setError(errorText(e)));
  }, []);

  if (!configured) return <Setup />;

  async function create() {
    if (!name.trim()) return setError('Upiši ime.');
    setBusy('create');
    setError(null);
    try {
      saveName(name.trim());
      await ensureSession();
      const c = await rpc<string>('game_create', { p_name: name.trim(), p_turn_seconds: turn });
      router.push(`/igra/${c}`);
    } catch (e) {
      setError(errorText(e));
      setBusy(null);
    }
  }

  function join(e: React.FormEvent) {
    e.preventDefault();
    if (!name.trim()) return setError('Upiši ime.');
    const c = code.trim().toUpperCase();
    if (!/^[A-Z0-9]{5}$/.test(c)) return setError('Kod igre ima 5 znakova.');
    saveName(name.trim());
    setBusy('join');
    router.push(`/igra/${c}`);
  }

  return (
    <main className="home">
      <header className="home-hero">
        <div className="brand">
          <span className="brand-mark" aria-hidden>⬢</span> Strat
        </div>
        <h1>Osvoji svijet.</h1>
        <p>Strateška igra za 2–6 igrača. Napravi igru, pošalji link prijateljima i igrajte uživo ili dopisno.</p>
      </header>

      <section className="home-grid">
        <div className="card">
          <label className="field">
            <span>Tvoje ime</span>
            <input value={name} maxLength={20} onChange={(e) => setName(e.target.value)} placeholder="npr. Haris" />
          </label>

          <div className="split">
            <div>
              <h2>Nova igra</h2>
              <label className="field">
                <span>Vrijeme za potez</span>
                <select value={turn} onChange={(e) => setTurn(Number(e.target.value))}>
                  {TURN_OPTIONS.map((o) => (
                    <option key={o.value} value={o.value}>
                      {o.label}
                    </option>
                  ))}
                </select>
              </label>
              <button className="btn primary wide" onClick={create} aria-busy={busy === 'create'} disabled={!!busy}>
                Napravi igru
              </button>
            </div>
            <form onSubmit={join}>
              <h2>Uđi u igru</h2>
              <label className="field">
                <span>Kod igre</span>
                <input
                  value={code}
                  maxLength={5}
                  onChange={(e) => setCode(e.target.value.toUpperCase())}
                  placeholder="ABC23"
                  className="code-input"
                />
              </label>
              <button className="btn wide" type="submit" aria-busy={busy === 'join'} disabled={!!busy}>
                Uđi
              </button>
            </form>
          </div>
          {error && <p className="error">{error}</p>}
        </div>

        <div className="card">
          <h2>Moje igre</h2>
          {games.length === 0 ? (
            <p className="muted">Još nemaš igara na ovom uređaju.</p>
          ) : (
            <ul className="my-games">
              {games.map((g) => (
                <li key={g.code}>
                  <a href={`/igra/${g.code}`}>
                    <strong className="mono">{g.code}</strong>
                    <span className="muted">{g.players} igrača</span>
                    <span className={`tag ${g.myTurn ? 'hot' : ''}`}>
                      {g.status === 'lobby' ? 'Čeka igrače' : g.status === 'finished' ? (g.won ? 'Pobjeda' : 'Završena') : g.myTurn ? 'Ti si na potezu' : 'U toku'}
                    </span>
                  </a>
                </li>
              ))}
            </ul>
          )}
        </div>

        <div className="card rules">
          <h2>Pravila ukratko</h2>
          <ol>
            <li>
              <b>Pojačanja:</b> na početku poteza dobiješ broj teritorija / 3 (najmanje 3), plus bonus za svaki cijeli kontinent.
            </li>
            <li>
              <b>Napad:</b> sa teritorije s barem 2 armije napadaš susjednu. Bacaš do 3 kocke, branilac do 2; veće kocke se porede, kod
              izjednačenja pobjeđuje branilac. „Do kraja“ ponavlja napad dok ne osvojiš ili ne ostaneš s jednom armijom.
            </li>
            <li>
              <b>Premještanje:</b> na kraju poteza jednom premjesti armije između povezanih vlastitih teritorija.
            </li>
            <li>
              <b>Karte:</b> potez u kojem osvojiš bar jednu teritoriju donosi kartu. Tri ista znaka, tri različita ili džoker mijenjaš za
              armije (4, 6, 8, 10, 12, 15, pa +5). S 5 karata zamjena je obavezna.
            </li>
            <li>
              <b>Pobjeda:</b> na početku svako izvuče tajni zadatak (npr. osvoji dva kontinenta, 24 teritorije ili uništi drugu boju).
              Pobjeđuje prvi koji ispuni svoj zadatak na svom potezu, ili ko ostane jedini na mapi.
            </li>
          </ol>
          <div className="regions">
            {REGIONS.map((r) => (
              <span key={r.id} className="region-chip">
                <i style={{ background: r.tint }} /> {r.name} <b>+{r.bonus}</b>
              </span>
            ))}
          </div>
        </div>
      </section>
    </main>
  );
}
