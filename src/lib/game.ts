'use client';

import { supabase } from './supabase';
import { REGIONS, TERRITORIES } from './map';

export type Phase = 'reinforce' | 'attack' | 'move' | 'fortify';

export type Player = {
  seat: number;
  name: string;
  color: number;
  alive: boolean;
  cards: number;
  host: boolean;
  territories: number;
  armies: number;
  income: number;
  mission?: number | null; // tuđi zadaci se vide tek na kraju igre
};

export type GameEvent = { id: number; at: string; seat: number | null; kind: string; data: Record<string, unknown> };

export type GameState = {
  game: {
    id: string;
    code: string;
    status: 'lobby' | 'playing' | 'finished';
    turn: number;
    currentSeat: number | null;
    phase: Phase | null;
    reinforcements: number;
    pending: { from: number; to: number; min: number; max: number } | null;
    conquered: boolean;
    trades: number;
    nextTrade: number;
    turnSeconds: number;
    turnStarted: string | null;
    winnerSeat: number | null;
    version: number;
    now: string;
  };
  me: number;
  // id = izvučeni zadatak, effective = zadatak koji važi (npr. 6 kad metu uništi neko drugi)
  mission: { id: number; effective: number } | null;
  players: Player[];
  territories: [number, number | null, number][];
  cards: { id: string; symbol: number }[];
  events: GameEvent[];
};

export type AttackResult = {
  rounds: { a: number[]; d: number[] }[];
  attackerLoss: number;
  defenderLoss: number;
  conquered: boolean;
  eliminated: boolean;
  finished: boolean;
};

export const COLORS = [
  { name: 'Crvena', fill: '#D9534F' },
  { name: 'Plava', fill: '#3B82D6' },
  { name: 'Zelena', fill: '#3FA34D' },
  { name: 'Žuta', fill: '#E5B820' },
  { name: 'Ljubičasta', fill: '#9561D1' },
  { name: 'Narandžasta', fill: '#E7792B' },
];
export const NEUTRAL = '#8A8F98';

export const CARD_SYMBOLS = [
  { name: 'Džoker', icon: '★' },
  { name: 'Mač', icon: '⚔' },
  { name: 'Štit', icon: '⛨' },
  { name: 'Kruna', icon: '♛' },
];

export const PHASE_NAMES: Record<Phase, string> = {
  reinforce: 'Pojačanja',
  attack: 'Napad',
  move: 'Premještanje poslije osvajanja',
  fortify: 'Premještanje',
};

const ERRORS: Record<string, string> = {
  not_configured: 'Aplikacija nije povezana sa Supabase-om (nedostaju varijable okruženja).',
  anon_disabled: 'U Supabase-u nije uključena anonimna prijava (Authentication → Sign In / Providers → Anonymous).',
  sign_in_failed: 'Prijava nije uspjela. Pokušaj ponovo.',
  not_signed_in: 'Nisi prijavljen. Osvježi stranicu.',
  name_required: 'Upiši ime.',
  not_found: 'Igra s tim kodom ne postoji.',
  already_started: 'Igra je već počela.',
  full: 'Igra je puna (najviše 6 igrača).',
  not_host: 'Samo domaćin može pokrenuti igru.',
  need_players: 'Potrebna su najmanje 2 igrača.',
  not_player: 'Nisi igrač u ovoj igri.',
  not_playing: 'Igra nije u toku.',
  not_your_turn: 'Nisi na potezu.',
  wrong_phase: 'To se sada ne može.',
  must_trade: 'Imaš 5 ili više karata: prvo zamijeni tri karte.',
  invalid: 'Neispravan broj.',
  not_yours: 'To nije tvoja teritorija.',
  invalid_target: 'Ne možeš napasti svoju teritoriju.',
  not_adjacent: 'Teritorije nisu susjedne.',
  not_enough: 'Za napad trebaju najmanje 2 armije.',
  place_first: 'Prvo rasporedi pojačanja.',
  move_first: 'Prvo premjesti armije na osvojenu teritoriju.',
  need_three: 'Izaberi tačno tri karte.',
  not_your_cards: 'To nisu tvoje karte.',
  invalid_set: 'Zamjena traži tri ista znaka, tri različita ili džokera.',
  not_connected: 'Teritorije nisu povezane tvojim teritorijama.',
  color_taken: 'Tu boju već ima drugi igrač.',
};

export function errorText(e: unknown): string {
  const msg = e instanceof Error ? e.message : typeof e === 'object' && e && 'message' in e ? String((e as { message: unknown }).message) : String(e);
  for (const key of Object.keys(ERRORS)) if (msg.includes(key)) return ERRORS[key];
  if (/fetch|network/i.test(msg)) return 'Nema veze sa serverom. Provjeri internet.';
  return 'Greška: ' + msg;
}

export async function rpc<T>(fn: string, args: Record<string, unknown> = {}): Promise<T> {
  const { data, error } = await supabase().rpc(fn, args);
  if (error) throw new Error(error.message);
  return data as T;
}

export const territoryName = (id: number) => TERRITORIES[id]?.name ?? `#${id}`;

