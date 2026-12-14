'use client'

/**
 * FBA home › SKUs view — the SKU list (board F03FbaSkuSettings, spec P2 §B3): one row per FBA SKU, the live maths.
 *
 *   1440   GridCard: "N FBA SKUs · live numbers" · Search a SKU · Market · Rule · Decision · Export CSV
 *          SKU · Market · Band · Cover · Runway (the row runway) · Need · Ours · Amazon says · Rule · Last run · Flag
 *          footer "n of N SKUs · sorted by rule, then band" + the key hint
 *   390    cards: the SKU, its band pill, cover and Ours (the runway only in the window)
 *
 * A row (or Enter on it) opens the SKU window. Nothing here writes.
 */
import { memo, useCallback, useMemo, useRef, type ReactNode } from 'react'

import { RunwayChart } from '@/design-system/charts/runway'
import { GridCardList } from '@/design-system/grid/card-list'
import {
  GridCard, GridLoadingOverlay, GridSheetFooter, IdentityCell, NexusGrid, useGridShortcuts,
  type ColDef, type GridApi, type GridReadyEvent, type GridShortcut, type ICellRendererParams, type NexusGridProps,
} from '@/design-system/grid'
import { GridToolbar } from '@/design-system/patterns'
import { Pill } from '@/design-system/primitives'
import Link from '@/lib/workspaces/Link'

import { KEY_HINTS, type SkuRowView } from './skusModel'
import s from './skus.module.css'

type Cell = ICellRendererParams<SkuRowView>
const ROW_ID: NonNullable<NexusGridProps<SkuRowView>['getRowId']> = (p) => p.data.id

/* ── cells ────────────────────────────────────────────────────────────────────────────────────── */

const SkuCell = memo(function SkuCell({ data }: Cell) {
  if (!data) return null
  return <IdentityCell image={data.image} title={data.title} titleAttr={data.title} sub={<span className="nds-cell-sku">{data.sku}</span>} />
})

const BandCell = memo(function BandCell({ data }: Cell) {
  if (!data) return null
  return data.band ? <Pill tone={data.bandTone} dot size="sm">{data.bandText}</Pill> : <span className={s.muted}>—</span>
})

const RunwayCell = memo(function RunwayCell({ data }: Cell) {
  if (!data) return null
  const r = data.runway
  if (!r) return <span className={s.muted}>—</span>
  return (
    <RunwayChart
      size="row"
      className={s.rowRunway}
      label={r.label}
      speed={r.speed}
      onHand={r.onHand}
      inbound={r.inbound}
      send={r.send}
      cap={r.cap}
      targetDays={r.targetDays}
      bands={r.bands}
    />
  )
})

const OursCell = memo(function OursCell({ data }: Cell) {
  if (!data) return null
  return (
    <span className={s.ours}>
      <b>{data.ours}</b>
      {data.pack && <span className={s.sub}>{data.pack}</span>}
    </span>
  )
})

const AmazonCell = memo(function AmazonCell({ data }: Cell) {
  if (!data) return null
  return <span className={data.amazonSays === 'no advice' ? s.muted : undefined} title="Amazon’s Restock number: advice only">{data.amazonSays}</span>
})

const LastRunCell = memo(function LastRunCell({ data }: Cell) {
  if (!data) return null
  if (data.decisionKey === 'none') return <span className={s.muted}>{data.decisionText}</span>
  return <Pill tone={data.decisionTone} size="sm" title={data.decisionWhy ?? undefined}>{data.decisionText}</Pill>
})

const FlagCell = memo(function FlagCell({ data }: Cell) {
  if (!data || !data.flags.length) return null
  const [first, ...rest] = data.flags
  const words = data.flags.map((f) => f.words).join(' · ')
  return (
    <span className={s.flags} title={words}>
      <Pill tone={first.tone} dot size="sm" aria-label={`${first.label}: ${first.words}`}>{first.label}</Pill>
      {rest.length > 0 && <span className={s.muted}>+{rest.length}</span>}
    </span>
  )
})

const fixed = { sortable: false, suppressHeaderMenuButton: true } as const

const COLUMNS: ColDef<SkuRowView>[] = [
  { colId: 'sku', headerName: 'SKU', ...fixed, valueGetter: (p) => p.data?.sku ?? '', cellRenderer: SkuCell, minWidth: 200, flex: 1.4, lockPosition: 'left' },
  { colId: 'market', headerName: 'Market', ...fixed, valueGetter: (p) => p.data?.market ?? '', minWidth: 72, width: 76 },
  { colId: 'band', headerName: 'Band', ...fixed, cellRenderer: BandCell, minWidth: 96, width: 100 },
  { colId: 'cover', headerName: 'Cover', ...fixed, type: 'rightAligned', valueGetter: (p) => p.data?.cover ?? '', minWidth: 64, width: 70 },
  { colId: 'runway', headerName: 'Runway', ...fixed, cellRenderer: RunwayCell, minWidth: 180, flex: 1.1 },
  { colId: 'need', headerName: 'Need', ...fixed, type: 'rightAligned', valueGetter: (p) => p.data?.need ?? '', minWidth: 60, width: 66 },
  { colId: 'ours', headerName: 'Ours', ...fixed, cellRenderer: OursCell, minWidth: 96, width: 104 },
  { colId: 'amazonSays', headerName: 'Amazon says', ...fixed, type: 'rightAligned', cellRenderer: AmazonCell, minWidth: 96, width: 104 },
  { colId: 'rule', headerName: 'Rule', ...fixed, valueGetter: (p) => p.data?.ruleText ?? '', minWidth: 120, width: 128 },
  { colId: 'lastRun', headerName: 'Last run', ...fixed, cellRenderer: LastRunCell, minWidth: 128, width: 132 },
  { colId: 'flag', headerName: 'Flag', ...fixed, cellRenderer: FlagCell, minWidth: 128, width: 150, resizable: false },
]

