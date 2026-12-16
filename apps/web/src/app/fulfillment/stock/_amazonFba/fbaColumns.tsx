'use client'

/**
 * ISR v2 ST-10 — the Amazon FBA sheet's columns (board S09): Product (thumbnail, title → the product window, SKU, an
 * "FBA" tag) · one column per Amazon market (Amazon's available, "n reserved" under it; "—" where the product has no
 * level there) · All FBA (with "+n on the way") · Ours (apart: own warehouses' available, never added) · What to send
 * (→ Outbound › FBA, the SKU's window). Every number is read only: no cell edits, no button writes.
 */
import { memo, type RefObject } from 'react'
import { ArrowRight } from 'lucide-react'
import { IdentityCell, SkuTag, numericColumn, type ColDef, type ICellRendererParams } from '@/design-system/grid'
import { Tag } from '@/design-system/primitives'
import Link from '@/lib/workspaces/Link'
import { n, type FbaMarket, type FbaRow } from './fbaModel'
import s from './amazonFba.module.css'

export interface FbaGridContext {
  productHref: (sku: string) => string
  sendHref: (sku: string) => string
}

type Cell = ICellRendererParams<FbaRow, unknown, { ref: RefObject<FbaGridContext> }>

const ProductCell = memo(function ProductCell({ data, context }: Cell) {
  const ctx = context?.ref.current
  if (!data || !ctx) return null
  const title = <Link href={ctx.productHref(data.sku)} className="nds-cell-title-link" scroll={false} title={`Open ${data.title}`} onClick={(e) => e.stopPropagation()}>{data.title}</Link>
  // SK-4a: the variant words after the SKU ("· Black · L"), as the board draws them.
  // The chip stands here: beside a long name it was squeezed to "F…".
  const sub = <><SkuTag>{data.sku}</SkuTag>{data.variantWords && <span className={s.variant}>· {data.variantWords}</span>}<span className={s.chips}><Tag tone="neutral">FBA</Tag></span></>
  return <IdentityCell image={data.thumbnailUrl} title={title} sub={sub} />
})

function MarketCell({ data, code }: { data: FbaRow | undefined; code: string }) {
  const c = data?.cells[code]
  if (!c) return <span className={s.none} aria-label="no stock level there">—</span>
  return (
    <span className={s.num}>
      <b>{n(c.available)}</b>
      {c.reserved > 0 && <span className={s.sub}>{n(c.reserved)} reserved</span>}
    </span>
  )
}

const AllCell = memo(function AllCell({ data }: Cell) {
  if (!data) return null
  return (
    <span className={s.num}>
      <b>{n(data.allFba)}</b>
      {data.onTheWay > 0 && <span className={s.sub}>+{n(data.onTheWay)} on the way</span>}
    </span>
  )
})

const SendCell = memo(function SendCell({ data, context }: Cell) {
  const ctx = context?.ref.current
  if (!data || !ctx) return null
  return (
    <Link href={ctx.sendHref(data.sku)} className={s.sendLink} onClick={(e) => e.stopPropagation()} aria-label={`What to send of ${data.sku} (Outbound › FBA)`}>
      What to send <ArrowRight size={12} aria-hidden />
    </Link>
  )
})

/** The columns for these markets (one per FBA location). */
export function fbaColumns(markets: readonly FbaMarket[]): ColDef<FbaRow>[] {
  return [
    { colId: 'product', headerName: 'Product', cellRenderer: ProductCell, minWidth: 260, flex: 1, lockVisible: true },
    ...markets.map((m): ColDef<FbaRow> => ({
      colId: `m:${m.code}`, headerName: m.label, width: 150, ...numericColumn,
      valueGetter: (p) => p.data?.cells[m.code]?.available ?? null,
      cellRenderer: (p: Cell) => <MarketCell data={p.data} code={m.code} />,
    })),
    { colId: 'all', headerName: 'All FBA', cellRenderer: AllCell, valueGetter: (p) => p.data?.allFba, width: 150, ...numericColumn },
    { colId: 'ours', headerName: 'Ours (apart)', valueGetter: (p) => p.data?.ours, width: 116, ...numericColumn, headerTooltip: 'Available in our own warehouses: shown apart, never added to Amazon’s numbers' },
    { colId: 'send', headerName: 'Links', cellRenderer: SendCell, width: 140, lockVisible: true },
  ]
}

export const FBA_DEFAULT_COLDEF: ColDef<FbaRow> = { sortable: false, resizable: true, suppressHeaderMenuButton: true }

export function fbaColumnSpecs(markets: readonly FbaMarket[]) {
  return fbaColumns(markets).map((c) => ({ key: c.colId as string, label: c.headerName as string, locked: c.colId === 'product' || c.colId === 'send' }))
}
