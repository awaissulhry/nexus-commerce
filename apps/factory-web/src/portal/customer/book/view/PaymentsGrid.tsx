'use client'

import { memo, useCallback, useEffect, useMemo, useRef, type ReactNode } from 'react'
import Link from 'next/link'
import { BarChart3, ChevronDown, ChevronRight, Plus, Truck } from 'lucide-react'
import { FilterChip } from '@nexus/ui/primitives'
import {
  GridCard,
  GridFooterSpacer,
  GridFooterStrip,
  GridToolbar,
  gridGeometry,
  groupToneClasses,
  type ColDef,
  type ColGroupDef,
  type GridApi,
  type GridReadyEvent,
  type ICellRendererParams,
  type IRowNode,
} from '@nexus/ui/grid'
import { LoadedRowsSelectionHeader } from '../../../../lib/i18n/grid-parts'
import { FitGrid } from '../../../../lib/grid-fit/FitGrid'
import type { Translate } from '../../../../lib/i18n/messages'
import { RecordPicture } from '../../../../lib/record-picture/view/RecordPicture'
import type { ReadPictures } from '../../../../lib/record-picture/cache'
import { StateChip } from '../../../../lib/order-cells/view/StateChip'
import { useRoomWidth } from '../../../../lib/order-cells/use-room-width'
import { useCardsUntilTable } from '#table-or-cards'
import { ListKeysInfo } from '../../../../list-frame/ListKeysInfo'
import type { BookCustomer, CustomerOrder, OrderRef } from '../api'
import { PAY_STATES, customerHref, isPhoneRoom, lastPayment, minorToTyped, salePlain, orderHref, type PayFilter, type PayTotals } from '../model'
import type { TalkKind } from '../words'
import { BookInput } from './BookInput'
import { BulkBand, ownKeys } from './CustomersGrid'
import { LockLine, PayBar, PayFlag, CustomerPicture } from './parts'
import { LinkSelect, PayActions, orderWords } from './pay-parts'
import { PaymentBlocks } from './PaymentBlocks'

/**
 * owr-s3-2 step 2 — PAYMENTS, the grid (design `crm.js` payPage; walk 31): the four KPI cards above it (the page draws them), the bar
 * "What your customers owe you" with the paid chips, the strip Customer · Orders · Money · Status · Do; a P row per customer (chevron,
 * letters 28, the name as a door to its Money tab, n orders, Sold, Received, Remaining — "€ n too much" when it paid too much —, the
 * flag and its bar, the last payment, "Payment received…" with the WhatsApp / e-mail reminder, or "Open Money"); a C row per linked
 * order ("Your order n", subject + life chip, "€ you sell it for" typed, the hint or "The factory sends it directly to …"); the row
 * "+ Link an order…"; the Totals row pinned under the rows; the foot. Widths 43 + 236 / 270 / 108 / 108 / 136 / 196 / 130 / 262.
 *
 * owr-s3-8 (look C-5): the money stands at the right of its cells (design `td.num`), "You sell it for" is a framed field (design `.pin2`),
 * only the strip row wears the group's tint (design `tr.strip`), and the selection's actions are the band under the bar (BulkBand).
 */

export interface PaymentsContext {
  readonly t: Translate
  readonly prefix: string
  readonly mayManage: boolean
  readonly pictures: ReadPictures | null
  readonly free: readonly OrderRef[]
  readonly totals: PayTotals
  readonly shut: ReadonlySet<string>
  readonly money: (minor: number) => string
  readonly day: (day: string, short?: boolean) => string
  readonly talk: (customer: BookCustomer, kind: TalkKind) => string
  readonly onToggle: (customerId: string) => void
  readonly onPay: (customer: BookCustomer) => void
  readonly onSale: (customer: BookCustomer, link: CustomerOrder, typed: string) => Promise<boolean>
  readonly onLink: (customer: BookCustomer, order: OrderRef) => void
}

