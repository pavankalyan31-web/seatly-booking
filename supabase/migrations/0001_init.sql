-- =====================================================================
-- Seatly: booking backend for limited-capacity events
-- All write paths are Postgres functions. Tables are not writable by
-- API roles directly, so the rules below cannot be bypassed from the client.
--
-- Concurrency model (guarantee G1):
--   Every function that changes seat usage takes a row lock on the event
--   (SELECT ... FOR UPDATE) BEFORE it counts seats. Lock order is always
--   event -> reservation, so there are no deadlocks. Two requests for the
--   last seat are therefore serialised by the database: the second one
--   counts after the first has committed and is rejected.
-- =====================================================================

-- ---------- tables ----------------------------------------------------

create table public.events (
  id            uuid primary key default gen_random_uuid(),
  name          text        not null check (char_length(btrim(name)) between 1 and 120),
  description   text                 check (description is null or char_length(description) <= 1000),
  starts_at     timestamptz,
  capacity      integer     not null check (capacity between 1 and 100000),
  organiser_id  uuid        not null references auth.users(id) on delete cascade,
  created_at    timestamptz not null default now()
);

create table public.reservations (
  id              uuid primary key default gen_random_uuid(),
  event_id        uuid        not null references public.events(id) on delete cascade,
  user_id         uuid        not null references auth.users(id) on delete cascade,
  seats           integer     not null check (seats between 1 and 10),
  status          text        not null check (status in ('held','confirmed','cancelled','expired')),
  expires_at      timestamptz,
  idempotency_key text,
  created_at      timestamptz not null default now(),
  confirmed_at    timestamptz,
  cancelled_at    timestamptz,
  constraint held_has_expiry check (status <> 'held' or expires_at is not null),
  constraint confirmed_has_key check (status <> 'confirmed' or idempotency_key is not null)
);

-- G3: one key can only ever map to one reservation per user (backstop for races)
create unique index reservations_user_idem_uq
  on public.reservations (user_id, idempotency_key) where idempotency_key is not null;
create index reservations_event_status_idx on public.reservations (event_id, status);
create index reservations_user_idx         on public.reservations (user_id, created_at desc);

-- ---------- access control (G4 first line of defence) ---------------------

alter table public.events       enable row level security;
alter table public.reservations enable row level security;

create policy events_read_all   on public.events
  for select to authenticated using (true);
create policy reservations_read_own on public.reservations
  for select to authenticated using (user_id = auth.uid());

-- No insert/update/delete from the API: only the functions below can write.
revoke all on public.events, public.reservations from public, anon, authenticated;
grant select on public.events, public.reservations to authenticated;

-- ---------- helpers ----------------------------------------------------

create function public._uid() returns uuid
language plpgsql as $$
declare v uuid := auth.uid();
begin
  if v is null then
    raise exception 'unauthenticated: please sign in' using errcode = '28000';
  end if;
  return v;
end $$;

create function public.hold_ttl_seconds() returns integer
language sql immutable as $$ select 120 $$;

-- ---------- create_event -----------------------------------------------

create function public.create_event(
  p_name        text,
  p_capacity    integer,
  p_description text        default null,
  p_starts_at   timestamptz default null
) returns public.events
language plpgsql security definer set search_path = public as $$
declare
  v_uid uuid := public._uid();
  r public.events;
begin
  if p_name is null or char_length(btrim(p_name)) not between 1 and 120 then
    raise exception 'invalid_name: name must be 1-120 characters';
  end if;
  if p_capacity is null or p_capacity < 1 or p_capacity > 100000 then
    raise exception 'invalid_capacity: capacity must be between 1 and 100000';
  end if;
  if p_description is not null and char_length(p_description) > 1000 then
    raise exception 'invalid_description: max 1000 characters';
  end if;

  insert into public.events (name, description, starts_at, capacity, organiser_id)
  values (btrim(p_name), nullif(btrim(coalesce(p_description,'')), ''), p_starts_at, p_capacity, v_uid)
  returning * into r;
  return r;
end $$;

-- ---------- list_events: live availability (G5) --------------------------
-- available = capacity - confirmed - active holds. Always computed from rows,
-- never from a stored counter, so it cannot drift.

