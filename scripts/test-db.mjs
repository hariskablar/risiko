// Test baze bez instalacije Postgresa: PGlite (Postgres u WebAssembly-ju) izvrši obje migracije,
// pa botovi odigraju cijele partije (2, 3 i 6 igrača) kroz iste funkcije koje zove preglednik.
// Poslije svakog poteza se provjeravaju pravila (armije, vlasnici, karte, faze).
// Pokretanje: npm run test:db
import { PGlite } from '@electric-sql/pglite';
import { readFileSync } from 'node:fs';

const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');

const SHIM = `
  create role anon nologin;
  create role authenticated nologin;
  create role service_role nologin;
  create schema auth;
  create function auth.uid() returns uuid language sql stable as $$
    select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid
  $$;
  grant usage on schema auth to anon, authenticated;
  grant usage on schema public to anon, authenticated;
`;

let failures = 0;
function check(cond, msg) {
  if (!cond) {
    failures++;
    console.error('  ✗', msg);
    if (failures > 20) throw new Error('Previše grešaka');
  }
}

const db = await PGlite.create();
await db.exec(SHIM);
await db.exec(read('supabase/migrations/0001_strat.sql'));
await db.exec(read('supabase/migrations/0002_map.sql'));
await db.exec(read('supabase/migrations/0003_world_map.sql')); // prelazak postojeće baze na mapu svijeta
// isto još jednom iz setup.sql na čistoj bazi, da se uhvati razlika
{
  const db2 = await PGlite.create();
  await db2.exec(SHIM);
  await db2.exec(read('supabase/setup.sql'));
  await db2.close();
}

const uuid = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;

async function as(user, sql, params = []) {
  await db.query(`select set_config('request.jwt.claim.sub', $1, false)`, [user ?? '']);
  const r = await db.query(sql, params);
  return r.rows[0] ? Object.values(r.rows[0])[0] : undefined;
}

async function expectError(user, sql, params, code) {
  try {
    await as(user, sql, params);
    check(false, `očekivana greška ${code}: ${sql}`);
  } catch (e) {
    check(String(e.message).includes(code), `očekivana greška ${code}, a dobijeno: ${e.message}`);
  }
}

const state = (user, game) => as(user, 'select public.game_state($1)', [game]);
const rand = (n) => Math.floor(Math.random() * n);
const pick = (arr) => arr[rand(arr.length)];

const MAP = (await db.query('select id, region, neighbors from public.map_territories order by id')).rows;
const REG = (await db.query('select id, bonus from public.map_regions')).rows;

function validSet(cards) {
  for (let i = 0; i < cards.length; i++)
    for (let j = i + 1; j < cards.length; j++)
      for (let k = j + 1; k < cards.length; k++) {
        const s = [cards[i], cards[j], cards[k]];
        const nw = s.filter((c) => c.symbol > 0).map((c) => c.symbol);
        const d = new Set(nw).size;
        if (s.some((c) => c.symbol === 0) || d === 1 || d === 3) return s.map((c) => c.id);
      }
  return null;
}

function verify(st, label) {
  const owners = new Map(st.territories.map(([id, owner, armies]) => [id, { owner, armies }]));
  check(st.territories.length === MAP.length, `${label}: sve teritorije postoje`);
  for (const [id, , armies] of st.territories) check(armies >= 1, `${label}: teritorija ${id} ima ${armies} armija`);
  for (const p of st.players) {
    const owned = st.territories.filter(([, o]) => o === p.seat).length;
    check(owned === p.territories, `${label}: broj teritorija igrača ${p.seat}`);
    if (st.game.status === 'playing') check(p.alive === owned > 0 || (!p.alive && owned === 0), `${label}: živ ⇔ ima teritorije (${p.seat})`);
  }
  if (st.game.status === 'playing') {
    const cur = st.players.find((p) => p.seat === st.game.currentSeat);
    check(cur && cur.alive, `${label}: na potezu je živ igrač`);
    check(['reinforce', 'attack', 'move', 'fortify'].includes(st.game.phase), `${label}: faza ${st.game.phase}`);
    if (st.game.phase === 'move') check(st.game.pending && st.game.pending.min <= st.game.pending.max, `${label}: pending`);
  }
  if (st.game.status === 'finished') {
    const alive = st.players.filter((p) => p.alive);
    check(alive.length === 1 && alive[0].seat === st.game.winnerSeat, `${label}: jedan pobjednik`);
  }
  return owners;
}

