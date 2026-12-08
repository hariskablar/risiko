'use client';

import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { REGIONS, TERRITORIES, reachable } from '@/lib/map';
import {
  CARD_SYMBOLS,
  COLORS,
  NEUTRAL,
  missionText,
  PHASE_NAMES,
  errorText,
  eventText,
  rpc,
  territoryName,
  validSet,
  type GameState,
} from '@/lib/game';
import Board, { type Convoy, type Mark } from './Board';
import { Die, DiceOverlay, type AttackResult, type Roll } from './Dice';
import { MissionCard, MissionDraw } from './Mission';
import { Victory } from './Victory';

type Props = { state: GameState; refresh: () => Promise<void>; live: boolean };

const STEPS: { key: 'reinforce' | 'attack' | 'fortify'; label: string }[] = [
  { key: 'reinforce', label: 'Pojačanja' },
  { key: 'attack', label: 'Napad' },
  { key: 'fortify', label: 'Premještanje' },
];

function useClock(state: GameState) {
  const offset = useRef(0);
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    offset.current = new Date(state.game.now).getTime() - Date.now();
  }, [state.game.now]);
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, []);
  if (!state.game.turnSeconds || !state.game.turnStarted || state.game.status !== 'playing') return null;
  const end = new Date(state.game.turnStarted).getTime() + state.game.turnSeconds * 1000;
  return Math.round((end - (now + offset.current)) / 1000);
}

function formatLeft(s: number) {
  const v = Math.max(0, s);
  if (v >= 3600) return `${Math.floor(v / 3600)} h ${Math.floor((v % 3600) / 60)} min`;
  return `${Math.floor(v / 60)}:${String(v % 60).padStart(2, '0')}`;
}