create function public.list_events(p_event uuid default null)
returns table (
  id              uuid,
  name            text,
  description     text,
  starts_at       timestamptz,
  capacity        integer,
  confirmed_seats integer,
  held_seats      integer,
  available_seats integer,
  organiser_id    uuid,
  is_mine         boolean,
  created_at      timestamptz
)
language plpgsql security definer set search_path = public as $$
declare v_uid uuid := public._uid();
begin
  return query
  select e.id, e.name, e.description, e.starts_at, e.capacity,
         coalesce(sum(r.seats) filter (where r.status = 'confirmed'), 0)::int                                   as confirmed_seats,
         coalesce(sum(r.seats) filter (where r.status = 'held' and r.expires_at > clock_timestamp()), 0)::int   as held_seats,
         (e.capacity
            - coalesce(sum(r.seats) filter (where r.status = 'confirmed'), 0)
            - coalesce(sum(r.seats) filter (where r.status = 'held' and r.expires_at > clock_timestamp()), 0))::int as available_seats,
         e.organiser_id, (e.organiser_id = v_uid), e.created_at
  from public.events e
  left join public.reservations r on r.event_id = e.id
  where p_event is null or e.id = p_event
  group by e.id
  order by e.created_at desc;
end $$;

-- ---------- hold_seats (G1, G2) -------------------------------------------

create function public.hold_seats(p_event uuid, p_seats integer)
returns public.reservations
language plpgsql security definer set search_path = public as $$
declare
  v_uid  uuid := public._uid();
  v_cap  integer;
  v_used integer;
  r      public.reservations;
begin
  if p_seats is null or p_seats < 1 or p_seats > 10 then
    raise exception 'invalid_seats: you can hold between 1 and 10 seats';
  end if;

  -- Serialise every seat-changing operation on this event.
  select capacity into v_cap from public.events where id = p_event for update;
  if not found then
    raise exception 'not_found: event does not exist';
  end if;

  -- Housekeeping: flip lapsed holds to 'expired' (counting below is correct either way).
  update public.reservations
     set status = 'expired'
   where event_id = p_event and status = 'held' and expires_at <= clock_timestamp();

  select coalesce(sum(seats), 0)::int into v_used
    from public.reservations
   where event_id = p_event
     and (status = 'confirmed' or (status = 'held' and expires_at > clock_timestamp()));

  if v_used + p_seats > v_cap then
    raise exception 'sold_out: only % seat(s) left', greatest(v_cap - v_used, 0);
  end if;

  insert into public.reservations (event_id, user_id, seats, status, expires_at)
  values (p_event, v_uid, p_seats, 'held', clock_timestamp() + make_interval(secs => public.hold_ttl_seconds()))
  returning * into r;
  return r;
end $$;

-- ---------- confirm_hold (G3, G4) -----------------------------------------

create function public.confirm_hold(p_reservation uuid, p_key text)
returns public.reservations
language plpgsql security definer set search_path = public as $$
declare
  v_uid   uuid := public._uid();
  v_event uuid;
  r       public.reservations;
begin
  if p_key is null or char_length(btrim(p_key)) not between 8 and 100 then
    raise exception 'invalid_key: idempotency key must be 8-100 characters';
  end if;

  select event_id into v_event from public.reservations where id = p_reservation;
  if not found then
    raise exception 'not_found: reservation does not exist';
  end if;

  -- Lock order: event, then reservation. Locking the event also serialises this
  -- confirm against hold_seats, so a hold cannot be treated as expired by one
  -- transaction while another transaction confirms it.
  perform 1 from public.events where id = v_event for update;
  select * into r from public.reservations where id = p_reservation for update;

  if r.user_id <> v_uid then
    raise exception 'forbidden: this reservation belongs to another user' using errcode = '42501';
  end if;

  -- Replay of an earlier successful confirm: return the stored result.
  if r.status = 'confirmed' then
    if r.idempotency_key = p_key then
      return r;
    end if;
    raise exception 'already_confirmed: this hold is already confirmed';
  end if;

  if exists (select 1 from public.reservations
              where user_id = v_uid and idempotency_key = p_key and id <> r.id) then
    raise exception 'idempotency_conflict: this key was already used for another booking';
  end if;

  if r.status <> 'held' then
    raise exception 'bad_state: reservation is %', r.status;
  end if;
  if r.expires_at <= clock_timestamp() then
    raise exception 'expired: this hold has expired, please hold the seats again';
  end if;

  -- Seats were already counted while held, so confirming never changes usage.
  update public.reservations
     set status = 'confirmed', idempotency_key = p_key, confirmed_at = clock_timestamp()
   where id = r.id
   returning * into r;
  return r;
