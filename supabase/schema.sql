-- Relay Chess: database setup for Supabase
-- Paste this whole file into Supabase → SQL Editor → New query, then click Run.
-- It is safe to run again: it only creates what is missing and replaces the functions.

-- ---------------------------------------------------------------------------
-- Tables
-- ---------------------------------------------------------------------------

-- One row per shared game. Moves are stored in order; movers[i] played moves[i].
create table if not exists public.games (
  id          uuid primary key default gen_random_uuid(),
  moves       text[] not null default '{}',   -- UCI moves, e.g. e2e4, e7e8q
  sans        text[] not null default '{}',   -- the same moves in SAN, e.g. e4, Nf3
  movers      uuid[] not null default '{}',   -- player id for each move
  ply         int    not null default 0,      -- number of moves played
  status      text   not null default 'active' check (status in ('active','over')),
  result      text   check (result in ('1-0','0-1','1/2-1/2')),
  reason      text,
  claimed_by  uuid,                           -- player currently holding this position
  claimed_at  timestamptz,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);
create index if not exists games_status_updated_idx on public.games (status, updated_at);
create index if not exists games_claimed_by_idx     on public.games (claimed_by);

-- One row per rated move. Profile stats are computed from this table.
create table if not exists public.ratings (
  id          bigint generated always as identity primary key,
  game_id     uuid not null references public.games(id) on delete cascade,
  ply         int  not null,                  -- 0-based index of the move in the game
  user_id     uuid not null,
  uci         text not null,
  san         text not null,
  color       char(1) not null check (color in ('w','b')),
  best_san    text,
  label       text not null check (label in ('best','good','inaccuracy','blunder')),
  accuracy    numeric(5,1) not null check (accuracy between 0 and 100),
  created_at  timestamptz not null default now(),
  unique (game_id, ply)
);
create index if not exists ratings_user_idx on public.ratings (user_id, created_at desc);

-- ---------------------------------------------------------------------------
-- Security: players can read, but every change goes through the functions below
-- ---------------------------------------------------------------------------
alter table public.games   enable row level security;
alter table public.ratings enable row level security;

drop policy if exists "signed-in players read games" on public.games;
create policy "signed-in players read games" on public.games
  for select to authenticated using (true);

drop policy if exists "players read their own ratings" on public.ratings;
create policy "players read their own ratings" on public.ratings
  for select to authenticated using (user_id = auth.uid());

-- ---------------------------------------------------------------------------
-- Rules
-- ---------------------------------------------------------------------------

-- A player may get the same game again only after this many moves by others.
create or replace function public._repeat_gap() returns int
language sql immutable as $$ select 4 $$;

-- How long an untouched position stays reserved for the player who got it.
create or replace function public._claim_ttl() returns interval
language sql immutable as $$ select interval '24 hours' $$;

-- True when uid has never moved in this game, or enough other moves came since.
create or replace function public._eligible(p_ply int, p_movers uuid[], p_uid uuid) returns boolean
language sql immutable as $$
  select coalesce(
    p_ply - (select max(o) from unnest(p_movers) with ordinality as t(m, o) where m = p_uid),
    1000000
  ) >= public._repeat_gap()
$$;

-- ---------------------------------------------------------------------------
-- Functions the app calls
-- ---------------------------------------------------------------------------

-- Hand the player a position: their own unfinished one first, then the game that
-- has waited longest, otherwise a brand-new game. Never gives one board to two people.
create or replace function public.claim_position() returns public.games
language plpgsql security definer set search_path = public as $$
declare
  uid uuid := auth.uid();
  g public.games;
begin
  if uid is null then raise exception 'not signed in'; end if;

  select * into g from public.games
   where claimed_by = uid and status = 'active' and claimed_at > now() - public._claim_ttl()
   order by claimed_at desc limit 1;
  if found then return g; end if;

  select * into g from public.games
   where status = 'active'
     and (claimed_by is null or claimed_at < now() - public._claim_ttl())
     and public._eligible(ply, movers, uid)
   order by updated_at asc
   limit 1
   for update skip locked;
  if found then
    update public.games set claimed_by = uid, claimed_at = now()
     where id = g.id returning * into g;
    return g;
  end if;

  insert into public.games (claimed_by, claimed_at) values (uid, now()) returning * into g;
  return g;
end $$;

-- Add the player's move to the game they hold. Returns the updated game, or
-- nothing if the position is no longer theirs (for example it expired and moved on).
create or replace function public.submit_move(
  p_game uuid, p_ply int, p_uci text, p_san text,
  p_status text, p_result text, p_reason text
) returns setof public.games
language plpgsql security definer set search_path = public as $$
declare
  uid uuid := auth.uid();
  g public.games;
