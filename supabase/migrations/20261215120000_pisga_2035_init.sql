-- =====================================================================
-- LinkedIn 2035 | Pisga — initial schema
--
-- Scope: creates ONLY new objects.
--   * schema  pisga_2035            (tables, functions, triggers inside it)
--   * role    pisga_2035_api        (NOLOGIN until an operator sets a password)
--
-- It does not ALTER, DROP, RENAME, TRUNCATE or re-GRANT anything that belongs
-- to another application, does not enable extensions, does not touch Auth,
-- Realtime settings, publications, exposed schemas or the public schema.
--
-- Apply it as ONE transaction so a failure leaves nothing behind:
--   psql "$DB_URL" --single-transaction -v ON_ERROR_STOP=1 -f <this file>
-- or paste the whole file into the Supabase SQL editor (one run = one transaction).
-- Do NOT use `supabase db push`, `db reset` or `migration repair` on the shared project.
--
-- Collision safety: `create schema` fails if pisga_2035 already exists, and the
-- whole transaction rolls back.
-- =====================================================================

create schema pisga_2035;
comment on schema pisga_2035 is
  'LinkedIn 2035 | Pisga icebreaker activity. Private schema: not exposed through the Data API. Access only through pisga_2035.api_* functions.';

revoke all on schema pisga_2035 from public;

-- ---------------------------------------------------------------------
-- Dedicated least-privilege role for the activity API (Edge Function).
-- Created without LOGIN. An operator enables it by hand, outside Git:
--   alter role pisga_2035_api with login password '<generated>';
-- ---------------------------------------------------------------------
do $$
begin
  if exists (select 1 from pg_roles where rolname = 'pisga_2035_api') then
    raise exception 'pisga_2035: role pisga_2035_api already exists. Stop and review before continuing.';
  end if;
  create role pisga_2035_api nologin nosuperuser nocreatedb nocreaterole noinherit noreplication nobypassrls;
end
$$;

-- Guard rails that apply to this role only: no long statements, no long lock waits.
alter role pisga_2035_api set statement_timeout = '8s';
alter role pisga_2035_api set lock_timeout = '4s';
alter role pisga_2035_api set idle_in_transaction_session_timeout = '15s';

-- ---------------------------------------------------------------------
-- Tables
-- ---------------------------------------------------------------------
create table pisga_2035.sessions (
  id          uuid primary key default gen_random_uuid(),
  join_code   text not null unique check (join_code ~ '^[A-HJ-NP-Z2-9]{4}$'),
  channel_id  uuid not null unique default gen_random_uuid(),
  title       text not null check (char_length(title) between 1 and 80),
  status      text not null default 'open' check (status in ('open', 'drawn')),
  revision    bigint not null default 1 check (revision >= 1),
  created_at  timestamptz not null default now(),
  drawn_at    timestamptz,
  constraint sessions_drawn_at_matches_status check ((status = 'drawn') = (drawn_at is not null))
);
comment on column pisga_2035.sessions.channel_id is
  'Opaque id used in the Realtime topic pisga2035:session:<channel_id>. Grants no access by itself.';
comment on column pisga_2035.sessions.revision is
  'Monotonic counter, bumped by every join, submit and draw. Clients use it to detect change.';

create table pisga_2035.participants (
  id                 uuid primary key default gen_random_uuid(),
  session_id         uuid not null references pisga_2035.sessions (id) on delete restrict,
  display_name       text not null check (char_length(display_name) between 1 and 40),
  name_key           text not null,
  short_code         text not null check (short_code ~ '^[A-HJ-NP-Z2-9]{2}$'),
  resume_token_hash  text not null check (resume_token_hash ~ '^[0-9a-f]{64}$'),
  joined_at          timestamptz not null default now(),
  submitted_at       timestamptz,
  constraint participants_session_id_id_key unique (session_id, id),
  constraint participants_session_token_key unique (session_id, resume_token_hash),
  constraint participants_session_short_code_key unique (session_id, short_code)
);
comment on column pisga_2035.participants.resume_token_hash is
  'SHA-256 (hex) of the browser resume token. The token itself is never stored.';
comment on column pisga_2035.participants.name_key is
  'Normalised name, used only to decide whether the short code must be shown.';

create index participants_session_submitted_idx
  on pisga_2035.participants (session_id, submitted_at);

