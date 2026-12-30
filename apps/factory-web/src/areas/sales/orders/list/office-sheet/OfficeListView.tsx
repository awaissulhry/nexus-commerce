'use client'

import { useCallback, useMemo, useRef, useState, type ReactNode } from 'react'
import { Pill } from '@nexus/ui/primitives'
import { EmptyState } from '@nexus/ui/components'
import { GridSheet, gridGeometry, type ColDef, type GridApi, type GridReadyEvent, type ICellRendererParams } from '@nexus/ui/grid'
import { LoadedRowsSelectionHeader } from '../../../../../lib/i18n/grid-parts'
import { FitGrid } from '../../../../../lib/grid-fit/FitGrid'
import { onOwnControl } from '../../../../../list-frame/model'
import { useLocale, useT } from '../../../../../lib/i18n/provider'
import { WithMessages } from '../../../../../record-panels/i18n'
import { ORDER_LIFE_NS } from '../../../../../lib/order-cells/words'
import { formatDayTime, formatNumber } from '../../../../../lib/i18n/format'
import type { Locale } from '../../../../../lib/i18n/locales'
import type { Translate } from '../../../../../lib/i18n/messages'
import { fixedDepartments, type Department } from '../../../../../lib/department/model'
import type { OrdersSheetOrder, OrdersSheetProps } from '../../../../../lib/orders-sheet/model'
import { isPhoneRoom, targetOf } from '../../../../../lib/orders-sheet/rows'
import { useRoomWidth } from '../../../../../lib/order-cells/use-room-width'
import { useCardsUntilTable } from '#table-or-cards'
import { Avatar } from '../../../../../lib/record-thread/parts/Avatar'
import { DeptDots } from '../../../../../lib/orders-sheet/view/DeptDots'
import { SheetCards } from '../../../../../lib/orders-sheet/view/SheetCards'
import { dayWords, ForYouChip, OrderPictureButton, SubjectLine, UnreadDot, WhereChip } from '../../../../../lib/orders-sheet/view/SheetCells'
import { SheetFilterTabs } from '../../../../../lib/orders-sheet/view/OrdersSheet'
import { BulkBand } from '../../../../../lib/orders-sheet/view/BulkBand'
import type { SheetRowRead } from './api'
import { customerNameOf, NS, orderKeyOf } from './map'
import { lateKeyOf } from '../../../../../lib/production/late'

/**
 * owb-of-wf2 (walk fix W3; prototype office.js officeOrders, its List): Sales › Orders, the List — the design's ONE plain table over the
 * same read as the Sheet: the same tabs with their counts and the view switch, then Order (its picture, number and subject) · Customer
 * (name and code) · Pieces · Where it is (the state, On hold, the problems, the department bar under it) · Promised (the day, Late) ·
 * Last change (the face and the time). A row is a door to its order (click, or Enter on the number); ticked rows take the Sheet's
 * bulk acts. On the DS grid (NexusGrid in a GridSheet); on a phone (its room under 640 px) the Sheet's own cards. No price.
 */

export interface ListRow {
  readonly key: string
  readonly order: OrdersSheetOrder
  readonly row: SheetRowRead
}

export interface ListContext {
  readonly t: Translate
  readonly locale: Locale
  readonly department: (no: number) => Department | null
  readonly onOpen: (target: string) => void
}

type CellParams = ICellRendererParams<ListRow, unknown, ListContext>

export interface OfficeListViewProps {
  readonly rows: readonly SheetRowRead[]
  readonly orders: readonly OrdersSheetOrder[]
  readonly filters: OrdersSheetProps['filters']
  readonly filtersEnd: ReactNode
  readonly bulk: OrdersSheetProps['bulk']
  readonly loading: boolean
  /** N33: in place of the list's own words when the filters keep no row. */
  readonly empty?: ReactNode
  readonly onOpen: (target: string) => void
}

