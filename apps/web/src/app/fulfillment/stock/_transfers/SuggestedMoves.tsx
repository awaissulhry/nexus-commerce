'use client'

/**
 * ISR v2 ST-7 — Suggested moves (board S06d), `?view=suggested`: balance stock between our own warehouses. The list is
 * the Overview's "Allocation gaps" (`GET /api/stock/insights` → allocationGaps): a product shows when one own warehouse
 * has 5 or fewer and another holds more than four times its low-stock alert; the suggestion fills the short side without
 * emptying the other. Amazon FBA and Shopify never appear: the server keeps own warehouses only, before its cap (SK-4a);
 * the page filters again.
 *
 *   Make a draft     opens New transfer with the route and the line filled in (S06a)
 *   Make N drafts    the ticked rows, ONE draft per route (from → to), one keyed POST per draft. A draft reserves nothing.
 *
 * The API reads at most 8 gaps: more than that waits for a full read (drawn "Coming later" with the reason).
 */
import { useMemo, useState } from 'react'
import { Plus } from 'lucide-react'
import { Banner, SummaryTable, Thumbnail, useNarrow } from '@/design-system/components'
import { GridCard, GridLoadingOverlay, GridNoRowsOverlay } from '@/design-system/grid'
import { Button, Checkbox, Input } from '@/design-system/primitives'
import Link from '@/lib/workspaces/Link'
import { comingLater } from '../../_lib/heldWords'
import { clockWords } from '../../_lib/whenWords'
import { ReadError } from '../../_ui/ReadError'
import { afterWords, routesOf, routesWords, type Suggestion } from './transferModel'
import s from './transfers.module.css'

/** The server's most (ALLOC_LIMIT in stock.routes.ts /stock/insights). */
export const GAPS_LIMIT = 8

export function SuggestedMoves({ rows, readFailed, updatedAt, onRetry, reading, heldReason, busy, onDraft, onDrafts, replenishHref }: {
  rows: Suggestion[] | null
  readFailed: boolean
  updatedAt: number | null
  onRetry: () => void
  reading: boolean
  heldReason: string | null
  busy: boolean
  onDraft: (s: Suggestion, units: number) => void
  onDrafts: (rows: Suggestion[], unitsOf: (s: Suggestion) => number) => void
  replenishHref: string
}) {
  const narrow = useNarrow()
  const [ticked, setTicked] = useState<ReadonlySet<string>>(new Set())
  const [typed, setTyped] = useState<Record<string, string>>({})
  const unitsOf = (x: Suggestion) => {
    const v = Number(typed[x.id] ?? x.units)
    return Number.isInteger(v) && v > 0 ? Math.min(v, x.from.onHand) : 0
  }
  const tickedRows = useMemo(() => (rows ?? []).filter((r) => ticked.has(r.id)), [rows, ticked])
  const routes = routesOf(tickedRows, unitsOf)

  const toolbar = (
    <div className={s.filterRow} style={{ justifyContent: 'space-between', paddingTop: 'var(--nds-space-10)' }}>
      <span className={s.headerEnd}>
        {ticked.size > 0 ? <b>{ticked.size} ticked</b> : <b>{rows?.length ?? '—'} suggestions</b>}
        <span className={s.sub}>{routesWords(routes)}</span>
      </span>
      <span className={s.headerEnd}>
        {ticked.size > 0 && <Button size="sm" variant="quiet" onClick={() => setTicked(new Set())}>Clear</Button>}
        <Button
          size="sm"
          variant="primary"
          heldReason={heldReason ?? (busy ? 'Making drafts…' : routes.length ? null : 'Tick the rows to move first.')}
          onClick={() => { onDrafts(tickedRows, unitsOf); setTicked(new Set()) }}
        >
          <Plus size={14} aria-hidden /> Make {routes.length || ''} {routes.length === 1 ? 'draft' : 'drafts'}
        </Button>
      </span>
    </div>
  )
  const footer = (
    <div className={s.footerRow}>
      <span className={s.sub}>{rows ? `${rows.length} ${rows.length === 1 ? 'suggestion' : 'suggestions'}` : '—'} · read {updatedAt ? clockWords(updatedAt) : '—'} · same list as Overview › Allocation gaps</span>
    </div>
  )

  let body
  if (readFailed && !rows) {
    body = <div className={s.emptyCentre}><ReadError thing="the suggested moves" error="The suggestions read did not answer. Check the connection, then try again." shown={false} onRetry={onRetry} reading={reading} /></div>
  } else if (!rows) {
    body = <GridLoadingOverlay rows={5} />
  } else if (rows.length === 0) {
    body = <div className={s.emptyCentre}><GridNoRowsOverlay title="Nothing to balance" message="No own warehouse is short while another has plenty. Reorder points live in Replenishment › Rules." /></div>
  } else {
    body = (
      <SummaryTable
        label="Suggested moves"
        density="roomy"
        stackOnPhone
        columns={['Tick', 'Product', 'Plenty at', 'Short at', 'Units', 'After the move', 'Make a draft']}
        align={['left', 'left', 'left', 'left', 'right', 'left', 'right']}
        widths={['5%', '24%', '14%', '14%', '9%', '22%', '12%']}
        rows={rows.map((x) => {
          const q = unitsOf(x)
          return {
            id: x.id,
            cells: [
              <Checkbox key="c" aria-label={`Tick ${x.sku}`} checked={ticked.has(x.id)} onChange={(e) => setTicked((t) => { const next = new Set(t); if (e.target.checked) next.add(x.id); else next.delete(x.id); return next })} />,
              <span key="p" className={s.lineProduct}>
                <Thumbnail src={x.thumbnailUrl} alt={x.sku} />
                <span className={s.lineText}><span>{x.title}</span><span className={s.sku}>{x.sku}</span></span>
              </span>,
              <span key="f"><b>{x.from.code}</b> · {x.from.onHand} on hand</span>,
              <span key="t"><b>{x.to.code}</b> · <span className={x.to.onHand === 0 ? s.slow : undefined}>{x.to.onHand} on hand</span></span>,
              <Input key="u" size="sm" touch={narrow} inputMode="numeric" aria-label={`Units of ${x.sku} to move`} value={typed[x.id] ?? String(x.units)} onChange={(e) => setTyped((t) => ({ ...t, [x.id]: e.target.value }))} style={{ width: 64 }} />,
              <span key="a" className={s.sub} style={{ whiteSpace: 'normal' }}>{afterWords(x, q)}</span>,
              <Button key="d" size="sm" touch={narrow} heldReason={heldReason ?? (q > 0 ? null : 'Type the units to move.')} onClick={() => onDraft(x, q)}>Make a draft</Button>,
            ],
          }
        })}
      />
    )
  }

  return (
    <div className={s.page}>
      <div className={s.above}>
        <p className={s.note}>
          A product shows here when one own warehouse has 5 or fewer and another holds more than four times its low-stock alert. The suggestion fills the short side without emptying the other. Amazon FBA and Shopify never appear: they cannot send or take a transfer. Reorder points live in <Link href={replenishHref}>Replenishment › Rules</Link>.
        </p>
        {rows && rows.length >= GAPS_LIMIT && (
          <Banner tone="info" title={comingLater(`more than ${GAPS_LIMIT} suggestions at once: the server reads the first ${GAPS_LIMIT}; make these, then read again`)} />
        )}
      </div>
      <div className={s.sheet}>
        <GridCard toolbar={toolbar} footer={footer}>{body}</GridCard>
      </div>
      <p className={s.foot}>A draft reserves nothing. Mark it ready in Transfers to reserve the units at the source.</p>
    </div>
  )
}
