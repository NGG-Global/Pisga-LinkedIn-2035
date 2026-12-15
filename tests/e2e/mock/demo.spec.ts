import { expect, test } from '@playwright/test';

// Demo mode: the Mock adapter keeps everything in this browser. Tabs of one
// browser context share the data, which is how a demonstration is run.

test('demo mode is labelled, hides the demo controls by default, and runs a full session', async ({ context }) => {
  const admin = await context.newPage();
  await admin.setViewportSize({ width: 1440, height: 1000 });
  await admin.goto('/admin');
  await expect(admin.getByText('גרסת הדגמה: הנתונים נשמרים בדפדפן הזה בלבד')).toBeVisible();
  await admin.getByRole('button', { name: 'כניסה למצב הדגמה' }).click();
  await expect(admin.getByText('מצב הדגמה · ללא אבטחה אמיתית')).toBeVisible();

  await admin.getByRole('button', { name: 'יצירת סשן חדש' }).click();
  await admin.getByRole('button', { name: 'יצירה', exact: true }).click();
  await expect(admin.getByTestId('join-code')).toBeVisible();
  const code = (await admin.getByTestId('join-code').innerText()).trim();
  await expect(admin.getByText('בקר הדגמה')).toHaveCount(0); // only with ?demo=1

  await admin.goto(`${new URL(admin.url()).pathname}?demo=1`);
  await expect(admin.getByText('בקר הדגמה · לא חלק מהממשק')).toBeVisible();
  for (let i = 0; i < 4; i += 1) await admin.getByRole('button', { name: 'מצטרף חדש' }).click();
  for (let i = 0; i < 3; i += 1) await admin.getByRole('button', { name: 'הגשת כרטיס' }).click();
  await expect(admin.locator('.pz-person')).toHaveCount(4);

  const phone = await context.newPage();
  await phone.setViewportSize({ width: 390, height: 844 });
  await phone.goto(`/join/${code}`);
  await expect(phone.getByText('מצב הדגמה · הנתונים נשמרים בדפדפן הזה בלבד')).toBeVisible();
  await phone.locator('#first-name').fill('דנה');
  await phone.getByRole('button', { name: 'בואו נתחיל ←' }).click();
  for (let i = 1; i <= 4; i += 1) await phone.locator(`#q${i}`).fill(`תשובה ${i}`);
  await phone.getByRole('button', { name: 'שמירת הכרטיס והמשך' }).click();
  await expect(phone.getByRole('heading', { name: 'הכרטיס נשמר. עכשיו ממתינים לצימוד' })).toBeVisible();

  await admin.bringToFront();
  await expect(admin.locator('.pz-person')).toHaveCount(5);
  await admin.getByRole('button', { name: 'ביצוע הגרלה' }).click();
  await expect(admin.getByRole('dialog').getByTestId('dialog-ready')).toHaveText('4');
  await admin.getByRole('dialog').getByRole('button', { name: 'ביצוע הגרלה' }).click();
  await expect(admin.getByRole('heading', { name: 'קבוצות השיחה' })).toBeVisible();
  await expect(admin.locator('.pz-group')).toHaveCount(2);

  await phone.bringToFront();
  const skip = phone.getByRole('button', { name: 'דילוג' });
  const title = phone.getByRole('heading', { name: 'זמן להכיר!' });
  await expect(skip.or(title).first()).toBeVisible();
  if (await skip.isVisible()) await skip.click();
  await expect(title).toBeVisible();
  await expect(phone.locator('.pz-partner')).toHaveCount(1);
});
