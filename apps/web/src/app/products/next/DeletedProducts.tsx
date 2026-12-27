'use client'

/**
 * Products › Deleted (2026-12-24). A deleted product stays here until a person deletes it for good; nothing goes by itself.
 * One row is one product as it was deleted, with the variations and photos that come back with it.
 *
 * - Restore, on the row or for many, brings it back at once, with Undo.
 * - A row that still sells says so in red with the true number: moving a product here never took its listings off a channel,
 *   and buyers can still buy it. The Publish window does not see deleted products, so ending them starts with bringing the
 *   product back: "Restore and end the listings…" does that and opens the window on ending them, which asks its own question.
 * - "Delete for good" asks once and names what goes. A product that still sells cannot go (nobody could manage its listings
 *   any more), and the question says which ones stay.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { AlertTriangle, RotateCcw, Search, Trash2 } from 'lucide-react'

import { SteadyWords } from '@/app/_shared/steady-words/SteadyWords'
import { PURGE_HELD, PURGE_PERMISSION, needsPermission } from '@/app/fulfillment/_lib/heldWords'
import { Banner, EmptyState, Modal, Thumbnail, useNarrow, useToast } from '@/design-system/components'
import { GridLoadingOverlay, GridSearchSlot, GridSelectionActions, GridSheet, GridSheetFooter, LoadedRowsSelectionHeader, NexusGrid, SelectionLabel, actionsColumn, type ColDef, type GridApi, type ICellRendererParams } from '@/design-system/grid'
import { GridCardList } from '@/design-system/grid/card-list'
import type { CardFieldOverride } from '@/design-system/grid/card-list/cardListModel'
import { DetailHeader, GridToolbar } from '@/design-system/patterns'
import { LiveNote } from '@/design-system/patterns/LiveNote'
import { Button, Input, Tag } from '@/design-system/primitives'
import { gridGeometry } from '@/design-system/tokens/grid'
import { useAuth } from '@/lib/auth/AuthProvider'
import { getBackendUrl } from '@/lib/backend-url'
import Link from '@/lib/workspaces/Link'
import { useRouter } from '@/lib/workspaces/navigation'
import { emitInvalidation, useInvalidationChannel } from '@/lib/sync/invalidation-channel'
import { ProductsPublishDialog } from '../_publication/dialog/ProductsPublishDialog'
import { comesBackWords, deletedByWords, deletedWhenWords, forGoodPlan, restoredWords, rowsWords, usedInWords, type DeletedPage, type DeletedRow } from './deletedModel'
import { SheetPage } from './_shell/SheetPage'
import { stillOnSaleWords } from './sellingNow'
import { sendBulk } from './useProductChanges'
import { UNDO_MS } from './quickChangeModel'
import { UndoMessage } from './UndoMessage'
import sheetStyles from './_shell/sheetPage.module.css'
import styles from './deletedProducts.module.css'

const PAGE_SIZE = 50
const getRowId = (p: { data: DeletedRow }) => p.data.id
const messageOf = (error: unknown) => (error instanceof Error ? error.message : String(error))
interface CellContext { endListings: (row: DeletedRow) => void; held: string | null }

function NameCell({ data, context }: ICellRendererParams<DeletedRow, unknown, CellContext>) {
  if (!data) return null
  const onSale = stillOnSaleWords(data.usedIn.liveListings)
  const back = comesBackWords(data.comesBackWith)
  return (
    <span className={styles.name}>
      <Thumbnail src={data.imageUrl} photoCount={data.comesBackWith.photos} alt="" />
      <span className={styles.words}>
        <span className={styles.title} title={data.name}>{data.name}</span>
        <span className={styles.sub}>
          <span className={styles.sku}>{data.sku}</span>
          {data.of && <span className={styles.cut}>a variation of {data.of.sku}</span>}
          {back && <span className={styles.cut}>{back}</span>}
          {onSale && (
            <span className={styles.sale}>
              <Tag tone="danger">{onSale}</Tag>
              <Button variant="link" size="xs" inline heldReason={context.held} onClick={() => context.endListings(data)}>Restore and end the listings…</Button>
            </span>
          )}
        </span>
      </span>
    </span>
  )
}

export function DeletedProducts({ onBack }: { onBack: () => void }) {
  const { toast } = useToast()
  const router = useRouter()
  const phone = useNarrow()
  const { status, has } = useAuth()
  const checking = status === 'loading'
  const restoreHeld = checking ? 'Checking your access…' : status !== 'authed' || has('products.edit') ? null : needsPermission('Edit products', 'bring products back')
  const purgeHeld = checking ? 'Checking your access…' : status !== 'authed' || has(PURGE_PERMISSION) ? null : PURGE_HELD

  const [data, setData] = useState<DeletedPage | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [reading, setReading] = useState(true)
  const [readAt, setReadAt] = useState<number | null>(null)
  const [page, setPage] = useState(1)
  const [draft, setDraft] = useState('')
  const [q, setQ] = useState('')
  const [ticked, setTicked] = useState<DeletedRow[]>([])
  const [forGood, setForGood] = useState<DeletedRow[] | null>(null)
  const [busy, setBusy] = useState(false)
  const [ending, setEnding] = useState<DeletedRow | null>(null)

  const gridApi = useRef<GridApi<DeletedRow> | null>(null)
  const request = useRef(0)
  const read = useCallback(async () => {
    const mine = ++request.current
    setReading(true)
    try {
      const res = await fetch(`${getBackendUrl()}/api/products/deleted?${new URLSearchParams({ q, page: String(page), pageSize: String(PAGE_SIZE) })}`, { cache: 'no-store' })
      if (!res.ok) throw new Error(`HTTP ${res.status}`)
      const next = (await res.json()) as DeletedPage
      if (mine !== request.current) return
      setData(next)
      setError(null)
      setReadAt(Date.now())
    } catch (e) { if (mine === request.current) setError(messageOf(e)) } finally { if (mine === request.current) setReading(false) }
  }, [q, page])
  useEffect(() => { void read() }, [read])
  // Someone else may delete or restore meanwhile: a look every 30 s while this tab is in front (the note says so).
  useEffect(() => { const t = setInterval(() => { if (document.visibilityState === 'visible') void read() }, 30_000); return () => clearInterval(t) }, [read])
  useInvalidationChannel(['product.deleted', 'product.created', 'product.updated'], () => { void read() })
  useEffect(() => { const t = setTimeout(() => { setQ(draft.trim()); setPage(1) }, 250); return () => clearTimeout(t) }, [draft])

  const tell = useCallback((ids: readonly string[], type: 'product.created' | 'product.deleted') => emitInvalidation({ type, meta: { productIds: [...ids], source: 'deleted-view' } }), [])
  /** The rows leave the list now; a failure brings them back with the reason. */
  const restore = useCallback(async (rows: readonly DeletedRow[]): Promise<boolean> => {
    if (rows.length === 0) return false
    const ids = rows.map((r) => r.id)
    const before = data
    setData((d) => d && { ...d, rows: d.rows.filter((r) => !ids.includes(r.id)), total: Math.max(0, d.total - ids.length) })
    setTicked([])
    try {
      const answer = await sendBulk('bulk-restore', { productIds: ids, withSizes: true })
      tell(ids, 'product.created')
      const restored = answer.restored ?? []
      toast(<UndoMessage words={restoredWords(rows, answer)} onUndo={async () => {
        try {
          for (let i = 0; i < restored.length; i += 200) await sendBulk('bulk-soft-delete', { productIds: restored.slice(i, i + 200), includeChildren: false })
          tell(ids, 'product.deleted')
          return null
        } catch (e) { return messageOf(e) }
      }} />, answer.refused?.length ? 'warning' : 'success', { duration: UNDO_MS })
      void read()
      return restored.length > 0
    } catch (e) {
      setData(before)
      toast(`${rowsWords(rows)} did not come back: ${messageOf(e)}`, 'danger', { duration: UNDO_MS })
      return false
    }
  }, [data, read, tell, toast])

  const deleteForGood = useCallback(async (rows: readonly DeletedRow[]) => {
    setBusy(true)
    try {
      // The variations that lie in Deleted go with their main product: the server keeps a main product whose variations stay.
      const ids = new Set(rows.map((r) => r.id))
      for (const row of rows) {
        if (row.comesBackWith.sizes + row.comesBackWith.sizesDeletedEarlier === 0) continue
        const res = await fetch(`${getBackendUrl()}/api/products?${new URLSearchParams({ parentId: row.id, deleted: 'true', limit: '500' })}`, { cache: 'no-store' })
        if (!res.ok) throw new Error(`the variations of ${row.sku} could not be read (HTTP ${res.status})`)
        for (const size of ((await res.json()) as { products: Array<{ id: string }> }).products) ids.add(size.id)
      }
      const res = await fetch(`${getBackendUrl()}/api/products/bulk-hard-delete`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ productIds: [...ids], channelAction: 'none' }) })
      const answer = (await res.json().catch(() => ({}))) as { error?: string; refused?: number; outcomes?: Array<{ sku: string | null; outcome: string; reasons: string[]; way?: { label: string; href: string } }> }
      if (!res.ok) throw new Error(answer.error ?? `HTTP ${res.status}`)
      const kept = (answer.outcomes ?? []).find((o) => o.outcome === 'refused')
      toast(kept ? <>{`${answer.refused} not deleted. ${kept.sku ?? ''}: ${kept.reasons[0] ?? 'refused'}`}{kept.way && <> <Link href={kept.way.href}>{kept.way.label}</Link></>}</> : `${rowsWords(rows)} deleted for good.`, kept ? 'warning' : 'success', { duration: UNDO_MS })
      setForGood(null)
      setTicked([])
      tell([...ids], 'product.deleted')
      void read()
    } catch (e) { toast(`Not deleted: ${messageOf(e)}`, 'danger', { duration: UNDO_MS }) } finally { setBusy(false) }
  }, [read, tell, toast])

  const restoreRef = useRef(restore)
  restoreRef.current = restore
  const endListings = async (row: DeletedRow) => {
    if (!(await restore([row]))) return
    // The window works on whole families; one variation's listings are ended on the Listings page, each on its own row.
    if (row.of) router.push(`/listings?${new URLSearchParams({ productIds: row.of.id })}`)
    else setEnding(row)
  }
  const endRef = useRef(endListings)
  endRef.current = endListings
  const context = useMemo<CellContext>(() => ({ endListings: (row) => void endRef.current(row), held: restoreHeld }), [restoreHeld])
  const columnDefs = useMemo<ColDef<DeletedRow>[]>(() => [
    { colId: 'name', headerName: 'Product', field: 'name', flex: 1, minWidth: 360, cellClass: 'nds-ag-cell', cellRenderer: NameCell },
    { colId: 'usedIn', headerName: 'Used in', width: 170, valueGetter: (p) => (p.data ? usedInWords(p.data.usedIn) : ''), cellClass: 'nds-ag-cell' },
    { colId: 'by', headerName: 'Deleted by', width: 170, valueGetter: (p) => (p.data ? deletedByWords(p.data.deletedBy) : ''), cellClass: 'nds-ag-cell' },
    { colId: 'when', headerName: 'Deleted', width: 140, field: 'deletedAt', sort: 'desc', valueFormatter: (p) => (p.value ? deletedWhenWords(String(p.value)) : ''), tooltipValueGetter: (p) => (p.value ? new Date(String(p.value)).toLocaleString('en-GB') : undefined), cellClass: 'nds-ag-cell' },
    { colId: 'actions', headerName: '', width: 132, ...actionsColumn<DeletedRow>({
      primary: { label: 'Restore', onClick: (row) => void restoreRef.current([row]), disabled: () => restoreHeld },
      items: (row) => [
        ...(row.usedIn.liveListings > 0 ? [{ id: 'end', label: 'Restore and end the listings…', disabled: !!restoreHeld, description: restoreHeld ?? undefined, onSelect: () => void endRef.current(row) }] : []),
        { id: 'purge', label: 'Delete for good…', tone: 'danger' as const, disabled: !!purgeHeld, description: purgeHeld ?? undefined, onSelect: () => setForGood([row]) },
      ],
      menuLabel: (row) => `More actions for ${row.sku}`,
    }) },
  ], [restoreHeld, purgeHeld])
  const onGridReady = useCallback((e: { api: GridApi<DeletedRow> }) => { gridApi.current = e.api }, [])
  const onSelectionChanged = useCallback((e: { api: GridApi<DeletedRow> }) => setTicked(e.api.getSelectedRows()), [])
  const rowSelection = useMemo(() => ({ mode: 'multiRow' as const, checkboxes: true, headerCheckbox: false, enableClickSelection: false }), [])
  const selectionColumnDef = useMemo(() => ({ width: gridGeometry.selectColW, maxWidth: gridGeometry.selectColW, resizable: false, headerComponent: LoadedRowsSelectionHeader }), [])

  // A phone: the DS's cards from the same columns, with Restore under each product and the same multi-select.
  const cardFields = useMemo<Record<string, CardFieldOverride<DeletedRow>>>(() => ({
    name: { role: 'title', draw: (row) => row.name },
    sku: { role: 'subtitle', draw: (row) => [row.sku, row.of && `a variation of ${row.of.sku}`, comesBackWords(row.comesBackWith)].filter(Boolean).join(' · ') },
    usedIn: { draw: (row) => { const onSale = stillOnSaleWords(row.usedIn.liveListings); return <span className={styles.cardUsed}>{usedInWords(row.usedIn)}{onSale && <Tag tone="danger">{onSale}</Tag>}</span> } },
    restore: {
      role: 'footer', hideWhileSelecting: true,
      draw: (row) => (
        <span className={styles.cardButtons}>
          <Button touch block variant="primary" heldReason={restoreHeld} onClick={() => void restoreRef.current([row])}>Restore</Button>
          {row.usedIn.liveListings > 0 && <Button touch block heldReason={restoreHeld} onClick={() => void endRef.current(row)}>Restore and end the listings…</Button>}
        </span>
      ),
    },
  }), [restoreHeld])
  const cardColumns = useMemo<ColDef<DeletedRow>[]>(() => [columnDefs[0], { colId: 'sku', headerName: 'SKU', field: 'sku' }, ...columnDefs.slice(1), { colId: 'restore', headerName: 'Restore' }], [columnDefs])

  const total = data?.total ?? null
  const emptyState = error && !data ? (
    <EmptyState icon={<AlertTriangle size={20} />} title="Could not read the deleted products" description={`The server said: ${error}`} action={<Button size="sm" onClick={() => void read()}>Try again</Button>} />
  ) : q ? <EmptyState title={`Nothing deleted matches “${q}”`} action={<Button size="sm" onClick={() => setDraft('')}>Show all</Button>} />
    : <EmptyState title="Nothing is deleted" description="A product you delete comes here and stays until you delete it for good." action={<Button size="sm" onClick={onBack}>Back to the products</Button>} />

  const search = <Input type="search" size="sm" touch={phone} fieldClassName={phone ? styles.cardSearch : undefined} leadingIcon={<Search size={13} aria-hidden />} placeholder="Name or SKU" aria-label="Search the deleted products by name or SKU" value={draft} onChange={(e) => setDraft(e.target.value)} />
  const bulk = (
    <>
      <Button size="sm" variant="primary" heldReason={restoreHeld} onClick={() => void restore(ticked)}><RotateCcw size={13} aria-hidden /> <SelectionLabel>Restore</SelectionLabel></Button>
      <Button size="sm" heldReason={purgeHeld} onClick={() => setForGood(ticked)}><Trash2 size={13} aria-hidden /> <SelectionLabel>Delete for good…</SelectionLabel></Button>
    </>
  )
  const plan = forGood ? forGoodPlan(forGood) : null
  return (
    <SheetPage band={(
      <DetailHeader dense backLabel="Products" onBack={onBack} title="Deleted"
        meta={<span className={styles.meta}>{total === null ? '…' : total}{phone ? '' : `${total === 1 ? ' product' : ' products'}. They stay until you delete them for good`}</span>}
        status={!phone && <LiveNote updatedAt={readAt} live={false} failed={!!error} reading={reading} onRefresh={() => void read()} />} />
    )}>
      <GridSheet
        className={sheetStyles.sheet}
        density="spacious"
        toolbar={phone ? null : ticked.length > 0 ? (
          <div className={styles.selecting}>
            <GridToolbar count={<><b>{ticked.length}</b> selected</>} right={<Button variant="link" size="sm" onClick={() => gridApi.current?.deselectAll()}>Clear</Button>}>
              <GridSelectionActions>
                {bulk}
              </GridSelectionActions>
            </GridToolbar>
          </div>
        ) : (
          <GridToolbar>
            <GridSearchSlot>
              {search}
            </GridSearchSlot>
          </GridToolbar>
        )}
        footer={(
          <GridSheetFooter touch={phone}
            count={error && data ? <span role="alert">Could not refresh ({error}). <Button size="xs" onClick={() => void read()}>Try again</Button></span> : <><b>{total ?? '…'}</b> deleted {total === 1 ? 'product' : 'products'}</>}
            pager={{ page, pageCount: Math.max(1, Math.ceil((total ?? 0) / PAGE_SIZE)), pageSize: PAGE_SIZE, pageSizes: [PAGE_SIZE], onPage: setPage, onPageSize: () => {} }} />
        )}
      >
        {phone ? (
          <div className={styles.cards}>
            <GridCardList<DeletedRow>
              label="Deleted products" rows={data?.rows ?? (error ? [] : null)} rowId={(r) => r.id} columns={cardColumns} fields={cardFields}
              photo={(r) => ({ src: r.imageUrl })}
              search={search}
              selection={{ selected: ticked.map((r) => r.id), onChange: (ids) => setTicked((data?.rows ?? []).filter((r) => ids.includes(r.id))), actions: bulk }}
              state={(data?.rows.length ?? (error ? 0 : 1)) === 0 ? emptyState : undefined}
            />
          </div>
        ) : !data && !error ? <GridLoadingOverlay rows={8} rowKind="media-line" /> : (
          <NexusGrid<DeletedRow>
            fill density="spacious" rows="media-line" rowHeight={64}
            rowData={data?.rows ?? []}
            columnDefs={columnDefs}
            context={context}
            getRowId={getRowId}
            suppressCellFocus={false}
            rowSelection={rowSelection}
            selectionColumnDef={selectionColumnDef}
            onGridReady={onGridReady}
            onSelectionChanged={onSelectionChanged}
            emptyState={emptyState}
          />
        )}
      </GridSheet>

      {ending && <ProductsPublishDialog productIds={[ending.id]} familyCount={1} stopSelling onClose={() => {
        setEnding(null)
        toast(`${ending.sku} is in Products again. Delete it there once its listings are ended.`, 'neutral', { duration: UNDO_MS })
        void read()
      }} />}
      {forGood && plan && (
        <Modal open onClose={() => setForGood(null)}
          title={plan.goes.length ? `Delete ${rowsWords(plan.goes)} for good?` : 'It cannot go yet'}
          subtitle={plan.goes.length ? 'Nobody can bring it back after this.' : undefined}
          footer={<>
            <Button data-autofocus onClick={() => setForGood(null)}>{plan.goes.length ? 'Cancel' : 'Close'}</Button>
            <span className="grow" />
            {plan.goes.length > 0 && <Button variant="danger" heldReason={busy ? 'Deleting…' : null} onClick={() => void deleteForGood(plan.goes)}><Trash2 size={13} aria-hidden /> <SteadyWords now={busy ? 'Deleting…' : 'Delete for good'} all={['Deleting…', 'Delete for good']} /></Button>}
          </>}>
          <div className={styles.question}>
            {plan.goes.length > 0 && (
              <>
                <ul>{plan.goes.map((r) => <li key={r.id}><b>{r.sku}</b> {r.name}{comesBackWords(r.comesBackWith) ? `, ${comesBackWords(r.comesBackWith)}` : ''}</li>)}</ul>
                <p>Its texts, prices, photos and stock numbers go too. Orders keep their lines.</p>
              </>
            )}
            {plan.stays.length > 0 && (
              <Banner tone="danger" title={`${plan.stays.length === 1 ? 'This one stays' : 'These stay'}: still on sale`}>
                {plan.stays.map((r) => `${r.sku} (${r.usedIn.liveListings} ${r.usedIn.liveListings === 1 ? 'listing' : 'listings'})`).join(', ')}. End the listings first; without the product nobody could manage them.
              </Banner>
            )}
          </div>
        </Modal>
      )}
    </SheetPage>
  )
}
