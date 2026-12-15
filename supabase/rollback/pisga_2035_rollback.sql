-- =====================================================================
-- LinkedIn 2035 | Pisga — targeted rollback
--
-- Removes ONLY what 20261215120000_pisga_2035_init.sql created:
--   * schema pisga_2035 with everything inside it
--   * role   pisga_2035_api
--
-- This file is deliberately kept OUTSIDE supabase/migrations so that no tool
-- applies it automatically.
--
-- !! It deletes the activity data (names and card answers). Export a backup
-- !! first and get the product owner's approval:
--   pg_dump "$DB_URL" --schema=pisga_2035 --no-owner --file=pisga_2035_backup.sql
--
-- Run it as one transaction:
--   psql "$DB_URL" --single-transaction -v ON_ERROR_STOP=1 \
--        -v confirm=pisga_2035 -f supabase/rollback/pisga_2035_rollback.sql
-- In the Supabase SQL editor, replace :'confirm' in the first statement with 'pisga_2035'.
-- =====================================================================

select set_config('pisga_2035.rollback_confirm', :'confirm', true);

do $$
begin
  if current_setting('pisga_2035.rollback_confirm', true) is distinct from 'pisga_2035' then
    raise exception 'Rollback not confirmed. Pass -v confirm=pisga_2035 after taking a backup.';
  end if;
end
$$;

-- No CASCADE on purpose: if another application ever created an object that
-- depends on this schema, the drop fails and nothing is removed.
drop function if exists pisga_2035.api_draw(uuid, bigint);
drop function if exists pisga_2035.api_photos(text, text);
drop function if exists pisga_2035.api_submit(text, text, text, text, text, text, boolean, text);
drop function if exists pisga_2035.api_me(text, text, bigint, boolean);
drop function if exists pisga_2035.api_join(text, text, text, boolean, integer);
drop function if exists pisga_2035.api_public_session(text, bigint);
drop function if exists pisga_2035.api_admin_session(uuid, bigint);
drop function if exists pisga_2035.api_list_sessions();
drop function if exists pisga_2035.api_create_session(text);
drop function if exists pisga_2035.api_rate_check(text, integer, integer);
drop function if exists pisga_2035.api_rate_limit(text, integer, integer);
drop function if exists pisga_2035._admin_snapshot(pisga_2035.sessions);
drop function if exists pisga_2035._me_snapshot(pisga_2035.sessions, pisga_2035.participants, boolean);
drop function if exists pisga_2035._has_photo(uuid);
drop function if exists pisga_2035._person(text, text, text, text[]);
drop function if exists pisga_2035._duplicate_name_keys(uuid);
drop function if exists pisga_2035._clean_answer(text);
drop function if exists pisga_2035._clean_name(text);
drop function if exists pisga_2035._random_code(integer);

drop table if exists pisga_2035.rate_limits;
drop table if exists pisga_2035.group_members;
drop table if exists pisga_2035.groups;
drop table if exists pisga_2035.draws;
drop table if exists pisga_2035.card_photos;
drop table if exists pisga_2035.cards;
drop table if exists pisga_2035.participants;
drop table if exists pisga_2035.sessions;

drop function if exists pisga_2035._forbid_update();

drop schema if exists pisga_2035;

do $$
begin
  if exists (select 1 from pg_roles where rolname = 'pisga_2035_api') then
    drop role pisga_2035_api;
  end if;
end
$$;
