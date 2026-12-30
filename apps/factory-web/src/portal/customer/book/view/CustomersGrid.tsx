'use client'

import { memo, useCallback, useEffect, useMemo, useRef, type ReactNode } from 'react'
import Link from 'next/link'
import { CheckCheck, Eye, MapPin, Plus, Search, RotateCcw, X } from 'lucide-react'
import { Button, FilterChip, Input, Select } from '@nexus/ui/primitives'
import { EmptyState } from '@nexus/ui/components'
import {
  GridCard,
  GridFooterSpacer,
  GridFooterStrip,
  GridSearchSlot,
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
import { ListKeysInfo } from '../../../../list-frame/ListKeysInfo'
import { useRoomWidth } from '../../../../lib/order-cells/use-room-width'
import { useCardsUntilTable } from '#table-or-cards'
import { BOOK_KINDS, type BookCustomer, type BookKind } from '../api'
import { HiddenWords } from '../../designers/view/HiddenWords' // N22 (session 6)
import { addressLine, customerHref, deliveryAddress, isPhoneRoom, mainContact, orderHref, type KindFilter } from '../model'
import { BookInput } from './BookInput'
import { CustomerBlocks } from './CustomerBlocks'
import { CustomerPicture, TalkButtons } from './parts'
import { WhatsAppMark } from './WhatsAppMark'

/**
 * owr-s3-2 step 1 — YOUR CUSTOMERS, the grid (design `crm.js` custPage, round 37 widths): the DS NexusGrid in a GridCard (its rows set its
 * height: the page scrolls), a box on each row, the strip Customer · Contact · Address · Orders, the pinned first column "Name · kind ·
 * talk" (the letters picture as the door to the customer, the name typed, the kind, the three talk links — or "Bring back" in the
 * archive), typed cells that save themselves, the first row "Type a name to add a customer", the delivery address (or "+ Address": the
 * customer's People & addresses), its first order (picture + #n) and "+n". Widths 43 + 412 / 130 / 149 / 172 / 147 / 106 = 1159 px:
 * no sideways scroll at 1440 with the menu open. No fetch: the page answers every typed cell.
 *
 * owr-s3-8 (look C-1, C-3, C-19, the design's words "A wider window gives each column more room"): the columns after the pinned first
 * one grow with the room (flex, the design's width as their least), so a 1440 window shows no empty strip right of the grid; the strip
 * row wears the group's tint over a 2px rule and the column names stay plain (design `tr.strip` / `tr.heads`); the selection's actions
 * are a band of their own under the bar ("✓✓ n selected" … "× Clear", design bulkBar) — the bar keeps its search and chips; the first
 * row "Type a name to add a customer" stands in the archive too (design custPage: the N row always).
 */

export type CustomerCell = 'name' | 'contact' | 'phone' | 'email'

export interface CustomersContext {
  readonly t: Translate
  readonly prefix: string
  readonly archive: boolean
  readonly mayManage: boolean
  readonly pictures: ReadPictures | null
  readonly onNew: (name: string) => Promise<boolean>
  readonly onSet: (customer: BookCustomer, cell: CustomerCell, typed: string) => Promise<boolean>
  readonly onKind: (customer: BookCustomer, kind: BookKind) => void
  readonly onBack: (customer: BookCustomer) => void
}

type Row = { readonly key: string; readonly kind: 'N' } | { readonly key: string; readonly kind: 'E' } | { readonly key: string; readonly kind: 'P'; readonly customer: BookCustomer }
type Params = ICellRendererParams<Row, unknown, CustomersContext>

/** The widths after the box (43): the design's, with more for the name, the contact and the mail, so that Italian words and long names stand whole. */
export const CUSTOMER_WIDTHS = Object.freeze({ identity: 412, contact: 130, phone: 149, email: 172, address: 147, orders: 106 })

export interface CustomersGridProps {
  readonly t: Translate
  readonly customers: readonly BookCustomer[]
  readonly shown: readonly BookCustomer[]
  readonly counts: Readonly<Record<KindFilter, number>>
  readonly filter: KindFilter
  readonly onFilter: (filter: KindFilter) => void
  readonly query: string
  readonly onQuery: (query: string) => void
  readonly archive: boolean
  readonly archivedCount: number
  readonly onArchive: () => void
  readonly ordersLinked: number
  readonly saveWords: ReactNode
  /** The selection's actions (the band under the bar shows them, with the count and Clear); null: nothing selected. */
  readonly bulk: ReactNode
  readonly selectedCount: number
  readonly onSelected: (ids: readonly string[]) => void
  readonly context: Omit<CustomersContext, 't' | 'archive'>
}

const DEFAULT_COLUMN: ColDef<Row> = { sortable: false, resizable: true, suppressMovable: true, filter: false, suppressHeaderMenuButton: true, suppressHeaderContextMenu: true, editable: false }

/** A key typed in a control of a cell (an input, the kind, a link) stays with that control: the grid does not move on it. */
export const ownKeys = (params: { readonly event: KeyboardEvent }): boolean => {
  const target = params.event.target as HTMLElement | null
  if (!target) return false
  const tag = target.tagName
  if (tag === 'INPUT' || tag === 'SELECT' || tag === 'TEXTAREA') return true
  return (tag === 'A' || tag === 'BUTTON') && (params.event.key === 'Enter' || params.event.key === ' ')
}

export function CustomersGrid(props: CustomersGridProps) {
  const { t, shown, archive } = props
  const apiRef = useRef<GridApi<Row> | null>(null)
  const { ref, value: narrow } = useRoomWidth(isPhoneRoom, false)
  const phone = useCardsUntilTable(narrow)
  const rows = useMemo<Row[]>(() => {
    const list: Row[] = shown.map((customer) => ({ key: customer.id, kind: 'P', customer }))
    const head: Row[] = props.context.mayManage ? [{ key: 'N', kind: 'N' }] : []
    return [...head, ...(list.length > 0 ? list : [{ key: 'E', kind: 'E' } as Row])]
  }, [shown, props.context.mayManage])

  const context = useMemo<CustomersContext>(() => ({ ...props.context, t, archive }), [props.context, t, archive])
  useEffect(() => {
    const api = apiRef.current
    if (!api || api.isDestroyed()) return
    api.setGridOption('context', context)
    api.refreshCells({ force: true, suppressFlash: true })
  }, [context])

  const columnDefs = useMemo(() => {
    const cell = (id: 'contact' | 'phone' | 'email'): ColDef<Row> => ({
      colId: id,
      headerName: t(`grid.col.${id}`),
      flex: CUSTOMER_WIDTHS[id],
      minWidth: CUSTOMER_WIDTHS[id],
      cellRenderer: TypedCell,
      cellRendererParams: { cell: id },
      cellClass: 'fw-book-cell is-typed',
      suppressKeyboardEvent: ownKeys,
      // the new-customer row's hint runs over the five cells (design `colspan="5"`)
      colSpan: id === 'contact' ? (params) => (params.data?.kind === 'N' || params.data?.kind === 'E' ? 5 : 1) : undefined,
    })
    const bands: Array<ColGroupDef<Row>> = [
      {
        groupId: 'customer-band',
        headerName: t('grid.group.customer'),
        headerClass: groupToneClasses('slate'),
        children: [{ colId: 'identity', headerName: t('grid.col.identity'), pinned: 'left', lockPinned: true, width: CUSTOMER_WIDTHS.identity, minWidth: 240, cellRenderer: IdentityCell, cellClass: 'fw-book-cell is-id', suppressKeyboardEvent: ownKeys }],
      },
      { groupId: 'contact-band', headerName: t('grid.group.contact'), headerClass: groupToneClasses('blue'), children: [cell('contact'), cell('phone'), cell('email')] },
      {
        groupId: 'address-band',
        headerName: t('grid.group.address'),
        headerClass: groupToneClasses('emerald'),
        children: [{ colId: 'address', headerName: t('grid.col.address'), flex: CUSTOMER_WIDTHS.address, minWidth: CUSTOMER_WIDTHS.address, cellRenderer: AddressCell, cellClass: 'fw-book-cell', suppressKeyboardEvent: ownKeys }],
      },
      {
        groupId: 'orders-band',
        headerName: t('grid.group.orders'),
        headerClass: groupToneClasses('orange'),
        children: [{ colId: 'orders', headerName: t('grid.col.orders'), flex: CUSTOMER_WIDTHS.orders, minWidth: CUSTOMER_WIDTHS.orders, cellRenderer: OrdersCell, cellClass: 'fw-book-cell', suppressKeyboardEvent: ownKeys }],
      },
    ]
    // the column names stay plain (design `tr.heads`): only the strip row wears the group's tint (book.css draws its 2px rule)
    return bands
  }, [t])

  const pickable = useCallback((row: Row | undefined) => row?.kind === 'P', [])
  const rowSelection = useMemo(
    () => ({ mode: 'multiRow', checkboxes: (params: { data?: Row }) => pickable(params.data), headerCheckbox: false, enableClickSelection: false, isRowSelectable: (node: IRowNode<Row>) => pickable(node.data) }) as const,
    [pickable],
  )
  const selectionColumnDef = useMemo(() => ({ width: gridGeometry.selectColW, maxWidth: gridGeometry.selectColW, resizable: false, headerComponent: LoadedRowsSelectionHeader, pinned: 'left' as const }), [])
  const getRowId = useCallback((params: { data: Row }) => params.data.key, [])
  const getRowClass = useCallback((params: { data?: Row }) => (params.data ? `fw-book-row is-${params.data.kind.toLowerCase()}` : undefined), [])
  const onGridReady = useCallback((event: GridReadyEvent<Row>) => {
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
  // A customer that left the rows leaves the selection.
  useEffect(() => {
    const api = apiRef.current
    if (!api || api.isDestroyed()) return
    onSelectionChanged()
  }, [rows, onSelectionChanged])

  const keys = useMemo(() => [{ keys: ['↑', '↓', '←', '→'], does: t('keys.cells') }, { keys: ['↵'], does: t('keys.edit') }, { keys: ['⇧', 'click'], does: t('keys.pick') }], [t])
  const archiveChip = props.archivedCount > 0 || archive

  return (
    <div ref={ref} className="fw-book-room">
    <GridCard
      className="fw-book-card"
      toolbar={
        <GridToolbar
          wrap
          count={<span className="fw-book-count">{t('grid.count', { count: shown.length })}</span>}
          right={<span className="fw-bk-autosave">{props.saveWords}</span>}
        >
            <>
              {/* L1 (look row 8): the DS search slot — its field fills it, and book.css asks the DS's 340 px (the box was 230 px and cut
                  "Cercate un nome, un telefono, una città…" after "telefono" at 1280 and 1440) */}
              <GridSearchSlot>
                <Input
                  size="sm"
                  type="search"
                  leadingIcon={<Search size={14} aria-hidden />}
                  value={props.query}
                  onChange={(event) => props.onQuery(event.target.value)}
                  placeholder={t('grid.search')}
                  aria-label={t('grid.searchLabel')}
                  maxLength={60}
                />
              </GridSearchSlot>
              <span className="fw-book-chips" role="group" aria-label={t('grid.filters')}>
                {(['ALL', ...BOOK_KINDS] as const).map((kind) => (
                  <FilterChip key={kind} pressed={props.filter === kind} count={props.counts[kind]} onClick={() => props.onFilter(kind)}>
                    {t(`kinds.${kind}`)}
                  </FilterChip>
                ))}
                {archiveChip ? (
                  <FilterChip pressed={archive} count={props.archivedCount} onClick={props.onArchive} title={t('grid.archiveTip')}>
                    <Eye size={12} aria-hidden />
                    {t('grid.archive')}
                  </FilterChip>
                ) : null}
              </span>
            </>
        </GridToolbar>
      }
      footer={
        <GridFooterStrip>
          <span className="fw-book-footcount">{t('grid.foot', { customers: t('grid.count', { count: props.customers.length }), orders: t('grid.orders', { count: props.ordersLinked }) })}</span>
          <GridFooterSpacer />
          <span className="fw-book-footnote">
            <WhatsAppMark size={13} />
            {t('grid.talkNote')}
          </span>
          <ListKeysInfo keys={keys} />
        </GridFooterStrip>
      }
    >
      {props.bulk ? <BulkBand t={t} count={props.selectedCount} onClear={onClear}>{props.bulk}</BulkBand> : null}
      {phone ? (
        <CustomerBlocks customers={shown} context={context} />
      ) : (
      <FitGrid<Row>
        density="cozy"
        rowHeight={46}
        domLayout="autoHeight"
        className="fw-book-grid"
        suppressCellFocus={false}
        rowData={rows}
        columnDefs={columnDefs}
        defaultColDef={DEFAULT_COLUMN}
        getRowId={getRowId}
        getRowClass={getRowClass}
        rowSelection={rowSelection}
        selectionColumnDef={selectionColumnDef}
        context={context}
        emptyCells="blank"
        emptyState={<EmptyState title={t('grid.empty')} />}
        onGridReady={onGridReady}
        onSelectionChanged={onSelectionChanged}
      />
      )}
    </GridCard>
    </div>
  )
}

/**
 * owr-s3-8 (look C-3; design ui.js bulkBar): the selection's actions in a band of their own under the grid's bar — "✓✓ n selected", the
 * actions, and "× Clear" at its end. Both grids of the book draw it.
 */
export function BulkBand({ t, count, onClear, children }: { t: Translate; count: number; onClear: () => void; children: ReactNode }) {
  return (
    <div className="fw-book-bulkbar" role="toolbar" aria-label={t('grid.bulkLabel')}>
      <span className="fw-book-bulkn">
        <CheckCheck size={15} aria-hidden />
        {t('grid.selected', { count })}
      </span>
      {children}
      <span className="fw-book-grow" />
      <Button size="sm" variant="link" onClick={onClear}>
        <X size={14} aria-hidden />
        {t('grid.clear')}
      </Button>
    </div>
  )
}

// ---- the cells ---------------------------------------------------------------------------------------------------------------

const IdentityCell = memo(function IdentityCell(params: Params) {
  const row = params.data
  const ctx = params.context
  if (!row || !ctx) return null
  const { t } = ctx
  if (row.kind === 'E') return null
  if (row.kind === 'N') {
    return (
      <span className="fw-book-id is-new">
        <span className="fw-book-rb is-new" aria-hidden>
          <Plus size={12} />
        </span>
        <BookInput value="" label={t('grid.newRowLabel')} placeholder={t('grid.newRow')} strong clearOnCommit maxLength={60} cellKey="new" onCommit={(typed) => (typed ? ctx.onNew(typed) : false)} />
      </span>
    )
  }
  const customer = row.customer
  const contact = mainContact(customer)
  return (
    <span className="fw-book-id">
      <Link className="fw-book-avb" href={customerHref(ctx.prefix, customer.id)} aria-label={t('grid.open', { name: customer.name })} title={t('grid.openTip')}>
        <CustomerPicture customer={customer} px={30} />
      </Link>
      {ctx.mayManage ? (
        <BookInput value={customer.name} label={t('field.name')} strong maxLength={120} cellKey={`${customer.id}|name`} onCommit={(typed) => ctx.onSet(customer, 'name', typed)} />
      ) : (
        <span className="fw-book-name">{customer.name}</span>
      )}
      <Select size="xs" className="fw-book-kind" aria-label={t('grid.kindLabel')} value={customer.kind} disabled={!ctx.mayManage} onChange={(event) => ctx.onKind(customer, event.target.value as BookKind)}>
        {BOOK_KINDS.map((kind) => (
          <option key={kind} value={kind}>
            {t(`kind.${kind}`)}
          </option>
        ))}
      </Select>
      <span className="fw-book-qtalk">
        {ctx.archive ? (
          ctx.mayManage ? (
            <Button size="sm" onClick={() => ctx.onBack(customer)}>
              <RotateCcw size={14} aria-hidden />
              {t('grid.bringBack')}
            </Button>
          ) : null
        ) : (
          <TalkButtons customer={customer} person={contact} text="" subject="" />
        )}
      </span>
    </span>
  )
})

const TypedCell = memo(function TypedCell(params: Params & { cell: 'contact' | 'phone' | 'email' }) {
  const row = params.data
  const ctx = params.context
  if (!row || !ctx) return null
  const { t } = ctx
  if (row.kind === 'N') return params.cell === 'contact' ? <span className="fw-book-hint">{t('grid.newHint')}</span> : null
  if (row.kind === 'E') return params.cell === 'contact' ? <span className="fw-book-hint">{t('grid.empty')}</span> : null
  const customer = row.customer
  const contact = mainContact(customer)
  const value = (params.cell === 'contact' ? contact?.name : params.cell === 'phone' ? contact?.phone : contact?.email) ?? ''
  const label = t(`field.${params.cell}`)
  // N22 (session 6): the name stays; the phone and the e-mail say that they are hidden, and none of the three is typed.
  if (customer.detailsHidden && params.cell !== 'contact') return <HiddenWords>{t('people.hiddenByAdmin')}</HiddenWords>
  if (!ctx.mayManage || customer.detailsHidden) return <span className={value ? 'fw-book-text' : 'fw-book-text is-muted'}>{value || label}</span>
  return (
    <BookInput
      value={value}
      label={label}
      cellKey={`${customer.id}|${params.cell}`}
      maxLength={params.cell === 'email' ? 254 : params.cell === 'phone' ? 40 : 120}
      inputMode={params.cell === 'phone' ? 'tel' : params.cell === 'email' ? 'email' : undefined}
      onCommit={(typed) => ctx.onSet(customer, params.cell, typed)}
    />
  )
})

const AddressCell = memo(function AddressCell(params: Params) {
  const row = params.data
  const ctx = params.context
  if (!row || !ctx || row.kind !== 'P') return null
  const { t } = ctx
  if (row.customer.detailsHidden) return <HiddenWords>{t('people.hiddenByAdmin')}</HiddenWords> // N22 (session 6)
  const address = deliveryAddress(row.customer)
  if (!address) {
    return (
      <Button asChild size="sm" variant="link" className="fw-bk-addbtn">
        <Link href={customerHref(ctx.prefix, row.customer.id, 'people')}>
          <Plus size={14} aria-hidden />
          {t('grid.addAddress')}
        </Link>
      </Button>
    )
  }
  const line = addressLine(address)
  return (
    <span className="fw-book-addr">
      <MapPin size={14} aria-hidden />
      {line ? (
        <span className="fw-book-ell" title={line}>
          {line}
        </span>
      ) : (
        <span className="fw-book-ell is-muted">{t('grid.addressEmpty')}</span>
      )}
    </span>
  )
})

const OrdersCell = memo(function OrdersCell(params: Params) {
  const row = params.data
  const ctx = params.context
  if (!row || !ctx || row.kind !== 'P') return null
  const { t } = ctx
  const orders = row.customer.orders
  const first = orders[0]
  if (!first) return <span className="fw-book-small is-muted">{t('grid.noOrder')}</span>
  const order = first.order
  const number = order.yourNumber === null ? '#' : `#${order.yourNumber}`
  return (
    <span className="fw-book-orders">
      <Link className="fw-book-ochip" href={orderHref(ctx.prefix, order)} title={order.subject ?? undefined}>
        <RecordPicture source={order.recordType === 'SalesOrder' ? 'customerOrder' : 'customerRequest'} recordId={order.recordId} number={number} size="log" read={ctx.pictures} />
        <span>{number}</span>
      </Link>
      {orders.length > 1 ? (
        <span className="fw-book-small is-muted" title={t('grid.moreOrders', { count: orders.length - 1 })}>
          +{orders.length - 1}
        </span>
      ) : null}
    </span>
  )
})

