'use client'

import { StepWindow } from '../../step/StepWindow' // N16
import { customersOf, stepOrderOfRow } from './step-rows' // N16
import { PairPicture } from '../../../../../lib/orders-sheet/view/PairPicture' // N16: the order's small picture in the step window
import { RecordPicture } from '../../../../../lib/record-picture/view/RecordPicture' // N16
import Link from 'next/link' // owr-s2-7: Prices ›
import { useEffect, useRef, useState } from 'react'
import { useRouter } from 'next/navigation'
import type { PreferencesValue } from '@nexus/ui/patterns'
import { PreferencesModal } from '../../../../../lib/i18n/ds-parts'
import type { SheetColumnId } from '../../../../../lib/orders-sheet/model'
import { COLUMNS_KEY, columnsFromStore, columnsOfPreferences, preferencesOfColumns } from './columns'
import { ChevronRight, Eye, Kanban, Landmark, List, Plus, RefreshCw, Search, SlidersHorizontal } from 'lucide-react'
import { useOfficeSession } from '../../../../../lib/session/context' // owr-s2-7: who sees the Prices door
import { Button, FilterChip, Input, SegmentedControl } from '@nexus/ui/primitives'
import { Banner } from '@nexus/ui/components'
import { WithMessages } from '../../../../../record-panels/i18n'
import { useLocale, useT } from '../../../../../lib/i18n/provider'
import { EmptyStart } from '../../../../../lib/empty/EmptyStart'
import { formatNumber } from '../../../../../lib/i18n/format'
import { BringNext } from '../../../../../lib/next-page/BringNext'
import { OrdersSheet } from '../../../../../lib/orders-sheet/view/OrdersSheet'
import { SheetPicturesProvider } from '../../../../../lib/orders-sheet/pictures'
import { ORDER_FIRST_LISTS } from '../../record/first-lists'
import { PrintStartWindow } from '../../record/print/PrintStartWindow'
import { PrintAgainWindow } from '../../record/print/PrintAgainWindow'
import { ShipWholeOrderWindow } from '../../record/shipments/ShipWholeOrderWindow'
import { isSheetFilter, type SheetRowRead } from './api'
import { useCardsUntilTable, useListAsCards } from '#table-or-cards'
import { useSheetRoom } from '../../../../../lib/sheet-room/use-sheet-room'
import { useRoomWidth } from '../../../../../lib/order-cells/use-room-width'
import { isPhoneRoom, sheetPairOf } from '../../../../../lib/orders-sheet/rows' // N16
import { NS, OFFICE_COLUMNS, TILES, filtersOf, pageOf, tilePressed, tilesOf, tilesOnAPhone } from './map'
import { TILE_LOOK } from './tile-look'
import { OfficeTiles } from '../../../../../lib/orders-sheet/view/OfficeCards'
import { useOfficeSheet } from './use-office-sheet'
import { OfficeListView } from './OfficeListView' // owb-of-wf2 (W3): the design's List
import { AsksWindow } from './windows/AsksWindow'
import { DeleteDraftsWindow } from './windows/DeleteDraftsWindow'
import { PickCustomerWindow } from './windows/PickCustomerWindow'
import { ReviewChangeWindow } from './windows/ReviewChangeWindow'
import { SheetPictureWindow } from './windows/SheetPictureWindow'
import { GiveDesignerWindow } from './windows/GiveDesignerWindow' // owb-of4
import { LineMockupWindow } from './windows/LineMockupWindow' // owr-s5-f1011 (row 41): a piece's picture opens its mockup
import { ConfirmOrderWindow } from '../../draft/ConfirmOrderWindow' // owb-of4 (lead): THE Confirm window for bulk Confirm
import { ORDER_SHEET_FILTERS } from '@nexus/factory-domain/views/filters/lists/sales' // N33
import { fixedDepartments } from '../../../../../lib/department/model'
import { ListFilterBar, useNoRows } from '../../../../../list-frame/filters/ListFilterBar'
import { listFilter } from '../../../../../list-frame/filters/model'
import './office-sheet.css'