export type PayRow =
  | { readonly key: string; readonly kind: 'P'; readonly customer: BookCustomer }
  | { readonly key: string; readonly kind: 'C'; readonly customer: BookCustomer; readonly link: CustomerOrder }
  | { readonly key: string; readonly kind: 'N'; readonly customer: BookCustomer }
  | { readonly key: string; readonly kind: 'E' }
  | { readonly key: string; readonly kind: 'T' }
type Params = ICellRendererParams<PayRow, unknown, PaymentsContext>

export const PAY_WIDTHS = Object.freeze({ identity: 236, order: 270, sold: 108, received: 108, remaining: 136, paid: 196, last: 130, do: 262 })
const TOTALS: PayRow[] = [{ key: 'T', kind: 'T' }]

/** The rows of the grid: a customer, then (open) its orders and its "Link an order…" row. */
export function payRowsOf(list: readonly BookCustomer[], shut: ReadonlySet<string>, free: readonly OrderRef[], mayManage: boolean): PayRow[] {
  if (list.length === 0) return [{ key: 'E', kind: 'E' }]
  return list.flatMap((customer): PayRow[] => {
    const head: PayRow = { key: customer.id, kind: 'P', customer }
    if (shut.has(customer.id)) return [head]
    const children: PayRow[] = customer.orders.map((link) => ({ key: `${customer.id}:${link.id}`, kind: 'C', customer, link }))
    const linkRow: PayRow[] = mayManage && free.length > 0 ? [{ key: `${customer.id}:link`, kind: 'N', customer }] : []
    return [head, ...children, ...linkRow]
  })
}

export interface PaymentsGridProps {
  readonly t: Translate
  readonly shown: readonly BookCustomer[]
  readonly all: number
  readonly counts: Readonly<Record<PayFilter, number>>
  readonly filter: PayFilter
  readonly onFilter: (filter: PayFilter) => void
  readonly bulk: ReactNode
  readonly selectedCount: number
  readonly onSelected: (ids: readonly string[]) => void
  readonly context: Omit<PaymentsContext, 't'>
}

const DEFAULT_COLUMN: ColDef<PayRow> = { sortable: false, resizable: true, suppressMovable: true, filter: false, suppressHeaderMenuButton: true, suppressHeaderContextMenu: true, editable: false, suppressKeyboardEvent: ownKeys }

