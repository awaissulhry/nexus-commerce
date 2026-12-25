'use client'

/**
 * ISR v2 ST-2 — the Overview's Matrix and Cards layouts (board S01 "Table · Matrix · Cards"). Both read
 * `/api/stock/by-product` with the page's page, rows per page, search and the supply Status filter's ids (SK-4b), and
 * both keep only the Location chip's warehouses (the old page showed every location whatever the chip said and read 500
 * rows: ST-1 §6.2 #8). Amazon FBA is its own locked column, never added to own available. Both show the supply status
 * with lane F's cell (`SupplyStatusCell`, the Table's own), never a copy.
 */
import { memo, useMemo, type RefObject } from 'react'
import { Lock } from 'lucide-react'
import { IdentityCell, NexusGrid, SkuTag, numericColumn, rendererOwnsKeyboard, type ColDef, type ICellRendererParams } from '@/design-system/grid'
import { Tag } from '@/design-system/primitives'
import Link from '@/lib/workspaces/Link'
import { SupplyStatusCell } from '../../_area/supply/StockSupplyParts'
import type { SupplyStore } from '../../_area/supply/useStockSupply'
import { cardChips, matrixCellWords, matrixSupplyRow, type MatrixRow, type MatrixView } from './overviewModel'
import s from './overview.module.css'

// Stable identities: an inline literal makes AG re-run its column model every render (GDS decision 12).
const MATRIX_ROW_ID = (p: { data: MatrixRow }) => p.data.id
const MATRIX_DEFAULT_COLDEF: ColDef<MatrixRow> = { sortable: false, resizable: true, suppressHeaderMenuButton: true }

interface MatrixCtx { productHref: (sku: string) => string }
type Cell = ICellRendererParams<MatrixRow, unknown, { ref: RefObject<MatrixCtx>; store: SupplyStore | null }>

const ProductCell = memo(function ProductCell({ data, context }: Cell) {
  const ctx = context?.ref.current
  if (!data || !ctx) return null
  return (
    <IdentityCell
      image={data.thumbnailUrl}
      title={<Link href={ctx.productHref(data.sku)} className="nds-cell-title-link" scroll={false}>{data.title}</Link>}
      sub={<SkuTag>{data.sku}</SkuTag>}
    />
  )
})

const SupplyMatrixCell = memo(function SupplyMatrixCell({ data, context }: Cell) {
  if (!data || !context) return null
  return context.store && <SupplyStatusCell store={context.store} row={matrixSupplyRow(data)} />
})

function LocationCell({ data, colDef }: Cell) {
  const code = colDef?.colId?.replace(/^loc:/, '') ?? ''
  if (!data) return null
  const c = data.cells[code] ?? null
  const w = matrixCellWords(c)
  const tone = c?.tone === 'bad' ? s.mBad : c?.tone === 'warn' ? s.mWarn : undefined
  return (
    <span className={s.mCell} title={c ? `${code}: ${w.main} available, ${w.sub}` : `${code}: not stocked here`}>
      <span className={tone}>{w.main}</span>
      <span className={s.mSub}>{w.sub}</span>
    </span>
  )
}

const FbaCell = ({ data }: Cell) => data
  ? <span className={s.fba} title="Amazon’s number, read only"><Lock size={11} aria-hidden />{data.fba.toLocaleString('en-GB')}</span>
  : null

export interface OverviewMatrixProps {
  view: MatrixView
  ctx: RefObject<MatrixCtx>
  /** The supply statuses (the page's `useStockSupply` store); null: this person may not see them. */
  store: SupplyStore | null
}

export function OverviewMatrix({ view, ctx, store }: OverviewMatrixProps) {
  const columns = useMemo<ColDef<MatrixRow>[]>(() => [
    { colId: 'product', headerName: 'Product', cellRenderer: ProductCell, minWidth: 280, flex: 2, pinned: 'left' },
    ...(store ? [{ colId: 'supply', headerName: 'Supply status', cellRenderer: SupplyMatrixCell, width: 184, minWidth: 176, suppressKeyboardEvent: rendererOwnsKeyboard }] : []),
    ...view.locations.map((l) => ({ colId: `loc:${l.code}`, headerName: l.code, headerTooltip: l.name, cellRenderer: LocationCell, minWidth: 130, flex: 1 })),
    { colId: 'own', headerName: 'Own available', valueGetter: (p) => p.data?.ownAvailable, width: 120, ...numericColumn },
    { colId: 'fba', headerName: 'Amazon FBA', cellRenderer: FbaCell, width: 120, ...numericColumn },
  ], [view.locations, store])
  const context = useMemo(() => ({ ref: ctx, store }), [ctx, store])
  return (
    <NexusGrid<MatrixRow>
      fill
      rows="two-line"
      density="compact"
      rowData={view.rows}
      getRowId={MATRIX_ROW_ID}
      columnDefs={columns}
      defaultColDef={MATRIX_DEFAULT_COLDEF}
      context={context}
    />
  )
}

export function OverviewCards({ view, productHref, store }: { view: MatrixView; productHref: (sku: string) => string; store: SupplyStore | null }) {
  return (
    <div className={s.cards}>
      {view.rows.map((r) => (
        <article key={r.id} className={s.card} aria-label={r.title}>
          <IdentityCell
            image={r.thumbnailUrl}
            title={<Link href={productHref(r.sku)} className="nds-cell-title-link" scroll={false}>{r.title}</Link>}
            sub={<SkuTag>{r.sku}</SkuTag>}
          />
          {store && <SupplyStatusCell store={store} row={matrixSupplyRow(r)} />}
          <div className={s.cardChips}>
            {cardChips(r).map((c) => (
              <Tag key={c.label} tone={c.tone === 'bad' ? 'danger' : c.tone === 'warn' ? 'warning' : 'neutral'} title={c.locked ? 'Amazon’s number, read only' : undefined}>
                {c.locked && <Lock size={10} aria-hidden />} {c.label}
              </Tag>
            ))}
          </div>
        </article>
      ))}
    </div>
  )
}
