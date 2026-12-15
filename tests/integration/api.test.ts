// Integration tests: the real API handler against a real (local) PostgreSQL
// database with the real migration applied, connected as the restricted role.

import { randomBytes } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';
import { ADMIN_SECRET, ORIGIN, createHarness, newToken, type Harness } from './harness.ts';

let h: Harness;

beforeAll(() => {
  h = createHarness();
});
afterAll(async () => {
  await h.close();
});

/** A data URL shaped like the browser's downscaled JPEG (the server checks the shape, not the picture). */
const jpeg = (bytes = 600) =>
  'data:image/jpeg;base64,' + Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), randomBytes(bytes)]).toString('base64');

const names = (n: number) => Array.from({ length: n }, (_, i) => `משתתף ${i + 1}`);

async function sessionWithSubmissions(n: number, extraNotSubmitted = 0) {
  const session = await h.createSession();
  const people = await h.joinMany(session.code, names(n + extraNotSubmitted));
  for (const person of people.slice(0, n)) {
    const result = await h.submit(session.code, person.token);
    expect(result.status).toBe(200);
  }
  return { session, people, submitted: people.slice(0, n), late: people.slice(n) };
}

describe('migration footprint on a shared project', () => {
  it('adds only the schema and the role, and the rollback restores the exact previous state', () => {
    const { before, afterMigration, afterRollback } = inject('lifecycle');
    const added = (key: string) => afterMigration[key].filter((item) => !before[key].includes(item));
    const removed = (key: string) => before[key].filter((item) => !afterMigration[key].includes(item));

    expect(added('schemas')).toEqual(['pisga_2035']);
    expect(added('roles')).toEqual(['pisga_2035_api']);
    for (const key of Object.keys(before)) {
      expect(removed(key), `${key} must lose nothing`).toEqual([]);
      if (key !== 'schemas' && key !== 'roles') expect(added(key), `${key} must gain nothing`).toEqual([]);
    }
    expect(afterRollback).toEqual(before);
  });

  it('leaves the other application untouched and readable', async () => {
    const rows = await h.admin`select note from public.other_app_table`;
    expect(rows[0].note).toBe('belongs to another application');
    const pubs = await h.admin`select tablename from pg_publication_tables where schemaname = 'pisga_2035'`;
    expect(pubs).toHaveLength(0);
  });

  it('gives the API role nothing but EXECUTE on the api_ functions', async () => {
    await expect(h.sql`select * from pisga_2035.cards`).rejects.toThrow(/permission denied/);
    await expect(h.sql`select * from pisga_2035.participants`).rejects.toThrow(/permission denied/);
    await expect(h.sql`delete from pisga_2035.sessions`).rejects.toThrow(/permission denied/);
    await expect(h.sql`select * from pisga_2035.card_photos`).rejects.toThrow(/permission denied/);
    await expect(h.sql`select pisga_2035._random_code(4)`).rejects.toThrow(/permission denied/);
    await expect(h.sql`create table pisga_2035.sneaky (id int)`).rejects.toThrow(/permission denied/);
    await expect(h.sql`select * from public.other_app_table`).rejects.toThrow(/permission denied/);
  });

  it('gives anon, authenticated and service_role no way into the schema', async () => {
    for (const role of ['anon', 'authenticated', 'service_role']) {
      const rows = await h.admin`
        select has_schema_privilege(${role}, 'pisga_2035', 'usage') as usage,
               has_function_privilege(${role}, 'pisga_2035.api_draw(uuid, bigint)', 'execute') as exec,
               has_table_privilege(${role}, 'pisga_2035.cards', 'select') as sel`;
      expect(rows[0]).toEqual({ usage: false, exec: false, sel: false });
    }
    const rls = await h.admin`
      select count(*)::int as n from pg_class c join pg_namespace n on n.oid = c.relnamespace
      where n.nspname = 'pisga_2035' and c.relkind = 'r' and not c.relrowsecurity`;
    expect(rls[0].n).toBe(0);
  });
});

describe('facilitator authorisation', () => {
  it('rejects every admin route without a valid token', async () => {
    const session = await h.createSession();
    const routes: Array<[string, string, unknown?]> = [
      ['GET', '/admin/sessions'],
      ['POST', '/sessions', { title: 'x' }],
      ['GET', `/admin/sessions/${session.id}`],
      ['POST', `/admin/sessions/${session.id}/draw`, { expectedRevision: 1 }],
    ];
    const good = await h.login();
    const tampered = good.slice(0, -2) + (good.endsWith('A') ? 'BB' : 'AA');
    const [version, expiry, nonce, signature] = good.split('.');
    const extended = [version, String(Number(expiry) + 9999), nonce, signature].join('.');
    for (const [method, path, body] of routes) {
      for (const admin of [undefined, 'nonsense', tampered, extended, ADMIN_SECRET]) {
        const result = await h.call(method, path, { admin, body });
        expect(result.status, `${method} ${path}`).toBe(401);
        expect(result.body.error.code).toBe('UNAUTHORIZED');
      }
    }
  });

  it('rejects a wrong secret and never returns a token for it', async () => {
    const result = await h.call('POST', '/admin/login', { body: { secret: 'wrong-secret-wrong-secret' }, ip: '192.0.2.10' });
    expect(result.status).toBe(401);
    expect(result.body.token).toBeUndefined();
  });

  it('expires the admin token', async () => {
    const token = await h.login();
    h.clock.offsetMs = 61 * 60_000;
    try {
      const result = await h.call('GET', '/admin/sessions', { admin: token });
      expect(result.status).toBe(401);
    } finally {
      h.clock.offsetMs = 0;
    }
  });

  it('rate-limits login attempts per address', async () => {
    const statuses: number[] = [];
    for (let i = 0; i < 10; i += 1) {
      statuses.push((await h.call('POST', '/admin/login', { body: { secret: 'guess-number-' + i }, ip: '192.0.2.77' })).status);
    }
    expect(statuses.slice(0, 8).every((s) => s === 401)).toBe(true);
    expect(statuses.slice(8)).toEqual([429, 429]);
    // Even the right secret is refused from that address until the window passes.
    const blocked = await h.call('POST', '/admin/login', { body: { secret: ADMIN_SECRET }, ip: '192.0.2.77' });
    expect(blocked.status).toBe(429);
  });

  it('fails closed when the facilitator secret is not configured', async () => {
    const broken = createHarness({ adminSecret: 'short' });
    try {
      const health = await broken.call('GET', '/health');
      expect(health.body).toMatchObject({ ok: true, status: 'not_ready', configured: false, database: 'ok' });
      expect((await h.call('GET', '/health')).body).toMatchObject({ ok: true, status: 'ok', configured: true, database: 'ok' });
      const login = await broken.call('POST', '/admin/login', { body: { secret: 'short' } });
      expect(login.status).toBe(500);
      const join = await broken.call('POST', '/sessions/ABCD/join', { token: newToken(), body: { name: 'x' } });
      expect(join.status).toBe(500);
    } finally {
      await broken.close();
    }
  });
});

