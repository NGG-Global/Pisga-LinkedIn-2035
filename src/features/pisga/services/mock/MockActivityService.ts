// Mock adapter: a stand-in for the server that lives entirely in this browser.
// Data sits in localStorage; BroadcastChannel carries the "something changed"
// hint between tabs of the SAME browser. It is a demonstration aid: it is not
// synchronisation between devices and it is not security.

import { ActivityError, type ActivityService, type ChannelStatus } from '../ActivityService';
import { groupParticipants } from '../pairing';
import { tokenStore } from '../storage';
import { isAcceptablePhoto, normaliseAnswers, normaliseName } from '../validation';
import type {
  AdminSessionSummary,
  AdminSnapshot,
  Answers,
  MeSnapshot,
  PersonRef,
  PhotoSet,
  PublicSession,
  SessionStatus,
} from '../../types';

const DB_KEY = 'pisga2035:mock:db';
const ADMIN_KEY = 'pisga2035:mock:admin';
const CHANNEL = 'pisga2035:mock';
const ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

interface MockParticipant {
  id: string;
  token: string;
  name: string;
  shortCode: string;
  joinedAt: string;
  submittedAt: string | null;
  answers: Answers | null;
  photo?: string | null;
}

interface MockSession {
  id: string;
  code: string;
  channelId: string;
  title: string;
  status: SessionStatus;
  revision: number;
  createdAt: string;
  drawnAt: string | null;
  participants: MockParticipant[];
  groups: string[][] | null;
  unmatchedId: string | null;
}

interface MockDb {
  sessions: MockSession[];
}

function randomCode(length: number): string {
  const bytes = crypto.getRandomValues(new Uint8Array(length));
  return Array.from(bytes, (b) => ALPHABET[b % 32]).join('');
}

function load(): MockDb {
  try {
    const parsed = JSON.parse(localStorage.getItem(DB_KEY) ?? 'null') as MockDb | null;
    if (parsed && Array.isArray(parsed.sessions)) return parsed;
  } catch {
    // start clean
  }
  return { sessions: [] };
}

function save(db: MockDb): void {
  localStorage.setItem(DB_KEY, JSON.stringify(db));
}

const nameKey = (name: string) => name.toLowerCase();

function duplicates(session: MockSession): Set<string> {
  const seen = new Map<string, number>();
  for (const p of session.participants) seen.set(nameKey(p.name), (seen.get(nameKey(p.name)) ?? 0) + 1);
  return new Set([...seen].filter(([, count]) => count > 1).map(([key]) => key));
}

function person(p: MockParticipant, dups: Set<string>): PersonRef {
  return { name: p.name, shortCode: p.shortCode, showCode: dups.has(nameKey(p.name)) };
}

const withPhotoFlag = (p: MockParticipant, dups: Set<string>): PersonRef => ({ ...person(p, dups), hasPhoto: Boolean(p.photo) });

function sessionRef(s: MockSession) {
  return { code: s.code, title: s.title, status: s.status, channelId: s.channelId, revision: s.revision };
}

function meSnapshot(s: MockSession, p: MockParticipant): MeSnapshot {
  const dups = duplicates(s);
  const group = s.groups?.find((g) => g.includes(p.id)) ?? null;
  let state: MeSnapshot['me']['state'];
  if (s.status === 'open') state = p.submittedAt ? 'submitted' : 'joined';
  else if (!p.submittedAt) state = 'excluded';
  else state = group ? 'assigned' : 'unmatched';
  return {
    session: sessionRef(s),
    me: { ...withPhotoFlag(p, dups), state },
    card: p.answers && p.submittedAt ? { answers: p.answers, submittedAt: p.submittedAt } : null,
    counts:
      s.status === 'open'
        ? { joined: s.participants.length, submitted: s.participants.filter((x) => x.submittedAt).length }
        : null,
    partners:
      state === 'assigned' && group
        ? group.filter((id) => id !== p.id).map((id) => withPhotoFlag(s.participants.find((x) => x.id === id)!, dups))
        : null,
  };
}

function adminSnapshot(s: MockSession): AdminSnapshot {
  const dups = duplicates(s);
  const submitted = s.participants.filter((p) => p.submittedAt).length;
  const byId = new Map(s.participants.map((p) => [p.id, p]));
  const assigned = new Set((s.groups ?? []).flat());
  return {
    session: { ...sessionRef(s), id: s.id, createdAt: s.createdAt, drawnAt: s.drawnAt },
    counts: { joined: s.participants.length, submitted, filling: s.participants.length - submitted },
    participants: s.participants.map((p) => ({ ...person(p, dups), id: p.id, submitted: p.submittedAt !== null })),
    draw:
      s.status === 'drawn' && s.groups
        ? {
            eligibleCount: assigned.size + (s.unmatchedId ? 1 : 0),
            pairCount: s.groups.filter((g) => g.length === 2).length,
            trioCount: s.groups.filter((g) => g.length === 3).length,
            unmatchedCount: s.unmatchedId ? 1 : 0,
            groups: s.groups.map((g, i) => ({
              ordinal: i + 1,
              size: g.length as 2 | 3,
              members: g.map((id) => person(byId.get(id)!, dups)),
            })),
            unassigned: s.participants
              .filter((p) => !assigned.has(p.id))
              .map((p) => ({ ...person(p, dups), submitted: p.submittedAt !== null })),
          }
        : null,
  };
}

