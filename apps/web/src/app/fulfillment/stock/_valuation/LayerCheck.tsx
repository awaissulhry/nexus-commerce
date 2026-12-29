'use client'

/**
 * Stock › Valuation › "Nexus says / the layers say": the products whose cost layers hold another number of pieces than their
 * shelves. A person ticks them, sees old → new for each, and puts them right; Undo stands in the answer. Nothing happens by
 * itself, no piece moves and no channel hears of it (apps/api services/stock/layer-check.service.ts).
 *
 *   head     how many products differ, how many agree
 *   grid     ☐ · Product · Nexus says · The layers say · Difference · Value now → Value after
 *   window   every ticked product old → new, the sums, "Put N right"
 * On a phone it is read only, as the whole History page.
 */
import { memo, useCallback, useMemo, useState } from 'react'
import { Banner, Modal, SummaryTable, useToast } from '@/design-system/components'
import {
  GridCard, GridLoadingOverlay, GridNoRowsOverlay, GridSelectionActions, IdentityCell, NexusGrid, SkuTag, gridSelection, numericColumn,
  type ColDef, type ICellRendererParams, type NexusGridProps,
} from '@/design-system/grid'
import { GridToolbar } from '@/design-system/patterns'
import { Button, Tag } from '@/design-system/primitives'
import { useAreaLive } from '../../_area/live/useAreaLive'
import { centsWords } from '../../_lib/money'
import { ReadError } from '../../_ui/ReadError'
import { newRun } from '../_overview/bulkApi'
import { LAYER_CHECK_URL, matchLayers, undoLayers } from './valuationApi'
import { MATCH_MAX, askOf, checkRows, differenceWords, nexusSays, outcomeOf, pieces, tickedSums, type CheckAnswer, type CheckRow } from './layerCheckModel'
import s from './valuation.module.css'

type Cell = ICellRendererParams<CheckRow>
const ROW_ID = (p: { data: CheckRow }) => p.data.id
const SELECTION = gridSelection<CheckRow>({ selectAll: 'filtered' }) as NexusGridProps<CheckRow>['rowSelection']
const UNDO_MS = 60_000
/** More rows than this scroll inside the list, so that the year-end value below stays near; the phone shows this many. */
const ROWS_OPEN = 10
const LIST_HEIGHT = 460
const n = (v: number) => v.toLocaleString('en-GB')

const ProductCell = memo(function ProductCell({ data }: Cell) {
  return data ? <IdentityCell image={null} noImage title={data.name} sub={<><SkuTag>{data.sku}</SkuTag>{data.deleted && <Tag tone="neutral">Deleted</Tag>}</>} /> : null
})
const NexusCell = memo(function NexusCell({ data }: Cell) {
  if (!data) return null
  return <span className={s.listNums}>{n(nexusSays(data))}{data.way > 0 && <span className={s.sub}> · {n(data.way)} on the way</span>}</span>
})
const DifferenceCell = memo(function DifferenceCell({ data }: Cell) {
  return data ? <Tag tone="warning">{differenceWords(data)}</Tag> : null
})
const ValueCell = memo(function ValueCell({ data }: Cell) {
  if (!data) return null
  return (
    <span className={s.listNums}>
      {centsWords(data.layersValueCents)} → <b>{centsWords(data.afterValueCents)}</b>
      {data.withoutCost && <span className={s.sub}> · no cost known</span>}
    </span>
  )
})
const COLUMNS: ColDef<CheckRow>[] = [
  { colId: 'product', headerName: 'Product', cellRenderer: ProductCell, minWidth: 240, flex: 2 },
  { colId: 'nexus', headerName: 'Nexus says', cellRenderer: NexusCell, width: 170, ...numericColumn },
  { colId: 'layers', headerName: 'The layers say', valueGetter: (p) => p.data?.layers, valueFormatter: (p) => (p.value == null ? '' : n(p.value as number)), width: 130, ...numericColumn },
  { colId: 'difference', headerName: 'Difference', cellRenderer: DifferenceCell, width: 150 },
  { colId: 'value', headerName: 'Value now → after', cellRenderer: ValueCell, minWidth: 250, flex: 1, ...numericColumn },
]
const COLDEF: ColDef<CheckRow> = { sortable: false, resizable: true, suppressHeaderMenuButton: true }

