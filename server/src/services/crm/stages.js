/**
 * CRM vocabulary: pipeline stages and the kinds of contact that get logged.
 *
 * Tristan's five-stage pipeline (24 Nov 2026). Each stage says what has to
 * happen for the client to move on (`exit`), which the board and the contact
 * page show next to the "move on" button:
 *   1. Initial contact     → moves on when the meeting is booked
 *   2. Initial meeting     → moves on when the initial meeting is complete
 *   3. CvC / follow-up sent→ moves on when the client confirms they wish to proceed
 *   4. Advice documents    → moves on when the documents are signed
 *   5. Implementation      → ends with cover in force
 *
 * Kept here rather than as a database CHECK so the list can be renamed or
 * reordered without a migration. LEGACY_STAGE_MAP (and the UPDATE in
 * schema.sql) moves contacts off the older 10-stage XPLAN thread list.
 */
export const STAGES = [
  { key: 'initial_contact', label: 'Initial contact', open: true,
    exit: 'Meeting booked' },
  { key: 'initial_meeting', label: 'Initial meeting', open: true,
    exit: 'Initial meeting complete' },
  { key: 'cvc_sent', label: 'CvC / follow-up sent', open: true,
    exit: 'Client confirmed they wish to proceed' },
  { key: 'advice_docs', label: 'Advice documents / SOA', open: true,
    exit: 'Documents signed' },
  { key: 'implementation', label: 'Implementation', open: true,
    exit: 'Cover in force' },
  // Off the board: where a file ends up.
  { key: 'in_force', label: 'Cover in force', open: false, outcome: 'won' },
  { key: 'on_hold', label: 'On hold', open: false },
  { key: 'not_proceeding', label: 'Not proceeding (NPW)', open: false, outcome: 'lost' },
];

/** Old stage keys (the XPLAN Review thread list) and where they now sit. */
export const LEGACY_STAGE_MAP = {
  lead: 'initial_contact',
  research: 'initial_contact',
  fact_find: 'advice_docs',
  soa: 'advice_docs',
  peer_review: 'advice_docs',
  soa_presented: 'advice_docs',
  application: 'implementation',
  underwriting: 'implementation',
  completion: 'implementation',
};

export const STAGE_KEYS = STAGES.map((s) => s.key);
export const OPEN_STAGE_KEYS = STAGES.filter((s) => s.open).map((s) => s.key);
export const stageLabel = (key) => STAGES.find((s) => s.key === key)?.label || 'Unknown stage';

/**
 * What can be logged by hand. `stage` is written by the server when a contact
 * moves, never posted directly, so it is kept out of LOGGABLE_KINDS.
 *
 * Logging an email records that one was sent or received and what it said. The
 * CRM never reads, drafts or sends mail itself.
 */
export const ACTIVITY_KINDS = ['call', 'email', 'meeting', 'sms', 'letter', 'note', 'stage'];
export const LOGGABLE_KINDS = ACTIVITY_KINDS.filter((k) => k !== 'stage');
// Kinds that are an actual exchange with someone, and so count as "last contact".
// A note is the adviser writing to themselves; a stage change is bookkeeping.
export const CONTACT_KINDS = ['call', 'email', 'meeting', 'sms', 'letter'];
export const DIRECTIONS = ['outbound', 'inbound'];
export const CALL_OUTCOMES = ['Spoke', 'Left voicemail', 'No answer', 'Wrong number'];

// A contact in the pipeline with nothing logged for this long needs a nudge.
export const STALE_DAYS = 7;

export const CONTACT_STATUSES = ['prospect', 'active', 'inactive', 'archived'];