describe('join', () => {
  it('creates a participant once and resumes on retry with the same token', async () => {
    const session = await h.createSession();
    const token = newToken();
    const first = await h.call('POST', `/sessions/${session.code}/join`, { token, body: { name: '  דנה  ' } });
    const retry = await h.call('POST', `/sessions/${session.code}/join`, { token, body: { name: 'דנה' } });
    const renamed = await h.call('POST', `/sessions/${session.code}/join`, { token, body: { name: 'שם אחר' } });
    expect(first.status).toBe(200);
    expect(first.body.resumed).toBe(false);
    expect(first.body.snapshot.me).toMatchObject({ name: 'דנה', state: 'joined', showCode: false });
    expect(retry.body.resumed).toBe(true);
    expect(retry.body.snapshot.me).toEqual(first.body.snapshot.me);
    expect(renamed.body.snapshot.me.name).toBe('דנה');
    const snapshot = await h.adminSnapshot(session.id);
    expect(snapshot.counts).toEqual({ joined: 1, submitted: 0, filling: 1 });
  });

  it('allows identical names and marks them with distinct short codes', async () => {
    const session = await h.createSession();
    const [a, b, c] = await h.joinMany(session.code, ['דנה', 'דנה', 'Michael']);
    const me = async (token: string) => (await h.call('GET', `/sessions/${session.code}/me`, { token })).body.snapshot.me;
    const [ma, mb, mc] = [await me(a.token), await me(b.token), await me(c.token)];
    expect(ma.showCode).toBe(true);
    expect(mb.showCode).toBe(true);
    expect(mc.showCode).toBe(false);
    expect(ma.shortCode).not.toBe(mb.shortCode);
    expect(ma.shortCode).toMatch(/^[A-HJ-NP-Z2-9]{2}$/);
  });

  it('validates the name and the token', async () => {
    const session = await h.createSession();
    const path = `/sessions/${session.code}/join`;
    expect((await h.call('POST', path, { token: newToken(), body: { name: '   ' } })).body.error.code).toBe('INVALID_INPUT');
    expect((await h.call('POST', path, { token: newToken(), body: { name: 'x'.repeat(41) } })).body.error.code).toBe('INVALID_INPUT');
    expect((await h.call('POST', path, { token: newToken(), body: { name: 42 } })).body.error.code).toBe('INVALID_INPUT');
    expect((await h.call('POST', path, { token: newToken(), rawBody: '{not json' })).body.error.code).toBe('INVALID_INPUT');
    expect((await h.call('POST', path, { token: 'short', body: { name: 'דנה' } })).status).toBe(401);
    expect((await h.call('POST', path, { body: { name: 'דנה' } })).status).toBe(401);
    expect((await h.call('POST', path, { token: newToken(), body: { name: 'א'.repeat(40) } })).status).toBe(200);
    expect((await h.call('POST', path, { token: newToken(), rawBody: JSON.stringify({ name: 'x', pad: 'y'.repeat(40_000) }) })).status).toBe(400);
  });

  it('reports unknown and malformed codes the same way, and accepts lower case', async () => {
    const session = await h.createSession();
    expect(session.code).toMatch(/^[A-HJ-NP-Z2-9]{4}$/);
    expect((await h.call('GET', '/sessions/ZZZZZZZZ/public')).status).toBe(404);
    expect((await h.call('GET', '/sessions/ZZ/public')).status).toBe(404);
    expect((await h.call('GET', "/sessions/x'--/public")).status).toBe(404);
    const lower = await h.call('GET', `/sessions/${session.code.toLowerCase()}/public`);
    expect(lower.status).toBe(200);
    expect(lower.body.session).toMatchObject({ code: session.code, status: 'open', readyCount: 0 });
    expect(Object.keys(lower.body.session).sort()).toEqual(['channelId', 'code', 'readyCount', 'revision', 'status', 'title']);
  });

  it('slows down guessing of the four-character code and never confirms a guess to a blocked address', async () => {
    const session = await h.createSession();
    const ip = '203.0.113.50';
    const wrong = ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H'].flatMap((x) => ['2', '3', '4', '5', '6'].map((y) => `${x}${y}`));
    const statuses: number[] = [];
    for (const pair of wrong) {
      // "1" and "0" are not in the alphabet, so these codes can never exist
      statuses.push((await h.call('GET', `/sessions/${pair}1${pair[0]}/public`, { ip })).status);
    }
    expect(statuses).toEqual(Array(40).fill(404));
    // The allowance is used up: the address is turned away, for a real code too.
    expect((await h.call('GET', '/sessions/QQ1Q/public', { ip })).status).toBe(429);
    expect((await h.call('GET', `/sessions/${session.code}/public`, { ip })).status).toBe(429);
    expect((await h.call('POST', `/sessions/${session.code}/join`, { ip, token: newToken(), body: { name: 'נחשן' } })).status).toBe(429);
    // Everyone else carries on, and a few typos do not lock a room out.
    expect((await h.call('GET', `/sessions/${session.code}/public`)).status).toBe(200);
    const room = '203.0.113.51';
    for (let i = 0; i < 5; i += 1) await h.call('GET', '/sessions/Q1Q1/public', { ip: room });
    expect((await h.call('GET', `/sessions/${session.code}/public`, { ip: room })).status).toBe(200);
  });

  it('does not tell a token holder whether a session code exists', async () => {
    const session = await h.createSession();
    const token = newToken();
    const known = await h.call('GET', `/sessions/${session.code}/me`, { token });
    const unknown = await h.call('GET', '/sessions/Q1Q1/me', { token });
    expect(known.status).toBe(401);
    expect(unknown.status).toBe(401);
    expect(unknown.body.error).toEqual(known.body.error);
    const photos = await h.call('GET', '/sessions/Q1Q1/me/photos', { token });
    expect(photos.status).toBe(401);
    const submit = await h.call('POST', '/sessions/Q1Q1/me/submit', { token, body: { answers: h.answers('x') } });
    expect(submit.status).toBe(401);
  });

  it('issues distinct four-character codes', async () => {
    const codes = new Set<string>();
    for (let i = 0; i < 40; i += 1) codes.add((await h.createSession(`סשן ${i}`)).code);
    expect(codes.size).toBe(40);
    for (const code of codes) expect(code).toMatch(/^[A-HJ-NP-Z2-9]{4}$/);
  });

  it('rate-limits joins and public lookups per address', async () => {
    const session = await h.createSession();
    const ip = '198.51.100.23';
    const results = await Promise.all(
      Array.from({ length: 250 }, () =>
        h.call('POST', `/sessions/${session.code}/join`, { token: newToken(), body: { name: 'עומס' }, ip }),
      ),
    );
    expect(results.filter((r) => r.status === 200)).toHaveLength(240);
    expect(results.filter((r) => r.status === 429)).toHaveLength(10);
    // Another address in the same room is not affected.
    const other = await h.call('POST', `/sessions/${session.code}/join`, { token: newToken(), body: { name: 'אחר' } });
    expect(other.status).toBe(200);
    expect((await h.adminSnapshot(session.id)).counts.joined).toBe(241);
  });

  it('enforces the participant cap', async () => {
    const small = createHarness({ maxParticipants: 2 });
    try {
      const session = await small.createSession();
      await small.joinMany(session.code, ['א', 'ב']);
      const third = await small.call('POST', `/sessions/${session.code}/join`, { token: newToken(), body: { name: 'ג' } });
      expect(third.status).toBe(409);
      expect(third.body.error.code).toBe('SESSION_FULL');
    } finally {
      await small.close();
    }
  });
});

