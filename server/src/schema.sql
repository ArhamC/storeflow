-- One row per store. In QuickBooks Online, stores are tracked as Locations,
-- which the API calls "Department".
CREATE TABLE IF NOT EXISTS stores (
  id            SERIAL PRIMARY KEY,
  qb_department_id TEXT UNIQUE,
  name          TEXT NOT NULL
);

-- Bank and credit card accounts with their current balance.
CREATE TABLE IF NOT EXISTS accounts (
  id              SERIAL PRIMARY KEY,
  qb_id           TEXT UNIQUE NOT NULL,
  name            TEXT NOT NULL,
  account_type    TEXT NOT NULL,
  current_balance NUMERIC(14, 2) NOT NULL DEFAULT 0,
  updated_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Income and expenses per store per month, from the Profit and Loss report.
CREATE TABLE IF NOT EXISTS monthly_summary (
  store_id  INTEGER NOT NULL REFERENCES stores(id) ON DELETE CASCADE,
  month     DATE NOT NULL,
  income    NUMERIC(14, 2) NOT NULL DEFAULT 0,
  expenses  NUMERIC(14, 2) NOT NULL DEFAULT 0,
  PRIMARY KEY (store_id, month)
);

-- Recent transactions, from the Transaction List report.
CREATE TABLE IF NOT EXISTS transactions (
  id          SERIAL PRIMARY KEY,
  qb_txn_id   TEXT NOT NULL,
  txn_type    TEXT NOT NULL,
  store_id    INTEGER REFERENCES stores(id) ON DELETE SET NULL,
  txn_date    DATE NOT NULL,
  name        TEXT,
  account     TEXT,
  amount      NUMERIC(14, 2) NOT NULL,
  UNIQUE (qb_txn_id, txn_type)
);

-- OAuth tokens for the connected QuickBooks company.
CREATE TABLE IF NOT EXISTS qb_connection (
  realm_id    TEXT PRIMARY KEY,
  token_json  JSONB NOT NULL,
  last_sync   TIMESTAMPTZ,
  updated_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);