/** The design's columns in its order (prototype office.js: the picture, Order · Customer · Pieces · Where it is · Promised · Last change). */
export const LIST_COLUMNS = Object.freeze([
  { id: 'picture', head: null },
  { id: 'order', head: 'part.head.order' },
  { id: 'customer', head: 'part.col.customer' },
  { id: 'pieces', head: 'part.col.pieces' },
  { id: 'where', head: 'part.col.where' },
  { id: 'promised', head: 'part.col.promised' },
  { id: 'lastChange', head: 'office.list.lastChange' },
] as const)

const COLUMN_LOOK: Readonly<Record<(typeof LIST_COLUMNS)[number]['id'], Omit<ColDef<ListRow>, 'colId' | 'headerName'>>> = Object.freeze({
  // owr-s2-40 (D3 a; prototype office.js:28 `td.pc` + orderPage(o, 46)): the front + back page 65 px + 10 px in + 2 px = 78
  picture: { width: 78, minWidth: 78, resizable: false, cellRenderer: PictureCell, cellClass: ['fw-osl-cell', 'fw-osl-piccell'] },
  order: { flex: 2, minWidth: 200, cellRenderer: OrderCell, cellClass: 'fw-osl-cell' },
  customer: { flex: 1.4, minWidth: 160, cellRenderer: CustomerCell, cellClass: 'fw-osl-cell' },
  pieces: { width: 96, minWidth: 72, type: 'rightAligned', cellRenderer: PiecesCell, cellClass: 'fw-osl-cell' },
  where: { flex: 1.6, minWidth: 200, cellRenderer: WhereCell, cellClass: 'fw-osl-cell' },
  promised: { flex: 1.1, minWidth: 140, cellRenderer: PromisedCell, cellClass: 'fw-osl-cell' },
  lastChange: { flex: 1.3, minWidth: 170, cellRenderer: LastChangeCell, cellClass: 'fw-osl-cell' },
})

const DEFAULT_COLUMN: ColDef<ListRow> = { sortable: false, resizable: true, suppressMovable: true, filter: false, suppressHeaderMenuButton: true, suppressHeaderContextMenu: true }

export function OfficeListView(props: OfficeListViewProps) {
  return (
    <WithMessages namespaces={[NS, ORDER_LIFE_NS, 'lists', 'department', 'record-picture']}>
      <List {...props} />
    </WithMessages>
  )
}

