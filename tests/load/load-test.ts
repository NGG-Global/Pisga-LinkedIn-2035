// Load test for the activity API.
//
// Simulates one room: N phones join through the same network address, poll
// while they wait (the worst case: no Realtime at all), submit their cards,
// and receive the draw. It prints measured numbers; it promises nothing.
//
//   scripts/local-db.sh start && npm run dev:api        (in another terminal)
//   npm run test:load -- --participants=100
//
// It refuses any target that is not this machine. Running it against the
// shared Supabase project needs the explicit approval of the project owner.

import { randomBytes } from 'node:crypto';

interface Options {
  api: string;
  participants: number;
  rampSeconds: number;
  fillSeconds: number;
  pollMs: number;
  /** Size of the photo each participant attaches; 0 for none. */
  photoKb: number;
  secret: string;
}

/** A JPEG-shaped data URL of the given size, as the browser's downscaling produces. */
function fakePhoto(kb: number): string {
  const bytes = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), randomBytes(kb * 1024)]);
  return `data:image/jpeg;base64,${bytes.toString('base64')}`;
}

function parseOptions(): Options {
  const args = new Map(
    process.argv.slice(2).map((arg) => {
      const [key, value = 'true'] = arg.replace(/^--/, '').split('=');
      return [key, value] as const;
    }),
  );
  const options: Options = {
    api: (args.get('api') ?? process.env.PISGA_LOAD_API_URL ?? 'http://127.0.0.1:8787/pisga-2035-api').replace(/\/+$/, ''),
    participants: Number(args.get('participants') ?? 50),
    rampSeconds: Number(args.get('ramp') ?? 15),
    fillSeconds: Number(args.get('fill') ?? 20),
    pollMs: Number(args.get('poll') ?? 4000),
    photoKb: Number(args.get('photo-kb') ?? 0),
    secret: process.env.PISGA2035_ADMIN_SECRET ?? 'local-development-secret',
  };
  const host = new URL(options.api).hostname;
  if (!['127.0.0.1', 'localhost', '::1', '[::1]'].includes(host)) {
    console.error(`Refusing to load-test ${host}: only a local API is allowed.`);
    process.exit(2);
  }
  if (!Number.isInteger(options.participants) || options.participants < 1 || options.participants > 500) {
    console.error('--participants must be between 1 and 500');
    process.exit(2);
  }
  return options;
}

const options = parseOptions();
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const samples = new Map<string, number[]>();
const failures = new Map<string, number>();
let requests = 0;

async function call(
  label: string,
  path: string,
  init: { method?: string; body?: unknown; headers?: Record<string, string> } = {},
): Promise<{ status: number; body: Record<string, unknown> }> {
  const started = performance.now();
  requests += 1;
  try {
    const response = await fetch(`${options.api}${path}`, {
      method: init.method ?? 'GET',
      headers: { ...(init.body === undefined ? {} : { 'content-type': 'application/json' }), ...init.headers },
      body: init.body === undefined ? undefined : JSON.stringify(init.body),
    });
    const body = (await response.json().catch(() => ({}))) as Record<string, unknown>;
    const elapsed = performance.now() - started;
    samples.set(label, [...(samples.get(label) ?? []), elapsed]);
    if (!response.ok) failures.set(`${label} ${response.status}`, (failures.get(`${label} ${response.status}`) ?? 0) + 1);
    return { status: response.status, body };
  } catch {
    failures.set(`${label} network`, (failures.get(`${label} network`) ?? 0) + 1);
    return { status: 0, body: {} };
  }
}

function percentile(values: number[], p: number): number {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.min(sorted.length - 1, Math.floor((p / 100) * sorted.length))] ?? 0;
}

interface Snapshot {
  session: { status: string };
  me: { name: string; shortCode: string; state: string };
  partners: Array<{ name: string; shortCode: string }> | null;
}

