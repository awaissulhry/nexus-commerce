'use client'

/**
 * FBA home › Run log — the table (look/TABLE-RULES.md F11, F12). A row per run time (a log row: chevron, no photo, no tick
 * box: no action takes a run). Open, its sends stand under it, each followed by its SKU lines (photo · name · SKU), then
 * the SKUs the run held back, all in the same columns. A SKU's name opens its stored Why right under it. The sends and
 * SKUs are read when a run opens. Below 720 px the same rows are cards.
 */
import { createContext, forwardRef, useCallback, useContext, useImperativeHandle, useMemo, useRef, type ReactNode } from 'react'

import { NexusGrid, keepFromGrid, numericColumn, type ColDef, type GridApi, type ICellRendererParams, type NexusGridProps } from '@/design-system/grid'
import { GridCardList, type CardFieldOverride } from '@/design-system/grid/card-list'
import { Button, Pill, Tag } from '@/design-system/primitives'

import { RowIdentity } from '../../../../_ui/table/RowIdentity'
import { useChildRows, type ChildRowsControl } from '../../../../_ui/table/useChildRows'
import { useLazyChildren } from '../../../../_ui/table/useLazyChildren'
import { PanelDraw, usePanelRows } from '../panelRows'
import { BOARD_COPY } from './runBoard'
import { RUNS_COPY, dayWords, whyView, type RunBatch, type RunDetail } from './runLogModel'
import { Held, Limits, NeedsYou, SendTitle, VoidWords, WhyPanel } from './RunLogParts'
import { hasLines as batchHasLines, isPanel, linesWords, type RunLine, type RunTableRow, type SkuRow } from './runRows'
import { readRunDetails } from './useRunLog'
import s from './runLog.module.css'

export interface RunTableProps {
  rows: readonly RunLine[]
  open: ReadonlySet<string>
  onToggle: (batch: RunBatch, open: boolean) => void
  /** The rows under an open run, from its read. */
  under: (batch: RunBatch, details: readonly RunDetail[]) => RunTableRow[]
  refreshKey: unknown
  /** The snapshot whose Why is open (`&why=`). */
  whyId: string | null
  onWhy: (batch: RunBatch, lineId: string | null) => void
  onPlan: (planId: string) => void
  onException: (proposalId: string) => void
  onSkuWindow: (sku: string) => void
  onOpenCard: (proposalId: string) => void
  timeZone: string
  phone: boolean
}

export interface RunTableHandle {
  /** J / K: the focus to the next or previous run; false when there is none to go to. */
  step: (dir: 1 | -1) => boolean
}

interface Shared extends RunTableProps {
  tree: ChildRowsControl<RunTableRow>
  rowOf: (row: RunTableRow) => RunTableRow
  toggleWhy: (row: SkuRow) => void
}
const Ctx = createContext<Shared | null>(null)

const rowIdOf = (r: RunTableRow) => r.id
const hasLines = (r: RunTableRow) => r.kind === 'run' && batchHasLines(r.batch)
/** A send says why on one line and its limits on up to two more. */
const heightOf = (r: RunTableRow) => (r.kind === 'send' && (r.v.chips.length > 0 || r.v.heldWords) ? 78 : undefined)
const photoOf = (r: RunTableRow) => (r.kind === 'sku' ? { src: r.imageUrl } : null)
const plural = (n: number, one: string) => `${n} ${one}${n === 1 ? '' : 's'}`
const restWords = (n: number) => `${plural(n, 'SKU')} held back`
const REST_SUB = 'In no send of this run'

/* ── the parts, for a cell and for a card ── */

function WhyButton({ c, row }: { c: Shared; row: SkuRow }) {
  const name = row.name ?? row.sku
  if (!row.snapshot) return <span className={s.sendTitle} title={name}>{name}</span>
  const on = row.snapshot.id === c.whyId
  return (
    <Button variant="link" inline className="nds-cell-title-link" aria-expanded={on} aria-label={`${on ? 'Hide' : 'Show'} why: the numbers the run stored for ${row.sku}`} title={name} onClickCapture={keepFromGrid} onClick={() => c.toggleWhy(row)}>
      {name}
    </Button>
  )
}