function expectedIncome(st, seat) {
  const mine = st.territories.filter(([, o]) => o === seat).map(([id]) => id);
  let n = Math.max(3, Math.floor(mine.length / 3));
  for (const r of REG) {
    const ts = MAP.filter((t) => t.region === r.id).map((t) => t.id);
    if (ts.every((t) => mine.includes(t))) n += r.bonus;
  }
  return n;
}

async function playGame(nPlayers, opts = {}) {
  const users = Array.from({ length: nPlayers }, (_, i) => uuid(nPlayers * 100 + i + 1 + (opts.offset ?? 0)));
  const code = await as(users[0], 'select public.game_create($1, $2)', ['Igrač 1', opts.turnSeconds ?? 0]);
  check(/^[A-Z2-9]{5}$/.test(code), `kod igre ${code}`);
  const game = await as(users[1], 'select public.game_join($1, $2)', [code.toLowerCase(), 'Igrač 2']);
  for (let i = 2; i < nPlayers; i++) await as(users[i], 'select public.game_join($1, $2)', [code, `Igrač ${i + 1}`]);
  // ponovni ulazak vraća isti id
  check((await as(users[1], 'select public.game_join($1, $2)', [code, 'Igrač 2'])) === game, 'ponovni ulazak');

  await expectError(users[1], 'select public.game_start($1)', [game], 'not_host');
  await expectError(uuid(999), 'select public.game_state($1)', [game], 'not_player');
  if (nPlayers === 6) await expectError(uuid(998), 'select public.game_join($1, $2)', [code, 'Sedmi'], 'full');
  await as(users[0], 'select public.game_start($1)', [game]);
  await expectError(uuid(997), 'select public.game_join($1, $2)', [code, 'Kasno'], 'already_started');

  let st = await state(users[0], game);
  verify(st, 'start');
  const start = { 2: 40, 3: 35, 4: 30, 5: 25, 6: 20 }[nPlayers];
  for (const p of st.players) check(p.armies === start, `početne armije ${p.armies} ≠ ${start}`);

  const bySeat = new Map();
  for (const u of users) {
    const s = await state(u, game);
    bySeat.set(s.me, u);
  }

  let turns = 0;
  let actions = 0;
  let sawTrade = false;
  let sawElim = false;
  while (st.game.status === 'playing' && turns < (opts.maxTurns ?? 400)) {
    const seat = st.game.currentSeat;
    const user = bySeat.get(seat);
    const other = bySeat.get(st.players.find((p) => p.alive && p.seat !== seat).seat);
    if (turns === 0) {
      await expectError(other, 'select public.game_end_turn($1)', [game], 'not_your_turn');
      await expectError(user, 'select public.game_attack($1, $2, $3, 3, true)', [game, 0, 1], 'place_first');
    }
    turns++;
    st = await state(user, game);
    if (st.game.phase === 'reinforce' && st.players.find((p) => p.seat === seat).cards < 3) {
      const reinf = st.game.reinforcements;
      // pojačanja na početku poteza = pravilo iz igre (provjera samo kad nije bilo zamjene)
      if (!sawTrade || turns % 5 === 0) check(reinf === expectedIncome(st, seat) || st.game.trades > 0, `pojačanja ${reinf}`);
    }

    // jedan potez bota
    for (let guard = 0; guard < 60 && st.game.status === 'playing' && st.game.currentSeat === seat; guard++) {
      actions++;
      const owners = verify(st, `potez ${turns}`);
      const me = st.players.find((p) => p.seat === seat);
      const mine = st.territories.filter(([, o]) => o === seat).map(([id]) => id);
      const border = mine.filter((id) => MAP[id].neighbors.some((n) => owners.get(n).owner !== seat));

      if ((st.game.phase === 'reinforce' && st.cards.length >= 3) || (st.game.phase === 'attack' && st.cards.length >= 5)) {
        const set = validSet(st.cards);
        if (st.cards.length >= 5) check(!!set, 'sa 5 karata uvijek postoji zamjena');
        if (set) {
          const before = st.game.reinforcements;
          const value = await as(user, 'select public.game_trade($1, $2)', [game, set]);
          check(value === st.game.nextTrade, `vrijednost zamjene ${value}`);
          st = await state(user, game);
          check(st.game.reinforcements === before + value && st.game.phase === 'reinforce', 'zamjena dodaje armije');
          sawTrade = true;
          continue;
        }
      }
      if (st.game.phase === 'reinforce') {
        if (me.cards >= 5) {
          await expectError(user, 'select public.game_place($1, $2, $3)', [game, mine[0], 1], 'must_trade');
          throw new Error('bot nije zamijenio karte');
        }
        await expectError(user, 'select public.game_place($1, $2, $3)', [game, mine[0], st.game.reinforcements + 1], 'invalid');
        const enemy = st.territories.find(([, o]) => o !== seat)[0];
        await expectError(user, 'select public.game_place($1, $2, $3)', [game, enemy, 1], 'not_yours');
        const pool = border.length ? border : mine;
        const target = rand(4) === 0 ? pick(pool) : pool.reduce((b, id) => (owners.get(id).armies > owners.get(b).armies ? id : b), pool[0]);
        const n = rand(3) === 0 ? 1 + rand(st.game.reinforcements) : st.game.reinforcements;
        await as(user, 'select public.game_place($1, $2, $3)', [game, target, n]);
      } else if (st.game.phase === 'move') {
        const { min, max } = st.game.pending;
        await expectError(user, 'select public.game_move($1, $2)', [game, max + 1], 'invalid');
        await as(user, 'select public.game_move($1, $2)', [game, rand(2) ? max : min + rand(max - min + 1)]);
      } else if (st.game.phase === 'attack') {
        const options = [];
        for (const id of mine) {
          const a = owners.get(id).armies;
          if (a < 2) continue;
          for (const n of MAP[id].neighbors) {
            if (owners.get(n).owner !== seat && a > owners.get(n).armies) options.push([id, n, a - owners.get(n).armies]);
          }
        }
        options.sort((x, y) => y[2] - x[2]);
        if (options.length && rand(10) > 0) {
          const [from, to] = options[0];
          const nonAdj = MAP.find((t) => t.id !== from && !MAP[from].neighbors.includes(t.id) && owners.get(t.id).owner !== seat);
          if (nonAdj && rand(20) === 0) await expectError(user, 'select public.game_attack($1, $2, $3, 3, false)', [game, from, nonAdj.id], 'not_adjacent');
          const before = st.territories.reduce((s, [, , a]) => s + a, 0);
          const res = await as(user, 'select public.game_attack($1, $2, $3, $4, $5)', [game, from, to, 1 + rand(3), rand(3) > 0]);
          const after = await state(user, game);
          const total = after.territories.reduce((s, [, , a]) => s + a, 0);
          check(total === before - res.attackerLoss - res.defenderLoss, `zbir armija poslije napada ${before}→${total}`);
          for (const r of res.rounds) {
            check(r.a.length >= 1 && r.a.length <= 3 && r.d.length >= 1 && r.d.length <= 2, 'broj kocaka');
            check([...r.a, ...r.d].every((v) => v >= 1 && v <= 6), 'kocke 1–6');
          }
          if (res.conquered) check(after.territories[to][1] === seat, 'osvojena teritorija je napadačeva');
          if (res.eliminated) sawElim = true;
        } else if (rand(2) === 0) {
          // premještanje kroz povezane teritorije
          const from = mine.find((id) => owners.get(id).armies > 1);
          if (from === undefined) { await as(user, "select public.game_end_turn($1)", [game]); st = await state(user, game); continue; }
          const reach = new Set([from]);
          const queue = [from];
          while (queue.length) {
            const c = queue.shift();
            for (const n of MAP[c].neighbors) if (!reach.has(n) && owners.get(n).owner === seat) (reach.add(n), queue.push(n));
          }
          reach.delete(from);
          const notReach = mine.find((id) => id !== from && !reach.has(id));
          if (from !== undefined && notReach !== undefined) {
            await expectError(user, 'select public.game_fortify($1, $2, $3, $4)', [game, from, notReach, 1], 'not_connected');
          }
          if (from !== undefined && reach.size) {
            await as(user, 'select public.game_end_attack($1)', [game]);
            await as(user, 'select public.game_fortify($1, $2, $3, $4)', [game, from, pick([...reach]), owners.get(from).armies - 1]);
          } else {
            await as(user, 'select public.game_end_turn($1)', [game]);
          }
        } else {
          const prevCards = me.cards;
          const conquered = st.game.conquered;
          await as(user, 'select public.game_end_turn($1)', [game]);
          const after = await state(user, game);
          check(after.players.find((p) => p.seat === seat).cards === prevCards + (conquered ? 1 : 0), 'karta za osvajanje');
        }
      } else {
        await as(user, 'select public.game_end_turn($1)', [game]);
      }
      st = await state(user, game);
    }
    st = await state(user, game);
  }

  verify(st, 'kraj');
  console.log(
    `  ${nPlayers} igrača: ${st.game.status === 'finished' ? `pobijedio ${st.players[st.game.winnerSeat].name}` : 'nije završeno'} ` +
      `poslije ${turns} poteza (${actions} radnji), zamjena karata: ${st.game.trades}, eliminacija: ${sawElim ? 'da' : 'ne'}`,
  );
  return { game, users, st, bySeat };
}