async function main() {
  const started = performance.now();
  const login = await call('admin login', '/admin/login', { method: 'POST', body: { secret: options.secret } });
  const adminToken = String(login.body.token ?? '');
  if (!adminToken) throw new Error(`Sign-in failed (${login.status}). Is the local API running?`);
  const admin = { 'x-pisga-admin': adminToken };
  const created = await call('create session', '/sessions', { method: 'POST', headers: admin, body: { title: 'Load test' } });
  const session = (created.body.snapshot as { session: { id: string; code: string; revision: number } }).session;

  let stopPolling = false;
  let drawAt = 0;
  const seenAfter: number[] = [];
  const results = new Map<string, Snapshot>();

  const phone = async (index: number) => {
    const headers = { 'x-pisga-token': randomBytes(32).toString('base64url') };
    await sleep(Math.random() * options.rampSeconds * 1000);
    await call('public session', `/sessions/${session.code}/public`);
    const joined = await call('join', `/sessions/${session.code}/join`, { method: 'POST', headers, body: { name: `משתתף ${index + 1}` } });
    if (joined.status !== 200) return;

    const submitAt = performance.now() + (0.3 + Math.random() * 0.7) * options.fillSeconds * 1000;
    let submitted = false;
    let revision: number | null = null;
    while (!stopPolling || !results.has(headers['x-pisga-token'])) {
      if (!submitted && performance.now() >= submitAt) {
        const answers = [1, 2, 3, 4].map((n) => `תשובה ${n} של משתתף ${index + 1}. `.repeat(4));
        const body = options.photoKb > 0 ? { answers, photo: fakePhoto(options.photoKb) } : { answers };
        const saved = await call('submit', `/sessions/${session.code}/me/submit`, { method: 'POST', headers, body });
        submitted = saved.status === 200;
      }
      const me = await call('poll me', `/sessions/${session.code}/me`, {
        headers: revision === null ? headers : { ...headers, 'x-pisga-rev': String(revision) },
      });
      const snapshot = me.body.snapshot as (Snapshot & { session: { revision: number } }) | undefined;
      if (snapshot) {
        revision = snapshot.session.revision;
        if (snapshot.session.status === 'drawn') {
          if (drawAt) seenAfter.push(performance.now() - drawAt);
          // as the app does: one request for the partners' photos, after the result
          if (options.photoKb > 0) await call('photos', `/sessions/${session.code}/me/photos`, { headers });
          results.set(headers['x-pisga-token'], snapshot);
          return;
        }
      }
      await sleep(options.pollMs * (0.85 + Math.random() * 0.3));
    }
  };

  const facilitator = async () => {
    let submitted = 0;
    let revision = session.revision;
    const deadline = performance.now() + (options.rampSeconds + options.fillSeconds + 30) * 1000;
    while (submitted < options.participants && performance.now() < deadline) {
      await sleep(1000);
      const view = await call('admin snapshot', `/admin/sessions/${session.id}`, { headers: admin });
      const snapshot = view.body.snapshot as { counts: { submitted: number }; session: { revision: number } } | undefined;
      if (snapshot) {
        submitted = snapshot.counts.submitted;
        revision = snapshot.session.revision;
      }
    }
    const draw = await call('draw', `/admin/sessions/${session.id}/draw`, {
      method: 'POST',
      headers: admin,
      body: { expectedRevision: revision },
    });
    drawAt = performance.now();
    stopPolling = true;
    return { submitted, status: draw.status, snapshot: draw.body.snapshot as { draw: { pairCount: number; trioCount: number; eligibleCount: number } } | undefined };
  };

  const phones = Array.from({ length: options.participants }, (_, index) => phone(index));
  const drawn = await facilitator();
  await Promise.all(phones);
  const seconds = (performance.now() - started) / 1000;

  // Correctness under load: everyone placed once, and partnerships are mutual.
  const byKey = new Map<string, Snapshot>();
  for (const snapshot of results.values()) byKey.set(`${snapshot.me.name}|${snapshot.me.shortCode}`, snapshot);
  let assigned = 0;
  let broken = 0;
  for (const snapshot of byKey.values()) {
    if (snapshot.me.state !== 'assigned') continue;
    assigned += 1;
    for (const partner of snapshot.partners ?? []) {
      const other = byKey.get(`${partner.name}|${partner.shortCode}`);
      if (!other?.partners?.some((p) => p.name === snapshot.me.name && p.shortCode === snapshot.me.shortCode)) broken += 1;
    }
  }

  console.log(`\nLoad test · ${options.participants} participants · target ${options.api}`);
  console.log(`ramp ${options.rampSeconds}s · fill up to ${options.fillSeconds}s · polling every ${options.pollMs} ms (no Realtime)`);
  console.log(`duration ${seconds.toFixed(1)}s · ${requests} requests · ${(requests / seconds).toFixed(1)} req/s on average\n`);
  console.log('request            count    p50 ms   p95 ms   max ms');
  for (const [label, values] of samples) {
    console.log(
      `${label.padEnd(18)} ${String(values.length).padStart(5)} ${percentile(values, 50).toFixed(1).padStart(9)} ${percentile(values, 95).toFixed(1).padStart(8)} ${Math.max(...values).toFixed(1).padStart(8)}`,
    );
  }
  console.log(`\nsubmitted before the draw: ${drawn.submitted}/${options.participants} · draw status ${drawn.status}`);
  console.log(`draw: ${drawn.snapshot?.draw.pairCount ?? '?'} pairs, ${drawn.snapshot?.draw.trioCount ?? '?'} trio(s), ${drawn.snapshot?.draw.eligibleCount ?? '?'} eligible`);
  console.log(`participants who received a result: ${results.size}/${options.participants} · assigned ${assigned} · non-mutual pairings ${broken}`);
  if (seenAfter.length > 0) {
    console.log(`time from draw to result on the phone (polling only): p50 ${(percentile(seenAfter, 50) / 1000).toFixed(1)}s · max ${(Math.max(...seenAfter) / 1000).toFixed(1)}s`);
  }
  console.log(failures.size === 0 ? 'failed requests: 0' : `failed requests: ${JSON.stringify(Object.fromEntries(failures))}`);

  const ok = failures.size === 0 && broken === 0 && results.size === options.participants && drawn.status === 200;
  process.exit(ok ? 0 : 1);
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