export class MockActivityService implements ActivityService {
  readonly mode = 'mock' as const;
  private offline = false;
  private readonly bus: BroadcastChannel | null =
    typeof BroadcastChannel === 'undefined' ? null : new BroadcastChannel(CHANNEL);
  private readonly listeners = new Map<string, Set<() => void>>();

  constructor(private readonly latencyMs = 350) {
    this.bus?.addEventListener('message', (event: MessageEvent<{ channelId?: string }>) => {
      const id = event.data?.channelId;
      if (id) this.listeners.get(id)?.forEach((listener) => listener());
    });
  }

  /** Simulates the network: latency, and failure while "offline". */
  private async call<T>(work: (db: MockDb) => T, latency = this.latencyMs): Promise<T> {
    if (latency > 0) await new Promise((resolve) => setTimeout(resolve, latency));
    if (this.offline) throw new ActivityError('NETWORK_ERROR');
    return work(load());
  }

  private changed(db: MockDb, session: MockSession): void {
    session.revision += 1;
    save(db);
    this.bus?.postMessage({ channelId: session.channelId, revision: session.revision });
    this.listeners.get(session.channelId)?.forEach((listener) => listener());
  }

  private byCode(db: MockDb, code: string): MockSession {
    const session = db.sessions.find((s) => s.code === code.toUpperCase());
    if (!session) throw new ActivityError('SESSION_NOT_FOUND');
    return session;
  }

  private byId(db: MockDb, id: string): MockSession {
    const session = db.sessions.find((s) => s.id === id);
    if (!session) throw new ActivityError('SESSION_NOT_FOUND');
    return session;
  }

  private requireAdmin(): void {
    if (!this.isAdmin()) throw new ActivityError('UNAUTHORIZED');
  }

  // --- participant -------------------------------------------------------

  hasIdentity(code: string): boolean {
    return tokenStore.get(code.toUpperCase()) !== null;
  }

  getPublicSession(code: string): Promise<PublicSession> {
    return this.call((db) => {
      const s = this.byCode(db, code);
      return { ...sessionRef(s), readyCount: s.participants.filter((p) => p.submittedAt).length };
    });
  }

  join(code: string, rawName: string): Promise<MeSnapshot> {
    const token = tokenStore.getOrCreate(code.toUpperCase());
    return this.call((db) => {
      const s = this.byCode(db, code);
      const existing = s.participants.find((p) => p.token === token);
      if (existing) return meSnapshot(s, existing);
      if (s.status !== 'open') throw new ActivityError('SESSION_CLOSED');
      const name = normaliseName(rawName);
      if (!name) throw new ActivityError('INVALID_INPUT');
      let shortCode = randomCode(2);
      while (s.participants.some((p) => p.shortCode === shortCode)) shortCode = randomCode(2);
      const participant: MockParticipant = {
        id: crypto.randomUUID(),
        token,
        name,
        shortCode,
        joinedAt: new Date().toISOString(),
        submittedAt: null,
        answers: null,
      };
      s.participants.push(participant);
      this.changed(db, s);
      return meSnapshot(s, participant);
    });
  }

  getMe(code: string): Promise<MeSnapshot> {
    return this.call((db) => {
      const s = this.byCode(db, code);
      const token = tokenStore.get(code.toUpperCase());
      const participant = s.participants.find((p) => p.token === token);
      if (!participant) throw new ActivityError('UNAUTHORIZED');
      return meSnapshot(s, participant);
    }, Math.min(this.latencyMs, 120));
  }

  submitCard(code: string, rawAnswers: Answers, photo: string | null = null): Promise<MeSnapshot> {
    return this.call((db) => {
      const s = this.byCode(db, code);
      const token = tokenStore.get(code.toUpperCase());
      const participant = s.participants.find((p) => p.token === token);
      if (!participant) throw new ActivityError('UNAUTHORIZED');
      if (participant.submittedAt) return meSnapshot(s, participant);
      if (s.status !== 'open') throw new ActivityError('SESSION_CLOSED');
      const answers = normaliseAnswers(rawAnswers);
      if (!answers) throw new ActivityError('INVALID_INPUT');
      if (photo !== null && !isAcceptablePhoto(photo)) throw new ActivityError('INVALID_INPUT');
      participant.answers = answers;
      participant.photo = photo;
      participant.submittedAt = new Date().toISOString();
      this.changed(db, s);
      return meSnapshot(s, participant);
    });
  }

