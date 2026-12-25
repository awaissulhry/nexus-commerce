'use client'

/** Everything that was deleted: Restore at once with the Undo bar; "Delete for good" shows what goes and what stays, and wants a typed word. */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Lock, RotateCcw, Search, Trash2 } from 'lucide-react'
import { Banner, EmptyState, Field, Modal, useNarrow } from '@/design-system/components'
import { GridCard, GridDensityProvider, GridLoadingOverlay, GridNoRowsOverlay, NexusGrid, gridSelection, type ColDef, type GridApi, type ICellRendererParams, type NexusGridProps } from '@/design-system/grid'
import { GridCardList } from '@/design-system/grid/card-list'
import { GridToolbar } from '@/design-system/patterns'
import { Button, FilterChip, Input, Skeleton } from '@/design-system/primitives'
import { query, send, useRead } from '../../channels/_lib/api'
import type { BinKind, DeletedPage, DeletedRow, PurgePlan } from '../../channels/_lib/types'
import { dateWords, daysAgo, plural } from '../../channels/_lib/words'
import { AreaGridFooter } from '../../fulfillment/_ui/AreaGridFooter'
import { useUndo } from '../../marketing/content/_parts/useUndo'
import { Thing } from './Thing'
import { useSheetQuery } from './useSheetQuery'
import s from './history.module.css'

type C = ICellRendererParams<DeletedRow>
const KIND: Record<BinKind, { chip: string; one: string; more: string; /** Addresses of the kind's own page: restore, and the way back. */ restore: string; again: string; ids: string }> = {
  product: { chip: 'Products', one: 'Product', more: 'products', restore: '/products/bulk-restore', again: '/products/bulk-soft-delete', ids: 'productIds' },
  order: { chip: 'Orders', one: 'Order', more: 'orders', restore: '/orders/bulk-restore', again: '/orders/bulk-soft-delete', ids: 'ids' },
  shipment: { chip: 'Outgoing', one: 'Outgoing', more: 'parcels', restore: '/fulfillment/shipments/bulk-restore', again: '/fulfillment/shipments/bulk-soft-delete', ids: 'ids' },
  purchaseOrder: { chip: 'Purchase orders', one: 'Purchase order', more: 'purchase orders', restore: '/fulfillment/purchase-orders/bulk-restore', again: '/fulfillment/purchase-orders/bulk-soft-delete', ids: 'ids' },
  inboundShipment: { chip: 'Incoming', one: 'Incoming', more: 'deliveries', restore: '/fulfillment/inbound/bulk-restore', again: '/fulfillment/inbound/bulk-soft-delete', ids: 'ids' },
}
const NO_RIGHT = 'You do not have the right for this. Ask the owner.'
const SELECTION = gridSelection<DeletedRow>({ selectAll: 'currentPage' }) as NexusGridProps<DeletedRow>['rowSelection']
const keyOf = (r: Pick<DeletedRow, 'kind' | 'id'>) => `${r.kind}:${r.id}`
const ROW_ID = (p: { data: DeletedRow }) => keyOf(p.data), LOADING = { label: 'Reading what was deleted' }
const words = (rows: readonly DeletedRow[]) => (rows.length === 1 ? rows[0].title : rows.every((r) => r.kind === rows[0].kind) ? `${rows.length} ${KIND[rows[0].kind].more}` : `${rows.length} things`)
type Named = { kind: BinKind; ids: string[] }
const named = (rows: readonly DeletedRow[]): Named[] => [...new Set(rows.map((r) => r.kind))].map((kind) => ({ kind, ids: rows.filter((r) => r.kind === kind).map((r) => r.id) }))
/** One call for each kind; the first reason that comes back is said. `back` names what really came back, the sizes of a product too: Undo deletes exactly these. */
async function each(list: readonly Named[], way: 'restore' | 'again'): Promise<{ wrong: string | null; back: Named[] }> {
  let wrong: string | null = null
  const back: Named[] = []
  for (const { kind, ids } of list) {
    const to = KIND[kind]
    const { error, data } = await send<{ restored?: unknown; refused?: Array<{ reason: string }>; errors?: Array<{ error: string }> }>('POST', to[way], { [to.ids]: ids, ...(kind === 'product' && way === 'restore' ? { withSizes: true } : {}) })
    if (data) back.push({ kind, ids: kind === 'product' && Array.isArray(data.restored) ? data.restored as string[] : ids })
    wrong ??= error ?? data?.refused?.[0]?.reason ?? data?.errors?.[0]?.error ?? null
  }
  return { wrong, back }
}