/**
 * owb-of3 step 4 — Sales › Orders, the Sheet: the ONE orders sheet part (kind `office`) on of1's sheet read — Draft and Sent orders
 * beside the confirmed ones, the six tiles, the filters, the chips as doors, typing by L2, the customer's asks, the bulk acts; live
 * changes wait behind "N updates · Show". The S3 windows (Print and start, Print again, Ship) are the base's stubs, mounted here.
 * owb-of-wf2 (walk fix, the design's Sales › Orders): the design's 8 tabs, each with its count; the views Sheet | List only (Board and
 * By promise week went; the List is the design's plain table, OfficeListView); the Withdrawn chip in the Sheet's toolbar.
 */
export function OfficeSheetPage() {
  return (
    <WithMessages namespaces={['orders', NS, 'order-life', 'department']}>
      <Page />
    </WithMessages>
  )
}

function Page() {
  const { model, actions } = useOfficeSheet()
  const t = useT(NS)
  // owr-s2-7 step 2 (prototype sheet.js:165): "Prices ›" → Finance › Prices by customer, for pricelists.view WITH the price grain only.
  const router = useRouter()
  const session = useOfficeSession()
  const pricesHref = session.permissions.includes('money.price') && session.permissions.includes('pricelists.view') ? `${model.prefix}/finance/prices-by-customer` : null
  const say = useT('department') // N33: the departments' names, as the sheet's cells say them
  const locale = useLocale()
  const [q, setQ] = useState(model.q)
  const sent = useRef(model.q)
  // The search follows the typing (a short pause), into the address.
  useEffect(() => {
    if (q === sent.current) return
    const timer = setTimeout(() => {
      sent.current = q
      actions.onSearch(q)
    }, 300)
    return () => clearTimeout(timer)
  }, [q, actions])
  const shown = model.window
  const exportAct = actions.bulk.find((act) => act.id === 'export') ?? null
  // owb-of-lm11: the columns the person picked in Customise (this browser only; any failure → every column).
  const [columns, setColumns] = useState<readonly SheetColumnId[]>(OFFICE_COLUMNS)
  const [customising, setCustomising] = useState(false)
  useEffect(() => {
    try {
      setColumns(columnsFromStore(window.localStorage.getItem(COLUMNS_KEY)))
    } catch {
      // no storage here (a private window): every column
    }
  }, [])
  const pickColumns = (next: readonly SheetColumnId[]) => {
    setColumns(next)
    try {
      window.localStorage.setItem(COLUMNS_KEY, JSON.stringify(next))
    } catch {
      // kept for this visit only
    }
  }
  // N16 (Session 3; picture 19): the order's small picture in "Move N orders to a step" — the row's own (its first line's front, else the order's).
  const pictureOf = (row: SheetRowRead) => (
    <PairPicture
      pair={{ front: sheetPairOf(row.pictures)?.front ?? null, back: null }}
      words={{ both: '', front: '' }}
      fallback={<RecordPicture source={model.pictures.sourceOf({ kind: row.kind })} recordId={row.id} number={row.number ?? ''} size="cell" read={model.pictures.read} />}
    />
  )
  const { ref, value: narrow } = useRoomWidth(isPhoneRoom, false)
  const phone = useCardsUntilTable(narrow)
  useSheetRoom(ref)
  const done = actions.onDone
  const close = actions.onCloseWindow
  // owb-of-wf2 (W1–W3): the design's 8 tabs with their counts, and its view switch "Sheet | List" — the same for both views.
  const filters = { items: filtersOf(model.counts, t, model.withdrawnShown), active: model.filter, onPick: (id: string) => isSheetFilter(id) && actions.onFilter(id) }
  const viewSwitch = (
    <SegmentedControl
      size="sm"
      ariaLabel={t('office.view.label')}
      value={model.view}
      onChange={(value) => actions.onView(value === 'list' ? 'list' : 'sheet')}
      options={[
        { value: 'sheet', label: t('office.view.sheet'), icon: <Kanban size={14} aria-hidden /> },
        { value: 'list', label: t('office.view.list'), icon: <List size={14} aria-hidden /> },
      ]}
    />
  )

  // N33 (the Owner, 2026-12-17: "Wherever there is a grid … a collapsible filter bar"): ONE bar above the Sheet and the List.
  const bar = listFilter(ORDER_SHEET_FILTERS, {
    drawn: true,
    term: model.bar,
    onTerm: actions.onBar,
    words: {
      status: (state) => t(`office.filter.${state}`),
      waits: (side) => t(`office.bar.waits.${side}`),
      kind: (kind) => t(`office.bar.kind.${kind}`),
      deposit: (state) => t(`office.bar.deposit.${state}`), // FR-11
      stage: (stage) => t(`office.bar.stage.${stage}`), // FR-11
    },
    labels: { person: t('office.bar.person') },
    // FR-11 (R2 #4–#5): the doors' own terms (Today's flow strip and deposit panel, Sales reports' backlog) — drawn only while a door set them.
    hide: ['deposit', 'stage'],
    says: { department: (no) => fixedDepartments(say).find((department) => String(department.no) === no)?.name },
  })
  const { refused, instead } = useNoRows(bar, model.rows?.length)
  // No order at all, not one draft: what stands here one day, and the first one. The counts are under the search and the bar, so nobody may
  // have asked for less: the sheet holds the search that is cleared again.
  const none = model.q === '' && model.bar === '' && model.counts !== null && model.counts.all === 0 && model.counts.withdrawn === 0 && model.rows?.length === 0
  const empty = instead ?? (none ? <EmptyStart title={t('office.first.title')} line={t('office.first.line')} press={model.manage ? { words: t('office.first.press'), onPress: () => void actions.onNewOrder({ column: 'customer', value: '' }) } : null} /> : undefined)
  const firstOrder = model.rows?.find((row) => row.kind !== 'REQUEST') ?? null
  const problem = refused ? null : model.problem
  // The tiles stand from the first picture on, their numbers grey until they are counted: nothing under them moves when they come.
  const counting = model.tiles === null && model.loading
  const tiles = tilesOf(model.tiles, t, actions.onFilter, session.permissions.includes('workorders.view'))

  /* owb-of-lm1 (LOOK MATCH, prototype office.js officeOrders): the six counter tiles (a press filters), then the sheet's card — the tabs with the view
     switch at their right, the toolbar (count · search · Autosave · New row · Export), the grid. */
  const counters = (model.tiles || counting) && (
    <OfficeTiles
      label={t('part.filters')}
      tiles={(phone ? tilesOnAPhone(tiles) : tiles).map((tile) => {
        const id = tile.id as keyof typeof TILE_LOOK
        const own = TILES.find((item) => item.id === id)
        // The tiles that are the filter they set, pressed while it is shown (map.ts tilePressed; video fix PR-1: Late too).
        const on = { pressed: own ? tilePressed(own, model.filter, model.bar) : false }
        // Pressed once more it lets go.
        return { key: tile.id, count: tile.count, counting, label: tile.words, icon: TILE_LOOK[id].icon, tone: TILE_LOOK[id].tone, onClick: on.pressed ? () => actions.onFilterOff(own?.bar) : tile.onPick, ...on }
      })}
    />
  )
  // The bar is one press ("Filters") in a phone's window; in a wider one with little room for the list (a wide chat) it is a panel, on a line of its own.
  const filtersInLine = useListAsCards()
  const filterBar = <ListFilterBar filter={bar} />

  return (
    <div className={phone ? 'fw-osp is-phone' : 'fw-osp'} ref={ref}>
      {/* A phone draws the orders as cards, without the sheet's toolbar: its search, a new order and what changed meanwhile stand here, before the counters.
          So the eye, the Tab key and a reader's voice go one way. What changed comes into the row of the counters: no order moves under the finger. */}
      {phone ? (
        <>
          <div className="fw-osp-first">
            <Input value={q} onChange={(event) => setQ(event.target.value)} leadingIcon={<Search size={16} aria-hidden />} placeholder={t('office.search')} aria-label={t('office.search')} />
            {filtersInLine && filterBar}
            {model.manage ? (
              <Button variant="primary" className="fw-osp-pnew" aria-label={t('office.first.press')} title={t('office.first.press')} onClick={() => void actions.onNewOrder({ column: 'customer', value: '' })}>
                <Plus size={18} aria-hidden />
              </Button>
            ) : null}
          </div>
          {!filtersInLine && filterBar}
          <div className="fw-osp-counts">
            {model.updates > 0 && (
              <Button variant="tonal" className="fw-osp-pupdates" onClick={actions.onShowUpdates}>
                <RefreshCw size={14} aria-hidden /> {t('office.updates', { count: model.updates })}
              </Button>
            )}
            {counters}
          </div>
        </>
      ) : (
        <>
          {counters}
          {filterBar}
        </>
      )}

      {/* The first click into an order opens as fast as the second. */}
      <BringNext page="office.order" href={firstOrder ? pageOf(model.prefix, firstOrder) : null} lists={ORDER_FIRST_LISTS} />
      <SheetPicturesProvider value={model.pictures}>
        {none && empty ? (
          empty
        ) : model.view === 'list' ? (
          <>
            {problem && <Banner tone="danger" title={problem} />}
            <OfficeListView rows={model.rows ?? []} orders={model.orders} filters={filters} filtersEnd={viewSwitch} bulk={actions.bulk} loading={model.loading} empty={empty} onOpen={actions.onOpen} />
          </>
        ) : (
          <OrdersSheet
            kind="office"
            orders={model.orders}
            columns={columns}
            filters={filters}
            filtersEnd={viewSwitch}
            toolbarAside={
              <>
                {/* owr-s2-7 step 2 (prototype sheet.js:165): Prices › first, then the Withdrawn chip */}
                {pricesHref ? (
                  <Button asChild size="sm" variant="ghost">
                    <Link href={pricesHref}>
                      <Landmark size={14} aria-hidden /> {t('office.prices')} <ChevronRight size={14} aria-hidden />
                    </Link>
                  </Button>
                ) : null}
                {/* owb-of-wf2 (W1; prototype sheet.js sheetbar): the withdrawn orders stay under All, hidden; this chip shows them again */}
                {model.counts && model.counts.withdrawn > 0 ? (
                  <FilterChip pressed={model.withdrawnShown} count={formatNumber(model.counts.withdrawn, locale)} title={t('office.withdrawnHint')} onClick={() => actions.onWithdrawn(!model.withdrawnShown)}>
                    <Eye size={12} aria-hidden /> {t('office.withdrawn')}
                  </FilterChip>
                ) : null}
              </>
            }
            toolbar={
              <>
                <span className="fw-osp-search">
                  <Input value={q} onChange={(event) => setQ(event.target.value)} leadingIcon={<Search size={14} aria-hidden />} placeholder={t('office.search')} aria-label={t('office.search')} />
                </span>
                {model.updates > 0 && (
                  <Button size="sm" variant="tonal" onClick={actions.onShowUpdates}>
                    <RefreshCw size={14} aria-hidden /> {t('office.updates', { count: model.updates })}
                  </Button>
                )}
              </>
            }
            toolbarEnd={
              <>
                <Button size="sm" heldReason={model.manage ? null : t('office.refused.forbidden')} onClick={() => void actions.onNewOrder({ column: 'customer', value: '' })}>
                  <Plus size={14} aria-hidden /> {t('office.newRow')}
                </Button>
                <Button size="sm" onClick={() => setCustomising(true)}>
                  <SlidersHorizontal size={14} aria-hidden /> {t('office.customise.open')}
                </Button>
                {exportAct ? (
                  <Button size="sm" heldReason={model.orders.length === 0 ? t('part.empty') : null} onClick={() => exportAct.run(model.orders.map((order) => order.key))}>
                    {t('office.bulk.export')}
                  </Button>
                ) : null}
              </>
            }
            onCommit={actions.onCommit}
            productPick={actions.productPick} // owr-s1-f4a (F4 row 10): a text order's line picks its product
            focusLine={model.focusLine} // owr-s1-f4b: "Open the sheet" — the cursor on that line's product cell
            onSizeFile={actions.onSizeFile} // owr-s5-f1011 (row 39): a line's paperclip attaches a size file
            onOpen={actions.onOpen}
            onNewOrder={model.manage ? actions.onNewOrder : undefined}
            bulk={actions.bulk}
            live={{ lastChange: model.lastChange, flashKeys: model.flashKeys }}
            loading={model.loading}
            error={problem}
            empty={empty} // N33
          />
        )}
      </SheetPicturesProvider>
      {customising && (
        <PreferencesModal
          open
          onClose={() => setCustomising(false)}
          value={preferencesOfColumns(columns)}
          onConfirm={(next: PreferencesValue) => {
            pickColumns(columnsOfPreferences(next))
            setCustomising(false)
          }}
          allColumns={OFFICE_COLUMNS.map((id) => ({ key: id, label: id === 'act' ? t('office.customise.act') : t(`part.col.${id}`), ...(id === 'act' ? { locked: true, lockSide: 'right' as const } : {}) }))}
          defaultVisible={OFFICE_COLUMNS}
          pageSizeChoices={[]}
          sortFieldOptions={[]}
          showSticky={false}
          title={t('office.customise.title')}
          listHint={t('office.customise.hint')}
        />
      )}
      {model.more && (
        <span className="fw-osp-more">
          <Button size="sm" onClick={actions.onMore}>
            {t('office.more')}
          </Button>
        </span>
      )}

      {shown?.kind === 'pick' && <PickCustomerWindow seed={shown.seed} party={shown.party ?? null} product={shown.product} onStarted={(id) => router.push(`${model.prefix}/sales/orders/new?draft=${encodeURIComponent(id)}&tab=lines${shown.product ? '' : '&add=1'}`)} companyId={model.companyId} onClose={close} onDone={done} />}
      {shown?.kind === 'delete' && <DeleteDraftsWindow rows={shown.rows} onClose={close} onDone={done} />}
      {shown?.kind === 'asks' && <AsksWindow row={shown.row} pictures={model.pictures} onClose={close} onDone={done} />}
      {shown?.kind === 'review' && <ReviewChangeWindow row={shown.row} lineId={shown.lineId} sizes={shown.sizes} onClose={close} onDone={done} /* owr-s2-42 item 4: the order page’s ONE window */ />}
      {shown?.kind === 'picture' && <SheetPictureWindow row={shown.row} pictures={model.pictures} onClose={close} onDone={done} />}
      {shown?.kind === 'designer' && <GiveDesignerWindow rows={shown.rows} skipped={shown.skipped} onClose={close} onDone={done} />}
      {shown?.kind === 'mockup' && <LineMockupWindow key={`${shown.orderId}/${shown.lineId}`} orderId={shown.orderId} lineId={shown.lineId} onClose={close} onFallback={() => actions.onMockupFallback(shown.orderKey)} />}
      {model.confirmWindow && <ConfirmOrderWindow key={model.confirmWindow.requestId} open requestId={model.confirmWindow.requestId} onClose={actions.onConfirmClose} onConfirmed={() => actions.onConfirmed()} onUndone={actions.onUndone} />}
      {shown?.kind === 'print' && <PrintStartWindow open onClose={() => done(null)} companyId={model.companyId} orderId={shown.orderId} />}
      {shown?.kind === 'printAgain' && <PrintAgainWindow open onClose={() => done(null)} companyId={model.companyId} orderId={shown.orderId} />}
      {shown?.kind === 'ship' && <ShipWholeOrderWindow open onClose={() => done(null)} companyId={model.companyId} orderId={shown.orderId} />}
      {/* N16 (owner round 2026-12-17, Session 3): Move N to a step… — the ONE step window (the order page's own). */}
      {shown?.kind === 'step' && (
        <StepWindow
          open
          onClose={close}
          orders={shown.rows.flatMap((row) => {
            const order = stepOrderOfRow(row)
            return order ? [{ ...order, picture: pictureOf(row) }] : []
          })}
          stays={shown.stays}
          customers={customersOf(shown.rows)}
          prefix={model.prefix}
          onDone={(words) => done(words)}
        />
      )}
    </div>
  )
}
