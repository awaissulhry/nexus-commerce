'use client'

/**
 * FBA v3 FW-6 — what X05 adds to Stock › Overview (S01), drawn with the DS supply parts (`@/design-system/viz/supply`):
 *
 *   supplyStatusColumn(base, store)   the Status column becomes "Supply status": the SupplyCell (compact), its one link
 *                                     to the page that acts; a family shows its worst size ("worst M", "2 of 5 sizes out")
 *   SupplyPhonePill                   the phone card's level word (board S01P keeps its pill; X05 makes it the ladder's)
 *   StockSupplyLadder                 "Supply status" bar: Out · Critical · Low · OK · Over; a part = the Status filter
 *   SupplyDeskChip / supplyDeskItem   "Supply desk N" in Needs a look: opens Replenishment › Supply desk (X19)
 *
 * Keyboard (board X01): the cell is ONE Tab stop (its link); the grid hands the keys to it while it has the focus. The
 * ladder is one Tab stop, ← → move, Enter toggles, Esc clears. Read only: nothing here changes a quantity.
 */
import { memo, useSyncExternalStore } from 'react'
import { Radar } from 'lucide-react'
import type { SupplyStatus } from '@nexus/shared/supply-status'
import { rendererOwnsKeyboard, type ColDef, type ICellRendererParams } from '@/design-system/grid'
import { Button, Tag } from '@/design-system/primitives'
import { SUPPLY_LABELS, SupplyCell, SupplyLadderBar, SupplyLevelPill, supplyLevelWord, type SupplyLinkComponent } from '@/design-system/viz/supply'
import type { StageBarLinkComponent } from '@/design-system/charts/stage-bar'
import Link from '@/lib/workspaces/Link'
import { ladderSummary, type SupplyFilter, type SupplyListAnswer, type SupplyRow } from './stockSupplyModel'
import type { SupplyStore } from './useStockSupply'

const LINK = Link as unknown as SupplyLinkComponent

function useStoreView(store: SupplyStore, row: SupplyRow) {
  useSyncExternalStore(store.subscribe, store.version, store.version)
  return store.view(row)
}

/**
 * The cell itself (the grid's and any list's). `coverOf` gives line 1's words when the page says less than the whole
 * cover (Outbound › FBA SKUs, X11: own cover only, Amazon's is in its Cover column).
 */
export function SupplyStatusCell({ store, row, coverOf }: { store: SupplyStore; row: SupplyRow; coverOf?: (status: SupplyStatus) => string }) {
  const view = useStoreView(store, row)
  if (view.kind === 'loading') return <SupplyCell compact loading />
  if (view.kind === 'neutral') return <SupplyCell compact neutral={view} />
  return <SupplyCell compact status={view.status} cover={view.cover ?? coverOf?.(view.status)} nextWords={view.nextWords} linkAs={LINK} />
}

type CellParams<R extends SupplyRow> = ICellRendererParams<R> & { store: SupplyStore }

const GridCell = memo(function GridCell<R extends SupplyRow>({ data, store }: CellParams<R>) {
  if (!data) return null
  return <SupplyStatusCell store={store} row={data} />
})

/** The page's Status column, as X05 draws it ("Supply status"); keeps the column's id, so views and Columns still work. */
export function supplyStatusColumn<R extends SupplyRow>(base: ColDef<R>, store: SupplyStore): ColDef<R> {
  return {
    ...base,
    headerName: 'Supply status',
    cellRenderer: GridCell,
    cellRendererParams: { store },
    width: 184,
    minWidth: 176,
    suppressKeyboardEvent: rendererOwnsKeyboard,
  }
}

/** The phone card's word: the level pill, or the neutral word. */
export function SupplyPhonePill({ store, row }: { store: SupplyStore; row: SupplyRow }) {
  const view = useStoreView(store, row)
  if (view.kind === 'status') return <SupplyLevelPill level={view.status.level} title={view.status.rule}>{supplyLevelWord(view.status, SUPPLY_LABELS)}</SupplyLevelPill>
  return <Tag tone="neutral">{view.kind === 'loading' ? '…' : view.word}</Tag>
}

export interface StockSupplyLadderProps {
  counts: SupplyListAnswer['counts'] | null
  state: 'loading' | 'ready' | 'failed'
  filter: SupplyFilter
  onToggle: (level: SupplyFilter['levels'][number] | null) => void
  phone?: boolean
}

/** "Supply status 186 SKUs · own + Amazon · 14 out (8 %) · 23 critical or out" and the five parts. */
export function StockSupplyLadder({ counts, state, filter, onToggle, phone }: StockSupplyLadderProps) {
  const words = counts ? ladderSummary(counts, filter.where) : null
  const summary = words ? (
    <>
      <b>{words.total.toLocaleString('en-GB')}</b> SKUs · {words.scope}
      {words.out && <> · <span className="is-late">{words.out}</span></>}
      {words.atRisk && <> · {words.atRisk}</>}
    </>
  ) : state === 'failed' ? 'Not read' : 'Reading…'
  return (
    <SupplyLadderBar
      counts={counts ?? {}}
      summary={summary}
      status={counts ? 'ready' : state === 'failed' ? 'failed' : 'loading'}
      selected={filter.levels}
      onSelect={onToggle}
      phone="grid"
      size={phone ? 'sm' : undefined}
      linkAs={Link as unknown as StageBarLinkComponent}
    />
  )
}

/** Replenishment › Supply desk (X19, FW-3): the page that works the at-risk SKUs. */
export const SUPPLY_DESK_HREF = '/fulfillment/replenishment/supply-desk'

/** "Supply desk 23" in Needs a look: opens the Supply desk. */
export function SupplyDeskChip({ count }: { count: number | null }) {
  if (count == null) return null
  return (
    <Button asChild size="sm" variant="danger-outline">
      <Link href={SUPPLY_DESK_HREF}><Radar size={13} aria-hidden /> Supply desk <b>{count.toLocaleString('en-GB')}</b></Link>
    </Button>
  )
}

/** The phone's Needs a look menu item for the desk. */
export function supplyDeskItem(count: number | null) {
  return count == null ? null : { id: 'supplyDesk', label: `Supply desk · ${count.toLocaleString('en-GB')}`, href: SUPPLY_DESK_HREF }
}
