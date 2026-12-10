CREATE TABLE IF NOT EXISTS invoices (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  reference text NOT NULL CHECK (length(reference) BETWEEN 1 AND 40),
  description text NOT NULL CHECK (length(description) BETWEEN 1 AND 120),
  recipient text NOT NULL CHECK (recipient ~ '^0x[0-9a-f]{40}$'),
  amount numeric(18,0) NOT NULL CHECK (amount > 0),
  due_date date,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  UNIQUE (recipient, reference)
);

CREATE TABLE IF NOT EXISTS approvals (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  invoice_id bigint NOT NULL REFERENCES invoices(id),
  payer text NOT NULL CHECK (payer ~ '^0x[0-9a-f]{40}$'),
  recipient text NOT NULL CHECK (recipient ~ '^0x[0-9a-f]{40}$'),
  amount numeric(18,0) NOT NULL CHECK (amount > 0),
  cap numeric(18,0) NOT NULL CHECK (cap > 0),
  signature text NOT NULL UNIQUE,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  expires_at timestamptz NOT NULL,
  CHECK (payer <> recipient),
  CHECK (expires_at > created_at)
);

CREATE TABLE IF NOT EXISTS payment_attempts (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  approval_id bigint NOT NULL UNIQUE REFERENCES approvals(id),
  status text NOT NULL DEFAULT 'queued' CHECK (status IN ('queued', 'quoted', 'swapped', 'paused', 'paid', 'review')),
  quote jsonb,
  quote_id text,
  quote_expires_at timestamptz,
  swap_hash text,
  spent numeric(18,0) CHECK (spent > 0),
  payout_hash text,
  receipt_token text UNIQUE CHECK (receipt_token ~ '^[0-9a-f]{48}$'),
  paid_at timestamptz,
  issue text,
  report_pending boolean NOT NULL DEFAULT false,
  requested_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  CHECK (status <> 'paid' OR (payout_hash IS NOT NULL AND swap_hash IS NOT NULL AND spent IS NOT NULL AND paid_at IS NOT NULL AND receipt_token IS NOT NULL))
);

CREATE TABLE IF NOT EXISTS payment_transactions (
  hash text PRIMARY KEY CHECK (hash ~ '^0x[0-9a-f]{64}$'),
  attempt_id bigint NOT NULL REFERENCES payment_attempts(id),
  step text NOT NULL CHECK (step IN ('reset', 'approve', 'swap', 'payout')),
  nonce bigint NOT NULL CHECK (nonce >= 0),
  target text NOT NULL CHECK (target ~ '^0x[0-9a-f]{40}$'),
  data text NOT NULL,
  raw text,
  send_before timestamptz,
  broadcast_at timestamptz,
  result text CHECK (result IN ('confirmed', 'reverted', 'expired')),
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  CHECK ((result IS NULL AND raw IS NOT NULL) OR (result IS NOT NULL AND raw IS NULL))
);

CREATE UNIQUE INDEX IF NOT EXISTS payment_transaction_in_flight
  ON payment_transactions (attempt_id) WHERE result IS NULL;
CREATE INDEX IF NOT EXISTS approval_invoice_lookup ON approvals (invoice_id, id DESC);

ALTER TABLE invoices ADD COLUMN IF NOT EXISTS version integer NOT NULL DEFAULT 1 CHECK (version > 0);
ALTER TABLE invoices ADD COLUMN IF NOT EXISTS tracking_token text UNIQUE CHECK (tracking_token ~ '^[0-9a-f]{48}$');
ALTER TABLE approvals ADD COLUMN IF NOT EXISTS invoice_version integer CHECK (invoice_version > 0);
ALTER TABLE payment_attempts ADD COLUMN IF NOT EXISTS execution text NOT NULL DEFAULT 'worker' CHECK (execution IN ('worker', 'wallet'));