create table pisga_2035.cards (
  participant_id  uuid primary key,
  session_id      uuid not null,
  answer_1        text not null check (char_length(answer_1) between 1 and 500 and answer_1 ~ '\S'),
  answer_2        text not null check (char_length(answer_2) between 1 and 500 and answer_2 ~ '\S'),
  answer_3        text not null check (char_length(answer_3) between 1 and 500 and answer_3 ~ '\S'),
  answer_4        text not null check (char_length(answer_4) between 1 and 500 and answer_4 ~ '\S'),
  submitted_at    timestamptz not null default now(),
  constraint cards_participant_same_session_fkey
    foreign key (session_id, participant_id)
    references pisga_2035.participants (session_id, id) on delete restrict
);
create index cards_session_idx on pisga_2035.cards (session_id);

-- Optional profile photo (decision D1). One small JPEG per card, downscaled in
-- the browser. It is saved together with the card and is as immutable as the
-- card. Readable only through api_photos: by its owner, and by the members of
-- the owner's group once the draw is done. Never by the facilitator.
create table pisga_2035.card_photos (
  participant_id  uuid primary key,
  session_id      uuid not null,
  image           text not null check (
                    char_length(image) between 100 and 140000
                    and image ~ '^data:image/jpeg;base64,[A-Za-z0-9+/]+={0,2}$'),
  created_at      timestamptz not null default now(),
  constraint card_photos_card_fkey
    foreign key (participant_id) references pisga_2035.cards (participant_id) on delete restrict,
  constraint card_photos_participant_same_session_fkey
    foreign key (session_id, participant_id)
    references pisga_2035.participants (session_id, id) on delete restrict
);
create index card_photos_session_idx on pisga_2035.card_photos (session_id);

create table pisga_2035.draws (
  session_id       uuid primary key references pisga_2035.sessions (id) on delete restrict,
  created_at       timestamptz not null default now(),
  eligible_count   integer not null check (eligible_count >= 1),
  pair_count       integer not null check (pair_count >= 0),
  trio_count       integer not null check (trio_count in (0, 1)),
  unmatched_count  integer not null check (unmatched_count in (0, 1)),
  constraint draws_counts_add_up
    check (eligible_count = pair_count * 2 + trio_count * 3 + unmatched_count)
);

create table pisga_2035.groups (
  id          uuid primary key default gen_random_uuid(),
  session_id  uuid not null references pisga_2035.draws (session_id) on delete restrict,
  ordinal     integer not null check (ordinal >= 1),
  size        integer not null check (size in (2, 3)),
  constraint groups_session_id_id_key unique (session_id, id),
  constraint groups_session_ordinal_key unique (session_id, ordinal)
);

create table pisga_2035.group_members (
  session_id      uuid not null,
  group_id        uuid not null,
  participant_id  uuid not null,
  constraint group_members_pkey primary key (session_id, participant_id),
  constraint group_members_group_same_session_fkey
    foreign key (session_id, group_id)
    references pisga_2035.groups (session_id, id) on delete restrict,
  constraint group_members_participant_same_session_fkey
    foreign key (session_id, participant_id)
    references pisga_2035.participants (session_id, id) on delete restrict
);
create index group_members_group_idx on pisga_2035.group_members (group_id);

-- Fixed-window counters for the API's own rate limiting. Buckets hold a keyed
-- hash, never a raw IP address.
create table pisga_2035.rate_limits (
  bucket        text not null check (char_length(bucket) between 1 and 120),
  window_start  timestamptz not null,
  hits          integer not null check (hits >= 1),
  constraint rate_limits_pkey primary key (bucket, window_start)
);

-- ---------------------------------------------------------------------
-- Row Level Security as defence in depth.
-- RLS is ON with NO policies: nobody but the table owner can read or write
-- rows, even if a table privilege were granted by mistake later.
-- No role (anon, authenticated, service_role, pisga_2035_api) has any table
-- privilege here; all access goes through the SECURITY DEFINER functions below.
-- ---------------------------------------------------------------------
alter table pisga_2035.sessions       enable row level security;
alter table pisga_2035.participants   enable row level security;
alter table pisga_2035.cards          enable row level security;
alter table pisga_2035.card_photos    enable row level security;
alter table pisga_2035.draws          enable row level security;
alter table pisga_2035.groups         enable row level security;
alter table pisga_2035.group_members  enable row level security;
alter table pisga_2035.rate_limits    enable row level security;

-- ---------------------------------------------------------------------
-- Immutability: a submitted card and a finished draw can never be changed.
-- ---------------------------------------------------------------------
create function pisga_2035._forbid_update()
returns trigger
language plpgsql
set search_path = pisga_2035, pg_temp
as $$
begin
  raise exception 'pisga_2035: % rows are immutable', tg_table_name
    using errcode = 'restrict_violation';
end
$$;

create trigger cards_immutable before update on pisga_2035.cards
  for each row execute function pisga_2035._forbid_update();
