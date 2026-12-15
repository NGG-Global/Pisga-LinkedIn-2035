import { expect, test } from '@playwright/test';
import {
  ADMIN_SECRET,
  TEXT,
  answersFor,
  closeAll,
  createSession,
  fillCard,
  join,
  openAdmin,
  openParticipant,
  reachResult,
  ready,
  runDraw,
  submitCard,
} from './helpers';

test('facilitator sign-in refuses a wrong code and accepts the right one', async ({ page }) => {
  await page.goto('/admin');
  await page.getByLabel('קוד מנחה').fill('not-the-secret-at-all');
  await page.getByRole('button', { name: 'כניסה', exact: true }).click();
  await expect(page.getByRole('alert')).toContainText('הקוד שהוזן אינו נכון');
  await expect(page.getByRole('heading', { name: 'הסשנים שלי' })).toHaveCount(0);

  await page.getByLabel('קוד מנחה').fill(ADMIN_SECRET);
  await page.getByRole('button', { name: 'כניסה', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'הסשנים שלי' })).toBeVisible();
  // real mode never shows the demo badge or the demo controls
  await expect(page.getByText('מצב הדגמה')).toHaveCount(0);
  await page.goto('/admin?demo=1');
  await expect(page.getByText('בקר הדגמה')).toHaveCount(0);
});

test('pair: join, fill, refresh, submit, wait, draw, meet', async ({ browser }) => {
  const admin = await openAdmin(browser);
  const { code } = await createSession(admin);
  await expect(admin.getByTestId('join-url')).toHaveText(`localhost:4173/join/${code}`);
  await expect(admin.getByText('עדיין לא הצטרפו משתתפים')).toBeVisible();

  const dana = await openParticipant(browser, code);
  await join(dana, 'דנה');
  await expect(admin.getByTestId('metrics')).toContainText('1'); // facilitator sees the join without reloading

  // an incomplete card is refused and nothing is sent
  await dana.page.locator('#q1').fill('טיוטה ראשונה');
  await dana.page.getByRole('button', { name: TEXT.saveCard }).click();
  await expect(dana.page.getByText('נשארו 3 שאלות למילוי')).toBeVisible();

  // a refresh keeps the participant and the draft
  await dana.page.reload();
  await expect(dana.page.locator('#q1')).toHaveValue('טיוטה ראשונה');
  await fillCard(dana, answersFor('DANA'));
  await submitCard(dana);

  const yoav = await ready(browser, code, 'יואב', 'YOAV');
  const late = await openParticipant(browser, code);
  await join(late, 'מאחר');

  // waiting screen shows aggregate numbers only
  await expect(dana.page.locator('.pz-galaxy__counts')).toContainText('2 מתוך 3 כרטיסים מוכנים');
  // a refresh in the waiting state stays in the waiting state, with the saved card read-only
  await dana.page.reload();
  await expect(dana.page.getByRole('heading', { name: TEXT.waitingTitle })).toBeVisible();
  await dana.page.getByRole('button', { name: TEXT.openCard }).click();
  await expect(dana.page.getByRole('dialog')).toContainText('DANA-תשובה-1');
  await expect(dana.page.locator('textarea')).toHaveCount(0);
  await dana.page.keyboard.press('Escape');

  // facilitator: names and status, never answers
  await expect(admin.locator('.pz-person')).toHaveCount(3);
  await expect(admin.locator('.pz-person', { hasText: 'מאחר' })).toContainText('ממלא/ת');
  await expect(admin.locator('.pz-person', { hasText: 'דנה' })).toContainText('מוכן/ה');
  expect(await admin.content()).not.toContain('DANA-תשובה');

  // confirmation dialog shows the exact numbers
  await admin.getByRole('button', { name: TEXT.draw }).click();
  const dialog = admin.getByRole('dialog');
  await expect(dialog.getByTestId('dialog-ready')).toHaveText('2');
  await expect(dialog.getByTestId('dialog-filling')).toHaveText('1');
  await expect(dialog).toContainText('צפי: זוג אחד.');
  await dialog.getByRole('button', { name: TEXT.draw }).click();
  await expect(admin.getByRole('heading', { name: TEXT.groupsTitle })).toBeVisible();
  await expect(admin.getByTestId('session-status')).toContainText(TEXT.drawDone);
  await expect(admin.locator('.pz-group')).toHaveCount(1);
  await expect(admin.locator('.pz-leftout')).toContainText('מאחר');
  await expect(admin.getByRole('button', { name: TEXT.draw })).toHaveCount(0); // no second draw

  // both partners see each other
  await reachResult(dana.page);
  await expect(dana.page.locator('.pz-partner__name')).toHaveText(['יואב']);
  await reachResult(yoav.page);
  await expect(yoav.page.locator('.pz-partner__name')).toHaveText(['דנה']);

  // the one who never submitted gets the "missed" message and can no longer submit
  await expect(late.page.getByText(TEXT.missed)).toBeVisible();
  await expect(late.page.locator('textarea')).toHaveCount(0);

  // a refresh keeps the result and does not replay the sequence
  await dana.page.reload();
  await expect(dana.page.getByRole('heading', { name: TEXT.timeToMeet })).toBeVisible();
  await expect(dana.page.getByRole('button', { name: TEXT.skip })).toHaveCount(0);

  // "my card" shows only the participant's own answers
  await dana.page.getByRole('button', { name: TEXT.showCard }).click();
  await expect(dana.page).toHaveURL(new RegExp(`/join/${code}/my-card$`));
  await expect(dana.page.locator('.pz-mycard')).toContainText('DANA-תשובה-4');
  await dana.page.reload(); // deep link survives a refresh
  await expect(dana.page.locator('.pz-mycard')).toContainText('DANA-תשובה-1');
  await dana.page.getByRole('button', { name: 'חזרה לשיבוץ' }).click();
  await expect(dana.page.getByRole('heading', { name: TEXT.timeToMeet })).toBeVisible();

  // privacy on the wire: nobody ever received another person's answers
  const danaTraffic = dana.received.join('\n');
  const yoavTraffic = yoav.received.join('\n');
  expect(danaTraffic).toContain('DANA-תשובה-1');
  expect(danaTraffic).not.toContain('YOAV-תשובה');
  expect(yoavTraffic).not.toContain('DANA-תשובה');
  expect(late.received.join('\n')).not.toMatch(/DANA-תשובה|YOAV-תשובה/);

  // a newcomer after the draw cannot join
  const tooLate = await openParticipant(browser, code);
  await expect(tooLate.page.getByRole('heading', { name: TEXT.closedTitle })).toBeVisible();

  await closeAll(dana, yoav, late, tooLate, admin);
});