describe('submit', () => {
  it('stores the card once; retries and double clicks return the same card', async () => {
    const session = await h.createSession();
    const [dana] = await h.joinMany(session.code, ['דנה']);
    const body = { answers: ['  תשובה 1 ', 'תשובה 2', 'שורה\r\nשנייה', 'תשובה 4\n\n'] };
    const path = `/sessions/${session.code}/me/submit`;
    const [a, b, c] = await Promise.all([
      h.call('POST', path, { token: dana.token, body }),
      h.call('POST', path, { token: dana.token, body }),
      h.call('POST', path, { token: dana.token, body: { answers: ['אחר', 'אחר', 'אחר', 'אחר'] } }),
    ]);
    expect([a.status, b.status, c.status]).toEqual([200, 200, 200]);
    expect([a, b, c].filter((r) => r.body.alreadySubmitted === false)).toHaveLength(1);
    const cards = await h.admin`
      select count(*)::int as n from pisga_2035.cards c
      join pisga_2035.sessions s on s.id = c.session_id where s.join_code = ${session.code}`;
    expect(cards[0].n).toBe(1);
    expect(a.body.snapshot.card).toEqual(b.body.snapshot.card);
    expect(a.body.snapshot.card).toEqual(c.body.snapshot.card);

    const sequential = createHarness();
    try {
      const s2 = await sequential.createSession();
      const [p] = await sequential.joinMany(s2.code, ['דנה']);
      const first = await sequential.call('POST', `/sessions/${s2.code}/me/submit`, { token: p.token, body });
      expect(first.body.snapshot.card.answers).toEqual(['תשובה 1', 'תשובה 2', 'שורה\nשנייה', 'תשובה 4']);
      expect(first.body.snapshot.me.state).toBe('submitted');
      const again = await sequential.call('POST', `/sessions/${s2.code}/me/submit`, { token: p.token, body: { answers: ['x', 'x', 'x', 'x'] } });
      expect(again.body.alreadySubmitted).toBe(true);
      expect(again.body.snapshot.card).toEqual(first.body.snapshot.card);
    } finally {
      await sequential.close();
    }
  });

  it('sets the card and participant timestamps to the same server time', async () => {
    const { session } = await sessionWithSubmissions(1);
    const rows = await h.admin`
      select p.submitted_at = c.submitted_at as same
      from pisga_2035.cards c join pisga_2035.participants p on p.id = c.participant_id
      join pisga_2035.sessions s on s.id = c.session_id where s.join_code = ${session.code}`;
    expect(rows[0].same).toBe(true);
  });

  it('rejects incomplete, empty and over-long answers', async () => {
    const session = await h.createSession();
    const [p] = await h.joinMany(session.code, ['דנה']);
    const path = `/sessions/${session.code}/me/submit`;
    const bad = [
      ['a', 'b', 'c'],
      ['a', 'b', 'c', '   '],
      ['a', 'b', 'c', 'x'.repeat(501)],
      ['a', 'b', 'c', 7],
      'not an array',
    ];
    for (const answers of bad) {
      const result = await h.call('POST', path, { token: p.token, body: { answers } });
      expect(result.status).toBe(400);
      expect(result.body.error.code).toBe('INVALID_INPUT');
    }
    const ok = await h.call('POST', path, { token: p.token, body: { answers: ['a', 'b', 'c', '😀'.repeat(500)] } });
    expect(ok.status).toBe(200);
  });
});