create trigger card_photos_immutable before update on pisga_2035.card_photos
  for each row execute function pisga_2035._forbid_update();
create trigger draws_immutable before update on pisga_2035.draws
  for each row execute function pisga_2035._forbid_update();
create trigger groups_immutable before update on pisga_2035.groups
  for each row execute function pisga_2035._forbid_update();
create trigger group_members_immutable before update on pisga_2035.group_members
  for each row execute function pisga_2035._forbid_update();

-- ---------------------------------------------------------------------
-- Internal helpers (not granted to the API role)
-- ---------------------------------------------------------------------

-- Random code over a 32-character alphabet without look-alike characters
-- (no I, O, 0, 1). Randomness comes from gen_random_uuid() (cryptographically
-- strong, built in); only bytes 9..15 of each UUID are used because they carry
-- no fixed version/variant bits in their low five bits.
create function pisga_2035._random_code(p_len integer)
returns text
language plpgsql
volatile
set search_path = pisga_2035, pg_temp
as $$
declare
  c_alphabet constant text := 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  v_bytes bytea := ''::bytea;
  v_out text := '';
begin
  if p_len < 1 or p_len > 28 then
    raise exception 'pisga_2035: unsupported code length %', p_len;
  end if;
  while octet_length(v_bytes) < p_len loop
    v_bytes := v_bytes || substring(uuid_send(gen_random_uuid()) from 10 for 7);
  end loop;
  for i in 0 .. p_len - 1 loop
    v_out := v_out || substr(c_alphabet, 1 + (get_byte(v_bytes, i) % 32), 1);
  end loop;
  return v_out;
end
$$;

create function pisga_2035._clean_name(p_name text)
returns text
language sql
immutable
set search_path = pisga_2035, pg_temp
as $$
  select btrim(regexp_replace(coalesce(p_name, ''), '\s+', ' ', 'g'));
$$;

create function pisga_2035._clean_answer(p_answer text)
returns text
language sql
immutable
set search_path = pisga_2035, pg_temp
as $$
  select regexp_replace(
           regexp_replace(replace(coalesce(p_answer, ''), E'\r\n', E'\n'), '^\s+', ''),
           '\s+$', '');
$$;

create function pisga_2035._duplicate_name_keys(p_session_id uuid)
returns text[]
language sql
stable
set search_path = pisga_2035, pg_temp
as $$
  select coalesce(array_agg(name_key), '{}')
  from (
    select name_key
    from participants
    where session_id = p_session_id
    group by name_key
    having count(*) > 1
  ) d;
$$;

create function pisga_2035._person(p_name text, p_short_code text, p_name_key text, p_dups text[])
returns jsonb
language sql
immutable
set search_path = pisga_2035, pg_temp
as $$
  select jsonb_build_object(
    'name', p_name,
    'shortCode', p_short_code,
    'showCode', p_name_key = any (p_dups)
  );
$$;

-- Whether a participant saved a photo with the card. A flag only: the image
-- itself is never part of a snapshot.
create function pisga_2035._has_photo(p_participant_id uuid)
returns boolean
language sql
stable
set search_path = pisga_2035, pg_temp
as $$
  select exists (select 1 from card_photos where participant_id = p_participant_id);
$$;

-- Snapshot for one participant: own card, own state, own partners (name, short
-- code and a "has a photo" flag). Never contains another participant's answers.
create function pisga_2035._me_snapshot(
  p_session pisga_2035.sessions,
  p_participant pisga_2035.participants,
  p_share_counts boolean
)
returns jsonb
language plpgsql
stable
set search_path = pisga_2035, pg_temp
as $$
declare
  v_dups text[] := _duplicate_name_keys(p_session.id);
  v_card cards%rowtype;
  v_group uuid;
  v_state text;
  v_partners jsonb := null;
  v_counts jsonb := null;
