import { expect, type Browser, type BrowserContext, type Page } from '@playwright/test';

export const ADMIN_SECRET = 'local-development-secret';
export const API_URL = 'http://127.0.0.1:8787/pisga-2035-api';

export const TEXT = {
  start: 'בואו נתחיל ←',
  saveCard: 'שמירת הכרטיס והמשך',
  waitingTitle: 'הכרטיס נשמר. עכשיו ממתינים לצימוד',
  openCard: 'צפייה בכרטיס שלי',
  timeToMeet: 'זמן להכיר!',
  showCard: 'הצגת הכרטיס שלי',
  skip: 'דילוג',
  drawDone: 'ההגרלה הסתיימה',
  solo: 'לא נמצא כרגע שותף לשיחה. המנחה יכוון אותך להמשך.',
  missed: 'ההגרלה הסתיימה. אפשר לפנות למנחה להמשך הפעילות.',
  closedTitle: 'הפעילות אינה זמינה',
  draw: 'ביצוע הגרלה',
  newSession: 'יצירת סשן חדש',
  create: 'יצירה',
  reconnecting: 'מתחברים מחדש…',
  groupsTitle: 'קבוצות השיחה',
};

let adminState: Awaited<ReturnType<BrowserContext['storageState']>> | null = null;

/** A signed-in facilitator page. The sign-in itself happens once per worker. */
export async function openAdmin(browser: Browser): Promise<Page> {
  const context = await browser.newContext({
    viewport: { width: 1440, height: 1000 },
    locale: 'he-IL',
    storageState: adminState ?? undefined,
  });
  const page = await context.newPage();
  await page.goto('/admin');
  if (!adminState) {
    await page.getByLabel('קוד מנחה').fill(ADMIN_SECRET);
    await page.getByRole('button', { name: 'כניסה', exact: true }).click();
    await expect(page.getByRole('heading', { name: 'הסשנים שלי' })).toBeVisible();
    adminState = await context.storageState();
  }
  await expect(page.getByRole('heading', { name: 'הסשנים שלי' })).toBeVisible();
  return page;
}

export async function createSession(admin: Page, title?: string): Promise<{ code: string; id: string }> {
  // read the session on screen BEFORE creating the next one: afterwards it may already be the new one
  const dash = admin.locator('.pz-dash');
  const previous = (await dash.count()) > 0 ? await dash.getAttribute('data-session-id') : null;
  await admin.getByRole('button', { name: TEXT.newSession }).first().click();
  if (title) await admin.getByLabel('שם הפעילות').fill(title);
  await admin.getByRole('button', { name: TEXT.create, exact: true }).click();
  await admin.waitForURL((url) => /\/admin\/session\/[0-9a-f-]{36}$/.test(url.pathname) && !url.pathname.endsWith(previous ?? '-'));
  const id = new URL(admin.url()).pathname.split('/').pop() as string;
  // the dashboard of the NEW session, not the one that was on screen before
  await expect(admin.locator(`.pz-dash[data-session-id="${id}"]`)).toBeVisible();
  const code = (await admin.getByTestId('join-code').innerText()).trim();
  expect(code).toMatch(/^[A-HJ-NP-Z2-9]{8}$/);
  return { code, id };
}

export interface Participant {
  page: Page;
  context: BrowserContext;
  /** Every JSON body this browser received from the API. */
  received: string[];
}

/** An independent browser (own storage) that opens the join link, as a phone would. */
export async function openParticipant(
  browser: Browser,
  code: string,
  options: { width?: number; height?: number; reducedMotion?: boolean } = {},
): Promise<Participant> {
  const context = await browser.newContext({
    viewport: { width: options.width ?? 390, height: options.height ?? 844 },
    locale: 'he-IL',
    hasTouch: true,
    reducedMotion: options.reducedMotion ? 'reduce' : 'no-preference',
  });
  const page = await context.newPage();
  const received: string[] = [];
  page.on('response', (response) => {
    if (!response.url().startsWith(API_URL)) return;
    response
      .text()
      .then((body) => received.push(body))
      .catch(() => {});
  });
  await page.goto(`/join/${code}`);
  return { page, context, received };
}

export async function join(participant: Participant, name: string): Promise<void> {
  const { page } = participant;
  await page.locator('#first-name').fill(name);
  await page.getByRole('button', { name: TEXT.start }).click();
  await expect(page.locator('#q1')).toBeVisible();
}

export async function fillCard(participant: Participant, answers: string[]): Promise<void> {
  for (let i = 0; i < answers.length; i += 1) {
    await participant.page.locator(`#q${i + 1}`).fill(answers[i]);
  }
}

export async function submitCard(participant: Participant): Promise<void> {
  await participant.page.getByRole('button', { name: TEXT.saveCard }).click();
  await expect(participant.page.getByRole('heading', { name: TEXT.waitingTitle })).toBeVisible();
}

export function answersFor(tag: string): string[] {
  return [1, 2, 3, 4].map((n) => `${tag}-תשובה-${n}`);
}

/** Joins, fills and submits in one step. */
export async function ready(browser: Browser, code: string, name: string, tag = name): Promise<Participant> {
  const participant = await openParticipant(browser, code);
  await join(participant, name);
  await fillCard(participant, answersFor(tag));
  await submitCard(participant);
  return participant;
}

/** Draws once the facilitator's screen shows the expected number of ready cards. */
export async function runDraw(admin: Page, readyCards: number): Promise<void> {
  await expect(admin.locator('.pz-pill--ready')).toHaveCount(readyCards);
  await admin.getByRole('button', { name: TEXT.draw }).click();
  const dialog = admin.getByRole('dialog');
  await expect(dialog.getByTestId('dialog-ready')).toHaveText(String(readyCards));
  await dialog.getByRole('button', { name: TEXT.draw }).click();
  await expect(admin.getByRole('heading', { name: TEXT.groupsTitle })).toBeVisible();
}

/** Waits for the result screen, skipping the matching sequence when it plays. */
export async function reachResult(page: Page): Promise<void> {
  const skip = page.getByRole('button', { name: TEXT.skip });
  const title = page.getByRole('heading', { name: TEXT.timeToMeet });
  await expect(skip.or(title).first()).toBeVisible();
  if (await skip.isVisible()) await skip.click();
  await expect(title).toBeVisible();
}

export async function noHorizontalScroll(page: Page): Promise<void> {
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(overflow).toBeLessThanOrEqual(1);
}

export async function closeAll(...items: Array<Participant | Page>): Promise<void> {
  for (const item of items) {
    await ('context' in item && 'received' in item ? item.context : (item as Page).context()).close();
  }
}