  getPhotos(code: string): Promise<PhotoSet> {
    return this.call((db) => {
      const s = this.byCode(db, code);
      const token = tokenStore.get(code.toUpperCase());
      const participant = s.participants.find((p) => p.token === token);
      if (!participant) throw new ActivityError('UNAUTHORIZED');
      const group = s.status === 'drawn' ? (s.groups?.find((g) => g.includes(participant.id)) ?? null) : null;
      const partners = (group ?? [])
        .filter((id) => id !== participant.id)
        .map((id) => s.participants.find((x) => x.id === id)!)
        .filter((p) => p.photo)
        .map((p) => ({ shortCode: p.shortCode, image: p.photo as string }));
      return { me: participant.photo ?? null, partners };
    }, Math.min(this.latencyMs, 120));
  }

  // --- facilitator -------------------------------------------------------

  isAdmin(): boolean {
    return sessionStorage.getItem(ADMIN_KEY) === '1';
  }

  async adminLogin(_secret = ''): Promise<void> {
    // Demo only: there is no secret to check in the Mock.
    sessionStorage.setItem(ADMIN_KEY, '1');
  }

  adminLogout(): void {
    sessionStorage.removeItem(ADMIN_KEY);
  }

  listSessions(): Promise<AdminSessionSummary[]> {
    return this.call((db) => {
      this.requireAdmin();
      return db.sessions
        .map((s) => ({ id: s.id, code: s.code, title: s.title, status: s.status, createdAt: s.createdAt, drawnAt: s.drawnAt }))
        .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
    }, 120);
  }

  createSession(rawTitle: string): Promise<AdminSnapshot> {
    return this.call((db) => {
      this.requireAdmin();
      const title = rawTitle.replace(/\s+/g, ' ').trim();
      if (!title || title.length > 80) throw new ActivityError('INVALID_INPUT');
      let code = randomCode(4);
      while (db.sessions.some((existing) => existing.code === code)) code = randomCode(4);
      const session: MockSession = {
        id: crypto.randomUUID(),
        code,
        channelId: crypto.randomUUID(),
        title,
        status: 'open',
        revision: 1,
        createdAt: new Date().toISOString(),
        drawnAt: null,
        participants: [],
        groups: null,
        unmatchedId: null,
      };
      db.sessions.push(session);
      save(db);
      return adminSnapshot(session);
    });
  }

  getAdminSession(id: string): Promise<AdminSnapshot> {
    return this.call((db) => {
      this.requireAdmin();
      return adminSnapshot(this.byId(db, id));
    }, 120);
  }

  draw(id: string, expectedRevision: number): Promise<AdminSnapshot> {
    return this.call((db) => {
      this.requireAdmin();
      const s = this.byId(db, id);
      if (s.status === 'drawn') return adminSnapshot(s);
      if (s.revision !== expectedRevision) {
        throw new ActivityError('STALE_CONFIRMATION', { snapshot: adminSnapshot(s) });
      }
      const eligible = s.participants.filter((p) => p.submittedAt).map((p) => p.id);
      if (eligible.length === 0) throw new ActivityError('NO_SUBMISSIONS', { snapshot: adminSnapshot(s) });
      const { groups, unmatched } = groupParticipants(eligible);
      s.groups = groups;
      s.unmatchedId = unmatched;
      s.status = 'drawn';
      s.drawnAt = new Date().toISOString();
      this.changed(db, s);
      return adminSnapshot(s);
    }, 900);
  }

  subscribe(channelId: string, onChange: () => void, onStatus?: (status: ChannelStatus) => void): () => void {
    const set = this.listeners.get(channelId) ?? new Set();
    set.add(onChange);
    this.listeners.set(channelId, set);
    const timer = setTimeout(() => onStatus?.(this.bus ? 'connected' : 'disconnected'), 0);
    return () => {
      clearTimeout(timer);
      set.delete(onChange);
    };
  }

  // --- demo controls (not part of ActivityService) ------------------------

  /** Scenario controls for the dev-only demo panel (?demo=1). */
  readonly demo = {
    setOffline: (offline: boolean): void => {
      this.offline = offline;
    },
    addParticipant: (sessionId: string, name: string): void => {
      const db = load();
      const s = this.byId(db, sessionId);
      if (s.status !== 'open') return;
      let shortCode = randomCode(2);
      while (s.participants.some((p) => p.shortCode === shortCode)) shortCode = randomCode(2);
      s.participants.push({
        id: crypto.randomUUID(),
        token: `demo-${crypto.randomUUID()}`,
        name,
        shortCode,
        joinedAt: new Date().toISOString(),
        submittedAt: null,
        answers: null,
      });
      this.changed(db, s);
    },
    submitNext: (sessionId: string): void => {
      const db = load();
      const s = this.byId(db, sessionId);
      const next = s.participants.find((p) => !p.submittedAt && p.token.startsWith('demo-'));
      if (s.status !== 'open' || !next) return;
      next.answers = ['תשובת הדגמה 1', 'תשובת הדגמה 2', 'תשובת הדגמה 3', 'תשובת הדגמה 4'];
      next.submittedAt = new Date().toISOString();
      this.changed(db, s);
    },
    reset: (): void => {
      localStorage.removeItem(DB_KEY);
    },
  };
}
