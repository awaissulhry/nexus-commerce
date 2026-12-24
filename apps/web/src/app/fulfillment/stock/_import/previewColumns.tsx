'use client'

/**
 * ISR v2 ST-16 — the preview sheet's columns (board S11): Product (→ the product window) · Qty (the field: Enter takes
 * it and goes to the next row, Esc puts it back, empty = "Qty empty") · Warehouse now → after · Channel now → after
 * ("(clamped)") · Follow · Buffer · Unit cost · Row (Change · Unchanged · Skipped · Qty empty · Error).
 */
import { memo, useEffect, useRef, useState, type KeyboardEvent, type RefObject } from 'react'
import { Lock } from 'lucide-react'
import { IdentityCell, SkuTag, numericColumn, rendererOwnsKeyboard, type ColDef, type ICellRendererParams } from '@/design-system/grid'
import { Input, Tag } from '@/design-system/primitives'
import Link from '@/lib/workspaces/Link'
import { moneyWords } from '../../_lib/money'
import { followWords, listingName, rowError, rowKind, rowTag, type ImportMode, type ImportTarget, type PreviewRow } from './importModel'
import s from './import.module.css'

export interface PreviewGridContext {
  target: ImportTarget
  mode: ImportMode
  productHref: (sku: string) => string
  /** Takes the typed Qty; false = not a whole number (the field keeps what was there). */
  onQty: (idx: number, text: string) => boolean
  /** Why a Qty cannot be edited now; null = it can. */
  held: string | null
}

type Cell = ICellRendererParams<PreviewRow, unknown, { ref: RefObject<PreviewGridContext> }>

function focusNext(idx: number) {
  const all = [...document.querySelectorAll<HTMLInputElement>('input[data-import-qty]')]
  const at = all.findIndex((el) => el.dataset.importQty === String(idx))
  const next = all[at + 1]
  if (next) { next.focus(); next.select() }
}

export function ProductView({ row, href }: { row: PreviewRow; href: string | null }) {
  const title = row.productName ?? row.raw
  return (
    <IdentityCell
      image={null}
      title={href
        ? <Link href={href} className="nds-cell-title-link" scroll={false} title={`Open ${title}`} onClick={(e) => e.stopPropagation()}>{title}</Link>
        : <span title={`Not matched: ${row.raw}`}>{title}</span>}
      sub={<SkuTag>{row.resolvedSku ?? row.raw}</SkuTag>}
    />
  )
}

const ProductCell = memo(function ProductCell({ data, context }: Cell) {
  const ctx = context?.ref.current
  if (!data || !ctx) return null
  return <ProductView row={data} href={data.resolvedSku ? ctx.productHref(data.resolvedSku) : null} />
})

/** The Qty field (also the phone card's). */
export function QtyField({ row, onQty, held, wide }: { row: PreviewRow; onQty: (idx: number, text: string) => boolean; held: string | null; wide?: boolean }) {
  const box = useRef<HTMLInputElement | null>(null)
  const shown = row._qtyEmpty ? '' : String(row.quantity)
  const [text, setText] = useState(shown)
  useEffect(() => { if (document.activeElement !== box.current) setText(shown) }, [shown])
  const commit = () => { if (text !== shown && !onQty(row._idx, text)) setText(shown) }
  const onKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Enter') { e.preventDefault(); commit(); focusNext(row._idx) }
    else if (e.key === 'Escape') { e.preventDefault(); setText(shown); box.current?.blur() }
  }
  return (
    <Input
      ref={box}
      size={wide ? 'md' : 'sm'}
      touch={wide}
      inputMode="numeric"
      fieldClassName={`${wide ? s.phoneQty : s.qtyInput} ${row._qtyEmpty ? s.qtyEmpty : ''}`}
      aria-label={`Qty ${row.resolvedSku ?? row.raw}`}
      aria-invalid={row._qtyEmpty || undefined}
      data-import-qty={row._idx}
      value={text}
      placeholder="?"
      readOnly={!!held}
      title={held ?? undefined}
      onChange={(e) => setText(e.target.value)}
      onBlur={commit}
      onKeyDown={onKeyDown}
      onClick={(e) => e.stopPropagation()}
    />
  )
}

const QtyCell = memo(function QtyCell({ data, context }: Cell) {
  const ctx = context?.ref.current
  if (!data || !ctx) return null
  if (!data.productId) return <span className={s.muted}>{data.quantity}</span>
  return <QtyField row={data} onQty={ctx.onQty} held={ctx.held} />
})

/** "9 → 12" (the old number struck), "6" when it stays, "0 → ?" while the Qty is empty. */
export function FromTo({ from, to }: { from: number | null; to: number | null | '?' }) {
  if (from == null && to == null) return <span className={s.muted}>—</span>
  if (to === '?') return <span className={s.num}><span className={s.from}>{from ?? 0}</span> → <b>?</b></span>
  if (to == null || to === from) return <span className={s.num}>{from ?? to}</span>
  return <span className={s.num}><span className={s.from}>{from ?? 0}</span> → <b className={to < 0 ? s.danger : undefined}>{to}</b></span>
}

