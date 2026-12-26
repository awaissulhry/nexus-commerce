'use client'

/**
 * ER3.2 (delta 6) — the Suggestions queue on H10 idioms: kind chips with
 * counts, per-row Why (real reasoning), ✓ Apply, ✕ menu (Dismiss · Snooze 7d ·
 * 30d · Stop for this target), campaign deep links, bulk "Apply N changes".
 * Dismiss may re-suggest next run — stated, not hidden. Snooze/stop ride the
 * decide endpoint's snoozeDays.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import Link from '@/lib/workspaces/Link'
import { ChevronDown, X } from 'lucide-react'
import { AdsDataGrid, type GridColumn } from '../../../campaigns/_grid/AdsDataGrid'
import { getEbayAds, postEbayAds } from '../../_lib'
import { money } from '../../../campaigns/_grid/format'
import { kindLabel, type WhyReasoning } from '../_lib/rules'
import { WhyModal } from '../modals/WhyModal'
import { Button, FilterChip, Pill } from '@/design-system/primitives'
import { changedSaid, ebayShown } from '../../../_shared/shown'
import { afterAnswer, keeper, linesNow, type How, type Newer } from '../../../_shared/waitingList'

export interface SuggestionRow {
  /** The row as the server sent it (_shared/waitingList.ts). */
  read?: object
  id: string; kind: string; status: string; ruleId: string | null
  /** What it is about, in one word: it goes back with a yes. */
  stamp?: string
  entityRef: { campaignId?: string; campaignName?: string; listingId?: string; keywordText?: string; marketplace?: string }
  proposedAction: { from?: unknown; to?: unknown }
  reasoning?: WhyReasoning | null
  // ER4 E3 — honest weekly extrapolation from the entity's own window facts
  estimatedImpact?: { feesDeltaCentsPerWeek?: number; salesAtRiskCentsPerWeek?: number; assumption: string } | null
  createdAt: string
}

function DecideMenu({ row, busy, onDecide }: { row: SuggestionRow; busy: boolean; onDecide: (ids: string[], decision: 'approve' | 'reject', snoozeDays?: number, label?: string) => void }) {
  const [open, setOpen] = useState(false)
  // fixed-position: the grid scroller clips absolute menus on the last row
  const [pos, setPos] = useState<{ top: number; left: number } | null>(null)
  const ref = useRef<HTMLSpanElement>(null)
  useEffect(() => {
    if (!open) return
    const close = (e: MouseEvent) => { if (!ref.current?.contains(e.target as Node)) setOpen(false) }
    document.addEventListener('mousedown', close)
    return () => document.removeEventListener('mousedown', close)
  }, [open])
  const toggle = () => {
    if (!open) {
      const r = ref.current?.getBoundingClientRect()
      if (r) setPos({ top: r.bottom + 4, left: Math.max(8, r.right - 168) })
    }
    setOpen((o) => !o)
  }
  const pick = (snoozeDays: number | undefined, label: string) => { setOpen(false); onDecide([row.id], 'reject', snoozeDays, label) }
  return (
    <span className="eb-rule-menu" ref={ref}>
      <Button size="sm" disabled={busy} aria-label="Dismiss options" onClick={toggle}><X size={12} aria-hidden /> <ChevronDown size={11} aria-hidden /></Button>
      {open && pos && (
        <span className="h10-statusmenu eb-statusfix" style={{ position: 'fixed', top: pos.top, left: pos.left }}>
          <button type="button" title="May re-suggest on the next evaluation if conditions still hold" onClick={() => pick(undefined, 'dismissed (may re-suggest)')}>Dismiss</button>
          <button type="button" onClick={() => pick(7, 'snoozed 7d')}>Snooze 7 days</button>
          <button type="button" onClick={() => pick(30, 'snoozed 30d')}>Snooze 30 days</button>
          <button type="button" className="danger" title="This kind of change for this exact target won't be suggested again" onClick={() => pick(3650, 'stopped for this target')}>Stop for this target</button>
        </span>
      )}
    </span>
  )
}