function List(props: OfficeListViewProps) {
  const t = useT(NS)
  const say = useT('department')
  const locale = useLocale()
  const { ref, value: narrow } = useRoomWidth(isPhoneRoom, false)
  const phone = useCardsUntilTable(narrow)
  const apiRef = useRef<GridApi<ListRow> | null>(null)
  const [selected, setSelected] = useState<readonly string[]>([])
  const propsRef = useRef(props)
  propsRef.current = props

  const rows = useMemo<ListRow[]>(() => {
    const read = new Map(props.rows.map((row) => [orderKeyOf(row), row]))
    return props.orders.flatMap((order) => {
      const row = read.get(order.key)
      return row ? [{ key: order.key, order, row }] : []
    })
  }, [props.rows, props.orders])
  const departments = useMemo(() => new Map(fixedDepartments(say).map((dept) => [dept.no, dept])), [say])
  const department = useCallback((no: number): Department | null => departments.get(no) ?? null, [departments])
  const onOpen = useCallback((target: string) => propsRef.current.onOpen(target), [])
  const context = useMemo<ListContext>(() => ({ t, locale, department, onOpen }), [t, locale, department, onOpen])

  const columnDefs = useMemo<ColDef<ListRow>[]>(() => LIST_COLUMNS.map((column) => ({ colId: column.id, headerName: column.head ? t(column.head) : '', ...COLUMN_LOOK[column.id] })), [t])
  const rowSelection = useMemo(() => ({ mode: 'multiRow', headerCheckbox: false, enableClickSelection: false }) as const, [])
  const selectionColumnDef = useMemo(() => ({ width: gridGeometry.selectColW, maxWidth: gridGeometry.selectColW, resizable: false, headerComponent: LoadedRowsSelectionHeader, headerName: t('office.list.selectAll'), pinned: 'left' as const }), [t])
  const getRowId = useCallback((params: { data: ListRow }) => params.data.key, [])
  const getRowClass = useCallback((params: { data?: ListRow }) => (params.data?.order.life === 'WITHDRAWN' ? 'fw-osl-row is-gone' : 'fw-osl-row'), [])
  // N15 (Session 3 PR 2): bold on a soft tint while something is new for this person (read again at every change of the row).
  const rowClassRules = useMemo(() => ({ 'is-unread': (params: { data?: ListRow }) => params.data?.order.unread === true }), [])
  const onGridReady = useCallback((event: GridReadyEvent<ListRow>) => {
    apiRef.current = event.api
  }, [])
  const onSelectionChanged = useCallback(() => setSelected(apiRef.current?.getSelectedRows().map((row) => row.key) ?? []), [])
  const clear = useCallback(() => {
    apiRef.current?.deselectAll()
    setSelected([])
  }, [])
  // The row is the order's door (the design: a row click opens the order); a click on its own buttons or its tick box does their job only.
  const onRowClicked = useCallback((event: { data?: ListRow; event?: Event | null }) => {
    const target = event.event?.target as Element | null | undefined
    if (!event.data || target?.closest?.('button, a, input, [role="checkbox"]')) return
    propsRef.current.onOpen(targetOf('open', event.data.key))
  }, [])
  const onCellKeyDown = useCallback((event: { data?: ListRow; event?: Event | null }) => {
    if ((event.event as KeyboardEvent | undefined)?.key === 'Enter' && event.data && !onOwnControl(event.event?.target as Element | null | undefined)) propsRef.current.onOpen(targetOf('open', event.data.key))
  }, [])

  const tabs = <SheetFilterTabs filters={props.filters} filtersEnd={props.filtersEnd} />
  // owr-s2-15 (look round 2, C-O6; prototype office.js `sheetBulk('office', list)` above the List's table): the Sheet's ONE band — each act
  // counts what it takes and holds at 0, Clear at the end.
  const bulkBar = <BulkBand selected={selected} bulk={props.bulk} onClear={clear} />

  return (
    <div className="fw-osl" ref={ref}>
      {phone ? (
        <div className="fw-osh-phonecard">
          {tabs}
          <SheetCards orders={props.orders} kind="office" t={t} locale={locale} onOpen={onOpen} department={department} loading={props.loading} empty={props.empty} />
        </div>
      ) : (
        <GridSheet
          density="cozy"
          gutter={0}
          toolbar={
            <>
              {tabs}
              {bulkBar}
            </>
          }
        >
          <FitGrid<ListRow>
            fill
            rows="media"
            rowData={rows}
            columnDefs={columnDefs}
            defaultColDef={DEFAULT_COLUMN}
            getRowId={getRowId}
            getRowClass={getRowClass}
            rowClassRules={rowClassRules}
            rowSelection={rowSelection}
            selectionColumnDef={selectionColumnDef}
            context={context}
            loading={props.loading && rows.length === 0}
            reloading={props.loading && rows.length > 0}
            emptyState={props.empty ?? <EmptyState title={t('office.list.empty')} />}
            onGridReady={onGridReady}
            onSelectionChanged={onSelectionChanged}
            onRowClicked={onRowClicked}
            onCellKeyDown={onCellKeyDown}
          />
        </GridSheet>
      )}
    </div>
  )
}

// ---- the cells ------------------------------------------------------------------------------------------------------------------

export function PictureCell(params: CellParams) {
  const item = params.data
  if (!item) return null
  const number = item.order.number ?? params.context.t('part.noNumber')
  return <OrderPictureButton order={item.order} number={number} onOpen={() => params.context.onOpen(targetOf('picture', item.key))} t={params.context.t} />
}

