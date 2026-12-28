'use client'

/**
 * FBA home › SKUs view — the SKU list v3 (board F39FbaSkusV3; before F03, X11): one row per SKU in a rule, today's
 * numbers.
 *
 *   1440   GridCard: "N SKUs in a rule" · Search a SKU · Market · Supply · Rule · Last night | Views · Columns · Export CSV
 *          SKU · Market · Supply (the S cell, X11/FW-12: the ladder word, FBA cover, the pipeline dots, the next step and its
 *          one link) · Send line · forecast · Case pack · u, cm, kg · Min – max · Ours · Amazon restock advice · Last night
 *          footer: "1–25 of 42 SKUs" · the pager · Rows per page · the round ? with the keys (`GridSheetFooter`)
 *   390    cards: the SKU, its supply pill, the send line in words and Ours, Last night (the rest in the window)
 *
 * A row (or Enter on it) opens the SKU window. Nothing here writes.
 */
import { memo, useCallback, useMemo, useRef, type ReactNode } from 'react'

import { StageBar } from '@/design-system/charts/stage-bar'
import { GridCardList } from '@/design-system/grid/card-list'
import {
  GridCard, GridLoadingOverlay, GridSheetFooter, IdentityCell, NexusGrid, rendererOwnsKeyboard, rowHeightFor, useGridShortcuts,
  type ColDef, type GridApi, type GridReadyEvent, type GridShortcut, type ICellRendererParams, type NexusGridProps,
} from '@/design-system/grid'
import { GridToolbar } from '@/design-system/patterns'
import { Pill, Tag } from '@/design-system/primitives'
import Link from '@/lib/workspaces/Link'
import { usePageKeys } from '@/lib/page-keys'

import { SupplyPhonePill, SupplyStatusCell } from '../../../../_area/supply/StockSupplyParts'
import type { SupplyStore } from '../../../../_area/supply/useStockSupply'
import { notReadWords, KEY_HINTS, type SkuRowView } from './skusModel'
import { SUPPLY_COPY, fbaCoverText, supplyFlag, supplyRowOf } from './skusSupply'
import s from './skus.module.css'

type Cell = ICellRendererParams<SkuRowView>
const ROW_ID: NonNullable<NexusGridProps<SkuRowView>['getRowId']> = (p) => p.data.id

/* ── cells ────────────────────────────────────────────────────────────────────────────────────── */

const SkuCell = memo(function SkuCell({ data }: Cell) {
  if (!data) return null
  return <IdentityCell image={data.image} title={data.title} titleAttr={data.title} sub={<span className="nds-cell-sku">{data.sku}</span>} />
})

function Flag({ row }: { row: SkuRowView }) {
  const f = supplyFlag(row.flags)
  if (!f) return null
  return (
    <span className={s.flags} title={f.title}>
      <Pill tone={f.first.tone} dot size="sm" aria-label={`${f.first.label}: ${f.first.words}`}>{f.first.label}</Pill>
      {f.more > 0 && <span className={s.muted}>+{f.more}</span>}
    </span>
  )
}

/** The S cell (X11, FW-12) with the FBA cover (v3), then a flag no other column says. One Tab stop: the cell's link. */
const SupplyFlagCell = memo(function SupplyFlagCell({ data, store }: Cell & { store: SupplyStore | null }) {
  if (!data) return null
  return (
    <span className={s.supply}>
      {store && <SupplyStatusCell store={store} row={supplyRowOf(data)} coverOf={(status) => fbaCoverText(status, data)} />}
      <Flag row={data} />
    </span>
  )
})

/** Send line · forecast: grey = at Amazon and on the way, blue = ours, tick = the target cover in units. */
export function SendLineBar({ row }: { row: SkuRowView }) {
  const l = row.sendLine
  const words = <>{l.lead}{l.bold !== null && <> <b>{l.bold}</b></>}{l.tail && <> {l.tail}</>}</>
  return (
    <StageBar
      variant="meter"
      size="sm"
      label={l.aria}
      max={l.max}
      segments={[
        { id: 'amazon', label: 'At Amazon and on the way', value: l.atAmazon, tone: 'neutral' },
        { id: 'ours', label: 'Ours', value: l.send, tone: 'cat-1' },
      ]}
      // No words under the tick: the cell is two lines tall; the target is in the bar's name and the strip's note.
      markers={l.target > 0 ? [{ at: l.target, label: '' }] : []}
      words={words}
      wordsText={[l.lead, l.bold, l.tail].filter(Boolean).join(' ')}
    />
  )
}

