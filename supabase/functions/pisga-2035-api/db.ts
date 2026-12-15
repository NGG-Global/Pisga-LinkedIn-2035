// Gateway from the API core to the pisga_2035.api_* SQL functions.
// It accepts any postgres.js-compatible tagged-template client, so the Deno
// entry point and the Node development server share this file.

import type { ActivityDb, DbResult } from './core.ts';

/**
 * Driver settings every postgres.js client of this API must use.
 *
 * The shared pooler in transaction mode supports neither prepared statements
 * nor query pipelining. postgres.js pipelines by default: a query without
 * parameters is sent on a connection that is still waiting for an earlier
 * answer, and Supabase documents that this "can hang queries or return
 * mismatched rows". Here that would mean one person receiving another
 * person's data. max_pipeline 0 gives every query a connection of its own
 * (see src/connection.js of postgres 3.4.x; the option is missing from the
 * package's type definitions). It breaks sql.begin(), which this API does not
 * use: every operation is a single call to one SQL function.
 */
export const POOLER_SAFE_OPTIONS = { prepare: false, max_pipeline: 0 } as const;

/** The small part of the postgres.js client that this module needs. */
export type SqlClient = (strings: TemplateStringsArray, ...values: never[]) => PromiseLike<Array<Record<string, unknown>>>;

type Sql = (strings: TemplateStringsArray, ...values: unknown[]) => PromiseLike<Array<Record<string, unknown>>>;

function first(rows: Array<Record<string, unknown>>): DbResult {
  const value = rows[0]?.r;
  // postgres.js parses jsonb for us; tolerate drivers that hand back text.
  return (typeof value === 'string' ? JSON.parse(value) : value) as DbResult;
}

export function createActivityDb(client: SqlClient): ActivityDb {
  const sql = client as unknown as Sql;
  return {
    async ping() {
      await sql`select 1 as r`;
    },
    async rateLimit(bucket, limit, windowSeconds) {
      const rows = await sql`select pisga_2035.api_rate_limit(${bucket}::text, ${limit}::integer, ${windowSeconds}::integer) as r`;
      return rows[0]?.r === true;
    },
    async rateCheck(bucket, limit, windowSeconds) {
      const rows = await sql`select pisga_2035.api_rate_check(${bucket}::text, ${limit}::integer, ${windowSeconds}::integer) as r`;
      return rows[0]?.r === true;
    },
    async createSession(title) {
      return first(await sql`select pisga_2035.api_create_session(${title}::text) as r`);
    },
    async listSessions() {
      return first(await sql`select pisga_2035.api_list_sessions() as r`);
    },
    async adminSession(sessionId, knownRevision) {
      return first(await sql`select pisga_2035.api_admin_session(${sessionId}::uuid, ${knownRevision}::bigint) as r`);
    },
    async publicSession(code, knownRevision) {
      return first(await sql`select pisga_2035.api_public_session(${code}::text, ${knownRevision}::bigint) as r`);
    },
    async join(code, name, tokenHash, shareCounts, maxParticipants) {
      return first(
        await sql`select pisga_2035.api_join(${code}::text, ${name}::text, ${tokenHash}::text, ${shareCounts}::boolean, ${maxParticipants}::integer) as r`,
      );
    },
    async me(code, tokenHash, knownRevision, shareCounts) {
      return first(
        await sql`select pisga_2035.api_me(${code}::text, ${tokenHash}::text, ${knownRevision}::bigint, ${shareCounts}::boolean) as r`,
      );
    },
    async submit(code, tokenHash, answers, shareCounts, photo) {
      return first(
        await sql`select pisga_2035.api_submit(${code}::text, ${tokenHash}::text, ${answers[0]}::text, ${answers[1]}::text, ${answers[2]}::text, ${answers[3]}::text, ${shareCounts}::boolean, ${photo}::text) as r`,
      );
    },
    async photos(code, tokenHash) {
      return first(await sql`select pisga_2035.api_photos(${code}::text, ${tokenHash}::text) as r`);
    },
    async draw(sessionId, expectedRevision) {
      return first(await sql`select pisga_2035.api_draw(${sessionId}::uuid, ${expectedRevision}::bigint) as r`);
    },
  };
}
