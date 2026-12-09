-- Fantasy golf league: database schema.
-- Run once in the Supabase SQL editor of a NEW project.
--
-- Security model (same idea as the NFL app, locked down from day one):
--   * Row level security is ON for every table and the anon key has NO direct table access.
--   * The browser only calls the functions below (security definer), which check an owner PIN
--     or the commissioner PIN.
--   * PINs are stored hashed (bcrypt via pgcrypto), never in plain text.
--   * Swaps are locked on the server at the tournament's first tee time.

-- Supabase installs pgcrypto in the "extensions" schema, so functions search public + extensions.
create schema if not exists extensions;
create extension if not exists pgcrypto with schema extensions;

-- ---------- tables ----------

create table if not exists season (
  id          int primary key,            -- e.g. 2027
  name        text not null,
  entry_fee   numeric not null default 30,
  weekly_prize numeric not null default 5,
  is_current  boolean not null default false
);

create table if not exists owner (
  id          bigint generated always as identity primary key,
  season_id   int not null references season(id),
  name        text not null,
  email       text,
  pin_hash    text not null,
  paid        boolean not null default false,
  unique (season_id, name)
);

-- Golfer pool for a season, with the flight each golfer belongs to.
create table if not exists golfer (
  id          bigint generated always as identity primary key,
  season_id   int not null references season(id),
  name        text not null,
  flight      text not null check (flight in ('SUPER','A','B','C','D','E')),
  unique (season_id, name)
);

-- Build your team (preseason): picks deadline, private drafts, and when each owner submitted.
alter table season add column if not exists picks_deadline timestamptz;
alter table owner add column if not exists roster_submitted_at timestamptz;
create table if not exists roster_draft (
  owner_id    bigint not null references owner(id) on delete cascade,
  flight      text not null check (flight in ('SUPER','A','B','C','D','E')),
  starter     text,
  alternate   text,
  primary key (owner_id, flight)
);

-- Alternate spellings from results feeds, mapped to our golfer name.
create table if not exists golfer_alias (
  season_id   int not null references season(id),
  alias       text not null,
  golfer_name text not null,
  primary key (season_id, alias)
);

-- Each owner's starter and alternate per flight, as drafted before the season.
create table if not exists roster_slot (
  owner_id    bigint not null references owner(id) on delete cascade,
  flight      text not null check (flight in ('SUPER','A','B','C','D','E')),
  starter     text not null,
  alternate   text not null,
  primary key (owner_id, flight)
);

create table if not exists tournament (
  season_id   int not null references season(id),
  id          int not null,               -- 1, 2, 3 ... in season order
  name        text not null,
  start_date  date not null,
  lock_at     timestamptz not null,       -- first tee time; swaps close at this moment
  purse       numeric,
  field_url   text,
  espn_event_id text,                     -- used to pull results automatically
  status      text not null default 'upcoming' check (status in ('upcoming','in_progress','final')),
  primary key (season_id, id)
);

-- kind: 'week' = alternate counts for this tournament only; 'permanent' = starter and alternate trade places from here on.
create table if not exists swap (
  id            bigint generated always as identity primary key,
  owner_id      bigint not null references owner(id) on delete cascade,
  season_id     int not null,
  tournament_id int not null,
  flight        text not null check (flight in ('SUPER','A','B','C','D','E')),
  kind          text not null check (kind in ('week','permanent')),
  created_at    timestamptz not null default now(),
  created_by    text not null default 'owner',   -- 'owner' or 'commissioner'
  foreign key (season_id, tournament_id) references tournament(season_id, id),
  unique (owner_id, tournament_id, flight)
);

-- One row per golfer per tournament. earnings null = in the field but no money (missed cut, WD, DQ).
create table if not exists result (
  season_id     int not null,
  tournament_id int not null,
  golfer_name   text not null,
  position      text,
  earnings      numeric,
  foreign key (season_id, tournament_id) references tournament(season_id, id),
  primary key (season_id, tournament_id, golfer_name)
);

create table if not exists app_secret (
  key   text primary key,
  value text not null
);

create table if not exists auth_throttle (
  who        text primary key,
  failures   int not null default 0,
  last_fail  timestamptz not null default now()
);

