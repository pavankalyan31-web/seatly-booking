-- =====================================================================
-- 0002: organiser tools + ended events
--   * event_bookings(event)  - organiser sees who holds / booked seats
--   * update_event(...)      - organiser edits name / description / date
--                              (capacity is fixed and cannot be changed)
--   * hold_seats now refuses events that have already started
--   * list_events now reports has_ended
-- Run AFTER 0001_init.sql.
-- =====================================================================

-- ---------- list_events: add has_ended (return type changes, so drop first) -----

drop function public.list_events(uuid);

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
  created_at      timestamptz,
  has_ended       boolean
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
         e.organiser_id, (e.organiser_id = v_uid), e.created_at,
         (e.starts_at is not null and e.starts_at <= clock_timestamp())                                          as has_ended
  from public.events e
  left join public.reservations r on r.event_id = e.id
  where p_event is null or e.id = p_event
  group by e.id
  order by e.created_at desc;
end $$;

revoke all on function public.list_events(uuid) from public, anon;
grant execute on function public.list_events(uuid) to authenticated;

-- ---------- hold_seats: no new holds once the event has started ---------------
-- Same signature as before, so existing grants are kept. Existing live holds can
-- still be confirmed (they were valid when made); only NEW holds are refused.

create or replace function public.hold_seats(p_event uuid, p_seats integer)
returns public.reservations
language plpgsql security definer set search_path = public as $$
declare
  v_uid    uuid := public._uid();
  v_cap    integer;
  v_starts timestamptz;
  v_used   integer;
  r        public.reservations;
begin
  if p_seats is null or p_seats < 1 or p_seats > 10 then
    raise exception 'invalid_seats: you can hold between 1 and 10 seats';
  end if;

  -- Serialise every seat-changing operation on this event.
  select capacity, starts_at into v_cap, v_starts from public.events where id = p_event for update;
  if not found then
    raise exception 'not_found: event does not exist';
  end if;

  if v_starts is not null and v_starts <= clock_timestamp() then
    raise exception 'event_ended: this event has already started, booking is closed';
  end if;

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

-- ---------- event_bookings: organiser-only attendee list --------------------

create function public.event_bookings(p_event uuid)
returns table (
  id             uuid,
  attendee_email text,
  seats          integer,
  status         text,
  created_at     timestamptz,
  confirmed_at   timestamptz,
  expires_at     timestamptz
)
language plpgsql security definer set search_path = public as $$
declare
  v_uid uuid := public._uid();
  v_org uuid;
begin
  select organiser_id into v_org from public.events where events.id = p_event;
  if not found then
    raise exception 'not_found: event does not exist';
  end if;
  if v_org <> v_uid then
    raise exception 'forbidden: only the organiser can see the attendee list' using errcode = '42501';
  end if;

  return query
  select r.id, u.email::text, r.seats,
         case when r.status = 'held' and r.expires_at <= clock_timestamp() then 'expired' else r.status end,
         r.created_at, r.confirmed_at, r.expires_at
  from public.reservations r
  join auth.users u on u.id = r.user_id
  where r.event_id = p_event
  order by r.created_at desc;
end $$;

-- ---------- update_event: organiser edits details (never capacity) -----------

create function public.update_event(
  p_event       uuid,
  p_name        text,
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
  if p_description is not null and char_length(p_description) > 1000 then
    raise exception 'invalid_description: max 1000 characters';
  end if;

  -- Same lock as the seat functions, so an edit can't interleave with a hold.
  select * into r from public.events where id = p_event for update;
  if not found then
    raise exception 'not_found: event does not exist';
  end if;
  if r.organiser_id <> v_uid then
    raise exception 'forbidden: only the organiser can edit this event' using errcode = '42501';
  end if;

  update public.events
     set name        = btrim(p_name),
         description = nullif(btrim(coalesce(p_description, '')), ''),
         starts_at   = p_starts_at
   where id = p_event
   returning * into r;
  return r;
end $$;

-- ---------- privileges ------------------------------------------------------

revoke all on function public.event_bookings(uuid)                       from public, anon;
revoke all on function public.update_event(uuid,text,text,timestamptz)   from public, anon;
grant execute on function public.event_bookings(uuid)                    to authenticated;
grant execute on function public.update_event(uuid,text,text,timestamptz) to authenticated;