function StatusOf({ row }: { row: RunTableRow }) {
  if (row.kind === 'run') return <Tag tone={row.v.tone}>{row.v.statusWords}</Tag>
  if (row.kind === 'send') return row.v.decision === '—' ? <>—</> : <Pill tone={row.v.tone} dot>{row.v.decision}</Pill>
  if (row.kind === 'sku') return row.status === '—' ? <>—</> : <Pill tone={row.tone} dot>{row.status}</Pill>
  return null
}

function WhyWords({ row }: { row: RunTableRow }) {
  if (row.kind === 'send') {
    return (
      <span className={s.whyCell}>
        {row.v.why && <span className={s.whyText} data-one title={row.v.why}>{row.v.why}</span>}
        <Limits v={row.v} />
      </span>
    )
  }
  return row.kind === 'run' || row.kind === 'sku' ? <span className={s.whyText} title={row.why}>{row.why}</span> : null
}

/* ── the cells ── */

function cell(draw: (row: RunTableRow, c: Shared) => ReactNode) {
  return function RunCell({ data }: ICellRendererParams<RunTableRow>) {
    const c = useContext(Ctx)
    // The newest row by its id: the grid skips a cell whose value did not change.
    return c && data ? <>{draw(c.rowOf(data), c)}</> : null
  }
}

const NameCell = cell((r, c) => {
  if (r.kind === 'run') return <RowIdentity tree={c.tree} row={r} noPhoto title={<b className={s.sendTitle}>{r.v.when}</b>} sub={`${r.v.kind}${batchHasLines(r.batch) ? ` · ${linesWords(r.batch)}` : ''}`} />
  if (r.kind === 'send') return <RowIdentity tree={c.tree} row={r} noPhoto title={<SendTitle v={r.v} onPlan={c.onPlan} />} />
  if (r.kind === 'rest') return <RowIdentity tree={c.tree} row={r} noPhoto title={<b className={s.sendTitle}>{restWords(r.skus)}</b>} sub={REST_SUB} />
  if (r.kind === 'sku') return <RowIdentity tree={c.tree} row={r} image={r.imageUrl} title={<WhyButton c={c} row={r} />} sku={r.sku} />
  return null
})
const runCell = (draw: (r: RunLine) => ReactNode) => cell((r) => (r.kind === 'run' ? draw(r) : null))

const COLUMNS: ColDef<RunTableRow>[] = [
  { colId: 'run', headerName: 'Run', minWidth: 240, flex: 2, cellRenderer: NameCell },
  { colId: 'status', headerName: 'Status', width: 140, cellRenderer: cell((r) => <StatusOf row={r} />) },
  { colId: 'why', headerName: 'Why · limits', minWidth: 230, flex: 3, cellRenderer: cell((r) => <WhyWords row={r} />) },
  { ...numericColumn, colId: 'units', headerName: 'Units', width: 68, cellRenderer: cell((r) => (r.kind === 'run' || r.kind === 'sku' ? r.units ?? '—' : r.kind === 'send' ? r.v.units.toLocaleString('en-GB') : null)) },
  { ...numericColumn, colId: 'looked', headerName: 'SKUs looked', width: 100, cellRenderer: runCell((r) => r.v.looked) },
  { ...numericColumn, colId: 'booked', headerName: 'Booked', width: 112, cellRenderer: cell((r) => (r.kind === 'run' ? <Held cell={r.v.booked} /> : r.kind === 'send' ? <Held cell={{ words: r.v.money, held: r.v.moneyHeld }} /> : null)) },
  { ...numericColumn, colId: 'stopped', headerName: 'Stopped for you', width: 116, cellRenderer: runCell((r) => r.v.stopped) },
  { ...numericColumn, colId: 'watched', headerName: 'Watched', width: 80, cellRenderer: runCell((r) => r.v.watched) },
  { colId: 'voided', headerName: 'Voided', width: 96, cellRenderer: cell((r) => (r.kind === 'run' ? <Held cell={r.v.voided} /> : r.kind === 'send' ? <VoidWords v={r.v} /> : null)) },
  {
    colId: 'actions', headerName: '', width: 112, pinned: 'right', lockPinned: true, resizable: false,
    cellRenderer: cell((r, c) => (r.kind === 'send' ? <span className={s.rowActions}><NeedsYou v={r.v} onException={c.onException} phone={false} /></span> : null)),
  },
]
const DEFAULT_COL: ColDef<RunTableRow> = { sortable: false, suppressHeaderMenuButton: true, suppressMovable: true, valueGetter: (p) => p.data?.id }

