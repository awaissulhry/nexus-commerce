'use client'

import { useCallback, useMemo, useRef, useState, type ReactNode } from 'react'
import { Clock, ShoppingBag, X } from 'lucide-react'
import { Pill } from '@nexus/ui/primitives'
import { EmptyState } from '@nexus/ui/components'
import { GridSheet, gridGeometry, type ColDef, type GridApi, type GridReadyEvent, type ICellRendererParams } from '@nexus/ui/grid'
import { LoadedRowsSelectionHeader } from '../../../../lib/i18n/grid-parts'
import { FitGrid } from '../../../../lib/grid-fit/FitGrid'
import { onOwnControl } from '../../../../list-frame/model'
import { useLocale, useT } from '../../../../lib/i18n/provider'
import type { Locale } from '../../../../lib/i18n/locales'
import type { Translate } from '../../../../lib/i18n/messages'
import { WithMessages } from '../../../../record-panels/i18n'
import { ORDER_LIFE_NS } from '../../../../lib/order-cells/words'
import { fixedDepartments, type Department } from '../../../../lib/department/model'
import type { OrdersSheetOrder, OrdersSheetProps } from '../../../../lib/orders-sheet/model'
import { isPhoneRoom, pickable, SHEET_NS, targetOf, type SheetRow } from '../../../../lib/orders-sheet/rows'
import { useRoomWidth } from '../../../../lib/order-cells/use-room-width'
import { useCardsUntilTable } from '#table-or-cards'
import { DeptDots } from '../../../../lib/orders-sheet/view/DeptDots'
import { SheetCards } from '../../../../lib/orders-sheet/view/SheetCards'
import { dayWords, OrderPictureButton, SubjectLine, UnreadDot, WhereChip } from '../../../../lib/orders-sheet/view/SheetCells'
import { SheetFilterTabs } from '../../../../lib/orders-sheet/view/OrdersSheet'
import { BulkBand } from '../../../../lib/orders-sheet/view/BulkBand'
import { useChangeLogWords } from '../../../../lib/change-log/words'
import { actionWordKeyOf, shortWhenOf } from '../../../../lib/change-log/model'
import { NS } from '../model'
import '../list.css'

/**
 * owr-s2-15 (look round 2, C-P2; prototype portal.js portalOrders, the List; v2.css `.ogrid`) — the customer's Orders › List as the design:
 * the SAME card as the Sheet — the tab row (All · In work · Shipped · Delivered, each with its count) with "Sheet · List" at its right,
 * the Sheet's ONE bulk band when orders are ticked (Send the drafts… · Delete the drafts · For your customer… · Export), then the plain
 * table: tick · the picture (no head) · Order (the customer's own number, a door, over the subject) · Pieces · Where it is (the chip — the
 * department now, else one life word — Late, the department bar under it) · Promised · Last news. No groups band, no search of its own,
 * no column menus, no foot. A row is a door to its order. On a phone (its room under 640 px) the Sheet's own cards, the tabs only.
 * Fed by the same rows as the Sheet (this page's adapter); NEVER a price, an office series, a worker.
 */

export interface PortalListFacts {
  /** The newest line of the order's log the customer reads (the read's `lastNews`); null: none yet ("—"). */
  readonly lastNews: { readonly action: string; readonly at: string } | null
  /** The order waits past its promised day (the read's LATE wait). */
  readonly late: boolean
  /** The factory said no to it. */
  readonly refused?: boolean
}

export interface PortalListViewProps {
  readonly orders: readonly OrdersSheetOrder[]
  readonly factsOf: (key: string) => PortalListFacts
  readonly filters: OrdersSheetProps['filters']
  readonly filtersEnd: ReactNode
  readonly bulk: OrdersSheetProps['bulk']
  readonly bulkSlot?: (keys: readonly string[]) => ReactNode
  /** The customer's word for Late (the page's sheet words, `ordersSheet.waits.LATE`). */
  readonly lateWord: string
  /** Its word for an order the factory refused. */
  readonly refusedWord: string
  readonly loading: boolean
  readonly onOpen: (target: string) => void
  /** At the end of a row: the one button that waits and the order's menu (`touch`: a phone's row). */
  readonly actsOf?: (order: OrdersSheetOrder, touch: boolean) => ReactNode
  /** N33: what an empty list says in place of its own words ("No rows with these filters", with Clear). */
  readonly empty?: ReactNode
}

