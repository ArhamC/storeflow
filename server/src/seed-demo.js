// Fills the database with made-up sample data so the dashboard can be shown
// without a QuickBooks connection. None of these numbers are real.
import { db } from './db.js';

let seed = 42;
const random = () => {
  seed = (seed * 1664525 + 1013904223) % 2 ** 32;
  return seed / 2 ** 32;
};
const round = (n) => Math.round(n * 100) / 100;
const iso = (d) => d.toISOString().slice(0, 10);

await db.exec('TRUNCATE transactions, monthly_summary, accounts, stores RESTART IDENTITY CASCADE');

const storeDefs = [
  { name: 'Downtown (sample)', base: 62000 },
  { name: 'Westside (sample)', base: 48000 },
  { name: 'North End (sample)', base: 35000 },
];
const stores = [];
for (const [i, def] of storeDefs.entries()) {
  const { rows } = await db.query(
    'INSERT INTO stores (qb_department_id, name) VALUES ($1, $2) RETURNING id',
    [`demo-${i + 1}`, def.name],
  );
  stores.push({ ...def, id: rows[0].id });
}

const now = new Date();
for (let m = 11; m >= 0; m -= 1) {
  const month = new Date(Date.UTC(now.getFullYear(), now.getMonth() - m, 1));
  const seasonal = 1 + 0.18 * Math.sin(((month.getUTCMonth() - 3) / 12) * 2 * Math.PI);
  for (const store of stores) {
    const income = round(store.base * seasonal * (0.9 + random() * 0.2));
    const expenses = round(income * (0.72 + random() * 0.2));
    await db.query(
      'INSERT INTO monthly_summary (store_id, month, income, expenses) VALUES ($1, $2, $3, $4)',
      [store.id, iso(month), income, expenses],
    );
  }
}

const accounts = [
  ['demo-a1', 'Business Chequing (sample)', 'Bank', 84250.12],
  ['demo-a2', 'Business Savings (sample)', 'Bank', 40500.0],
  ['demo-a3', 'Business Visa (sample)', 'Credit Card', 6180.44],
];
for (const [qbId, name, type, balance] of accounts) {
  await db.query(
    'INSERT INTO accounts (qb_id, name, account_type, current_balance) VALUES ($1, $2, $3, $4)',
    [qbId, name, type, balance],
  );
}

const types = [
  { type: 'Sales Receipt', name: 'Walk-in customer', account: 'Sales', sign: 1, min: 80, max: 2400 },
  { type: 'Invoice', name: 'Contractor account', account: 'Accounts Receivable', sign: 1, min: 500, max: 6000 },
  { type: 'Expense', name: 'Supplier order', account: 'Inventory', sign: -1, min: 300, max: 5200 },
  { type: 'Expense', name: 'Hydro bill', account: 'Utilities', sign: -1, min: 180, max: 900 },
  { type: 'Bill Payment', name: 'Rent', account: 'Rent Expense', sign: -1, min: 2500, max: 4800 },
];
for (let i = 0; i < 160; i += 1) {
  const t = types[Math.floor(random() * types.length)];
  const store = stores[Math.floor(random() * stores.length)];
  const date = new Date(now.getTime() - Math.floor(random() * 90) * 86_400_000);
  await db.query(
    `INSERT INTO transactions (qb_txn_id, txn_type, store_id, txn_date, name, account, amount)
     VALUES ($1, $2, $3, $4, $5, $6, $7)`,
    [`demo-${i}`, t.type, store.id, iso(date), t.name, t.account, round(t.sign * (t.min + random() * (t.max - t.min)))],
  );
}

console.log(`Seeded sample data: ${stores.length} stores, 12 months, ${accounts.length} accounts, 160 transactions.`);
process.exit(0);
