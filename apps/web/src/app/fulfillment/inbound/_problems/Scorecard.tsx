'use client'

/**
 * ISR v2 IN-14 — the supplier scorecard above the Problems grid (board I49): folds away, the fold kept per person.
 *
 *   ▸ Supplier scorecard · last 90 days      From received shipments   [30 d | 90 d | 12 m]  What to order from each supplier · All suppliers
 *     Supplier · Shipments · Lead time · On time · Defect rate · Spend · Open problems · Fill rate
 *
 * One row per supplier the page's problems name, from ONE read of GET /fulfillment/suppliers/scorecards?period= (IB-8);
 * a supplier that list does not hold (not active, or an older API) is read alone from …/suppliers/:id/scorecard.
 * Fill rate is not sent by the server yet (BE-in-6): drawn "Coming later", never a made-up number.
 */
import { useEffect, useMemo, useState, type SyntheticEvent } from 'react'
import { Banner, Disclosure, SummaryTable } from '@/design-system/components'
import { Button, SegmentedControl, Skeleton, Tag } from '@/design-system/primitives'
import { getBackendUrl } from '@/lib/backend-url'
import Link from '@/lib/workspaces/Link'
import { withLock } from '../../../_shared/hidden/Hidden'
import { readErrorOf } from '../_arrivals/arrivalsExtras'
import {
  FILL_RATE_LATER, SCORE_WINDOWS, scoreWindowOf, scorecardRow, scorecardsOf,
  type ScoreWindow, type ScorecardAnswer,
} from './reportModel'
import s from './problems.module.css'

const FOLD_KEY = 'inbound.problems.scorecard.open'
const WINDOW_KEY = 'inbound.problems.scorecard.window'
const COLUMNS = ['Supplier', 'Shipments', 'Lead time', 'On time', 'Defect rate', 'Spend', 'Open problems', 'Fill rate'] as const
const ALIGN = [undefined, 'right', 'right', 'right', 'right', 'right', 'right', 'right'] as const
const WIDTHS = ['22%', '10%', '11%', '9%', '10%', '14%', '11%', '13%'] as const
const BY_SUPPLIER = '/fulfillment/replenishment/suppliers'
const ALL_SUPPLIERS = '/fulfillment/replenishment/suppliers?view=all'

export interface ScorecardSupplier { id: string; name: string; open: number }