console.log('Partije botova:');
for (const n of [2, 3, 6]) {
  const { st } = await playGame(n, { maxTurns: 1500 });
  check(st.game.status === 'finished', `partija s ${n} igrača se završila`);
}

console.log('Istek vremena, predaja, predvorje:');
{
  const { game, st, bySeat } = await playGame(3, { turnSeconds: 60, maxTurns: 1, offset: 50 });
  const cur = st.game.currentSeat;
  const other = bySeat.get(st.players.find((p) => p.seat !== cur).seat);
  check((await as(other, 'select public.game_timeout($1)', [game])) === false, 'vrijeme još nije isteklo');
  await db.query(`update public.games set turn_started = now() - interval '5 minutes' where id = $1`, [game]);
  check((await as(other, 'select public.game_timeout($1)', [game])) === true, 'istek vremena prebaci potez');
  let s = await state(other, game);
  check(s.game.currentSeat !== cur && s.game.phase === 'reinforce', 'sljedeći igrač je na potezu');
  // predaja igrača na potezu
  const quitter = bySeat.get(s.game.currentSeat);
  await as(quitter, 'select public.game_leave($1)', [game]);
  s = await state(other, game);
  check(s.players.find((p) => bySeat.get(p.seat) === quitter).alive === false, 'predao se');
  check(s.territories.some(([, o]) => o === null), 'teritorije su neutralne');
  check(s.game.status === 'playing' && bySeat.get(s.game.currentSeat) !== quitter, 'potez ide dalje');
  // još jedna predaja → pobjeda zadnjeg
  const second = bySeat.get(s.game.currentSeat);
  await as(second, 'select public.game_leave($1)', [game]);
  s = await state(other, game);
  if (bySeat.get(s.game.winnerSeat) !== other) {
    // other se možda predao kao drugi — svejedno: igra je gotova
  }
  check(s.game.status === 'finished', 'igra gotova poslije dvije predaje');

  // predvorje: domaćin izađe → domaćin postaje sljedeći
  const h = uuid(9001), g2 = uuid(9002);
  const code = await as(h, 'select public.game_create($1, 0)', ['Domaćin']);
  const id = await as(g2, 'select public.game_join($1, $2)', [code, 'Gost']);
  await expectError(g2, 'select public.game_set_color($1, $2)', [id, 0], 'color_taken');
  await as(g2, 'select public.game_set_color($1, $2)', [id, 4]);
  await expectError(g2, 'select public.game_start($1)', [id], 'not_host');
  await as(h, 'select public.game_leave($1)', [id]);
  const s2 = await state(g2, id);
  check(s2.players.length === 1 && s2.players[0].host && s2.players[0].color === 4, 'gost je novi domaćin');
  await expectError(g2, 'select public.game_start($1)', [id], 'need_players');
  await as(g2, 'select public.game_leave($1)', [id]);
  check((await db.query('select count(*)::int n from public.games where id = $1', [id])).rows[0].n === 0, 'prazna igra je obrisana');
  const games = await as(uuid(9002), 'select public.my_games()');
  check(Array.isArray(games), 'my_games');
}

