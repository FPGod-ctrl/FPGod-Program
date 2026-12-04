/**
 * Log in to an insurer portal yourself (incl. 2FA) and save the session.
 *
 *   npm run login:acenda      or      npm run login:zurich
 *
 * A browser opens at the insurer's adviser page. Click through to the portal,
 * log in and finish 2FA. Once you can see the portal home page, CLOSE THE
 * WINDOW. The session is saved to .session/<portal>.json (gitignored, this
 * machine only). Nothing is sent anywhere else.
 */
import { chromium } from 'playwright';
import { mkdirSync, writeFileSync, renameSync } from 'node:fs';
import { portalConfig, launchBrowser, SESSION_DIR } from './config.mjs';

const id = process.argv[2];
const cfg = portalConfig(id);
mkdirSync(SESSION_DIR, { recursive: true });

const browser = await launchBrowser(chromium, { headless: false });
const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
const page = await context.newPage();

let lastUrl = cfg.startUrl;
const origins = new Set();
const track = (p) => p.on('framenavigated', (f) => {
  if (f !== p.mainFrame()) return;
  try {
    const u = new URL(f.url());
    if (u.protocol.startsWith('http')) { lastUrl = u.toString(); origins.add(u.origin); }
  } catch { /* ignore about:blank etc */ }
});
track(page);
context.on('page', track);

const tmp = cfg.storageState + '.tmp';
let saved = false;
async function snapshot() {
  try {
    await context.storageState({ path: tmp });
    renameSync(tmp, cfg.storageState);
    writeFileSync(cfg.metaFile, JSON.stringify({
      portal: id, savedAt: new Date().toISOString(), lastUrl,
      lastOrigin: new URL(lastUrl).origin, origins: [...origins],
    }, null, 2));
    saved = true;
  } catch { /* context closing */ }
}

console.log(`\n  ${cfg.name}`);
console.log(`  Opening ${cfg.startUrl}`);
console.log('  -> Click through to the adviser portal, log in and finish 2FA.');
console.log('  -> When you can see the portal home page, just CLOSE the browser window.\n');
await page.goto(cfg.startUrl, { waitUntil: 'domcontentloaded' }).catch(() => {});

const timer = setInterval(snapshot, 2000);
await new Promise((res) => {
  browser.on('disconnected', res);
  context.on('close', res);
  page.on('close', () => { if (context.pages().length === 0) res(); });
});
clearInterval(timer);

if (saved) {
  console.log(`  Session saved for ${id}. Last page: ${lastUrl}`);
} else {
  console.log('  No session saved (window closed before anything loaded). Run it again.');
}
await browser.close().catch(() => {});
process.exit(0);
