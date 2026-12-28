// @vitest-environment jsdom
import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Splash } from '../app/Splash';
import { clearOwnAppCache } from '../services/offline/cache';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });

function mount(ready: boolean, essential = ready) {
  vi.useFakeTimers();
  const box = document.createElement('div');
  const root = createRoot(box);
  const render = (r: boolean, e = r) => act(() => root.render(createElement(Splash, { ready: r, essential: e })));
  render(ready, essential);
  const wait = (ms: number) => act(() => { vi.advanceTimersByTime(ms); });
  return { box, render, wait, visible: () => !!box.querySelector('.splash') };
}

describe('splash', () => {
  it('stays at least two seconds even when everything is ready', () => {
    const s = mount(true);
    s.wait(2000);
    expect(s.visible()).toBe(true);
    s.wait(400);
    s.wait(400);
    expect(s.visible()).toBe(false);
  });

  it('waits for a slow start instead of leaving a blank screen', () => {
    const s = mount(false);
    s.wait(5000);
    expect(s.visible()).toBe(true);
    s.render(true);
    s.wait(400);
    expect(s.visible()).toBe(false);
  });

  it('gives up on a slow library, but not on missing settings', () => {
    const slow = mount(false, true);
    slow.wait(8000);
    slow.wait(400);
    expect(slow.visible()).toBe(false);
    const stuck = mount(false, false);
    stuck.wait(20_000);
    expect(stuck.visible()).toBe(true);
    expect(stuck.box.textContent).toContain('Reload');
  });
});

describe('clear app cache', () => {
  it('leaves other apps on the same origin alone', async () => {
    const unregister = vi.fn();
    const other = vi.fn();
    vi.stubGlobal('navigator', { serviceWorker: { getRegistrations: async () => [
      { scope: 'https://x.test/wavemuse/', unregister }, { scope: 'https://x.test/other/', unregister: other },
    ] } });
    const keys = ['workbox-precache-v2-https://x.test/wavemuse/', 'workbox-precache-v2-https://x.test/other/'];
    const remove = vi.fn();
    vi.stubGlobal('caches', { keys: async () => keys, delete: remove });
    await clearOwnAppCache('https://x.test/wavemuse/index.html');
    expect([unregister.mock.calls.length, other.mock.calls.length]).toEqual([1, 0]);
    expect(remove.mock.calls).toEqual([[keys[0]]]);
  });
});