export function Deleted({ onChanged }: { onChanged: () => void }) {
  const narrow = useNarrow(), sheet = useSheetQuery()
  const { done, failed } = useUndo()
  const kind = sheet.get('kind') as BinKind | ''
  const read = useRead<DeletedPage>(query('/deleted', { kind, q: sheet.get('q'), page: sheet.page, pageSize: sheet.size }), 60_000)
  const last = useRef<DeletedPage | null>(null)
  if (read.data) last.current = read.data
  const page = read.data ?? (read.error ? null : last.current), rows = useMemo(() => page?.rows ?? [], [page]), total = page?.total ?? null
  const [picked, setPicked] = useState<DeletedRow[]>([]), [busy, setBusy] = useState<string | null>(null), [ask, setAsk] = useState<DeletedRow[] | null>(null)
  const grid = useRef<GridApi<DeletedRow> | null>(null)
  const ready = useCallback((e: { api: GridApi<DeletedRow> }) => { grid.current = e.api }, []), pick = useCallback((e: { api: GridApi<DeletedRow> }) => setPicked(e.api.getSelectedRows()), [])
  const reload = useCallback(() => { void read.reload(); onChanged() }, [read, onChanged])
  const restore = useCallback(async (list: DeletedRow[]) => {
    setBusy(list.length === 1 ? keyOf(list[0]) : 'many')
    const { wrong, back } = await each(named(list), 'restore')
    setBusy(null); grid.current?.deselectAll(); reload()
    if (wrong) { failed(wrong); return }
    done(`${words(list)} ${list.length === 1 ? 'is' : 'are'} back.${list.some((r) => r.kind === 'product') ? ' Still off on the channels.' : ''}`, async () => { const { wrong: no } = await each(back, 'again'); reload(); return no })
  }, [done, failed, reload])
  const held = useCallback((list: readonly DeletedRow[]) => (busy ? 'One moment…' : list.some((r) => !r.canRestore) ? NO_RIGHT : null), [busy])
  const cols = useMemo<ColDef<DeletedRow>[]>(() => [
    { colId: 'thing', headerName: 'What', flex: 1.2, minWidth: 210, sortable: false, cellRenderer: ({ data }: C) => data && <Thing {...data} /> },
    { colId: 'kind', headerName: 'Kind', width: 130, sortable: false, valueGetter: (p) => p.data && KIND[p.data.kind].one },
    { colId: 'inside', headerName: 'Comes back with', flex: 0.8, minWidth: 150, sortable: false, field: 'comesBack' },
    { colId: 'used', headerName: 'Used in', flex: 0.9, minWidth: 158, sortable: false, cellRenderer: ({ data }: C) => data && (data.mustStayUntil ? <span className={s.lock}><Lock size={13} aria-hidden /><span className={s.two}><span>Must stay {data.mustStayYears ?? 7} years</span><small>until {dateWords(new Date(data.mustStayUntil))}</small></span></span> : data.usedIn ? <span title={data.usedIn}>{data.usedIn}</span> : <span className={s.no}>Nowhere</span>) },
    { colId: 'who', headerName: 'Deleted by', flex: 0.7, minWidth: 140, sortable: false, valueGetter: (p) => p.data?.who?.name ?? 'Not known' },
    { colId: 'when', headerName: 'When', width: 124, sortable: false, cellRenderer: ({ data }: C) => { if (!data) return null; const at = new Date(data.at), ago = daysAgo(at, new Date()); return <span className={s.two}><span>{dateWords(at)}</span><small>{ago === 0 ? 'today' : ago === 1 ? 'yesterday' : `${ago} days ago`}</small></span> } },
    { colId: 'do', headerName: '', width: 118, sortable: false, cellRenderer: ({ data }: C) => data && <Button size="sm" heldReason={busy === keyOf(data) ? 'One moment…' : held([data])} onClick={() => void restore([data])} aria-label={`Restore ${data.title}`}><RotateCcw size={12} aria-hidden /> Restore</Button> },
  ], [restore, held, busy])
  const search = <Input size="sm" type="search" aria-label="Search deleted things" placeholder="Name, SKU or person" leadingIcon={<Search size={13} aria-hidden />} value={sheet.words} onChange={(e) => sheet.setWords(e.target.value)} />
  const goes = picked.filter((r) => !r.mustStayUntil)
  const footer = <AreaGridFooter offset={(sheet.page - 1) * sheet.size} pageSize={sheet.size} total={total} onPage={sheet.onPage} onPageSize={sheet.onSize} hints={null} />
  const filtered = !!kind || !!sheet.get('q')
  const nothing = { title: filtered ? 'Nothing fits' : 'Nothing is deleted', ...(filtered ? { action: { label: 'Clear', onClick: () => { sheet.setWords(''); sheet.go({ kind: '', q: '' }) } } } : {}) }
  const failedRead = read.error && !page && <div className={s.state}><Banner tone="danger" title="The deleted things could not be read" action={<Button size="sm" onClick={() => void read.reload()}>Try again</Button>}>{read.error}</Banner></div>
  return (
    <GridDensityProvider value="compact">
      <div className={s.notice}><Banner tone="info" title="Nothing goes away by itself">All stays here until somebody presses “Delete for good”. A product that comes back is off on the channels: you switch it on again.</Banner></div>
      <div className={s.chips} role="group" aria-label="Kind">
        <FilterChip pressed={!kind} count={page?.counts.all} onClick={() => sheet.go({ kind: '' })}>All</FilterChip>
        {(Object.keys(KIND) as BinKind[]).filter((k) => !page || page.counts[k] > 0 || kind === k).map((k) => <FilterChip key={k} pressed={kind === k} count={page?.counts[k]} onClick={() => sheet.go({ kind: k })}>{KIND[k].chip}</FilterChip>)}
      </div>
      {narrow ? <><div className={s.phoneTools}>{search}</div>{failedRead || (!page ? <div className={s.state}><Skeleton height={300} /></div> : rows.length === 0 ? <div className={s.state}><EmptyState title={nothing.title} /></div> : <><GridCardList<DeletedRow> label="Deleted" rows={rows} rowId={keyOf} columns={cols} />{footer}</>)}</> : (
        <div className={s.sheet}>
          <GridCard
            className={s.card}
            toolbar={(
              <GridToolbar count={<b className={s.count}>{picked.length ? `${picked.length} of ${total ?? rows.length} picked` : total === null ? 'Reading…' : `${total} deleted`}</b>} right={picked.length > 0 ? <>
                <Button size="sm" variant="danger-outline" heldReason={!page?.canPurge ? 'Only an owner or an admin can delete for good' : goes.length === 0 ? 'They must still stay: orders 7 years, with an invoice 11' : null} onClick={() => setAsk(picked)}><Trash2 size={13} aria-hidden /> Delete for good</Button>
                <Button size="sm" variant="primary" heldReason={held(picked)} onClick={() => void restore(picked)}><RotateCcw size={13} aria-hidden /> Restore {picked.length}</Button>
              </> : undefined}>
                <span className={s.search}>{search}</span>
              </GridToolbar>
            )}
            footer={footer}
          >
            {failedRead || <NexusGrid<DeletedRow> rowData={rows} columnDefs={cols} getRowId={ROW_ID} density="compact" rows="two-line" fill loading={!page} rowSelection={SELECTION} onGridReady={ready} onSelectionChanged={pick}
              loadingOverlayComponent={GridLoadingOverlay} loadingOverlayComponentParams={LOADING} noRowsOverlayComponent={GridNoRowsOverlay} noRowsOverlayComponentParams={nothing} />}
          </GridCard>
        </div>
      )}
      <ForGood rows={ask} onClose={() => setAsk(null)} onDone={(w) => { setAsk(null); grid.current?.deselectAll(); reload(); done(w) }} onFailed={(w) => { setAsk(null); reload(); failed(w) }} />
    </GridDensityProvider>
  )
}

