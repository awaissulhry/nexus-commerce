'use client'

/** Purchase orders — the columns of the list and the fields of its phone card. */
import type { MutableRefObject } from 'react'
import { actionsColumn, type ColDef, type ICellRendererParams } from '@/design-system/grid'
import { Button } from '@/design-system/primitives'
import { AnswerCell, DueCell, InvoiceLine, MailCell, StatePill, Thumbs, TwoLines } from '../_buying/cells'
import { amount, HIDDEN, inEuroWords, madeWords, nextButton, plural } from '../_buying/buyingWords'
import type { OrderRow } from '../_buying/types'
import type { OrderActions } from '../_buying/useOrderActions'
import s from '../_buying/buying.module.css'

export const COLUMN_SPECS = [
  { key: 'po', label: 'Order', locked: true }, { key: 'supplier', label: 'Supplier' }, { key: 'state', label: 'State' }, { key: 'products', label: 'Products' }, { key: 'pieces', label: 'Pieces' },
  { key: 'total', label: 'Total' }, { key: 'sent', label: 'Sent and mail' }, { key: 'confirmed', label: 'Supplier said yes' }, { key: 'due', label: 'Due' }, { key: 'warehouse', label: 'Warehouse' }, { key: 'by', label: 'Made by' },
]
export const DEFAULT_COLUMNS = COLUMN_SPECS.slice(0, 9).map((c) => c.key)

export interface OrderVerbs extends Pick<OrderActions, 'run' | 'held'> { open: (id: string) => void; deleteForGood: (orders: OrderRow[]) => void; mayDelete: string | null }
type Cell = ICellRendererParams<OrderRow>

export const placeOf = (o: OrderRow) => o.warehouse?.city ?? o.warehouse?.name ?? 'No warehouse'
export const supplierLine = (o: OrderRow) => (o.supplier ? [o.supplier.country, o.supplier.contact ?? 'contact not known'].filter(Boolean).join(' · ') : 'Pick one to send it')

export function orderColumns(verbs: MutableRefObject<OrderVerbs>): ColDef<OrderRow>[] {
  const col = (colId: string, headerName: string, width: number, draw: (o: OrderRow) => React.ReactNode, extra: ColDef<OrderRow> = {}): ColDef<OrderRow> =>
    ({ colId, headerName, width, minWidth: width, sortable: false, suppressHeaderMenuButton: true, cellRenderer: ({ data }: Cell) => (data ? draw(data) : null), ...extra })
  const hidden = (key: string): ColDef<OrderRow> => ({ hide: !DEFAULT_COLUMNS.includes(key) })
  return [
    col('po', 'Order', 136, (o) => <span className={s.stack}><Button variant="link" inline onClick={() => verbs.current.open(o.id)}><b>{o.number}</b></Button><span className={s.sub}>{placeOf(o)}</span></span>, { pinned: 'left' }),
    col('supplier', 'Supplier', 152, (o) => <span className={s.stack}><span className={s.strong} title={o.supplier?.name}>{o.supplier?.name ?? 'No supplier'}</span><span className={s.sub}>{supplierLine(o)}</span></span>, { flex: 1.4 }),
    col('state', 'State', 164, (o) => <span className={s.stack}><span><StatePill o={o} /></span><InvoiceLine o={o} /></span>),
    col('products', 'Products', 106, (o) => <Thumbs products={o.products} count={o.productCount} max={2} />),
    col('pieces', 'Pieces', 86, (o) => <TwoLines right first={o.pieces.toLocaleString('en-GB')} second={plural(o.productCount, 'product')} />, { type: 'rightAligned' }),
    col('total', 'Total', 128, (o) => <TwoLines right hidden={o.totalCents === undefined} first={amount(o.totalCents, o.currency)} second={amount(o.totalCents) === HIDDEN ? null : inEuroWords(o.euroCents, o.currency)} />, { type: 'rightAligned' }),
    col('sent', 'Sent · mail', 180, (o) => <MailCell o={o} />, { flex: 1 }),
    col('confirmed', 'Supplier said yes', 132, (o) => <AnswerCell o={o} />),
    col('due', 'Due', 134, (o) => <DueCell o={o} />),
    col('warehouse', 'Warehouse', 120, placeOf, hidden('warehouse')),
    col('by', 'Made by', 220, (o) => madeWords(o.made), hidden('by')),
    { ...actionsColumn<OrderRow>({ primary: (row: OrderRow) => {
      const v = verbs.current
      if (row.deleted) return [
        { id: 'back', label: 'Restore', tone: 'primary', onClick: (o) => v.run(o), disabled: (o) => v.held(o), ariaLabel: (o) => `Restore ${o.number}` },
        { id: 'gone', label: 'Delete for good', tone: 'danger', onClick: (o) => v.deleteForGood([o]), disabled: () => v.mayDelete, ariaLabel: (o) => `Delete ${o.number} for good` },
      ]
      const b = nextButton(row)
      return [{ id: 'next', label: b.label, tone: b.main ? 'primary' : 'default', onClick: (o) => v.run(o), disabled: (o) => v.held(o), ariaLabel: () => `${b.label}: ${row.number}` }]
    } }) as ColDef<OrderRow> },
  ]
}

/** The same list as cards: the columns only name the places, the drawing is in OrdersClient's `fields`. */
export const CARD_COLUMNS: ColDef<OrderRow>[] = [['po', 'Order'], ['state', 'State'], ['order', 'Total'], ['sent', 'Sent'], ['said', 'Said yes'], ['due', 'Due'], ['do', 'Next step']].map(([colId, headerName]) => ({
  colId, headerName, valueGetter: colId === 'po' ? (x) => (x.data ? `${x.data.number} · ${x.data.supplier?.name ?? 'No supplier'}` : '') : undefined,
}))