begin
  select * into v_card from cards where participant_id = p_participant.id;

  if p_session.status = 'open' then
    v_state := case when p_participant.submitted_at is null then 'joined' else 'submitted' end;
    if p_share_counts then
      select jsonb_build_object('joined', count(*), 'submitted', count(submitted_at))
        into v_counts
      from participants
      where session_id = p_session.id;
    end if;
  elsif p_participant.submitted_at is null then
    v_state := 'excluded';
  else
    select group_id into v_group
    from group_members
    where session_id = p_session.id and participant_id = p_participant.id;
    if v_group is null then
      v_state := 'unmatched';
    else
      v_state := 'assigned';
      select coalesce(
               jsonb_agg(
                 _person(o.display_name, o.short_code, o.name_key, v_dups)
                   || jsonb_build_object('hasPhoto', _has_photo(o.id))
                 order by o.joined_at, o.id),
               '[]'::jsonb)
        into v_partners
      from group_members m
      join participants o on o.id = m.participant_id
      where m.group_id = v_group and m.participant_id <> p_participant.id;
    end if;
  end if;

  return jsonb_build_object(
    'session', jsonb_build_object(
      'code', p_session.join_code,
      'title', p_session.title,
      'status', p_session.status,
      'channelId', p_session.channel_id,
      'revision', p_session.revision
    ),
    'me', _person(p_participant.display_name, p_participant.short_code, p_participant.name_key, v_dups)
          || jsonb_build_object('state', v_state, 'hasPhoto', _has_photo(p_participant.id)),
    'card', case when v_card.participant_id is null then null else jsonb_build_object(
      'answers', jsonb_build_array(v_card.answer_1, v_card.answer_2, v_card.answer_3, v_card.answer_4),
      'submittedAt', v_card.submitted_at
    ) end,
    'counts', v_counts,
    'partners', v_partners
  );
end
$$;

-- Snapshot for the facilitator: counters, names and statuses, groups after the
-- draw. Never contains answers.
create function pisga_2035._admin_snapshot(p_session pisga_2035.sessions)
returns jsonb
language plpgsql
stable
set search_path = pisga_2035, pg_temp
as $$
declare
  v_dups text[] := _duplicate_name_keys(p_session.id);
  v_counts jsonb;
  v_participants jsonb;
  v_draw draws%rowtype;
  v_draw_json jsonb := null;
  v_groups jsonb;
  v_unassigned jsonb;
begin
  select jsonb_build_object(
           'joined', count(*),
           'submitted', count(submitted_at),
           'filling', count(*) - count(submitted_at))
    into v_counts
  from participants
  where session_id = p_session.id;

  select coalesce(jsonb_agg(
           _person(p.display_name, p.short_code, p.name_key, v_dups)
             || jsonb_build_object('id', p.id, 'submitted', p.submitted_at is not null)
           order by p.joined_at, p.id), '[]'::jsonb)
    into v_participants
  from participants p
  where p.session_id = p_session.id;

  select * into v_draw from draws where session_id = p_session.id;
  if v_draw.session_id is not null then
    select coalesce(jsonb_agg(jsonb_build_object(
             'ordinal', g.ordinal,
             'size', g.size,
             'members', (
               select jsonb_agg(_person(p.display_name, p.short_code, p.name_key, v_dups) order by p.joined_at, p.id)
               from group_members m
               join participants p on p.id = m.participant_id
               where m.group_id = g.id
             )) order by g.ordinal), '[]'::jsonb)
      into v_groups
    from groups g
    where g.session_id = p_session.id;

    select coalesce(jsonb_agg(
             _person(p.display_name, p.short_code, p.name_key, v_dups)
               || jsonb_build_object('submitted', p.submitted_at is not null)
             order by p.joined_at, p.id), '[]'::jsonb)
      into v_unassigned
    from participants p
    where p.session_id = p_session.id
      and not exists (
        select 1 from group_members m
        where m.session_id = p.session_id and m.participant_id = p.id
      );

    v_draw_json := jsonb_build_object(
      'eligibleCount', v_draw.eligible_count,
      'pairCount', v_draw.pair_count,
      'trioCount', v_draw.trio_count,
      'unmatchedCount', v_draw.unmatched_count,
      'groups', v_groups,
      'unassigned', v_unassigned
    );
  end if;

  return jsonb_build_object(
    'session', jsonb_build_object(
      'id', p_session.id,
      'code', p_session.join_code,
      'title', p_session.title,
      'status', p_session.status,
      'channelId', p_session.channel_id,
      'revision', p_session.revision,
      'createdAt', p_session.created_at,
      'drawnAt', p_session.drawn_at
    ),
    'counts', v_counts,
    'participants', v_participants,
    'draw', v_draw_json
  );
end
$$;

-- ---------------------------------------------------------------------
-- API functions. SECURITY DEFINER, fixed search_path, EXECUTE granted only to
-- pisga_2035_api. Every function that changes membership, submission or the
-- draw locks the session row first (SELECT ... FOR UPDATE), always in the same
-- order, so a submission can never slip between "pick the eligible list" and
-- "close the session".
-- Authorisation (facilitator secret, participant token) is checked by the Edge
-- Function BEFORE it calls these functions; the functions enforce data rules.
-- ---------------------------------------------------------------------

create function pisga_2035.api_rate_limit(p_bucket text, p_limit integer, p_window_seconds integer)
returns boolean
language plpgsql
security definer
set search_path = pisga_2035, pg_temp
as $$
declare
  v_window timestamptz;
  v_hits integer;
