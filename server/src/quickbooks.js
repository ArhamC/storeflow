import OAuthClient from 'intuit-oauth';
import { db } from './db.js';

const environment = process.env.QB_ENVIRONMENT === 'production' ? 'production' : 'sandbox';
const apiBase =
  environment === 'production'
    ? 'https://quickbooks.api.intuit.com'
    : 'https://sandbox-quickbooks.api.intuit.com';
const MINOR_VERSION = 75;

export function isConfigured() {
  return Boolean(process.env.QB_CLIENT_ID && process.env.QB_CLIENT_SECRET);
}

export function createOAuthClient() {
  return new OAuthClient({
    clientId: process.env.QB_CLIENT_ID,
    clientSecret: process.env.QB_CLIENT_SECRET,
    environment,
    redirectUri: process.env.QB_REDIRECT_URI || 'http://localhost:3001/auth/callback',
  });
}

export async function saveConnection(realmId, token) {
  await db.query(
    `INSERT INTO qb_connection (realm_id, token_json, updated_at)
     VALUES ($1, $2, now())
     ON CONFLICT (realm_id) DO UPDATE SET token_json = EXCLUDED.token_json, updated_at = now()`,
    [realmId, JSON.stringify(token)],
  );
}

export async function getConnection() {
  const { rows } = await db.query('SELECT * FROM qb_connection ORDER BY updated_at DESC LIMIT 1');
  return rows[0] ?? null;
}

// Returns an OAuth client with a valid access token, refreshing it when it has expired.
async function authorizedClient() {
  const conn = await getConnection();
  if (!conn) throw new Error('QuickBooks is not connected yet.');
  const client = createOAuthClient();
  client.setToken(typeof conn.token_json === 'string' ? JSON.parse(conn.token_json) : conn.token_json);
  if (!client.isAccessTokenValid()) {
    const refreshed = await client.refresh();
    await saveConnection(conn.realm_id, refreshed.getJson());
  }
  return { client, realmId: conn.realm_id };
}

async function qbGet(client, realmId, pathAndQuery) {
  const sep = pathAndQuery.includes('?') ? '&' : '?';
  const url = `${apiBase}/v3/company/${realmId}/${pathAndQuery}${sep}minorversion=${MINOR_VERSION}`;
  const response = await client.makeApiCall({ url, method: 'GET', headers: { Accept: 'application/json' } });
  return response.json ?? JSON.parse(response.text());
}

function query(client, realmId, sql) {
  return qbGet(client, realmId, `query?query=${encodeURIComponent(sql)}`);
}

const toNumber = (value) => {
  const n = Number.parseFloat(String(value ?? '').replace(/,/g, ''));
  return Number.isFinite(n) ? n : 0;
};

// QuickBooks reports nest rows inside sections. This walks the tree and calls
// visit(row, sectionGroup) for every data row and section summary.
function walkRows(rows, visit, group = null) {
  for (const row of rows?.Row ?? []) {
    const rowGroup = row.group ?? group;
    if (row.Rows) walkRows(row.Rows, visit, rowGroup);
    if (row.ColData) visit(row.ColData, rowGroup, 'data');
    if (row.Summary) visit(row.Summary.ColData, rowGroup, 'summary');
  }
}