export default function Play({ state, refresh, live }: Props) {
  const g = state.game;
  const me = state.players.find((p) => p.seat === state.me)!;
  const current = state.players.find((p) => p.seat === g.currentSeat);
  const myTurn = g.status === 'playing' && g.currentSeat === state.me;
  const phase = myTurn ? g.phase : null;

  const owners = useMemo(
    () => new Map(state.territories.map(([id, owner, armies]) => [id, { owner, armies }])),
    [state.territories],
  );
  const mine = useCallback((id: number) => owners.get(id)?.owner === state.me, [owners, state.me]);

  const [sel, setSel] = useState<number | null>(null);
  const [target, setTarget] = useState<number | null>(null);
  const [amount, setAmount] = useState<number>(0); // 0 = sve
  const [dice, setDice] = useState(3);
  const [blitz, setBlitz] = useState(true);
  const [moveCount, setMoveCount] = useState(0);
  const [fortCount, setFortCount] = useState(1);
  const [picked, setPicked] = useState<string[]>([]);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [hint, setHint] = useState<string | null>(null);
  const [confirmQuit, setConfirmQuit] = useState(false);
  const [roll, setRoll] = useState<Roll | null>(null);
  // dok se kocke vrte, mapa pokazuje stanje prije napada
  const [frozen, setFrozen] = useState<typeof owners | null>(null);
  const prevOwners = useRef(owners);
  useEffect(() => {
    prevOwners.current = owners;
  }, [owners]);
  const [drawMission, setDrawMission] = useState(false);
  const missionKey = `strat-mission-${g.id}`;
  useEffect(() => {
    if (g.status === 'playing' && state.mission && me.alive && !localStorage.getItem(missionKey)) setDrawMission(true);
  }, [g.status, state.mission, me.alive, missionKey]);
  const closeMission = useCallback(() => {
    localStorage.setItem(missionKey, '1');
    setDrawMission(false);
  }, [missionKey]);
  const closeRoll = useCallback(() => (setRoll(null), setFrozen(null)), []);

  // kolone tenkova koje se voze po mapi
  const [convoys, setConvoys] = useState<Convoy[]>([]);
  const colorOfSeat = useCallback(
    (seat: number | null) => {
      const p = state.players.find((x) => x.seat === seat);
      return p ? COLORS[p.color].fill : NEUTRAL;
    },
    [state.players],
  );
  const addConvoy = useCallback((c: Convoy) => {
    if (c.n > 0) setConvoys((cs) => [...cs.filter((x) => x.key !== c.key), c]);
  }, []);
  const endConvoy = useCallback((key: string) => setConvoys((cs) => cs.filter((x) => x.key !== key)), []);

  // kad padnu kocke osvajanja, armije napadača uđu u osvojenu teritoriju
  const rollRef = useRef(roll);
  rollRef.current = roll;
  const unfreeze = useCallback(() => {
    setFrozen(null);
    const r = rollRef.current;
    if (r?.result?.won) addConvoy({ key: `c${r.result.id ?? r.key}`, from: r.from, to: r.to, n: r.result.last.a.length, color: colorOfSeat(r.seat) });
  }, [addConvoy, colorOfSeat]);

  // novi potez ili faza: poništi izbor
  useEffect(() => {
    setSel(null);
    setTarget(null);
    setHint(null);
  }, [g.turn, g.phase]);
  useEffect(() => {
    setPicked((p) => p.filter((id) => state.cards.some((c) => c.id === id)));
  }, [state.cards]);
  useEffect(() => {
    if (g.pending) setMoveCount(g.pending.max);
  }, [g.pending]);

  const left = useClock(state);
  const timeoutFor = useRef(-1);
  useEffect(() => {
    if (left === null || left > -2 || timeoutFor.current === g.turn) return;
    timeoutFor.current = g.turn;
    rpc<boolean>('game_timeout', { p_game: g.id })
      .then(() => refresh())
      .catch(() => undefined);
  }, [left, g.turn, g.id, refresh]);

  const act = useCallback(
    async (key: string, fn: () => Promise<unknown>) => {
      setBusy(key);
      setError(null);
      try {
        await fn();
        await refresh();
      } catch (e) {
        setError(errorText(e));
        await refresh();
      } finally {
        setBusy(null);
      }
    },
    [refresh],
  );

  const reach = useMemo(() => (phase === 'fortify' && sel !== null ? reachable(sel, mine) : new Set<number>()), [phase, sel, mine]);

  const onPick = useCallback(
    (id: number) => {
      if (busy) return;
      setError(null);
      setHint(null);
      const o = owners.get(id)!;
      if (!myTurn) {
        setSel(sel === id ? null : id);
        return;
      }
      if (phase === 'reinforce') {
        if (!mine(id)) return setHint('Pojačanja se postavljaju na tvoje teritorije.');
        if (me.cards >= 5) return setError('Imaš 5 ili više karata: prvo zamijeni tri karte.');
        const n = amount === 0 ? g.reinforcements : Math.min(amount, g.reinforcements);
        void act('place', () => rpc('game_place', { p_game: g.id, p_territory: id, p_count: n }));
        return;
      }
      if (phase === 'attack') {
        if (mine(id)) {
          if (o.armies < 2) {
            setSel(null);
            return setHint(`${territoryName(id)} ima samo jednu armiju; za napad trebaju najmanje 2.`);
          }
          setSel(sel === id ? null : id);
          return;
        }
        if (sel === null) return setHint('Prvo izaberi svoju teritoriju s koje napadaš.');
        if (!TERRITORIES[sel].neighbors.includes(id)) return setHint(`${territoryName(id)} nije susjed teritorije ${territoryName(sel)}.`);
        const from = sel;
        const fromArmies = owners.get(from)!.armies;
        setFrozen(owners);
        setRoll({
          key: Date.now(),
          from,
          to: id,
          nA: Math.max(1, Math.min(blitz ? 3 : dice, fromArmies - 1)),
          nD: Math.max(1, Math.min(2, o.armies)),
          seat: state.me,
          defender: o.owner,
          result: null,
        });
        void act('attack', async () => {
          try {
            await rpc('game_attack', { p_game: g.id, p_from: from, p_to: id, p_dice: dice, p_blitz: blitz });
          } catch (e) {
            setRoll(null);
            setFrozen(null);
            throw e;
          }
        });
        return;
      }
      if (phase === 'fortify') {
        if (sel !== null && reach.has(id)) {
          setTarget(id);
          setFortCount(owners.get(sel)!.armies - 1);
          return;
        }
        if (!mine(id)) return setHint('Premještati se može samo između tvojih teritorija.');
        if (o.armies < 2) return setHint(`${territoryName(id)} ima samo jednu armiju.`);
        setSel(id);
        setTarget(null);
      }
    },
    [busy, owners, myTurn, phase, mine, me.cards, amount, g.reinforcements, g.id, act, sel, dice, blitz, reach, state.me],
  );

  // zadnji napad u ovom potezu (strelica na mapi i kocke)
  const lastAttack = useMemo(() => {
    for (const e of state.events) {
      if (e.kind === 'turn') break;
      if (e.kind === 'attack') {
        const d = e.data as AttackResult & { def: number | null };
        return { ...d, seat: e.seat, id: e.id };
      }
    }
    return null;
  }, [state.events]);

  useEffect(() => {
    if (phase !== 'attack' || !lastAttack || lastAttack.seat !== state.me) return;
    if (lastAttack.won) {
      const to = owners.get(lastAttack.to);
      const from = owners.get(lastAttack.from);
      if (to && to.armies >= 2 && TERRITORIES[lastAttack.to].neighbors.some((n) => !mine(n))) setSel(lastAttack.to);
      else if (from && from.armies >= 2) setSel(lastAttack.from);
      else setSel(null);
    } else if ((owners.get(lastAttack.from)?.armies ?? 0) < 2) setSel(null);
    // samo kad stigne novi napad (namjerno bez ostalih zavisnosti)
  }, [lastAttack?.id, phase]);
  // animacija kocki: novi napad (moj ili tuđi) ide na sredinu ekrana
  const seenAttack = useRef(lastAttack?.id);
  // layout efekat: novo stanje mape se ne iscrta prije nego što se zamrzne
  useLayoutEffect(() => {
    if (!lastAttack || lastAttack.id === seenAttack.current) return;
    seenAttack.current = lastAttack.id;
    const mineWaiting = roll && roll.result === null && roll.from === lastAttack.from && roll.to === lastAttack.to;
    if (!mineWaiting) setFrozen(prevOwners.current);
    setRoll(
      mineWaiting
        ? { ...roll, result: lastAttack }
        : {
            key: lastAttack.id,
            from: lastAttack.from,
            to: lastAttack.to,
            nA: lastAttack.last.a.length,
            nD: lastAttack.last.d.length,
            seat: lastAttack.seat,
            defender: lastAttack.def,
            result: lastAttack,
          },
    );
  }, [lastAttack, roll]);

  // premještanje na kraju poteza (moje ili tuđe): tenkovi voze jedan za drugim
  const lastFortify = useMemo(() => state.events.find((e) => e.kind === 'fortify'), [state.events]);
  const seenFortify = useRef(lastFortify?.id);
  useLayoutEffect(() => {
    if (!lastFortify || lastFortify.id === seenFortify.current) return;
    seenFortify.current = lastFortify.id;
    const d = lastFortify.data as { from: number; to: number; n: number };
    addConvoy({ key: `f${lastFortify.id}`, from: d.from, to: d.to, n: d.n, color: colorOfSeat(lastFortify.seat) });
  }, [lastFortify, addConvoy, colorOfSeat]);

  // dodatne armije poslije osvajanja (faza "move")
  const pendingRef = useRef<{ from: number; to: number; armies: number } | null>(null);
  useLayoutEffect(() => {
    const p = g.pending;
    if (p) {
      const cur = pendingRef.current;
      if (!cur || cur.from !== p.from || cur.to !== p.to) pendingRef.current = { from: p.from, to: p.to, armies: owners.get(p.to)?.armies ?? 0 };
      return;
    }
    const prev = pendingRef.current;
    pendingRef.current = null;
    if (!prev) return;
    const n = (owners.get(prev.to)?.armies ?? 0) - prev.armies;
    addConvoy({ key: `m${prev.from}-${prev.to}-${g.turn}-${Date.now()}`, from: prev.from, to: prev.to, n, color: colorOfSeat(g.currentSeat) });
  }, [g.pending, owners, g.turn, g.currentSeat, addConvoy, colorOfSeat]);

  // poslije osvajanja ostaje izabrana nova teritorija ako može dalje napadati (efekt iznad)

  const marks = useMemo(() => {
    const m = new Map<number, Mark>();
    if (g.status !== 'playing') return m;
    if (phase === 'reinforce') {
      for (const [id] of owners) if (!mine(id)) m.set(id, 'dim');
    } else if (phase === 'attack' && sel !== null) {
      m.set(sel, 'selected');
      for (const n of TERRITORIES[sel].neighbors) if (!mine(n)) m.set(n, 'target');
    } else if (phase === 'move' && g.pending) {
      m.set(g.pending.from, 'from');
      m.set(g.pending.to, 'to');
    } else if (phase === 'fortify') {
      for (const [id] of owners) if (!mine(id)) m.set(id, 'dim');
      if (sel !== null) {
        m.set(sel, 'selected');
        for (const r of reach) m.set(r, r === target ? 'to' : 'target');
      }
    } else if (sel !== null) {
      m.set(sel, 'selected');
    }
    return m;
  }, [g.status, g.pending, phase, owners, mine, sel, reach, target]);

  const shown = frozen ?? owners;
  // dok se kocke vrte, desni panel ne otkriva rezultat
  const rolling = frozen !== null && roll !== null;
  const hiddenEvent = rolling ? roll.result?.id : undefined;
  const selectedCards = state.cards.filter((c) => picked.includes(c.id));
  const canTrade = myTurn && (phase === 'reinforce' || (phase === 'attack' && state.cards.length >= 5));
  const info = sel !== null ? { t: TERRITORIES[sel], o: owners.get(sel)! } : null;
  const ownerOf = (seat: number | null) => state.players.find((p) => p.seat === seat);
  const winner = g.status === 'finished' ? ownerOf(g.winnerSeat) : undefined;
  const wonByMission = g.status === 'finished' && state.events.some((e) => e.kind === 'won' && e.data.mission != null);

  // ekran pobjede: jednom po igri na ovom uređaju, tek kad padnu kocke odlučujućeg napada
  const [victory, setVictory] = useState(false);
  const victoryKey = `strat-victory-${g.id}`;
  useEffect(() => {
    if (g.status !== 'finished' || !winner || frozen || victory || localStorage.getItem(victoryKey)) return;
    const t = setTimeout(
      () => {
        setRoll(null);
        setVictory(true);
      },
      roll ? 1500 : 300,
    );
    return () => clearTimeout(t);
  }, [g.status, winner, frozen, victory, roll, victoryKey]);
  const closeVictory = useCallback(() => {
    localStorage.setItem(victoryKey, '1');
    setVictory(false);
  }, [victoryKey]);

  let instruction: string;
  if (g.status === 'finished') instruction = winner ? (wonByMission ? `${winner.name} je ispunio tajni zadatak.` : `${winner.name} je osvojio svijet.`) : 'Igra je završena.';
  else if (!me.alive) instruction = 'Ispao si iz igre. Možeš pratiti do kraja.';
  else if (!myTurn) instruction = `Na potezu je ${current?.name ?? '…'}. Klikni teritoriju za detalje.`;
  else if (phase === 'reinforce')
    instruction = me.cards >= 5 ? 'Imaš 5+ karata: zamijeni tri karte, pa rasporedi armije.' : `Klikni svoju teritoriju da postaviš armije. Preostalo: ${g.reinforcements}.`;
  else if (phase === 'attack')
    instruction = sel === null ? 'Izaberi svoju teritoriju (2+ armije), pa susjednu protivničku.' : `Napad iz ${territoryName(sel)}: klikni označenu protivničku teritoriju.`;
  else if (phase === 'move') instruction = 'Osvojio si teritoriju! Koliko armija prelazi?';
  else instruction = sel === null ? 'Izaberi teritoriju s koje premještaš (ili završi potez).' : target === null ? 'Izaberi označenu teritoriju na koju premještaš.' : 'Koliko armija premještaš?';

  return (
    <div className="play">
      {roll && <DiceOverlay key={roll.key} roll={roll} players={state.players} onClose={closeRoll} onSettled={unfreeze} />}
      {victory && winner && (
        <Victory
          won={winner.seat === state.me}
          winnerName={winner.name}
          color={COLORS[winner.color].fill}
          detail={
            wonByMission && winner.mission != null
              ? `Ispunjen tajni zadatak: ${missionText(winner.mission, state.players)}`
              : winner.seat === state.me
                ? 'Ostao si jedini na mapi.'
                : 'Ostao je jedini na mapi.'
          }
          onClose={closeVictory}
        />
      )}
      {drawMission && state.mission && <MissionDraw mission={state.mission} players={state.players} onClose={closeMission} />}
      <header className="topbar">
        <a href="/" className="brand small">
          <span className="brand-mark" aria-hidden>⬢</span> Strat
        </a>
        <span className="mono code">{g.code}</span>
        <span className={`live ${live ? 'on' : ''}`} title={live ? 'Povezano uživo' : 'Povezujem…'} />
        <div className="turn-pill" style={{ borderColor: current ? COLORS[current.color].fill : NEUTRAL }}>
          {g.status === 'finished' ? (
            <>Kraj igre</>
          ) : (
            <>
              <i className="dot" style={{ background: current ? COLORS[current.color].fill : NEUTRAL }} />
              {myTurn ? 'Ti si na potezu' : current?.name}
              {g.phase && <span className="muted"> · {PHASE_NAMES[g.phase]}</span>}
            </>
          )}
        </div>
        {left !== null && <span className={`timer ${left < 15 ? 'low' : ''}`}>⏱ {formatLeft(left)}</span>}
        <div className="spacer" />
        {g.status === 'playing' && me.alive && (
          confirmQuit ? (
            <span className="confirm">
              Predaješ se?
              <button className="btn danger sm" onClick={() => act('quit', () => rpc('game_leave', { p_game: g.id }))}>
                Da
              </button>
              <button className="btn sm" onClick={() => setConfirmQuit(false)}>
                Ne
              </button>
            </span>
          ) : (
            <button className="btn ghost sm" onClick={() => setConfirmQuit(true)}>
              Predaj se
            </button>
          )
        )}
      </header>

      <div className="play-body">
        <section className="board-wrap">
          <Board
            owners={shown}
            players={state.players}
            marks={marks}
            lastAttack={frozen && roll ? { from: roll.from, to: roll.to, won: false } : lastAttack}
            onPick={onPick}
            convoys={convoys}
            onConvoyDone={endConvoy}
          />
          <div className="legend">
            {REGIONS.map((r) => {
              const all = TERRITORIES.filter((t) => t.region === r.id);
              const holder = all.every((t) => shown.get(t.id)?.owner === shown.get(all[0].id)?.owner) ? ownerOf(shown.get(all[0].id)?.owner ?? null) : undefined;
              return (
                <span key={r.id} className="region-chip">
                  <i style={{ background: r.tint }} /> {r.name} <b>+{r.bonus}</b>
                  {holder && <i className="dot" title={`Drži: ${holder.name}`} style={{ background: COLORS[holder.color].fill }} />}
                </span>
              );
            })}
          </div>
        </section>

        <aside className="side">
          {winner && (
            <div className="card winner" style={{ borderColor: COLORS[winner.color].fill }}>
              <div className="trophy">🏆</div>
              <h2>{winner.seat === state.me ? 'Pobijedio si!' : `Pobjednik: ${winner.name}`}</h2>
              {wonByMission && winner.mission != null && <p className="muted">Ispunjen zadatak: {missionText(winner.mission, state.players)}</p>}
              <ul className="all-missions">
                {state.players
                  .filter((p) => p.mission != null)
                  .map((p) => (
                    <li key={p.seat}>
                      <i className="dot" style={{ background: COLORS[p.color].fill }} />
                      <span>
                        <b>{p.name}</b>: {missionText(p.mission!, state.players)}
                      </span>
                    </li>
                  ))}
              </ul>
              <a className="btn primary" href="/">
                Nova igra
              </a>
            </div>
          )}

          {g.status === 'playing' && me.alive && state.mission && (
            <MissionCard mission={state.mission} me={state.me} owners={shown} players={state.players} />
          )}

          <div className="card turn-card">
            {myTurn && (
              <ol className="steps">
                {STEPS.map((s) => {
                  const order = ['reinforce', 'attack', 'fortify'];
                  const cur = phase === 'move' ? 1 : order.indexOf(phase ?? '');
                  const idx = order.indexOf(s.key);
                  return (
                    <li key={s.key} className={idx === cur ? 'on' : idx < cur ? 'done' : ''}>
                      {s.label}
                    </li>
                  );
                })}
              </ol>
            )}
            <p className="instruction">{instruction}</p>
            {hint && <p className="hint">{hint}</p>}

            {phase === 'reinforce' && (
              <div className="controls">
                <div className="big-number">
                  {g.reinforcements}
                  <small>armija za postaviti</small>
                </div>
                <div className="seg" role="group" aria-label="Koliko po kliku">
                  {[1, 3, 5, 0].map((n) => (
                    <button key={n} className={amount === n ? 'on' : ''} onClick={() => setAmount(n)}>
                      {n === 0 ? 'Sve' : `+${n}`}
                    </button>
                  ))}
                </div>
              </div>
            )}

            {phase === 'attack' && (
              <div className="controls">
                <div className="row">
                  <span className="label">Kocke</span>
                  <div className="seg">
                    {[1, 2, 3].map((n) => (
                      <button key={n} className={dice === n && !blitz ? 'on' : ''} onClick={() => (setDice(n), setBlitz(false))}>
                        {n}
                      </button>
                    ))}
                    <button className={blitz ? 'on' : ''} onClick={() => setBlitz(true)} title="Napadaj dok ne osvojiš ili ne ostaneš s jednom armijom">
                      Do kraja
                    </button>
                  </div>
                </div>
                <div className="row">
                  <button className="btn" disabled={!!busy} onClick={() => act('end-attack', () => rpc('game_end_attack', { p_game: g.id }))}>
                    Premještanje →
                  </button>
                  <button className="btn ghost" disabled={!!busy} onClick={() => act('end', () => rpc('game_end_turn', { p_game: g.id }))}>
                    Završi potez
                  </button>
                </div>
              </div>
            )}

            {phase === 'move' && g.pending && (
              <div className="controls">
                <p>
                  {territoryName(g.pending.from)} → {territoryName(g.pending.to)}
                </p>
                <div className="row">
                  <input
                    type="range"
                    min={g.pending.min}
                    max={g.pending.max}
                    value={moveCount}
                    onChange={(e) => setMoveCount(Number(e.target.value))}
                  />
                  <span className="big-inline">{moveCount}</span>
                </div>
                <button className="btn primary wide" aria-busy={busy === 'move'} disabled={!!busy} onClick={() => act('move', () => rpc('game_move', { p_game: g.id, p_count: moveCount }))}>
                  Premjesti {moveCount}
                </button>
              </div>
            )}

            {phase === 'fortify' && (
              <div className="controls">
                {sel !== null && target !== null && (
                  <>
                    <p>
                      {territoryName(sel)} → {territoryName(target)}
                    </p>
                    <div className="row">
                      <input
                        type="range"
                        min={1}
                        max={owners.get(sel)!.armies - 1}
                        value={fortCount}
                        onChange={(e) => setFortCount(Number(e.target.value))}
                      />
                      <span className="big-inline">{fortCount}</span>
                    </div>
                    <button
                      className="btn primary wide"
                      disabled={!!busy}
                      aria-busy={busy === 'fortify'}
                      onClick={() => act('fortify', () => rpc('game_fortify', { p_game: g.id, p_from: sel, p_to: target, p_count: fortCount }))}
                    >
                      Premjesti i završi potez
                    </button>
                  </>
                )}
                <button className="btn ghost wide" disabled={!!busy} onClick={() => act('end', () => rpc('game_end_turn', { p_game: g.id }))}>
                  Završi potez bez premještanja
                </button>
              </div>
            )}

            {info && !myTurn && (
              <div className="info">
                <b>{info.t.name}</b> · {REGIONS[info.t.region].name}
                <br />
                {ownerOf(info.o.owner)?.name ?? 'Neutralno'} · {info.o.armies} armija
              </div>
            )}
            {error && <p className="error">{error}</p>}
          </div>

          {rolling ? (
            <div className="card dice-card">
              <div className="card-title">
                {ownerOf(roll.seat)?.name}: {territoryName(roll.from)} → {territoryName(roll.to)}
              </div>
              <p className="muted small">Kocke se bacaju…</p>
            </div>
          ) : lastAttack && (
            <div className="card dice-card">
              <div className="card-title">
                {ownerOf(lastAttack.seat)?.name}: {territoryName(lastAttack.from)} → {territoryName(lastAttack.to)}
              </div>
              <div className="dice-row">
                <div>{lastAttack.last.a.map((v, i) => <Die key={i} value={v} kind="a" />)}</div>
                <span className="vs">vs</span>
                <div>{lastAttack.last.d.map((v, i) => <Die key={i} value={v} kind="d" />)}</div>
              </div>
              <p className="muted small">
                {lastAttack.rounds > 1 && `${lastAttack.rounds} bacanja · `}gubici: napadač {lastAttack.al}, branilac {lastAttack.dl}
                {lastAttack.won && <b className="ok"> · osvojeno!</b>}
              </p>
            </div>
          )}

          {g.status === 'playing' && me.alive && (
            <div className="card">
              <div className="card-title">
                Moje karte <span className="muted">· sljedeća zamjena +{g.nextTrade}</span>
              </div>
              {state.cards.length === 0 ? (
                <p className="muted small">Kartu dobiješ na kraju poteza u kojem osvojiš bar jednu teritoriju.</p>
              ) : (
                <>
                  <div className="cards">
                    {state.cards.map((c) => (
                      <button
                        key={c.id}
                        className={`game-card s${c.symbol} ${picked.includes(c.id) ? 'on' : ''}`}
                        onClick={() => setPicked((p) => (p.includes(c.id) ? p.filter((x) => x !== c.id) : p.length < 3 ? [...p, c.id] : p))}
                        title={CARD_SYMBOLS[c.symbol].name}
                      >
                        <span>{CARD_SYMBOLS[c.symbol].icon}</span>
                        <small>{CARD_SYMBOLS[c.symbol].name}</small>
                      </button>
                    ))}
                  </div>
                  {canTrade && (
                    <button
                      className="btn primary wide"
                      disabled={!validSet(selectedCards) || !!busy}
                      onClick={() =>
                        act('trade', async () => {
                          await rpc('game_trade', { p_game: g.id, p_cards: picked });
                          setPicked([]);
                        })
                      }
                    >
                      {selectedCards.length === 3 && !validSet(selectedCards) ? 'Neispravna kombinacija' : `Zamijeni za +${g.nextTrade}`}
                    </button>
                  )}
                </>
              )}
            </div>
          )}

          <div className="card">
            <div className="card-title">Igrači</div>
            <ul className="players">
              {state.players.map((p) => (
                <li key={p.seat} className={`${p.seat === g.currentSeat && g.status === 'playing' ? 'current' : ''} ${p.alive ? '' : 'out'}`}>
                  <i className="dot" style={{ background: COLORS[p.color].fill }} />
                  <span className="pname">
                    {p.name}
                    {p.seat === state.me && <span className="muted"> (ti)</span>}
                  </span>
                  {p.alive ? (
                    <span className="stats" title="teritorije · armije · karte · pojačanja">
                      <span>⬢ {p.territories}</span>
                      <span>⚑ {p.armies}</span>
                      <span>🂠 {p.cards}</span>
                      <span>+{p.income}</span>
                    </span>
                  ) : (
                    <span className="muted small">{p.seat === g.winnerSeat ? '' : 'ispao'}</span>
                  )}
                </li>
              ))}
            </ul>
          </div>

          <div className="card">
            <div className="card-title">Dešavanja</div>
            <ul className="log">
              {state.events
                .map((e) => ({ e, text: eventText(e, state.players) }))
                .filter((x) => x.text && x.e.id !== hiddenEvent)
                .slice(0, 25)
                .map(({ e, text }) => {
                  const p = ownerOf(e.seat);
                  return (
                    <li key={e.id}>
                      <i className="dot" style={{ background: p ? COLORS[p.color].fill : NEUTRAL }} />
                      {text}
                    </li>
                  );
                })}
            </ul>
          </div>
        </aside>
      </div>
    </div>
  );
}
