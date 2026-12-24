'use client'

import { useState, useTransition, useCallback } from 'react'
import '@/design-system/styles/tokens.css'
import '@/design-system/styles/components.css'
import { getBackendUrl } from '@/lib/backend-url'
import { COUNTRY_NAMES } from '@/lib/country-names'
import PageHeader from '@/components/layout/PageHeader'
import {
  PackagePlus,
  Calendar,
  AlertTriangle,
  XCircle,
  Image,
} from 'lucide-react'
import FreshnessIndicator from '@/components/filters/FreshnessIndicator'
import { AutoRefreshSelect, GridToolbar } from '@/app/_shared/grid-lens'
import { Listbox } from '@/design-system/components/Listbox'
import { DateField } from '@/design-system/components/DateField'
import { Modal } from '@/design-system/components'
import { Button } from '@/design-system/primitives'
import { lineReason, planLines, plannedWords, planTitle, type EbayPlan } from './gapPlan'
import styles from './gaps.module.css'

// ── Types ─────────────────────────────────────────────────────────────────

interface GapProduct {
  id: string
  sku: string
  name: string
  productType: string | null
  brand: string | null
  variationTheme: string | null
  variationCount: number
  hasImages: boolean
  hasDescription: boolean
}

interface GapSummary {
  marketplace: string
  totalActive: number
  withEbayListing: number
  gap: number
  products: GapProduct[]
}

interface ScheduleProgress {
  marketplace: string
  gap: number
  withEbayListing: number
  totalActive: number
  scheduled: { pending: number; fired: number; failed: number; cancelled: number }
}

interface Props {
  marketplace: string
  initialGap: GapSummary | null
  initialProgress: ScheduleProgress | null
}

const MARKETPLACE_OPTIONS = ['IT', 'DE', 'FR', 'ES']

const TYPE_LABELS: Record<string, string> = {
  MOTORCYCLE_JACKET: 'Jacket',
  MOTORCYCLE_GLOVES: 'Gloves',
  MOTORCYCLE_BOOTS: 'Boots',
  MOTORCYCLE_HELMET: 'Helmet',
  MOTORCYCLE_PANTS: 'Pants',
  MOTORCYCLE_SUIT: 'Suit',
  MOTORCYCLE_VEST: 'Vest',
  MOTORCYCLE_ARMOR: 'Armor',
  MOTORCYCLE_ACCESSORY: 'Accessory',
}

function readinessBadge(p: GapProduct) {
  if (p.hasImages && p.hasDescription && p.productType) {
    return <span className="px-1.5 py-0.5 bg-success-soft text-success-strong rounded text-xs font-medium">Photos, text</span>
  }
  if (p.hasImages || p.hasDescription) {
    return <span className="px-1.5 py-0.5 bg-warning-soft text-warning-strong rounded text-xs font-medium">Partial</span>
  }
  return <span className="px-1.5 py-0.5 bg-sunken text-tertiary rounded text-xs font-medium">No content</span>
}