const CARD_COLUMNS: ColDef<SkuRowView>[] = [
  { colId: 'sku', headerName: 'SKU', valueGetter: (p) => p.data?.sku ?? '' },
  { colId: 'band', headerName: 'Band' },
  { colId: 'numbers', headerName: 'Cover and Ours' },
]

/* ── the list ─────────────────────────────────────────────────────────────────────────────────── */

export interface SkusGridProps {
  phone: boolean
  /** The rows as filtered; null while the first read is out. */
  rows: readonly SkuRowView[] | null
  /** What stands in for the rows: a failed read, nothing yet, nothing matching. */
  state: ReactNode
  count: string
  foot: string
  search: ReactNode
  filters: ReactNode
  tools: ReactNode
  /** The address of a row's window (the phone card's link). */
  hrefOf: (row: SkuRowView) => string
  onOpen: (sku: string) => void
  /** Focus the search box (`/`). */
  focusSearch: () => void
  /** The window is open: the list's keys rest. */
  windowOpen: boolean
}

export function SkusGrid({ phone, rows, state, count, foot, search, filters, tools, hrefOf, onOpen, focusSearch, windowOpen }: SkusGridProps) {
  const apiRef = useRef<GridApi<SkuRowView> | null>(null)
  const hostRef = useRef<HTMLDivElement>(null)
  const liveApi = useCallback(() => (apiRef.current && !apiRef.current.isDestroyed() ? apiRef.current : null), [])
  const focused = useCallback(() => {
    const api = liveApi()
    const cell = api?.getFocusedCell()
    return cell && api ? api.getDisplayedRowAtIndex(cell.rowIndex) ?? null : null
  }, [liveApi])
  const moveFocus = useCallback((by: number) => {
    const api = liveApi()
    if (!api) return
    const n = api.getDisplayedRowCount()
    if (n === 0) return
    const cell = api.getFocusedCell()
    const index = Math.max(0, Math.min(n - 1, cell ? cell.rowIndex + by : 0))
    api.ensureIndexVisible(index)
    api.setFocusedCell(index, cell?.column ?? 'sku')
  }, [liveApi])
  const shortcuts: GridShortcut[] = [
    { key: '/', label: 'Search', run: focusSearch },
    { key: 'j', label: 'Next row', run: () => moveFocus(1), repeat: true },
    { key: 'k', label: 'Previous row', run: () => moveFocus(-1), repeat: true },
    { key: 'Enter', label: 'Open the SKU window', run: () => { const sku = focused()?.data?.sku; if (sku) onOpen(sku) } },
  ]
  useGridShortcuts(hostRef, shortcuts, { enabled: !phone && !windowOpen, fromPage: true })
  const onGridReady = useCallback((e: GridReadyEvent<SkuRowView>) => { apiRef.current = e.api }, [])
  const onRowClicked = useCallback<NonNullable<NexusGridProps<SkuRowView>['onRowClicked']>>((e) => { if (e.data) onOpen(e.data.sku) }, [onOpen])
  const rowData = useMemo(() => (rows ? [...rows] : []), [rows])

  if (phone) {
    return (
      <GridCardList<SkuRowView>
        label="FBA SKUs"
        rows={state ? [] : rows}
        rowId={(r) => r.id}
        columns={CARD_COLUMNS}
        hrefOf={hrefOf}
        search={search}
        tools={<span className={s.phoneTools}>{filters}</span>}
        fields={{
          band: { role: 'aside', draw: (r) => (r.band ? <Pill tone={r.bandTone} dot size="sm">{r.bandText}</Pill> : <span className={s.muted}>No band</span>) },
          numbers: { role: 'subtitle', draw: (r) => `Cover ${r.cover} · Ours ${r.ours}${r.pack ? ` (${r.pack})` : ''}` },
        }}
        count={rows ? count : undefined}
        state={state}
        linkAs={Link}
        touch
      />
    )
  }

  return (
    <div ref={hostRef} className={s.gridHost}>
      <GridCard
        dock
        toolbar={(
          <GridToolbar count={count} right={tools}>
            <span className={s.toolbarLeft}>
              <span className={s.search}>{search}</span>
              {filters}
            </span>
          </GridToolbar>
        )}
        footer={<GridSheetFooter count={foot} hints={KEY_HINTS} />}
      >
        {state ?? (!rows ? <GridLoadingOverlay rows={6} /> : (
          <NexusGrid<SkuRowView>
            fill
            rows="media"
            density="compact"
            rowData={rowData}
            getRowId={ROW_ID}
            columnDefs={COLUMNS}
            suppressCellFocus={false}
            onGridReady={onGridReady}
            onRowClicked={onRowClicked}
            rowClass={s.rowLink}
          />
        ))}
      </GridCard>
    </div>
  )
}