interface ListItem {
  readonly key: string
  readonly order: OrdersSheetOrder
}

interface ListContext {
  readonly t: Translate
  readonly words: Translate
  readonly log: { readonly t: Translate; readonly when: (at: string) => string }
  readonly locale: Locale
  readonly department: (no: number) => Department | null
  readonly factsOf: (key: string) => PortalListFacts
  readonly lateWord: string
  readonly refusedWord: string
  readonly onOpen: (target: string) => void
  readonly actsOf: (order: OrdersSheetOrder) => ReactNode
}

type CellParams = ICellRendererParams<ListItem, unknown, ListContext>

/** The design's columns in its order (prototype portal.js: the picture, Order · Pieces · Where it is · Promised · Last news). */
export const PORTAL_LIST_COLUMNS = Object.freeze(['picture', 'order', 'pieces', 'where', 'promised', 'lastNews', 'acts'] as const)

const DEFAULT_COLUMN: ColDef<ListItem> = { sortable: false, resizable: true, suppressMovable: true, filter: false, suppressHeaderMenuButton: true, suppressHeaderContextMenu: true }

export function PortalListView(props: PortalListViewProps) {
  return (
    <WithMessages namespaces={[SHEET_NS, NS, ORDER_LIFE_NS, 'lists', 'department', 'record-picture', 'change-log']}>
      <List {...props} />
    </WithMessages>
  )
}