begin
  if uid is null then raise exception 'not signed in'; end if;
  if p_uci is null or p_uci !~ '^[a-h][1-8][a-h][1-8][qrbn]?$' then raise exception 'bad move'; end if;
  if p_san is null or length(p_san) > 10 then raise exception 'bad move'; end if;
  if p_status not in ('active','over') then raise exception 'bad status'; end if;
  if p_status = 'over' and (p_result is null or p_result not in ('1-0','0-1','1/2-1/2')) then
    raise exception 'bad result';
  end if;

  select * into g from public.games where id = p_game for update;
  if not found or g.status <> 'active' or g.ply <> p_ply or g.claimed_by is distinct from uid then
    return;
  end if;

  return query
  update public.games set
    moves      = array_append(moves, p_uci),
    sans       = array_append(sans, p_san),
    movers     = array_append(movers, uid),
    ply        = ply + 1,
    status     = p_status,
    result     = case when p_status = 'over' then p_result end,
    reason     = case when p_status = 'over' then left(p_reason, 40) end,
    claimed_by = null,
    claimed_at = null,
    updated_at = now()
  where id = p_game
  returning *;
end $$;

-- Save the rating of a move the player made. Only the player who made the move can
-- rate it, and only once.
create or replace function public.record_rating(
  p_game uuid, p_ply int, p_best text, p_label text, p_acc numeric
) returns void
language plpgsql security definer set search_path = public as $$
declare
  uid uuid := auth.uid();
  g public.games;
begin
  if uid is null then raise exception 'not signed in'; end if;
  select * into g from public.games where id = p_game;
  if not found or p_ply < 0 or p_ply >= g.ply or g.movers[p_ply + 1] is distinct from uid then
    raise exception 'not your move';
  end if;
  insert into public.ratings (game_id, ply, user_id, uci, san, color, best_san, label, accuracy)
  values (p_game, p_ply, uid, g.moves[p_ply + 1], g.sans[p_ply + 1],
          case when p_ply % 2 = 0 then 'w' else 'b' end,
          left(p_best, 10), p_label, round(greatest(0, least(100, p_acc)), 1))
  on conflict (game_id, ply) do nothing;
end $$;

-- Everything the profile page shows, in one call.
create or replace function public.my_stats() returns json
language sql stable security definer set search_path = public as $$
  with r as (
    select * from public.ratings where user_id = auth.uid()
  ), firsts as (
    select distinct on (game_id) game_id, color from r order by game_id, ply
  ), gw as (
    select f.color, g.status, g.result from firsts f join public.games g on g.id = f.game_id
  )
  select json_build_object(
    'moves',   (select count(*) from r),
    'avg',     (select round(avg(accuracy), 1) from r),
    'counts',  (select coalesce(json_object_agg(label, n), '{}'::json)
                  from (select label, count(*) n from r group by label) x),
    'won',     (select count(*) from gw where status = 'over'
                  and ((result = '1-0' and color = 'w') or (result = '0-1' and color = 'b'))),
    'lost',    (select count(*) from gw where status = 'over'
                  and ((result = '0-1' and color = 'w') or (result = '1-0' and color = 'b'))),
    'drawn',   (select count(*) from gw where status = 'over' and result = '1/2-1/2'),
    'ongoing', (select count(*) from gw where status = 'active'),
    'recent',  (select coalesce(json_agg(x), '[]'::json) from (
                  select san, color, best_san, label, accuracy, created_at
                    from r order by created_at desc limit 30) x)
  )
$$;

-- A few community numbers, useful while testing.
create or replace function public.community_stats() returns json
language sql stable security definer set search_path = public as $$
  select json_build_object(
    'players',        (select count(distinct user_id) from public.ratings),
    'moves_today',    (select count(*) from public.ratings where created_at > now() - interval '24 hours'),
    'games_active',   (select count(*) from public.games where status = 'active'),
    'games_finished', (select count(*) from public.games where status = 'over')
  )
$$;

-- ---------------------------------------------------------------------------
-- Who may call what
-- ---------------------------------------------------------------------------
revoke all on function public._eligible(int, uuid[], uuid) from public, anon, authenticated;
revoke all on function public.claim_position()                                   from public, anon;
revoke all on function public.submit_move(uuid, int, text, text, text, text, text) from public, anon;
revoke all on function public.record_rating(uuid, int, text, text, numeric)       from public, anon;
revoke all on function public.my_stats()                                          from public, anon;
revoke all on function public.community_stats()                                   from public, anon;
grant execute on function public.claim_position()                                   to authenticated;
grant execute on function public.submit_move(uuid, int, text, text, text, text, text) to authenticated;
grant execute on function public.record_rating(uuid, int, text, text, numeric)       to authenticated;
grant execute on function public.my_stats()                                          to authenticated;
grant execute on function public.community_stats()                                   to authenticated;

-- Players never write to the tables directly.
revoke insert, update, delete on public.games, public.ratings from anon, authenticated;
