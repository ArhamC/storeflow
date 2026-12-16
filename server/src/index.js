import express from 'express';
import crypto from 'node:crypto';
import { db } from './db.js';
import { createOAuthClient, getConnection, isConfigured, saveConnection, syncAll } from './quickbooks.js';

const app = express();
const PORT = Number(process.env.API_PORT) || 3001;
const CLIENT_URL = process.env.CLIENT_URL || 'http://localhost:5173';
const pendingStates = new Set();

app.use(express.json());

// ---- QuickBooks connection (OAuth 2.0) ----

app.get('/auth/connect', (_req, res) => {
  if (!isConfigured()) {
    return res.status(400).send('Set QB_CLIENT_ID and QB_CLIENT_SECRET in .env first.');
  }
  const state = crypto.randomUUID();
  pendingStates.add(state);
  const url = createOAuthClient().authorizeUri({
    scope: ['com.intuit.quickbooks.accounting'],
    state,
  });
  res.redirect(url);
});

app.get('/auth/callback', async (req, res) => {
  const state = String(req.query.state ?? '');
  if (!pendingStates.delete(state)) return res.status(400).send('Invalid or expired sign-in request.');
  try {
    const client = createOAuthClient();
    const authResponse = await client.createToken(req.originalUrl);
    await saveConnection(String(req.query.realmId), authResponse.getJson());
    await syncAll();
    res.redirect(`${CLIENT_URL}/?connected=1`);
  } catch (err) {
    console.error('QuickBooks callback failed:', err);
    res.redirect(`${CLIENT_URL}/?error=connect`);
  }
});

// ---- Dashboard API ----

app.get('/api/status', async (_req, res) => {
  const conn = await getConnection();
  const { rows } = await db.query('SELECT count(*)::int AS n FROM stores');
  res.json({
    configured: isConfigured(),
    connected: Boolean(conn),
    lastSync: conn?.last_sync ?? null,
    storeCount: rows[0].n,
    database: db.kind,
  });
});

app.post('/api/sync', async (_req, res) => {
  try {
    res.json(await syncAll());
  } catch (err) {
    console.error('Sync failed:', err);
    res.status(500).json({ error: err.message });
  }
});

app.get('/api/stores', async (_req, res) => {
  const { rows } = await db.query('SELECT id, name FROM stores ORDER BY name');
  res.json(rows);
});

app.get('/api/summary', async (req, res) => {
  const months = Math.min(Math.max(Number(req.query.months) || 12, 1), 36);
  const { rows } = await db.query(
    `SELECT s.id AS store_id, s.name AS store, to_char(m.month, 'YYYY-MM') AS month,
            m.income::float AS income, m.expenses::float AS expenses,
            (m.income - m.expenses)::float AS net
       FROM monthly_summary m JOIN stores s ON s.id = m.store_id
      WHERE m.month >= date_trunc('month', now()) - make_interval(months => $1 - 1)
      ORDER BY m.month, s.name`,
    [months],
  );
  res.json(rows);
});

app.get('/api/accounts', async (_req, res) => {
  const { rows } = await db.query(
    `SELECT id, name, account_type, current_balance::float AS balance, updated_at
       FROM accounts ORDER BY account_type, name`,
  );
  res.json(rows);
});

app.get('/api/transactions', async (req, res) => {
  const limit = Math.min(Math.max(Number(req.query.limit) || 50, 1), 500);
  const storeId = req.query.store ? Number(req.query.store) : null;
  const { rows } = await db.query(
    `SELECT t.id, to_char(t.txn_date, 'YYYY-MM-DD') AS date, t.txn_type AS type, t.name, t.account,
            t.amount::float AS amount, s.name AS store
       FROM transactions t LEFT JOIN stores s ON s.id = t.store_id
      WHERE ($1::int IS NULL OR t.store_id = $1)
      ORDER BY t.txn_date DESC, t.id DESC
      LIMIT $2`,
    [storeId, limit],
  );
  res.json(rows);
});

app.listen(PORT, () => {
  console.log(`StoreFlow API on http://localhost:${PORT} (database: ${db.kind})`);
});