export function validSet(cards: { symbol: number }[]): boolean {
  if (cards.length !== 3) return false;
  if (cards.some((c) => c.symbol === 0)) return true;
  const d = new Set(cards.map((c) => c.symbol)).size;
  return d === 1 || d === 3;
}

export function eventText(e: GameEvent, players: Player[]): string | null {
  const who = (seat: unknown) => players.find((p) => p.seat === seat)?.name ?? 'Neko';
  const d = e.data as Record<string, number & string & boolean>;
  switch (e.kind) {
    case 'join':
      return `${d.name ?? who(e.seat)} je ušao u igru.`;
    case 'leave':
      return `${who(e.seat)} je izašao.`;
    case 'start':
      return 'Igra je počela!';
    case 'turn':
      return `${who(e.seat)} je na potezu (+${d.armies} armija).`;
    case 'trade':
      return `${who(e.seat)} mijenja karte za ${d.armies} armija.`;
    case 'attack':
      return `${who(e.seat)} napada ${territoryName(d.to)} iz ${territoryName(d.from)}: gubici ${d.al} : ${d.dl}${d.won ? ' i osvaja!' : '.'}`;
    case 'fortify':
      return `${who(e.seat)} premješta ${d.n} iz ${territoryName(d.from)} u ${territoryName(d.to)}.`;
    case 'eliminated':
      return `${who(e.seat)} je eliminisan (${who(d.by)} uzima njegove karte).`;
    case 'surrender':
      return `${who(e.seat)} se predao; njegove teritorije su neutralne.`;
    case 'timeout':
      return `${who(e.seat)}: isteklo vrijeme za potez.`;
    case 'won':
      return d.mission != null ? `${who(e.seat)} je ispunio tajni zadatak i pobijedio!` : `${who(e.seat)} je pobijedio!`;
    default:
      return null;
  }
}

// ---------------------------------------------------------------- tajni zadaci
// Isti spisak i pravila kao u supabase/migrations/0005_missions.sql (provjerava ih server).
type RegionMission = { regions: number[]; extra?: boolean };
const REGION_MISSIONS: RegionMission[] = [
  { regions: [2, 1], extra: true },
  { regions: [2, 5], extra: true },
  { regions: [0, 3] },
  { regions: [0, 5] },
  { regions: [4, 1] },
  { regions: [4, 3] },
];

// nazivi kontinenata u akuzativu ("Osvoji Evropu")
const REGION_ACC = ['Sjevernu Ameriku', 'Južnu Ameriku', 'Evropu', 'Afriku', 'Aziju', 'Okeaniju'];

const colorPlural = (color: number) => COLORS[color].name.toLowerCase().replace(/a$/, 'e');

export function missionText(id: number, players: Player[] = []): string {
  if (id < 6) {
    const m = REGION_MISSIONS[id];
    const names = m.regions.map((r) => REGION_ACC[r]);
    return m.extra ? `Osvoji ${names.join(' i ')}, te još jedan kontinent po izboru.` : `Osvoji ${names.join(' i ')}.`;
  }
  if (id === 6) return 'Osvoji 24 teritorije.';
  if (id === 7) return 'Osvoji 18 teritorija i drži na svakoj najmanje 2 armije.';
  const target = players.find((p) => p.color === id - 8);
  return `Uništi ${colorPlural(id - 8)} armije${target ? ` (${target.name})` : ''}.`;
}

export const MISSION_FALLBACK = 'Ako ih uništi neko drugi ili se predaju, zadatak postaje: osvoji 24 teritorije.';

export type MissionStep = { label: string; done: boolean };

/** Napredak prema zadatku koji važi, iz stanja na mapi. */
export function missionProgress(
  effective: number,
  me: number,
  owners: Map<number, { owner: number | null; armies: number }>,
  players: Player[],
): MissionStep[] {
  const mine = [...owners].filter(([, o]) => o.owner === me);
  const owned = (r: number) => TERRITORIES.filter((t) => t.region === r && owners.get(t.id)?.owner === me).length;
  const total = (r: number) => TERRITORIES.filter((t) => t.region === r).length;
  if (effective < 6) {
    const m = REGION_MISSIONS[effective];
    const steps = m.regions.map((r) => ({ label: `${REGIONS[r].name} ${owned(r)}/${total(r)}`, done: owned(r) === total(r) }));
    if (m.extra) {
      const other = REGIONS.filter((r) => !m.regions.includes(r.id));
      const best = other.reduce((b, r) => (owned(r.id) / total(r.id) > owned(b.id) / total(b.id) ? r : b), other[0]);
      steps.push({ label: `Još jedan kontinent (najbliže: ${best.name} ${owned(best.id)}/${total(best.id)})`, done: other.some((r) => owned(r.id) === total(r.id)) });
    }
    return steps;
  }
  if (effective === 6) return [{ label: `Teritorije ${mine.length}/24`, done: mine.length >= 24 }];
  if (effective === 7) {
    const n = mine.filter(([, o]) => o.armies >= 2).length;
    return [{ label: `Teritorije s 2+ armije ${n}/18`, done: n >= 18 }];
  }
  const target = players.find((p) => p.color === effective - 8);
  if (!target) return [];
  return [{ label: target.alive ? `${target.name}: još ${target.territories} teritorija` : `${target.name} je uništen`, done: !target.alive }];
}
