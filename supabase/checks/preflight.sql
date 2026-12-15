-- =====================================================================
-- LinkedIn 2035 | Pisga — read-only checks for the shared project.
-- Nothing here changes anything.
-- The SQL editor shows the result of the last statement only, so run the
-- blocks one at a time: select a block with the mouse, then press Run.
-- =====================================================================

-- 1. Collision check. BEFORE the migration both queries must return 0 rows.
--    AFTER the migration each returns exactly 1 row.
select nspname as existing_schema from pg_namespace where nspname = 'pisga_2035';
select rolname as existing_role, rolcanlogin from pg_roles where rolname = 'pisga_2035_api';

-- 2. Inventory of everything that does NOT belong to this app.
--    Run it before and after the migration (and after a rollback) and compare:
--    the two results must be identical.
select 'schema' as kind, nspname as item
  from pg_namespace where nspname !~ '^pg_' and nspname <> 'pisga_2035'
union all
select 'role', rolname from pg_roles where rolname !~ '^pg_' and rolname <> 'pisga_2035_api'
union all
select 'extension', extname from pg_extension
union all
select 'publication', pubname from pg_publication
union all
select 'publication table', pubname || ':' || schemaname || '.' || tablename from pg_publication_tables
union all
select 'relation', n.nspname || '.' || c.relname || ':' || c.relkind::text
  from pg_class c join pg_namespace n on n.oid = c.relnamespace
 where n.nspname !~ '^pg_' and n.nspname not in ('information_schema', 'pisga_2035')
union all
select 'function', n.nspname || '.' || p.proname || '(' || pg_get_function_identity_arguments(p.oid) || ')'
  from pg_proc p join pg_namespace n on n.oid = p.pronamespace
 where n.nspname !~ '^pg_' and n.nspname not in ('information_schema', 'pisga_2035')
union all
select 'policy', schemaname || '.' || tablename || ':' || policyname
  from pg_policies where schemaname <> 'pisga_2035'
union all
select 'role setting', coalesce(r.rolname, '*') || ':' || array_to_string(s.setconfig, ',')
  from pg_db_role_setting s left join pg_roles r on r.oid = s.setrole
 where coalesce(r.rolname, '') <> 'pisga_2035_api'
order by 1, 2;

-- 3. What this app owns (after the migration).
select c.relkind::text as kind, c.relname as name, c.relrowsecurity as rls_enabled
  from pg_class c join pg_namespace n on n.oid = c.relnamespace
 where n.nspname = 'pisga_2035' and c.relkind in ('r', 'i')
 order by 1, 2;

select p.proname as function, p.prosecdef as security_definer,
       has_function_privilege('pisga_2035_api', p.oid, 'execute') as api_role_may_execute
  from pg_proc p join pg_namespace n on n.oid = p.pronamespace
 where n.nspname = 'pisga_2035'
 order by 1;

-- 4. Least privilege. Every row must show "false".
select r.rolname,
       has_schema_privilege(r.rolname, 'pisga_2035', 'usage') as schema_usage,
       has_table_privilege(r.rolname, 'pisga_2035.cards', 'select') as can_read_cards
  from pg_roles r
 where r.rolname in ('anon', 'authenticated');

-- 5. Size of the activity data (for the retention decision).
select (select count(*) from pisga_2035.sessions)     as sessions,
       (select count(*) from pisga_2035.participants) as participants,
       (select count(*) from pisga_2035.cards)        as cards,
       (select count(*) from pisga_2035.card_photos)  as photos,
       pg_size_pretty(sum(pg_total_relation_size(c.oid))) as total_size
  from pg_class c join pg_namespace n on n.oid = c.relnamespace
 where n.nspname = 'pisga_2035' and c.relkind = 'r';

-- 6. Size of the whole database. On the Free plan the allowance is shared by
--    every application in the project, so check it before and after an event.
select pg_size_pretty(pg_database_size(current_database())) as whole_database;