export function PaymentsGrid(props: PaymentsGridProps) {
  const { t, shown } = props
  const apiRef = useRef<GridApi<PayRow> | null>(null)
  const { ref, value: narrow } = useRoomWidth(isPhoneRoom, false)
  const phone = useCardsUntilTable(narrow)
  const { shut, free, mayManage } = props.context
  const rows = useMemo(() => payRowsOf(shown, shut, free, mayManage), [shown, shut, free, mayManage])
  const context = useMemo<PaymentsContext>(() => ({ ...props.context, t }), [props.context, t])
  useEffect(() => {
    const api = apiRef.current
    if (!api || api.isDestroyed()) return
    api.setGridOption('context', context)
    api.refreshCells({ force: true, suppressFlash: true })
  }, [context])

  const columnDefs = useMemo(() => {
    const col = (id: keyof typeof PAY_WIDTHS, renderer: ColDef<PayRow>['cellRenderer'], extra: Partial<ColDef<PayRow>> = {}): ColDef<PayRow> => ({
      colId: id,
      headerName: t(`pay.col.${id}`),
      width: PAY_WIDTHS[id],
      minWidth: 70,
      cellRenderer: renderer,
      cellClass: ['sold', 'received', 'remaining'].includes(id) ? 'fw-book-cell is-num' : 'fw-book-cell',
      headerClass: ['sold', 'received', 'remaining'].includes(id) ? 'fw-book-head-num' : undefined,
      ...extra,
    })
    const bands: Array<ColGroupDef<PayRow>> = [
      { groupId: 'customer-band', headerName: t('pay.group.customer'), headerClass: groupToneClasses('slate'), children: [col('identity', PayIdentityCell, { pinned: 'left', lockPinned: true, minWidth: 200, cellClass: 'fw-book-cell is-id' })] },
      { groupId: 'orders-band', headerName: t('pay.group.orders'), headerClass: groupToneClasses('orange'), children: [col('order', OrderCell, { colSpan: (params) => (params.data?.kind === 'N' || params.data?.kind === 'E' ? 7 : 1) })] },
      {
        groupId: 'money-band',
        headerName: t('pay.group.money'),
        headerClass: groupToneClasses('emerald'),
        children: [
          col('sold', SoldCell),
          // An order's row says a sentence here, over five cells: it begins at the left, and it does not make the column of the sums wider.
          col('received', ReceivedCell, {
            colSpan: (params) => (params.data?.kind === 'C' ? 5 : 1),
            cellClass: (params) => (params.data?.kind === 'C' ? 'fw-book-cell' : 'fw-book-cell is-num'),
            maxWidth: 150,
          }),
          col('remaining', RemainingCell),
        ],
      },
      { groupId: 'status-band', headerName: t('pay.group.status'), headerClass: groupToneClasses('yellow'), children: [col('paid', PaidCell, { colSpan: (params) => (params.data?.kind === 'T' ? 3 : 1) }), col('last', LastCell)] },
      { groupId: 'do-band', headerName: t('pay.group.do'), headerClass: groupToneClasses('violet'), children: [col('do', DoCell)] },
    ]
    // the column names stay plain (design `tr.heads`): only the strip row wears the group's tint (book.css draws its 2px rule)
    return bands
  }, [t])

  const pickable = useCallback((row: PayRow | undefined) => row?.kind === 'P', [])
  const rowSelection = useMemo(
    () => ({ mode: 'multiRow', checkboxes: (params: { data?: PayRow }) => pickable(params.data), headerCheckbox: false, enableClickSelection: false, isRowSelectable: (node: IRowNode<PayRow>) => pickable(node.data) }) as const,
    [pickable],
  )
  const selectionColumnDef = useMemo(() => ({ width: gridGeometry.selectColW, maxWidth: gridGeometry.selectColW, resizable: false, headerComponent: LoadedRowsSelectionHeader, pinned: 'left' as const }), [])
  const getRowId = useCallback((params: { data: PayRow }) => params.data.key, [])
  const getRowClass = useCallback((params: { data?: PayRow }) => (params.data ? `fw-book-row is-${params.data.kind.toLowerCase()}` : undefined), [])
  const onGridReady = useCallback((event: GridReadyEvent<PayRow>) => {
    apiRef.current = event.api
  }, [])
  const onSelected = props.onSelected
  const onSelectionChanged = useCallback(() => {
    const api = apiRef.current
    if (!api) return
    onSelected(api.getSelectedRows().flatMap((row) => (row.kind === 'P' ? [row.customer.id] : [])))
  }, [onSelected])
  const onClear = useCallback(() => {
    const api = apiRef.current
    if (api && !api.isDestroyed()) api.deselectAll()
    onSelected([])
  }, [onSelected])
  useEffect(() => {
    const api = apiRef.current
    if (!api || api.isDestroyed()) return
    onSelectionChanged()
  }, [rows, onSelectionChanged])

  const keys = useMemo(() => [{ keys: ['↑', '↓', '←', '→'], does: t('keys.cells') }, { keys: ['↵'], does: t('keys.edit') }, { keys: ['⇧', 'click'], does: t('keys.pick') }], [t])

  return (
    <div ref={ref} className="fw-book-room">
      <GridCard
        className="fw-book-card"
        toolbar={
          <GridToolbar wrap count={<span className="fw-book-count">{t('pay.bar')}</span>} right={phone ? null : <LockLine>{t('pay.lock')}</LockLine>}>
            <span className="fw-book-chips" role="group" aria-label={t('pay.filters')}>
              {(['ALL', ...PAY_STATES] as const).map((state) => (
                <FilterChip key={state} pressed={props.filter === state} count={props.counts[state]} onClick={() => props.onFilter(state)}>
                  {t(`state.${state}`)}
                </FilterChip>
              ))}
            </span>
            {phone ? <LockLine>{t('pay.lock')}</LockLine> : null}
          </GridToolbar>
        }
        footer={
          <GridFooterStrip>
            <span className="fw-book-footcount">{t('grid.count', { count: props.all })}</span>
            <GridFooterSpacer />
            <LockLine>{t('pay.foot')}</LockLine>
            <ListKeysInfo keys={keys} />
          </GridFooterStrip>
        }
      >
        {props.bulk ? (
          <BulkBand t={t} count={props.selectedCount} onClear={onClear}>
            {props.bulk}
          </BulkBand>
        ) : null}
        {phone ? (
          <PaymentBlocks customers={shown} context={context} />
        ) : (
          <FitGrid<PayRow>
            density="cozy"
            rowHeight={46}
            domLayout="autoHeight"
            className="fw-book-grid"
            suppressCellFocus={false}
            rowData={rows}
            columnDefs={columnDefs}
            defaultColDef={DEFAULT_COLUMN}
            pinnedBottomRowData={TOTALS}
            getRowId={getRowId}
            getRowClass={getRowClass}
            rowSelection={rowSelection}
            selectionColumnDef={selectionColumnDef}
            context={context}
            emptyCells="blank"
            onGridReady={onGridReady}
            onSelectionChanged={onSelectionChanged}
          />
        )}
      </GridCard>
    </div>
  )
}