do $$
declare t text;
begin
  foreach t in array array['season','owner','golfer','golfer_alias','roster_slot','roster_draft','tournament','swap','result','app_secret','auth_throttle'] loop
    execute format('alter table %I enable row level security', t);
    execute format('revoke all on %I from anon, authenticated', t);
  end loop;
end $$;

-- ---------- helpers ----------

create or replace function _current_season() returns int
language sql stable security definer set search_path = public, extensions as $$
  select id from season where is_current limit 1
$$;

-- Throttle: after 5 failures, wait 5 minutes.
create or replace function _check_throttle(p_who text) returns void
language plpgsql security definer set search_path = public, extensions as $$
declare r auth_throttle;
begin
  select * into r from auth_throttle where who = p_who;
  if found and r.failures >= 5 and r.last_fail > now() - interval '5 minutes' then
    raise exception 'Too many wrong PINs. Try again in a few minutes.';
  end if;
end $$;

create or replace function _note_failure(p_who text) returns void
language plpgsql security definer set search_path = public, extensions as $$
begin
  insert into auth_throttle(who, failures, last_fail) values (p_who, 1, now())
  on conflict (who) do update set
    failures = case when auth_throttle.last_fail < now() - interval '5 minutes' then 1 else auth_throttle.failures + 1 end,
    last_fail = now();
end $$;

create or replace function _auth_owner(p_name text, p_pin text) returns bigint
language plpgsql security definer set search_path = public, extensions as $$
declare o owner;
begin
  perform _check_throttle('owner:' || lower(p_name));
  select * into o from owner where season_id = _current_season() and lower(name) = lower(p_name);
  if not found or o.pin_hash <> crypt(p_pin, o.pin_hash) then
    -- Don't raise here: raising would roll back the failure count.
    perform _note_failure('owner:' || lower(p_name));
    return null;
  end if;
  delete from auth_throttle where who = 'owner:' || lower(p_name);
  return o.id;
end $$;

create or replace function _auth_admin(p_pin text) returns boolean
language plpgsql security definer set search_path = public, extensions as $$
declare h text;
begin
  perform _check_throttle('admin');
  select value into h from app_secret where key = 'admin_pin_hash';
  if h is null or h <> crypt(p_pin, h) then
    perform _note_failure('admin');
    return false;
  end if;
  delete from auth_throttle where who = 'admin';
  return true;
end $$;

-- ---------- public reads (no PIN) ----------
-- Everything needed to show standings. Scoring itself runs in the app (src/lib/scoring.ts),
-- so the math lives in one tested place.

create or replace function get_league() returns jsonb
language sql stable security definer set search_path = public, extensions as $$
  with s as (select _current_season() as id)
  select jsonb_build_object(
    'season',      (select to_jsonb(x) from season x, s where x.id = s.id),
    'owners',      (select coalesce(jsonb_agg(jsonb_build_object('id', o.id, 'name', o.name) order by o.name), '[]') from owner o, s where o.season_id = s.id),
    'golfers',     (select coalesce(jsonb_agg(jsonb_build_object('name', g.name, 'flight', g.flight) order by g.flight, g.name), '[]') from golfer g, s where g.season_id = s.id),
    'aliases',     (select coalesce(jsonb_object_agg(a.alias, a.golfer_name), '{}') from golfer_alias a, s where a.season_id = s.id),
    'rosters',     (select coalesce(jsonb_agg(jsonb_build_object('owner', o.name, 'flight', r.flight, 'starter', r.starter, 'alternate', r.alternate)), '[]')
                      from roster_slot r join owner o on o.id = r.owner_id, s
                     where o.season_id = s.id
                       -- Rosters stay private until the picks deadline (if one is set).
                       and coalesce((select x.picks_deadline from season x where x.id = s.id), '-infinity') <= now()),
    'tournaments', (select coalesce(jsonb_agg(to_jsonb(t) order by t.id), '[]') from tournament t, s where t.season_id = s.id),
    -- Swaps are only shown once the tournament has locked, so nobody sees moves before tee time.
    'swaps',       (select coalesce(jsonb_agg(jsonb_build_object('owner', o.name, 'tournamentId', w.tournament_id, 'flight', w.flight, 'kind', w.kind)), '[]')
                      from swap w join owner o on o.id = w.owner_id join tournament t on t.season_id = w.season_id and t.id = w.tournament_id, s
                     where w.season_id = s.id and t.lock_at <= now()),
    'results',     (select coalesce(jsonb_agg(jsonb_build_object('tournamentId', r.tournament_id, 'golfer', r.golfer_name, 'position', r.position, 'earnings', r.earnings)), '[]')
                      from result r, s where r.season_id = s.id)
  )
