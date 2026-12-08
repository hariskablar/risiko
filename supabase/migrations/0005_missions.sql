-- 0005: tajni zadaci (kao u klasičnom Rizikou). Svaki igrač na početku izvuče zadatak;
-- pobjeđuje prvi koji ga ispuni na svom potezu (ili zadnji koji ostane u igri).
-- Pokreni u Supabase → SQL Editor na bazi koja već ima 0001–0004. Igre u toku dobiju zadatke odmah.
--
-- Zadaci (id):
--   0  Evropa + Južna Amerika + još jedan kontinent po izboru
--   1  Evropa + Okeanija + još jedan kontinent po izboru
--   2  Sjeverna Amerika + Afrika
--   3  Sjeverna Amerika + Okeanija
--   4  Azija + Južna Amerika
--   5  Azija + Afrika
--   6  24 teritorije
--   7  18 teritorija s najmanje 2 armije na svakoj
--   8–13  uništi igrača boje (id - 8); ako boje nema u igri ili je igrača uništio neko drugi
--         (ili se predao), zadatak postaje 6 (24 teritorije)
-- Oblasti: 0 Sjeverna Amerika, 1 Južna Amerika, 2 Evropa, 3 Afrika, 4 Azija, 5 Okeanija.

alter table public.game_players add column if not exists mission int check (mission between 0 and 13);
alter table public.game_players add column if not exists killed_by int;  -- ko ga je eliminisao (null = predao se)

-- Drži li igrač cijelu oblast?
create or replace function private.owns_region(p_game uuid, p_seat int, p_region int) returns boolean
language sql stable security definer set search_path = '' as $$
  select not exists (
    select 1 from public.map_territories t
    join public.game_territories gt on gt.game_id = p_game and gt.territory = t.id
    where t.region = p_region and gt.owner_seat is distinct from p_seat
  )
$$;

-- Zadatak koji stvarno važi: za "uništi boju" bez žive mete (a nije je uništio on sam) to je 24 teritorije.
create or replace function private.mission_effective(p_game uuid, p_seat int) returns int
language plpgsql stable security definer set search_path = '' as $$
declare
  v_m int;
  t public.game_players;
begin
  select mission into v_m from public.game_players where game_id = p_game and seat = p_seat;
  if v_m is null or v_m < 8 then
    return v_m;
  end if;
  select * into t from public.game_players where game_id = p_game and color = v_m - 8 and seat <> p_seat;
  if found and (t.alive or t.killed_by = p_seat) then
    return v_m;
  end if;
  return 6;
end $$;

create or replace function private.mission_done(p_game uuid, p_seat int) returns boolean
language plpgsql stable security definer set search_path = '' as $$
declare
  v_m int := private.mission_effective(p_game, p_seat);
begin
  return case
    when v_m is null then false
    when v_m = 0 then private.owns_region(p_game, p_seat, 2) and private.owns_region(p_game, p_seat, 1)
      and exists (select 1 from public.map_regions r where r.id not in (1, 2) and private.owns_region(p_game, p_seat, r.id))
    when v_m = 1 then private.owns_region(p_game, p_seat, 2) and private.owns_region(p_game, p_seat, 5)
      and exists (select 1 from public.map_regions r where r.id not in (2, 5) and private.owns_region(p_game, p_seat, r.id))
    when v_m = 2 then private.owns_region(p_game, p_seat, 0) and private.owns_region(p_game, p_seat, 3)
    when v_m = 3 then private.owns_region(p_game, p_seat, 0) and private.owns_region(p_game, p_seat, 5)
    when v_m = 4 then private.owns_region(p_game, p_seat, 4) and private.owns_region(p_game, p_seat, 1)
    when v_m = 5 then private.owns_region(p_game, p_seat, 4) and private.owns_region(p_game, p_seat, 3)
    when v_m = 6 then (select count(*) from public.game_territories where game_id = p_game and owner_seat = p_seat) >= 24
    when v_m = 7 then (select count(*) from public.game_territories where game_id = p_game and owner_seat = p_seat and armies >= 2) >= 18
    else not exists (  -- uništi boju: meta više nije živa (mission_effective je već provjerio ko ju je uništio)
      select 1 from public.game_players where game_id = p_game and color = v_m - 8 and alive)
  end;
