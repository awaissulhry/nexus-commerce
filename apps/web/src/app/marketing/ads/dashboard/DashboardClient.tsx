'use client'
import { useEffect, useState } from 'react'
import { ResponsiveContainer, ComposedChart, Line, XAxis, YAxis, CartesianGrid, Tooltip } from 'recharts'
import { getBackendUrl } from '@/lib/backend-url'
import Link from '@/lib/workspaces/Link'
import { SegmentedControl } from '@/design-system/primitives'
import { AdsPageHeader } from '../_shell/AdsPageHeader'
import { orderMarketCodes } from '../_shell/adsMarkets'
import { useAdsMarketplace, useSharedAdsMarket } from '../_shell/MarketplaceContext'
import { ProfitPanel } from './ProfitPanel'
import { eur, intl, roas as roasFmt } from '../_canvas/format'
import { marginText, acosText, placementSharePoints, chartPoint, chartAcosText, type ChartPoint } from './dashboardNumbers'
import './dashboard.css'

// Units: see ./dashboardNumbers — every percent field below says which one it is.
interface Summary {
  campaignCount?: number; adSpend30dCents?: number
  /** PERCENT POINTS (31.2 = 31.2 %), negative on a loss; null when no cost price is loaded. */
  trueProfitMargin30dPct?: number | null; mode?: string
  // ACR.0.5 — why the margin is '—'. revenuePct is the share of 30d revenue the profit
  // figure covers, so a dash can distinguish "no cost data" from "we broke even".
  trueProfitCoverage?: {
    rowsWithCost?: number; revenuePct?: number; reason?: string | null
    // ACR.4 — how much of the figure rests on the interim cost estimate rather than a real cost.
    estimatedRows?: number; allEstimated?: boolean
  }
}
/** `acos` is PERCENT POINTS (38.02 = 38.02 %), null when nothing sold. */
interface TrendSummary { impressions?: number; clicks?: number; orders?: number; spendCents?: number; salesCents?: number; acos?: number | null; roas?: number }
/** `acos` is PERCENT POINTS, null on a day with no sales. */
interface TrendRow { date: string; adSpendCents?: number; acos?: number | null }
interface TrendWindow { startDate: string; endDate: string }
// AM-16 — `range` is 30 complete days ending yesterday; `compare` names both sides of the ▲▼ change.
interface Trends { rows?: TrendRow[]; summary?: TrendSummary; previous?: TrendSummary; range?: TrendWindow; compare?: { current: TrendWindow; previous: TrendWindow; todayLeftOut: boolean } | null }
const shortDay = (ymd: string) => new Date(`${ymd}T00:00:00Z`).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', timeZone: 'UTC' })
interface Alert { id: string; campaignId?: string; campaignName?: string; type: string; severity: string; message: string }
/** `acos` is a FRACTION (0.38 = 38 %), null when nothing sold. */
interface MomRow { id?: string; label?: string; status?: string; spendCents?: number; salesCents?: number; acos?: number | null; orders?: number }
/** `placements[].sharePct` is a FRACTION (0.62 = 62 %) despite its name. */
interface Momentum { campaigns?: MomRow[]; keywords?: MomRow[]; asins?: MomRow[]; placements?: { placement: string; salesCents?: number; sharePct?: number }[] }

const n = (v: unknown): number | undefined => {
  if (v === null || v === undefined || v === '') return undefined
  const x = Number(v)
  return Number.isFinite(x) ? x : undefined
}

function Delta({ cur, prev, goodUp, neutral }: { cur?: number; prev?: number; goodUp?: boolean; neutral?: boolean }) {
  if (cur == null || prev == null || prev === 0) return null
  const ch = (cur - prev) / Math.abs(prev)
  if (Math.abs(ch) < 0.005) return <span className="dd flat">±0%</span>
  const up = ch > 0
  const cls = neutral ? 'flat' : up === !!goodUp ? 'up' : 'down'
  return <span className={`dd ${cls}`}>{up ? '▲' : '▼'} {Math.abs(ch * 100).toFixed(0)}%</span>
}

const ALERT_LABEL: Record<string, string> = {
  acos_breach: 'ACoS breach', zero_sales: 'Zero sales', spend_spike: 'Spend spike', sales_drop: 'Sales drop',
}