$$;

-- ---------- owner functions ----------

create or replace function owner_login(p_name text, p_pin text) returns jsonb
language plpgsql security definer set search_path = public, extensions as $$
declare oid bigint;
begin
  oid := _auth_owner(p_name, p_pin);
  if oid is null then return jsonb_build_object('error', 'Wrong name or PIN.'); end if;
  return jsonb_build_object('id', oid, 'name', (select name from owner where id = oid));
end $$;

-- The owner's own swaps, including ones for tournaments that haven't locked yet.
create or replace function get_my_swaps(p_name text, p_pin text) returns jsonb
language plpgsql security definer set search_path = public, extensions as $$
declare oid bigint;
begin
  oid := _auth_owner(p_name, p_pin);
  if oid is null then return jsonb_build_object('error', 'Wrong name or PIN.'); end if;
  return (select coalesce(jsonb_agg(jsonb_build_object('tournamentId', tournament_id, 'flight', flight, 'kind', kind, 'createdAt', created_at) order by tournament_id), '[]')
            from swap where owner_id = oid);
end $$;

-- Make or change a swap for the next tournament. p_kind null removes it.
create or replace function set_my_swap(p_name text, p_pin text, p_tournament int, p_flight text, p_kind text) returns jsonb
language plpgsql security definer set search_path = public, extensions as $$
declare oid bigint; sid int := _current_season(); t tournament;
begin
  oid := _auth_owner(p_name, p_pin);
  if oid is null then return jsonb_build_object('error', 'Wrong name or PIN.'); end if;
  select * into t from tournament where season_id = sid and id = p_tournament;
  if not found then raise exception 'Unknown tournament.'; end if;
  if now() >= t.lock_at then raise exception 'Swaps for % are locked (first tee time has passed).', t.name; end if;
  if p_kind is null then
    delete from swap where owner_id = oid and tournament_id = p_tournament and flight = p_flight;
  else
    insert into swap(owner_id, season_id, tournament_id, flight, kind)
    values (oid, sid, p_tournament, p_flight, p_kind)
    on conflict (owner_id, tournament_id, flight) do update set kind = excluded.kind, created_at = now();
  end if;
  return jsonb_build_object('ok', true);
end $$;

-- ---------- commissioner functions ----------

create or replace function admin_check(p_pin text) returns boolean
language plpgsql security definer set search_path = public, extensions as $$
begin return _auth_admin(p_pin); end $$;

-- Swap on someone's behalf (e.g. they texted you). Ignores the lock so you can fix mistakes.
create or replace function admin_set_swap(p_pin text, p_owner text, p_tournament int, p_flight text, p_kind text) returns jsonb
language plpgsql security definer set search_path = public, extensions as $$
declare oid bigint; sid int := _current_season();
begin
  if not _auth_admin(p_pin) then return jsonb_build_object('error', 'Wrong commissioner PIN.'); end if;
  select id into oid from owner where season_id = sid and lower(name) = lower(p_owner);
  if oid is null then raise exception 'Unknown owner %', p_owner; end if;
  if p_kind is null then
    delete from swap where owner_id = oid and tournament_id = p_tournament and flight = p_flight;
  else
    insert into swap(owner_id, season_id, tournament_id, flight, kind, created_by)
    values (oid, sid, p_tournament, p_flight, p_kind, 'commissioner')
    on conflict (owner_id, tournament_id, flight) do update set kind = excluded.kind, created_at = now(), created_by = 'commissioner';
  end if;
  return jsonb_build_object('ok', true);
end $$;