describe('privacy', () => {
  it('never returns another participant’s answers, to anyone', async () => {
    const session = await h.createSession();
    const [a, b, c] = await h.joinMany(session.code, ['אורית', 'יואב', 'מיכל']);
    await h.submit(session.code, a.token, 'SECRET-A');
    await h.submit(session.code, b.token, 'SECRET-B');
    await h.submit(session.code, c.token, 'SECRET-C');

    const beforeDraw = await h.call('GET', `/sessions/${session.code}/me`, { token: a.token });
    expect(JSON.stringify(beforeDraw.body)).toContain('SECRET-A');
    expect(JSON.stringify(beforeDraw.body)).not.toMatch(/SECRET-[BC]/);
    expect(beforeDraw.body.snapshot.counts).toEqual({ joined: 3, submitted: 3 });
    expect(beforeDraw.body.snapshot.partners).toBeNull();

    const drawn = await h.draw(session.id);
    expect(drawn.status).toBe(200);
    expect(JSON.stringify(drawn.body)).not.toContain('SECRET-');

    const afterDraw = await h.call('GET', `/sessions/${session.code}/me`, { token: a.token });
    expect(afterDraw.body.snapshot.me.state).toBe('assigned');
    expect(afterDraw.body.snapshot.partners).toHaveLength(2);
    for (const partner of afterDraw.body.snapshot.partners) {
      expect(Object.keys(partner).sort()).toEqual(['hasPhoto', 'name', 'shortCode', 'showCode']);
    }
    expect(JSON.stringify(afterDraw.body)).not.toMatch(/SECRET-[BC]/);
    expect(afterDraw.body.snapshot.counts).toBeNull();

    const adminView = await h.adminSnapshot(session.id);
    expect(JSON.stringify(adminView)).not.toContain('SECRET-');
    const list = await h.call('GET', '/admin/sessions', { admin: await h.login() });
    expect(JSON.stringify(list.body)).not.toContain('SECRET-');
    const publicView = await h.call('GET', `/sessions/${session.code}/public`);
    expect(JSON.stringify(publicView.body)).not.toMatch(/SECRET-|אורית|יואב|מיכל/);
  });

  it('rejects a foreign or unknown token and keeps sessions apart', async () => {
    const a = await h.createSession('A');
    const b = await h.createSession('B');
    const [pa] = await h.joinMany(a.code, ['דנה']);
    const [pb] = await h.joinMany(b.code, ['יואב']);
    await h.submit(a.code, pa.token, 'ONLY-IN-A');

    expect((await h.call('GET', `/sessions/${b.code}/me`, { token: pa.token })).status).toBe(401);
    expect((await h.call('POST', `/sessions/${b.code}/me/submit`, { token: pa.token, body: { answers: h.answers('x') } })).status).toBe(401);
    expect((await h.call('GET', `/sessions/${a.code}/me`, { token: newToken() })).status).toBe(401);
    expect((await h.call('GET', `/sessions/${a.code}/me`)).status).toBe(401);

    // Drawing A must not touch B.
    expect((await h.draw(a.id)).status).toBe(200);
    const bSnapshot = await h.adminSnapshot(b.id);
    expect(bSnapshot.session.status).toBe('open');
    expect(bSnapshot.counts).toEqual({ joined: 1, submitted: 0, filling: 1 });
    expect((await h.call('GET', `/sessions/${b.code}/me`, { token: pb.token })).body.snapshot.me.state).toBe('joined');
    expect(JSON.stringify(bSnapshot)).not.toContain('דנה');
  });

  it('keeps tokens, names and answers out of the logs and SQL errors out of responses', async () => {
    const session = await h.createSession();
    const token = newToken();
    await h.call('POST', `/sessions/${session.code}/join`, { token, body: { name: 'שם-סודי-ללוג' } });
    await h.submit(session.code, token, 'LOG-SECRET-ANSWER');
    const text = JSON.stringify(h.logs);
    expect(text).not.toContain(token);
    expect(text).not.toContain('שם-סודי-ללוג');
    expect(text).not.toContain('LOG-SECRET-ANSWER');
    expect(text).not.toContain(session.code);

    const failing = createHarness();
    try {
      await failing.sql.end({ timeout: 1 });
      const result = await failing.call('GET', `/sessions/${session.code}/public`);
      expect(result.status).toBe(500);
      expect(result.body.error).toEqual({ code: 'SERVER_ERROR', message: 'Something went wrong.' });
      expect(JSON.stringify(result.body)).not.toMatch(/pisga_2035|select|postgres|connection/i);
      expect(result.body.requestId).toMatch(/^[0-9a-f-]{36}$/);
    } finally {
      await failing.admin.end({ timeout: 1 });
    }
  });
});