// ---- the cells ---------------------------------------------------------------------------------------------------------------

const Dash = () => <span className="fw-book-muted">—</span>

const PayIdentityCell = memo(function PayIdentityCell(params: Params) {
  const row = params.data
  const ctx = params.context
  if (!row || !ctx || row.kind === 'E') return null
  const { t } = ctx
  if (row.kind === 'T')
    return (
      <span className="fw-book-id is-total">
        <BarChart3 size={14} aria-hidden />
        <b>{t('pay.totals')}</b>
      </span>
    )
  if (row.kind === 'N')
    return (
      <span className="fw-book-id is-child">
        <span className="fw-book-rb is-new" aria-hidden>
          <Plus size={12} />
        </span>
        <LinkSelect customer={row.customer} context={ctx} />
      </span>
    )
  if (row.kind === 'C') {
    const order = row.link.order
    const number = orderWords(t, order)
    return (
      <span className="fw-book-id is-child">
        <span className="fw-book-rb is-c" aria-hidden>
          C
        </span>
        <RecordPicture source={order.recordType === 'SalesOrder' ? 'customerOrder' : 'customerRequest'} recordId={order.recordId} number={number} size="log" read={ctx.pictures} />
        <Link className="fw-book-door" href={orderHref(ctx.prefix, order)}>
          {number}
        </Link>
      </span>
    )
  }
  const customer = row.customer
  const shut = ctx.shut.has(customer.id)
  return (
    <span className="fw-book-id">
      <button type="button" className="fw-book-chev" onClick={() => ctx.onToggle(customer.id)} aria-label={shut ? t('pay.show') : t('pay.hide')} aria-expanded={!shut}>
        {shut ? <ChevronRight size={14} aria-hidden /> : <ChevronDown size={14} aria-hidden />}
      </button>
      <CustomerPicture customer={customer} px={28} />
      <Link className="fw-book-door is-strong fw-book-ell" href={customerHref(ctx.prefix, customer.id, 'money')}>
        {customer.name}
      </Link>
    </span>
  )
})

const OrderCell = memo(function OrderCell(params: Params) {
  const row = params.data
  const ctx = params.context
  if (!row || !ctx) return null
  const { t } = ctx
  if (row.kind === 'E') return <span className="fw-book-hint">{t('grid.empty')}</span>
  if (row.kind === 'P') return <span className="fw-book-small is-muted">{t('grid.orders', { count: row.customer.orders.length })}</span>
  if (row.kind !== 'C') return null
  const order = row.link.order
  return (
    <span className="fw-book-paysub">
      {order.subject ? (
        <span className="fw-book-ell" title={order.subject}>
          {order.subject}
        </span>
      ) : null}
      <StateChip life={order.life} note={order.lifeNote} />
    </span>
  )
})