/** The only way out for good: the list of what goes and what has to stay, from the server, and a typed word. There is no Undo. */
function ForGood({ rows, onClose, onDone, onFailed }: { rows: DeletedRow[] | null; onClose: () => void; onDone: (words: string) => void; onFailed: (words: string) => void }) {
  const [plan, setPlan] = useState<PurgePlan[] | null>(null), [error, setError] = useState<string | null>(null), [typed, setTyped] = useState(''), [busy, setBusy] = useState(false)
  const items = useMemo(() => rows?.map((r) => ({ kind: r.kind, id: r.id })) ?? [], [rows])
  useEffect(() => {
    if (!rows) return
    let mine = true
    setPlan(null); setError(null); setTyped('')
    void send<{ plans: PurgePlan[] }>('POST', '/deleted/for-good', { items, look: true }).then(({ data, error: no }) => { if (!mine) return; setPlan(data?.plans ?? null); setError(no) })
    return () => { mine = false }
  }, [rows, items])
  const of = (id: string) => rows?.find((r) => r.id === id)
  const goes = (plan ?? []).flatMap((p) => p.goes.map((g) => ({ ...g, kind: p.kind }))), stays = (plan ?? []).flatMap((p) => p.stays.map((g) => ({ ...g, kind: p.kind })))
  const held = busy ? 'Deleting…' : !plan ? 'Nexus looks first at what goes' : goes.length === 0 ? 'None of them may go' : typed !== 'DELETE' ? 'Type DELETE first' : null
  const go = async () => {
    setBusy(true)
    const { data, error: no } = await send<{ purged: number }>('POST', '/deleted/for-good', { items: goes.map((g) => ({ kind: g.kind, id: g.id })), typed }, crypto.randomUUID())
    setBusy(false)
    if (!data) { if (no) setError(no); return }
    if (data.purged === 0) onFailed('Nothing was deleted: somebody was faster.')
    else onDone(`${plural(data.purged, 'thing')} ${data.purged === 1 ? 'is' : 'are'} gone for good.`)
  }
  const one = goes.length === 1 ? goes[0].label : goes.length > 0 && goes.every((g) => g.kind === goes[0].kind) ? `${goes.length} ${KIND[goes[0].kind].more}` : plural(goes.length, 'thing')
  return (
    <Modal open={!!rows} onClose={onClose} size="lg" busy={busy} title={plan ? (goes.length ? `Delete ${one} for good?` : 'Nothing here may go') : 'Delete for good?'} subtitle="Nobody can bring them back after this. There is no Undo."
      footer={<><Button onClick={onClose}>Cancel</Button><Button variant="danger" heldReason={held} onClick={() => void go()}><Trash2 size={14} aria-hidden /> Delete {goes.length || ''} for good</Button></>}>
      <div className={s.ask}>
        {error && <Banner tone="danger" title="This did not work">{error}</Banner>}
        {!plan && !error && <Skeleton height={160} />}
        {goes.length > 0 && <><h4>This goes</h4><ul className={s.goes}>{goes.map((g) => { const r = of(g.id); return <li key={g.id}><Thing kind={g.kind} photo={r?.photo ?? null} title={r?.title ?? g.label} detail={r?.detail ?? g.detail ?? ''} /><span>{r?.comesBack}</span><span>{r?.usedIn ? `In ${r.usedIn}` : 'Used nowhere'}</span></li> })}</ul></>}
        {goes.some((g) => g.kind === 'product') && <p>Your old orders stay. They keep the SKU and the price, but the photo and the link to the product go.</p>}
        {stays.length > 0 && <><h4>This stays</h4><ul className={s.goes}>{stays.map((g) => { const r = of(g.id); return <li key={g.id}><Thing kind={g.kind} photo={r?.photo ?? null} title={r?.title ?? g.label} detail={r?.detail ?? ''} /><span className={s.lock}><Lock size={13} aria-hidden /> {g.reason}</span><span /></li> })}</ul></>}
        {goes.length > 0 && <div className={s.type}><Field label="Type DELETE to go on"><Input value={typed} autoComplete="off" onChange={(e) => setTyped(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter' && !held) void go() }} /></Field></div>}
      </div>
    </Modal>
  )
}