describe('profile photo (decision D1)', () => {
  it('is saved with the card, shown to its owner at once and to the partners only after the draw', async () => {
    const session = await h.createSession();
    const [a, b, c, d] = await h.joinMany(session.code, ['אורית', 'יואב', 'מיכל', 'דנה']);
    const photoA = jpeg();
    const photoB = jpeg();
    const saved = await h.submit(session.code, a.token, 'A', photoA);
    expect(saved.status).toBe(200);
    expect(saved.body.snapshot.me.hasPhoto).toBe(true);
    await h.submit(session.code, b.token, 'B', photoB);
    await h.submit(session.code, c.token, 'C');
    await h.submit(session.code, d.token, 'D', jpeg());

    // before the draw: the own photo only
    const own = await h.call('GET', `/sessions/${session.code}/me/photos`, { token: a.token });
    expect(own.body).toMatchObject({ ok: true, me: photoA, partners: [] });
    expect((await h.call('GET', `/sessions/${session.code}/me/photos`, { token: c.token })).body).toMatchObject({ me: null, partners: [] });
    expect((await h.call('GET', `/sessions/${session.code}/me/photos`, { token: newToken() })).status).toBe(401);
    expect((await h.call('GET', `/sessions/${session.code}/me/photos`)).status).toBe(401);

    // pictures never travel in the polled snapshot, nor to the facilitator or the plenary screen
    const me = await h.call('GET', `/sessions/${session.code}/me`, { token: a.token });
    expect(JSON.stringify(me.body)).not.toContain('data:image');
    expect(JSON.stringify(await h.adminSnapshot(session.id))).not.toMatch(/data:image|hasPhoto/);
    expect(JSON.stringify((await h.call('GET', `/sessions/${session.code}/public`)).body)).not.toMatch(/data:image|hasPhoto/);

    const drawn = await h.draw(session.id);
    expect(JSON.stringify(drawn.body)).not.toContain('data:image');

    // after the draw: each participant gets the photos of their own group, and of nobody else
    const images: Record<string, string | null> = { [a.token]: photoA, [b.token]: photoB, [c.token]: null };
    for (const person of [a, b, c, d]) {
      const snapshot = (await h.call('GET', `/sessions/${session.code}/me`, { token: person.token })).body.snapshot;
      const photos = (await h.call('GET', `/sessions/${session.code}/me/photos`, { token: person.token })).body;
      const partnersWithPhoto = snapshot.partners.filter((p: { hasPhoto: boolean }) => p.hasPhoto);
      expect(photos.partners.map((p: { shortCode: string }) => p.shortCode).sort()).toEqual(
        partnersWithPhoto.map((p: { shortCode: string }) => p.shortCode).sort(),
      );
      expect(snapshot.partners).toHaveLength(1);
      for (const entry of photos.partners) expect(Object.keys(entry).sort()).toEqual(['image', 'shortCode']);
      if (person.token in images) expect(photos.me).toBe(images[person.token]);
    }
    // a and b see each other's photo only if they were drawn together
    const aPhotos = (await h.call('GET', `/sessions/${session.code}/me/photos`, { token: a.token })).body;
    const aSnapshot = (await h.call('GET', `/sessions/${session.code}/me`, { token: a.token })).body.snapshot;
    const pairedWithB = aSnapshot.partners[0].name === 'יואב';
    expect(aPhotos.partners.some((p: { image: string }) => p.image === photoB)).toBe(pairedWithB);

    await expect(h.admin`update pisga_2035.card_photos set image = image where session_id = ${session.id}`).rejects.toThrow(/immutable/);
  });

  it('does not show photos to a participant who was left out of the draw', async () => {
    const session = await h.createSession();
    const [a, b, late] = await h.joinMany(session.code, ['אורית', 'יואב', 'מאחר']);
    await h.submit(session.code, a.token, 'A', jpeg());
    await h.submit(session.code, b.token, 'B', jpeg());
    await h.draw(session.id);
    const outsider = await h.call('GET', `/sessions/${session.code}/me/photos`, { token: late.token });
    expect(outsider.body).toMatchObject({ me: null, partners: [] });
  });

  it('accepts only a small JPEG, and saves nothing when the photo is refused', async () => {
    const session = await h.createSession();
    const [p] = await h.joinMany(session.code, ['דנה']);
    const tail = randomBytes(300).toString('base64');
    const bad = [
      'data:image/png;base64,iVBORw0KGgo' + tail,
      'data:image/svg+xml;base64,PHN2ZyB4bWxucz0iaHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmciPg' + tail,
      'data:image/jpeg;base64,iVBORw0KGgo' + tail, // says JPEG, is not
      'data:text/html;base64,PHNjcmlwdD5hbGVydCgxKTwvc2NyaXB0Pg' + tail,
      'https://example.org/photo.jpg',
      'data:image/jpeg;base64,/9j/' + 'A'.repeat(50) + '"><script>',
      jpeg(110_000), // over the limit
      42,
      { url: 'x' },
    ];
    for (const photo of bad) {
      const result = await h.call('POST', `/sessions/${session.code}/me/submit`, { token: p.token, body: { answers: h.answers('x'), photo } });
      expect(result.status, JSON.stringify(photo).slice(0, 40)).toBe(400);
    }
    const oversized = await h.call('POST', `/sessions/${session.code}/me/submit`, {
      token: p.token,
      rawBody: JSON.stringify({ answers: h.answers('x'), filler: 'x'.repeat(250_000) }),
    });
    expect(oversized.status).toBe(400);
    expect((await h.call('GET', `/sessions/${session.code}/me`, { token: p.token })).body.snapshot.me.state).toBe('joined');
    expect((await h.admin`select count(*)::int as n from pisga_2035.card_photos where session_id = ${session.id}`)[0].n).toBe(0);

    // the largest photo the browser produces is accepted, and a retry cannot replace it
    const largest = jpeg(80_000);
    const ok = await h.submit(session.code, p.token, 'x', largest);
    expect(ok.status).toBe(200);
    const again = await h.submit(session.code, p.token, 'y', jpeg());
    expect(again.body.alreadySubmitted).toBe(true);
    expect((await h.call('GET', `/sessions/${session.code}/me/photos`, { token: p.token })).body.me).toBe(largest);
  });

  it('can be switched off on the server', async () => {
    const off = createHarness({ photos: false });
    try {
      const session = await off.createSession();
      const [p] = await off.joinMany(session.code, ['דנה']);
      const saved = await off.submit(session.code, p.token, 'x', jpeg());
      expect(saved.status).toBe(200);
      expect(saved.body.snapshot.me.hasPhoto).toBe(false);
      expect((await off.call('GET', `/sessions/${session.code}/me/photos`, { token: p.token })).body).toMatchObject({ me: null, partners: [] });
      expect((await off.admin`select count(*)::int as n from pisga_2035.card_photos where session_id = ${session.id}`)[0].n).toBe(0);
    } finally {
      await off.close();
    }
  });
});

