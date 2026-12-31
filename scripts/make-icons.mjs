// Renders the app icon SVG to the PNG sizes iOS/Android need. Run: node scripts/make-icons.mjs
import { createRequire } from "node:module";
const { chromium } = createRequire(import.meta.url)("playwright");
import { writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

const out = join(dirname(fileURLToPath(import.meta.url)), "../family_remote/web/public/icons");
const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512">
  <defs>
    <linearGradient id="bg" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#2a3550"/><stop offset="1" stop-color="#0d0f14"/></linearGradient>
    <radialGradient id="glow" cx="0.5" cy="0.5" r="0.5"><stop offset="0" stop-color="#ffcf7a" stop-opacity="0.9"/><stop offset="1" stop-color="#ffcf7a" stop-opacity="0"/></radialGradient>
  </defs>
  <rect width="512" height="512" fill="url(#bg)"/>
  <circle cx="256" cy="300" r="150" fill="url(#glow)"/>
  <path d="M106 250 L256 128 L406 250 V400 H106 Z" fill="none" stroke="#f3f4f7" stroke-width="26" stroke-linejoin="round"/>
  <rect x="196" y="250" width="120" height="86" rx="10" fill="#5b8cff"/>
  <path d="M232 274 v38 l32 -19 z" fill="#fff"/>
  <circle cx="256" cy="372" r="10" fill="#ffcf7a"/>
</svg>`;
writeFileSync(join(out, "icon.svg"), svg);
const browser = await chromium.launch();
const page = await browser.newPage();
for (const [name, size] of [["apple-touch-icon.png", 180], ["icon-192.png", 192], ["icon-512.png", 512]]) {
  await page.setViewportSize({ width: size, height: size });
  await page.setContent(`<html><body style="margin:0">${svg.replace("<svg ", `<svg width="${size}" height="${size}" `)}</body></html>`);
  writeFileSync(join(out, name), await page.screenshot({ omitBackground: false }));
}
await browser.close();
console.log("icons written to", out);