begin
  if p_window_seconds < 1 or p_limit < 1 then
    raise exception 'pisga_2035: invalid rate limit parameters';
  end if;
  v_window := to_timestamp(floor(extract(epoch from clock_timestamp()) / p_window_seconds) * p_window_seconds);
  insert into rate_limits as r (bucket, window_start, hits)
  values (left(p_bucket, 120), v_window, 1)
  on conflict (bucket, window_start) do update set hits = r.hits + 1
  returning r.hits into v_hits;

  if random() < 0.02 then
    delete from rate_limits where window_start < now() - interval '1 day';
  end if;
  return v_hits <= p_limit;
end
$$;

-- Reads a counter without touching it: true while the bucket is under the limit.
create function pisga_2035.api_rate_check(p_bucket text, p_limit integer, p_window_seconds integer)
returns boolean
language plpgsql
stable
security definer
set search_path = pisga_2035, pg_temp
as $$
declare
  v_window timestamptz;
  v_hits integer;
begin
  if p_window_seconds < 1 or p_limit < 1 then
    raise exception 'pisga_2035: invalid rate limit parameters';
  end if;
  v_window := to_timestamp(floor(extract(epoch from clock_timestamp()) / p_window_seconds) * p_window_seconds);
  select hits into v_hits from rate_limits
   where bucket = left(p_bucket, 120) and window_start = v_window;
  return coalesce(v_hits, 0) < p_limit;
end
$$;

create function pisga_2035.api_create_session(p_title text)
returns jsonb
language plpgsql
security definer
set search_path = pisga_2035, pg_temp
as $$
declare
  v_title text := _clean_name(p_title);
  v_session sessions%rowtype;
  v_code text;
  v_attempt integer := 0;
begin
  if char_length(v_title) < 1 or char_length(v_title) > 80 then
    return jsonb_build_object('ok', false, 'code', 'INVALID_INPUT');
  end if;
  loop
    v_attempt := v_attempt + 1;
    v_code := _random_code(4);
    begin
      insert into sessions (join_code, title) values (v_code, v_title)
      returning * into v_session;
      exit;
    exception when unique_violation then
      if v_attempt >= 20 then
        raise;
      end if;
    end;
  end loop;
  return jsonb_build_object('ok', true, 'snapshot', _admin_snapshot(v_session));
end
$$;

create function pisga_2035.api_list_sessions()
returns jsonb
language sql
stable
security definer
set search_path = pisga_2035, pg_temp
as $$
  select jsonb_build_object('ok', true, 'sessions', coalesce(jsonb_agg(x.item order by x.created_at desc), '[]'::jsonb))
  from (
    select s.created_at,
           jsonb_build_object(
             'id', s.id,
             'code', s.join_code,
             'title', s.title,
             'status', s.status,
             'createdAt', s.created_at,
             'drawnAt', s.drawn_at
           ) as item
    from sessions s
    order by s.created_at desc
    limit 100
  ) x;
$$;

create function pisga_2035.api_admin_session(p_session_id uuid, p_known_revision bigint)
returns jsonb
language plpgsql
stable
security definer
set search_path = pisga_2035, pg_temp
as $$
declare
  v_session sessions%rowtype;
begin
  select * into v_session from sessions where id = p_session_id;
  if not found then
    return jsonb_build_object('ok', false, 'code', 'SESSION_NOT_FOUND');
  end if;
  if p_known_revision is not null and p_known_revision = v_session.revision then
    return jsonb_build_object('ok', true, 'unchanged', true, 'revision', v_session.revision);
  end if;
  return jsonb_build_object('ok', true, 'snapshot', _admin_snapshot(v_session));
end
$$;

-- Public view of a session: title, open/closed and one aggregate number.
create function pisga_2035.api_public_session(p_code text, p_known_revision bigint)
returns jsonb
language plpgsql
stable
security definer
set search_path = pisga_2035, pg_temp
as $$
declare
  v_session sessions%rowtype;
  v_ready bigint;
begin
  select * into v_session from sessions where join_code = p_code;
  if not found then
    return jsonb_build_object('ok', false, 'code', 'SESSION_NOT_FOUND');
  end if;
  if p_known_revision is not null and p_known_revision = v_session.revision then
    return jsonb_build_object('ok', true, 'unchanged', true, 'revision', v_session.revision);
  end if;
  select count(submitted_at) into v_ready from participants where session_id = v_session.id;
  return jsonb_build_object('ok', true, 'session', jsonb_build_object(
    'code', v_session.join_code,
    'title', v_session.title,
    'status', v_session.status,
    'channelId', v_session.channel_id,
    'revision', v_session.revision,
    'readyCount', v_ready
  ));