describe('draw', () => {
  it('refuses to draw with no submissions and leaves the session open', async () => {
    const { session } = await sessionWithSubmissions(0, 2);
    const result = await h.draw(session.id);
    expect(result.status).toBe(409);
    expect(result.body.error.code).toBe('NO_SUBMISSIONS');
    expect((await h.adminSnapshot(session.id)).session.status).toBe('open');
  });

  it('closes with a single unmatched participant and excludes the one who did not submit', async () => {
    const { session, submitted, late } = await sessionWithSubmissions(1, 1);
    const result = await h.draw(session.id);
    expect(result.body.snapshot.draw).toMatchObject({ eligibleCount: 1, pairCount: 0, trioCount: 0, unmatchedCount: 1, groups: [] });
    expect(result.body.snapshot.draw.unassigned).toHaveLength(2);
    const solo = await h.call('GET', `/sessions/${session.code}/me`, { token: submitted[0].token });
    expect(solo.body.snapshot.me.state).toBe('unmatched');
    expect(solo.body.snapshot.partners).toBeNull();
    expect(solo.body.snapshot.card.answers).toHaveLength(4);
    const missed = await h.call('GET', `/sessions/${session.code}/me`, { token: late[0].token });
    expect(missed.body.snapshot.me.state).toBe('excluded');
    expect(missed.body.snapshot.card).toBeNull();
  });

  it.each([2, 3, 4, 5, 6, 7, 20, 31, 50])('groups %i submitted participants correctly', async (n) => {
    const { session, submitted, late } = await sessionWithSubmissions(n, 1);
    const result = await h.draw(session.id);
    expect(result.status).toBe(200);
    const draw = result.body.snapshot.draw;
    const trio = n % 2;
    expect(draw).toMatchObject({ eligibleCount: n, trioCount: trio, pairCount: (n - 3 * trio) / 2, unmatchedCount: 0 });
    const sizes = draw.groups.map((g: { size: number }) => g.size);
    expect(sizes.filter((s: number) => s === 3)).toHaveLength(trio);
    expect(sizes.every((s: number) => s === 2 || s === 3)).toBe(true);
    for (const group of draw.groups) expect(group.members).toHaveLength(group.size);
    const members = draw.groups.flatMap((g: { members: Array<{ name: string }> }) => g.members.map((m) => m.name));
    expect(members).toHaveLength(n);
    expect(new Set(members).size).toBe(n);
    expect(draw.unassigned.map((p: { name: string }) => p.name)).toEqual([late[0].name]);

    // Mutual, no self-pairing, everyone in the same session.
    const views = new Map<string, string[]>();
    for (const person of submitted) {
      const me = await h.call('GET', `/sessions/${session.code}/me`, { token: person.token });
      expect(me.body.snapshot.me.state).toBe('assigned');
      const partners = me.body.snapshot.partners.map((p: { name: string }) => p.name);
      expect(partners).not.toContain(person.name);
      expect([1, 2]).toContain(partners.length);
      views.set(person.name, partners);
    }
    for (const [name, partners] of views) {
      for (const partner of partners) expect(views.get(partner)).toContain(name);
    }
    const foreign = await h.admin`
      select count(*)::int as n from pisga_2035.group_members m
      join pisga_2035.participants p on p.id = m.participant_id
      where m.session_id = ${session.id} and p.session_id <> m.session_id`;
    expect(foreign[0].n).toBe(0);
  });

  it('runs once when two draw requests arrive together', async () => {
    const { session } = await sessionWithSubmissions(6);
    const revision = (await h.adminSnapshot(session.id)).session.revision;
    const [a, b] = await Promise.all([h.draw(session.id, revision), h.draw(session.id, revision)]);
    expect([a.status, b.status]).toEqual([200, 200]);
    expect([a.body.alreadyDrawn, b.body.alreadyDrawn].sort()).toEqual([false, true]);
    expect(a.body.snapshot.draw).toEqual(b.body.snapshot.draw);
    const rows = await h.admin`
      select (select count(*)::int from pisga_2035.draws where session_id = ${session.id}) as draws,
             (select count(*)::int from pisga_2035.groups where session_id = ${session.id}) as groups,
             (select count(*)::int from pisga_2035.group_members where session_id = ${session.id}) as members`;
    expect(rows[0]).toEqual({ draws: 1, groups: 3, members: 6 });
    const later = await h.draw(session.id, revision);
    expect(later.body.alreadyDrawn).toBe(true);
    expect(later.body.snapshot.draw).toEqual(a.body.snapshot.draw);
  });

  it('rejects a draw confirmed against stale counts, then accepts the fresh one', async () => {
    const { session } = await sessionWithSubmissions(2, 1);
    const seen = (await h.adminSnapshot(session.id)).session.revision;
    await h.joinMany(session.code, ['מצטרף מאוחר']);
    const stale = await h.draw(session.id, seen);
    expect(stale.status).toBe(409);
    expect(stale.body.error.code).toBe('STALE_CONFIRMATION');
    expect(stale.body.snapshot.counts).toEqual({ joined: 4, submitted: 2, filling: 2 });
    expect(stale.body.snapshot.session.status).toBe('open');
    const fresh = await h.draw(session.id, stale.body.snapshot.session.revision);
    expect(fresh.status).toBe(200);
    expect((await h.call('POST', `/admin/sessions/${session.id}/draw`, { admin: await h.login(), body: {} })).status).toBe(400);
  });

  it('never loses or half-includes a submission that races with the draw', async () => {
    for (let round = 0; round < 5; round += 1) {
      const session = await h.createSession();
      const people = await h.joinMany(session.code, names(12));
      for (const person of people.slice(0, 4)) await h.submit(session.code, person.token);
      const revision = (await h.adminSnapshot(session.id)).session.revision;

      const racing = people.slice(4).map((person) => h.submit(session.code, person.token));
      const drawing = h.draw(session.id, revision);
      const joinLate = h.call('POST', `/sessions/${session.code}/join`, { token: newToken(), body: { name: 'מאחר' } });
      const [drawResult, lateJoin, ...submits] = await Promise.all([drawing, joinLate, ...racing]);

      let finalDraw = drawResult;
      if (drawResult.status === 409) {
        // A submission or join landed first: the facilitator is told, and confirms again.
        expect(drawResult.body.error.code).toBe('STALE_CONFIRMATION');
        finalDraw = await h.draw(session.id);
      }
      expect(finalDraw.status).toBe(200);
      expect([200, 409]).toContain(lateJoin.status);

      const accepted = submits.filter((r) => r.status === 200).length;
      const refused = submits.filter((r) => r.status === 409);
      expect(accepted + refused.length).toBe(8);
      for (const r of refused) expect(r.body.error.code).toBe('SESSION_CLOSED');

      const rows = await h.admin`
        select (select count(*)::int from pisga_2035.cards where session_id = ${session.id}) as cards,
               (select count(*)::int from pisga_2035.participants where session_id = ${session.id} and submitted_at is not null) as submitted,
               (select count(*)::int from pisga_2035.group_members where session_id = ${session.id}) as members,
               (select eligible_count from pisga_2035.draws where session_id = ${session.id}) as eligible,
               (select count(*)::int from pisga_2035.participants p where p.session_id = ${session.id}
                  and p.submitted_at > (select drawn_at from pisga_2035.sessions where id = ${session.id})) as after_draw`;
      expect(rows[0].cards).toBe(rows[0].submitted);
      expect(rows[0].eligible).toBe(rows[0].cards);
      expect(rows[0].members).toBe(rows[0].eligible);
      expect(rows[0].after_draw).toBe(0);
      // Submissions accepted while the stale draw was pending are in; the rest are out.
      expect(rows[0].cards).toBeGreaterThanOrEqual(4 + (drawResult.status === 200 ? 0 : accepted));
    }
  });

  it('rolls back completely when the draw fails half way', async () => {
    const { session } = await sessionWithSubmissions(4);
    await h.admin.unsafe(`
      create function pisga_2035._test_fail() returns trigger language plpgsql as $$
      begin
        if (select count(*) from pisga_2035.group_members where session_id = new.session_id) >= 2 then
          raise exception 'simulated failure in the middle of the draw';
        end if;
        return new;
      end $$;
      create trigger test_fail before insert on pisga_2035.group_members
        for each row execute function pisga_2035._test_fail();
    `);
    try {
      const failed = await h.draw(session.id);
      expect(failed.status).toBe(500);
      expect(JSON.stringify(failed.body)).not.toContain('simulated');
      const rows = await h.admin`
        select (select status from pisga_2035.sessions where id = ${session.id}) as status,
               (select count(*)::int from pisga_2035.draws where session_id = ${session.id}) as draws,
               (select count(*)::int from pisga_2035.groups where session_id = ${session.id}) as groups,
               (select count(*)::int from pisga_2035.group_members where session_id = ${session.id}) as members`;
      expect(rows[0]).toEqual({ status: 'open', draws: 0, groups: 0, members: 0 });
    } finally {
      await h.admin.unsafe(`
        drop trigger test_fail on pisga_2035.group_members;
        drop function pisga_2035._test_fail();
      `);
    }
    const retry = await h.draw(session.id);
    expect(retry.status).toBe(200);
    expect(retry.body.snapshot.draw.pairCount).toBe(2);
  });

  it('locks everything after the draw', async () => {
    const { session, submitted, late } = await sessionWithSubmissions(4, 1);
    const drawn = await h.draw(session.id);
    const groupsBefore = drawn.body.snapshot.draw.groups;

    const lateSubmit = await h.submit(session.code, late[0].token);
    expect(lateSubmit.status).toBe(409);
    expect(lateSubmit.body.error.code).toBe('SESSION_CLOSED');
    const lateJoin = await h.call('POST', `/sessions/${session.code}/join`, { token: newToken(), body: { name: 'חדש' } });
    expect(lateJoin.body.error.code).toBe('SESSION_CLOSED');
    const resubmit = await h.submit(session.code, submitted[0].token, 'CHANGED');
    expect(resubmit.body.alreadySubmitted).toBe(true);
    expect(JSON.stringify(resubmit.body)).not.toContain('CHANGED');
    // A participant who already joined can still resume after the draw.
    const resume = await h.call('POST', `/sessions/${session.code}/join`, { token: submitted[0].token, body: { name: 'x' } });
    expect(resume.body.snapshot.me.state).toBe('assigned');

    await expect(h.admin`update pisga_2035.group_members set group_id = group_id where session_id = ${session.id}`).rejects.toThrow(/immutable/);
    await expect(h.admin`update pisga_2035.cards set answer_1 = 'x' where session_id = ${session.id}`).rejects.toThrow(/immutable/);
    await expect(h.admin`update pisga_2035.sessions set status = 'open' where id = ${session.id}`).rejects.toThrow(/check constraint/);

    expect((await h.adminSnapshot(session.id)).draw.groups).toEqual(groupsBefore);
    expect((await h.call('GET', `/sessions/${session.code}/public`)).body.session.status).toBe('drawn');
  });
});

