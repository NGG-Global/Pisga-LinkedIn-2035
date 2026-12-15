// Runs once before the integration tests, against the LOCAL database only.
// It also performs the migration life-cycle check required by the spec:
// inventory before -> apply -> inventory after -> rollback -> inventory again.

import type { TestProject } from 'vitest/node';
import {
  adminUrl,
  applyMigration,
  applyRollback,
  connect,
  createDatabase,
  dropEverything,
  enableApiRole,
  inventory,
} from '../helpers/localDb.ts';

declare module 'vitest' {
  export interface ProvidedContext {
    lifecycle: {
      before: Record<string, string[]>;
      afterMigration: Record<string, string[]>;
      afterRollback: Record<string, string[]>;
    };
  }
}

export default async function setup(project: TestProject): Promise<void> {
  await dropEverything();
  await createDatabase();

  // Stand-ins for the roles and objects of the shared Supabase project, so the
  // tests can prove that the migration leaves them alone.
  const db = connect(adminUrl(), 1);
  try {
    for (const role of ['anon', 'authenticated', 'service_role']) {
      await db.unsafe(
        `do $$ begin if not exists (select 1 from pg_roles where rolname = '${role}') then create role ${role} nologin; end if; end $$`,
      );
    }
    await db.unsafe(`
      create table public.other_app_table (id integer primary key, note text);
      insert into public.other_app_table values (1, 'belongs to another application');
      alter table public.other_app_table enable row level security;
      create policy other_app_read on public.other_app_table for select to anon using (true);
      grant select on public.other_app_table to anon;
      create function public.other_app_function() returns integer language sql as 'select 42';
      create publication other_app_publication for table public.other_app_table;
    `);
  } finally {
    await db.end();
  }

  const before = await inventory();
  await applyMigration();
  const afterMigration = await inventory();
  await applyRollback();
  const afterRollback = await inventory();
  project.provide('lifecycle', { before, afterMigration, afterRollback });

  await applyMigration();
  await enableApiRole();
}
