import { useCallback, useEffect, useMemo, useState } from 'react'
import {
  CartesianGrid,
  Legend,
  Line,
  LineChart,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts'
import './App.css'

// Store colours follow the store (by id), never its rank, so they stay stable.
const SERIES = ['var(--series-1)', 'var(--series-2)', 'var(--series-3)']

const money = new Intl.NumberFormat('en-CA', { style: 'currency', currency: 'CAD', maximumFractionDigits: 0 })
const moneyExact = new Intl.NumberFormat('en-CA', { style: 'currency', currency: 'CAD' })
const compact = new Intl.NumberFormat('en-CA', { notation: 'compact', maximumFractionDigits: 1 })
const monthLabel = (ym) =>
  new Date(`${ym}-01T00:00:00`).toLocaleDateString('en-CA', { month: 'short', year: '2-digit' })

async function getJson(url, options) {
  const res = await fetch(url, options)
  const body = await res.json()
  if (!res.ok) throw new Error(body.error || res.statusText)
  return body
}

function StatTile({ label, value, sub }) {
  return (
    <div className="tile">
      <div className="tile-label">{label}</div>
      <div className="tile-value">{value}</div>
      {sub && <div className="tile-sub">{sub}</div>}
    </div>
  )
}

function NetTooltip({ active, payload, label }) {
  if (!active || !payload?.length) return null
  return (
    <div className="tooltip">
      <div className="tooltip-title">{monthLabel(label)}</div>
      {payload.map((p) => (
        <div key={p.dataKey} className="tooltip-row">
          <span className="swatch" style={{ background: p.color }} />
          <span>{p.name}</span>
          <strong>{moneyExact.format(p.value)}</strong>
        </div>
      ))}
    </div>
  )
}

export default function App() {
  const [status, setStatus] = useState(null)
  const [summary, setSummary] = useState([])
  const [accounts, setAccounts] = useState([])
  const [transactions, setTransactions] = useState([])
  const [stores, setStores] = useState([])
  const [storeFilter, setStoreFilter] = useState('')
  const [syncing, setSyncing] = useState(false)
  const [error, setError] = useState('')

  const load = useCallback(async () => {
    try {
      const [s, sum, acc, st] = await Promise.all([
        getJson('/api/status'),
        getJson('/api/summary?months=12'),
        getJson('/api/accounts'),
        getJson('/api/stores'),
      ])
      setStatus(s)
      setSummary(sum)
      setAccounts(acc)
      setStores(st)
    } catch (err) {
      setError(`Could not reach the server: ${err.message}`)
    }
  }, [])

  useEffect(() => {
    load()
    const params = new URLSearchParams(window.location.search)
    if (params.get('error')) setError('Connecting to QuickBooks failed. Check the server log.')
  }, [load])

  useEffect(() => {
    const q = storeFilter ? `&store=${storeFilter}` : ''
    getJson(`/api/transactions?limit=25${q}`).then(setTransactions).catch(() => {})
  }, [storeFilter, status])

  async function syncNow() {
    setSyncing(true)
    setError('')
    try {
      await getJson('/api/sync', { method: 'POST' })
      await load()
    } catch (err) {
      setError(`Sync failed: ${err.message}`)
    } finally {
      setSyncing(false)
    }
  }

  const colorFor = useMemo(() => {
    const ids = [...stores].sort((a, b) => a.id - b.id).map((s) => s.id)
    return (id) => SERIES[ids.indexOf(id) % SERIES.length]
  }, [stores])

  // Pivot rows into one object per month: { month, [store]: net, ... }
  const { chartData, storeSeries, latestMonth, latest } = useMemo(() => {
    const byMonth = new Map()
    const series = new Map()
    for (const r of summary) {
      if (!byMonth.has(r.month)) byMonth.set(r.month, { month: r.month })
      byMonth.get(r.month)[`s${r.store_id}`] = r.net
      series.set(r.store_id, r.store)
    }
    const months = [...byMonth.keys()].sort()
    const last = months.at(-1)
    return {
      chartData: months.map((m) => byMonth.get(m)),
      storeSeries: [...series.entries()].sort((a, b) => a[0] - b[0]),
      latestMonth: last,
      latest: summary.filter((r) => r.month === last),
    }
  }, [summary])

  const totalNet = latest.reduce((acc, r) => acc + r.net, 0)
  const cash = accounts.filter((a) => a.account_type === 'Bank').reduce((acc, a) => acc + a.balance, 0)
  const isSample = stores.some((s) => s.name.includes('(sample)'))

  return (
    <div className="viz-root">
      <header className="header">
        <div>
          <h1>StoreFlow</h1>
          <p className="muted">Cash flow across every store, from QuickBooks Online</p>
        </div>
        <div className="actions">
          {status && (
            <span className={`pill ${status.connected ? 'ok' : ''}`}>
              {status.connected
                ? `Connected · last sync ${status.lastSync ? new Date(status.lastSync).toLocaleString('en-CA') : 'never'}`
                : isSample
                  ? 'Showing sample data'
                  : 'Not connected'}
            </span>
          )}
          {status?.connected ? (
            <button onClick={syncNow} disabled={syncing}>
              {syncing ? 'Syncing…' : 'Sync now'}
            </button>
          ) : (
            <a className="button" href="/auth/connect">
              Connect QuickBooks
            </a>
          )}
        </div>
      </header>

      {error && <div className="error">{error}</div>}
      {status && !status.configured && !status.connected && (
        <div className="notice">
          Add your Intuit app keys to <code>.env</code> to connect QuickBooks. Until then, run{' '}
          <code>npm run seed:demo</code> to fill the dashboard with sample data.
        </div>
      )}

      {summary.length === 0 ? (
        <div className="empty">No data yet. Connect QuickBooks or load the sample data.</div>
      ) : (
        <>
          <section className="tiles">
            <StatTile
              label={`Net cash flow, ${monthLabel(latestMonth)}`}
              value={money.format(totalNet)}
              sub={`All ${latest.length} stores`}
            />
            {latest.map((r) => (
              <StatTile
                key={r.store_id}
                label={r.store}
                value={money.format(r.net)}
                sub={`${money.format(r.income)} in · ${money.format(r.expenses)} out`}
              />
            ))}
            <StatTile label="Cash in bank" value={money.format(cash)} sub="All bank accounts" />
          </section>

          <section className="card">
            <h2>Net cash flow by store, last 12 months</h2>
            <p className="muted small">Income minus expenses each month, from the Profit and Loss report by Location.</p>
            <div className="chart">
              <ResponsiveContainer width="100%" height={320}>
                <LineChart data={chartData} margin={{ top: 12, right: 24, bottom: 4, left: 8 }}>
                  <CartesianGrid vertical={false} stroke="var(--grid)" />
                  <XAxis
                    dataKey="month"
                    tickFormatter={monthLabel}
                    tick={{ fill: 'var(--text-secondary)', fontSize: 12 }}
                    axisLine={{ stroke: 'var(--axis)' }}
                    tickLine={false}
                  />
                  <YAxis
                    tickFormatter={(v) => `$${compact.format(v)}`}
                    tick={{ fill: 'var(--text-secondary)', fontSize: 12 }}
                    axisLine={false}
                    tickLine={false}
                    width={56}
                  />
                  <ReferenceLine y={0} stroke="var(--axis)" />
                  <Tooltip content={<NetTooltip />} cursor={{ stroke: 'var(--axis)' }} />
                  <Legend
                    iconType="plainline"
                    wrapperStyle={{ fontSize: 13 }}
                    formatter={(value) => <span style={{ color: 'var(--text-primary)' }}>{value}</span>}
                  />
                  {storeSeries.map(([id, name]) => (
                    <Line
                      key={id}
                      type="linear"
                      dataKey={`s${id}`}
                      name={name}
                      stroke={colorFor(id)}
                      strokeWidth={2}
                      dot={false}
                      activeDot={{ r: 5, stroke: 'var(--surface-1)', strokeWidth: 2 }}
                    />
                  ))}
                </LineChart>
              </ResponsiveContainer>
            </div>
          </section>

          <div className="grid">
            <section className="card">
              <h2>Accounts</h2>
              <table>
                <thead>
                  <tr>
                    <th>Account</th>
                    <th>Type</th>
                    <th className="num">Balance</th>
                  </tr>
                </thead>
                <tbody>
                  {accounts.map((a) => (
                    <tr key={a.id}>
                      <td>{a.name}</td>
                      <td>{a.account_type}</td>
                      <td className="num">{moneyExact.format(a.balance)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </section>

            <section className="card">
              <div className="card-head">
                <h2>Recent transactions</h2>
                <select value={storeFilter} onChange={(e) => setStoreFilter(e.target.value)} aria-label="Filter by store">
                  <option value="">All stores</option>
                  {stores.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.name}
                    </option>
                  ))}
                </select>
              </div>
              <table>
                <thead>
                  <tr>
                    <th>Date</th>
                    <th>Type</th>
                    <th>Store</th>
                    <th>Name</th>
                    <th className="num">Amount</th>
                  </tr>
                </thead>
                <tbody>
                  {transactions.map((t) => (
                    <tr key={t.id}>
                      <td>{t.date}</td>
                      <td>{t.type}</td>
                      <td>{t.store ?? '—'}</td>
                      <td>{t.name ?? '—'}</td>
                      <td className={`num ${t.amount < 0 ? 'neg' : ''}`}>{moneyExact.format(t.amount)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </section>
          </div>
        </>
      )}
    </div>
  )
}
