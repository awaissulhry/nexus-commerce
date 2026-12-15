'use client'

/**
 * ISR v2 ST-16 — the SKU aliases tab (board S11b "SKU aliases tab"): text a file uses → the product it means.
 *
 *   Alias · Product SKU · Product · Source (import / by hand) · Added · delete (with a confirm)
 *   Add: "new alias" + the product (search) + Add. Search over the list.
 *
 * An import saves aliases from its Resolve step; they match the next file at once.
 */
import { memo, useMemo, useRef, useState, type RefObject } from 'react'
import { Plus, Search, Trash2 } from 'lucide-react'
import { Banner, Modal } from '@/design-system/components'
import {
  GridCard, GridLoadingOverlay, GridNoRowsOverlay, GridSearchSlot, NexusGrid, rendererOwnsKeyboard,
  type ColDef, type ICellRendererParams, type NexusGridProps,
} from '@/design-system/grid'
import { GridToolbar } from '@/design-system/patterns'
import { Button, Input } from '@/design-system/primitives'
import { dayWords } from '../../_lib/whenWords'
import { AreaGridFooter } from '../../_ui/AreaGridFooter'
import { ReadError } from '../../_ui/ReadError'
import { addAliases, deleteAlias, type ProductHit } from './importApi'
import { aliasSource, filterAliases, pageOf, type AliasRow } from './importModel'
import { AssignDialog } from './ImportSteps'
import s from './import.module.css'

interface AliasContext { held: string | null; onDelete: (a: AliasRow) => void }
type Cell = ICellRendererParams<AliasRow, unknown, { ref: RefObject<AliasContext> }>

const DeleteCell = memo(function DeleteCell({ data, context }: Cell) {
  const ctx = context?.ref.current
  if (!data || !ctx) return null
  return <Button size="sm" variant="quiet" aria-label={`Delete alias ${data.raw}`} title="Delete alias" heldReason={ctx.held} onClick={() => ctx.onDelete(data)}><Trash2 size={14} aria-hidden /></Button>
})

const COLUMNS: ColDef<AliasRow>[] = [
  { colId: 'alias', headerName: 'Alias', valueGetter: (p) => p.data?.raw ?? '', minWidth: 180, flex: 1 },
  { colId: 'sku', headerName: 'Product SKU', valueGetter: (p) => p.data?.product.sku ?? '', minWidth: 160, flex: 1 },
  { colId: 'product', headerName: 'Product', valueGetter: (p) => p.data?.product.name ?? '', minWidth: 200, flex: 2 },
  { colId: 'source', headerName: 'Source', valueGetter: (p) => (p.data ? aliasSource(p.data.source) : ''), width: 120 },
  { colId: 'added', headerName: 'Added', valueGetter: (p) => dayWords(p.data?.createdAt), width: 130 },
  { colId: 'delete', headerName: '', cellRenderer: DeleteCell, width: 64, suppressKeyboardEvent: rendererOwnsKeyboard },
]
const DEFAULT_COLDEF: ColDef<AliasRow> = { sortable: true, resizable: true, suppressHeaderMenuButton: true }
const ROW_ID: NonNullable<NexusGridProps<AliasRow>['getRowId']> = (p) => p.data.id

export interface AliasesTabProps {
  aliases: AliasRow[] | null
  readFailed: boolean
  error: string | null
  reading: boolean
  onRetry: () => void
  onChanged: () => void
  held: string | null
  phone: boolean
}

