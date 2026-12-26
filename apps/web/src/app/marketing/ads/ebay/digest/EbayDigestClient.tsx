'use client'

/**
 * ER3.5 — the weekly review with history: 12-week picker (stored payloads
 * render what was true then), movers as an aligned mini-table, per-proposal
 * deep links into the hub's Suggestions tab, honest "All markets" label,
 * week-over-week ▲▼ deltas. Generate now / Mark reviewed semantics unchanged.
 */
import { useCallback, useEffect, useState } from 'react'
import { Button, FilterChip } from '@/design-system/primitives'
import { DataGrid } from '@/design-system/grid/datagrid'
import Link from '@/lib/workspaces/Link'
import { AdsPageHeader } from '../../_shell/AdsPageHeader'
import '../ebay.css'
import { postEbayAds, getEbayAds, pctP, intlN } from '../_lib'
import { money } from '../../campaigns/_grid/format'

/** AM-21 — `currency` on movers, markets and the week: digests generated before it lack it and were stored in euros. */
interface Mover { campaign: string; currency?: string; feesCents: number; salesCents: number; sold: number }

interface DigestPayload {
  week: { start: string; end: string }
  /** The week's one currency; null when it spans more than one (then the money totals are null: read `byCurrency`). */
  currency?: string | null
  totals: { adFeesCents: number | null; salesCents: number | null; clicks: number; impressions: number; soldQty: number; acosPct: number | null }
  prior: { adFeesCents: number | null; salesCents: number | null; soldQty: number }
  byCurrency?: Array<{ currency: string; adFeesCents: number; salesCents: number; soldQty: number; acosPct: number | null; prior: { adFeesCents: number; salesCents: number; soldQty: number } }>
  // ER4 E2 — present on digests generated after 2026-07-04; older weeks lack it
  byMarketplace?: Array<{ marketplace: string; currency?: string; adFeesCents: number; salesCents: number; soldQty: number; acosPct: number | null }>
  movers: Mover[]
  autopilotApplied: Array<{ kind: string; entityRef: { campaignName?: string; listingId?: string; keywordText?: string }; result?: { detail?: string } | null }>
  pendingProposals: Array<{ id: string; kind: string; entityRef: { campaignName?: string; listingId?: string; keywordText?: string } }>
  anomalies: Array<{ type: string; severity: string; message: string }>
  economics: Record<string, number>
  generatedAt: string
}
interface DigestRow { id: string; weekStart: string; reviewedAt: string | null; payload: DigestPayload }
interface DigestMeta { id: string; weekStart: string; generatedAt: string; reviewedAt: string | null }

function EmptyNote({ title, description }: { title: string; description?: string }) {
  return (
    <div style={{ padding: '20px 8px', textAlign: 'center' }}>
      <p className="eb-digest-t">{title}</p>
      {description && <p className="eb-digest-d">{description}</p>}
    </div>
  )
}

/** ER3.5 — WoW delta chip, dashboard idiom (goodUp: is an increase good?) */
function Wow({ cur, prev, goodUp }: { cur: number | null | undefined; prev: number | null | undefined; goodUp: boolean }) {
  if (cur == null || prev == null || prev <= 0) return null
  const pctD = ((cur - prev) / prev) * 100
  const up = pctD >= 0
  return <span className={`dd ${up === goodUp ? 'up' : 'down'}`} title="vs prior week">{up ? '▲' : '▼'} {Math.abs(pctD).toFixed(0)}%</span>
}