end
$$;

-- Join, or resume when the same browser token joins again (idempotent retry).
create function pisga_2035.api_join(
  p_code text,
  p_name text,
  p_token_hash text,
  p_share_counts boolean,
  p_max_participants integer
)
returns jsonb
language plpgsql
security definer
set search_path = pisga_2035, pg_temp
as $$
declare
  v_session sessions%rowtype;
  v_participant participants%rowtype;
  v_name text := _clean_name(p_name);
  v_count bigint;
  v_code text;
  v_attempt integer := 0;
begin
  if p_token_hash is null or p_token_hash !~ '^[0-9a-f]{64}$' then
    return jsonb_build_object('ok', false, 'code', 'UNAUTHORIZED');
  end if;

  select * into v_session from sessions where join_code = p_code for update;
  if not found then
    return jsonb_build_object('ok', false, 'code', 'SESSION_NOT_FOUND');
  end if;

  select * into v_participant
  from participants
  where session_id = v_session.id and resume_token_hash = p_token_hash;
  if found then
    return jsonb_build_object('ok', true, 'resumed', true,
      'snapshot', _me_snapshot(v_session, v_participant, p_share_counts));
  end if;

  if v_session.status <> 'open' then
    return jsonb_build_object('ok', false, 'code', 'SESSION_CLOSED');
  end if;
  if char_length(v_name) < 1 or char_length(v_name) > 40 then
    return jsonb_build_object('ok', false, 'code', 'INVALID_INPUT');
  end if;

  select count(*) into v_count from participants where session_id = v_session.id;
  if v_count >= least(greatest(coalesce(p_max_participants, 300), 1), 900) then
    return jsonb_build_object('ok', false, 'code', 'SESSION_FULL');
  end if;

  loop
    v_attempt := v_attempt + 1;
    v_code := _random_code(2);
    exit when not exists (
      select 1 from participants where session_id = v_session.id and short_code = v_code
    );
    if v_attempt >= 200 then
      raise exception 'pisga_2035: could not allocate a short code';
    end if;
  end loop;

  insert into participants (session_id, display_name, name_key, short_code, resume_token_hash)
  values (v_session.id, v_name, lower(v_name), v_code, p_token_hash)
  returning * into v_participant;

  update sessions set revision = revision + 1 where id = v_session.id
  returning * into v_session;

  return jsonb_build_object('ok', true, 'resumed', false,
    'snapshot', _me_snapshot(v_session, v_participant, p_share_counts));
end
$$;

create function pisga_2035.api_me(
  p_code text,
  p_token_hash text,
  p_known_revision bigint,
  p_share_counts boolean
)
returns jsonb
language plpgsql
stable
security definer
set search_path = pisga_2035, pg_temp
as $$
declare
  v_session sessions%rowtype;
  v_participant participants%rowtype;
begin
  select * into v_session from sessions where join_code = p_code;
  if not found then
    return jsonb_build_object('ok', false, 'code', 'SESSION_NOT_FOUND');
  end if;
  select * into v_participant
  from participants
  where session_id = v_session.id and resume_token_hash = p_token_hash;
  if not found then
    return jsonb_build_object('ok', false, 'code', 'UNAUTHORIZED');
  end if;
  if p_known_revision is not null and p_known_revision = v_session.revision then
    return jsonb_build_object('ok', true, 'unchanged', true, 'revision', v_session.revision);
  end if;
  return jsonb_build_object('ok', true,
    'snapshot', _me_snapshot(v_session, v_participant, p_share_counts));
end
$$;

-- Submit the card exactly once. A retry returns the stored card and never
-- creates a second one. Card and participant get the same server timestamp in
-- the same transaction.
create function pisga_2035.api_submit(
  p_code text,
  p_token_hash text,
  p_answer_1 text,
  p_answer_2 text,
  p_answer_3 text,
  p_answer_4 text,
  p_share_counts boolean,
  p_photo text
)
returns jsonb
language plpgsql
security definer
set search_path = pisga_2035, pg_temp
as $$
declare
  v_session sessions%rowtype;
  v_participant participants%rowtype;
  v_answers text[] := array[
    _clean_answer(p_answer_1), _clean_answer(p_answer_2),
    _clean_answer(p_answer_3), _clean_answer(p_answer_4)];
  v_now timestamptz := clock_timestamp();
  v_answer text;