function monthStart(date) {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-01`;
}

function monthEnd(date) {
  const end = new Date(date.getFullYear(), date.getMonth() + 1, 0);
  return `${end.getFullYear()}-${String(end.getMonth() + 1).padStart(2, '0')}-${String(end.getDate()).padStart(2, '0')}`;
}

async function syncStores(client, realmId) {
  const data = await query(client, realmId, 'select * from Department');
  const departments = data.QueryResponse?.Department ?? [];
  for (const dept of departments) {
    await db.query(
      `INSERT INTO stores (qb_department_id, name) VALUES ($1, $2)
       ON CONFLICT (qb_department_id) DO UPDATE SET name = EXCLUDED.name`,
      [dept.Id, dept.FullyQualifiedName ?? dept.Name],
    );
  }
  const { rows } = await db.query('SELECT id, qb_department_id, name FROM stores');
  return rows;
}

async function syncAccounts(client, realmId) {
  const data = await query(
    client,
    realmId,
    "select * from Account where AccountType in ('Bank', 'Credit Card') and Active = true",
  );
  const accounts = data.QueryResponse?.Account ?? [];
  for (const acct of accounts) {
    await db.query(
      `INSERT INTO accounts (qb_id, name, account_type, current_balance, updated_at)
       VALUES ($1, $2, $3, $4, now())
       ON CONFLICT (qb_id) DO UPDATE SET name = EXCLUDED.name, account_type = EXCLUDED.account_type,
         current_balance = EXCLUDED.current_balance, updated_at = now()`,
      [acct.Id, acct.Name, acct.AccountType, acct.CurrentBalance ?? 0],
    );
  }
  return accounts.length;
}

// Pulls the Profit and Loss report one month at a time, split into one column per Location.
async function syncMonthlySummary(client, realmId, stores, months) {
  const byName = new Map(stores.map((s) => [s.name, s]));
  const now = new Date();
  for (let i = months - 1; i >= 0; i -= 1) {
    const month = new Date(now.getFullYear(), now.getMonth() - i, 1);
    const report = await qbGet(
      client,
      realmId,
      `reports/ProfitAndLoss?start_date=${monthStart(month)}&end_date=${monthEnd(month)}&summarize_column_by=Departments`,
    );
    const columns = report.Columns?.Column ?? [];
    const totals = columns.map(() => ({ income: 0, expenses: 0 }));
    // Only the top-level section totals are used, so nested sub-sections are not counted twice.
    for (const section of report.Rows?.Row ?? []) {
      const target =
        section.group === 'Income' ? 'income' : ['Expenses', 'COGS'].includes(section.group) ? 'expenses' : null;
      if (!target || !section.Summary) continue;
      section.Summary.ColData.forEach((col, idx) => {
        if (idx > 0) totals[idx][target] += toNumber(col.value);
      });
    }
    for (let idx = 1; idx < columns.length; idx += 1) {
      const store = byName.get(columns[idx].ColTitle);
      if (!store) continue; // skips "Total" and "Not Specified" columns
      await db.query(
        `INSERT INTO monthly_summary (store_id, month, income, expenses) VALUES ($1, $2, $3, $4)
         ON CONFLICT (store_id, month) DO UPDATE SET income = EXCLUDED.income, expenses = EXCLUDED.expenses`,
        [store.id, monthStart(month), totals[idx].income, totals[idx].expenses],
      );
    }
  }
}

// Pulls recent transactions from the Transaction List report, including each one's Location.
async function syncTransactions(client, realmId, stores, days) {
  const byName = new Map(stores.map((s) => [s.name, s]));
  const end = new Date();
  const start = new Date(end.getTime() - days * 86_400_000);
  const iso = (d) => d.toISOString().slice(0, 10);
  const report = await qbGet(
    client,
    realmId,
    `reports/TransactionList?start_date=${iso(start)}&end_date=${iso(end)}&columns=tx_date,txn_type,doc_num,name,dept_name,account_name,subt_nat_amount`,
  );
  const colKeys = (report.Columns?.Column ?? []).map(
    (c) => c.MetaData?.find((m) => m.Name === 'ColKey')?.Value ?? c.ColTitle,
  );
  let count = 0;
  const rows = [];
  walkRows(report.Rows, (cols, _group, kind) => {
    if (kind === 'data') rows.push(cols);
  });
  for (const cols of rows) {
    const get = (key) => cols[colKeys.indexOf(key)] ?? {};
    const txnId = get('txn_type').id ?? get('tx_date').id;
    const date = get('tx_date').value;
    if (!txnId || !date) continue;
    const store = byName.get(get('dept_name').value);
    await db.query(
      `INSERT INTO transactions (qb_txn_id, txn_type, store_id, txn_date, name, account, amount)
       VALUES ($1, $2, $3, $4, $5, $6, $7)
       ON CONFLICT (qb_txn_id, txn_type) DO UPDATE SET store_id = EXCLUDED.store_id, txn_date = EXCLUDED.txn_date,
         name = EXCLUDED.name, account = EXCLUDED.account, amount = EXCLUDED.amount`,
      [
        txnId,
        get('txn_type').value ?? 'Unknown',
        store?.id ?? null,
        date,
        get('name').value || null,
        get('account_name').value || null,
        toNumber(get('subt_nat_amount').value),
      ],
    );
    count += 1;
  }
  return count;
}

export async function syncAll({ months = 12, days = 90 } = {}) {
  const { client, realmId } = await authorizedClient();
  const stores = await syncStores(client, realmId);
  const accounts = await syncAccounts(client, realmId);
  await syncMonthlySummary(client, realmId, stores, months);
  const transactions = await syncTransactions(client, realmId, stores, days);
  await db.query('UPDATE qb_connection SET last_sync = now() WHERE realm_id = $1', [realmId]);
  return { stores: stores.length, accounts, transactions };
}