export function OrderCell(params: CellParams) {
  const item = params.data
  if (!item) return null
  const { t } = params.context
  const number = item.order.number ?? t('part.noNumber')
  return (
    <span className="fw-osl-two">
      <button type="button" className="fw-osh-door fw-osh-number" onClick={() => params.context.onOpen(targetOf('open', item.key))} title={t('part.open', { number })}>
        <UnreadDot order={item.order} t={t} />
        {number}
      </button>
      <SubjectLine order={item.order} t={t} className="fw-osl-sub" />
    </span>
  )
}

export function CustomerCell(params: CellParams) {
  const item = params.data
  if (!item) return null
  return (
    <span className="fw-osl-two">
      <span className="fw-osh-strong fw-osh-ell">{customerNameOf(item.row.party) /* owr-s2-37b: the short name (C-name) */}</span>
      <span className="fw-osh-code">{item.row.party.code}</span>
    </span>
  )
}

export function PiecesCell(params: CellParams) {
  const item = params.data
  if (!item) return null
  return <span className="fw-osl-numv">{formatNumber(item.order.pieces, params.context.locale)}</span>
}

export function WhereCell(params: CellParams) {
  const item = params.data
  if (!item) return null
  const { t } = params.context
  const { order, row } = item
  return (
    <span className="fw-osl-two">
      <span className="fw-osl-line">
        {/* owr-s2-15 (prototype office.js officeOrders `lifeChip(o)`): the department now for an order in production, else the life word */}
        <WhereChip order={order} department={params.context.department} />
        {order.where?.held && <Pill tone="warning">{t('part.onHold')}</Pill>}
        <ForYouChip order={order} onOpen={params.context.onOpen} />
        {row.news.problems > 0 && <Pill tone="danger">{t('office.chip.problems', { count: row.news.problems })}</Pill>}
      </span>
      {order.departments && order.departments.length > 0 && (
        <span className="fw-osl-dept">
          <DeptDots steps={order.departments} department={params.context.department} />
        </span>
      )}
    </span>
  )
}

export function PromisedCell(params: CellParams) {
  const item = params.data
  if (!item) return null
  const { t, locale } = params.context
  const { order } = item
  if (!order.promised || order.life === 'DRAFT' || order.life === 'SENT') return <span className="fw-osh-muted">—</span>
  return (
    <span className="fw-osl-line">
      {dayWords(order.promised, locale)}
      {order.late ? <Pill tone="danger">{t(lateKeyOf('part', order.late), { count: order.late.days })}</Pill> : null}
    </span>
  )
}

export function LastChangeCell(params: CellParams) {
  const change = params.data?.row.lastChange
  if (!change) return <span className="fw-osh-muted">—</span>
  const { t, locale } = params.context
  // owr-s2-39b step 1 (look round 7 C-name; prototype office.js officeOrders list: `custOf(o).name`): a change the customer made itself
  // names the customer by its SHORT name — the ONE rule (lib/order-cells/customer-name.ts) over the row's own party (the server names
  // the row's customer for its PARTNER / LINK changes, sheet.ts lastChangesOf), never the legal name.
  const name = change.by.kind === 'CUSTOMER' && params.data ? customerNameOf(params.data.row.party) : (change.by.name ?? (change.by.kind === 'FLOOR' ? t('office.list.byFloor') : t('office.list.bySystem')))
  return (
    <span className="fw-osl-who">
      <Avatar name={change.by.kind === 'OFFICE' || change.by.kind === 'CUSTOMER' ? name : null} kind={change.by.kind === 'CUSTOMER' ? 'organisation' : 'person'} size="sm" />
      <span className="fw-osl-two">
        <span className="fw-osh-strong fw-osh-ell">{name}</span>
        <span className="fw-osl-sub">{formatDayTime(change.at, { locale })}</span>
      </span>
    </span>
  )
}