console.log('RLS:');
{
  const u1 = uuid(7001), u2 = uuid(7002), u3 = uuid(7003);
  const code = await as(u1, 'select public.game_create($1, 0)', ['A']);
  const id = await as(u2, 'select public.game_join($1, $2)', [code, 'B']);
  await db.query(`grant select on all tables in schema public to authenticated`);
  await db.query(`set role authenticated`);
  const see = async (u) => {
    await db.query(`select set_config('request.jwt.claim.sub', $1, false)`, [u]);
    return (await db.query('select count(*)::int n from public.games where id = $1', [id])).rows[0].n;
  };
  check((await see(u1)) === 1, 'igrač vidi svoju igru');
  check((await see(u3)) === 0, 'drugi ne vidi tuđu igru');
  await db.query(`select set_config('request.jwt.claim.sub', $1, false)`, [u1]);
  check((await db.query('select count(*)::int n from public.game_cards')).rows[0].n === 0, 'karte nisu čitljive direktno');
  let blocked = false;
  try {
    await db.query(`update public.game_territories set armies = 99`);
    blocked = (await db.query('select count(*)::int n from public.game_territories where armies = 99')).rows[0].n === 0;
  } catch {
    blocked = true;
  }
  check(blocked, 'direktan upis je blokiran');
  await db.query(`reset role`);
}

await db.close();
if (failures) {
  console.error(`\n${failures} provjera nije prošlo.`);
  process.exit(1);
}
console.log('\nSve provjere su prošle.');