function List(props: PortalListViewProps) {
  const t = useT(SHEET_NS)
  const words = useT(NS)
  const say = useT('department')
  const lists = useT('lists')
  const log = useChangeLogWords()
  const locale = useLocale()
  const { ref, value: narrow } = useRoomWidth(isPhoneRoom, false)
  const phone = useCardsUntilTable(narrow)
  const apiRef = useRef<GridApi<ListItem> | null>(null)
  const [selected, setSelected] = useState<readonly string[]>([])
  const propsRef = useRef(props)
  propsRef.current = props

  const rows = useMemo<ListItem[]>(() => props.orders.map((order) => ({ key: order.key, order })), [props.orders])
  const departments = useMemo(() => new Map(fixedDepartments(say).map((dept) => [dept.no, dept])), [say])
  const department = useCallback((no: number): Department | null => departments.get(no) ?? null, [departments])
  const onOpen = useCallback((target: string) => propsRef.current.onOpen(target), [])
  const factsOf = useCallback((key: string) => propsRef.current.factsOf(key), [])
  const { lateWord, refusedWord } = props
  const actsOf = useCallback((order: OrdersSheetOrder) => propsRef.current.actsOf?.(order, false) ?? null, [])
  const context = useMemo<ListContext>(() => ({ t, words, log: { t: log.t, when: log.when }, locale, department, factsOf, lateWord, refusedWord, onOpen, actsOf }), [t, words, log.t, log.when, locale, department, factsOf, lateWord, refusedWord, onOpen, actsOf])

  const columnDefs = useMemo<ColDef<ListItem>[]>(
    () => [
      // prototype portal.js: `<th></th>` — the picture's column has no head (its name is said to a screen reader only)
      // owr-s2-40 (D3 a; prototype portal.js:22 `td.pc` + orderPage(o, 52)): the front + back page 74 px + 10 px in + 2 px = 86
      { colId: 'picture', headerName: '', headerTooltip: words('col.picture'), width: 86, minWidth: 86, resizable: false, cellRenderer: PictureCell, cellClass: ['fw-pol-cell', 'fw-pol-piccell'] },
      { colId: 'order', headerName: t('part.head.order'), flex: 2, minWidth: 200, cellRenderer: OrderCell, cellClass: 'fw-pol-cell' },
      { colId: 'pieces', headerName: t('part.col.pieces'), width: 110, minWidth: 90, cellRenderer: PiecesCell, cellClass: 'fw-pol-cell' },
      { colId: 'where', headerName: t('part.col.where'), flex: 1.6, minWidth: 190, cellRenderer: WhereCell, cellClass: 'fw-pol-cell' },
      { colId: 'promised', headerName: t('part.col.promised'), width: 130, minWidth: 110, cellRenderer: PromisedCell, cellClass: 'fw-pol-cell' },
      { colId: 'lastNews', headerName: words('col.lastNews'), flex: 1.4, minWidth: 110, cellRenderer: LastNewsCell, cellClass: 'fw-pol-cell' },
      { colId: 'acts', headerName: '', headerTooltip: words('col.acts'), width: 168, minWidth: 150, resizable: false, cellRenderer: ActsCell, cellClass: ['fw-pol-cell', 'fw-pol-actcell'] },
    ],
    [t, words],
  )
  const rowSelection = useMemo(() => ({ mode: 'multiRow', headerCheckbox: false, enableClickSelection: false, checkboxes: (params: { data?: ListItem }) => pickable(rowOf(params.data)), isRowSelectable: (node: { data?: ListItem }) => pickable(rowOf(node.data)) }) as const, [])
  const selectionColumnDef = useMemo(() => ({ width: gridGeometry.selectColW, maxWidth: gridGeometry.selectColW, resizable: false, headerComponent: LoadedRowsSelectionHeader, headerName: lists('selectAll'), pinned: 'left' as const }), [lists])
  const getRowId = useCallback((params: { data: ListItem }) => params.data.key, [])
  const getRowClass = useCallback((params: { data?: ListItem }) => (params.data?.order.life === 'WITHDRAWN' && !propsRef.current.factsOf(params.data.key).refused ? 'fw-pol-row is-gone' : 'fw-pol-row'), [])
  // N15 (Session 3 PR 2): bold on a soft tint while something is new for this person (read again at every change of the row).
  const rowClassRules = useMemo(() => ({ 'is-unread': (params: { data?: ListItem }) => params.data?.order.unread === true }), [])
  const onGridReady = useCallback((event: GridReadyEvent<ListItem>) => {
    apiRef.current = event.api
  }, [])
  const onSelectionChanged = useCallback(() => setSelected(apiRef.current?.getSelectedRows().map((row) => row.key) ?? []), [])
  const clear = useCallback(() => {
    apiRef.current?.deselectAll()
    setSelected([])
  }, [])
  // The row is the order's door (prototype portal.js `<tr data-act="go">`); its own buttons and its tick box do their own job only.
  const onRowClicked = useCallback((event: { data?: ListItem; event?: Event | null }) => {
    const target = event.event?.target as Element | null | undefined
    if (!event.data || target?.closest?.('button, a, input, [role="checkbox"]')) return
    propsRef.current.onOpen(targetOf('open', event.data.key))
  }, [])
  const onCellKeyDown = useCallback((event: { data?: ListItem; event?: Event | null }) => {
    if ((event.event as KeyboardEvent | undefined)?.key === 'Enter' && event.data && !onOwnControl(event.event?.target as Element | null | undefined)) propsRef.current.onOpen(targetOf('open', event.data.key))
  }, [])

  const bulkBar = <BulkBand selected={selected} bulk={props.bulk} slot={props.bulkSlot && selected.length > 0 ? props.bulkSlot(selected) : null} onClear={clear} />

  return (
    <div className="fw-pol" ref={ref}>
      {phone ? (
        <div className="fw-osh-phonecard">
          {/* prototype q-portal.css:42 `.app.portal .tabrow .viewsw{display:none}` under 720 px: the tabs only */}
          <SheetFilterTabs filters={props.filters} />
          <SheetCards orders={props.orders} kind="portal" t={t} locale={locale} onOpen={onOpen} department={department} loading={props.loading} empty={props.loading ? undefined : props.empty} aside={(order) => props.actsOf?.(order, true) ?? null} stateOf={(order) => <OrderState order={order} facts={props.factsOf(order.key)} words={{ late: props.lateWord, refused: props.refusedWord }} department={department} size="md" />} />
        </div>
      ) : (
        <GridSheet
          density="cozy"
          gutter={0}
          toolbar={
            <>
              <SheetFilterTabs filters={props.filters} filtersEnd={props.filtersEnd} />
              {bulkBar}
            </>
          }
        >
          <FitGrid<ListItem>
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
            emptyState={props.empty ?? <EmptyState icon={<ShoppingBag size={24} aria-hidden />} title={t('part.empty')} />}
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

/** A list item as the sheet's P row (the tick-box rule is the Sheet's: `may.pick === false` has none). */
const rowOf = (item: ListItem | undefined): SheetRow | undefined => (item ? { key: item.key, kind: 'P', order: item.order, line: null, index: -1 } : undefined)

// ---- the cells ------------------------------------------------------------------------------------------------------------------

export function PictureCell(params: CellParams) {
  const item = params.data
  if (!item) return null
  const number = item.order.number ?? params.context.t('part.noNumber')
  return <OrderPictureButton order={item.order} number={number} onOpen={() => params.context.onOpen(targetOf('picture', item.key))} t={params.context.t} />
}

/** Order: the customer's own number (a door, the link's colour, bold) over the subject (prototype `.o1` / `.o2`). */
export function OrderCell(params: CellParams) {
  const item = params.data
  if (!item) return null
  const { t } = params.context
  const number = item.order.number ?? t('part.noNumber')
  return (
    <span className="fw-pol-two">
      <button type="button" className="fw-osh-door fw-osh-number" onClick={() => params.context.onOpen(targetOf('open', item.key))} title={t('part.open', { number })}>
        <UnreadDot order={item.order} t={t} />
        {number}
      </button>
      <SubjectLine order={item.order} t={t} className="fw-pol-sub" />
    </span>
  )
}

/** Pieces: "3 pieces". */
export function PiecesCell(params: CellParams) {
  const item = params.data
  if (!item) return null
  return <span>{params.context.words('list.pieces', { count: item.order.pieces })}</span>
}

/** Where an order is, in one chip, and whether it is late; one the factory refused says that. What waits for the customer has its button. */
function OrderState({ order, facts, words, department, size }: { readonly order: OrdersSheetOrder; readonly facts: PortalListFacts; readonly words: { readonly late: string; readonly refused: string }; readonly department: (no: number) => Department | null; readonly size?: 'md' }) {
  if (facts.refused)
    return (
      <Pill tone="danger" icon={<X size={11} aria-hidden />}>
        {words.refused}
      </Pill>
    )
  return (
    <>
      <WhereChip order={order} department={department} {...(size ? { size } : {})} />
      {facts.late ? (
        <Pill tone="danger" icon={<Clock size={11} aria-hidden />}>
          {words.late}
        </Pill>
      ) : null}
    </>
  )
}

/** Where it is: ONE chip (the department now, else the life word — never a second part), Late, the department bar under it (190 px). */
export function WhereCell(params: CellParams) {
  const item = params.data
  if (!item) return null
  const { department, factsOf, lateWord, refusedWord } = params.context
  const { order } = item
  return (
    <span className="fw-pol-two">
      <span className="fw-pol-line">
        <OrderState order={order} facts={factsOf(item.key)} words={{ late: lateWord, refused: refusedWord }} department={department} />
      </span>
      {order.departments && order.departments.length > 0 && (
        <span className="fw-pol-dept">
          <DeptDots steps={order.departments} department={department} />
        </span>
      )}
    </span>
  )
}

/** Promised: the day the factory promised, plain words; none (a draft, a sent order): "—". */
export function PromisedCell(params: CellParams) {
  const item = params.data
  if (!item) return null
  const { order } = item
  if (!order.promised || order.life === 'DRAFT' || order.life === 'SENT') return <span className="fw-pol-sub">—</span>
  return <span>{dayWords(order.promised, params.context.locale)}</span>
}

/** Last news: the newest log line the customer reads — what happened · when ("Confirmed · 19/11 14:20"); none yet: "—". */
export function LastNewsCell(params: CellParams) {
  const item = params.data
  if (!item) return null
  const news = params.context.factsOf(item.key).lastNews
  if (!news) return <span className="fw-pol-sub">—</span>
  const { log, locale } = params.context
  return (
    <span className="fw-pol-sub fw-osh-ell" title={log.when(news.at)}>
      {log.t(actionWordKeyOf(news.action))} · {shortWhenOf(news.at, locale)}
    </span>
  )
}

/** The row's end: the one button that waits for the customer, then its menu. */
export function ActsCell(params: CellParams) {
  return params.data ? <>{params.context.actsOf(params.data.order)}</> : null
}