const nameOf = (r: RunTableRow | undefined): string =>
  !r ? '' : r.kind === 'run' ? r.v.when : r.kind === 'send' ? r.v.title : r.kind === 'rest' ? restWords(r.skus) : r.kind === 'sku' ? r.name ?? r.sku : ''
const CARD_COLUMNS: ColDef<RunTableRow>[] = [
  { colId: 'title', headerName: 'Run', valueGetter: (p) => nameOf(p.data) },
  { colId: 'status', headerName: '' }, { colId: 'sub', headerName: 'Kind' }, { colId: 'why', headerName: 'Why' }, { colId: 'numbers', headerName: 'Numbers' }, { colId: 'foot', headerName: '' },
]

export const RunTable = forwardRef<RunTableHandle, RunTableProps>(function RunTable(props, handle) {
  const { rows, open, onToggle, under, refreshKey, whyId, onWhy, phone } = props
  const grid = useRef<GridApi<RunTableRow> | null>(null)
  const batches = useRef(new Map<string, RunBatch>())
  batches.current = new Map(rows.map((r) => [r.id, r.batch]))

  const read = useCallback((id: string) => readRunDetails(batches.current.get(id)?.runIds ?? [id]), [])
  const { childrenOf: detailsOf, failed, load } = useLazyChildren<RunDetail>(read, RUNS_COPY.linesFailed)
  const childrenOf = useCallback((r: RunTableRow) => {
    const details = r.kind === 'run' ? detailsOf(r.id) : undefined
    return details && r.kind === 'run' ? under(r.batch, details) : undefined
  }, [detailsOf, under])
  const list = useMemo<RunTableRow[]>(() => [...rows], [rows])
  const tree = useChildRows<RunTableRow>({
    rows: list, rowId: rowIdOf, hasChildren: hasLines, childrenOf, open, refreshKey,
    failed: useCallback((r: RunTableRow) => failed(r.id), [failed]),
    load: (r) => void load(r.id),
    onToggle: (r, next) => { if (r.kind === 'run') onToggle(r.batch, next) },
    linesWords: (r) => (r.kind === 'run' ? linesWords(r.batch) : ''),
    nameOf: (r) => `the run of ${nameOf(r)}`,
    noneWords: 'No send, and no SKU held back',
  })
  const gridProps = usePanelRows(tree.gridProps, isPanel, heightOf)
  const byId = useMemo(() => new Map(tree.list.map((r) => [r.id, r])), [tree.list])

  const toggleWhy = (r: SkuRow) => {
    const batch = batches.current.get(r.id.split('~')[0])
    if (r.snapshot && batch) onWhy(batch, r.snapshot.id === whyId ? null : r.snapshot.id)
  }
  // The grid keeps one handler for its life; the ref gives it the Why that is open now.
  const toggleWhyNow = useRef(toggleWhy)
  toggleWhyNow.current = toggleWhy
  const onGridReady = useCallback<NonNullable<NexusGridProps<RunTableRow>['onGridReady']>>((e) => { grid.current = e.api; e.api.setGridAriaProperty('label', BOARD_COPY.runsTitle) }, [])
  const onRowClicked = useCallback<NonNullable<NexusGridProps<RunTableRow>['onRowClicked']>>((e) => { if (e.data?.kind === 'sku') toggleWhyNow.current(e.data) }, [])
  const c: Shared = { ...props, tree: tree.control, rowOf: (r) => byId.get(r.id) ?? r, toggleWhy }

  useImperativeHandle(handle, () => ({
    step: (dir) => {
      const api = grid.current
      if (!api || api.isDestroyed()) return false
      const at: number[] = []
      api.forEachNodeAfterFilterAndSort((node) => { if (node.data?.kind === 'run' && node.rowIndex != null) at.push(node.rowIndex) })
      if (!at.length) return false
      const now = api.getFocusedCell()?.rowIndex ?? -1
      const next = now < 0 ? at[0] : dir > 0 ? at.find((i) => i > now) ?? at[at.length - 1] : [...at].reverse().find((i) => i < now) ?? at[0]
      api.ensureIndexVisible(next)
      api.setFocusedCell(next, 'run')
      return true
    },
  }), [])

  const drawPanel = (id: string): ReactNode => {
    const r = byId.get(id)
    if (r?.kind === 'warn') return <p className={s.warn} role="status">{r.words}</p>
    if (r?.kind !== 'why') return null
    const { line, detail } = r
    const run = detail.run
    const batch = batches.current.get(r.id.split('~')[0])
    return (
      <WhyPanel
        view={whyView(line, run, detail.settings, props.timeZone)}
        ours={line.ours}
        sku={line.sku}
        day={dayWords(run.runDay)}
        onSkuWindow={() => props.onSkuWindow(line.sku)}
        cardId={run.proposals.find((p) => p.fromLocationId === line.fromLocationId)?.id ?? null}
        onOpenCard={props.onOpenCard}
        onClose={() => { if (batch) onWhy(batch, null) }}
        phone={phone}
      />
    )
  }

  if (phone) {
    const fields: Record<string, CardFieldOverride<RunTableRow>> = {
      title: { role: 'title', draw: (r) => (r.kind === 'send' ? <SendTitle v={r.v} onPlan={props.onPlan} /> : r.kind === 'sku' ? <WhyButton c={c} row={r} /> : <b>{nameOf(r)}</b>) },
      status: { role: 'aside', draw: (r) => (r.kind === 'run' ? <StatusOf row={r} /> : null) },
      sub: { role: 'subtitle', draw: (r) => (r.kind === 'run' ? <span className="nds-cell-sub">{r.v.kind} · {r.v.looked} SKUs looked</span> : r.kind === 'sku' ? <span className="nds-cell-sub">{r.sku}</span> : r.kind === 'rest' ? <span className="nds-cell-sub">{REST_SUB}</span> : null) },
      why: { role: 'subtitle', draw: (r) => <span className={s.whyCell}>{(r.kind === 'send' || r.kind === 'sku') && <span><StatusOf row={r} /></span>}<WhyWords row={r} /></span> },
      numbers: {
        role: 'subtitle',
        draw: (r) => (r.kind === 'run' ? <span className="nds-cell-sub">Booked {r.v.booked.words} · stopped for you {r.v.stopped} · watched {r.v.watched} · voided {r.v.voided.words}</span>
          : r.kind === 'send' ? <span className="nds-cell-sub">Booked <Held cell={{ words: r.v.money, held: r.v.moneyHeld }} /> <VoidWords v={r.v} /></span>
            : r.kind === 'sku' && r.units != null ? <span className="nds-cell-sub">{plural(r.units, 'unit')}</span> : null),
      },
      foot: { role: 'footer', draw: (r) => (r.kind === 'send' && r.v.void.kind === 'needsYou' ? <NeedsYou v={r.v} onException={props.onException} phone /> : null) },
    }
    return (
      <GridCardList<RunTableRow>
        touch
        label={BOARD_COPY.runsTitle}
        rows={tree.list}
        rowId={rowIdOf}
        columns={CARD_COLUMNS}
        fields={fields}
        photo={photoOf}
        tree={{ ...tree.cardTree, note: (r) => (isPanel(r) ? drawPanel(r.id) : tree.cardTree.note(r)) }}
      />
    )
  }

  return (
    <Ctx.Provider value={c}>
      <PanelDraw value={drawPanel}>
        <NexusGrid<RunTableRow>
          density="compact"
          rows="two-line"
          domLayout="autoHeight"
          suppressCellFocus={false}
          columnDefs={COLUMNS}
          defaultColDef={DEFAULT_COL}
          onGridReady={onGridReady}
          onRowClicked={onRowClicked}
          {...gridProps}
        />
      </PanelDraw>
    </Ctx.Provider>
  )
})