end $$;

-- Ako je igrač na potezu ispunio zadatak, igra je gotova. Vraća true kad je gotova.
create or replace function private.check_mission(p_game uuid, p_seat int) returns boolean
language plpgsql security definer set search_path = '' as $$
begin
  if (select status from public.games where id = p_game) <> 'playing' then
    return false;
  end if;
  if not (select alive from public.game_players where game_id = p_game and seat = p_seat) then
    return false;
  end if;
  if not private.mission_done(p_game, p_seat) then
    return false;
  end if;
  update public.games set status = 'finished', winner_seat = p_seat, phase = null, pending = null,
    reinforcements = 0 where id = p_game;
  perform private.log(p_game, p_seat, 'won', jsonb_build_object(
    'mission', (select mission from public.game_players where game_id = p_game and seat = p_seat)));
  return true;
end $$;

-- Dijeljenje zadataka: svaki igrač dobije drugi zadatak; "uništi boju" samo za boju drugog igrača u igri.
create or replace function private.deal_missions(p_game uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare
  p record;
  v_m int;
begin
  for p in select seat, color from public.game_players where game_id = p_game and mission is null order by random() loop
    select m into v_m from generate_series(0, 13) m
      where m not in (select mission from public.game_players where game_id = p_game and mission is not null)
        and (m < 8 or (m - 8 <> p.color and exists (
          select 1 from public.game_players where game_id = p_game and color = m - 8 and alive)))
      order by random() limit 1;
    update public.game_players set mission = v_m where game_id = p_game and seat = p.seat;
  end loop;
end $$;

create or replace function private.begin_turn(p_game uuid, p_seat int) returns void
language plpgsql security definer set search_path = '' as $$
begin
  update public.games set
    current_seat = p_seat,
    phase = 'reinforce',
    reinforcements = private.reinforcements(p_game, p_seat),
    pending = null,
    conquered = false,
    turn = turn + 1,
    turn_started = now()
  where id = p_game;
  perform private.log(p_game, p_seat, 'turn', jsonb_build_object(
    'armies', (select reinforcements from public.games where id = p_game)));
  -- zadatak se može ispuniti i potezima drugih (npr. neko drugi uništi metu → 24 teritorije)
  perform private.check_mission(p_game, p_seat);
end $$;

create or replace function public.game_start(p_game uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare
  g public.games;
  v_n int;
  v_start int;
  p record;
  v_extra int;
begin
  select * into g from public.games where id = p_game for update;
  if not found then
    raise exception 'not_found';
  end if;
  if g.host <> auth.uid() then
    raise exception 'not_host';
  end if;
  if g.status <> 'lobby' then
    raise exception 'already_started';
  end if;
  select count(*) into v_n from public.game_players where game_id = p_game;
  if v_n < 2 then
    raise exception 'need_players';
  end if;

  -- novi redoslijed: mjesta 0..n-1
  update public.game_players gp set seat = s.rn + 100
    from (select seat, row_number() over (order by random()) - 1 as rn from public.game_players where game_id = p_game) s
    where gp.game_id = p_game and gp.seat = s.seat;
  update public.game_players set seat = seat - 100 where game_id = p_game;

  perform private.deal_missions(p_game);

  insert into public.game_territories (game_id, territory, owner_seat, armies)
    select p_game, t.id, ((row_number() over (order by random())) - 1) % v_n, 1
    from public.map_territories t;

  v_start := case v_n when 2 then 40 when 3 then 35 when 4 then 30 when 5 then 25 else 20 end;
  for p in select seat from public.game_players where game_id = p_game loop
    select v_start - count(*) into v_extra from public.game_territories where game_id = p_game and owner_seat = p.seat;
    for i in 1 .. greatest(v_extra, 0) loop
      update public.game_territories set armies = armies + 1
        where game_id = p_game and territory = (
          select territory from public.game_territories where game_id = p_game and owner_seat = p.seat
          order by random() limit 1);
    end loop;
  end loop;

  update public.games set status = 'playing', turn = 0 where id = p_game;
  perform private.log(p_game, null, 'start', jsonb_build_object('players', v_n));
  perform private.begin_turn(p_game, 0);
  perform private.bump(p_game);
end $$;

create or replace function public.game_place(p_game uuid, p_territory int, p_count int) returns void
language plpgsql security definer set search_path = '' as $$
declare
  g public.games;
  v_seat int;
begin
  v_seat := private.lock_turn(p_game);
  select * into g from public.games where id = p_game;
  if g.phase <> 'reinforce' then
    raise exception 'wrong_phase';
  end if;
  if (select cards from public.game_players where game_id = p_game and seat = v_seat) >= 5 then
    raise exception 'must_trade';
  end if;
  if p_count is null or p_count < 1 or p_count > g.reinforcements then
    raise exception 'invalid';
  end if;
  update public.game_territories set armies = armies + p_count
    where game_id = p_game and territory = p_territory and owner_seat = v_seat;
  if not found then
    raise exception 'not_yours';
  end if;
  update public.games set reinforcements = reinforcements - p_count,
    phase = case when reinforcements - p_count = 0 then 'attack' else 'reinforce' end
    where id = p_game;
  perform private.log(p_game, v_seat, 'place', jsonb_build_object('t', p_territory, 'n', p_count));
  perform private.check_mission(p_game, v_seat);
  perform private.bump(p_game);
end $$;

create or replace function public.game_attack(p_game uuid, p_from int, p_to int, p_dice int default 3, p_blitz boolean default false)
returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  g public.games;
  v_seat int;
  v_from public.game_territories;
  v_to public.game_territories;
  v_def int;
  a int;
  d int;
  ra int[];
  rd int[];
  v_rounds jsonb := '[]'::jsonb;
  v_al int := 0;
  v_dl int := 0;
  la int;
  ld int;
  v_won boolean := false;
  v_eliminated boolean := false;
  v_finished boolean := false;
  v_max int;
begin
  v_seat := private.lock_turn(p_game);
  select * into g from public.games where id = p_game;
  if g.phase = 'reinforce' then
    raise exception 'place_first';
  end if;
  if g.phase = 'move' then
    raise exception 'move_first';
  end if;
  if g.phase <> 'attack' then
    raise exception 'wrong_phase';
  end if;
  if (select cards from public.game_players where game_id = p_game and seat = v_seat) >= 5 then
    raise exception 'must_trade';
  end if;
  select * into v_from from public.game_territories where game_id = p_game and territory = p_from for update;
  select * into v_to from public.game_territories where game_id = p_game and territory = p_to for update;
  if v_from.owner_seat is distinct from v_seat then
    raise exception 'not_yours';
  end if;
  if v_to.territory is null or v_to.owner_seat is not distinct from v_seat then
    raise exception 'invalid_target';
  end if;
  if not exists (select 1 from public.map_territories where id = p_from and p_to = any (neighbors)) then
    raise exception 'not_adjacent';
  end if;
  if v_from.armies < 2 then
    raise exception 'not_enough';
  end if;
  v_def := v_to.owner_seat;

  loop
    a := least(case when p_blitz then 3 else greatest(1, coalesce(p_dice, 3)) end, 3, v_from.armies - 1);
    d := least(2, v_to.armies);
    select array_agg(v order by v desc) into ra from (select 1 + floor(random() * 6)::int as v from generate_series(1, a)) s;
    select array_agg(v order by v desc) into rd from (select 1 + floor(random() * 6)::int as v from generate_series(1, d)) s;
    la := 0;
    ld := 0;
    for i in 1 .. least(a, d) loop
      if ra[i] > rd[i] then
        ld := ld + 1;
      else
        la := la + 1;
      end if;
    end loop;
    v_from.armies := v_from.armies - la;
    v_to.armies := v_to.armies - ld;
    v_al := v_al + la;
    v_dl := v_dl + ld;
    v_rounds := v_rounds || jsonb_build_array(jsonb_build_object('a', to_jsonb(ra), 'd', to_jsonb(rd)));
    exit when not p_blitz or v_to.armies = 0 or v_from.armies < 2;
  end loop;

  if v_to.armies = 0 then
    v_won := true;
    -- osvojeno: a armija (broj kocaka zadnjeg bacanja) mora preći, najviše sve osim jedne
    v_max := v_from.armies - 1;
    update public.game_territories set armies = v_from.armies - a where game_id = p_game and territory = p_from;
    update public.game_territories set owner_seat = v_seat, armies = a where game_id = p_game and territory = p_to;
    update public.games set conquered = true where id = p_game;
    if v_max > a then
      update public.games set phase = 'move',
        pending = jsonb_build_object('from', p_from, 'to', p_to, 'min', a, 'max', v_max)
        where id = p_game;
    end if;

    if v_def is not null and not exists (
      select 1 from public.game_territories where game_id = p_game and owner_seat = v_def
    ) then
      v_eliminated := true;
      update public.game_cards set seat = v_seat where game_id = p_game and seat = v_def;
      update public.game_players set cards = (select count(*) from public.game_cards where game_id = p_game and seat = v_seat)
        where game_id = p_game and seat = v_seat;
      update public.game_players set alive = false, cards = 0, killed_by = v_seat where game_id = p_game and seat = v_def;
      perform private.log(p_game, v_def, 'eliminated', jsonb_build_object('by', v_seat));
    end if;
  else
    update public.game_territories set armies = v_from.armies where game_id = p_game and territory = p_from;
    update public.game_territories set armies = v_to.armies where game_id = p_game and territory = p_to;
  end if;

  perform private.log(p_game, v_seat, 'attack', jsonb_build_object(
    'from', p_from, 'to', p_to, 'def', v_def, 'al', v_al, 'dl', v_dl, 'won', v_won,
    'rounds', jsonb_array_length(v_rounds), 'last', v_rounds -> -1));
  if v_eliminated then
    v_finished := private.check_winner(p_game);
  end if;
  if not v_finished then
    v_finished := private.check_mission(p_game, v_seat);
  end if;
  perform private.bump(p_game);
  return jsonb_build_object('rounds', v_rounds, 'attackerLoss', v_al, 'defenderLoss', v_dl,
    'conquered', v_won, 'eliminated', v_eliminated, 'finished', v_finished);
end $$;

create or replace function public.game_move(p_game uuid, p_count int) returns void
language plpgsql security definer set search_path = '' as $$
declare
  g public.games;
  v_seat int;
  v_from int;
  v_to int;
  v_extra int;
begin
  v_seat := private.lock_turn(p_game);
  select * into g from public.games where id = p_game;
  if g.phase <> 'move' or g.pending is null then
    raise exception 'wrong_phase';
  end if;
  if p_count is null or p_count < (g.pending ->> 'min')::int or p_count > (g.pending ->> 'max')::int then
    raise exception 'invalid';
  end if;
  v_from := (g.pending ->> 'from')::int;
  v_to := (g.pending ->> 'to')::int;
  v_extra := p_count - (g.pending ->> 'min')::int;
  update public.game_territories set armies = armies - v_extra where game_id = p_game and territory = v_from;
  update public.game_territories set armies = armies + v_extra where game_id = p_game and territory = v_to;
  update public.games set phase = 'attack', pending = null where id = p_game;
  perform private.check_mission(p_game, v_seat);
  perform private.bump(p_game);
end $$;

create or replace function public.game_fortify(p_game uuid, p_from int, p_to int, p_count int) returns void
language plpgsql security definer set search_path = '' as $$
declare
  g public.games;
  v_seat int;
  v_armies int;
begin
  v_seat := private.lock_turn(p_game);
  select * into g from public.games where id = p_game;
  if g.phase not in ('attack', 'fortify') then
    raise exception 'wrong_phase';
  end if;
  if p_from = p_to then
    raise exception 'invalid';
  end if;
  select armies into v_armies from public.game_territories
    where game_id = p_game and territory = p_from and owner_seat = v_seat;
  if v_armies is null or not exists (
    select 1 from public.game_territories where game_id = p_game and territory = p_to and owner_seat = v_seat
  ) then
    raise exception 'not_yours';
  end if;
  if p_count is null or p_count < 1 or p_count > v_armies - 1 then
    raise exception 'invalid';
  end if;
  if not exists (
    with recursive reach(t) as (
      select p_from
      union
      select n.id
      from reach r
      join public.map_territories m on m.id = r.t
      cross join lateral unnest(m.neighbors) as n(id)
      join public.game_territories gt on gt.game_id = p_game and gt.territory = n.id and gt.owner_seat = v_seat
    )
    select 1 from reach where t = p_to
  ) then
    raise exception 'not_connected';
  end if;
  update public.game_territories set armies = armies - p_count where game_id = p_game and territory = p_from;
  update public.game_territories set armies = armies + p_count where game_id = p_game and territory = p_to;
  perform private.log(p_game, v_seat, 'fortify', jsonb_build_object('from', p_from, 'to', p_to, 'n', p_count));
  if not private.check_mission(p_game, v_seat) then
    perform private.finish_turn(p_game);
  end if;
  perform private.bump(p_game);
end $$;

create or replace function public.game_state(p_game uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  g public.games;
  v_seat int;
begin
  select * into g from public.games where id = p_game;
  if not found then
    raise exception 'not_found';
  end if;
  v_seat := private.my_seat(p_game);
  if v_seat is null then
    raise exception 'not_player';
  end if;
  return jsonb_build_object(
    'game', jsonb_build_object(
      'id', g.id, 'code', g.code, 'status', g.status, 'turn', g.turn, 'currentSeat', g.current_seat,
      'phase', g.phase, 'reinforcements', g.reinforcements, 'pending', g.pending, 'conquered', g.conquered,
      'trades', g.trades, 'nextTrade', private.trade_value(g.trades), 'turnSeconds', g.turn_seconds,
      'turnStarted', g.turn_started, 'winnerSeat', g.winner_seat, 'version', g.version, 'now', now()),
    'me', v_seat,
    -- svoj zadatak igrač uvijek vidi; tuđe tek kad je igra gotova
    'mission', (select case when p.mission is null then null else jsonb_build_object(
        'id', p.mission, 'effective', private.mission_effective(p_game, v_seat)) end
      from public.game_players p where p.game_id = p_game and p.seat = v_seat),
    'players', coalesce((
      select jsonb_agg(jsonb_build_object(
        'seat', p.seat, 'name', p.name, 'color', p.color, 'alive', p.alive, 'cards', p.cards,
        'host', p.user_id = g.host,
        'territories', (select count(*) from public.game_territories t where t.game_id = p_game and t.owner_seat = p.seat),
        'armies', (select coalesce(sum(armies), 0) from public.game_territories t where t.game_id = p_game and t.owner_seat = p.seat),
        'income', case when g.status = 'playing' and p.alive then private.reinforcements(p_game, p.seat) else 0 end,
        'mission', case when g.status = 'finished' then p.mission end
      ) order by p.seat)
      from public.game_players p where p.game_id = p_game), '[]'::jsonb),
    'territories', coalesce((
      select jsonb_agg(jsonb_build_array(t.territory, t.owner_seat, t.armies) order by t.territory)
      from public.game_territories t where t.game_id = p_game), '[]'::jsonb),
    'cards', coalesce((
      select jsonb_agg(jsonb_build_object('id', c.id, 'symbol', c.symbol) order by c.symbol, c.id)
      from public.game_cards c where c.game_id = p_game and c.seat = v_seat), '[]'::jsonb),
    'events', coalesce((
      select jsonb_agg(jsonb_build_object('id', e.id, 'at', e.at, 'seat', e.seat, 'kind', e.kind, 'data', e.data) order by e.id desc)
      from (select * from public.game_events where game_id = p_game order by id desc limit 40) e), '[]'::jsonb)
  );
end $$;

revoke execute on all functions in schema private from public, anon, authenticated;
grant execute on function private.is_player(uuid) to authenticated;

-- igre koje su već u toku dobiju zadatke
do $$
declare
  g record;
begin
  for g in select id from public.games where status = 'playing' loop
    perform private.deal_missions(g.id);
    perform private.bump(g.id);
  end loop;
end $$;