const SendLineCell = memo(function SendLineCell({ data }: Cell) {
  return data ? <SendLineBar row={data} /> : null
})

const CasePackCell = memo(function CasePackCell({ data }: Cell) {
  if (!data) return null
  const c = data.casePack
  return c.kind === 'none' ? <Tag tone="warning">{c.text}</Tag> : <span className={c.kind === 'unknown' ? s.muted : undefined}>{c.text}</span>
})

const OursCell = memo(function OursCell({ data }: Cell) {
  return data ? <b>{data.ours}</b> : null
})

/** Amazon restock advice: ours (blue) and Amazon's tick; advice only. */
const AdviceCell = memo(function AdviceCell({ data }: Cell) {
  if (!data) return null
  const a = data.advice
  if (a.kind === 'none') return <span className={s.muted}>{a.text}</span>
  return (
    <StageBar
      variant="meter"
      size="sm"
      label={a.aria}
      max={a.max}
      segments={[{ id: 'ours', label: 'Ours', value: a.ours, tone: 'cat-1' }]}
      markers={[{ at: a.amazon, label: '' }]}
      words={<>Ours <b>{a.oursText}</b> · Amazon {a.amazonText}</>}
      wordsText={`Ours ${a.oursText} · Amazon ${a.amazonText}`}
    />
  )
})

const LastNightCell = memo(function LastNightCell({ data }: Cell) {
  if (!data) return null
  if (data.decisionKey === 'none') return <span className={s.muted}>{data.lastNightText}</span>
  return <Tag tone={data.lastNightTone} title={data.decisionWhy ?? undefined}>{data.lastNightText}</Tag>
})

const fixed = { sortable: false, suppressHeaderMenuButton: true } as const

export const SKU_COLUMNS: ColDef<SkuRowView>[] = [
  { colId: 'sku', headerName: 'SKU', ...fixed, valueGetter: (p) => p.data?.sku ?? '', cellRenderer: SkuCell, minWidth: 190, flex: 1.3, lockPosition: 'left', lockVisible: true },
  { colId: 'market', headerName: 'Market', ...fixed, valueGetter: (p) => p.data?.market ?? '', minWidth: 64, width: 66 },
  { colId: 'supply', headerName: SUPPLY_COPY.header, headerTooltip: SUPPLY_COPY.headerTip, ...fixed, cellRenderer: SupplyFlagCell, minWidth: 184, width: 190, suppressKeyboardEvent: rendererOwnsKeyboard },
  { colId: 'sendLine', headerName: 'Send line · forecast', ...fixed, cellRenderer: SendLineCell, minWidth: 190, width: 196 },
  { colId: 'casePack', headerName: 'Case pack · u, cm, kg', ...fixed, cellRenderer: CasePackCell, minWidth: 130, width: 140 },
  { colId: 'minMax', headerName: 'Min – max', ...fixed, type: 'rightAligned', valueGetter: (p) => p.data?.minMax ?? '', minWidth: 84, width: 88 },
  { colId: 'ours', headerName: 'Ours', ...fixed, type: 'rightAligned', cellRenderer: OursCell, minWidth: 60, width: 62 },
  { colId: 'advice', headerName: 'Amazon restock advice', ...fixed, cellRenderer: AdviceCell, minWidth: 150, flex: 1 },
  { colId: 'lastNight', headerName: 'Last night', ...fixed, cellRenderer: LastNightCell, minWidth: 124, width: 130 },
]

/** The store reaches the Supply cell through the column's params. */
export const withSupplyStore = (cols: readonly ColDef<SkuRowView>[], store: SupplyStore | null): ColDef<SkuRowView>[] =>
  cols.map((c) => (c.colId === 'supply' ? { ...c, cellRendererParams: { store } } : c))

/** A row with a flag under its S cell is three lines tall; the others keep the media row. */
const MEDIA_ROW = rowHeightFor('media', 'compact')
const FLAGGED_ROW = MEDIA_ROW + 20
const ROW_HEIGHT: NonNullable<NexusGridProps<SkuRowView>['getRowHeight']> = (p) => (p.data && supplyFlag(p.data.flags) ? FLAGGED_ROW : MEDIA_ROW)

