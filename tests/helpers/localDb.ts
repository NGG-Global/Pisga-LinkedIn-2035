// Helpers for the LOCAL PostgreSQL used by development and tests.
// They refuse to run against anything that is not a loopback address, so a
// mistyped environment variable can never point them at the shared project.

import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import postgres from 'postgres';

export const MIGRATION_FILE = fileURLToPath(
  new URL('../../supabase/migrations/20261215120000_pisga_2035_init.sql', import.meta.url),
);
export const ROLLBACK_FILE = fileURLToPath(new URL('../../supabase/rollback/pisga_2035_rollback.sql', import.meta.url));

export const LOCAL_DB_NAME = 'pisga_local';
export const LOCAL_API_PASSWORD = 'local-dev-only';

export function adminBaseUrl(): URL {
  const url = new URL(process.env.PISGA_LOCAL_ADMIN_DB_URL ?? 'postgres://postgres@127.0.0.1:54329/postgres');
  if (!['127.0.0.1', 'localhost', '[::1]', '::1'].includes(url.hostname)) {
    throw new Error(`Refusing to run local database helpers against non-local host "${url.hostname}".`);
  }
  return url;
}

export function adminUrl(database = LOCAL_DB_NAME): string {
  const url = adminBaseUrl();
  url.pathname = `/${database}`;
  return url.toString();
}

/** Connection string of the restricted API role, as the Edge Function would use it. */
export function apiUrl(database = LOCAL_DB_NAME): string {
  const url = adminBaseUrl();
  url.username = 'pisga_2035_api';
  url.password = LOCAL_API_PASSWORD;
  url.pathname = `/${database}`;
  return url.toString();
}

export function connect(url: string, max = 2) {
  return postgres(url, { prepare: false, max, onnotice: () => {}, idle_timeout: 5 });
}

export async function dropEverything(): Promise<void> {
  const root = connect(adminUrl('postgres'), 1);
  try {
    await root.unsafe(`drop database if exists ${LOCAL_DB_NAME} with (force)`);
    await root.unsafe('drop role if exists pisga_2035_api');
  } finally {
    await root.end();
  }
}

export async function createDatabase(): Promise<void> {
  const root = connect(adminUrl('postgres'), 1);
  try {
    await root.unsafe(`create database ${LOCAL_DB_NAME}`);
  } finally {
    await root.end();
  }
}

export async function databaseReady(): Promise<boolean> {
  const root = connect(adminUrl('postgres'), 1);
  try {
    const rows = await root`select 1 from pg_database where datname = ${LOCAL_DB_NAME}`;
    if (rows.length === 0) return false;
  } finally {
    await root.end();
  }
  const db = connect(adminUrl(), 1);
  try {
    const rows = await db`select 1 from pg_namespace where nspname = 'pisga_2035'`;
    return rows.length > 0;
  } finally {
    await db.end();
  }
}

/** Applies a SQL file as one transaction, the way the README tells operators to. */
async function runFile(file: string, transform: (sqlText: string) => string = (s) => s): Promise<void> {
  const text = transform(await readFile(file, 'utf8'));
  const db = connect(adminUrl(), 1);
  try {
    await db.begin(async (tx) => {
      await tx.unsafe(text);
    });
  } finally {
    await db.end();
  }
}

export async function applyMigration(): Promise<void> {
  await runFile(MIGRATION_FILE);
}

export async function applyRollback(): Promise<void> {
  // Same substitution an operator makes in the SQL editor.
  await runFile(ROLLBACK_FILE, (text) => text.replace(":'confirm', true)", "'pisga_2035', true)"));
}

export async function enableApiRole(): Promise<void> {
  const db = connect(adminUrl(), 1);
  try {
    await db.unsafe(`alter role pisga_2035_api with login password '${LOCAL_API_PASSWORD}'`);
  } finally {
    await db.end();
  }
}

/** Everything a careless migration could disturb outside its own schema. */
export async function inventory(): Promise<Record<string, string[]>> {
  const db = connect(adminUrl(), 1);
  try {
    const list = async (query: string) => (await db.unsafe(query)).map((row) => String(row.item));
    return {
      schemas: await list(`select nspname as item from pg_namespace where nspname !~ '^pg_' order by 1`),
      roles: await list(`select rolname as item from pg_roles where rolname !~ '^pg_' order by 1`),
      extensions: await list(`select extname as item from pg_extension order by 1`),
      publications: await list(`select pubname as item from pg_publication order by 1`),
      publicationTables: await list(
        `select pubname || ':' || schemaname || '.' || tablename as item from pg_publication_tables order by 1`,
      ),
      relationsOutsideSchema: await list(
        `select n.nspname || '.' || c.relname || ':' || c.relkind::text as item
           from pg_class c join pg_namespace n on n.oid = c.relnamespace
          where n.nspname !~ '^pg_' and n.nspname not in ('information_schema', 'pisga_2035') order by 1`,
      ),
      functionsOutsideSchema: await list(
        `select n.nspname || '.' || p.proname || '(' || pg_get_function_identity_arguments(p.oid) || ')' as item
           from pg_proc p join pg_namespace n on n.oid = p.pronamespace
          where n.nspname !~ '^pg_' and n.nspname not in ('information_schema', 'pisga_2035') order by 1`,
      ),
      policiesOutsideSchema: await list(
        `select schemaname || '.' || tablename || ':' || policyname as item from pg_policies
          where schemaname <> 'pisga_2035' order by 1`,
      ),
      eventTriggers: await list(`select evtname as item from pg_event_trigger order by 1`),
      databaseSettings: await list(
        `select coalesce(r.rolname, '*') || ':' || array_to_string(s.setconfig, ',') as item
           from pg_db_role_setting s left join pg_roles r on r.oid = s.setrole
          where coalesce(r.rolname, '') <> 'pisga_2035_api' order by 1`,
      ),
    };
  } finally {
    await db.end();
  }
}

/** Makes sure a usable local database exists. Reuses an existing one unless `fresh`. */
export async function ensureLocalDatabase(fresh = false): Promise<void> {
  if (!fresh && (await databaseReady())) return;
  await dropEverything();
  await createDatabase();
  await applyMigration();
  await enableApiRole();
}
