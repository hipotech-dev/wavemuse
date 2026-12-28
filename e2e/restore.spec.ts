import { expect, test, type Page } from '@playwright/test';
import { wav } from '../src/tests/fixtures';

const files = ['Ann - Dawn', 'Ann - Noon'].map((name, i) => ({
  name: `${name}.wav`, mimeType: 'audio/wav', buffer: Buffer.from(wav(40, 220 + i * 110)),
}));

async function watchMedia(page: Page) {
  await page.addInitScript(() => {
    const play = HTMLMediaElement.prototype.play;
    HTMLMediaElement.prototype.play = function () {
      (window as unknown as { el: HTMLMediaElement }).el = this;
      return play.call(this);
    };
  });
}
const media = (page: Page) => page.evaluate(() => {
  const el = (window as unknown as { el?: HTMLMediaElement }).el;
  return { time: el?.currentTime ?? 0, paused: el?.paused ?? true };
});
const nav = (page: Page, name: string) => page.getByRole('navigation', { name: 'Main' }).getByRole('link', { name }).click();

test('resume, start over, then back up, wipe and restore', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await watchMedia(page);
  await page.goto('/');
  await page.getByRole('button', { name: 'Skip' }).click();
  await page.getByTestId('file-input').first().setInputFiles(files);
  await page.getByRole('button', { name: 'Done' }).click();

  await nav(page, 'Library');
  await page.getByRole('button', { name: 'Play', exact: true }).click();
  await expect.poll(async () => (await media(page)).time).toBeGreaterThan(0.5);
  await page.getByRole('button', { name: /Open player/ }).click();
  const seek = page.getByRole('slider', { name: 'Seek' });
  await seek.fill('20');
  await seek.press('ArrowRight');
  await page.getByRole('dialog').getByRole('button', { name: 'Pause' }).click();
  await page.getByRole('button', { name: 'Minimise player' }).click();

  // Reopen: nothing plays by itself; Continue Listening resumes where it stopped.
  await page.goto('/#/');
  await page.reload();
  const hero = page.getByRole('button', { name: /Resume/ });
  await expect(hero).toBeVisible();
  expect((await media(page)).paused).toBe(true);
  await hero.click();
  await expect.poll(async () => (await media(page)).paused).toBe(false);
  expect((await media(page)).time).toBeGreaterThan(20);

  await page.reload();
  await page.getByRole('button', { name: 'Start over' }).click();
  await expect.poll(async () => (await media(page)).paused).toBe(false);
  expect((await media(page)).time).toBeLessThan(10);

  // Back up, delete everything, restore.
  await nav(page, 'Settings');
  await page.getByRole('button', { name: 'Back up full library' }).click();
  const download = page.waitForEvent('download');
  await page.evaluate(() => { Object.defineProperty(navigator, 'canShare', { value: undefined, configurable: true }); });
  await page.getByRole('button', { name: /Save backup file/ }).click();
  const path = await (await download).path();
  await page.getByRole('button', { name: 'Delete library' }).click();
  await page.getByRole('button', { name: 'Delete everything' }).click();
  await expect(page.getByText(/0 songs/)).toBeVisible();

  await page.getByTestId('backup-input').setInputFiles(path);
  await page.getByRole('button', { name: 'Restore', exact: true }).click();
  await expect(page.getByText(/2 songs/)).toBeVisible();
  await nav(page, 'Library');
  await page.getByRole('button', { name: 'Play', exact: true }).click();
  await expect.poll(async () => (await media(page)).time).toBeGreaterThan(0.5);
  expect(errors).toEqual([]);
});
