import { expect, test } from '@playwright/test';
import {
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

const WIDTHS = [
  { width: 360, height: 740 },
  { width: 390, height: 844 },
  { width: 768, height: 1024 },
  { width: 1440, height: 900 },
];

test('right-to-left and responsive on every participant screen, 360 to 1440', async ({ browser }) => {
  const admin = await openAdmin(browser);
  const { code } = await createSession(admin);
  const partner = await ready(browser, code, 'Michael');
  const me = await openParticipant(browser, code, WIDTHS[0]);
  const page = me.page;

  const check = async (label: string) => {
    for (const size of WIDTHS) {
      await page.setViewportSize(size);
      await noHorizontalScroll(page);
    }
    await page.setViewportSize(WIDTHS[0]);
    expect(await page.evaluate(() => document.documentElement.dir), label).toBe('rtl');
    expect(await page.evaluate(() => document.documentElement.lang), label).toBe('he');
  };

  await expect(page.locator('#first-name')).toBeVisible();
  await check('join');
  // tap targets on the first screen are at least 44px high
  for (const target of [page.locator('#first-name'), page.getByRole('button', { name: TEXT.start })]) {
    expect((await target.boundingBox())?.height ?? 0).toBeGreaterThanOrEqual(44);
  }

  // a long name in mixed Hebrew and English does not break the layout
  await join(me, 'אלכסנדרה-מרגריטה Von Habsburg');
  await check('card');
  await fillCard(me, [...answersFor('ME').slice(0, 3), 'מילהארוכהמאודבלירווחים'.repeat(12) + ' with English, 123.']);
  await expect(page.getByText('4 מתוך 4 שאלות מולאו')).toBeVisible();
  await submitCard(me);
  await check('waiting');

  await page.getByRole('button', { name: TEXT.openCard }).click();
  await expect(page.getByRole('dialog')).toBeVisible();
  await check('lightbox');
  const close = page.getByRole('button', { name: 'סגירת הכרטיס' });
  expect((await close.boundingBox())?.width ?? 0).toBeGreaterThanOrEqual(44);
  await close.click();

  await runDraw(admin, 2);
  await reachResult(page);
  await check('result');
  await expect(page.locator('.pz-partner__name')).toHaveText(['Michael']);

  await page.getByRole('button', { name: TEXT.showCard }).click();
  await expect(page.locator('.pz-mycard')).toBeVisible();
  await check('my card');
  await closeAll(me, partner, admin);
});

test('facilitator dashboard: no horizontal scroll from phone to desktop, before and after the draw', async ({ browser }) => {
  const admin = await openAdmin(browser);
  const { code } = await createSession(admin);
  const people = [];
  for (const name of ['אורית', 'יואב', 'Michael', 'דנה', 'דנה']) people.push(await ready(browser, code, name));
  await expect(admin.locator('.pz-person')).toHaveCount(5);

  const check = async () => {
    for (const size of [...WIDTHS, { width: 1280, height: 720 }]) {
      await admin.setViewportSize(size);
      await noHorizontalScroll(admin);
    }
    await admin.setViewportSize({ width: 1440, height: 1000 });
  };
  await check();
  await admin.getByRole('button', { name: TEXT.draw }).click();
  await expect(admin.getByRole('dialog')).toBeVisible();
  await admin.setViewportSize({ width: 360, height: 740 });
  await noHorizontalScroll(admin);
  await expect(admin.getByRole('dialog').getByRole('button', { name: TEXT.draw })).toBeInViewport();
  await admin.setViewportSize({ width: 1440, height: 1000 });
  await admin.getByRole('dialog').getByRole('button', { name: TEXT.draw }).click();
  await expect(admin.getByRole('heading', { name: TEXT.groupsTitle })).toBeVisible();
  await expect(admin.locator('.pz-group--trio')).toHaveCount(1);
  await expect(admin.locator('.pz-group')).toHaveCount(2);
  await check();

  // "new session" after the draw opens the form; the finished session stays in the list
  await admin.getByRole('button', { name: TEXT.newSession }).last().click();
  await expect(admin.getByLabel('שם הפעילות')).toBeVisible();
  await closeAll(...people, admin);
});

test('keyboard: the whole participant path works without a pointer', async ({ browser }) => {
  const admin = await openAdmin(browser);
  const { code } = await createSession(admin);
  const me = await openParticipant(browser, code);
  const page = me.page;
  await page.locator('#first-name').focus();
  await page.keyboard.type('מקלדת');
  await page.keyboard.press('Enter');
  await expect(page.locator('#q1')).toBeVisible();
  await page.locator('#q1').focus();
  for (let i = 0; i < 4; i += 1) {
    await page.keyboard.type(`תשובה ${i + 1}`);
    await page.keyboard.press('Tab');
  }
  await expect(page.getByRole('button', { name: TEXT.saveCard })).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page.getByRole('heading', { name: TEXT.waitingTitle })).toBeVisible();
  await closeAll(me, admin);
});
