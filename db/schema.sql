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