-- Replace all results for a tournament. p_rows: [{golfer, position, earnings}]
create or replace function admin_set_results(p_pin text, p_tournament int, p_rows jsonb, p_final boolean default false) returns jsonb
language plpgsql security definer set search_path = public, extensions as $$
declare sid int := _current_season(); n int;
begin
  if not _auth_admin(p_pin) then return jsonb_build_object('error', 'Wrong commissioner PIN.'); end if;
  delete from result where season_id = sid and tournament_id = p_tournament;
  insert into result(season_id, tournament_id, golfer_name, position, earnings)
  select distinct on (r->>'golfer') sid, p_tournament, r->>'golfer', r->>'position', nullif(r->>'earnings','')::numeric
  from jsonb_array_elements(p_rows) r
  where coalesce(r->>'golfer','') <> '';
  get diagnostics n = row_count;
  update tournament set status = case when p_final then 'final' else 'in_progress' end
   where season_id = sid and id = p_tournament;
  return jsonb_build_object('ok', true, 'rows', n);
end $$;

create or replace function admin_set_alias(p_pin text, p_alias text, p_golfer text) returns jsonb
language plpgsql security definer set search_path = public, extensions as $$
begin
  if not _auth_admin(p_pin) then return jsonb_build_object('error', 'Wrong commissioner PIN.'); end if;
  insert into golfer_alias(season_id, alias, golfer_name) values (_current_season(), p_alias, p_golfer)
  on conflict (season_id, alias) do update set golfer_name = excluded.golfer_name;
  return jsonb_build_object('ok', true);
end $$;

create or replace function admin_upsert_owner(p_pin text, p_name text, p_new_pin text, p_email text default null, p_paid boolean default false) returns jsonb
language plpgsql security definer set search_path = public, extensions as $$
begin
  if not _auth_admin(p_pin) then return jsonb_build_object('error', 'Wrong commissioner PIN.'); end if;
  insert into owner(season_id, name, email, pin_hash, paid)
  values (_current_season(), p_name, p_email, crypt(p_new_pin, gen_salt('bf')), p_paid)
  on conflict (season_id, name) do update set
    email = coalesce(excluded.email, owner.email),
    paid = excluded.paid,
    pin_hash = case when p_new_pin is null or p_new_pin = '' then owner.pin_hash else excluded.pin_hash end;
  return jsonb_build_object('ok', true);
end $$;

create or replace function admin_set_roster_slot(p_pin text, p_owner text, p_flight text, p_starter text, p_alternate text) returns jsonb
language plpgsql security definer set search_path = public, extensions as $$
declare oid bigint;
begin
  if not _auth_admin(p_pin) then return jsonb_build_object('error', 'Wrong commissioner PIN.'); end if;
  select id into oid from owner where season_id = _current_season() and lower(name) = lower(p_owner);
  if oid is null then raise exception 'Unknown owner %', p_owner; end if;
  insert into roster_slot(owner_id, flight, starter, alternate) values (oid, p_flight, p_starter, p_alternate)
  on conflict (owner_id, flight) do update set starter = excluded.starter, alternate = excluded.alternate;
  return jsonb_build_object('ok', true);
end $$;

create or replace function admin_upsert_tournament(p_pin text, p_id int, p_name text, p_start date, p_lock_at timestamptz,
                                                   p_purse numeric default null, p_field_url text default null, p_espn_event_id text default null) returns jsonb
language plpgsql security definer set search_path = public, extensions as $$
begin
  if not _auth_admin(p_pin) then return jsonb_build_object('error', 'Wrong commissioner PIN.'); end if;
  insert into tournament(season_id, id, name, start_date, lock_at, purse, field_url, espn_event_id)
  values (_current_season(), p_id, p_name, p_start, p_lock_at, p_purse, p_field_url, p_espn_event_id)
  on conflict (season_id, id) do update set name = excluded.name, start_date = excluded.start_date, lock_at = excluded.lock_at,
    purse = excluded.purse, field_url = excluded.field_url, espn_event_id = excluded.espn_event_id;
  return jsonb_build_object('ok', true);
end $$;