const SoldCell = memo(function SoldCell(params: Params) {
  const row = params.data
  const ctx = params.context
  if (!row || !ctx) return null
  if (row.kind === 'T') return <b>{ctx.money(ctx.totals.sold)}</b>
  if (row.kind === 'P') return row.customer.money && row.customer.money.sold > 0 ? <b>{ctx.money(row.customer.money.sold)}</b> : <Dash />
  if (row.kind !== 'C') return null
  const { t } = ctx
  const link = row.link
  const label = t('pay.sellForLabel', { order: orderWords(t, link.order) })
  if (!ctx.mayManage) return link.saleAmount == null ? <Dash /> : <span>{ctx.money(link.saleAmount)}</span>
  return (
    <span className="fw-book-pin2">
      <BookInput value={minorToTyped(link.saleAmount)} plain={salePlain} label={label} placeholder={t('pay.sellForPh')} prefix="€" inputMode="decimal" maxLength={24} className="fw-book-num fw-money-input" cellKey={`${link.id}|sale`} onCommit={(typed) => ctx.onSale(row.customer, link, typed)} />
    </span>
  )
})

const ReceivedCell = memo(function ReceivedCell(params: Params) {
  const row = params.data
  const ctx = params.context
  if (!row || !ctx) return null
  const { t } = ctx
  if (row.kind === 'T') return <b>{ctx.money(ctx.totals.received)}</b>
  if (row.kind === 'P') return row.customer.money && row.customer.money.received > 0 ? <span>{ctx.money(row.customer.money.received)}</span> : <Dash />
  if (row.kind !== 'C') return null
  if (row.link.saleAmount == null) return <span className="fw-book-small is-muted">{t('pay.sellForHint')}</span>
  if (row.link.deliverTo)
    return (
      <span className="fw-book-small is-muted fw-book-icoline">
        <Truck size={13} aria-hidden />
        {t('pay.direct', { name: row.customer.name })}
      </span>
    )
  return null
})

const RemainingCell = memo(function RemainingCell(params: Params) {
  const row = params.data
  const ctx = params.context
  if (!row || !ctx) return null
  const { t } = ctx
  if (row.kind === 'T') return <b className="fw-book-owe">{ctx.money(ctx.totals.owed)}</b>
  if (row.kind !== 'P') return null
  const money = row.customer.money
  if (!money || (money.sold === 0 && money.received === 0)) return <Dash />
  if (money.over > 0)
    return (
      <span className="fw-book-over" title={t('pay.tooMuchTip', { amount: ctx.money(money.over) })}>
        {t('pay.tooMuch', { amount: ctx.money(money.over) })}
      </span>
    )
  return <b className={money.open > 0 ? 'fw-book-owe' : undefined}>{ctx.money(Math.max(0, money.open))}</b>
})

const PaidCell = memo(function PaidCell(params: Params) {
  const row = params.data
  const ctx = params.context
  if (!row || !ctx) return null
  if (row.kind === 'T') return ctx.totals.over > 0 ? <span className="fw-book-small fw-book-over">{ctx.t('pay.overTotal', { amount: ctx.money(ctx.totals.over) })}</span> : null
  if (row.kind !== 'P') return null
  return (
    <span className="fw-book-paid">
      <PayFlag money={row.customer.money} />
      <PayBar money={row.customer.money} />
    </span>
  )
})

const LastCell = memo(function LastCell(params: Params) {
  const row = params.data
  const ctx = params.context
  if (!row || !ctx || row.kind !== 'P') return null
  const last = lastPayment(row.customer.payments)
  return last ? <span className="fw-book-small">{`${ctx.day(last.paidOn, true)} · ${ctx.money(last.amount)}`}</span> : <Dash />
})

const DoCell = memo(function DoCell(params: Params) {
  const row = params.data
  const ctx = params.context
  if (!row || !ctx || row.kind !== 'P') return null
  return <PayActions customer={row.customer} context={ctx} />
})