begin
  select * into v_session from sessions where join_code = p_code for update;
  if not found then
    return jsonb_build_object('ok', false, 'code', 'SESSION_NOT_FOUND');
  end if;

  select * into v_participant
  from participants
  where session_id = v_session.id and resume_token_hash = p_token_hash;
  if not found then
    return jsonb_build_object('ok', false, 'code', 'UNAUTHORIZED');
  end if;

  if v_participant.submitted_at is not null then
    return jsonb_build_object('ok', true, 'alreadySubmitted', true,
      'snapshot', _me_snapshot(v_session, v_participant, p_share_counts));
  end if;

  if v_session.status <> 'open' then
    return jsonb_build_object('ok', false, 'code', 'SESSION_CLOSED');
  end if;

  foreach v_answer in array v_answers loop
    if char_length(v_answer) < 1 or char_length(v_answer) > 500 then
      return jsonb_build_object('ok', false, 'code', 'INVALID_INPUT');
    end if;
  end loop;

  if p_photo is not null and (
       char_length(p_photo) not between 100 and 140000
       or p_photo !~ '^data:image/jpeg;base64,[A-Za-z0-9+/]+={0,2}$') then
    return jsonb_build_object('ok', false, 'code', 'INVALID_INPUT');
  end if;

  insert into cards (participant_id, session_id, answer_1, answer_2, answer_3, answer_4, submitted_at)
  values (v_participant.id, v_session.id, v_answers[1], v_answers[2], v_answers[3], v_answers[4], v_now);

  if p_photo is not null then
    insert into card_photos (participant_id, session_id, image, created_at)
    values (v_participant.id, v_session.id, p_photo, v_now);
  end if;

  update participants set submitted_at = v_now where id = v_participant.id
  returning * into v_participant;

  update sessions set revision = revision + 1 where id = v_session.id
  returning * into v_session;

  return jsonb_build_object('ok', true, 'alreadySubmitted', false,
    'snapshot', _me_snapshot(v_session, v_participant, p_share_counts));
end
$$;

-- Photos one participant may see: their own, and after the draw those of the
-- other members of their group. Nobody else's, and nothing before the draw.
-- Fetched once by the browser; images are never part of a polled snapshot.
create function pisga_2035.api_photos(p_code text, p_token_hash text)
returns jsonb
language plpgsql
stable
security definer
set search_path = pisga_2035, pg_temp
as $$
declare
  v_session sessions%rowtype;
  v_participant participants%rowtype;
  v_group uuid;
  v_mine text;
  v_partners jsonb := '[]'::jsonb;
begin
  select * into v_session from sessions where join_code = p_code;
  if not found then
    return jsonb_build_object('ok', false, 'code', 'SESSION_NOT_FOUND');
  end if;
  select * into v_participant
  from participants
  where session_id = v_session.id and resume_token_hash = p_token_hash;
  if not found then
    return jsonb_build_object('ok', false, 'code', 'UNAUTHORIZED');
  end if;

  select image into v_mine from card_photos where participant_id = v_participant.id;

  if v_session.status = 'drawn' then
    select group_id into v_group
    from group_members
    where session_id = v_session.id and participant_id = v_participant.id;
    if v_group is not null then
      select coalesce(
               jsonb_agg(jsonb_build_object('shortCode', o.short_code, 'image', f.image) order by o.joined_at, o.id),
               '[]'::jsonb)
        into v_partners
      from group_members m
      join participants o on o.id = m.participant_id
      join card_photos f on f.participant_id = o.id
      where m.group_id = v_group and m.participant_id <> v_participant.id;
    end if;
  end if;

  return jsonb_build_object('ok', true, 'me', v_mine, 'partners', v_partners);
end
$$;

-- The draw. Runs once per session, atomically. Any error rolls everything back.
--   N = 0      -> NO_SUBMISSIONS, session stays open
--   N = 1      -> session closes, the single participant is "unmatched"
--   N even     -> pairs
--   N odd >= 3 -> one trio (the first three after shuffling), the rest pairs
create function pisga_2035.api_draw(p_session_id uuid, p_expected_revision bigint)
returns jsonb
language plpgsql
security definer
set search_path = pisga_2035, pg_temp
as $$
declare
  v_session sessions%rowtype;
  v_ids uuid[];
  v_n integer;
  v_pairs integer := 0;
  v_trios integer := 0;
  v_unmatched integer := 0;
  v_idx integer := 1;
  v_ordinal integer := 0;
  v_size integer;
  v_group uuid;
  v_members bigint;
  v_distinct bigint;
  v_bad_groups bigint;
