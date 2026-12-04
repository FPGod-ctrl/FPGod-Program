-- FPGod database schema
-- Idempotent: safe to run repeatedly (CREATE ... IF NOT EXISTS).

CREATE EXTENSION IF NOT EXISTS "pgcrypto";  -- gen_random_uuid()

-- Auto-update updated_at on row change.
CREATE OR REPLACE FUNCTION set_updated_at()
RETURNS TRIGGER AS $$
BEGIN
  NEW.updated_at = now();
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

-- =====================================================================
-- Client groups (couples, families) — a client may belong to one group.
-- =====================================================================
CREATE TABLE IF NOT EXISTS client_groups (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name        TEXT NOT NULL,
  group_type  TEXT NOT NULL DEFAULT 'family'
                CHECK (group_type IN ('couple', 'family', 'household', 'other')),
  notes       TEXT,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- =====================================================================
-- Clients
-- =====================================================================
CREATE TABLE IF NOT EXISTS clients (
  id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  group_id      UUID REFERENCES client_groups(id) ON DELETE SET NULL,
  first_name    TEXT NOT NULL,
  last_name     TEXT NOT NULL,
  email         TEXT,
  phone         TEXT,
  address       TEXT,
  date_of_birth DATE,
  occupation    TEXT,
  risk_profile  TEXT CHECK (risk_profile IN
                  ('conservative', 'moderate', 'balanced', 'growth', 'aggressive')),
  annual_income NUMERIC(14,2),
  net_worth     NUMERIC(14,2),
  -- Optional partner / spouse, so one client file can represent a couple.
  partner_first_name    TEXT,
  partner_last_name     TEXT,
  partner_email         TEXT,
  partner_phone         TEXT,
  partner_date_of_birth DATE,
  partner_occupation    TEXT,
  partner_annual_income NUMERIC(14,2),
  partner_risk_profile  TEXT,
  notes         TEXT,
  status        TEXT NOT NULL DEFAULT 'active'
                  CHECK (status IN ('prospect', 'active', 'inactive', 'archived')),
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_clients_group ON clients(group_id);
CREATE INDEX IF NOT EXISTS idx_clients_name  ON clients(last_name, first_name);
-- Add columns on existing databases (CREATE TABLE above won't alter them).
ALTER TABLE clients ADD COLUMN IF NOT EXISTS address TEXT;
ALTER TABLE clients ADD COLUMN IF NOT EXISTS partner_first_name    TEXT;
ALTER TABLE clients ADD COLUMN IF NOT EXISTS partner_last_name     TEXT;
ALTER TABLE clients ADD COLUMN IF NOT EXISTS partner_email         TEXT;
ALTER TABLE clients ADD COLUMN IF NOT EXISTS partner_phone         TEXT;
ALTER TABLE clients ADD COLUMN IF NOT EXISTS partner_date_of_birth DATE;
ALTER TABLE clients ADD COLUMN IF NOT EXISTS partner_occupation    TEXT;
ALTER TABLE clients ADD COLUMN IF NOT EXISTS partner_annual_income NUMERIC(14,2);
ALTER TABLE clients ADD COLUMN IF NOT EXISTS partner_risk_profile  TEXT;

-- Extended identity fields (Mantle-style client profile) — primary client.
ALTER TABLE clients ADD COLUMN IF NOT EXISTS middle_name          TEXT;
ALTER TABLE clients ADD COLUMN IF NOT EXISTS preferred_name       TEXT;
ALTER TABLE clients ADD COLUMN IF NOT EXISTS marital_status       TEXT;
ALTER TABLE clients ADD COLUMN IF NOT EXISTS smoker               BOOLEAN;
ALTER TABLE clients ADD COLUMN IF NOT EXISTS employment_status    TEXT;   -- employed / self-employed / retired…
ALTER TABLE clients ADD COLUMN IF NOT EXISTS employment_basis     TEXT;   -- full-time / part-time / casual…
ALTER TABLE clients ADD COLUMN IF NOT EXISTS employer_name        TEXT;
ALTER TABLE clients ADD COLUMN IF NOT EXISTS super_balance        NUMERIC(14,2);
ALTER TABLE clients ADD COLUMN IF NOT EXISTS super_provider       TEXT;
ALTER TABLE clients ADD COLUMN IF NOT EXISTS super_contributions  NUMERIC(14,2);
-- Extended identity fields — partner / spouse.
ALTER TABLE clients ADD COLUMN IF NOT EXISTS partner_middle_name         TEXT;
ALTER TABLE clients ADD COLUMN IF NOT EXISTS partner_preferred_name      TEXT;
ALTER TABLE clients ADD COLUMN IF NOT EXISTS partner_marital_status      TEXT;
ALTER TABLE clients ADD COLUMN IF NOT EXISTS partner_smoker              BOOLEAN;
ALTER TABLE clients ADD COLUMN IF NOT EXISTS partner_employment_status   TEXT;
ALTER TABLE clients ADD COLUMN IF NOT EXISTS partner_employment_basis    TEXT;
ALTER TABLE clients ADD COLUMN IF NOT EXISTS partner_employer_name       TEXT;
ALTER TABLE clients ADD COLUMN IF NOT EXISTS partner_super_balance       NUMERIC(14,2);
ALTER TABLE clients ADD COLUMN IF NOT EXISTS partner_super_provider      TEXT;
ALTER TABLE clients ADD COLUMN IF NOT EXISTS partner_super_contributions NUMERIC(14,2);
-- Profile prose (Personal / History sections).
ALTER TABLE clients ADD COLUMN IF NOT EXISTS health_notes      TEXT;
ALTER TABLE clients ADD COLUMN IF NOT EXISTS goals_scope       TEXT;
ALTER TABLE clients ADD COLUMN IF NOT EXISTS historic_context  TEXT;
ALTER TABLE clients ADD COLUMN IF NOT EXISTS other_details     TEXT;

-- =====================================================================
-- Documents (uploaded PDFs / Word docs). Belong to a client or a group.
-- =====================================================================
CREATE TABLE IF NOT EXISTS documents (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  client_id       UUID REFERENCES clients(id) ON DELETE CASCADE,
  group_id        UUID REFERENCES client_groups(id) ON DELETE CASCADE,
  original_name   TEXT NOT NULL,
  storage_key     TEXT NOT NULL,        -- path/key returned by the storage driver
  doc_type        TEXT NOT NULL DEFAULT 'other'
                    CHECK (doc_type IN
                      ('client_profile', 'statement', 'tax', 'identification',
                       'insurance', 'estate', 'plan', 'soa', 'email', 'other')),
  mime_type       TEXT,
  size_bytes      BIGINT,
  extracted_text  TEXT,                 -- populated after text extraction
  scan_status     TEXT NOT NULL DEFAULT 'pending'
                    CHECK (scan_status IN ('pending', 'processing', 'done', 'failed')),
  scan_result     JSONB,                -- structured fields extracted by AI
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_documents_client ON documents(client_id);
CREATE INDEX IF NOT EXISTS idx_documents_group  ON documents(group_id);

-- Keep the doc_type whitelist current on existing databases (CREATE TABLE
-- IF NOT EXISTS above won't alter an already-created table).
ALTER TABLE documents DROP CONSTRAINT IF EXISTS documents_doc_type_check;
ALTER TABLE documents ADD CONSTRAINT documents_doc_type_check
  CHECK (doc_type IN
    ('client_profile', 'statement', 'tax', 'identification',
     'insurance', 'estate', 'plan', 'soa', 'email', 'other'));

-- =====================================================================
-- Current investments (existing holdings)
-- =====================================================================
CREATE TABLE IF NOT EXISTS current_investments (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  client_id       UUID REFERENCES clients(id) ON DELETE CASCADE,
  group_id        UUID REFERENCES client_groups(id) ON DELETE CASCADE,
  fund_name       TEXT NOT NULL,
  ticker          TEXT,
  account_type    TEXT,                 -- e.g. ISA, SIPP, GIA, 401k, IRA
  balance         NUMERIC(14,2) NOT NULL DEFAULT 0,
  allocation_pct  NUMERIC(6,3),         -- 0..100
  asset_class     TEXT,                 -- equity, bond, cash, property, alt...
  risk_profile    TEXT CHECK (risk_profile IN
                    ('conservative', 'moderate', 'balanced', 'growth', 'aggressive')),
  fee_pct         NUMERIC(6,3),         -- ongoing charge, % per year
  provider        TEXT,
  notes           TEXT,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_current_inv_client ON current_investments(client_id);
CREATE INDEX IF NOT EXISTS idx_current_inv_group  ON current_investments(group_id);

-- =====================================================================
-- Recommended investments (advisor's managed-fund suggestions)
-- =====================================================================
CREATE TABLE IF NOT EXISTS recommended_investments (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  client_id       UUID REFERENCES clients(id) ON DELETE CASCADE,
  group_id        UUID REFERENCES client_groups(id) ON DELETE CASCADE,
  plan_id         UUID,                 -- optional link to a financial plan
  fund_name       TEXT NOT NULL,
  ticker          TEXT,
  account_type    TEXT,
  target_amount   NUMERIC(14,2),
  allocation_pct  NUMERIC(6,3),
  asset_class     TEXT,
  risk_profile    TEXT CHECK (risk_profile IN
                    ('conservative', 'moderate', 'balanced', 'growth', 'aggressive')),
  fee_pct         NUMERIC(6,3),
  provider        TEXT,
  rationale       TEXT,                 -- why this fund is recommended
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_recommended_inv_client ON recommended_investments(client_id);
CREATE INDEX IF NOT EXISTS idx_recommended_inv_plan   ON recommended_investments(plan_id);

-- =====================================================================
-- Financial plans
-- =====================================================================
CREATE TABLE IF NOT EXISTS financial_plans (
  id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  client_id     UUID REFERENCES clients(id) ON DELETE CASCADE,
  group_id      UUID REFERENCES client_groups(id) ON DELETE CASCADE,
  title         TEXT NOT NULL DEFAULT 'Financial Plan',
  status        TEXT NOT NULL DEFAULT 'draft'
                  CHECK (status IN ('draft', 'in_review', 'final', 'delivered')),
  content       TEXT,                   -- markdown body of the plan
  summary       TEXT,
  metadata      JSONB DEFAULT '{}'::jsonb,
  completeness  INTEGER DEFAULT 0 CHECK (completeness BETWEEN 0 AND 100),
  generated_by_ai BOOLEAN NOT NULL DEFAULT false,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_plans_client ON financial_plans(client_id);
CREATE INDEX IF NOT EXISTS idx_plans_group  ON financial_plans(group_id);

-- recommended_investments.plan_id references financial_plans (added after both exist)
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'fk_recommended_plan'
  ) THEN
    ALTER TABLE recommended_investments
      ADD CONSTRAINT fk_recommended_plan
      FOREIGN KEY (plan_id) REFERENCES financial_plans(id) ON DELETE SET NULL;
  END IF;
END$$;

-- =====================================================================
-- Meeting transcripts
-- =====================================================================
CREATE TABLE IF NOT EXISTS meeting_transcripts (
  id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  client_id     UUID REFERENCES clients(id) ON DELETE CASCADE,
  group_id      UUID REFERENCES client_groups(id) ON DELETE CASCADE,
  title         TEXT NOT NULL DEFAULT 'Meeting',
  meeting_date  DATE,
  content       TEXT NOT NULL,          -- raw transcript text
  summary       TEXT,                   -- AI-generated summary (optional)
  action_items  JSONB DEFAULT '[]'::jsonb,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_transcripts_client ON meeting_transcripts(client_id);

-- =====================================================================
-- Follow-up emails
-- =====================================================================
CREATE TABLE IF NOT EXISTS followup_emails (
  id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  client_id     UUID REFERENCES clients(id) ON DELETE CASCADE,
  group_id      UUID REFERENCES client_groups(id) ON DELETE CASCADE,
  transcript_id UUID REFERENCES meeting_transcripts(id) ON DELETE SET NULL,
  subject       TEXT,
  body          TEXT,
  status        TEXT NOT NULL DEFAULT 'draft'
                  CHECK (status IN ('draft', 'approved', 'sent')),
  generated_by_ai BOOLEAN NOT NULL DEFAULT false,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_emails_client     ON followup_emails(client_id);
CREATE INDEX IF NOT EXISTS idx_emails_transcript ON followup_emails(transcript_id);

-- =====================================================================
-- Training data — historical plans & emails the AI learns strategies from
-- =====================================================================
CREATE TABLE IF NOT EXISTS training_data (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  kind        TEXT NOT NULL DEFAULT 'plan'
                CHECK (kind IN ('plan', 'email')),
  title       TEXT,
  content     TEXT NOT NULL,
  tags        TEXT[] DEFAULT '{}',
  metadata    JSONB DEFAULT '{}'::jsonb,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_training_kind ON training_data(kind);

-- =====================================================================
-- Chat messages — refinement conversations attached to a plan or email
-- =====================================================================
CREATE TABLE IF NOT EXISTS chat_messages (
  id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  target_type   TEXT NOT NULL CHECK (target_type IN ('plan', 'email')),
  target_id     UUID NOT NULL,
  role          TEXT NOT NULL CHECK (role IN ('user', 'assistant', 'system')),
  content       TEXT NOT NULL,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_chat_target ON chat_messages(target_type, target_id);

-- The Client Library keeps its per-client ask history here too ('library').
-- Re-stated so existing databases pick it up (CREATE TABLE IF NOT EXISTS above
-- won't alter an already-created table).
ALTER TABLE chat_messages DROP CONSTRAINT IF EXISTS chat_messages_target_type_check;
ALTER TABLE chat_messages ADD CONSTRAINT chat_messages_target_type_check
  CHECK (target_type IN ('plan', 'email', 'library'));

-- =====================================================================
-- Assets — itemized assets (cash, property, etc.). Investment holdings are
-- tracked separately in current_investments and folded in by the UI.
-- =====================================================================
CREATE TABLE IF NOT EXISTS assets (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  client_id   UUID REFERENCES clients(id) ON DELETE CASCADE,
  group_id    UUID REFERENCES client_groups(id) ON DELETE CASCADE,
  category    TEXT NOT NULL DEFAULT 'other'
                CHECK (category IN
                  ('cash', 'property', 'vehicle', 'business', 'investment',
                   'superannuation', 'collectible', 'other')),
  name        TEXT NOT NULL,
  value       NUMERIC(14,2) NOT NULL DEFAULT 0,
  owner       TEXT,                    -- client / partner / joint
  notes       TEXT,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_assets_client ON assets(client_id);

-- =====================================================================
-- Liabilities / debts
-- =====================================================================
CREATE TABLE IF NOT EXISTS liabilities (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  client_id       UUID REFERENCES clients(id) ON DELETE CASCADE,
  group_id        UUID REFERENCES client_groups(id) ON DELETE CASCADE,
  liability_type  TEXT NOT NULL DEFAULT 'other'
                    CHECK (liability_type IN
                      ('mortgage', 'personal_loan', 'auto_loan', 'credit_card',
                       'student_loan', 'tax', 'business_loan', 'other')),
  name            TEXT NOT NULL,
  balance         NUMERIC(14,2) NOT NULL DEFAULT 0,
  interest_rate   NUMERIC(6,3),            -- annual %, optional
  monthly_payment NUMERIC(14,2),
  lender          TEXT,
  owner           TEXT,
  notes           TEXT,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_liabilities_client ON liabilities(client_id);

-- =====================================================================
-- Income sources
-- =====================================================================
CREATE TABLE IF NOT EXISTS income_sources (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  client_id   UUID REFERENCES clients(id) ON DELETE CASCADE,
  group_id    UUID REFERENCES client_groups(id) ON DELETE CASCADE,
  income_type TEXT NOT NULL DEFAULT 'other'
                CHECK (income_type IN
                  ('salary', 'rental', 'pension', 'dividends', 'business',
                   'government', 'trust', 'other')),
  name        TEXT NOT NULL,
  amount      NUMERIC(14,2) NOT NULL DEFAULT 0,
  frequency   TEXT NOT NULL DEFAULT 'annual'
                CHECK (frequency IN ('weekly', 'fortnightly', 'monthly', 'quarterly', 'annual')),
  owner       TEXT,
  notes       TEXT,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_income_client ON income_sources(client_id);

-- =====================================================================
-- Expenses
-- =====================================================================
CREATE TABLE IF NOT EXISTS expenses (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  client_id   UUID REFERENCES clients(id) ON DELETE CASCADE,
  group_id    UUID REFERENCES client_groups(id) ON DELETE CASCADE,
  category    TEXT NOT NULL DEFAULT 'other'
                CHECK (category IN
                  ('housing', 'utilities', 'living', 'transport', 'insurance',
                   'education', 'discretionary', 'other')),
  name        TEXT NOT NULL,
  amount      NUMERIC(14,2) NOT NULL DEFAULT 0,
  frequency   TEXT NOT NULL DEFAULT 'monthly'
                CHECK (frequency IN ('weekly', 'fortnightly', 'monthly', 'quarterly', 'annual')),
  notes       TEXT,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_expenses_client ON expenses(client_id);

-- =====================================================================
-- Insurance policies
-- =====================================================================
CREATE TABLE IF NOT EXISTS insurance_policies (
  id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  client_id     UUID REFERENCES clients(id) ON DELETE CASCADE,
  group_id      UUID REFERENCES client_groups(id) ON DELETE CASCADE,
  policy_type   TEXT NOT NULL DEFAULT 'other'
                  CHECK (policy_type IN
                    ('life', 'tpd', 'income_protection', 'trauma', 'health',
                     'home', 'auto', 'other')),
  provider      TEXT,
  cover_amount  NUMERIC(14,2),
  premium       NUMERIC(14,2),
  frequency     TEXT DEFAULT 'annual'
                  CHECK (frequency IN ('weekly', 'fortnightly', 'monthly', 'quarterly', 'annual')),
  policy_number TEXT,
  notes         TEXT,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_insurance_client ON insurance_policies(client_id);

-- =====================================================================
-- Financial goals
-- =====================================================================
CREATE TABLE IF NOT EXISTS financial_goals (
  id             UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  client_id      UUID REFERENCES clients(id) ON DELETE CASCADE,
  group_id       UUID REFERENCES client_groups(id) ON DELETE CASCADE,
  name           TEXT NOT NULL,
  target_amount  NUMERIC(14,2),
  current_amount NUMERIC(14,2) DEFAULT 0,
  target_date    DATE,
  priority       TEXT NOT NULL DEFAULT 'medium' CHECK (priority IN ('low', 'medium', 'high')),
  notes          TEXT,
  created_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at     TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_goals_client ON financial_goals(client_id);

-- =====================================================================
-- Estate planning — one row per client (wills, POA, testamentary trust).
-- =====================================================================
CREATE TABLE IF NOT EXISTS estate_plans (
  client_id              UUID PRIMARY KEY REFERENCES clients(id) ON DELETE CASCADE,
  has_will               BOOLEAN NOT NULL DEFAULT false,
  will_date              DATE,
  will_location          TEXT,
  executor               TEXT,
  has_poa                BOOLEAN NOT NULL DEFAULT false,
  poa_type               TEXT CHECK (poa_type IN ('financial', 'medical', 'both', 'enduring')),
  poa_attorney           TEXT,
  has_testamentary_trust BOOLEAN NOT NULL DEFAULT false,
  trust_details          TEXT,             -- family ongoing income arrangements
  beneficiaries          TEXT,
  notes                  TEXT,
  created_at             TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at             TIMESTAMPTZ NOT NULL DEFAULT now()
);
-- Super binding nomination + death-planning income target (added on existing DBs).
ALTER TABLE estate_plans ADD COLUMN IF NOT EXISTS has_binding_nomination BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE estate_plans ADD COLUMN IF NOT EXISTS binding_nomination     TEXT;
ALTER TABLE estate_plans ADD COLUMN IF NOT EXISTS death_income_goal      NUMERIC(14,2);

-- =====================================================================
-- Family members / dependents (children, and other people on the file).
-- =====================================================================
CREATE TABLE IF NOT EXISTS family_members (
  id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  client_id     UUID REFERENCES clients(id) ON DELETE CASCADE,
  group_id      UUID REFERENCES client_groups(id) ON DELETE CASCADE,
  first_name    TEXT NOT NULL,
  last_name     TEXT,
  relationship  TEXT NOT NULL DEFAULT 'child'
                  CHECK (relationship IN
                    ('child', 'stepchild', 'dependent', 'parent', 'sibling', 'grandchild', 'other')),
  date_of_birth DATE,
  is_dependent  BOOLEAN NOT NULL DEFAULT true,
  notes         TEXT,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_family_client ON family_members(client_id);
CREATE INDEX IF NOT EXISTS idx_family_group  ON family_members(group_id);

-- =====================================================================
-- CFS book — accounts under management, imported from a CFS adviser
-- export (spreadsheet) and topped up from individual PDF statements.
--
-- Kept separate from current_investments: that table is "what the client
-- told us they hold", this is "what CFS says is on my adviser code", and
-- the two need to be reconcilable rather than merged.
-- =====================================================================
CREATE TABLE IF NOT EXISTS cfs_imports (
  id             UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  filename       TEXT NOT NULL,
  source         TEXT NOT NULL DEFAULT 'spreadsheet'
                   CHECK (source IN ('spreadsheet', 'pdf')),
  as_at_date     DATE,
  account_count  INTEGER NOT NULL DEFAULT 0,
  holding_count  INTEGER NOT NULL DEFAULT 0,
  total_fum      NUMERIC(16,2) NOT NULL DEFAULT 0,
  total_fees     NUMERIC(14,2) NOT NULL DEFAULT 0,
  column_map     JSONB DEFAULT '{}'::jsonb,   -- which sheet column fed which field
  notes          TEXT,
  created_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at     TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS cfs_accounts (
  id                 UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  client_id          UUID REFERENCES clients(id) ON DELETE SET NULL,
  import_id          UUID REFERENCES cfs_imports(id) ON DELETE SET NULL,
  account_number     TEXT,
  account_name       TEXT NOT NULL,
  product            TEXT,                    -- e.g. FirstChoice Wholesale Personal Super
  account_type       TEXT NOT NULL DEFAULT 'other'
                       CHECK (account_type IN ('super', 'pension', 'investment', 'other')),
  balance            NUMERIC(16,2) NOT NULL DEFAULT 0,
  adviser_fee_pct    NUMERIC(7,4),            -- ongoing advice fee, % p.a.
  adviser_fee_amount NUMERIC(14,2),           -- ongoing advice fee, $ p.a.
  fee_basis          TEXT,                    -- free text from the export
  as_at_date         DATE,
  match_status       TEXT NOT NULL DEFAULT 'unmatched'
                       CHECK (match_status IN ('matched', 'unmatched', 'ignored')),
  match_confidence   TEXT CHECK (match_confidence IN ('high', 'medium', 'low')),
  notes              TEXT,
  created_at         TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at         TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_cfs_accounts_client ON cfs_accounts(client_id);
CREATE INDEX IF NOT EXISTS idx_cfs_accounts_import ON cfs_accounts(import_id);
-- Re-importing next month's export updates the same account rather than
-- duplicating it. Accounts with no number fall back to name+product (below).
CREATE UNIQUE INDEX IF NOT EXISTS uq_cfs_accounts_number
  ON cfs_accounts(account_number) WHERE account_number IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS uq_cfs_accounts_name_product
  ON cfs_accounts(lower(account_name), lower(coalesce(product, '')))
  WHERE account_number IS NULL;

-- Fee status is the point of the whole exercise: a CFS statement that carries
-- no "Adviser service fee" line is an account being serviced for nothing.
-- Added separately so existing databases pick them up.
ALTER TABLE cfs_accounts ADD COLUMN IF NOT EXISTS fee_status TEXT NOT NULL DEFAULT 'unknown';
ALTER TABLE cfs_accounts DROP CONSTRAINT IF EXISTS cfs_accounts_fee_status_check;
ALTER TABLE cfs_accounts ADD CONSTRAINT cfs_accounts_fee_status_check
  CHECK (fee_status IN ('paying', 'not_paying', 'unknown'));
ALTER TABLE cfs_accounts ADD COLUMN IF NOT EXISTS email               TEXT;
ALTER TABLE cfs_accounts ADD COLUMN IF NOT EXISTS date_of_birth       DATE;
ALTER TABLE cfs_accounts ADD COLUMN IF NOT EXISTS opening_balance     NUMERIC(16,2);
ALTER TABLE cfs_accounts ADD COLUMN IF NOT EXISTS growth_pct          NUMERIC(6,2);
ALTER TABLE cfs_accounts ADD COLUMN IF NOT EXISTS report_period_start DATE;
ALTER TABLE cfs_accounts ADD COLUMN IF NOT EXISTS report_period_end   DATE;
CREATE INDEX IF NOT EXISTS idx_cfs_accounts_fee_status ON cfs_accounts(fee_status);

-- Growth/defensive asset split, as CFS derives it from each option's benchmark.
-- Statement valuation tables list options without an asset class, so the
-- investment mix comes from here rather than from cfs_holdings.
CREATE TABLE IF NOT EXISTS cfs_allocations (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id  UUID NOT NULL REFERENCES cfs_accounts(id) ON DELETE CASCADE,
  asset_class TEXT NOT NULL,
  bucket      TEXT NOT NULL DEFAULT 'growth' CHECK (bucket IN ('growth', 'defensive')),
  value       NUMERIC(16,2) NOT NULL DEFAULT 0,
  pct         NUMERIC(6,2),
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_cfs_allocations_account ON cfs_allocations(account_id);

CREATE TABLE IF NOT EXISTS cfs_holdings (
  id             UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id     UUID NOT NULL REFERENCES cfs_accounts(id) ON DELETE CASCADE,
  option_name    TEXT NOT NULL,               -- CFS investment option
  option_code    TEXT,
  asset_class    TEXT,
  units          NUMERIC(20,6),
  unit_price     NUMERIC(16,6),
  balance        NUMERIC(16,2) NOT NULL DEFAULT 0,
  allocation_pct NUMERIC(7,3),
  mgmt_fee_pct   NUMERIC(7,4),                -- ICR / management cost
  as_at_date     DATE,
  created_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at     TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_cfs_holdings_account ON cfs_holdings(account_id);

-- =====================================================================
-- updated_at triggers
-- =====================================================================
DO $$
DECLARE
  t TEXT;
BEGIN
  FOREACH t IN ARRAY ARRAY[
    'client_groups','clients','documents','current_investments',
    'recommended_investments','financial_plans','meeting_transcripts',
    'followup_emails','training_data','assets','liabilities',
    'income_sources','expenses','insurance_policies','financial_goals',
    'estate_plans','family_members','cfs_imports','cfs_accounts','cfs_holdings',
    'cfs_allocations'
  ] LOOP
    IF NOT EXISTS (
      SELECT 1 FROM pg_trigger WHERE tgname = 'trg_' || t || '_updated_at'
    ) THEN
      EXECUTE format(
        'CREATE TRIGGER trg_%1$s_updated_at BEFORE UPDATE ON %1$s
           FOR EACH ROW EXECUTE FUNCTION set_updated_at()', t);
    END IF;
  END LOOP;
END$$;

-- ---------------------------------------------------------------------------
-- Risk policy detail (Legacy Risk Advice house SOA).
--
-- The house SOA carries a portfolio table with columns Description | Owner |
-- Life Insured | Type | Cover | Inside Super | Outside Super | Premium |
-- Features | Action, and per-policy detail for waiting and benefit periods,
-- premium structure and TPD definition. Every one of those appears in the
-- firm's completed SOAs; none of them had anywhere to live in this table, so
-- the generator could only write [ADVISOR TO CONFIRM] for most of the table.
-- ---------------------------------------------------------------------------
ALTER TABLE insurance_policies ADD COLUMN IF NOT EXISTS product           TEXT;
ALTER TABLE insurance_policies ADD COLUMN IF NOT EXISTS owner             TEXT;
ALTER TABLE insurance_policies ADD COLUMN IF NOT EXISTS life_insured      TEXT;
ALTER TABLE insurance_policies ADD COLUMN IF NOT EXISTS inside_super      BOOLEAN DEFAULT FALSE;
ALTER TABLE insurance_policies ADD COLUMN IF NOT EXISTS premium_structure TEXT;
ALTER TABLE insurance_policies ADD COLUMN IF NOT EXISTS waiting_period    TEXT;
ALTER TABLE insurance_policies ADD COLUMN IF NOT EXISTS benefit_period    TEXT;
ALTER TABLE insurance_policies ADD COLUMN IF NOT EXISTS definition        TEXT;
ALTER TABLE insurance_policies ADD COLUMN IF NOT EXISTS features          TEXT;
ALTER TABLE insurance_policies ADD COLUMN IF NOT EXISTS exclusions        TEXT;
ALTER TABLE insurance_policies ADD COLUMN IF NOT EXISTS loading           TEXT;
ALTER TABLE insurance_policies ADD COLUMN IF NOT EXISTS start_date        DATE;
-- What the SOA recommends doing with this policy.
ALTER TABLE insurance_policies ADD COLUMN IF NOT EXISTS action            TEXT;
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'insurance_policies_action_check') THEN
    ALTER TABLE insurance_policies ADD CONSTRAINT insurance_policies_action_check
      CHECK (action IS NULL OR action IN ('retain', 'replace', 'cancel', 'new', 'reduce', 'increase'));
  END IF;
END$$;

-- =====================================================================
-- Client Library index (SharePoint + repo working folders)
--
-- The firm's SharePoint library syncs to this machine as Files On-Demand
-- placeholders: listing names is instant, but READING a file downloads it.
-- So the index is built in two passes — folder/file metadata for the whole
-- library up front (no downloads), and extracted text only for the client
-- actually being asked about, cached here so the download happens once.
--
-- The library itself is strictly read-only; everything below is a local
-- copy in this database and never written back.
-- =====================================================================
CREATE TABLE IF NOT EXISTS library_clients (
  id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  -- 'sharepoint' = the synced firm library; 'repo' = legacy/ working folders,
  -- which is where a new prospect lives before they have a client folder.
  source        TEXT NOT NULL CHECK (source IN ('sharepoint', 'repo')),
  folder_name   TEXT NOT NULL,   -- as filed, e.g. "Citizen, Jane"
  display_name  TEXT NOT NULL,   -- as spoken, e.g. "Jane Citizen"
  -- Normalised, order-independent name tokens used for matching a question
  -- against the index ("citizen jane"). See services/library/match.js.
  search_key    TEXT NOT NULL,
  rel_path      TEXT NOT NULL,   -- relative to its root; never absolute
  file_count    INT  NOT NULL DEFAULT 0,
  latest_year   INT,             -- newest "[YYYY] Advice & Service" folder
  files_indexed_at TIMESTAMPTZ,  -- null until the file pass has run
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (source, rel_path)
);
CREATE INDEX IF NOT EXISTS idx_library_clients_key ON library_clients(search_key);

CREATE TABLE IF NOT EXISTS library_files (
  id         UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  client_id  UUID NOT NULL REFERENCES library_clients(id) ON DELETE CASCADE,
  rel_path   TEXT NOT NULL,
  name       TEXT NOT NULL,
  ext        TEXT,
  -- What the file is, inferred from its name and folder: soa-notes,
  -- risk-checklist, cover-summary, fact-find, meeting-notes, soa, research,
  -- schedule, product (a PDS — product literature, not client fact), other.
  category   TEXT,
  advice_year INT,
  size_bytes BIGINT,
  modified_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (client_id, rel_path)
);
CREATE INDEX IF NOT EXISTS idx_library_files_client ON library_files(client_id);

CREATE TABLE IF NOT EXISTS library_file_text (
  file_id     UUID PRIMARY KEY REFERENCES library_files(id) ON DELETE CASCADE,
  text        TEXT,
  chars       INT,
  -- Size/mtime the text was extracted from, so an unchanged file is never
  -- downloaded and re-parsed on the next question.
  src_size    BIGINT,
  src_modified TIMESTAMPTZ,
  error       TEXT,
  extracted_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- =====================================================================
-- CRM
--
-- A CRM contact IS a client row: one record per person or household, shared
-- with the Clients page, so the practice never keeps two lists of people.
-- These columns add where the file is up to and who looks after it.
--
-- crm_stage is validated by the API against services/crm/stages.js rather than
-- a CHECK here, so the stage list can be renamed without a migration.
-- =====================================================================
ALTER TABLE clients ADD COLUMN IF NOT EXISTS crm_stage            TEXT;
ALTER TABLE clients ADD COLUMN IF NOT EXISTS crm_stage_changed_at TIMESTAMPTZ;
ALTER TABLE clients ADD COLUMN IF NOT EXISTS adviser              TEXT;
ALTER TABLE clients ADD COLUMN IF NOT EXISTS referral_source      TEXT;
-- Folder name under the SharePoint library's Clients\ ("Citizen, Jane and
-- John"). A pointer only — the library is read-only and nothing here writes it.
ALTER TABLE clients ADD COLUMN IF NOT EXISTS sharepoint_folder    TEXT;
-- Legacy's own classifications (see data/legacy-practice.json): premium tier
-- (platinum/gold/silver/bronze — decides who makes contact at renewal), the
-- XPLAN thread the current work runs under, and the next review date, which
-- Legacy sets to the policy anniversary.
ALTER TABLE clients ADD COLUMN IF NOT EXISTS client_tier          TEXT;
ALTER TABLE clients ADD COLUMN IF NOT EXISTS crm_thread           TEXT;
ALTER TABLE clients ADD COLUMN IF NOT EXISTS next_review_date     DATE;
CREATE INDEX IF NOT EXISTS idx_clients_crm_stage ON clients(crm_stage);
-- Premium values. Read from the client's Risk Checklist in SharePoint into
-- crm_checklists (below); these two are figures typed by hand, used when there is
-- no checklist yet (an estimate at the CvC stage) and shown instead of it when set.
ALTER TABLE clients ADD COLUMN IF NOT EXISTS new_business_premium_manual NUMERIC(14,2);
ALTER TABLE clients ADD COLUMN IF NOT EXISTS transferred_premium_manual  NUMERIC(14,2);
-- Upfront commission typed by hand (e.g. from the new business register); wins over the checklist.
ALTER TABLE clients ADD COLUMN IF NOT EXISTS upfront_commission_manual   NUMERIC(14,2);

-- The newest Risk Checklist found in the client's SharePoint folder, parsed:
-- "Recommended" policies are new business, "Transfer of Servicing" policies are
-- premium transferred, the replacement table is premium being replaced. All
-- annualised. `data` holds everything else on the checklist. One row per client,
-- rewritten on each sync; SharePoint itself is only ever read.
CREATE TABLE IF NOT EXISTS crm_checklists (
  client_id            UUID PRIMARY KEY REFERENCES clients(id) ON DELETE CASCADE,
  status               TEXT NOT NULL,          -- ok | none | unreadable | no_folder
  message              TEXT,
  file_name            TEXT,
  file_within          TEXT,                   -- path inside the client folder
  file_modified        TIMESTAMPTZ,
  synced_at            TIMESTAMPTZ NOT NULL DEFAULT now(),
  new_business_annual  NUMERIC(14,2),
  transferred_annual   NUMERIC(14,2),
  replaced_annual      NUMERIC(14,2),
  upfront_commission   NUMERIC(14,2),
  ongoing_commission   NUMERIC(14,2),
  warnings             JSONB NOT NULL DEFAULT '[]',
  data                 JSONB
);

-- Transferred policies register: existing policies whose servicing comes to
-- Legacy (22% ongoing brokerage, no upfront). One row per policy, from the
-- firm's submission register. When a client has rows here they set the
-- client's transferred premium (annualised by frequency; blank = annual);
-- otherwise the Risk Checklist's Transfer of Servicing blocks do.
CREATE TABLE IF NOT EXISTS crm_transfers (
  id                   UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  client_id            UUID NOT NULL REFERENCES clients(id) ON DELETE CASCADE,
  life_insured         TEXT,
  insurer              TEXT,
  cover_type           TEXT,
  policy_number        TEXT NOT NULL,
  premium              NUMERIC(14,2),
  frequency            TEXT,                   -- Yearly / Monthly …; blank = treated as yearly
  commission_estimate  NUMERIC(14,2),          -- "Estimate inc. GST" on the register
  brokerage            TEXT,                   -- e.g. 22%
  referral             TEXT,
  adviser              TEXT,
  submitted            DATE,
  completed            TEXT,                   -- as written on the register
  notes                TEXT,
  created_at           TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (client_id, policy_number)
);

-- 24 Nov 2026: the pipeline went from the 10-step XPLAN thread to five stages
-- (services/crm/stages.js, LEGACY_STAGE_MAP). Re-running this is harmless.
UPDATE clients SET crm_stage = CASE crm_stage
    WHEN 'lead' THEN 'initial_contact'
    WHEN 'research' THEN 'initial_contact'
    WHEN 'fact_find' THEN 'advice_docs'
    WHEN 'soa' THEN 'advice_docs'
    WHEN 'peer_review' THEN 'advice_docs'
    WHEN 'soa_presented' THEN 'advice_docs'
    WHEN 'application' THEN 'implementation'
    WHEN 'underwriting' THEN 'implementation'
    WHEN 'completion' THEN 'implementation'
  END
 WHERE crm_stage IN ('lead', 'research', 'fact_find', 'soa', 'peer_review',
                     'soa_presented', 'application', 'underwriting', 'completion');

-- Every logged contact with a client: calls, emails, meetings, texts, letters
-- and file notes, plus the stage changes the server records on its own.
-- Entered by hand. Nothing here is read from a mailbox.
CREATE TABLE IF NOT EXISTS crm_activities (
  id           UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  client_id    UUID NOT NULL REFERENCES clients(id) ON DELETE CASCADE,
  kind         TEXT NOT NULL
                 CHECK (kind IN ('call', 'email', 'meeting', 'sms', 'letter', 'note', 'stage')),
  direction    TEXT CHECK (direction IS NULL OR direction IN ('outbound', 'inbound')),
  subject      TEXT,
  body         TEXT,
  outcome      TEXT,                 -- calls: Spoke / Left voicemail / No answer …
  with_whom    TEXT,                 -- when it was not the client: an insurer, a VA, a referrer
  duration_min INTEGER CHECK (duration_min IS NULL OR duration_min >= 0),
  occurred_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  created_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at   TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_crm_activities_client ON crm_activities(client_id, occurred_at DESC);
CREATE INDEX IF NOT EXISTS idx_crm_activities_when   ON crm_activities(occurred_at DESC);

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgname = 'trg_crm_activities_updated_at') THEN
    CREATE TRIGGER trg_crm_activities_updated_at BEFORE UPDATE ON crm_activities
      FOR EACH ROW EXECUTE FUNCTION set_updated_at();
  END IF;
END$$;

-- ---------------------------------------------------------------------------
-- Workbench: the SOA pipeline per client (initial meeting notes, fact find,
-- SOA Notes brief, draft SOA, SOA pack). One case per client row. Generated
-- documents live on disk in legacy/soa/<case_name>/ (gitignored), never in
-- SharePoint; this table holds the transcript, the generated JSON and status.
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS workbench_cases (
  id                UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  client_id         UUID NOT NULL UNIQUE REFERENCES clients(id) ON DELETE CASCADE,
  case_name         TEXT NOT NULL,          -- "Surname, First & Second", as the SharePoint folder
  short_name        TEXT NOT NULL,          -- "Surname F&S", as in the firm's file names
  stage             TEXT NOT NULL DEFAULT 'meeting',
  meeting_date      DATE,
  transcript        TEXT,
  adviser_notes     TEXT,
  cds_json          JSONB,
  ff_json           JSONB,
  soa_notes_json    JSONB,
  soa_markdown      TEXT,
  pack_dir          TEXT,
  archived          BOOLEAN NOT NULL DEFAULT false,
  created_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at        TIMESTAMPTZ NOT NULL DEFAULT now()
);

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgname = 'trg_workbench_cases_updated_at') THEN
    CREATE TRIGGER trg_workbench_cases_updated_at BEFORE UPDATE ON workbench_cases
      FOR EACH ROW EXECUTE FUNCTION set_updated_at();
  END IF;
END$$;

-- 'existing' when the client has a SharePoint client folder or a matching
-- record in the program; 'new' otherwise. Set by the workbench's lookup.
ALTER TABLE workbench_cases ADD COLUMN IF NOT EXISTS client_kind TEXT;

-- A SharePoint read, run only on Tristan's command ("read <name>"). The text
-- of the client's key files is kept so the meeting notes and fact find can use
-- it; nothing is read from SharePoint without that command.
ALTER TABLE workbench_cases ADD COLUMN IF NOT EXISTS sharepoint_extract  TEXT;
ALTER TABLE workbench_cases ADD COLUMN IF NOT EXISTS sharepoint_summary  TEXT;
ALTER TABLE workbench_cases ADD COLUMN IF NOT EXISTS sharepoint_files    JSONB;
ALTER TABLE workbench_cases ADD COLUMN IF NOT EXISTS sharepoint_read_at  TIMESTAMPTZ;

-- The latest application details sheet (Downloads\<Surname(s)> - Application Details.docx).
ALTER TABLE workbench_cases ADD COLUMN IF NOT EXISTS app_details_path TEXT;