const WarehouseCell = memo(function WarehouseCell({ data, context }: Cell) {
  const ctx = context?.ref.current
  if (!data || !ctx) return null
  if (ctx.target === 'CHANNEL') return <span className={s.muted} title="Target Channel: the warehouse is not changed">not changed</span>
  return <FromTo from={data.currentWarehouseQty} to={data._qtyEmpty ? '?' : data.wouldBeWarehouseQty} />
})

/** "Amazon IT 7 → 10", one line per listing; the reason a row is skipped or refused; the warnings. */
export function ChannelLines({ row, target }: { row: PreviewRow; target: ImportTarget }) {
  const kind = rowKind(row, target)
  if (kind === 'error') return <span className={`${s.cellLines} ${s.danger}`}>{row._qtyEmpty ? 'Type a number or skip the errors: an empty Qty is never written as 0.' : rowError(row)}</span>
  if (kind === 'skipped') return <span className={s.lock}><Lock size={12} aria-hidden /> No product matched: never written</span>
  const lines = target === 'WAREHOUSE'
    ? [<span key="f" className={s.muted}>Listings follow the warehouse</span>]
    : row.channelListings.length
      ? row.channelListings.map((c) => (
        <span key={c.id} className={s.num}>
          {listingName(c)} {c.current === c.wouldBe ? <>{c.current}</> : <>{c.current} → <b>{c.wouldBe}</b></>}
          {c.clamped && <span className={s.sub}> (clamped at 0)</span>}
        </span>
      ))
      : [<span key="n" className={s.muted}>—</span>]
  return (
    <span className={s.cellLines}>
      {lines}
      {row.warnings.map((w) => <span key={w} className={`${s.sub} ${s.warn}`}>{w}</span>)}
    </span>
  )
}

const ChannelCell = memo(function ChannelCell({ data, context }: Cell) {
  const ctx = context?.ref.current
  if (!data || !ctx) return null
  return <ChannelLines row={data} target={ctx.target} />
})

export function FollowView({ raw }: { raw: string | undefined }) {
  const f = followWords(raw)
  if (!f) return <span className={s.muted}>—</span>
  return f.known ? <span>{f.words}</span> : <span className={s.warn} title="Not a Follow value: the server skips it (Follow, Pinned or Paused)">“{f.words}” not read</span>
}

const FollowCell = memo(function FollowCell({ data }: Cell) {
  return data ? <FollowView raw={data.follow} /> : null
})

export function BufferView({ value }: { value: number | undefined }) {
  if (value === undefined) return <span className={s.muted}>—</span>
  return Number.isFinite(value) && value >= 0 ? <span className={s.num}>{Math.trunc(value)}</span> : <span className={s.warn}>not a number</span>
}

const BufferCell = memo(function BufferCell({ data }: Cell) {
  return data ? <BufferView value={data.buffer} /> : null
})

const CostCell = memo(function CostCell({ data }: Cell) {
  if (!data) return null
  if (data.unitCost === undefined) return <span className={s.muted}>—</span>
  return Number.isFinite(data.unitCost) ? <span className={s.num}>{moneyWords(data.unitCost, 'EUR', { decimals: 'always' })}</span> : <span className={s.warn}>not a number</span>
})

const RowCell = memo(function RowCell({ data, context }: Cell) {
  const ctx = context?.ref.current
  if (!data || !ctx) return null
  const t = rowTag(data, ctx.target)
  return <Tag tone={t.tone}>{t.words}</Tag>
})

export const PREVIEW_COLUMNS: ColDef<PreviewRow>[] = [
  { colId: 'product', headerName: 'Product', cellRenderer: ProductCell, minWidth: 240, flex: 2 },
  { colId: 'qty', headerName: 'Qty', headerTooltip: 'SET: the count after. ADJUST: units to add (+) or remove (−).', cellRenderer: QtyCell, width: 96, suppressKeyboardEvent: rendererOwnsKeyboard },
  { colId: 'warehouse', headerName: 'Warehouse now → after', cellRenderer: WarehouseCell, width: 170 },
  { colId: 'channel', headerName: 'Channel now → after', cellRenderer: ChannelCell, minWidth: 240, flex: 2, wrapText: true, autoHeight: true },
  { colId: 'follow', headerName: 'Follow', cellRenderer: FollowCell, width: 110 },
  { colId: 'buffer', headerName: 'Buffer', cellRenderer: BufferCell, width: 90, ...numericColumn },
  { colId: 'cost', headerName: 'Unit cost', cellRenderer: CostCell, width: 104, ...numericColumn },
  { colId: 'row', headerName: 'Row', cellRenderer: RowCell, width: 120 },
]

export const PREVIEW_DEFAULT_COLDEF: ColDef<PreviewRow> = { sortable: false, resizable: true, suppressHeaderMenuButton: true }
