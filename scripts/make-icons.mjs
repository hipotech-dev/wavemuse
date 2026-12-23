// Renders every icon and iOS launch image from one vector mark: `npm run icons`.
import { mkdirSync, writeFileSync, readFileSync } from 'node:fs';
import { chromium } from '@playwright/test';

const mark = (w) => `<defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#9B7CFF"/><stop offset="1" stop-color="#4BC8D9"/></linearGradient></defs><path d="M7 24c4 0 5 22 11 22s8-30 14-30 8 30 14 30 7-22 11-22" fill="none" stroke="url(#g)" stroke-width="${w}" stroke-linecap="round" stroke-linejoin="round"/>`;
const svg = (inner, box = '0 0 64 64') => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${box}">${inner}</svg>`;
const icon = (pad, radius) =>
  svg(`<rect x="${-pad}" y="${-pad}" width="${64 + pad * 2}" height="${64 + pad * 2}" rx="${radius}" fill="#10121A"/>${mark(5.5)}`,
    `${-pad} ${-pad} ${64 + pad * 2} ${64 + pad * 2}`);

mkdirSync('public/icons', { recursive: true });
writeFileSync('public/icons/logo.svg', svg(mark(6)));

const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || undefined });
const page = await browser.newPage();
async function render(file, width, height, content) {
  await page.setViewportSize({ width, height });
  await page.setContent(`<body style="margin:0">${content}</body>`);
  await page.screenshot({ path: `public/icons/${file}`, omitBackground: true });
}
const full = (s, n) => `<div style="width:${n}px;height:${n}px">${s}</div>`;
for (const [file, size, pad, radius] of [
  ['icon-192.png', 192, 4, 16], ['icon-512.png', 512, 4, 16],
  ['maskable-512.png', 512, 14, 0], ['apple-touch-icon.png', 180, 6, 0],
]) await render(file, size, size, full(icon(pad, radius), size));

// Launch images for common iPhones and iPads (portrait).
const screens = [[375, 667, 2], [390, 844, 3], [393, 852, 3], [402, 874, 3], [430, 932, 3], [440, 956, 3], [820, 1180, 2], [1024, 1366, 2]];
const links = [];
for (const [w, h, r] of screens) {
  const file = `splash-${w * r}x${h * r}.png`;
  await render(file, w * r, h * r,
    `<div style="height:100vh;background:#08090D;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:${24 * r}px">
     <div style="width:${96 * r}px">${svg(mark(6))}</div><div style="color:#F7F7FA;font:700 ${16 * r}px sans-serif;letter-spacing:.35em">WAVEMUSE</div></div>`);
  links.push(`    <link rel="apple-touch-startup-image" href="./icons/${file}" media="(device-width: ${w}px) and (device-height: ${h}px) and (-webkit-device-pixel-ratio: ${r}) and (orientation: portrait)" />`);
}
await browser.close();

const html = readFileSync('index.html', 'utf8').replace(/\n\s*<link rel="apple-touch-startup-image"[^>]*\/>/g, '');
writeFileSync('index.html', html.replace('    <style>', `${links.join('\n')}\n    <style>`));