CREATE TABLE IF NOT EXISTS wallet_intents (
  id uuid PRIMARY KEY,
  attempt_id bigint NOT NULL REFERENCES payment_attempts(id),
  payer text NOT NULL CHECK (payer ~ '^0x[0-9a-f]{40}$'),
  step text NOT NULL CHECK (step IN ('reset', 'approve', 'swap', 'payout')),
  nonce bigint NOT NULL CHECK (nonce >= 0),
  start_block bigint NOT NULL CHECK (start_block >= 0),
  target text NOT NULL CHECK (target ~ '^0x[0-9a-f]{40}$'),
  data text NOT NULL,
  hash text CHECK (hash ~ '^0x[0-9a-f]{64}$'),
  result text CHECK (result IN ('confirmed', 'reverted', 'rejected', 'review')),
  created_at timestamptz NOT NULL DEFAULT clock_timestamp()
);

CREATE UNIQUE INDEX IF NOT EXISTS wallet_payer_in_flight ON wallet_intents (payer) WHERE result IS NULL;
CREATE INDEX IF NOT EXISTS wallet_attempt_lookup ON wallet_intents (attempt_id) WHERE result IS NULL;

ALTER TABLE wallet_intents ALTER COLUMN attempt_id DROP NOT NULL;
ALTER TABLE wallet_intents ADD COLUMN IF NOT EXISTS agent_id numeric(78,0) CHECK (agent_id >= 0);
ALTER TABLE wallet_intents DROP CONSTRAINT IF EXISTS wallet_intents_step_check;
ALTER TABLE wallet_intents ADD CONSTRAINT wallet_intents_step_check CHECK (
  (step IN ('reset', 'approve', 'swap', 'payout') AND attempt_id IS NOT NULL AND agent_id IS NULL)
  OR (step = 'register' AND attempt_id IS NULL AND (result IS DISTINCT FROM 'confirmed' OR agent_id IS NOT NULL))
);

CREATE UNIQUE INDEX IF NOT EXISTS wallet_registered_agent ON wallet_intents (payer)
  WHERE step = 'register' AND result = 'confirmed';

CREATE TABLE IF NOT EXISTS access_requests (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  agency text NOT NULL CHECK (length(agency) BETWEEN 1 AND 120),
  contact text NOT NULL CHECK (length(contact) BETWEEN 1 AND 100),
  email text NOT NULL CHECK (length(email) BETWEEN 1 AND 254 AND email = lower(email)),
  payer text CHECK (payer ~ '^0x[0-9a-f]{40}$'),
  source_hash text NOT NULL CHECK (source_hash ~ '^[0-9a-f]{64}$'),
  created_at timestamptz NOT NULL DEFAULT clock_timestamp()
);

CREATE INDEX IF NOT EXISTS access_request_email_lookup ON access_requests (email, id DESC);
CREATE INDEX IF NOT EXISTS access_request_source_window ON access_requests (source_hash, created_at);

ALTER TABLE access_requests ADD COLUMN IF NOT EXISTS notification_retry_at timestamptz;

CREATE TABLE IF NOT EXISTS builder_entries (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  handle text NOT NULL CHECK (handle ~ '^[a-z0-9_]{1,15}$'),
  url text NOT NULL CHECK (length(url) BETWEEN 1 AND 2048 AND url LIKE 'https://%'),
  notes text NOT NULL CHECK (length(notes) BETWEEN 1 AND 2000),
  entry_hash text NOT NULL UNIQUE CHECK (entry_hash ~ '^[0-9a-f]{64}$'),
  source_hash text NOT NULL CHECK (source_hash ~ '^[0-9a-f]{64}$'),
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  winner_at timestamptz
);

CREATE INDEX IF NOT EXISTS builder_entry_source_window ON builder_entries (source_hash, created_at);
CREATE UNIQUE INDEX IF NOT EXISTS builder_entry_one_winner ON builder_entries ((true)) WHERE winner_at IS NOT NULL;