export function AliasesTab({ aliases, readFailed, error, reading, onRetry, onChanged, held, phone }: AliasesTabProps) {
  const [q, setQ] = useState('')
  const [page, setPage] = useState(1)
  const [pageSize, setPageSize] = useState(50)
  const [raw, setRaw] = useState('')
  const [product, setProduct] = useState<ProductHit | null>(null)
  const [picking, setPicking] = useState(false)
  const [saving, setSaving] = useState(false)
  const [refused, setRefused] = useState<string | null>(null)
  const [deleting, setDeleting] = useState<AliasRow | null>(null)
  const rows = useMemo(() => filterAliases(aliases ?? [], q), [aliases, q])
  const shown = pageOf(rows, page, pageSize)
  const ctxRef = useRef<AliasContext>(null as unknown as AliasContext)
  ctxRef.current = { held, onDelete: setDeleting }
  const context = useMemo(() => ({ ref: ctxRef }), [])

  const add = async () => {
    if (!raw.trim() || !product) return
    setSaving(true)
    const a = await addAliases([{ productId: product.id, raw: raw.trim(), source: 'MANUAL' }])
    setSaving(false)
    if (!a.ok) { setRefused(a.error); return }
    setRefused(null); setRaw(''); setProduct(null)
    onChanged()
  }
  const remove = async (alias: AliasRow) => {
    setSaving(true)
    const a = await deleteAlias(alias.id)
    setSaving(false)
    setDeleting(null)
    if (!a.ok) setRefused(a.error)
    else setRefused(null)
    onChanged()
  }

  let body
  if (readFailed) body = <div className={s.emptyCentre}><ReadError thing="the SKU aliases" error={error} shown={false} onRetry={onRetry} reading={reading} /></div>
  else if (!aliases) body = <GridLoadingOverlay rows={5} />
  else if (!rows.length) {
    body = (
      <div className={s.emptyCentre}>
        {q
          ? <GridNoRowsOverlay title="No alias matches" message="Clear the search to see every alias." action={{ label: 'Clear search', onClick: () => setQ('') }} />
          : <GridNoRowsOverlay title="No SKU aliases yet" message="An alias says which product a file means when its SKU is not ours (an Amazon SKU, an EAN, a supplier code)." />}
      </div>
    )
  } else body = <NexusGrid<AliasRow> domLayout="autoHeight" density="compact" rowData={shown} getRowId={ROW_ID} columnDefs={COLUMNS} defaultColDef={DEFAULT_COLDEF} context={context} suppressCellFocus={false} />

  return (
    <div className={s.cardBody}>
      <div className={s.addRow} role="group" aria-label="Add an alias">
        <Input touch={phone} size="sm" aria-label="New alias" placeholder="new alias" value={raw} onChange={(e) => setRaw(e.target.value)} />
        <Button size="sm" touch={phone} className={s.pickBtn} heldReason={held} onClick={() => setPicking(true)}>
          <Search size={13} aria-hidden /> {product ? <><span className={s.mono}>{product.sku}</span> <span className={s.sub}>{product.name}</span></> : 'Product SKU…'}
        </Button>
        <Button size="sm" touch={phone} heldReason={held ?? (saving ? 'Saving…' : !raw.trim() ? 'Type the alias first' : !product ? 'Pick the product first' : null)} onClick={() => void add()}><Plus size={14} aria-hidden /> Add</Button>
      </div>
      {refused && <Banner tone="danger" title="Not saved" onDismiss={() => setRefused(null)}>{refused}</Banner>}
      <GridCard
        toolbar={(
          <GridToolbar count={aliases ? <><b>{rows.length.toLocaleString('en-GB')}</b> {rows.length === 1 ? 'alias' : 'aliases'}{q ? ' match' : ''}</> : undefined}>
            <GridSearchSlot>
              <Input type="search" size="sm" aria-label="Search an alias, SKU or product" placeholder="Search an alias, SKU or product" leadingIcon={<Search size={13} aria-hidden />} value={q} onChange={(e) => { setQ(e.target.value); setPage(1) }} />
            </GridSearchSlot>
          </GridToolbar>
        )}
        footer={rows.length > 0 ? <AreaGridFooter offset={(page - 1) * pageSize} pageSize={pageSize} total={rows.length} onPage={(o) => setPage(Math.floor(o / pageSize) + 1)} onPageSize={(n) => { setPageSize(n); setPage(1) }} /> : undefined}
      >
        {body}
      </GridCard>
      {picking && <AssignDialog raw={raw} title="The product this alias means" phone={phone} onClose={() => setPicking(false)} onPick={(p) => { setProduct(p); setPicking(false) }} />}
      {deleting && (
        <Modal
          open
          size="sm"
          onClose={() => setDeleting(null)}
          title={`Delete the alias ${deleting.raw}?`}
          footer={<>
            <Button touch={phone} onClick={() => setDeleting(null)}>Keep it</Button>
            <Button touch={phone} variant="danger" heldReason={saving ? 'Deleting…' : held} onClick={() => void remove(deleting)}>Delete alias</Button>
          </>}
        >
          <p className={s.foot}>This alias will be removed. Future imports using this text will need to be matched again.</p>
        </Modal>
      )}
    </div>
  )
}