-- Let the browser call only the functions, never the tables.
revoke all on all functions in schema public from public, anon, authenticated;
grant execute on function get_league() to anon;
grant execute on function owner_login(text, text) to anon;
grant execute on function get_my_swaps(text, text) to anon;
grant execute on function set_my_swap(text, text, int, text, text) to anon;
grant execute on function admin_check(text) to anon;
grant execute on function admin_set_swap(text, text, int, text, text) to anon;
grant execute on function admin_set_results(text, int, jsonb, boolean) to anon;
grant execute on function admin_set_alias(text, text, text) to anon;
grant execute on function admin_upsert_owner(text, text, text, text, boolean) to anon;
grant execute on function admin_set_roster_slot(text, text, text, text, text) to anon;
grant execute on function admin_upsert_tournament(text, int, text, date, timestamptz, numeric, text, text) to anon;

-- ---------- one-time setup (edit, then run separately) ----------
-- insert into season(id, name, is_current) values (2027, 'PGA Fantasy 2027', true);
-- insert into app_secret(key, value) values ('admin_pin_hash', extensions.crypt('CHOOSE-A-PIN', extensions.gen_salt('bf')));

-- ---------- season setup (added in the season-setup change; safe to re-run) ----------

-- Replace the whole golfer pool. p_rows: [{name, flight}]
create or replace function admin_set_golfers(p_pin text, p_rows jsonb) returns jsonb
language plpgsql security definer set search_path = public, extensions as $$
declare sid int := _current_season(); n int;
begin
  if not _auth_admin(p_pin) then return jsonb_build_object('error', 'Wrong commissioner PIN.'); end if;
  delete from golfer where season_id = sid;
  insert into golfer(season_id, name, flight)
  select distinct on (trim(r->>'name')) sid, trim(r->>'name'), upper(trim(r->>'flight'))
  from jsonb_array_elements(p_rows) r
  where coalesce(trim(r->>'name'), '') <> '';
  get diagnostics n = row_count;
  return jsonb_build_object('ok', true, 'rows', n);
end $$;

-- Owners with their private details (email, paid), for the commissioner only.
create or replace function admin_get_owners(p_pin text) returns jsonb
language plpgsql security definer set search_path = public, extensions as $$
begin
  if not _auth_admin(p_pin) then return jsonb_build_object('error', 'Wrong commissioner PIN.'); end if;
  return (select coalesce(jsonb_agg(jsonb_build_object('name', o.name, 'email', o.email, 'paid', o.paid,
                    'submittedAt', o.roster_submitted_at,
                    'drafted', (select count(*) from roster_draft d where d.owner_id = o.id)) order by o.name), '[]')
            from owner o where o.season_id = _current_season());
end $$;

create or replace function admin_remove_owner(p_pin text, p_name text) returns jsonb
language plpgsql security definer set search_path = public, extensions as $$
begin
  if not _auth_admin(p_pin) then return jsonb_build_object('error', 'Wrong commissioner PIN.'); end if;
  delete from owner where season_id = _current_season() and lower(name) = lower(p_name);
  return jsonb_build_object('ok', true);
end $$;

create or replace function admin_remove_tournament(p_pin text, p_id int) returns jsonb
language plpgsql security definer set search_path = public, extensions as $$
declare sid int := _current_season();
begin
  if not _auth_admin(p_pin) then return jsonb_build_object('error', 'Wrong commissioner PIN.'); end if;
  if exists (select 1 from result where season_id = sid and tournament_id = p_id)
     or exists (select 1 from swap where season_id = sid and tournament_id = p_id) then
    return jsonb_build_object('error', 'That tournament already has results or swaps, so it can''t be removed.');
  end if;
  delete from tournament where season_id = sid and id = p_id;
  return jsonb_build_object('ok', true);
end $$;

revoke all on function admin_set_golfers(text, jsonb), admin_get_owners(text), admin_remove_owner(text, text), admin_remove_tournament(text, int) from public;
grant execute on function admin_set_golfers(text, jsonb) to anon;
grant execute on function admin_get_owners(text) to anon;
grant execute on function admin_remove_owner(text, text) to anon;
grant execute on function admin_remove_tournament(text, int) to anon;

-- ---------- event details and weekly field (added in the event-data change; safe to re-run) ----------