exception
  when unique_violation then
    raise exception 'idempotency_conflict: this key was already used for another booking';
end $$;

-- ---------- cancel_reservation (G4) ---------------------------------------

create function public.cancel_reservation(p_reservation uuid)
returns public.reservations
language plpgsql security definer set search_path = public as $$
declare
  v_uid   uuid := public._uid();
  v_event uuid;
  r       public.reservations;
begin
  select event_id into v_event from public.reservations where id = p_reservation;
  if not found then
    raise exception 'not_found: reservation does not exist';
  end if;

  perform 1 from public.events where id = v_event for update;
  select * into r from public.reservations where id = p_reservation for update;

  if r.user_id <> v_uid then
    raise exception 'forbidden: this reservation belongs to another user' using errcode = '42501';
  end if;

  if r.status in ('cancelled', 'expired') then
    return r;                                   -- already released; idempotent
  end if;

  update public.reservations
     set status = 'cancelled', cancelled_at = clock_timestamp()
   where id = r.id
   returning * into r;
  return r;
end $$;

-- ---------- my_reservations -----------------------------------------------

create function public.my_reservations()
returns table (
  id           uuid,
  event_id     uuid,
  event_name   text,
  seats        integer,
  status       text,
  expires_at   timestamptz,
  created_at   timestamptz,
  confirmed_at timestamptz,
  cancelled_at timestamptz
)
language plpgsql security definer set search_path = public as $$
declare v_uid uuid := public._uid();
begin
  return query
  select r.id, r.event_id, e.name, r.seats,
         case when r.status = 'held' and r.expires_at <= clock_timestamp() then 'expired' else r.status end,
         r.expires_at, r.created_at, r.confirmed_at, r.cancelled_at
  from public.reservations r
  join public.events e on e.id = r.event_id
  where r.user_id = v_uid
  order by r.created_at desc;
end $$;

-- ---------- optional background sweeper (G2 also holds without it) ----------
-- With pg_cron enabled in Supabase:
--   select cron.schedule('sweep-holds', '* * * * *', 'select public.sweep_expired_holds()');

create function public.sweep_expired_holds() returns integer
language plpgsql security definer set search_path = public as $$
declare n integer;
begin
  update public.reservations set status = 'expired'
   where status = 'held' and expires_at <= clock_timestamp();
  get diagnostics n = row_count;
  return n;
end $$;

-- ---------- function privileges -------------------------------------------

revoke all on function public._uid()                                         from public, anon, authenticated;
revoke all on function public.hold_ttl_seconds()                             from public, anon, authenticated;
revoke all on function public.sweep_expired_holds()                          from public, anon, authenticated;
revoke all on function public.create_event(text,integer,text,timestamptz)    from public, anon;
revoke all on function public.list_events(uuid)                              from public, anon;
revoke all on function public.hold_seats(uuid,integer)                       from public, anon;
revoke all on function public.confirm_hold(uuid,text)                        from public, anon;
revoke all on function public.cancel_reservation(uuid)                       from public, anon;
revoke all on function public.my_reservations()                              from public, anon;

grant execute on function public.create_event(text,integer,text,timestamptz) to authenticated;
grant execute on function public.list_events(uuid)                           to authenticated;
grant execute on function public.hold_seats(uuid,integer)                    to authenticated;
grant execute on function public.confirm_hold(uuid,text)                     to authenticated;
grant execute on function public.cancel_reservation(uuid)                    to authenticated;
grant execute on function public.my_reservations()                           to authenticated;