export default function EbayGapsClient({ marketplace: initMarketplace, initialGap, initialProgress }: Props) {
  const backend = getBackendUrl()
  const [marketplace, setMarketplace] = useState(initMarketplace)
  const [gap, setGap] = useState<GapSummary | null>(initialGap)
  const [progress, setProgress] = useState<ScheduleProgress | null>(initialProgress)
  const [selected, setSelected] = useState<Set<string>>(new Set())
  const [dailyLimit, setDailyLimit] = useState(50)
  const [startDate, setStartDate] = useState('')
  const [scheduleMsg, setScheduleMsg] = useState<{ ok: boolean; text: string } | null>(null)
  const [plan, setPlan] = useState<EbayPlan | null>(null)
  const [busy, setBusy] = useState(false)
  const [isPending, startTransition] = useTransition()
  const [lastFetchedAt, setLastFetchedAt] = useState<number | null>(Date.now())
  const [autoRefreshMin, setAutoRefreshMin] = useState<0 | 5 | 15>(0)

  const refreshData = useCallback(async (mp: string) => {
    const [gr, pr] = await Promise.all([
      fetch(`${backend}/api/ebay/phase3/gap?marketplace=${mp}`, { cache: 'no-store' }).catch(() => null),
      fetch(`${backend}/api/ebay/phase3/progress?marketplace=${mp}`, { cache: 'no-store' }).catch(() => null),
    ])
    if (gr?.ok) setGap(await gr.json().catch(() => null))
    if (pr?.ok) setProgress(await pr.json().catch(() => null))
    setSelected(new Set())
    setLastFetchedAt(Date.now())
  }, [backend])

  const handleMarketplace = (mp: string) => {
    setMarketplace(mp)
    startTransition(() => { refreshData(mp) })
  }

  const handleSelectAll = () => {
    if (selected.size === (gap?.products.length ?? 0)) {
      setSelected(new Set())
    } else {
      setSelected(new Set(gap?.products.map(p => p.id) ?? []))
    }
  }

  // First the look (nothing changes), then the question, then only the products the question showed.
  const askPlan = async (productIds?: string[]) => {
    setBusy(true)
    setScheduleMsg(null)
    try {
      const res = await fetch(`${backend}/api/ebay/phase3/plan`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ marketplace, ...(productIds ? { productIds } : {}) }),
      })
      const answer = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(answer.error ?? `HTTP ${res.status}`)
      setPlan(answer as EbayPlan)
    } catch (err) {
      setScheduleMsg({ ok: false, text: `The plan could not be read: ${err instanceof Error ? err.message : String(err)}` })
    } finally {
      setBusy(false)
    }
  }
  const schedule = async () => {
    if (!plan || plan.ready.length === 0) return
    setBusy(true)
    try {
      const res = await fetch(`${backend}/api/ebay/phase3/schedule`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ marketplace, dailyLimit, startDate: startDate ? new Date(startDate).toISOString() : undefined, productIds: plan.ready.map((line) => line.id) }),
      })
      const answer = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(answer.error ?? `HTTP ${res.status}`)
      setScheduleMsg({ ok: answer.totalScheduled > 0, text: plannedWords(answer) })
      await refreshData(marketplace)
    } catch (err) {
      setScheduleMsg({ ok: false, text: `Nothing was planned: ${err instanceof Error ? err.message : String(err)}` })
    } finally {
      setPlan(null)
      setBusy(false)
    }
  }

  const products = gap?.products ?? []
  const readyCount = products.filter(p => p.hasImages && p.hasDescription && p.productType).length
  const partialCount = products.filter(p => (p.hasImages || p.hasDescription) && !(p.hasImages && p.hasDescription)).length

  // Type breakdown
  const byType = products.reduce<Record<string, number>>((acc, p) => {
    const t = p.productType ?? 'Unknown'
    acc[t] = (acc[t] ?? 0) + 1
    return acc
  }, {})

  const marketLabel = COUNTRY_NAMES[marketplace] ?? marketplace

  return (
    <div className="space-y-4">
      <PageHeader
        title={`eBay Listing Gaps · ${marketLabel}`}
        description={`Products active in Nexus with no eBay listing for ${marketLabel}. Select products and schedule bulk listing creation.`}
        breadcrumbs={[
          { label: 'Listings', href: '/listings' },
          { label: 'eBay', href: '/listings/ebay' },
          { label: `Gaps · ${marketLabel}` },
        ]}
      />

      <GridToolbar
        quickFilterSlot={
          <div className="flex gap-2 flex-wrap">
            {MARKETPLACE_OPTIONS.map(mp => (
              <button
                key={mp}
                onClick={() => handleMarketplace(mp)}
                className={`px-3 py-1.5 rounded border text-sm font-medium transition-colors ${marketplace === mp ? 'bg-slate-900 text-white border-slate-900 dark:bg-slate-100 dark:text-slate-900' : 'bg-card text-secondary border-default hover:border-slate-400 dark:bg-slate-900 dark:text-slate-400 dark:border-slate-700 dark:hover:border-slate-500'}`}
              >
                {COUNTRY_NAMES[mp] ?? mp}
              </button>
            ))}
          </div>
        }
        autoRefresh={
          <AutoRefreshSelect
            value={autoRefreshMin}
            onChange={setAutoRefreshMin}
            onTick={() => startTransition(() => refreshData(marketplace))}
          />
        }
        freshness={
          <FreshnessIndicator
            lastFetchedAt={lastFetchedAt}
            onRefresh={() => startTransition(() => refreshData(marketplace))}
            loading={isPending}
          />
        }
      />

      <div className="space-y-4">

        {/* Stats strip */}
        <div className="grid grid-cols-4 gap-3 mb-5">
          <div className="bg-card border rounded-lg px-4 py-3">
            <div className="text-2xl font-semibold text-primary">{gap?.gap ?? '—'}</div>
            <div className="text-xs text-tertiary">Missing eBay listings</div>
          </div>
          <div className="bg-card border rounded-lg px-4 py-3">
            <div className="text-2xl font-semibold text-success-strong">{readyCount}</div>
            <div className="text-xs text-tertiary">With photos and text</div>
          </div>
          <div className="bg-card border rounded-lg px-4 py-3">
            <div className="text-2xl font-semibold text-warning-strong">{partialCount}</div>
            <div className="text-xs text-tertiary">Partial content</div>
          </div>
          <div className="bg-card border rounded-lg px-4 py-3">
            <div className="text-2xl font-semibold text-info-strong">{progress?.scheduled.pending ?? '—'}</div>
            <div className="text-xs text-tertiary">Scheduled (pending)</div>
          </div>
        </div>

        {/* Type breakdown */}
        {Object.keys(byType).length > 0 && (
          <div className="flex gap-2 flex-wrap mb-5">
            {Object.entries(byType).sort((a,b) => b[1]-a[1]).map(([t, n]) => (
              <span key={t} className="px-3 py-1 bg-card border rounded-full text-xs text-secondary">
                {TYPE_LABELS[t] ?? t}: <strong>{n}</strong>
              </span>
            ))}
          </div>
        )}

        {/* Schedule controls */}
        {(gap?.gap ?? 0) > 0 && (
          <div className="bg-card border rounded-lg p-4 mb-5">
            <h3 className="font-medium text-primary mb-3 flex items-center gap-2">
              <Calendar className="w-4 h-4" /> Plan the sending to eBay
            </h3>
            <div className="flex gap-4 items-end flex-wrap">
              <div>
                <label className="text-xs text-tertiary block mb-1">Daily limit</label>
                <Listbox
                  value={String(dailyLimit)}
                  onChange={v => setDailyLimit(Number(v))}
                  className="w-48"
                  ariaLabel="Daily limit"
                  options={[
                    { value: '25', label: '25/day — conservative' },
                    { value: '50', label: '50/day — recommended' },
                    { value: '100', label: '100/day — week 2+' },
                    { value: '200', label: '200/day — month 2+' },
                  ]}
                />
              </div>
              <div>
                <label className="text-xs text-tertiary block mb-1">Start date (optional)</label>
                <DateField
                  value={startDate}
                  onChange={setStartDate}
                  min={new Date().toISOString().slice(0, 10)}
                  className="w-40"
                  ariaLabel="Start date (optional)"
                />
              </div>
              <div className="flex gap-2">
                {selected.size > 0 && (
                  <button
                    onClick={() => void askPlan([...selected])}
                    disabled={busy}
                    className="flex items-center gap-2 px-4 py-2 bg-blue-600 text-white rounded text-sm font-medium hover:bg-blue-700"
                  >
                    <PackagePlus className="w-4 h-4" />
                    Plan {selected.size} selected…
                  </button>
                )}
                <button
                  onClick={() => void askPlan()}
                  disabled={busy}
                  className="flex items-center gap-2 px-4 py-2 bg-gray-900 text-white rounded text-sm font-medium hover:bg-gray-800"
                >
                  <PackagePlus className="w-4 h-4" />
                  Plan all {gap?.gap} products…
                </button>
              </div>
            </div>
            {scheduleMsg && (
              <div className={`mt-3 px-3 py-2 rounded text-sm ${scheduleMsg.ok ? 'bg-success-soft text-success-strong' : 'bg-danger-soft text-danger-strong'}`}>
                {scheduleMsg.text}
              </div>
            )}
            <p className="mt-3 text-xs text-tertiary">
              Only a product with a complete eBay draft (title, price, eBay category) can be planned. The next window shows which ones, before anything changes.
            </p>
          </div>
        )}

        {plan && (
          <Modal
            open
            onClose={() => { if (!busy) setPlan(null) }}
            title={planTitle(plan, marketLabel)}
            footer={<>
              <Button data-autofocus disabled={busy} onClick={() => setPlan(null)}>{plan.ready.length > 0 ? 'Cancel' : 'Close'}</Button>
              {plan.ready.length > 0 && <Button variant="primary" heldReason={busy ? 'Planning…' : null} onClick={() => void schedule()}>Plan {plan.ready.length}</Button>}
            </>}
          >
            <div className={styles.body}>
              {planLines(plan).map((line) => <p key={line}>{line}</p>)}
              {plan.notReady.length > 0 && (
                <ul className={styles.list}>
                  {plan.notReady.map((line) => <li key={line.id}><b>{line.sku}</b> {lineReason(line)}</li>)}
                </ul>
              )}
            </div>
          </Modal>
        )}

        {/* Product table */}
        <div className="bg-card border rounded-lg overflow-hidden">
          {products.length === 0 ? (
            <div className="py-16 text-center text-tertiary">
              {gap === null ? 'Loading…' : `No gap products for eBay ${marketplace}. All active products have eBay listings!`}
            </div>
          ) : (
            <table className="w-full text-sm">
              <thead className="bg-sunken border-b">
                <tr>
                  <th className="px-4 py-3 w-10">
                    <input
                      type="checkbox"
                      checked={selected.size === products.length && products.length > 0}
                      onChange={handleSelectAll}
                      className="rounded"
                    />
                  </th>
                  <th className="px-4 py-3 text-left font-medium text-secondary w-44">SKU</th>
                  <th className="px-4 py-3 text-left font-medium text-secondary">Name</th>
                  <th className="px-4 py-3 text-left font-medium text-secondary w-32">Type</th>
                  <th className="px-4 py-3 text-left font-medium text-secondary w-24">Variations</th>
                  <th className="px-4 py-3 text-left font-medium text-secondary w-20">Images</th>
                  <th className="px-4 py-3 text-left font-medium text-secondary w-24">Readiness</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-subtle">
                {products.map(p => (
                  <tr key={p.id} className={`hover:bg-sunken ${selected.has(p.id) ? 'bg-info-soft' : ''}`}>
                    <td className="px-4 py-2.5">
                      <input
                        type="checkbox"
                        checked={selected.has(p.id)}
                        onChange={e => {
                          const next = new Set(selected)
                          if (e.target.checked) next.add(p.id); else next.delete(p.id)
                          setSelected(next)
                        }}
                        className="rounded"
                      />
                    </td>
                    <td className="px-4 py-2.5 font-mono text-xs text-secondary truncate max-w-[11rem]">{p.sku}</td>
                    <td className="px-4 py-2.5 text-secondary">
                      <div className="text-xs line-clamp-2">{p.name}</div>
                      {p.variationTheme && <div className="text-tertiary text-xs">{p.variationTheme}</div>}
                    </td>
                    <td className="px-4 py-2.5 text-xs text-secondary">{TYPE_LABELS[p.productType ?? ''] ?? p.productType ?? '—'}</td>
                    <td className="px-4 py-2.5 text-xs text-secondary text-center">{p.variationCount || '—'}</td>
                    <td className="px-4 py-2.5">
                      {p.hasImages
                        ? <Image className="w-4 h-4 text-success-strong mx-auto" />
                        : <XCircle className="w-4 h-4 text-gray-300 mx-auto" />}
                    </td>
                    <td className="px-4 py-2.5">{readinessBadge(p)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>

        {/* Trust & Safety warning */}
        {(gap?.gap ?? 0) > 100 && (
          <div className="mt-4 bg-warning-soft border border-amber-200 rounded-lg p-4 text-sm text-warning-strong">
            <div className="flex gap-2 items-start">
              <AlertTriangle className="w-4 h-4 mt-0.5 flex-shrink-0" />
              <div>
                <strong>Trust & Safety:</strong> Don&apos;t create {gap!.gap} listings overnight.
                eBay flags new bulk listings from accounts. Use the 50/day default for weeks 1-2,
                increase to 100/day week 3+, and 200/day month 2+. Monitor for any holds at
                <em> Seller Hub → Performance → Seller Standards</em>.
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  )
}