export function EbayDigestClient() {
  const [weeks, setWeeks] = useState<DigestMeta[]>([])
  const [digest, setDigest] = useState<DigestRow | null>(null)
  const [loading, setLoading] = useState(true)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const reload = useCallback(async (id?: string) => {
    setLoading(true)
    try {
      const [list, d] = await Promise.all([
        getEbayAds<{ digests: DigestMeta[] }>('/digests'),
        id ? getEbayAds<{ digest: DigestRow }>(`/digests/${id}`) : getEbayAds<{ digest: DigestRow | null }>('/digest/latest'),
      ])
      setWeeks(list.digests)
      setDigest(d.digest)
      setError(null)
    } catch (e) { setError((e as Error).message) } finally { setLoading(false) }
  }, [])
  useEffect(() => { void reload() }, [reload])

  const generate = async () => {
    setBusy(true); setError(null)
    try { await postEbayAds('/digest/generate', {}); await reload() } catch (e) { setError((e as Error).message) } finally { setBusy(false) }
  }
  const markReviewed = async () => {
    if (!digest) return
    setBusy(true)
    try { await postEbayAds(`/digest/${digest.id}/reviewed`, {}); await reload(digest.id) } catch (e) { setError((e as Error).message) } finally { setBusy(false) }
  }

  const p = digest?.payload
  // AM-26 — the header's (placeholder) date picker shows the week of the digest on screen, read as local days.
  const localDay = (ymd: string) => { const [y, m, d] = ymd.slice(0, 10).split('-').map(Number); return new Date(y, m - 1, d) }
  const shownWeek = p?.week?.start && p.week.end ? { start: localDay(p.week.start), end: localDay(p.week.end) } : null
  // AM-21 — never one sum over two currencies: a week with eBay GB shows one total per currency.
  const ccy = p?.currency ?? 'EUR'
  const split = p?.byCurrency && p.byCurrency.length > 1 ? p.byCurrency : null
  const perCcy = (pick: (c: NonNullable<DigestPayload['byCurrency']>[number]) => string) => (split ?? []).map(pick).join(' · ')
  // Bar widths compare a mover with the largest mover of ITS currency.
  const maxMoverFees = (currency: string) => (p ? Math.max(...p.movers.filter((m) => (m.currency ?? ccy) === currency).map((m) => m.feesCents), 1) : 1)

  return (
    <div className="eb-page h10-am eb-root">
      {/* AM-26 / AM-34 — this header's three controls did nothing: "Data Sync" had no handler, the market picker no
          markets and a no-op change, and the date picker a range nothing read. Now the button re-reads the digest
          shown ("Refresh view"); the market picker says the digest covers every eBay market; and the date picker is
          kept (placeholder controls stay) showing the digest's week, but does not open and says why on hover and
          keyboard focus: the week chips below choose the week. */}
      <AdsPageHeader channel="ebay" title="eBay Weekly Digest"
        subtitle="The one weekly review: money, movers, what autopilot did, what needs your decision. Aggregated across every eBay marketplace."
        markets={[]} market="all" onMarketChange={() => {}}
        marketNotYet="Not by market yet: the digest covers every eBay market."
        dateRange={shownWeek ?? undefined}
        dateRangeNotYet="The week chips below choose the week; this shows the week of the digest on screen."
        onDataSync={() => void reload(digest?.id)} syncing={loading}
        dataSyncTip="Reads the digest shown again. It does not build a new one: that is Generate now." />
      <div className="eb-controls">
        {weeks.length > 0 && (
          <span className="eb-week-chips" role="group" aria-label="Digest weeks">
            {weeks.map((w) => (
              <FilterChip
                key={w.id}
                pressed={digest?.id === w.id}
                title={w.reviewedAt ? `Reviewed ${new Date(w.reviewedAt).toLocaleDateString('en-GB')}` : 'Not yet reviewed'}
                onClick={() => void reload(w.id)}
              >
                {new Date(w.weekStart).toLocaleDateString('en-GB', { day: '2-digit', month: '2-digit' })}{w.reviewedAt ? ' ✓' : ''}
              </FilterChip>
            ))}
          </span>
        )}
        <span style={{ flex: 1 }} />
    <Button onClick={() => void generate()} disabled={busy}>{busy ? 'Generating…' : 'Generate now'}</Button>
    {digest && !digest.reviewedAt && <Button variant="primary" onClick={() => void markReviewed()} disabled={busy}>Mark week reviewed ✓</Button>}
        {digest?.reviewedAt && <span className="eb-chip eb-chip--run">reviewed {new Date(digest.reviewedAt).toLocaleDateString('en-GB')}</span>}
      </div>
      {error && <div className="h10-am-latest" role="alert"><b>Digest error:</b> {error}</div>}
      {loading ? (
        <div className="eb-panel" aria-busy="true"><EmptyNote title="Loading digest…" /></div>
      ) : !p ? (
        <div className="eb-panel">
          <EmptyNote title="No digest yet" description="Digests generate every Monday morning (Rome) — or press Generate now." />
          <div style={{ textAlign: 'center', paddingBottom: 16 }}>
      <Button variant="primary" onClick={() => void generate()} disabled={busy}>Generate now</Button>
          </div>
        </div>
      ) : (
        <>
          <section className="eb-panel eb-panel--head">
            <header className="eb-panel-head"><h3>Week {p.week.start} → {p.week.end}</h3><span className="eb-panel-note">all markets · any-click attribution · generated {new Date(p.generatedAt).toLocaleString('en-GB')}</span></header>
            <div className="eb-headstats">
              <div><span className="k">Ad fees</span><span className="v">{split ? perCcy((c) => money(c.adFeesCents, c.currency)) : <>{money(p.totals.adFeesCents, ccy)} <Wow cur={p.totals.adFeesCents ?? 0} prev={p.prior.adFeesCents ?? 0} goodUp={false} /></>}</span></div>
              <div><span className="k">Ad sales</span><span className="v">{split ? perCcy((c) => money(c.salesCents, c.currency)) : <>{money(p.totals.salesCents, ccy)} <Wow cur={p.totals.salesCents ?? 0} prev={p.prior.salesCents ?? 0} goodUp /></>}</span></div>
              <div><span className="k">eBay ACOS</span><span className="v">{split ? perCcy((c) => `${c.currency} ${pctP(c.acosPct)}`) : pctP(p.totals.acosPct)}</span></div>
              <div><span className="k">Clicks</span><span className="v">{intlN(p.totals.clicks)}</span></div>
              <div><span className="k">Impressions</span><span className="v">{intlN(p.totals.impressions)}</span></div>
              <div><span className="k">Sold</span><span className="v">{intlN(p.totals.soldQty)} <Wow cur={p.totals.soldQty} prev={p.prior.soldQty} goodUp /></span></div>
            </div>
            {p.byMarketplace && p.byMarketplace.length > 0 && (
              <div className="eb-mkt-split">
                {p.byMarketplace.map((m) => (
                  <span key={`${m.marketplace}-${m.currency ?? ''}`} className="eb-mkt-chip" title={`${m.marketplace} — week fees / sales / sold${m.acosPct != null ? ` · ACOS ${m.acosPct}%` : ''}`}>
                    <b>{m.marketplace.replace('EBAY_', '')}</b> {money(m.adFeesCents, m.currency ?? ccy)} fees · {money(m.salesCents, m.currency ?? ccy)} sales · {m.soldQty} sold{m.acosPct != null ? ` · ${m.acosPct}%` : ''}
                  </span>
                ))}
              </div>
            )}
          </section>

          {p.anomalies.length > 0 && (
            <section className="eb-panel warn">
              <header className="eb-panel-head"><h3>{p.anomalies.length} anomal{p.anomalies.length === 1 ? 'y' : 'ies'} this week</h3></header>
              <ul className="eb-results">{p.anomalies.map((a, i) => <li key={i} className={a.severity === 'CRITICAL' ? 'err' : 'warn'}>{a.message}</li>)}</ul>
            </section>
          )}

          <section className="eb-panel">
            <header className="eb-panel-head"><h3>Campaign movers</h3><span className="eb-panel-note">by week ad fees</span></header>
            {p.movers.length === 0 ? <EmptyNote title="No campaign activity this week" /> : (
              <DataGrid<Mover>
                className="eb-movers"
                size="sm"
                rows={p.movers}
                rowKey={(m) => m.campaign}
                columns={[
                  { key: 'nm', label: 'Campaign', sortable: true, sortValue: (m) => m.campaign, render: (m) => <span className="nm" title={m.campaign}>{m.campaign}</span> },
                  { key: 'fees', label: 'Ad fees', align: 'right', sortable: true, sortValue: (m) => m.feesCents, render: (m) => money(m.feesCents, m.currency ?? ccy) },
                  { key: 'sales', label: 'Ad sales', align: 'right', sortable: true, sortValue: (m) => m.salesCents, render: (m) => money(m.salesCents, m.currency ?? ccy) },
                  { key: 'sold', label: 'Sold', align: 'right', sortable: true, sortValue: (m) => m.sold, render: (m) => intlN(m.sold) },
                  { key: 'bar', label: <span aria-label="Share of week" />, prefsLabel: 'Share of week', width: 140, render: (m) => <span className="bar"><span style={{ width: `${Math.round((m.feesCents / maxMoverFees(m.currency ?? ccy)) * 100)}%` }} /></span> },
                ]}
              />
            )}
          </section>

          <section className="eb-panel">
            <header className="eb-panel-head"><h3>What autopilot did ({p.autopilotApplied.length})</h3></header>
            {p.autopilotApplied.length === 0 ? <EmptyNote title="No autopilot actions" description="Rules in AUTOPILOT mode (with the global dial on AUTO) apply within guardrails and report here." /> : (
              <ul className="eb-results">{p.autopilotApplied.map((a, i) => <li key={i} className="ok">{a.kind.replace(/_/g, ' ')} · {a.entityRef.campaignName} · {a.entityRef.listingId ?? a.entityRef.keywordText ?? ''} — {a.result?.detail ?? ''}</li>)}</ul>
            )}
          </section>

          <section className="eb-panel">
            <header className="eb-panel-head">
              <h3>Awaiting your decision ({p.pendingProposals.length})</h3>
              <Link href="/marketing/ads/ebay/automation?tab=suggestions" className="nds-btn link">Open approval queue →</Link>
            </header>
            {p.pendingProposals.length === 0 ? <EmptyNote title="Queue is clear" /> : (
              <ul className="eb-results">
                {p.pendingProposals.slice(0, 10).map((pr) => (
                  <li key={pr.id} className="warn">
                    <Link className="eb-digest-plink" href={`/marketing/ads/ebay/automation?tab=suggestions&highlight=${pr.id}`}
                      title="Open this suggestion in the approval queue">
                      {pr.kind.replace(/_/g, ' ')} · {pr.entityRef.campaignName} · {pr.entityRef.listingId ?? pr.entityRef.keywordText ?? ''} →
                    </Link>
                  </li>
                ))}
              </ul>
            )}
          </section>

          {(p.economics.MISSING_COGS ?? 0) > 0 && (
            <div className="eb-sandbox">
              <b>{p.economics.MISSING_COGS} listing(s) still lack cost data</b> — break-even guardrails and net-margin reporting stay partial until product costs land; those listings remain manual-only for automation.
            </div>
          )}
        </>
      )}
    </div>
  )
}
