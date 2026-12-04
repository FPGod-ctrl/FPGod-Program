import { caseNameOf, shortNameOf } from './paths.js';

/**
 * Every client in the CRM also has a Workbench case (Tristan, 24 Nov 2026:
 * "so we have all clients on file"). Called whenever the CRM adds a client,
 * and by scripts/backfill-workbench-cases.mjs for clients added before this.
 *
 * The Workbench step starts where the CRM stage says the client is up to.
 * It only ever sets the step on a new case; an existing case is left alone.
 */
export const WB_STAGE_FOR_CRM = {
  initial_contact: 'meeting',
  initial_meeting: 'meeting',
  cvc_sent: 'soa_notes',
  advice_docs: 'soa',
  implementation: 'sent',
  in_force: 'done',
};

/** Insert a Workbench case for `client` if it has none. Returns the new case id, or null. */
export async function ensureWorkbenchCase(db, client) {
  if (!client?.id || client.status === 'archived') return null;
  const { rows: [has] } = await db.query('SELECT 1 FROM workbench_cases WHERE client_id = $1 LIMIT 1', [client.id]);
  if (has) return null;
  const { rows: [wb] } = await db.query(
    `INSERT INTO workbench_cases (client_id, case_name, short_name, stage, client_kind)
     VALUES ($1, $2, $3, $4, $5) RETURNING id`,
    [client.id, caseNameOf(client), shortNameOf(client),
      WB_STAGE_FOR_CRM[client.crm_stage] || 'meeting',
      client.sharepoint_folder ? 'existing' : 'new']
  );
  return wb.id;
}
