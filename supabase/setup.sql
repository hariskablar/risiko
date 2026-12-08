-- Strat: cijela baza u jednom fajlu (0001 + 0002 + 0005). Zalijepi u Supabase → SQL Editor → Run.
-- Generisano skriptom scripts/gen-map-sql.ts.

-- 0001: Strat, igra osvajanja teritorija za 2–6 igrača.
--
-- Sva pravila su ovdje: preglednik samo poziva funkcije (rpc), ne piše direktno u tabele.
-- Kockice baca baza (random()), pa igrač ne može varati iz preglednika.
-- Igrači su Supabase nalozi (anonimna prijava je dovoljna).
-- Svaka promjena igre poveća games.version; preglednik prati red igre preko Realtime-a
-- i tada ponovo učita stanje (game_state).

create schema if not exists private;

-- ---------------------------------------------------------------- mapa
create table public.map_regions (
  id int primary key,
  name text not null,
  bonus int not null check (bonus >= 0)
);

create table public.map_territories (
  id int primary key,
  region int not null references public.map_regions(id),
  name text not null,
  neighbors int[] not null
);

-- ---------------------------------------------------------------- igra
create table public.games (
  id uuid primary key default gen_random_uuid(),
  code text not null unique,
  status text not null default 'lobby' check (status in ('lobby', 'playing', 'finished')),
  host uuid not null,
  turn_seconds int not null default 0 check (turn_seconds = 0 or turn_seconds between 30 and 86400),
  turn int not null default 0,
  current_seat int,
  phase text check (phase in ('reinforce', 'attack', 'move', 'fortify')),
  reinforcements int not null default 0,
  pending jsonb,             -- poslije osvajanja: {"from", "to", "min", "max"}
  conquered boolean not null default false,
  trades int not null default 0,
  turn_started timestamptz,
  winner_seat int,
  version bigint not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table public.game_players (
  game_id uuid not null references public.games(id) on delete cascade,
  seat int not null,
  user_id uuid not null,
  name text not null,
  color int not null,
  alive boolean not null default true,
  cards int not null default 0,
  joined_at timestamptz not null default now(),
  primary key (game_id, seat),
  unique (game_id, user_id)
);
create index game_players_user on public.game_players (user_id);

create table public.game_territories (
  game_id uuid not null references public.games(id) on delete cascade,
  territory int not null references public.map_territories(id),
  owner_seat int,            -- null = neutralno (igrač se predao)
  armies int not null check (armies >= 0),
  primary key (game_id, territory)
);

create table public.game_cards (
  id uuid primary key default gen_random_uuid(),
  game_id uuid not null references public.games(id) on delete cascade,
  seat int not null,
  symbol int not null check (symbol between 0 and 3)   -- 0 džoker, 1 mač, 2 štit, 3 kruna
);
create index game_cards_seat on public.game_cards (game_id, seat);

create table public.game_events (
  id bigint generated always as identity primary key,
  game_id uuid not null references public.games(id) on delete cascade,
  at timestamptz not null default now(),
  seat int,
  kind text not null,
  data jsonb not null default '{}'::jsonb
);
create index game_events_game on public.game_events (game_id, id desc);

-- ---------------------------------------------------------------- pristup
-- RLS na svim tabelama. Preglednik čita mapu i red svoje igre (za Realtime);
-- sve ostalo ide kroz funkcije ispod (security definer).
alter table public.map_regions enable row level security;
alter table public.map_territories enable row level security;
alter table public.games enable row level security;
alter table public.game_players enable row level security;
alter table public.game_territories enable row level security;
alter table public.game_cards enable row level security;
alter table public.game_events enable row level security;

create function private.is_player(p_game uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.game_players where game_id = p_game and user_id = auth.uid())
$$;

grant usage on schema private to authenticated;
revoke execute on function private.is_player(uuid) from public;
grant execute on function private.is_player(uuid) to authenticated;

create policy map_regions_read on public.map_regions for select to anon, authenticated using (true);
create policy map_territories_read on public.map_territories for select to anon, authenticated using (true);
create policy games_read on public.games for select to authenticated using (private.is_player(id));

revoke insert, update, delete, truncate on all tables in schema public from anon, authenticated;

-- ---------------------------------------------------------------- pomoćne
create function private.log(p_game uuid, p_seat int, p_kind text, p_data jsonb default '{}'::jsonb) returns void
language sql security definer set search_path = '' as $$
  insert into public.game_events (game_id, seat, kind, data) values (p_game, p_seat, p_kind, coalesce(p_data, '{}'::jsonb))
$$;

create function private.bump(p_game uuid) returns void
language sql security definer set search_path = '' as $$
  update public.games set version = version + 1, updated_at = now() where id = p_game
$$;

create function private.my_seat(p_game uuid) returns int
language sql stable security definer set search_path = '' as $$
  select seat from public.game_players where game_id = p_game and user_id = auth.uid()
$$;

-- Vrijednost sljedeće zamjene karata: 4, 6, 8, 10, 12, 15, pa +5.
create function private.trade_value(p_trades int) returns int
language sql immutable as $$
  select case when p_trades < 5 then 4 + 2 * p_trades else 15 + 5 * (p_trades - 5) end
$$;

-- Pojačanja na početku poteza: teritorije / 3 (najmanje 3) + bonusi cijelih oblasti.
create function private.reinforcements(p_game uuid, p_seat int) returns int
language sql stable security definer set search_path = '' as $$
  select greatest(3, (select count(*) from public.game_territories where game_id = p_game and owner_seat = p_seat)::int / 3)
    + coalesce((
      select sum(r.bonus) from public.map_regions r
      where not exists (
        select 1 from public.map_territories t
        join public.game_territories gt on gt.game_id = p_game and gt.territory = t.id
        where t.region = r.id and gt.owner_seat is distinct from p_seat
      )
    ), 0)::int
$$;

-- Sljedeće živo mjesto poslije p_from (u krug).
create function private.next_seat(p_game uuid, p_from int) returns int
language sql stable security definer set search_path = '' as $$
  select seat from public.game_players
  where game_id = p_game and alive
  order by (seat <= p_from), seat
  limit 1
$$;

create function private.begin_turn(p_game uuid, p_seat int) returns void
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
end $$;

-- Ako je ostao jedan živ igrač, igra je gotova. Vraća true kad je gotova.
create function private.check_winner(p_game uuid) returns boolean
language plpgsql security definer set search_path = '' as $$
declare
  v_alive int;
  v_seat int;
begin
  select count(*), min(seat) into v_alive, v_seat from public.game_players where game_id = p_game and alive;
  if v_alive > 1 then
    return false;
  end if;
  update public.games set status = 'finished', winner_seat = v_seat, phase = null, pending = null,
    reinforcements = 0 where id = p_game;
  perform private.log(p_game, v_seat, 'won');
  return true;
end $$;

-- Kraj poteza: karta za osvajanje, pa sljedeći igrač.
create function private.finish_turn(p_game uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare
  g public.games;
  v_symbol int;
begin
  select * into g from public.games where id = p_game;
  if g.conquered then
    -- 2 džokera na 44 karte, ostalo podjednako
    v_symbol := case when random() < 2.0 / 44 then 0 else 1 + floor(random() * 3)::int end;
    insert into public.game_cards (game_id, seat, symbol) values (p_game, g.current_seat, v_symbol);
    update public.game_players set cards = cards + 1 where game_id = p_game and seat = g.current_seat;
  end if;
  perform private.begin_turn(p_game, private.next_seat(p_game, g.current_seat));
end $$;

-- Zaključa red igre i provjeri da je pozivalac na potezu. Vraća mjesto igrača.
create function private.lock_turn(p_game uuid) returns int
language plpgsql security definer set search_path = '' as $$
declare
  g public.games;
  v_seat int;
begin
  select * into g from public.games where id = p_game for update;
  if not found then
    raise exception 'not_found';
  end if;
  if g.status <> 'playing' then
    raise exception 'not_playing';
  end if;
  v_seat := private.my_seat(p_game);
  if v_seat is null then
    raise exception 'not_player';
  end if;
  if g.current_seat <> v_seat then
    raise exception 'not_your_turn';
  end if;
  return v_seat;
end $$;

-- ---------------------------------------------------------------- predvorje
create function public.game_create(p_name text, p_turn_seconds int default 0) returns text
language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := auth.uid();
  v_name text := left(btrim(coalesce(p_name, '')), 20);
  v_code text;
  v_game uuid;
  v_alphabet text := 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
begin
  if v_uid is null then
    raise exception 'not_signed_in';
  end if;
  if v_name = '' then
    raise exception 'name_required';
  end if;
  if coalesce(p_turn_seconds, 0) <> 0 and p_turn_seconds not between 30 and 86400 then
    raise exception 'invalid';
  end if;
  loop
    select string_agg(substr(v_alphabet, 1 + floor(random() * length(v_alphabet))::int, 1), '')
      into v_code from generate_series(1, 5);
    begin
      insert into public.games (code, host, turn_seconds) values (v_code, v_uid, coalesce(p_turn_seconds, 0))
        returning id into v_game;
      exit;
    exception when unique_violation then
      -- isti kod već postoji, probaj drugi
    end;
  end loop;
  insert into public.game_players (game_id, seat, user_id, name, color) values (v_game, 0, v_uid, v_name, 0);
  perform private.log(v_game, 0, 'join', jsonb_build_object('name', v_name));
  return v_code;
end $$;

-- Ulazak u igru po kodu. Igrač koji je već u igri samo dobije id (i u toku igre).
create function public.game_join(p_code text, p_name text default null) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := auth.uid();
  v_name text := left(btrim(coalesce(p_name, '')), 20);
  g public.games;
  v_seat int;
  v_color int;
begin
  if v_uid is null then
    raise exception 'not_signed_in';
  end if;
  select * into g from public.games where code = upper(btrim(p_code)) for update;
  if not found then
    raise exception 'not_found';
  end if;
  if exists (select 1 from public.game_players where game_id = g.id and user_id = v_uid) then
    if g.status = 'lobby' and v_name <> '' then
      update public.game_players set name = v_name where game_id = g.id and user_id = v_uid and name <> v_name;
      if found then
        perform private.bump(g.id);
      end if;
    end if;
    return g.id;
  end if;
  if g.status <> 'lobby' then
    raise exception 'already_started';
  end if;
  if v_name = '' then
    raise exception 'name_required';
  end if;
  select min(s) into v_seat from generate_series(0, 5) s
    where s not in (select seat from public.game_players where game_id = g.id);
  if v_seat is null then
    raise exception 'full';
  end if;
  select min(c) into v_color from generate_series(0, 5) c
    where c not in (select color from public.game_players where game_id = g.id);
  insert into public.game_players (game_id, seat, user_id, name, color) values (g.id, v_seat, v_uid, v_name, v_color);
  perform private.log(g.id, v_seat, 'join', jsonb_build_object('name', v_name));
  perform private.bump(g.id);
  return g.id;
end $$;

create function public.game_set_color(p_game uuid, p_color int) returns void
language plpgsql security definer set search_path = '' as $$
declare
  g public.games;
  v_seat int;
begin
  select * into g from public.games where id = p_game for update;
  v_seat := private.my_seat(p_game);
  if v_seat is null then
    raise exception 'not_player';
  end if;
  if g.status <> 'lobby' then
    raise exception 'already_started';
  end if;
  if p_color not between 0 and 5 then
    raise exception 'invalid';
  end if;
  if exists (select 1 from public.game_players where game_id = p_game and color = p_color and seat <> v_seat) then
    raise exception 'color_taken';
  end if;
  update public.game_players set color = p_color where game_id = p_game and seat = v_seat;
  perform private.bump(p_game);
end $$;

-- Početak: redoslijed igrača se izmiješa, teritorije se podijele nasumično,
-- a početne armije (40/35/30/25/20 za 2–6 igrača) rasporede nasumično.
create function public.game_start(p_game uuid) returns void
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

-- Izlazak: u predvorju se igrač ukloni, u toku igre se preda (teritorije postaju neutralne).
create function public.game_leave(p_game uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare
  g public.games;
  v_seat int;
  v_next uuid;
begin
  select * into g from public.games where id = p_game for update;
  if not found then
    raise exception 'not_found';
  end if;
  v_seat := private.my_seat(p_game);
  if v_seat is null then
    raise exception 'not_player';
  end if;

  if g.status = 'lobby' then
    delete from public.game_players where game_id = p_game and seat = v_seat;
    if g.host = auth.uid() then
      select user_id into v_next from public.game_players where game_id = p_game order by joined_at limit 1;
      if v_next is null then
        delete from public.games where id = p_game;
        return;
      end if;
      update public.games set host = v_next where id = p_game;
    end if;
    perform private.log(p_game, v_seat, 'leave');
    perform private.bump(p_game);
    return;
  end if;

  if g.status = 'finished' then
    return;
  end if;
  if not (select alive from public.game_players where game_id = p_game and seat = v_seat) then
    return;
  end if;

  update public.game_players set alive = false, cards = 0 where game_id = p_game and seat = v_seat;
  delete from public.game_cards where game_id = p_game and seat = v_seat;
  update public.game_territories set owner_seat = null where game_id = p_game and owner_seat = v_seat;
  perform private.log(p_game, v_seat, 'surrender');
  if not private.check_winner(p_game) and g.current_seat = v_seat then
    perform private.begin_turn(p_game, private.next_seat(p_game, v_seat));
  end if;
  perform private.bump(p_game);
end $$;

-- ---------------------------------------------------------------- potez
-- Zamjena tri karte za armije: tri ista znaka, tri različita, ili bilo šta s džokerom.
-- U fazi pojačanja uvijek; u napadu samo kad igrač ima 5+ karata (npr. poslije eliminacije protivnika).
create function public.game_trade(p_game uuid, p_cards uuid[]) returns int
language plpgsql security definer set search_path = '' as $$
declare
  g public.games;
  v_seat int;
  v_count int;
  v_cards int;
  v_n int;
  v_d int;
  v_wild int;
  v_value int;
begin
  v_seat := private.lock_turn(p_game);
  select * into g from public.games where id = p_game;
  select cards into v_cards from public.game_players where game_id = p_game and seat = v_seat;
  if not (g.phase = 'reinforce' or (g.phase = 'attack' and v_cards >= 5)) then
    raise exception 'wrong_phase';
  end if;
  if coalesce(array_length(p_cards, 1), 0) <> 3 then
    raise exception 'need_three';
  end if;
  select count(*), count(*) filter (where symbol > 0), count(distinct symbol) filter (where symbol > 0),
         count(*) filter (where symbol = 0)
    into v_count, v_n, v_d, v_wild
    from public.game_cards where game_id = p_game and seat = v_seat and id = any (p_cards);
  if v_count <> 3 then
    raise exception 'not_your_cards';
  end if;
  if not (v_wild > 0 or v_d = 1 or v_d = 3) then
    raise exception 'invalid_set';
  end if;
  v_value := private.trade_value(g.trades);
  delete from public.game_cards where game_id = p_game and seat = v_seat and id = any (p_cards);
  update public.game_players set cards = cards - 3 where game_id = p_game and seat = v_seat;
  update public.games set trades = trades + 1, reinforcements = reinforcements + v_value, phase = 'reinforce'
    where id = p_game;
  perform private.log(p_game, v_seat, 'trade', jsonb_build_object('armies', v_value));
  perform private.bump(p_game);
  return v_value;
end $$;

-- Postavljanje pojačanja. Kad se postave sva, faza prelazi u napad.
create function public.game_place(p_game uuid, p_territory int, p_count int) returns void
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
  perform private.bump(p_game);
end $$;

-- Napad. Napadač baca do 3 kocke (najviše armije - 1), branilac do 2 (automatski).
-- p_blitz: napada dok ne osvoji ili ne ostane s jednom armijom.
create function public.game_attack(p_game uuid, p_from int, p_to int, p_dice int default 3, p_blitz boolean default false)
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
      update public.game_players set alive = false, cards = 0 where game_id = p_game and seat = v_def;
      perform private.log(p_game, v_def, 'eliminated', jsonb_build_object('by', v_seat));
      v_finished := private.check_winner(p_game);
    end if;
  else
    update public.game_territories set armies = v_from.armies where game_id = p_game and territory = p_from;
    update public.game_territories set armies = v_to.armies where game_id = p_game and territory = p_to;
  end if;

  perform private.log(p_game, v_seat, 'attack', jsonb_build_object(
    'from', p_from, 'to', p_to, 'def', v_def, 'al', v_al, 'dl', v_dl, 'won', v_won,
    'rounds', jsonb_array_length(v_rounds), 'last', v_rounds -> -1));
  perform private.bump(p_game);
  return jsonb_build_object('rounds', v_rounds, 'attackerLoss', v_al, 'defenderLoss', v_dl,
    'conquered', v_won, 'eliminated', v_eliminated, 'finished', v_finished);
end $$;

-- Poslije osvajanja: koliko armija prelazi (između min i max).
create function public.game_move(p_game uuid, p_count int) returns void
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
  perform private.bump(p_game);
end $$;

create function public.game_end_attack(p_game uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare
  g public.games;
  v_seat int;
begin
  v_seat := private.lock_turn(p_game);
  select * into g from public.games where id = p_game;
  if g.phase <> 'attack' then
    raise exception 'wrong_phase';
  end if;
  update public.games set phase = 'fortify' where id = p_game;
  perform private.bump(p_game);
end $$;

-- Premještanje na kraju poteza: jednom, kroz povezane vlastite teritorije. Završava potez.
create function public.game_fortify(p_game uuid, p_from int, p_to int, p_count int) returns void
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
  perform private.finish_turn(p_game);
  perform private.bump(p_game);
end $$;

create function public.game_end_turn(p_game uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare
  g public.games;
  v_seat int;
begin
  v_seat := private.lock_turn(p_game);
  select * into g from public.games where id = p_game;
  if g.phase not in ('attack', 'fortify') then
    raise exception 'wrong_phase';
  end if;
  perform private.finish_turn(p_game);
  perform private.bump(p_game);
end $$;

-- Istek vremena za potez: bilo koji igrač ga može okinuti kad vrijeme prođe.
-- Nepostavljena pojačanja idu na nasumičnu teritoriju, nezavršeno premještanje uzima minimum.
create function public.game_timeout(p_game uuid) returns boolean
language plpgsql security definer set search_path = '' as $$
declare
  g public.games;
  v_seat int;
begin
  select * into g from public.games where id = p_game for update;
  if not found or g.status <> 'playing' or g.turn_seconds = 0 then
    return false;
  end if;
  if not private.is_player(p_game) then
    raise exception 'not_player';
  end if;
  if g.turn_started + make_interval(secs => g.turn_seconds + 2) > now() then
    return false;
  end if;
  v_seat := g.current_seat;
  if g.phase = 'reinforce' and g.reinforcements > 0 then
    update public.game_territories set armies = armies + g.reinforcements
      where game_id = p_game and territory = (
        select territory from public.game_territories where game_id = p_game and owner_seat = v_seat
        order by random() limit 1);
  end if;
  perform private.log(p_game, v_seat, 'timeout');
  perform private.finish_turn(p_game);
  perform private.bump(p_game);
  return true;
end $$;

-- ---------------------------------------------------------------- čitanje
create function public.game_state(p_game uuid) returns jsonb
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
    'players', coalesce((
      select jsonb_agg(jsonb_build_object(
        'seat', p.seat, 'name', p.name, 'color', p.color, 'alive', p.alive, 'cards', p.cards,
        'host', p.user_id = g.host,
        'territories', (select count(*) from public.game_territories t where t.game_id = p_game and t.owner_seat = p.seat),
        'armies', (select coalesce(sum(armies), 0) from public.game_territories t where t.game_id = p_game and t.owner_seat = p.seat),
        'income', case when g.status = 'playing' and p.alive then private.reinforcements(p_game, p.seat) else 0 end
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

create function public.my_games() returns jsonb
language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_agg(x order by x->>'updated' desc), '[]'::jsonb) from (
    select jsonb_build_object(
      'code', g.code, 'status', g.status, 'updated', g.updated_at,
      'players', (select count(*) from public.game_players p where p.game_id = g.id),
      'myTurn', g.status = 'playing' and g.current_seat = me.seat,
      'won', g.status = 'finished' and g.winner_seat = me.seat
    ) as x
    from public.game_players me
    join public.games g on g.id = me.game_id
    where me.user_id = auth.uid() and (g.status <> 'finished' or g.updated_at > now() - interval '7 days')
    order by g.updated_at desc
    limit 20
  ) q
$$;

-- ---------------------------------------------------------------- prava na funkcije
revoke execute on all functions in schema private from public, anon, authenticated;
grant execute on function private.is_player(uuid) to authenticated;

revoke execute on function
  public.game_create(text, int), public.game_join(text, text), public.game_set_color(uuid, int),
  public.game_start(uuid), public.game_leave(uuid), public.game_trade(uuid, uuid[]),
  public.game_place(uuid, int, int), public.game_attack(uuid, int, int, int, boolean),
  public.game_move(uuid, int), public.game_end_attack(uuid), public.game_fortify(uuid, int, int, int),
  public.game_end_turn(uuid), public.game_timeout(uuid), public.game_state(uuid), public.my_games()
  from public, anon;
grant execute on function
  public.game_create(text, int), public.game_join(text, text), public.game_set_color(uuid, int),
  public.game_start(uuid), public.game_leave(uuid), public.game_trade(uuid, uuid[]),
  public.game_place(uuid, int, int), public.game_attack(uuid, int, int, int, boolean),
  public.game_move(uuid, int), public.game_end_attack(uuid), public.game_fortify(uuid, int, int, int),
  public.game_end_turn(uuid), public.game_timeout(uuid), public.game_state(uuid), public.my_games()
  to authenticated;

-- ---------------------------------------------------------------- Realtime
-- Preglednik prati samo red igre (version); RLS pušta samo igrače te igre.
do $$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    alter publication supabase_realtime add table public.games;
  end if;
end $$;

-- 0002: mapa (generisano iz src/lib/map.ts skriptom scripts/gen-map-sql.ts, ne mijenjati ručno).
delete from public.map_territories;
delete from public.map_regions;
insert into public.map_regions (id, name, bonus) values
  (0, 'Sjeverna Amerika', 5),
  (1, 'Južna Amerika', 2),
  (2, 'Evropa', 5),
  (3, 'Afrika', 3),
  (4, 'Azija', 7),
  (5, 'Okeanija', 2);
insert into public.map_territories (id, region, name, neighbors) values
  (0, 0, 'Aljaska', '{1,3,29}'),
  (1, 0, 'Sjeverozapadna teritorija', '{0,2,3,4}'),
  (2, 0, 'Grenland', '{1,4,5,13}'),
  (3, 0, 'Alberta', '{0,1,4,6}'),
  (4, 0, 'Ontario', '{1,2,3,5,6,7}'),
  (5, 0, 'Kvebek', '{2,4,7}'),
  (6, 0, 'Zapadne SAD', '{3,4,7,8}'),
  (7, 0, 'Istočne SAD', '{4,5,6,8}'),
  (8, 0, 'Srednja Amerika', '{6,7,9}'),
  (9, 1, 'Venecuela', '{8,10,11}'),
  (10, 1, 'Peru', '{9,11,12}'),
  (11, 1, 'Brazil', '{9,10,12,20}'),
  (12, 1, 'Argentina', '{10,11}'),
  (13, 2, 'Island', '{2,14,15}'),
  (14, 2, 'Velika Britanija', '{13,15,16,17}'),
  (15, 2, 'Skandinavija', '{13,14,16,19}'),
  (16, 2, 'Sjeverna Evropa', '{14,15,17,18,19}'),
  (17, 2, 'Zapadna Evropa', '{14,16,18,20}'),
  (18, 2, 'Južna Evropa', '{16,17,19,20,21,34}'),
  (19, 2, 'Ukrajina', '{15,16,18,26,33,34}'),
  (20, 3, 'Sjeverna Afrika', '{11,17,18,21,22,23}'),
  (21, 3, 'Egipat', '{18,20,22,34}'),
  (22, 3, 'Istočna Afrika', '{20,21,23,24,25,34}'),
  (23, 3, 'Kongo', '{20,22,24}'),
  (24, 3, 'Južna Afrika', '{22,23,25}'),
  (25, 3, 'Madagaskar', '{22,24}'),
  (26, 4, 'Ural', '{19,27,33,36}'),
  (27, 4, 'Sibir', '{26,28,30,31,36}'),
  (28, 4, 'Jakutsk', '{27,29,30}'),
  (29, 4, 'Kamčatka', '{0,28,30,32}'),
  (30, 4, 'Irkutsk', '{27,28,29,31}'),
  (31, 4, 'Mongolija', '{27,30,32,36}'),
  (32, 4, 'Japan', '{29,31}'),
  (33, 4, 'Afganistan', '{19,26,34,35,36}'),
  (34, 4, 'Bliski istok', '{18,19,21,22,33,35}'),
  (35, 4, 'Indija', '{33,34,36,37}'),
  (36, 4, 'Kina', '{26,27,31,33,35,37}'),
  (37, 4, 'Sijam', '{35,36,38}'),
  (38, 5, 'Indonezija', '{37,39,40}'),
  (39, 5, 'Nova Gvineja', '{38,40,41}'),
  (40, 5, 'Zapadna Australija', '{38,39,41}'),
  (41, 5, 'Istočna Australija', '{39,40}');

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