/** The same question; its rule wrote the value of now down earlier. */
const HOW: How<SuggestionRow> = {
  same: (r, n) => n.stamp === r.stamp && String(n.proposedAction.to) === String(r.proposedAction.to), take: (r, n) => ({ ...r, stamp: n.stamp, proposedAction: { ...r.proposedAction, from: n.proposedAction.from, to: n.proposedAction.to } }),
}
const kept = keeper<SuggestionRow>()
export function SuggestionsTab({ busy, act, bump, highlightId }: { busy: boolean; act: (fn: () => Promise<unknown>, done?: string) => Promise<void>; bump: number; highlightId?: string | null }) {
  const [read, setRows] = useState<SuggestionRow[]>([])
  const [ruleNames, setRuleNames] = useState<Map<string, string>>(new Map())
  const [kind, setKind] = useState<string>('all')
  const [selected, setSelected] = useState<Set<string>>(new Set())
  const [why, setWhy] = useState<SuggestionRow | null>(null)
  const [loaded, setLoaded] = useState(false)
  /** The value of now from an answer: the question keeps the one its rule wrote down. */
  const [newer, setNewer] = useState<Newer<SuggestionRow>>(kept.now)
  const rows = useMemo(() => linesNow(read.map((r) => ({ ...r, read: r })), newer, HOW), [read, newer])

  const reload = useCallback(async () => {
    const [p, r] = await Promise.all([
      getEbayAds<{ proposals: SuggestionRow[] }>('/automation/proposals?status=PENDING'),
      getEbayAds<{ rules: Array<{ id: string; name: string }> }>('/automation/rules'),
    ])
    setRows(p.proposals); setRuleNames(new Map(r.rules.map((x) => [x.id, x.name])))
  }, [])
  useEffect(() => { reload().catch(() => {}).finally(() => setLoaded(true)) }, [reload, bump])
  // ER3.5 — digest deep link: scroll the highlighted suggestion into view
  useEffect(() => {
    if (!highlightId || !loaded) return
    const el = document.querySelector('.eb-hl-row')
    if (el) el.scrollIntoView({ block: 'center', behavior: 'smooth' })
  }, [highlightId, loaded, rows])
  const highlightMissing = !!highlightId && loaded && !rows.some((r) => r.id === highlightId)

  const kinds = useMemo(() => {
    const m = new Map<string, number>()
    for (const r of rows) m.set(r.kind, (m.get(r.kind) ?? 0) + 1)
    return [...m.entries()].sort((a, b) => b[1] - a[1])
  }, [rows])
  const visible = useMemo(() => (kind === 'all' ? rows : rows.filter((r) => r.kind === kind)), [rows, kind])

  const decide = useCallback((ids: string[], decision: 'approve' | 'reject', snoozeDays?: number, label?: string) => {
    void act(async () => {
      // A yes says what stood on the page: a rate or a bid that moved since is not overwritten (services/marketing/ebay-ads-automation.service.ts).
      const shown = Object.fromEntries(rows.flatMap((r) => (ids.includes(r.id) ? [[r.id, ebayShown(r)]] : [])))
      const said = (await postEbayAds<{ results?: Array<{ id: string; ok: boolean; detail: string; changed?: { now: string; next: string; stamp?: string } }> }>('/automation/proposals/decide', { ids, decision, ...(snoozeDays ? { snoozeDays } : {}), ...(decision === 'approve' ? { shown } : {}) })).results ?? []
      setSelected(new Set())
      const now = afterAnswer(rows.filter((r) => ids.includes(r.id)), (r) => { const c = said.find((x) => x.id === r.id)?.changed; return c ? { ...r, stamp: c.stamp ?? r.stamp, proposedAction: { ...r.proposedAction, from: c.now, to: c.next } } : null }), bad = said.filter((r) => !r.ok)
      if (now.moved.length) setNewer(kept.add(now.newer))
      if (bad.length) await reload().catch(() => {})
      if (bad.length) throw new Error([ids.length > 1 ? `${ids.length - bad.length} of ${ids.length} went.` : '', now.moved.length && ids.length > 1 ? `${changedSaid(now.moved.length, ids.length)}: the new values stand in the list.` : '', bad.find((r) => !r.changed || ids.length === 1)?.detail ?? ''].filter(Boolean).join(' '))
    }, label ?? (decision === 'approve' ? `applied ${ids.length} change${ids.length === 1 ? '' : 's'}` : 'dismissed'))
  }, [act, rows, reload])

  const columns: GridColumn<SuggestionRow>[] = useMemo(() => [
    { key: 'kind', label: 'Suggestion', metric: false, sortValue: (p) => p.kind, render: (p) => <Pill tone="success">{kindLabel(p.kind)}</Pill> },
    { key: 'change', label: 'Change', metric: false, sortable: false, render: (p) => <span>{String(p.proposedAction.from ?? '')} → <b>{String(p.proposedAction.to ?? '')}</b></span> },
    { key: 'rule', label: 'Rule', metric: false, sortValue: (p) => (p.ruleId ? ruleNames.get(p.ruleId) ?? '' : ''), render: (p) => <span className="eb-be-hint">{p.ruleId ? ruleNames.get(p.ruleId) ?? '—' : 'guard'}</span> },
    { key: 'guard', label: 'Guardrail', metric: false, sortable: false, render: (p) => p.reasoning?.clampNote ? <Pill tone="warning">{p.reasoning.clampNote}</Pill> : <Pill tone="success">within break-even</Pill> },
    {
      key: 'impact', label: 'Est. / wk', metric: false, sortValue: (p) => p.estimatedImpact?.feesDeltaCentsPerWeek ?? 0,
      tip: 'Linear extrapolation of the entity\'s own window facts — hover a value for the exact assumption. Blank = no defensible model for this kind.',
      render: (p) => {
        const ei = p.estimatedImpact
        if (!ei) return <span className="eb-dim">—</span>
        return (
          <span className="eb-impact" title={ei.assumption}>
            {ei.feesDeltaCentsPerWeek != null && (
              <span className={ei.feesDeltaCentsPerWeek <= 0 ? 'good' : 'bad'}>
                {ei.feesDeltaCentsPerWeek <= 0 ? '−' : '+'}{money(Math.abs(ei.feesDeltaCentsPerWeek))} fees
              </span>
            )}
            {ei.salesAtRiskCentsPerWeek != null && ei.salesAtRiskCentsPerWeek > 0 && (
              <span className="risk">{money(ei.salesAtRiskCentsPerWeek)} sales at risk</span>
            )}
          </span>
        )
      },
    },
    { key: 'why', label: 'Why', metric: false, sortable: false, render: (p) => <Button variant="link" onClick={() => setWhy(p)}>Why…</Button> },
    { key: 'age', label: 'Proposed', metric: false, sortValue: (p) => p.createdAt, render: (p) => new Date(p.createdAt).toLocaleDateString('en-GB') },
    {
      key: 'decide', label: '', metric: false, sortable: false, render: (p) => (
        <span className="eb-decide-cell">
          <Button variant="primary" size="sm" disabled={busy} title="Apply through the guarded write layer" onClick={() => decide([p.id], 'approve')}>✓ Apply</Button>
          <DecideMenu row={p} busy={busy} onDecide={decide} />
        </span>
      ),
    },
  ], [busy, decide, ruleNames])

  return (
    <>
      {highlightMissing && (
        <p className="eb-be-hint" role="status" style={{ margin: '0 0 8px' }}>
          The suggestion from your digest was already decided — see the <b>Applied</b> tab or the Change Log.
        </p>
      )}
      {/* `role="group"`, not `tablist`: these facets filter the grid below rather than swapping
          tabpanels, which is what the DS `FilterChip`'s `aria-pressed` says. The counts move out
          of the label into the chip's own count slot. */}
      <div className="eb-kind-chips" role="group" aria-label="Suggestion kinds">
        <FilterChip pressed={kind === 'all'} count={rows.length} onClick={() => setKind('all')}>All</FilterChip>
        {kinds.map(([k, n]) => (
          <FilterChip key={k} pressed={kind === k} count={n} onClick={() => setKind(k)}>{kindLabel(k)}</FilterChip>
        ))}
      </div>
      <AdsDataGrid<SuggestionRow>
        rows={visible}
        rowId={(p) => p.id}
        noun="Suggestion"
        firstColLabel="Target"
        renderFirst={(p) => (
          <div className="nmw">
            {p.entityRef.campaignId
              ? <Link className="t nds-btn link" href={`/marketing/ads/ebay/campaigns/${p.entityRef.campaignId}`} title={p.entityRef.campaignName}>{p.entityRef.campaignName ?? '—'}</Link>
              : <span className="t" title={p.entityRef.campaignName}>{p.entityRef.campaignName ?? '—'}</span>}
            <span className="mk">{p.entityRef.listingId ?? p.entityRef.keywordText ?? ''}</span>
          </div>
        )}
        firstSortValue={(p) => p.entityRef.campaignName ?? ''}
        columns={columns}
        selected={selected}
        onSelectedChange={setSelected}
        selectionActions={(ids, clear) => (
          <span className="h10-bulkrow">
            <Button variant="ghost" disabled={busy} onClick={() => { decide(ids, 'approve'); clear() }}>Apply {ids.length} change{ids.length === 1 ? '' : 's'}</Button>
            <Button variant="ghost" disabled={busy} onClick={() => { decide(ids, 'reject', undefined, `dismissed ${ids.length}`); clear() }}>Dismiss {ids.length}</Button>
          </span>
        )}
        storageKey="h10-ebay-suggestions-cols"
        rowClassName={(p2) => (highlightId && p2.id === highlightId ? 'eb-hl-row' : undefined)}
        emptyLabel="Nothing awaiting review — suggestions appear after the daily evaluation (or Evaluate now)."
      />
      <WhyModal open={why != null} onClose={() => setWhy(null)}
        title={why ? `${kindLabel(why.kind)} — ${why.entityRef.campaignName ?? ''} ${why.entityRef.listingId ?? why.entityRef.keywordText ?? ''}` : ''}
        reasoning={why?.reasoning ?? null}
        ruleName={why?.ruleId ? ruleNames.get(why.ruleId) ?? null : 'engine guard'}
        campaignId={why?.entityRef.campaignId}
        estimatedImpact={why?.estimatedImpact} />
    </>
  )
}
