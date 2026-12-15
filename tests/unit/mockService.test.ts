import { describe, expect, it } from 'vitest';
import { ActivityError } from '../../src/features/pisga/services/ActivityService';
import { MockActivityService } from '../../src/features/pisga/services/mock/MockActivityService';
import type { Answers } from '../../src/features/pisga/types';

const ANSWERS: Answers = ['א', 'ב', 'ג', 'ד'];

async function codeOf(error: Promise<unknown>): Promise<string> {
  try {
    await error;
  } catch (raw) {
    return raw instanceof ActivityError ? raw.code : 'OTHER';
  }
  return 'NO_ERROR';
}

async function openSession(service: MockActivityService) {
  await service.adminLogin('');
  return service.createSession('LinkedIn 2035');
}

describe('MockActivityService', () => {
  it('walks one participant through join, submit and a pair draw', async () => {
    const service = new MockActivityService(0);
    const created = await openSession(service);
    const code = created.session.code;

    const joined = await service.join(code, '  דנה  ');
    expect(joined.me).toMatchObject({ name: 'דנה', state: 'joined', showCode: false });
    expect(service.hasIdentity(code)).toBe(true);

    // joining again from the same browser resumes the same participant
    await service.join(code, 'דנה');
    expect((await service.getAdminSession(created.session.id)).counts.joined).toBe(1);

    const saved = await service.submitCard(code, ANSWERS);
    expect(saved.me.state).toBe('submitted');
    expect(saved.card?.answers).toEqual(ANSWERS);
    // a second submit keeps the first card
    const again = await service.submitCard(code, ['1', '2', '3', '4']);
    expect(again.card?.answers).toEqual(ANSWERS);

    service.demo.addParticipant(created.session.id, 'יואב');
    service.demo.submitNext(created.session.id);
    service.demo.addParticipant(created.session.id, 'מאחר');

    const before = await service.getAdminSession(created.session.id);
    expect(before.counts).toEqual({ joined: 3, submitted: 2, filling: 1 });
    const drawn = await service.draw(created.session.id, before.session.revision);
    expect(drawn.session.status).toBe('drawn');
    expect(drawn.draw).toMatchObject({ eligibleCount: 2, pairCount: 1, trioCount: 0, unmatchedCount: 0 });
    expect(drawn.draw?.unassigned.map((p) => p.name)).toEqual(['מאחר']);

    const me = await service.getMe(code);
    expect(me.me.state).toBe('assigned');
    expect(me.partners).toEqual([{ name: 'יואב', shortCode: expect.any(String), showCode: false, hasPhoto: false }]);
    // a partner is a name only: no answers travel with it
    expect(JSON.stringify(me.partners)).not.toContain('תשובת הדגמה');
    expect(me.counts).toBeNull();

    // the draw is final
    const repeat = await service.draw(created.session.id, drawn.session.revision);
    expect(repeat.draw?.groups).toEqual(drawn.draw?.groups);
    expect((await service.getPublicSession(code)).status).toBe('drawn');
  });

  it('issues a four-character code and keeps the photo with the card', async () => {
    const service = new MockActivityService(0);
    const created = await openSession(service);
    const code = created.session.code;
    expect(code).toMatch(/^[A-HJ-NP-Z2-9]{4}$/);
    await service.join(code, 'דנה');

    const photo = `data:image/jpeg;base64,/9j/${'A'.repeat(200)}`;
    expect(await codeOf(service.submitCard(code, ANSWERS, 'data:image/png;base64,iVBORw0KGgo' + 'A'.repeat(200)))).toBe('INVALID_INPUT');
    const saved = await service.submitCard(code, ANSWERS, photo);
    expect(saved.me.hasPhoto).toBe(true);
    expect(await service.getPhotos(code)).toEqual({ me: photo, partners: [] });
    // the facilitator never receives it
    expect(JSON.stringify(await service.getAdminSession(created.session.id))).not.toContain('data:image');
  });

  it('never gives the facilitator any answers', async () => {
    const service = new MockActivityService(0);
    const created = await openSession(service);
    await service.join(created.session.code, 'דנה');
    await service.submitCard(created.session.code, ['SECRET-1', 'SECRET-2', 'SECRET-3', 'SECRET-4']);
    const admin = await service.getAdminSession(created.session.id);
    expect(JSON.stringify(admin)).not.toContain('SECRET');
    expect(JSON.stringify(await service.getPublicSession(created.session.code))).not.toContain('SECRET');
  });

  it('marks duplicate names with a short code', async () => {
    const service = new MockActivityService(0);
    const created = await openSession(service);
    await service.join(created.session.code, 'דנה');
    service.demo.addParticipant(created.session.id, 'דנה');
    service.demo.addParticipant(created.session.id, 'רונן');
    const admin = await service.getAdminSession(created.session.id);
    const dana = admin.participants.filter((p) => p.name === 'דנה');
    expect(dana).toHaveLength(2);
    expect(dana.every((p) => p.showCode)).toBe(true);
    expect(new Set(dana.map((p) => p.shortCode)).size).toBe(2);
    expect(admin.participants.find((p) => p.name === 'רונן')?.showCode).toBe(false);
  });

  it('enforces the rules a server would enforce', async () => {
    const service = new MockActivityService(0);
    const created = await openSession(service);
    const { id, code } = created.session;

    expect(await codeOf(service.getPublicSession('NOPE1234'))).toBe('SESSION_NOT_FOUND');
    expect(await codeOf(service.join(code, '   '))).toBe('INVALID_INPUT');
    expect(await codeOf(service.draw(id, created.session.revision))).toBe('NO_SUBMISSIONS');

    await service.join(code, 'דנה');
    expect(await codeOf(service.submitCard(code, ['a', '', 'c', 'd']))).toBe('INVALID_INPUT');
    await service.submitCard(code, ANSWERS);
    expect(await codeOf(service.draw(id, created.session.revision))).toBe('STALE_CONFIRMATION');

    const fresh = await service.getAdminSession(id);
    const drawn = await service.draw(id, fresh.session.revision);
    expect(drawn.draw).toMatchObject({ eligibleCount: 1, pairCount: 0, trioCount: 0, unmatchedCount: 1 });
    expect((await service.getMe(code)).me.state).toBe('unmatched');
  });

  it('closes joining and submitting after the draw', async () => {
    const service = new MockActivityService(0);
    const created = await openSession(service);
    const { id, code } = created.session;
    service.demo.addParticipant(id, 'א');
    service.demo.submitNext(id);
    service.demo.addParticipant(id, 'ב');
    service.demo.submitNext(id);
    await service.join(code, 'מאחרת');
    const fresh = await service.getAdminSession(id);
    await service.draw(id, fresh.session.revision);

    expect(await codeOf(service.submitCard(code, ANSWERS))).toBe('SESSION_CLOSED');
    expect((await service.getMe(code)).me.state).toBe('excluded');
    localStorage.removeItem(`pisga2035:token:${code}`);
    expect(await codeOf(service.join(code, 'חדש'))).toBe('SESSION_CLOSED');
  });

  it('forms one trio when the number of cards is odd', async () => {
    const service = new MockActivityService(0);
    const created = await openSession(service);
    const { id } = created.session;
    for (let i = 0; i < 7; i += 1) {
      service.demo.addParticipant(id, `משתתף ${i}`);
      service.demo.submitNext(id);
    }
    const fresh = await service.getAdminSession(id);
    const drawn = await service.draw(id, fresh.session.revision);
    expect(drawn.draw).toMatchObject({ eligibleCount: 7, pairCount: 2, trioCount: 1, unmatchedCount: 0 });
    const members = drawn.draw?.groups.flatMap((g) => g.members.map((m) => m.name)) ?? [];
    expect(new Set(members).size).toBe(7);
  });

  it('reports a network failure while offline and requires sign-in for facilitator calls', async () => {
    const service = new MockActivityService(0);
    expect(await codeOf(service.listSessions())).toBe('UNAUTHORIZED');
    await openSession(service);
    service.demo.setOffline(true);
    expect(await codeOf(service.listSessions())).toBe('NETWORK_ERROR');
    service.demo.setOffline(false);
    expect(await service.listSessions()).toHaveLength(1);
  });
});
