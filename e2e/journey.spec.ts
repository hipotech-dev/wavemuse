import { expect, test, type Page } from '@playwright/test';
import { wav } from '../src/tests/fixtures';

const files = ['Ann - Dawn', 'Ann - Noon', 'Ben - Dusk'].map((name, i) => ({
  name: `${name}.wav`, mimeType: 'audio/wav', buffer: Buffer.from(wav(40, 220 + i * 110)),
}));

const title = (page: Page) => page.getByTestId('player-title');
const nav = (page: Page, name: string) => page.getByRole('navigation', { name: 'Main' }).getByRole('link', { name }).click();

test('first launch, import, play, organise, restart and play offline', async ({ page, context }) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => { if (m.type() === 'error' || m.type() === 'warning') errors.push(m.text()); });
  // Keep hold of the player's media element so the test can inspect real playback.
  await page.addInitScript(() => {
    const play = HTMLMediaElement.prototype.play;
    HTMLMediaElement.prototype.play = function () {
      (window as unknown as { el: HTMLMediaElement }).el = this;
      return play.call(this);
    };
  });
  const media = () => page.evaluate(() => {
    const el = (window as unknown as { el: HTMLMediaElement }).el;
    return { time: el.currentTime, paused: el.paused };
  });

  await page.goto('/');
  await page.getByRole('button', { name: 'Skip' }).click();
  await expect(page.getByText('Your library is waiting')).toBeVisible();

  await page.getByTestId('file-input').first().setInputFiles(files);
  await expect(page.getByText('3 songs added')).toBeVisible();
  await page.getByRole('button', { name: 'Done' }).click();
  await expect(page.getByTestId('stat-Songs')).toHaveText('3');

  await nav(page, 'Library');
  await page.getByRole('button', { name: 'Play', exact: true }).click();
  await expect(page.getByTestId('mini-title')).toHaveText('Dawn');
  await expect.poll(async () => (await media()).time).toBeGreaterThan(0.5);

  await page.getByRole('button', { name: /Open player/ }).click();
  const player = page.getByRole('dialog', { name: 'Now playing' });
  await player.getByRole('button', { name: 'Pause' }).click();
  expect((await media()).paused).toBe(true);
  await player.getByRole('button', { name: 'Play', exact: true }).click();
  await expect.poll(async () => (await media()).paused).toBe(false);

  await player.getByRole('button', { name: 'Next track' }).click();
  await expect(title(page)).toHaveText('Dusk'); // sorted by title: Dawn, Dusk, Noon
  await player.getByRole('button', { name: 'Previous track' }).click();
  await expect(title(page)).toHaveText('Dawn');

  await player.getByRole('slider', { name: 'Seek' }).fill('30');
  await player.getByRole('slider', { name: 'Seek' }).press('ArrowRight');
  await expect.poll(async () => (await media()).time).toBeGreaterThan(30);

  await player.getByRole('button', { name: 'Shuffle' }).click();
  await expect(player.getByRole('button', { name: 'Shuffle' })).toHaveAttribute('aria-pressed', 'true');
  await player.getByRole('button', { name: 'Shuffle' }).click();
  await player.getByRole('button', { name: 'Repeat: off' }).click();
  await player.getByRole('button', { name: 'Repeat: all' }).click();
  await expect(player.getByRole('button', { name: 'Repeat: one' })).toBeVisible();

  await player.getByRole('button', { name: 'Add Dawn to favourites' }).click();
  await player.getByRole('button', { name: 'Queue' }).click();
  await expect(player.getByTestId('queue')).toContainText('Up next (2)');
  await player.getByRole('button', { name: 'Minimise player' }).click();

  await nav(page, 'Playlists');
  await page.getByRole('button', { name: 'New playlist' }).click();
  await page.getByRole('textbox', { name: 'New playlist' }).fill('Road trip');
  await page.getByRole('button', { name: 'Create' }).click();
  await page.getByRole('button', { name: 'Add songs' }).click();
  await page.getByRole('button', { name: 'Add Noon' }).click();
  await page.getByRole('button', { name: 'Close' }).click();
  await expect(page.getByText('1 song ·')).toBeVisible();

  await nav(page, 'Explore');
  await page.getByRole('searchbox').fill('dus');
  await expect(page.getByRole('button', { name: /^Dusk/ })).toBeVisible();

  // Edit metadata
  await page.getByRole('button', { name: 'More options for Dusk' }).click();
  await page.getByRole('button', { name: 'Edit details' }).click();
  await page.getByRole('textbox', { name: 'Title' }).fill('Twilight');
  await page.getByRole('button', { name: 'Save' }).click();
  await page.getByRole('searchbox').fill('twil');
  await expect(page.getByRole('button', { name: /^Twilight/ })).toBeVisible();

  // Restart, then go offline and restart again.
  await page.evaluate(() => navigator.serviceWorker.ready.then(() => undefined));
  await page.waitForTimeout(500);
  await context.setOffline(true);
  await page.goto('/#/');
  await page.reload();
  await expect(page.getByTestId('stat-Songs')).toHaveText('3');
  await expect(page.getByTestId('stat-Playlists')).toHaveText('1');
  await expect(page.getByTestId('mini-title')).toHaveText('Dawn');
  await expect(page.getByRole('button', { name: 'Remove Dawn from favourites' }).first()).toBeVisible();
  await page.getByTestId('mini-player').getByRole('button', { name: 'Play', exact: true }).click();
  await expect.poll(async () => (await media()).time).toBeGreaterThan(30);
  await expect.poll(async () => (await media()).paused).toBe(false);

  // Delete a song that is in the playlist.
  await nav(page, 'Library');
  await page.getByRole('button', { name: 'More options for Noon' }).click();
  await page.getByRole('button', { name: 'Delete from library' }).click();
  await page.getByRole('button', { name: 'Delete', exact: true }).click();
  await expect(page.getByText(/^2 songs/)).toBeVisible();
  await expect(page.getByRole('button', { name: 'More options for Noon' })).toHaveCount(0);

  for (const name of ['Home', 'Playlists', 'Settings']) await nav(page, name);
  await expect(page.getByText('Music files')).toBeVisible();
  expect(errors).toEqual([]);
});
