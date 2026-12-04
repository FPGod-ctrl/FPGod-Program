/**
 * MCP server: lets Claude drive your logged-in insurer adviser portals
 * (Acenda, Zurich/OnePath) to map and, later, run pre-assessments.
 * Log in first: npm run login:acenda / npm run login:zurich.
 */
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { z } from 'zod';
import * as b from './browser.mjs';
import { PORTALS } from './config.mjs';

const server = new McpServer({ name: 'insurer-portals', version: '0.1.0' });
const ok = (d) => ({ content: [{ type: 'text', text: JSON.stringify(d, null, 2) }] });
const fail = (e) => ({ isError: true, content: [{ type: 'text', text: `Portal: ${e.message}` }] });
const run = (fn) => async (a) => {
  try {
    return ok(await fn(a ?? {}));
  } catch (e) {
    return fail(e);
  }
};
const portal = z.enum(Object.keys(PORTALS)).describe('Which insurer portal');

server.tool('portal_status', 'Which insurer portals have a saved login, when it was saved, and the page open in each.', {}, run(() => b.status()));

server.tool(
  'portal_open',
  'Open a page in an insurer portal (path or full URL on that portal). With no target, opens the page you finished logging in on. Returns page text, form fields (labels, types, options), buttons and links.',
  { portal, target: z.string().optional(), maxChars: z.number().optional() },
  run(({ portal, target, maxChars }) => b.open(portal, target, { maxChars })),
);

server.tool(
  'portal_read',
  'Re-read the current page of a portal without navigating.',
  { portal, maxChars: z.number().optional() },
  run(async ({ portal, maxChars }) => b.readPage(portal, await b.getPage(portal), { maxChars })),
);

server.tool(
  'portal_click',
  'Click a button, link, tab, radio, checkbox or option by its visible text. Anything that could lodge, apply, sign, pay or change a policy is refused; submits are refused unless PORTAL_ALLOW_SUBMIT=1.',
  { portal, text: z.string(), maxChars: z.number().optional() },
  run(({ portal, text, maxChars }) => b.click(portal, text, { maxChars })),
);

server.tool(
  'portal_fill',
  'Type into a text input identified by label, placeholder, name or aria-label. Use made-up test data while mapping.',
  { portal, field: z.string(), value: z.string() },
  run(({ portal, field, value }) => b.fill(portal, field, value)),
);

server.tool(
  'portal_select',
  'Choose an option in a dropdown (native or custom) by the field label and the option text.',
  { portal, field: z.string(), option: z.string() },
  run(({ portal, field, option }) => b.select(portal, field, option)),
);

server.tool(
  'portal_press',
  'Press a key (Tab, Escape, ArrowDown...). Enter is only allowed in search boxes.',
  { portal, key: z.string() },
  run(({ portal, key }) => b.press(portal, key)),
);

server.tool('portal_back', 'Go back a page.', { portal, maxChars: z.number().optional() }, run(({ portal, maxChars }) => b.back(portal, { maxChars })));

server.tool(
  'portal_screenshot',
  'Screenshot the current portal page to a local file (automation/insurer-portals/out).',
  { portal, fullPage: z.boolean().optional() },
  run(({ portal, fullPage }) => b.screenshot(portal, { fullPage })),
);

await server.connect(new StdioServerTransport());
console.error('insurer-portals MCP server running (stdio).');
