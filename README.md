# StoreFlow

A cash-flow dashboard for a business with several store locations. It connects to
**QuickBooks Online**, pulls each store's income, expenses, bank balances and
transactions, and shows them side by side in one place.

![StoreFlow dashboard showing sample data](docs/dashboard.jpg)

*Screenshot uses generated sample data, not real business figures.*

## Features

- **Connect with QuickBooks** through Intuit's OAuth 2.0 sign-in. The app never sees the QuickBooks password, and access tokens refresh automatically.
- **Per-store numbers** from QuickBooks Locations: monthly income, expenses and net cash flow for each store.
- **12-month trend chart** comparing net cash flow across stores.
- **Account balances** for every bank and credit card account.
- **Recent transactions** with a filter by store.
- **One-click sync** that stores the data in PostgreSQL, so the dashboard loads fast and stays within QuickBooks API rate limits.

## Tech stack

| Layer | Tools |
|---|---|
| Front end | React 19, Vite, Recharts |
| Back end | Node.js, Express 5 |
| QuickBooks | QuickBooks Online Accounting API, `intuit-oauth` (OAuth 2.0) |
| Database | PostgreSQL (or embedded PGlite for local development) |

## How it works

1. The user clicks **Connect QuickBooks** and approves access on Intuit's site.
2. Intuit redirects back to `/auth/callback` with an authorization code. The server exchanges it for tokens and saves them.
3. The sync job calls the QuickBooks API:
   - `Department` query: the store Locations
   - `Account` query: bank and credit card balances
   - `ProfitAndLoss` report with `summarize_column_by=Departments`, one month at a time: income and expenses per store
   - `TransactionList` report: recent transactions with their Location
4. Results are saved in PostgreSQL. The React dashboard reads them through a small REST API.

## Run it locally

You need Node.js 20 or newer.

```bash
npm install
npm run seed:demo   # optional: fill the database with sample data
npm run dev         # API on :3001, dashboard on http://localhost:5173
```

With no `DATABASE_URL` set, the app uses PGlite, an embedded PostgreSQL stored in `server/data/`, so no database install is needed.

### Connect a QuickBooks sandbox company

1. Create a free account at [developer.intuit.com](https://developer.intuit.com) and create an app with the **Accounting** scope. Intuit gives you a sandbox company with test data.
2. In the app's settings, add `http://localhost:3001/auth/callback` as a Redirect URI.
3. Copy `.env.example` to `.env` and fill in `QB_CLIENT_ID` and `QB_CLIENT_SECRET` from the **Development** keys.
4. In the sandbox company, turn on **Track locations** (Settings > Account and settings > Advanced) and assign transactions to Locations.
5. Run `npm run dev`, open the dashboard and click **Connect QuickBooks**.

To use your own PostgreSQL server, set `DATABASE_URL` in `.env`.

## API

| Method | Path | Returns |
|---|---|---|
| GET | `/auth/connect` | Redirects to Intuit sign-in |
| GET | `/auth/callback` | Saves tokens, runs the first sync |
| GET | `/api/status` | Connection state and last sync time |
| POST | `/api/sync` | Pulls the latest data from QuickBooks |
| GET | `/api/stores` | Store list |
| GET | `/api/summary?months=12` | Monthly income, expenses and net per store |
| GET | `/api/accounts` | Bank and credit card balances |
| GET | `/api/transactions?store=&limit=` | Recent transactions |

## Project structure

```
client/          React dashboard (Vite)
server/src/
  index.js       Express routes
  quickbooks.js  OAuth client and QuickBooks sync
  db.js          PostgreSQL or PGlite connection
  schema.sql     Tables
  seed-demo.js   Sample data generator
```

## Next steps

- Scheduled daily sync
- Low-cash and overdue-invoice alerts
- Automated tests for the report parsers
- Deployment