alter table tournament add column if not exists end_date date;
alter table tournament add column if not exists course text;
alter table tournament add column if not exists location text;
alter table tournament add column if not exists defending_champion text;
-- File name of the event's logo in Storage (images/events/<logo>). Null = use the name-based default.
alter table tournament add column if not exists logo text;

-- Who is playing each tournament. Posted by the commissioner (or pulled automatically later).
-- Empty for a tournament = the field isn't posted yet.
create table if not exists tournament_field (
  season_id     int not null,
  tournament_id int not null,
  golfer_name   text not null,
  foreign key (season_id, tournament_id) references tournament(season_id, id) on delete cascade,
  primary key (season_id, tournament_id, golfer_name)
);
alter table tournament_field enable row level security;
revoke all on tournament_field from anon, authenticated;

-- The field for one tournament (public, like standings). [] = not posted yet.
create or replace function get_field(p_tournament int) returns jsonb
language sql stable security definer set search_path = public, extensions as $$
  select coalesce(jsonb_agg(golfer_name order by golfer_name), '[]')
  from tournament_field where season_id = _current_season() and tournament_id = p_tournament
$$;

-- Replace the field for a tournament. p_names: ["Scottie Scheffler", ...]
create or replace function admin_set_field(p_pin text, p_tournament int, p_names jsonb) returns jsonb
language plpgsql security definer set search_path = public, extensions as $$
declare sid int := _current_season(); n int;
begin
  if not _auth_admin(p_pin) then return jsonb_build_object('error', 'Wrong commissioner PIN.'); end if;
  if not exists (select 1 from tournament where season_id = sid and id = p_tournament) then
    return jsonb_build_object('error', 'Unknown tournament.');
  end if;
  delete from tournament_field where season_id = sid and tournament_id = p_tournament;
  insert into tournament_field(season_id, tournament_id, golfer_name)
  select distinct sid, p_tournament, trim(x) from jsonb_array_elements_text(p_names) x where trim(x) <> '';
  get diagnostics n = row_count;
  return jsonb_build_object('ok', true, 'rows', n);
end $$;

-- Add or update tournaments in bulk (the season schedule, or one edited row).
-- p_rows: [{id, name, start, end, lockAt, purse, course, location, champion, logo, fieldUrl}]
create or replace function admin_set_schedule(p_pin text, p_rows jsonb) returns jsonb
language plpgsql security definer set search_path = public, extensions as $$
declare sid int := _current_season(); r jsonb; n int := 0;
begin
  if not _auth_admin(p_pin) then return jsonb_build_object('error', 'Wrong commissioner PIN.'); end if;
  for r in select * from jsonb_array_elements(p_rows) loop
    if coalesce(trim(r->>'name'), '') = '' or (r->>'id') is null or (r->>'start') is null or (r->>'lockAt') is null then
      -- Raise (not return) so nothing from this batch is half-saved.
      raise exception 'Each tournament needs a number, name, start date and lock time.';
    end if;
    insert into tournament(season_id, id, name, start_date, end_date, lock_at, purse, course, location, defending_champion, logo, field_url)
    values (sid, (r->>'id')::int, trim(r->>'name'), (r->>'start')::date, nullif(r->>'end', '')::date, (r->>'lockAt')::timestamptz,
            nullif(r->>'purse', '')::numeric, nullif(trim(r->>'course'), ''), nullif(trim(r->>'location'), ''),
            nullif(trim(r->>'champion'), ''), nullif(trim(r->>'logo'), ''), nullif(trim(r->>'fieldUrl'), ''))
    on conflict (season_id, id) do update set
      name = excluded.name, start_date = excluded.start_date, end_date = excluded.end_date, lock_at = excluded.lock_at,
      purse = excluded.purse, course = excluded.course, location = excluded.location,
      defending_champion = excluded.defending_champion, logo = excluded.logo,
      -- A pasted schedule has no field link; keep the saved one unless the row sends fieldUrl.
      field_url = case when r ? 'fieldUrl' then excluded.field_url else tournament.field_url end;
    n := n + 1;
  end loop;
  return jsonb_build_object('ok', true, 'rows', n);
end $$;

