'use client'

/**
 * FBA v3 X09 (ISR v2 Lane R) — the supply status on Replenishment › Suggestions, drawn with the DS supply parts and read
 * with lane F's hook (never a copy):
 *
 *   useSuggestionsSupply   puts each row's supply status on the row (GET /api/fulfillment/supply?ids=…, ≤ 200 a read; read
 *                          again with the page's own list read and on `supply.status_changed`), so the bar, the filter,
 *                          the sort, the presets and the cells all say the same level
 *   SuggestionSupplyCell   the "Supply status" column: level + cover; line 2 = what the OTHER pages do about the SKU, a
 *                          link there. A family shows the size that sets its level ("worst M")
 *   SuggestionLevelPill    the phone card's word
 *   SuggestionsLadder      the bar: Out · Critical · Low · OK · Over of the list; a part = the filter
 *
 * While a status is not read (or not judged) the row keeps the level its suggestion gives, and says so in line 2.
 * Read only: nothing here writes, and never an Amazon FBA quantity.
 */
import { useMemo, useSyncExternalStore, type ReactNode } from 'react'
import type { SupplyLevel } from '@nexus/shared/supply-status'
import { SupplyCell, SupplyLadderBar, SupplyLevelPill, type SupplyLinkComponent } from '@/design-system/viz/supply'
import Link from '@/lib/workspaces/Link'
import { NEUTRAL, sizeName, type SupplyRow } from '../../_area/supply/stockSupplyModel'
import { useStockSupply } from '../../_area/supply/useStockSupply'
import type { DisplayRow, SuggestionRow } from './suggestionsModel'
import { cellStatus, ladderCounts, levelOf } from './supplyModel'
import s from './suggestions.module.css'

const LINK = Link as unknown as SupplyLinkComponent
const NO_NAVIGATE = () => {}

const supplyRow = (r: Pick<SuggestionRow, 'productId' | 'sku'>): SupplyRow =>
  ({ id: r.productId, kind: 'single', productId: r.productId, sku: r.sku, sizes: 0, shared: null, tags: [] })

/** The rows with their supply status. `read` = the rows the page can show (the others keep no status). */
export function useSuggestionsSupply(rows: readonly SuggestionRow[], o: { everyRow: boolean; enabled: boolean; stamp: number | null }): SuggestionRow[] {
  const asked = useMemo(() => rows.filter(r => o.everyRow || r.needsReorder || r.dismissed).map(supplyRow), [rows, o.everyRow])
  const { store } = useStockSupply({ rows: asked, query: '', navigate: NO_NAVIGATE, enabled: o.enabled && asked.length > 0, stamp: o.stamp, counts: false })
  const version = useSyncExternalStore(store.subscribe, store.version, store.version)
  return useMemo(() => rows.map(r => {
    const view = store.view(supplyRow(r))
    if (view.kind === 'status') return { ...r, supply: view.status, supplyNote: null }
    return { ...r, supply: null, supplyNote: view.kind === 'loading' ? 'Reading…' : view.word === NEUTRAL.notRead.word ? 'status not read' : 'status not judged yet' }
    // `version` is a dependency on purpose: a new read gives new rows.
  }), [rows, store, version]) // eslint-disable-line react-hooks/exhaustive-deps
}

const ownCover = (r: SuggestionRow) => (r.currentStock <= 0 ? '0 to sell' : r.daysOfStockLeft == null ? `${r.currentStock} u · no sales` : `${r.daysOfStockLeft} d`)

export function SuggestionSupplyCell({ data }: { data: DisplayRow | undefined }) {
  if (!data) return null
  const family = data.kind === 'family' ? data.family : null
  const r = data.kind === 'family' ? data.family.worst : data.row
  if (!r) return null
  const cover = family ? `worst ${sizeName(r.sku, family.sku)}` : undefined
  const status = cellStatus(r)
  if (status) return <SupplyCell compact status={status} cover={cover} linkAs={LINK} />
  return (
    <div className={s.cellStack}>
      <span className={s.supplyLine}>
        <SupplyLevelPill level={levelOf(r)} title="From this suggestion: the supply status is not here yet" />
        <span className={s.supplyCover}>{cover ?? ownCover(r)}</span>
      </span>
      <span className={s.cellSub}>{r.supplyNote ?? '—'}</span>
    </div>
  )
}

/** The phone card's word: the same level as the grid's. */
export function SuggestionLevelPill({ data }: { data: DisplayRow }) {
  const level = data.kind === 'family' ? data.family.level : levelOf(data.row)
  const rule = data.kind === 'family' ? data.family.worst?.supply?.rule : data.row.supply?.rule
  return <SupplyLevelPill level={level} title={rule} />
}

export interface SuggestionsLadderProps {
  /** The rows every other filter leaves; null while not read. */
  rows: readonly SuggestionRow[] | null
  selected: readonly SupplyLevel[]
  onSelect: (level: SupplyLevel | null) => void
  failed: boolean
  /** What the rows are: "to decide", or "with too much stock". */
  words?: ReactNode
}

/** "Supply status 47 to decide · 12 out or critical · 9 also low at Amazon" and the five parts. */
export function SuggestionsLadder({ rows, selected, onSelect, failed, words = 'to decide' }: SuggestionsLadderProps) {
  const c = rows ? ladderCounts(rows) : null
  const summary = c && rows ? (
    <>
      <b>{rows.length.toLocaleString('en-GB')}</b> {words}
      {c.atRisk > 0 && <> · <span className="is-late">{c.atRisk.toLocaleString('en-GB')} out or critical</span></>}
      {c.lowAtAmazon > 0 && <> · {c.lowAtAmazon.toLocaleString('en-GB')} also low at Amazon</>}
    </>
  ) : failed ? 'Not read' : 'Reading…'
  return (
    <SupplyLadderBar counts={c?.levels ?? {}} summary={summary} selected={selected} onSelect={onSelect} size="sm"
      status={c ? 'ready' : failed ? 'failed' : 'loading'} />
  )
}
