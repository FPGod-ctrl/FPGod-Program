// Insurer portal registry and paths. Override start URLs in a local .env
// (gitignored), e.g. ACENDA_URL=https://... if the default page moves.
import { readFileSync, existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';

const __dirname = dirname(fileURLToPath(import.meta.url));
export const ROOT = resolve(__dirname, '..');

const envPath = resolve(ROOT, '.env');
if (existsSync(envPath)) {
  for (const line of readFileSync(envPath, 'utf8').split('\n')) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/);
    if (m && !process.env[m[1]]) process.env[m[1]] = m[2].replace(/^["']|["']$/g, '');
  }
}

export const SESSION_DIR = resolve(ROOT, '.session');
export const OUT_DIR = resolve(ROOT, 'out');

/**
 * startUrl: a public page you can click through to the portal login from.
 * domains: host suffixes the driven browser may visit for this portal. The
 * origin you finish logging in on is added automatically (see login.mjs).
 */
export const PORTALS = {
  acenda: {
    name: 'Acenda (formerly MLC Life) Adviser Portal',
    startUrl: process.env.ACENDA_URL || 'https://www.acenda.com.au/campaigns/the-adviser-portal',
    domains: ['acenda.com.au', 'mlcinsurance.com.au', 'mlclife.com.au'],
  },
  zurich: {
    name: 'Zurich / OnePath - The Adviser Portal',
    startUrl: process.env.ZURICH_URL || 'https://www.zurich.com.au/advisers',
    domains: ['zurich.com.au', 'onepath.com.au'],
  },
};

export function portalConfig(id) {
  const p = PORTALS[id];
  if (!p) throw new Error(`Unknown portal "${id}". Use one of: ${Object.keys(PORTALS).join(', ')}`);
  return {
    id,
    ...p,
    storageState: resolve(SESSION_DIR, `${id}.json`),
    metaFile: resolve(SESSION_DIR, `${id}.meta.json`),
  };
}

export function readMeta(id) {
  const { metaFile } = portalConfig(id);
  if (!existsSync(metaFile)) return null;
  try { return JSON.parse(readFileSync(metaFile, 'utf8')); } catch { return null; }
}

/** Prefer the installed Chrome (fewer bot checks); fall back to Playwright Chromium. */
export async function launchBrowser(chromium, { headless = false } = {}) {
  const channel = process.env.PORTAL_BROWSER_CHANNEL ?? 'chrome';
  if (channel) {
    try { return await chromium.launch({ headless, channel }); } catch { /* fall through */ }
  }
  return chromium.launch({ headless });
}