test('trio: three cards make one group of three, with duplicate names told apart', async ({ browser }) => {
  const admin = await openAdmin(browser);
  const { code } = await createSession(admin, 'סשן שלישייה');
  await expect(admin.locator('.pz-dash__title')).toHaveText('סשן שלישייה');

  const a = await ready(browser, code, 'דנה', 'A');
  const b = await ready(browser, code, 'דנה', 'B');
  const c = await ready(browser, code, 'רונן', 'C');

  await expect(admin.locator('.pz-person .pz-code')).toHaveCount(2); // the two "דנה" carry a short code
  await admin.getByRole('button', { name: TEXT.draw }).click();
  await expect(admin.getByRole('dialog')).toContainText('צפי: שלישייה אחת.');
  await admin.getByRole('dialog').getByRole('button', { name: TEXT.draw }).click();
  await expect(admin.locator('.pz-group--trio')).toHaveCount(1);
  await expect(admin.locator('.pz-group__member')).toHaveCount(3);

  await reachResult(c.page);
  await expect(c.page.getByText('השותפים שלך לשיחה')).toBeVisible();
  await expect(c.page.locator('.pz-partner')).toHaveCount(2);
  await expect(c.page.locator('.pz-partner .pz-code')).toHaveCount(2);
  await reachResult(a.page);
  expect((await a.page.locator('.pz-partner__name').allInnerTexts()).sort()).toEqual(['דנה', 'רונן']);

  await closeAll(a, b, c, admin);
});

test('single card: the participant is told there is no partner', async ({ browser }) => {
  const admin = await openAdmin(browser);
  const { code } = await createSession(admin);
  const only = await ready(browser, code, 'בודדה');

  await expect(admin.getByText('רק משתתף/ת אחד/ת מוכן/ה')).toBeVisible();
  await admin.getByRole('button', { name: TEXT.draw }).click();
  await expect(admin.getByRole('dialog')).toContainText('משתתף/ת אחד/ת יקבל/ו הודעה שלא נמצא שותף.');
  await admin.getByRole('dialog').getByRole('button', { name: TEXT.draw }).click();
  await expect(admin.getByRole('heading', { name: TEXT.groupsTitle })).toBeVisible();
  await expect(admin.locator('.pz-group')).toHaveCount(0);

  await expect(only.page.getByText(TEXT.solo)).toBeVisible();
  await only.page.getByRole('button', { name: 'לכרטיס שלי' }).click();
  await expect(only.page.locator('.pz-mycard')).toContainText('בודדה-תשובה-1');
  await closeAll(only, admin);
});

test('draw is disabled until a card is ready, and a stale confirmation is caught', async ({ browser }) => {
  const admin = await openAdmin(browser);
  const { code } = await createSession(admin);
  await expect(admin.getByRole('button', { name: TEXT.draw })).toBeDisabled();

  const a = await ready(browser, code, 'אורית');
  const b = await ready(browser, code, 'מיכל');
  const c = await openParticipant(browser, code);
  await join(c, 'גיל');
  await fillCard(c, answersFor('GIL'));

  await expect(admin.getByRole('button', { name: TEXT.draw })).toBeEnabled();
  await admin.getByRole('button', { name: TEXT.draw }).click();
  const dialog = admin.getByRole('dialog');
  await expect(dialog.getByTestId('dialog-ready')).toHaveText('2');

  // a third card arrives while the dialog is open
  await submitCard(c);
  await expect(dialog.getByTestId('dialog-ready')).toHaveText('3');
  await expect(dialog).toContainText('המספרים התעדכנו מאז שנפתח החלון');
  await expect(dialog).toContainText('צפי: שלישייה אחת.');

  // Escape cancels and returns focus to the button that opened the dialog
  await admin.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);
  await expect(admin.getByRole('button', { name: TEXT.draw })).toBeFocused();

  await runDraw(admin, 3);
  await expect(admin.locator('.pz-group--trio')).toHaveCount(1);
  await closeAll(a, b, c, admin);
});
