'use client'

/** The columns of the profit table: a product, and its sizes under it. "Not known" stands where the cost is missing, with the button that adds it. */
import { numericColumn, type ColDef, type ICellRendererParams } from '@/design-system/grid'
import { Button } from '@/design-system/primitives'
import Link from '@/lib/workspaces/Link'
import { RowIdentity } from '../../fulfillment/_ui/table/RowIdentity'
import type { ChildRowsControl } from '../../fulfillment/_ui/table/useChildRows'
import type { ProfitNumbers, ProfitProduct, ProfitSize } from '../_lib/answers'
import { count, euros, NOT_KNOWN, pct, plural, shortTitle } from '../_lib/words'
import { Euros, productHref } from '../_parts/parts'
import f from '../_parts/insights.module.css'
import s from './profit.module.css'

export interface ProfitRow { id: string; product: ProfitProduct; size?: ProfitSize; numbers: ProfitNumbers; kids?: ProfitRow[]; total?: string }
type P = ICellRendererParams<ProfitRow>
const right = numericColumn as ColDef<ProfitRow>

/** Prices are changed where all prices of a product stand, with Undo. */
export const priceHref = (p: Pick<ProfitProduct, 'productId'>) => (p.productId ? `/products/${encodeURIComponent(p.productId)}/edit/studio?tab=matrix` : '/pricing')

const moneyColumn = (id: string, headerName: string, width: number, get: (x: ProfitNumbers) => number, headerTooltip?: string): ColDef<ProfitRow> => ({
  colId: id, headerName, width, headerTooltip, ...right, valueGetter: (p) => (p.data ? get(p.data.numbers) : null),
  cellRenderer: (p: P) => (p.value === 0 ? <span className={f.quiet}>—</span> : <span title={euros(p.value as number)}>{euros(p.value as number)}</span>),
})

export function profitColumns(o: { tree: ChildRowsControl<ProfitRow>; low: number; /** The width of a column of money: what its longest sum needs, never less than the first number. */ room: (least: number, get: (x: ProfitNumbers) => number | null) => number; /** We paid labels of returns in these days: they get a column of their own. */ labels: boolean; onCost: (p: ProfitProduct) => void; heldPrice: string | null; heldCost: string | null }): ColDef<ProfitRow>[] {
  const money = (id: string, headerName: string, least: number, get: (x: ProfitNumbers) => number, tip?: string) => moneyColumn(id, headerName, o.room(least, get), get, tip)
  return [
    {
      colId: 'name', headerName: 'Product', flex: 1, minWidth: 176, valueGetter: (p) => p.data?.total ?? p.data?.product.name,
      cellRenderer: (p: P) => {
        const { product, size, total } = p.data!
        if (total) return <b>{total}</b>
        const href = productHref(size ? size.productId : product.productId)
        const name = size ? `Size ${size.size ?? size.sku}` : shortTitle(product.name)
        return (
          <RowIdentity tree={o.tree} row={p.data!} image={product.photo} noPhoto={!!size} title={href && !size ? <Link className={f.name} href={href} title={product.name}>{name}</Link> : <span className={f.name} title={size?.sku}>{name}</span>}
            sub={<span className="nds-cell-value-text">{size ? (size.why ? <span className={s.why}>{size.why}</span> : undefined) : product.why ? <span className={s.why}>{product.why}</span> : product.sizesWithoutCost > 0 && product.profit !== null ? <span className={f.unknown} title={product.sku ?? undefined}>{plural(product.sizesWithoutCost, 'size')} without a cost</span> : <span className={f.quiet}>{[product.sub, product.sku === product.name ? 'not a product in Nexus' : product.sku].filter(Boolean).join(' · ')}</span>}</span>} />
        )
      },
    },
    { colId: 'pieces', headerName: 'Pieces', width: 64, ...right, valueGetter: (p) => p.data?.numbers.pieces, valueFormatter: (p) => count(Number(p.value ?? 0)) },
    { ...money('sales', 'Sales', 78, (x) => x.sales), cellRenderer: (p: P) => (p.value === 0 && !p.data!.numbers.noRate ? <span className={f.quiet}>—</span> : <Euros cents={p.value as number} noRate={p.data!.numbers.noRate} />) },
    money('back', 'Refunds', 78, (x) => x.refunds),
    money('fees', 'Fees, post', 88, (x) => x.fees + x.shipping, 'Channel fees and shipping together'),
    ...(o.labels ? [money('labels', 'Return labels', 96, (x) => x.returnLabels, 'Labels of the way back that you paid, and the parcels with another size')] : []),
    money('ads', 'Ads', 70, (x) => x.ads),
    { colId: 'cost', headerName: 'Cost', width: o.room(78, (x) => x.goods), ...right, valueGetter: (p) => p.data?.numbers.goods, cellRenderer: (p: P) => { const v = p.data!.numbers.goods; return v === null ? <span className={f.unknown} title="No cost in Nexus">{NOT_KNOWN}</span> : v === 0 ? <span className={f.quiet}>—</span> : <>{euros(v)}</> } },
    {
      colId: 'profit', headerName: 'Profit, margin', width: o.room(108, (x) => x.profit), ...right, valueGetter: (p) => p.data?.numbers.profit,
      cellRenderer: (p: P) => {
        const { profit, margin, noRate } = p.data!.numbers
        if (profit === null && noRate) return <Euros cents={0} noRate={noRate} />
        if (profit === null) return <span className={f.unknown} title="Without the cost nobody knows the profit">{NOT_KNOWN}</span>
        return <span className={s.two2}><b className={s.profit} data-loss={profit < 0 || undefined}>{euros(profit)}</b>{margin !== null && <span className={s.margin} data-tone={margin < 0 ? 'bad' : margin < o.low ? 'warn' : undefined}>{pct(margin)}</span>}</span>
      },
    },
    {
      colId: 'do', headerName: '', width: 120, sortable: false,
      cellRenderer: (p: P) => {
        const { product, size, total } = p.data!
        if (total || size) return null
        if (product.sizesWithoutCost > 0) return <Button size="xs" variant="primary" heldReason={o.heldCost ?? (product.withoutCostIds.length ? null : 'This SKU is not a product in Nexus yet')} aria-label={`Add cost: ${shortTitle(product.name)}`} onClick={() => o.onCost(product)}>Add cost</Button>
        return o.heldPrice ? <Button size="xs" heldReason={o.heldPrice}>Change price</Button> : <Button size="xs" asChild><Link href={priceHref(product)} aria-label={`Change price: ${shortTitle(product.name)}`}>Change price</Link></Button>
      },
    },
  ]
}
