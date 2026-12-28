/** Several apps can share an origin, so only WaveMuse's own worker and caches are removed. */
export async function clearOwnAppCache(baseUrl: string): Promise<void> {
  const scope = new URL('./', baseUrl).href;
  for (const r of (await navigator.serviceWorker?.getRegistrations()) ?? []) {
    if (r.scope === scope) await r.unregister();
  }
  if (typeof caches === 'undefined') return;
  // Workbox ends each cache name with the scope it belongs to.
  for (const key of await caches.keys()) if (key.endsWith(scope)) await caches.delete(key);
}