export function Scorecard({ suppliers, version }: { suppliers: readonly ScorecardSupplier[] | null; version: number }) {
  const [open, setOpen] = useState(true)
  const [win, setWin] = useState<ScoreWindow>('90')
  useEffect(() => {
    try {
      setOpen(window.localStorage.getItem(FOLD_KEY) !== 'closed')
      setWin(scoreWindowOf(window.localStorage.getItem(WINDOW_KEY)))
    } catch { /* private mode */ }
  }, [])
  const onToggle = (e: SyntheticEvent<HTMLDetailsElement>) => {
    const next = e.currentTarget.open
    setOpen(next)
    try { window.localStorage.setItem(FOLD_KEY, next ? 'open' : 'closed') } catch { /* private mode */ }
  }
  const pickWindow = (v: string) => {
    const w = scoreWindowOf(v)
    setWin(w)
    try { window.localStorage.setItem(WINDOW_KEY, w) } catch { /* private mode */ }
  }

  // ── Reads: the list form once; a supplier missing from it is read alone ──
  const ids = useMemo(() => (suppliers ?? []).map((x) => x.id).join(','), [suppliers])
  const [answers, setAnswers] = useState<Map<string, ScorecardAnswer> | null>(null)
  const [failed, setFailed] = useState<string | null>(null)
  const [tries, setTries] = useState(0)
  useEffect(() => {
    if (!open || !ids) return
    let live = true
    setFailed(null)
    const one = async (id: string) => {
      const res = await fetch(`${getBackendUrl()}/api/fulfillment/suppliers/${encodeURIComponent(id)}/scorecard?windowDays=${win}`, { cache: 'no-store' })
      if (!res.ok) throw new Error(`HTTP ${res.status}`)
      return [id, (await res.json()) as ScorecardAnswer] as const
    }
    void (async () => {
      const res = await fetch(`${getBackendUrl()}/api/fulfillment/suppliers/scorecards?period=${win}`, { cache: 'no-store' })
      if (!res.ok && res.status !== 404) throw new Error(`HTTP ${res.status}`)
      const listed = new Map(res.ok ? scorecardsOf(await res.json()).map((a) => [a.supplierId, a] as const) : [])
      const rest = await Promise.all(ids.split(',').filter((id) => !listed.has(id)).map(one))
      return [...listed, ...rest] as Array<readonly [string, ScorecardAnswer]>
    })().then(
      (pairs) => { if (live) setAnswers(new Map(pairs)) },
      (e: unknown) => { if (live) setFailed(readErrorOf(e instanceof Error ? e.message : null)?.words ?? 'Nexus did not answer.') },
    )
    return () => { live = false }
  }, [open, ids, win, version, tries])

  const words = SCORE_WINDOWS.find((w) => w.value === win)!.words
  const rows = (suppliers ?? []).flatMap((sup) => {
    const a = answers?.get(sup.id)
    if (!a) return []
    const r = scorecardRow(a, sup.open)
    return [{
      id: r.id,
      cells: [
        <b key="n">{r.supplier}</b>,
        r.shipments,
        <span key="l" className={s.money}>{r.lead}{r.leadSub && <span className="nds-summary-sub">{r.leadSub}</span>}</span>,
        r.onTime,
        r.defect,
        <span key="m" className={s.money}>{withLock(r.spend)}{r.spendSub && <span className="nds-summary-sub">{r.spendSub}</span>}</span>,
        String(r.open),
        r.fill === null
          ? <span key="f" title={FILL_RATE_LATER}><Tag tone="neutral">Coming later</Tag></span>
          : <span key="f" className={s.money}>{r.fill}{r.fillSub && <span className="nds-summary-sub">{r.fillSub}</span>}</span>,
      ],
    }]
  })

  return (
    <Disclosure className={s.scorecard} open={open} onToggle={onToggle} summary={<span className={s.scoreTitle}>Supplier scorecard · {words}</span>}>
      <div className={s.scoreBar}>
        <span className={s.muted}>From received shipments · the same source as Replenishment&apos;s supplier view</span>
        <span className={s.scoreTools}>
          <SegmentedControl ariaLabel="Scorecard period" size="sm" value={win} options={SCORE_WINDOWS.map((w) => ({ value: w.value, label: w.label }))} onChange={pickWindow} />
          <Link href={BY_SUPPLIER}>What to order from each supplier</Link>
          <Link href={ALL_SUPPLIERS}>All suppliers</Link>
        </span>
      </div>
      {failed ? (
        <Banner tone="warning" title="The scorecard could not be read" action={<Button size="sm" variant="secondary" onClick={() => setTries((n) => n + 1)}>Try again</Button>}>
          {failed} The problems below are not affected.
        </Banner>
      ) : suppliers && suppliers.length === 0 ? (
        <p className={s.muted}>No supplier has a problem here yet.</p>
      ) : !answers || suppliers === null ? (
        <div className={s.dialog} aria-busy="true"><Skeleton height={14} /><Skeleton height={14} /><Skeleton height={14} /></div>
      ) : (
        <SummaryTable label={`Supplier scorecard, ${words}`} columns={COLUMNS} rows={rows} align={ALIGN} widths={WIDTHS} stackOnPhone />
      )}
      {answers && [...answers.values()].some((a) => a.fillRate === undefined) && (
        <p className={s.muted}>Fill rate: {FILL_RATE_LATER.replace(/^Coming later: /, 'coming later — ')}</p>
      )}
    </Disclosure>
  )
}