begin
  select * into v_session from sessions where id = p_session_id for update;
  if not found then
    return jsonb_build_object('ok', false, 'code', 'SESSION_NOT_FOUND');
  end if;

  if v_session.status = 'drawn' then
    return jsonb_build_object('ok', true, 'alreadyDrawn', true,
      'snapshot', _admin_snapshot(v_session));
  end if;

  if p_expected_revision is null or p_expected_revision <> v_session.revision then
    return jsonb_build_object('ok', false, 'code', 'STALE_CONFIRMATION',
      'snapshot', _admin_snapshot(v_session));
  end if;

  select coalesce(array_agg(id order by random()), '{}')
    into v_ids
  from participants
  where session_id = v_session.id and submitted_at is not null;
  v_n := coalesce(array_length(v_ids, 1), 0);

  if v_n = 0 then
    return jsonb_build_object('ok', false, 'code', 'NO_SUBMISSIONS',
      'snapshot', _admin_snapshot(v_session));
  end if;

  if v_n = 1 then
    v_unmatched := 1;
  else
    v_trios := v_n % 2;
    v_pairs := (v_n - 3 * v_trios) / 2;
  end if;

  insert into draws (session_id, eligible_count, pair_count, trio_count, unmatched_count)
  values (v_session.id, v_n, v_pairs, v_trios, v_unmatched);

  if v_n >= 2 then
    while v_idx <= v_n loop
      v_ordinal := v_ordinal + 1;
      v_size := case when v_ordinal = 1 and v_trios = 1 then 3 else 2 end;
      insert into groups (session_id, ordinal, size)
      values (v_session.id, v_ordinal, v_size)
      returning id into v_group;
      insert into group_members (session_id, group_id, participant_id)
      select v_session.id, v_group, v_ids[i]
      from generate_series(v_idx, v_idx + v_size - 1) as i;
      v_idx := v_idx + v_size;
    end loop;
  end if;

  -- Verify the result before it can be committed.
  select count(*), count(distinct participant_id)
    into v_members, v_distinct
  from group_members
  where session_id = v_session.id;

  select count(*) into v_bad_groups
  from groups g
  where g.session_id = v_session.id
    and g.size <> (select count(*) from group_members m where m.group_id = g.id);

  if v_members <> (case when v_n >= 2 then v_n else 0 end)
     or v_distinct <> v_members
     or v_bad_groups <> 0
     or v_ordinal <> v_pairs + v_trios then
    raise exception 'pisga_2035: draw invariant violated (n=%, members=%, groups=%)', v_n, v_members, v_ordinal;
  end if;

  update sessions
     set status = 'drawn', drawn_at = clock_timestamp(), revision = revision + 1
   where id = v_session.id
  returning * into v_session;

  return jsonb_build_object('ok', true, 'alreadyDrawn', false,
    'snapshot', _admin_snapshot(v_session));
end
$$;

-- ---------------------------------------------------------------------
-- Privileges
-- Functions are executable by PUBLIC by default: take that away for every
-- function in this schema, then grant only the API entry points to the API role.
-- ---------------------------------------------------------------------
revoke all on all functions in schema pisga_2035 from public;
revoke all on all tables in schema pisga_2035 from public;

grant usage on schema pisga_2035 to pisga_2035_api;
grant execute on function pisga_2035.api_rate_limit(text, integer, integer) to pisga_2035_api;
grant execute on function pisga_2035.api_rate_check(text, integer, integer) to pisga_2035_api;
grant execute on function pisga_2035.api_create_session(text) to pisga_2035_api;
grant execute on function pisga_2035.api_list_sessions() to pisga_2035_api;
grant execute on function pisga_2035.api_admin_session(uuid, bigint) to pisga_2035_api;
grant execute on function pisga_2035.api_public_session(text, bigint) to pisga_2035_api;
grant execute on function pisga_2035.api_join(text, text, text, boolean, integer) to pisga_2035_api;
grant execute on function pisga_2035.api_me(text, text, bigint, boolean) to pisga_2035_api;
grant execute on function pisga_2035.api_submit(text, text, text, text, text, text, boolean, text) to pisga_2035_api;
grant execute on function pisga_2035.api_photos(text, text) to pisga_2035_api;
grant execute on function pisga_2035.api_draw(uuid, bigint) to pisga_2035_api;

-- Supabase's built-in API roles get nothing here. They have no USAGE on the
-- schema anyway; the explicit revoke documents the intent and survives a
-- future default-privilege change. The block is skipped where the roles do
-- not exist (plain PostgreSQL used for local tests).
do $$
declare
  v_role text;
begin
  foreach v_role in array array['anon', 'authenticated', 'service_role'] loop
    if exists (select 1 from pg_roles where rolname = v_role) then
      execute format('revoke all on schema pisga_2035 from %I', v_role);
      execute format('revoke all on all tables in schema pisga_2035 from %I', v_role);
      execute format('revoke all on all functions in schema pisga_2035 from %I', v_role);
    end if;
  end loop;
end
$$;