revoke all on function get_field(int), admin_set_field(text, int, jsonb), admin_set_schedule(text, jsonb) from public;
grant execute on function get_field(int) to anon;
grant execute on function admin_set_field(text, int, jsonb) to anon;
grant execute on function admin_set_schedule(text, jsonb) to anon;

-- ---------- build your team (preseason picks; safe to re-run) ----------

-- My draft: picks so far, whether I've submitted, and the deadline.
create or replace function get_my_draft(p_name text, p_pin text) returns jsonb
language plpgsql security definer set search_path = public, extensions as $$
declare oid bigint := _auth_owner(p_name, p_pin);
begin
  if oid is null then return jsonb_build_object('error', 'Wrong name or PIN.'); end if;
  return jsonb_build_object(
    'picks', (select coalesce(jsonb_agg(jsonb_build_object('flight', flight, 'starter', starter, 'alternate', alternate)), '[]') from roster_draft where owner_id = oid),
    'submittedAt', (select roster_submitted_at from owner where id = oid),
    'deadline', (select picks_deadline from season where id = _current_season()));
end $$;

-- Save one flight of my draft (either golfer may be empty while I'm still choosing).
create or replace function save_my_draft(p_name text, p_pin text, p_flight text, p_starter text, p_alternate text) returns jsonb
language plpgsql security definer set search_path = public, extensions as $$
declare oid bigint := _auth_owner(p_name, p_pin); sid int := _current_season(); dl timestamptz;
        st text := nullif(trim(p_starter), ''); al text := nullif(trim(p_alternate), '');
begin
  if oid is null then return jsonb_build_object('error', 'Wrong name or PIN.'); end if;
  if (select roster_submitted_at from owner where id = oid) is not null then
    return jsonb_build_object('error', 'Your team is already submitted. Ask the commissioner if you need a change.');
  end if;
  select picks_deadline into dl from season where id = sid;
  if dl is not null and dl <= now() then return jsonb_build_object('error', 'The picks deadline has passed.'); end if;
  if p_flight not in ('SUPER','A','B','C','D','E') then return jsonb_build_object('error', 'Unknown flight.'); end if;
  if st is not null and st = al then return jsonb_build_object('error', 'Pick two different golfers.'); end if;
  if exists (select 1 from golfer where season_id = sid) and exists (
       select 1 from unnest(array[st, al]) g where g is not null
          and not exists (select 1 from golfer where season_id = sid and name = g and flight = p_flight)) then
    return jsonb_build_object('error', 'That golfer isn''t in this flight.');
  end if;
  insert into roster_draft(owner_id, flight, starter, alternate) values (oid, p_flight, st, al)
  on conflict (owner_id, flight) do update set starter = excluded.starter, alternate = excluded.alternate;
  return jsonb_build_object('ok', true);
end $$;

-- Submit: all six flights need a starter and an alternate. Final for the season.
create or replace function submit_my_draft(p_name text, p_pin text) returns jsonb
language plpgsql security definer set search_path = public, extensions as $$
declare oid bigint := _auth_owner(p_name, p_pin); dl timestamptz;
begin
  if oid is null then return jsonb_build_object('error', 'Wrong name or PIN.'); end if;
  if (select roster_submitted_at from owner where id = oid) is not null then return jsonb_build_object('error', 'Already submitted.'); end if;
  select picks_deadline into dl from season where id = _current_season();
  if dl is not null and dl <= now() then return jsonb_build_object('error', 'The picks deadline has passed.'); end if;
  if (select count(*) from roster_draft where owner_id = oid and starter is not null and alternate is not null) < 6 then
    return jsonb_build_object('error', 'Pick a starter and an alternate in every flight first.');
  end if;
  insert into roster_slot(owner_id, flight, starter, alternate)
  select owner_id, flight, starter, alternate from roster_draft where owner_id = oid
  on conflict (owner_id, flight) do update set starter = excluded.starter, alternate = excluded.alternate;
  update owner set roster_submitted_at = now() where id = oid;
  return jsonb_build_object('ok', true);
end $$;

-- Commissioner: set (or clear) the picks deadline; rosters become public at that moment.
create or replace function admin_set_picks_deadline(p_pin text, p_deadline timestamptz) returns jsonb
language plpgsql security definer set search_path = public, extensions as $$
begin
  if not _auth_admin(p_pin) then return jsonb_build_object('error', 'Wrong commissioner PIN.'); end if;
  update season set picks_deadline = p_deadline where id = _current_season();
  return jsonb_build_object('ok', true);
end $$;

-- Commissioner: let an owner change a submitted team (their draft is kept).
create or replace function admin_reopen_draft(p_pin text, p_owner text) returns jsonb
language plpgsql security definer set search_path = public, extensions as $$
begin
  if not _auth_admin(p_pin) then return jsonb_build_object('error', 'Wrong commissioner PIN.'); end if;
  update owner set roster_submitted_at = null where season_id = _current_season() and lower(name) = lower(p_owner);
  if not found then return jsonb_build_object('error', 'Unknown owner.'); end if;
  return jsonb_build_object('ok', true);
end $$;

revoke all on function get_my_draft(text, text), save_my_draft(text, text, text, text, text), submit_my_draft(text, text),
  admin_set_picks_deadline(text, timestamptz), admin_reopen_draft(text, text) from public;
grant execute on function get_my_draft(text, text) to anon;
grant execute on function save_my_draft(text, text, text, text, text) to anon;
grant execute on function submit_my_draft(text, text) to anon;
grant execute on function admin_set_picks_deadline(text, timestamptz) to anon;
grant execute on function admin_reopen_draft(text, text) to anon;

-- ---------- commissioner password (safe to re-run) ----------
-- Change the commissioner password from the app. Stored only as a bcrypt hash; the old password is required.
create or replace function admin_change_password(p_pin text, p_new text) returns jsonb
language plpgsql security definer set search_path = public, extensions as $$
begin
  if not _auth_admin(p_pin) then return jsonb_build_object('error', 'Current password is wrong.'); end if;
  if p_new is null or length(p_new) < 10 then return jsonb_build_object('error', 'Use at least 10 characters.'); end if;
  insert into app_secret(key, value) values ('admin_pin_hash', crypt(p_new, gen_salt('bf', 12)))
  on conflict (key) do update set value = excluded.value;
  return jsonb_build_object('ok', true);
end $$;
grant execute on function admin_change_password(text, text) to anon;


-- ---------- backup (safe to re-run) ----------
-- Every league table, all seasons, as {table: [rows]}. Commissioner only. Includes owners' PIN hashes
-- (bcrypt, not the PINs) so a restore keeps everyone's sign-in. Leaves out app_secret and auth_throttle.
create or replace function admin_backup(p_pin text) returns jsonb
language plpgsql security definer set search_path = public, extensions as $$
begin
  if not _auth_admin(p_pin) then return jsonb_build_object('error', 'Wrong commissioner password.'); end if;
  return jsonb_build_object(
    'season',           (select coalesce(jsonb_agg(to_jsonb(t) order by t.id), '[]') from season t),
    'owner',            (select coalesce(jsonb_agg(to_jsonb(t) order by t.id), '[]') from owner t),
    'golfer',           (select coalesce(jsonb_agg(to_jsonb(t) order by t.id), '[]') from golfer t),
    'golfer_alias',     (select coalesce(jsonb_agg(to_jsonb(t)), '[]') from golfer_alias t),
    'tournament',       (select coalesce(jsonb_agg(to_jsonb(t) order by t.season_id, t.id), '[]') from tournament t),
    'roster_slot',      (select coalesce(jsonb_agg(to_jsonb(t)), '[]') from roster_slot t),
    'roster_draft',     (select coalesce(jsonb_agg(to_jsonb(t)), '[]') from roster_draft t),
    'swap',             (select coalesce(jsonb_agg(to_jsonb(t) order by t.id), '[]') from swap t),
    'result',           (select coalesce(jsonb_agg(to_jsonb(t)), '[]') from result t),
    'tournament_field', (select coalesce(jsonb_agg(to_jsonb(t)), '[]') from tournament_field t)
  );
end $$;
revoke all on function admin_backup(text) from public;
grant execute on function admin_backup(text) to anon;
