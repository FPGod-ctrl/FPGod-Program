/**
 * Shared browser for the insurer portal tools. One Chrome, one context per
 * portal (each with its own saved login), kept alive for the life of the MCP
 * server so a half-filled pre-assessment survives between tool calls.
 *
 * Guards, because these are live adviser accounts:
 *   - navigation is locked to each portal's own domains
 *   - clicks that could lodge, apply, sign, pay, delete or change a policy are
 *     always refused. "Submit"/"save" style buttons are refused unless
 *     PORTAL_ALLOW_SUBMIT=1 (needed later to actually run a pre-assessment).
 *   - the access log records URL, page title and field LABELS only, never the
 *     values typed in (those can be health information)
 */
import { chromium } from 'playwright';
import { existsSync, mkdirSync, appendFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { portalConfig, readMeta, launchBrowser, OUT_DIR, PORTALS } from './config.mjs';

const HEADLESS = process.env.PORTAL_HEADLESS === '1';
const ALLOW_SUBMIT = process.env.PORTAL_ALLOW_SUBMIT === '1';
const ALWAYS_BLOCKED = /\b(lodge|apply|application|sign|e-?sign|docusign|pay|payment|purchase|buy|accept|declar(e|ation)|delete|remove|cancel|lapse|send|issue|commence|bind)\b/i;
const SUBMIT_WORDS = /\b(submit|save|confirm|finali[sz]e|request)\b/i;

let browser;
const sessions = new Map(); // id -> { context, page }

export function hasSession(id) {
  return existsSync(portalConfig(id).storageState);
}

function allowedHost(id, host) {
  const cfg = portalConfig(id);
  const meta = readMeta(id);
  const extra = (meta?.origins ?? []).map((o) => new URL(o).host);
  if (extra.includes(host)) return true;
  return cfg.domains.some((d) => host === d || host.endsWith('.' + d));
}

export function resolveUrl(id, target) {
  const meta = readMeta(id);
  const base = new URL(meta?.lastUrl || portalConfig(id).startUrl);
  const url = new URL(target, base);
  if (!allowedHost(id, url.host)) {
    throw new Error(`Refused: ${url.host} is outside the ${id} portal's domains.`);
  }
  return url.toString();
}

export async function getPage(id) {
  const s = sessions.get(id);
  if (s && !s.page.isClosed()) return s.page;
  const cfg = portalConfig(id);
  if (!hasSession(id)) {
    throw new Error(`No saved ${id} login. In automation/insurer-portals run: npm run login:${id}`);
  }
  browser ??= await launchBrowser(chromium, { headless: HEADLESS });
  const context = s?.context ?? (await browser.newContext({ storageState: cfg.storageState, viewport: { width: 1440, height: 900 } }));
  if (!s) {
    // Block off-portal top-level navigations (links, redirects) as well as goto().
    await context
      .route('**/*', (route) => {
        const req = route.request();
        try {
          if (req.isNavigationRequest() && req.frame() === req.frame().page().mainFrame()) {
            const u = new URL(req.url());
            if (u.protocol.startsWith('http') && !allowedHost(id, u.host)) return route.abort();
          }
        } catch { /* fall through */ }
        return route.continue();
      })
      .catch(() => {});
  }
  const page = await context.newPage();
  sessions.set(id, { context, page });
  return page;
}

function logAccess(id, action, p, extra = {}) {
  try {
    mkdirSync(OUT_DIR, { recursive: true });
    appendFileSync(
      resolve(OUT_DIR, 'access-log.jsonl'),
      JSON.stringify({ ts: new Date().toISOString(), portal: id, action, url: p?.url?.() ?? null, ...extra }) + '\n',
    );
  } catch { /* never break a read over logging */ }
}

/** Runs in the page: describe every form control (label, type, options). This is what we map from. */
function describeFields() {
  const clean = (s) => (s || '').trim().replace(/\s+/g, ' ').slice(0, 120);
  const labelFor = (el) => {
    const byLabels = el.labels && el.labels[0] ? el.labels[0].innerText : '';
    const aria = el.getAttribute('aria-label') || '';
    const ids = el.getAttribute('aria-labelledby');
    const lb = ids ? ids.split(/\s+/).map((i) => document.getElementById(i)?.innerText || '').join(' ') : '';
    return clean(byLabels || aria || lb || el.getAttribute('placeholder') || el.name || el.id || '');
  };
  const out = [];
  const radios = new Map();
  for (const el of document.querySelectorAll('input:not([type=hidden]), select, textarea, [role=combobox], [role=radio], [role=checkbox]')) {
    const type = el.type || el.getAttribute('role') || el.tagName.toLowerCase();
    if (el.offsetParent === null && type !== 'radio' && type !== 'checkbox') continue; // hidden
    if (type === 'radio' && el.name) {
      const g = radios.get(el.name) || { label: '', type: 'radio', name: el.name, options: [] };
      g.options.push(labelFor(el));
      const legend = el.closest('fieldset')?.querySelector('legend')?.innerText;
      if (legend) g.label = clean(legend);
      radios.set(el.name, g);
      continue;
    }
    const f = { label: labelFor(el), type, required: !!el.required };
    if (el.tagName === 'SELECT') f.options = [...el.options].slice(0, 60).map((o) => o.text.trim());
    out.push(f);
    if (out.length >= 80) break;
  }
  return [...out, ...radios.values()];
}

export async function readPage(id, p, { maxChars = 20000 } = {}) {
  await p.waitForLoadState('domcontentloaded').catch(() => {});
  await p.waitForTimeout(600); // let SPA panels settle

  const parts = [];
  const fields = [];
  for (const frame of p.frames()) {
    const text = ((await frame.evaluate(() => document.body?.innerText || '').catch(() => '')) || '').trim();
    if (text) parts.push((frame === p.mainFrame() ? '' : `\n--- frame: ${frame.name() || frame.url()} ---\n`) + text);
    fields.push(...(await frame.evaluate(describeFields).catch(() => [])));
  }
  let text = parts.join('\n\n').replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim();
  const truncated = text.length > maxChars;
  if (truncated) text = text.slice(0, maxChars);

  const { links, buttons, needsLogin } = await p
    .evaluate(() => {
      const clean = (s) => (s || '').trim().replace(/\s+/g, ' ').slice(0, 80);
      const seen = new Set();
      const links = [];
      for (const a of document.querySelectorAll('a[href]')) {
        const t = clean(a.innerText || a.getAttribute('aria-label'));
        if (!t || seen.has(t)) continue;
        seen.add(t);
        links.push({ text: t, href: a.href });
        if (links.length >= 150) break;
      }
      const buttons = [
        ...new Set(
          [...document.querySelectorAll('button, [role=button], input[type=submit], input[type=button]')]
            .map((x) => clean(x.innerText || x.value || x.getAttribute('aria-label')))
            .filter(Boolean),
        ),
      ].slice(0, 60);
      return { links, buttons, needsLogin: !!document.querySelector('input[type=password]') };
    })
    .catch(() => ({ links: [], buttons: [], needsLogin: false }));

  const title = await p.title().catch(() => '');
  logAccess(id, 'read', p, { title, fieldLabels: fields.map((f) => f.label).slice(0, 80) });

  if (needsLogin) {
    return {
      portal: id,
      url: p.url(),
      title,
      sessionExpired: true,
      text: `This is a login page: the ${id} session has expired or never completed. Run npm run login:${id} in automation/insurer-portals.`,
    };
  }
  return { portal: id, url: p.url(), title, text, truncated, fields, buttons, links };
}

export async function open(id, target, opts) {
  const p = await getPage(id);
  const dest = target ?? (readMeta(id)?.lastUrl || portalConfig(id).startUrl);
  await p.goto(resolveUrl(id, dest), { waitUntil: 'domcontentloaded' }).catch(() => {});
  return readPage(id, p, opts);
}

function guard(text) {
  if (ALWAYS_BLOCKED.test(text)) {
    throw new Error(`Refused: "${text}" could lodge, apply, sign, pay or change a policy. This tool never does that.`);
  }
  if (!ALLOW_SUBMIT && SUBMIT_WORDS.test(text)) {
    throw new Error(`Refused: "${text}" looks like a submit. Submitting is off (PORTAL_ALLOW_SUBMIT=1 turns it on).`);
  }
}

export async function click(id, text, opts) {
  guard(text);
  const p = await getPage(id);
  const candidates = [
    p.getByRole('button', { name: text }),
    p.getByRole('link', { name: text }),
    p.getByRole('tab', { name: text }),
    p.getByRole('radio', { name: text }),
    p.getByRole('checkbox', { name: text }),
    p.getByRole('option', { name: text }),
    p.getByLabel(text, { exact: false }),
    p.getByText(text, { exact: false }),
  ];
  for (const loc of candidates) {
    const t = loc.first();
    if (await t.count().then((n) => n > 0).catch(() => false)) {
      // Guard the element's real text too, not just what was asked for.
      const actual = (await t.innerText({ timeout: 2000 }).catch(() => '')) || (await t.getAttribute('value').catch(() => '')) || '';
      if (actual) guard(actual.slice(0, 120));
      await t.click({ timeout: 8000 });
      await p.waitForLoadState('domcontentloaded').catch(() => {});
      logAccess(id, 'click', p, { text });
      return readPage(id, p, opts);
    }
  }
  throw new Error(`Nothing clickable matching "${text}" on this page.`);
}

export async function fill(id, field, value) {
  const p = await getPage(id);
  const candidates = [
    p.getByLabel(field, { exact: false }),
    p.getByPlaceholder(field),
    p.locator(`[name="${field}"]`),
    p.locator(`[aria-label="${field}"]`),
  ];
  for (const loc of candidates) {
    const t = loc.first();
    if (await t.count().then((n) => n > 0).catch(() => false)) {
      await t.fill(String(value), { timeout: 8000 });
      logAccess(id, 'fill', p, { field });
      return { ok: true, field };
    }
  }
  throw new Error(`No input matching "${field}" on this page.`);
}

export async function select(id, field, option) {
  const p = await getPage(id);
  const t = p.getByLabel(field, { exact: false }).first();
  if (!(await t.count().catch(() => 0))) throw new Error(`No dropdown matching "${field}" on this page.`);
  const tag = await t.evaluate((el) => el.tagName).catch(() => '');
  if (tag === 'SELECT') {
    await t.selectOption({ label: option }).catch(() => t.selectOption(option));
  } else {
    // custom dropdown: open it, then pick the option by its text
    await t.click({ timeout: 8000 });
    await p
      .getByRole('option', { name: option })
      .first()
      .click({ timeout: 8000 })
      .catch(() => p.getByText(option, { exact: true }).first().click({ timeout: 8000 }));
  }
  logAccess(id, 'select', p, { field });
  return readPage(id, p, { maxChars: 6000 });
}

export async function press(id, key) {
  const p = await getPage(id);
  if (key === 'Enter' && !ALLOW_SUBMIT) {
    // Enter can submit a form; only allow it inside search-style inputs.
    const inSearch = await p
      .evaluate(() => {
        const el = document.activeElement;
        return !!el && (el.type === 'search' || /search/i.test(`${el.name} ${el.placeholder} ${el.getAttribute('aria-label')}`));
      })
      .catch(() => false);
    if (!inSearch) throw new Error('Refused: Enter outside a search box could submit a form. Click the specific button instead.');
  }
  await p.keyboard.press(key);
  await p.waitForLoadState('domcontentloaded').catch(() => {});
  return readPage(id, p);
}

export async function back(id, opts) {
  const p = await getPage(id);
  await p.goBack({ waitUntil: 'domcontentloaded' }).catch(() => {});
  return readPage(id, p, opts);
}

export async function screenshot(id, { fullPage = false } = {}) {
  const p = await getPage(id);
  mkdirSync(OUT_DIR, { recursive: true });
  const file = resolve(OUT_DIR, `${id}-${Date.now()}.png`);
  await p.screenshot({ path: file, fullPage });
  logAccess(id, 'screenshot', p, { file });
  return { path: file };
}

export async function status() {
  return Object.keys(PORTALS).map((id) => {
    const s = sessions.get(id);
    const meta = readMeta(id);
    const open = !!(s && !s.page.isClosed());
    return {
      portal: id,
      name: PORTALS[id].name,
      loginSaved: hasSession(id),
      savedAt: meta?.savedAt ?? null,
      lastUrl: meta?.lastUrl ?? null,
      browserOpen: open,
      currentUrl: open ? s.page.url() : null,
      submitEnabled: ALLOW_SUBMIT,
    };
  });
}