export function LayerCheckSection({ phone, writeHeld, onChanged }: { phone: boolean; writeHeld: string | null; onChanged: () => void }) {
  const { toast } = useToast()
  const read = useAreaLive<CheckAnswer>({ url: LAYER_CHECK_URL, stream: 'none', intervalMs: 0 })
  const all = useMemo(() => checkRows(read.data), [read.data])
  const rows = useMemo(() => all?.slice(0, MATCH_MAX) ?? null, [all])
  const [ticked, setTicked] = useState<string[]>([])
  const tickedRows = useMemo(() => (rows ?? []).filter((r) => ticked.includes(r.id)), [rows, ticked])
  const onSelectionChanged = useCallback<NonNullable<NexusGridProps<CheckRow>['onSelectionChanged']>>((e) => setTicked(e.api.getSelectedRows().map((r) => r.id)), [])
  const [open, setOpen] = useState(false)
  const [refused, setRefused] = useState<string[]>([])

  const { refresh } = read
  const again = useCallback(() => { setTicked([]); refresh(); onChanged() }, [refresh, onChanged])
  const undo = useCallback(async (ids: string[]) => {
    const a = await undoLayers(newRun(), ids)
    const results = a.body?.results ?? []
    const back = results.filter((r) => r.ok).length
    const why = results.flatMap((r) => (r.ok ? [] : [r.error]))
    if (!a.ok) setRefused([a.error ?? 'No answer: it may or may not be taken back. Look at the numbers below.'])
    else if (why.length) setRefused([...new Set(why)])
    toast(a.ok ? `${n(back)} of ${n(ids.length)} taken back` : 'Undo did not answer', a.ok && why.length === 0 ? 'success' : 'warning')
    again()
  }, [again, toast])
  const done = useCallback((asked: readonly CheckRow[], answer: Awaited<ReturnType<typeof matchLayers>>) => {
    setOpen(false)
    if (!answer.ok || !answer.body) {
      setRefused([answer.error ?? 'No answer: it may or may not be saved. Look at the numbers below.'])
    } else {
      const o = outcomeOf(answer.body.results, asked)
      setRefused(o.refused)
      toast(
        <span className={s.headerEnd}>
          {o.words}
          {o.repairIds.length > 0 && <Button size="sm" variant="quiet" onClick={() => void undo(o.repairIds)}>Undo</Button>}
        </span>, o.tone, { duration: o.repairIds.length ? UNDO_MS : 12_000 },
      )
    }
    again()
  }, [again, toast, undo])

  let body
  if (read.readFailed) body = <div className={s.emptyCentre}><ReadError thing="the cost layers" error={read.error ?? 'The server did not answer.'} shown={false} onRetry={read.refresh} reading={read.loading} /></div>
  else if (!rows) body = <GridLoadingOverlay rows={3} />
  else if (rows.length === 0) body = <div className={s.emptyCentre}><GridNoRowsOverlay title="The cost layers agree with the shelves" message={`${n(read.data?.agreeing ?? 0)} products compared.`} /></div>
  else if (phone) {
    body = (
      <ul className={s.plainList} aria-label="Products whose cost layers differ">
        {rows.slice(0, ROWS_OPEN).map((r) => (
          <li key={r.id}>
            <span><b>{r.name}</b> · <span className={s.whole}>{r.sku}</span></span>
            <span className={s.listNums}>Nexus {n(nexusSays(r))} · layers {n(r.layers)} · <Tag tone="warning">{differenceWords(r)}</Tag></span>
          </li>
        ))}
        {all && all.length > ROWS_OPEN && <li className={s.muted}>And {n(all.length - ROWS_OPEN)} more. Put them right on a computer.</li>}
      </ul>
    )
  } else {
    const long = rows.length > ROWS_OPEN
    body = (
      <NexusGrid<CheckRow> key={long ? 'long' : 'short'} domLayout={long ? 'normal' : 'autoHeight'} height={LIST_HEIGHT} rows="two-line" density="compact" rowData={rows} getRowId={ROW_ID} columnDefs={COLUMNS} defaultColDef={COLDEF}
        rowSelection={writeHeld ? undefined : SELECTION} onSelectionChanged={onSelectionChanged} suppressCellFocus={false} />
    )
  }

  return (
    <section id="valuation-check" className={s.section} aria-labelledby="valuation-check-h">
      <div className={s.sectionHead}>
        <h2 id="valuation-check-h" className={s.sectionTitle}>Nexus says / the layers say</h2>
        <span className={s.sub}>Pieces on the shelf against pieces in the cost layers. Where they differ, the year-end value is not right.</span>
      </div>
      {refused.length > 0 && (
        <Banner tone="warning" title={refused.length === 1 ? 'One was not changed' : `${n(refused.length)} were not changed`} onDismiss={() => setRefused([])}>
          {refused.slice(0, 5).join(' ')}{refused.length > 5 ? ` And ${n(refused.length - 5)} more.` : ''}
        </Banner>
      )}
      <GridCard toolbar={(
        <GridToolbar
          count={!all ? undefined : tickedRows.length ? <><b>{n(tickedRows.length)}</b> ticked</> : <><b>{n(all.length)}</b> {all.length === 1 ? 'product differs' : 'products differ'} · {n(read.data?.agreeing ?? 0)} agree{all.length > MATCH_MAX ? ` · the ${MATCH_MAX} biggest are shown` : ''}</>}
        >
          {tickedRows.length > 0 && !phone && (
            <GridSelectionActions>
              <Button size="sm" variant="primary" heldReason={writeHeld} onClick={() => setOpen(true)}>{`Put ${n(tickedRows.length)} right…`}</Button>
            </GridSelectionActions>
          )}
        </GridToolbar>
      )}>
        {body}
      </GridCard>
      {open && tickedRows.length > 0 && <MatchDialog rows={tickedRows} onClose={() => setOpen(false)} onDone={done} />}
    </section>
  )
}