describe('change notifications and revisions', () => {
  it('notifies after real changes only, with a revision and nothing else', async () => {
    const session = await h.createSession();
    const before = h.notifications.length;
    const token = newToken();
    await h.call('POST', `/sessions/${session.code}/join`, { token, body: { name: 'דנה' } });
    await h.call('POST', `/sessions/${session.code}/join`, { token, body: { name: 'דנה' } });
    await h.submit(session.code, token);
    await h.submit(session.code, token);
    await h.call('GET', `/sessions/${session.code}/me`, { token });
    await h.draw(session.id);
    await h.draw(session.id);
    const mine = h.notifications.slice(before).filter((n) => n.channelId === session.channelId);
    expect(mine).toHaveLength(3);
    const revisions = mine.map((n) => n.revision);
    expect(revisions).toEqual([...revisions].sort((x, y) => x - y));
    expect(new Set(revisions).size).toBe(3);
    for (const n of mine) expect(Object.keys(n).sort()).toEqual(['channelId', 'revision', 'urgent']);
    // only the draw is urgent: joins and saved cards may be merged, the draw may not wait
    expect(mine.map((n) => n.urgent)).toEqual([false, false, true]);
  });

  it('answers "unchanged" when the client already has the current revision', async () => {
    const session = await h.createSession();
    const [p] = await h.joinMany(session.code, ['דנה']);
    const me = await h.call('GET', `/sessions/${session.code}/me`, { token: p.token });
    const revision = me.body.snapshot.session.revision;
    const same = await h.call('GET', `/sessions/${session.code}/me?rev=${revision}`, { token: p.token });
    expect(same.body).toMatchObject({ ok: true, unchanged: true, revision });
    expect(same.body.snapshot).toBeUndefined();
    await h.submit(session.code, p.token);
    const changed = await h.call('GET', `/sessions/${session.code}/me?rev=${revision}`, { token: p.token });
    expect(changed.body.snapshot.session.revision).toBeGreaterThan(revision);
    const admin = await h.login();
    const adminSame = await h.call('GET', `/admin/sessions/${session.id}?rev=${changed.body.snapshot.session.revision}`, { admin });
    expect(adminSame.body.unchanged).toBe(true);
    // The shortcut is not a way around authorisation.
    expect((await h.call('GET', `/sessions/${session.code}/me?rev=${revision}`, { token: newToken() })).status).toBe(401);
    expect((await h.call('GET', `/sessions/${session.code}/me?rev=abc`, { token: p.token })).status).toBe(400);

    // The web app sends the revision in a header, so the address of a poll never changes.
    const current = changed.body.snapshot.session.revision;
    const byHeader = await h.call('GET', `/sessions/${session.code}/me`, { token: p.token, rev: current });
    expect(byHeader.body).toMatchObject({ ok: true, unchanged: true, revision: current });
    const stale = await h.call('GET', `/sessions/${session.code}/me`, { token: p.token, rev: revision });
    expect(stale.body.snapshot.session.revision).toBe(current);
    expect((await h.call('GET', `/admin/sessions/${session.id}`, { admin, rev: current })).body.unchanged).toBe(true);
    expect((await h.call('GET', `/sessions/${session.code}/me`, { token: p.token, rev: 'abc' })).status).toBe(400);
    expect((await h.call('GET', `/sessions/${session.code}/me`, { token: newToken(), rev: current })).status).toBe(401);
  });

  it('can hide aggregate counts from participants (decision D2)', async () => {
    const hidden = createHarness({ shareCounts: false });
    try {
      const session = await hidden.createSession();
      const [p] = await hidden.joinMany(session.code, ['דנה']);
      const me = await hidden.call('GET', `/sessions/${session.code}/me`, { token: p.token });
      expect(me.body.snapshot.counts).toBeNull();
    } finally {
      await hidden.close();
    }
  });
});

describe('HTTP surface', () => {
  it('answers CORS only for the configured origin', async () => {
    const allowed = await h.call('GET', '/health', { origin: ORIGIN });
    expect(allowed.headers.get('access-control-allow-origin')).toBe(ORIGIN);
    expect(allowed.headers.get('cache-control')).toBe('no-store');
    const denied = await h.call('GET', '/health', { origin: 'https://evil.example' });
    expect(denied.headers.get('access-control-allow-origin')).toBeNull();
    const preflight = await h.call('OPTIONS', '/sessions/ABCD/join', { origin: ORIGIN });
    expect(preflight.status).toBe(204);
    expect(preflight.headers.get('access-control-allow-headers')).toContain('x-pisga-token');
    expect(preflight.headers.get('access-control-allow-headers')).toContain('x-pisga-rev');
    expect(preflight.headers.get('access-control-max-age')).toBe('600');
  });

  it('returns 404 for unknown routes and methods', async () => {
    expect((await h.call('GET', '/nope')).status).toBe(404);
    expect((await h.call('DELETE', '/admin/sessions')).status).toBe(404);
    expect((await h.call('GET', '/admin/sessions/not-a-uuid', { admin: await h.login() })).status).toBe(404);
  });
});