const CARD_COLUMNS: ColDef<SkuRowView>[] = [
  { colId: 'sku', headerName: 'SKU', valueGetter: (p) => p.data?.sku ?? '' },
  { colId: 'supply', headerName: SUPPLY_COPY.phone },
  { colId: 'numbers', headerName: 'Send line and Ours' },
  { colId: 'lastNight', headerName: 'Last night' },
]

/* ── the list ─────────────────────────────────────────────────────────────────────────────────── */

export interface SkusPage {
  page: number
  pageCount: number
  pageSize: number
  sizes: readonly number[]
  onPage: (page: number) => void
  onPageSize: (size: number) => void
  /** "1–25 of 42 SKUs". */
  count: ReactNode
}

export interface SkusGridProps {
  phone: boolean
  /** The rows of this page; null while the first read is out. */
  rows: readonly SkuRowView[] | null
  /** What stands in for the rows: a failed read, nothing yet, nothing matching. */
  state: ReactNode
  count: string
  search: ReactNode
  filters: ReactNode
  tools: ReactNode
  /** The columns shown (Columns), in order. */
  columns: readonly ColDef<SkuRowView>[]
  density: NexusGridProps<SkuRowView>['density']
  pager: SkusPage | null
  /** The address of a row's window (the phone card's link). */
  hrefOf: (row: SkuRowView) => string
  onOpen: (sku: string) => void
  /** Focus the search box (`/`). */
  focusSearch: () => void
  /** The window is open: the list's keys rest. */
  windowOpen: boolean
  /** The rows' supply statuses (X11); null while the hook is not mounted. */
  supply: SupplyStore | null
  /** The saved views bind to the grid (Views). */
  onGridReady?: (e: { api: GridApi<SkuRowView> }) => void
}

export function SkusGrid({ phone, rows, state, count, search, filters, tools, columns, density, pager, hrefOf, onOpen, focusSearch, windowOpen, supply, onGridReady: bindViews }: SkusGridProps) {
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
  usePageKeys(phone ? null : KEY_HINTS)
  const onGridReady = useCallback((e: GridReadyEvent<SkuRowView>) => { apiRef.current = e.api; bindViews?.(e) }, [bindViews])
  const onRowClicked = useCallback<NonNullable<NexusGridProps<SkuRowView>['onRowClicked']>>((e) => { if (e.data) onOpen(e.data.sku) }, [onOpen])
  const rowData = useMemo(() => (rows ? [...rows] : []), [rows])
  const columnDefs = useMemo(() => withSupplyStore(columns, supply), [columns, supply])

  if (phone) {
    return (
      <GridCardList<SkuRowView>
        label="FBA SKUs"
        rows={state ? [] : rows}
        rowId={(r) => r.id}
        columns={CARD_COLUMNS}
        hrefOf={hrefOf}
        search={search}
        tools={filters}
        fields={{
          supply: { role: 'aside', draw: (r) => (supply ? <SupplyPhonePill store={supply} row={supplyRowOf(r)} /> : null) },
          numbers: { role: 'subtitle', draw: (r) => `${r.market} · ${notReadWords(r) ?? `${[r.sendLine.lead, r.sendLine.bold, r.sendLine.tail].filter(Boolean).join(' ')} · Ours ${r.ours}`}` },
          lastNight: { role: 'field', draw: (r) => (r.decisionKey === 'none' ? r.lastNightText : <Tag tone={r.lastNightTone}>{r.lastNightText}</Tag>) },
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
        footer={<GridSheetFooter count={pager?.count ?? count} hints={KEY_HINTS} pager={pager ? { page: pager.page, pageCount: pager.pageCount, pageSize: pager.pageSize, pageSizes: pager.sizes, onPage: pager.onPage, onPageSize: pager.onPageSize } : null} />}
      >
        {state ?? (!rows ? <GridLoadingOverlay rows={6} /> : (
          <NexusGrid<SkuRowView>
            fill
            rows="media"
            density={density}
            rowData={rowData}
            getRowId={ROW_ID}
            columnDefs={columnDefs}
            getRowHeight={ROW_HEIGHT}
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
