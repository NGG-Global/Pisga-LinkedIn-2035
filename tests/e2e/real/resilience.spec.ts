import { expect, test } from '@playwright/test';
import jsQR from 'jsqr';
import { PNG } from 'pngjs';
import {
  API_URL,
  TEXT,
  answersFor,
  closeAll,
  createSession,
  fillCard,
  join,
  noHorizontalScroll,
  openAdmin,
  openParticipant,
  reachResult,
  ready,
  runDraw,
  submitCard,
} from './helpers';

test('network loss: the card is not lost, and the result arrives after reconnecting', async ({ browser }) => {
  const admin = await openAdmin(browser);
  const { code } = await createSession(admin);
  const other = await ready(browser, code, 'יואב');

  const dana = await openParticipant(browser, code);
  await join(dana, 'דנה');
  await fillCard(dana, answersFor('DANA'));

  // submit while offline: a clear message, the answers stay, nothing moves forward
  await dana.context.setOffline(true);
  await dana.page.getByRole('button', { name: TEXT.saveCard }).click();
  await expect(dana.page.getByRole('alert').filter({ hasText: 'אין חיבור לשרת כרגע' })).toBeVisible({ timeout: 30_000 });
  await expect(dana.page.locator('#q1')).toHaveValue('DANA-תשובה-1');
  await expect(admin.locator('.pz-person', { hasText: 'דנה' })).toContainText('ממלא/ת');

  await dana.context.setOffline(false);
  await submitCard(dana);
  await expect(admin.locator('.pz-person', { hasText: 'דנה' })).toContainText('מוכן/ה');

  // offline while waiting: the screen says so and keeps its state
  await dana.context.setOffline(true);
  await expect(dana.page.getByText(TEXT.reconnecting)).toBeVisible({ timeout: 30_000 });
  await expect(dana.page.getByRole('heading', { name: TEXT.waitingTitle })).toBeVisible();

  // the draw happens while this phone is offline: no event reaches it
  await runDraw(admin, 2);
  await expect(dana.page.getByRole('heading', { name: TEXT.waitingTitle })).toBeVisible();

  // back online: polling fetches the missed result
  await dana.context.setOffline(false);
  await reachResult(dana.page);
  await expect(dana.page.locator('.pz-partner__name')).toHaveText(['יואב']);
  await closeAll(dana, other, admin);
});

test('the saved card stays open when the draw happens, and offers the way forward', async ({ browser }) => {
  const admin = await openAdmin(browser);
  const { code } = await createSession(admin);
  const dana = await ready(browser, code, 'דנה');
  const yoav = await ready(browser, code, 'יואב');

  await dana.page.getByRole('button', { name: TEXT.openCard }).click();
  const lightbox = dana.page.getByRole('dialog');
  await expect(lightbox).toContainText('ממתינים שכולם יסיימו');
  await runDraw(admin, 2);
  await expect(lightbox).toContainText('ההגרלה בוצעה! השותף שלך מחכה');
  await expect(lightbox).toContainText('דנה-תשובה-1'); // the card did not close by itself
  await lightbox.getByRole('button', { name: 'לשיבוץ שלי' }).click();
  await reachResult(dana.page);
  await closeAll(dana, yoav, admin);
});

test('reduced motion: no matching sequence, straight to the result', async ({ browser }) => {
  const admin = await openAdmin(browser);
  const { code } = await createSession(admin);
  const calm = await openParticipant(browser, code, { reducedMotion: true });
  await join(calm, 'שקטה');
  await fillCard(calm, answersFor('CALM'));
  await submitCard(calm);
  const other = await ready(browser, code, 'יואב');
  await runDraw(admin, 2);
  await expect(calm.page.getByRole('heading', { name: TEXT.timeToMeet })).toBeVisible();
  await expect(calm.page.locator('.pz-match')).toHaveCount(0);
  await closeAll(calm, other, admin);
});