const DIALOG_COLUMNS = ['Product', 'Pieces in the layers', 'Value']
const DIALOG_ALIGN = [undefined, 'right', 'right'] as const

function MatchDialog({ rows, onClose, onDone }: { rows: readonly CheckRow[]; onClose: () => void; onDone: (rows: readonly CheckRow[], answer: Awaited<ReturnType<typeof matchLayers>>) => void }) {
  const [busy, setBusy] = useState(false)
  const [run] = useState(newRun)
  const sums = tickedSums(rows)
  const go = async () => {
    if (busy) return
    setBusy(true)
    onDone(rows, await matchLayers(run, rows.map(askOf)))
  }
  const what = `Put ${n(rows.length)} right`
  return (
    <Modal open onClose={busy ? () => undefined : onClose} size="lg" title={`Put the cost layers of ${n(rows.length)} ${rows.length === 1 ? 'product' : 'products'} right?`}
      footer={<>
        <Button data-autofocus onClick={onClose} heldReason={busy ? 'It is being saved.' : null}>Cancel</Button>
        <Button variant="primary" heldReason={busy ? 'Saving…' : null} onClick={() => void go()}>{what}</Button>
      </>}>
      <div className={s.form}>
        <p className={s.confirmLine}>
          The number on the shelf stays as it is, and no channel hears of it. Only the cost of the pieces changes, and with it the average cost of these products.
          {sums.tooMany > 0 && <> <b>{pieces(sums.tooMany)}</b> {sums.tooMany === 1 ? 'leaves' : 'leave'} the layers.</>}
          {sums.missing > 0 && <> <b>{pieces(sums.missing)}</b> {sums.missing === 1 ? 'gets' : 'get'} a layer at the cost Nexus knows best.</>}
          {sums.withoutCost > 0 && <> For {n(sums.withoutCost)} {sums.withoutCost === 1 ? 'product' : 'products'} nobody knows a cost: {sums.withoutCost === 1 ? 'it counts' : 'they count'} as €0 and {sums.withoutCost === 1 ? 'is' : 'are'} marked.</>}
        </p>
        <SummaryTable label="Old and new" columns={DIALOG_COLUMNS} align={DIALOG_ALIGN} rows={[
          ...rows.map((r) => ({ id: r.id, cells: [<>{r.name} <span className="nds-summary-sub">{r.sku}</span></>, `${n(r.layers)} → ${n(nexusSays(r))}`, `${centsWords(r.layersValueCents)} → ${centsWords(r.afterValueCents)}`] })),
          { id: '__total', tone: 'total' as const, cells: [<b key="t">Together</b>, '', <b key="v">{centsWords(sums.fromCents)} → {centsWords(sums.toCents)}</b>] },
        ]} />
      </div>
    </Modal>
  )
}