export function DashboardClient() {
  // AM-28 — the viewer's shared market across the ads pages (each page used to start at "all" and forget the choice).
  const [market, setMarket] = useSharedAdsMarket()
  // Ads wave 4c — the markets Nexus reads, plus any market the campaigns name.
  const { readMarkets, markets: adsMarkets } = useAdsMarketplace()
  const [dataMarkets, setMarkets] = useState<string[]>([])
  // The Owner's order: IT, DE, ES, FR first, then reading-only markets.
  const markets = orderMarketCodes([...readMarkets, ...dataMarkets], adsMarkets)
  const [summary, setSummary] = useState<Summary | null>(null)
  const [trends, setTrends] = useState<Trends | null>(null)
  const [alerts, setAlerts] = useState<Alert[]>([])
  const [mom, setMom] = useState<Momentum | null>(null)
  const [momTab, setMomTab] = useState<'campaigns' | 'keywords' | 'asins'>('campaigns')
  const [loading, setLoading] = useState(true)

  // markets list (once)
  useEffect(() => {
    let alive = true
    fetch(`${getBackendUrl()}/api/advertising/campaigns?limit=500`, { cache: 'no-store' })
      .then((r) => r.json())
      .then((d) => {
        if (!alive) return
        const ms = Array.from(new Set((d.items ?? []).map((c: { marketplace?: string }) => c.marketplace).filter(Boolean))) as string[]
        setMarkets(ms.sort())
      })
      .catch(() => {})
    return () => { alive = false }
  }, [])

  // dashboard data (on market change)
  useEffect(() => {
    let alive = true
    setLoading(true)
    const mp = market === 'all' ? '' : `&marketplace=${market}`
    const base = getBackendUrl()
    Promise.all([
      // AM-15 — every tile under the market picker follows it: Campaigns and True margin (summary) and Top movers +
      // placements (momentum) take the same marketplace as Spend/Sales (trends) and alerts.
      fetch(`${base}/api/advertising/summary?${mp.replace(/^&/, '')}`, { cache: 'no-store' }).then((r) => r.json()).catch(() => null),
      fetch(`${base}/api/advertising/trends?windowDays=30&compare=true${mp}`, { cache: 'no-store' }).then((r) => r.json()).catch(() => null),
      fetch(`${base}/api/advertising/alerts?windowDays=7${mp}`, { cache: 'no-store' }).then((r) => r.json()).catch(() => null),
      fetch(`${base}/api/advertising/momentum?${mp.replace(/^&/, '')}`, { cache: 'no-store' }).then((r) => r.json()).catch(() => null),
    ]).then(([s, t, a, m]) => {
      if (!alive) return
      setSummary(s ?? null)
      setTrends(t ?? null)
      setAlerts(Array.isArray(a?.alerts) ? a.alerts : [])
      setMom(m ?? null)
      setLoading(false)
    })
    return () => { alive = false }
  }, [market])

  const ts = trends?.summary ?? {}
  const tp = trends?.previous ?? {}
  const spend = n(ts.spendCents) != null ? n(ts.spendCents)! / 100 : undefined
  const sales = n(ts.salesCents) != null ? n(ts.salesCents)! / 100 : undefined
  const cov = summary?.trueProfitCoverage
  /**
   * ACR.4 — an ESTIMATED margin must say so on the tile, not only in a tooltip.
   *
   * The interim €50 makes this number appear where a dash used to be, and a plausible number is
   * more misleading than an obvious blank: nothing about "31%" tells you the cost underneath it
   * was guessed. The label goes in the KPI itself and the detail in the note.
   */
  const marginEstimated = summary?.trueProfitMargin30dPct != null && cov?.allEstimated === true
  const marginNote = summary?.trueProfitMargin30dPct != null
    ? marginEstimated
      ? 'Computed from the interim cost estimate, not from real cost prices. Directional only — it never sets a bid target.'
      : (cov?.revenuePct != null && cov.revenuePct < 99.5
          ? `Covers ${cov.revenuePct.toFixed(0)}% of 30d revenue — the rest has no cost price loaded.`
          : undefined)
    : (cov?.reason ?? 'No cost price loaded, so true margin cannot be computed yet.')
  const kpis: { k: string; v: string; d: React.ReactNode; t?: string }[] = [
    // AM-35 — say the counting rule: the same two states as the Ad Manager's default view.
    { k: 'Campaigns', v: intl(n(summary?.campaignCount)), d: null, t: 'Enabled and paused campaigns. Archived campaigns are not counted, as in the Ad Manager’s default view.' },
    { k: 'Spend (30d)', v: eur(spend), d: <Delta cur={n(ts.spendCents)} prev={n(tp.spendCents)} neutral /> },
    { k: 'Sales (30d)', v: eur(sales), d: <Delta cur={n(ts.salesCents)} prev={n(tp.salesCents)} goodUp /> },
    // trends' ACoS is PERCENT POINTS → a fraction for the one formatter.
    { k: 'ACoS', v: acosText(n(ts.acos) != null ? n(ts.acos)! / 100 : null, n(ts.spendCents)), d: <Delta cur={n(ts.acos)} prev={n(tp.acos)} goodUp={false} /> },
    { k: 'ROAS', v: roasFmt(n(ts.roas)), d: <Delta cur={n(ts.roas)} prev={n(tp.roas)} goodUp /> },
    { k: 'Orders', v: intl(n(ts.orders)), d: <Delta cur={n(ts.orders)} prev={n(tp.orders)} goodUp /> },
    {
      k: marginEstimated ? 'True margin (30d) · est.' : 'True margin (30d)',
      v: marginText(summary?.trueProfitMargin30dPct), d: null, t: marginNote,
    },
  ]

  // AM-19 — a day with spend and no sales has NO ACoS: the line breaks there (null), and the
  // tooltip says "no sales", instead of plotting the best possible value (0 %) on the worst day.
  const chartData: ChartPoint[] = (trends?.rows ?? []).map(chartPoint)

  const momRows = (mom?.[momTab] ?? []).slice(0, 8)
  const topAlerts = [...alerts].sort((x, y) => (x.severity === 'high' ? -1 : 1) - (y.severity === 'high' ? -1 : 1)).slice(0, 6)

  return (
    <div className="dash">
      <AdsPageHeader
        title="Dashboard"
        subtitle="Account performance, health and momentum at a glance."
        markets={markets}
        market={market}
        onMarketChange={setMarket}
        showDateRange={false}
        showDataSync={false}
      />

      {summary?.mode === 'sandbox' && (
        <div className="dash-banner">Sandbox mode — writes are simulated; nothing is sent to Amazon until live mode is enabled.</div>
      )}

      {/* KPI strip */}
      <div className="dash-kpis">
        {kpis.map((kp) => (
          <div className="dash-kpi" key={kp.k} title={kp.t}>
            <div className="dash-kpi-k">
              {kp.k}
              {!loading && kp.t ? <span className="dash-kpi-why" aria-label={kp.t}>?</span> : null}
            </div>
            <div className="dash-kpi-v">{loading ? '…' : kp.v}{kp.d}</div>
          </div>
        ))}
      </div>

      {/* AM-16 — say which days the tiles and their changes cover: complete days only, today is not in them. */}
      {trends?.range && (
        <p className="dash-window">
          Last 30 complete days, {shortDay(trends.range.startDate)} – {shortDay(trends.range.endDate)}
          {trends.compare ? <>; changes compare with {shortDay(trends.compare.previous.startDate)} – {shortDay(trends.compare.previous.endDate)}</> : null}.
          {' '}Today is not included: Amazon reports a day the next morning.
        </p>
      )}

      {/* Trend chart */}
      <div className="dash-card">
        <div className="dash-card-h">Spend &amp; ACoS · last 30 days</div>
        <div className="dash-chart">
          {chartData.length === 0 ? (
            <div className="dash-empty">{loading ? 'Loading…' : 'No trend data for this range.'}</div>
          ) : (
            <ResponsiveContainer width="100%" height={260}>
              <ComposedChart data={chartData} margin={{ top: 8, right: 8, left: 0, bottom: 0 }}>
                <CartesianGrid stroke="#eef0f3" vertical={false} />
                <XAxis dataKey="date" tick={{ fontSize: 10, fill: '#8a93a1' }} tickLine={false} axisLine={{ stroke: '#e3e7ec' }} minTickGap={24} />
                <YAxis yAxisId="l" tick={{ fontSize: 10, fill: '#8a93a1' }} tickLine={false} axisLine={false} width={48} tickFormatter={(v) => `€${v}`} />
                <YAxis yAxisId="r" orientation="right" tick={{ fontSize: 10, fill: '#8a93a1' }} tickLine={false} axisLine={false} width={40} tickFormatter={(v) => `${v}%`} />
                <Tooltip filterNull={false} formatter={(v, name, item) => (name === 'spend' ? eur(Number(v)) : chartAcosText(v == null ? null : Number(v), (item?.payload as ChartPoint | undefined)?.noSales === true))} labelStyle={{ fontWeight: 700 }} contentStyle={{ fontSize: 12, borderRadius: 8, border: '1px solid #e3e7ec' }} />
                <Line yAxisId="l" type="monotone" dataKey="spend" stroke="#1f6fde" strokeWidth={2} dot={false} name="spend" />
                <Line yAxisId="r" type="monotone" dataKey="acos" stroke="#e5484d" strokeWidth={2} dot={false} name="acos" />
              </ComposedChart>
            </ResponsiveContainer>
          )}
        </div>
      </div>

      <div className="dash-row2">
        {/* Alerts */}
        <div className="dash-card">
          <div className="dash-card-h">Health alerts · last 7 days</div>
          {topAlerts.length === 0 ? (
            <div className="dash-empty">{loading ? 'Loading…' : 'No alerts — all clear.'}</div>
          ) : (
            <div className="dash-alerts">
              {topAlerts.map((a) => {
                const body = (
                  <>
                    <span className={`dash-sev dash-sev--${a.severity}`} />
                    <span className={`dash-atype dash-atype--${a.type}`}>{ALERT_LABEL[a.type] ?? a.type}</span>
                    <span className="dash-amsg" title={a.message}>{a.campaignName ? `${a.campaignName} — ` : ''}{a.message}</span>
                  </>
                )
                return a.campaignId
                  ? <Link className="dash-alert" key={a.id} href={`/marketing/ads/campaigns/${a.campaignId}`}>{body}</Link>
                  : <div className="dash-alert" key={a.id}>{body}</div>
              })}
            </div>
          )}
        </div>

        {/* Momentum */}
        <div className="dash-card">
          <div className="dash-card-h">
            Top movers · latest day
            <SegmentedControl
              className="dash-seg"
              size="sm"
              ariaLabel="Top movers by"
              value={momTab}
              onChange={(v) => setMomTab(v as typeof momTab)}
              options={[{ value: 'campaigns', label: 'campaigns' }, { value: 'keywords', label: 'keywords' }, { value: 'asins', label: 'asins' }]}
            />
          </div>
          {momRows.length === 0 ? (
            <div className="dash-empty">{loading ? 'Loading…' : 'No momentum data yet.'}</div>
          ) : (
            <div className="dash-mom">
              {momRows.map((r, i) => (
                <div className="dash-momrow" key={(r.id ?? '') + i}>
                  <span className="dash-momname" title={r.label}>{r.label ?? '—'}</span>
                  <span className="dash-momv">{eur(n(r.salesCents) != null ? n(r.salesCents)! / 100 : undefined)}</span>
                  <span className="dash-momv">{acosText(n(r.acos), n(r.spendCents))}</span>
                  <span className="dash-momv">{intl(n(r.orders))} ord</span>
                </div>
              ))}
            </div>
          )}
          {mom?.placements && mom.placements.length > 0 && (
            <div className="dash-place">
              {mom.placements.map((p) => (
                <div className="dash-pl" key={p.placement}>
                  <span className="dash-pl-k">{p.placement.replace('PLACEMENT_', '').replace(/_/g, ' ')}</span>
                  <span className="dash-pl-bar"><span style={{ width: `${Math.min(100, placementSharePoints(p.sharePct))}%` }} /></span>
                  <span className="dash-pl-v">{placementSharePoints(p.sharePct)}%</span>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>

      {/* ACR.6 (R5) — the ledger behind the "True margin (30d)" KPI above. Ported from the legacy
          /marketing/advertising/profit grid, which was the only place these rows were readable. */}
      <ProfitPanel market={market} />
    </div>
  )
}