test('projection screen: a scannable QR code with the public link, live count, and the end state', async ({ browser }) => {
  const admin = await openAdmin(browser);
  const { code } = await createSession(admin);
  const context = await browser.newContext({ viewport: { width: 1280, height: 720 }, locale: 'he-IL' });
  const screen = await context.newPage();
  const traffic: string[] = [];
  screen.on('response', (response) => {
    if (response.url().startsWith(API_URL)) response.text().then((body) => traffic.push(body), () => {});
  });
  await screen.goto(`/present/${code}`);
  await expect(screen.getByText('סרקו את הקוד כדי להצטרף לפעילות')).toBeVisible();
  await expect(screen.getByTestId('projection-url')).toHaveText(`localhost:4173/join/${code}`);
  await expect(screen.getByTestId('projection-ready')).toHaveText('0');

  // decode the QR code exactly as a phone camera would
  await screen.waitForTimeout(1500); // entrance animation
  const shot = PNG.sync.read(await screen.locator('.pz-projection__qr-card').screenshot());
  const decoded = jsQR(new Uint8ClampedArray(shot.data), shot.width, shot.height);
  expect(decoded?.data).toBe(`http://localhost:4173/join/${code}`);
  // the link holds the public session code only
  expect(decoded?.data).not.toMatch(/token|secret|key|admin/i);

  // the same code on the facilitator screen
  const adminShot = PNG.sync.read(await admin.locator('.pz-qr-frame').screenshot());
  expect(jsQR(new Uint8ClampedArray(adminShot.data), adminShot.width, adminShot.height)?.data).toBe(
    `http://localhost:4173/join/${code}`,
  );

  const a = await ready(browser, code, 'אורית', 'SECRET-A');
  const b = await ready(browser, code, 'מיכל', 'SECRET-B');
  await expect(screen.getByTestId('projection-ready')).toHaveText('2');

  // the stage scales to a larger display without scrollbars
  await screen.setViewportSize({ width: 1920, height: 1080 });
  await noHorizontalScroll(screen);
  // the stage is rescaled on the resize event, one render later
  await expect
    .poll(async () => Math.round((await screen.locator('.pz-projection').boundingBox())?.width ?? 0))
    .toBe(1920);

  await runDraw(admin, 2);
  await expect(screen.getByText(TEXT.drawDone)).toBeVisible();
  await expect(screen.getByText('בדקו את הטלפון שלכם')).toBeVisible();

  // the plenary screen never received a name or an answer
  const all = traffic.join('\n');
  expect(all).not.toMatch(/אורית|מיכל|SECRET-/);
  await closeAll(a, b, admin);
  await context.close();
});

test('sessions are isolated, unknown links are closed, and the API refuses the unauthenticated', async ({ browser, request }) => {
  const admin = await openAdmin(browser);
  const first = await createSession(admin, 'סשן א');
  const inFirst = await ready(browser, first.code, 'אורית', 'FIRST');
  const second = await createSession(admin, 'סשן ב');
  const inSecond = await ready(browser, second.code, 'מיכל', 'SECOND');

  // each dashboard lists only its own people
  await expect(admin.locator('.pz-person')).toHaveText([/מיכל/]);
  await admin.getByRole('link', { name: /סשן א/ }).click();
  await expect(admin.locator('.pz-person')).toHaveText([/אורית/]);

  // drawing one session leaves the other open
  await runDraw(admin, 1);
  await expect(inFirst.page.getByText(TEXT.solo)).toBeVisible();
  await expect(inSecond.page.getByRole('heading', { name: TEXT.waitingTitle })).toBeVisible();
  expect(inSecond.received.join('\n')).not.toContain('FIRST-תשובה');

  // a token from one session is worth nothing in the other
  const token = await inFirst.page.evaluate((code) => localStorage.getItem(`pisga2035:token:${code}`), first.code);
  const cross = await request.get(`${API_URL}/sessions/${second.code}/me`, { headers: { 'x-pisga-token': token ?? '' } });
  expect(cross.status()).toBe(401);

  // facilitator endpoints need the facilitator token; a participant token is not one
  expect((await request.get(`${API_URL}/admin/sessions`)).status()).toBe(401);
  expect((await request.get(`${API_URL}/admin/sessions/${first.id}`, { headers: { 'x-pisga-admin': token ?? '' } })).status()).toBe(401);
  expect((await request.post(`${API_URL}/admin/sessions/${second.id}/draw`, { data: { expectedRevision: 1 } })).status()).toBe(401);

  // an unknown or malformed link shows the closed screen, not an error
  const stranger = await openParticipant(browser, 'ZZ00'); // "0" is never part of a code
  await expect(stranger.page.getByRole('heading', { name: TEXT.closedTitle })).toBeVisible();
  await stranger.page.goto('/no/such/page');
  await expect(stranger.page.getByRole('heading', { name: TEXT.closedTitle })).toBeVisible();
  await stranger.page.goto('/admin/session/00000000-0000-4000-8000-000000000000');
  await expect(stranger.page.getByLabel('קוד מנחה')).toBeVisible(); // not signed in: sign-in form only

  await closeAll(inFirst, inSecond, stranger, admin);
});

test('nothing secret is kept in the browser or put in a URL', async ({ browser }) => {
  const admin = await openAdmin(browser);
  const { code } = await createSession(admin);
  const dana = await openParticipant(browser, code);
  const urls: string[] = [];
  dana.page.on('request', (request) => urls.push(request.url()));
  await join(dana, 'דנה');
  await fillCard(dana, answersFor('DANA'));
  await submitCard(dana);

  const token = await dana.page.evaluate((c) => localStorage.getItem(`pisga2035:token:${c}`), code);
  expect(token).toMatch(/^[A-Za-z0-9_-]{43}$/);
  expect(urls.some((url) => url.includes(token as string))).toBe(false); // the token travels in a header only
  expect(dana.page.url()).not.toContain(token as string);

  const adminKeys = await admin.evaluate(() => Object.keys(localStorage));
  expect(adminKeys).toEqual(['pisga2035:admin']);
  const stored = await admin.evaluate(() => localStorage.getItem('pisga2035:admin') ?? '');
  expect(stored).not.toContain('local-development-secret'); // a signed, expiring token; never the secret itself
  await closeAll(dana, admin);
});
