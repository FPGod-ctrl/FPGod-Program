// One-off (safe to re-run): give every CRM client without a Workbench case one.
// Usage (from server/): node scripts/backfill-workbench-cases.mjs
import { query, withTransaction } from '../src/config/db.js';
import { ensureWorkbenchCase } from '../src/services/workbench/ensureCase.js';

const { rows } = await query(
  `SELECT c.* FROM clients c
    WHERE c.status <> 'archived'
      AND NOT EXISTS (SELECT 1 FROM workbench_cases w WHERE w.client_id = c.id)
    ORDER BY c.last_name, c.first_name`
);
let n = 0;
await withTransaction(async (db) => {
  for (const c of rows) {
    if (await ensureWorkbenchCase(db, c)) {
      n += 1;
      console.log(`added  ${c.last_name}, ${c.first_name}  (CRM ${c.crm_stage || '-'})`);
    }
  }
});
console.log(`${n} Workbench case(s) added`);
process.exit(0);
