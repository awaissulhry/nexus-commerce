'use client'

import { Fragment, useEffect, useMemo, useRef, useState } from 'react'
import Link from 'next/link'
import { Download, Hand, PackagePlus, Printer, Search, Timer, Truck } from 'lucide-react'
import { Banner, Card, EmptyState, MetricStrip } from '@nexus/ui/components'
import { actionsColumn, SelectionLabel, type ColDef, type ICellRendererParams } from '@nexus/ui/grid'
import { Button, Input, Pill, Select, Tag } from '@nexus/ui/primitives'
import { Countdown, Modal } from '../../../../../lib/i18n/ds-parts'
import { useCardList } from '@nexus/ui/grid/card-list/index'
import { ListFrame } from '../../../../../list-frame/ListFrame'
import { listKeys, type ListKey } from '../../../../../list-frame/model'
import { formatDate, formatTime } from '../../../../../lib/i18n/format'
import { useLocale, useT } from '../../../../../lib/i18n/provider'
import { WithMessages } from '../../../../../record-panels/i18n'
import type { ShipmentRow } from '../../api'
import { money, printDdtsHeld, printDdtsPlan } from '../../daily-model'
import { SHIPMENT_FILTERS } from '@nexus/factory-domain/views/filters/lists/shipping' // N33
import { ListFilterBar } from '../../../../../list-frame/filters/ListFilterBar' // N33
import { listFilter } from '../../../../../list-frame/filters/model'
import { carrierWords, kilos, placeOf, ROW_VIEWS, STATUS_TONE, TILES, waitsForHandOver, needsLabels, type RowView } from '../../model'
import { rowOrders } from '../../model' // F-OP-130 (order page N6)
import type { ShipmentsListActions, ShipmentsListModel } from '../list-model'
import { NewShipmentDialog } from './NewShipmentDialog'
import { PrintDdtsDialog } from './PrintDdtsDialog'
// B-W2b-410
import { BulkHoldDialog } from '../../holds/view/BulkHoldDialog'
import { holdable } from '../../holds/model'
import { exceptionsCount, isDepthView } from '../../queue/model'
import { DEPTH_NS } from '../../queue/shared/depth'
import { QueueCutOffs, QueueGrid } from '../../queue/view/QueueParts'
// B-W2b-412
import { destinationClassOf } from '@nexus/factory-domain/shipping/customs/rules'
import type { DispatchPick } from '../../end-of-day/list-model'
import { DispatchBand, DispatchDialogs, DispatchSelection, PickupCardLine, pickupsOf } from '../../end-of-day/view/DispatchParts'
import { DISPATCH_NS } from '../../pickup/dispatch'
import { KeyText } from '../../../../../lib/keys/keys'
import '../../shipments.css'

export type { ShipmentsListActions, ShipmentsListModel } from '../list-model'

/**
 * SCR-066 — Shipments (Warehouse › Outbound; design warehouse.shipments, 00 §2.1 list frame): the carrier cut-offs of
 * today (a card per carrier: the time left to its cut-off, the parcels ready and what is still to pack; a card filters
 * the queue to that carrier), the tiles (each a saved rows view), and the shared list frame — the ship-today queue first
 * (what has not left yet), then every shipment by state; search by number, order, customer PO, customer or tracking
 * number; select-all, shift range, x; Export N (CSV) while rows are selected (no API acts on many shipments: printing
 * many DDTs is W2a); live changes behind "N updates · Show". New shipment (c) plans one from what quality released.
 * B-W2a-71: the Freight charged column (a price: only with the price grain; the label's cost stays the carrier's
 * invoice), Print N DDTs in the selection row, the EU transport proof still to file (`?rows=evidence`, and a line in the
 * Status cell).
 */
export function ShipmentsListView({ model, actions }: { model: ShipmentsListModel; actions?: ShipmentsListActions }) {
  return (
    <WithMessages namespaces={['shipments', 'lists', DEPTH_NS, DISPATCH_NS]}>
      <ShipmentsList model={model} actions={actions} />
    </WithMessages>
  )
}

function ShipmentsList({ model, actions }: { model: ShipmentsListModel; actions?: ShipmentsListActions }) {
  const t = useT('shipments')
  const lists = useT('lists')
  // B-W2b-410: the rows views and the tile this step adds are said in its own catalogue.
  const d = useT(DEPTH_NS)
  const rowsWord = (view: RowView) => (isDepthView(view) || view === 'open' ? d(`rows.${view}`) : t(`rows.${view}`))
  // B-W2b-412: the Export column, the pickups on the cut-off cards, the selection row's Book pickup and Mark handed over.
  const x = useT(DISPATCH_NS)
  const pickups = pickupsOf(model.dispatch)
  const dispatchSelection = (picked: readonly DispatchPick[]) => (model.dispatch ? <DispatchSelection model={model.dispatch} actions={actions?.dispatch} picked={picked} /> : null)
  const locale = useLocale()
  const [query, setQuery] = useState(model.q)
  useEffect(() => setQuery(model.q), [model.q])
  const typed = useRef(false)
  const latest = useRef({ model, actions })
  latest.current = { model, actions }
  useEffect(() => {
    if (!typed.current) return
    const timer = setTimeout(() => latest.current.actions?.onSearch?.(query), 300)
    return () => clearTimeout(timer)
  }, [query])
  const [selected, setSelected] = useState<readonly string[]>(model.selected ?? [])
  const [help, setHelp] = useState(!!model.helpOpen)
  const phone = useCardList()
  const items = model.list.items
  const rowsKey = items?.map((row) => row.id).join(',') ?? ''
  useEffect(() => setSelected((current) => current.filter((id) => rowsKey.includes(id))), [rowsKey])
  useEffect(() => setSelected(model.selected ?? []), [model.selected])

  // c: New shipment (design keyboard) — never while typing or inside a dialog. The list frame keeps / j k x Enter ?.
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null
      if (event.metaKey || event.ctrlKey || event.altKey || help || model.create) return
      if (target && (target.closest('input, textarea, select, [contenteditable="true"], [role="dialog"]') || target.isContentEditable)) return
      if (event.key === 'c' && model.can.manage) {
        event.preventDefault()
        actions?.onNew?.()
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  })

  const picked = (items ?? []).filter((row) => selected.includes(row.id))
  const printPlan = printDdtsPlan(picked)
  const printable = printPlan.printable.length
  const printHeld = printDdtsHeld(printPlan, model.can)
  const ownKeys: ListKey[] = model.can.manage ? [{ keys: ['c'], does: t('list.keyNew') }] : []
  const searchField = (
    <Input
      size="sm"
      type="search"
      leadingIcon={<Search size={13} aria-hidden />}
      aria-label={t('list.searchAll')} title={t('list.searchAll')}
      placeholder={t('list.search')}
      value={query}
      onChange={(event) => {
        typed.current = true
        setQuery(event.target.value)
      }}
    />
  )
  const rowsSelect = (
    <Select size="sm" aria-label={t('list.rowsLabel')} value={model.rows} onChange={(event) => actions?.onRows?.(event.target.value as RowView)}>
      {/* N33: the states are the filter bar's; the view of one (a tile, an old link) is named here while it is on. */}
      {ROW_VIEWS.filter((view) => ['today', 'atRisk', 'open', 'evidence', 'exceptions', 'all', model.rows].includes(view)).map((view) => (
        <option key={view} value={view}>
          {rowsWord(view)}
        </option>
      ))}
    </Select>
  )

  const columns = useMemo<ColDef<ShipmentRow>[]>(() => {
    const href = (row: ShipmentRow) => `${model.prefix}/warehouse/shipments/${row.id}`
    const words = (row: ShipmentRow) => {
      const carrier = carrierWords(row)
      return t(carrier.key, carrier.params)
    }
    const NumberCell = ({ data }: ICellRendererParams<ShipmentRow>) =>
      data ? (
        <span className="fw-sh-cell">
          <Link className="fw-sh-link" href={href(data)}>
            {data.number}
          </Link>
          <span className="fw-sh-cell-sub">{t('list.created', { date: formatDate(data.createdAt, { locale }) })}</span>
        </span>
      ) : null
    const StatusCell = ({ data }: ICellRendererParams<ShipmentRow>) =>
      data ? (
        <span className="fw-sh-cell">
          <Pill tone={STATUS_TONE[data.status]}>{t(`status.${data.status}`)}</Pill>
          {needsLabels(data) ? (
            <span className="fw-sh-cell-sub">{t('list.needsLabels', { count: data.parcels - data.labelled })}</span>
          ) : waitsForHandOver(data) ? (
            <span className="fw-sh-cell-sub">{t('list.waitsHandOver')}</span>
          ) : data.transportEvidence === 'AWAITED' || data.transportEvidence === 'PARTIAL' ? (
            <span className="fw-sh-cell-sub">{t(`list.evidence.${data.transportEvidence}`)}</span>
          ) : null}
        </span>
      ) : null
    const CustomerCell = ({ data }: ICellRendererParams<ShipmentRow>) =>
      data ? (
        <span className="fw-sh-cell">
          <span className="fw-sh-ellipsis">{data.partyName || '—'}</span>
          {/* F-OP-130 (order page N6, R-5): a shipment of several orders names each of them (each a link). */}
          {rowOrders(data).length > 1 ? (
            <span className="fw-sh-cell-sub fw-sh-ellipsis">
              {rowOrders(data).map((order, index) => (
                <Fragment key={order.id}>
                  {index > 0 ? ', ' : null}
                  {model.can.viewOrders ? (
                    <Link className="fw-sh-link" href={`${model.prefix}/sales/orders/${order.id}`}>
                      {order.number}
                    </Link>
                  ) : (
                    order.number
                  )}
                </Fragment>
              ))}
            </span>
          ) : model.can.viewOrders ? (
            <Link className="fw-sh-link fw-sh-cell-sub" href={`${model.prefix}/sales/orders/${data.salesOrderId}`}>
              {data.salesOrderNumber}
            </Link>
          ) : (
            <span className="fw-sh-cell-sub">{data.salesOrderNumber}</span>
          )}
        </span>
      ) : null
    const ShipToCell = ({ data }: ICellRendererParams<ShipmentRow>) => (data ? <span className="fw-sh-ellipsis">{placeOf(data.shipTo) ?? '—'}</span> : null)
    const CarrierCell = ({ data }: ICellRendererParams<ShipmentRow>) =>
      data ? (
        <span className="fw-sh-cell">
          <span className="fw-sh-ellipsis">{words(data)}</span>
          {data.serviceCode && <span className="fw-sh-cell-sub">{data.serviceCode}</span>}
        </span>
      ) : null
    const ParcelsCell = ({ data }: ICellRendererParams<ShipmentRow>) =>
      data ? (
        <span className="fw-sh-cell">
          <span>{t('list.parcels', { count: data.parcels })}</span>
          <span className="fw-sh-cell-sub">{t('list.garments', { count: data.garments })}</span>
        </span>
      ) : null
    const WeightCell = ({ data }: ICellRendererParams<ShipmentRow>) => {
      if (!data) return null
      const value = kilos(data.grossWeightKg, locale)
      return <span>{value === null ? '—' : t('list.kg', { value })}</span>
    }
    const DdtCell = ({ data }: ICellRendererParams<ShipmentRow>) =>
      data ? (
        data.ddt ? (
          <Link className="fw-sh-link fw-sh-mono" href={`${href(data)}?tab=documents`}>
            {data.ddt.number}
          </Link>
        ) : (
          <span className="fw-sh-muted">{data.status === 'CANCELLED' ? '—' : t('list.noDdt')}</span>
        )
      ) : null
    const TrackingCell = ({ data }: ICellRendererParams<ShipmentRow>) => {
      if (!data) return null
      const [first, ...rest] = data.trackingNumbers
      if (!first) return <span className="fw-sh-muted">—</span>
      return (
        <Link className="fw-sh-link fw-sh-mono" href={`${href(data)}?tab=carrier`}>
          {first}
          {rest.length > 0 || data.labelled > data.trackingNumbers.length ? ` +${Math.max(rest.length, data.labelled - 1)}` : ''}
        </Link>
      )
    }
    const WhenCell = ({ data }: ICellRendererParams<ShipmentRow>) => {
      if (!data) return null
      if (data.shippedAt) return <span className="fw-sh-cell-sub">{t('list.shippedAt', { date: formatDate(data.shippedAt, { locale }) })}</span>
      if (data.cancelledAt) return <span className="fw-sh-cell-sub">{t('list.cancelledAt', { date: formatDate(data.cancelledAt, { locale }) })}</span>
      const card = model.cards?.find((entry) => entry.shipments > 0 && entry.cutOff && entry.key === (data.transportBy === 'CARRIER' ? (data.carrierCode ?? 'none') : data.transportBy))
      return card?.cutOff ? (
        // The column cuts a long line with "…": the pointer over it says the words of that moment whole.
        <span className="fw-sh-cutoff-left" onPointerEnter={(event) => (event.currentTarget.title = event.currentTarget.innerText)}>
          <Countdown to={card.cutOff.at} label={(left) => t('cutoff.left', { left, time: card.cutOff!.time })} doneLabel={t('cutoff.passed', { time: card.cutOff.time })} />
        </span>
      ) : (
        <span className="fw-sh-muted">{t('list.noCutOff')}</span>
      )
    }
    // B-W2b-412 (design sh-grid "Export (W2b)"): outside the EU the goods need export papers (the Export tab).
    const ExportCell = ({ data }: ICellRendererParams<ShipmentRow>) => {
      if (!data) return null
      // B-W2b-GF2: the postal code and town tell a special fiscal territory apart (Livigno, the Canary Islands: an export).
      const where = destinationClassOf(data.shipTo.country, data.leavesFrom, { postalCode: data.shipTo.postalCode, city: data.shipTo.city })
      if (where === 'EXPORT')
        return (
          <Link className="fw-sh-link" href={`${href(data)}?tab=export`}>
            <Tag tone="warning">{x('list.export.EXPORT')}</Tag>
          </Link>
        )
      return <span className="fw-sh-muted">{where === 'EU' ? x('list.export.EU') : '—'}</span>
    }
    // B-W2a-71 (design sh-grid "Freight charged (price, W2a)"): the API sends no amount without the price grain.
    const FreightCell = ({ data }: ICellRendererParams<ShipmentRow>) => {
      if (!data) return null
      if (data.freightCharge === undefined) return <span className="fw-sh-muted">—</span>
      if (data.freightCharge === null) return <span className="fw-sh-muted">{data.status === 'CANCELLED' ? '—' : t('list.freightOpen')}</span>
      return <span>{money(data.freightCharge, data.currency, locale)}</span>
    }
    return [
      { colId: 'number', headerName: t('col.number'), field: 'number', minWidth: 130, flex: 0.9, cellRenderer: NumberCell },
      { colId: 'status', headerName: t('col.status'), field: 'status', minWidth: 140, flex: 0.9, cellRenderer: StatusCell },
      { colId: 'customer', headerName: t('col.customer'), field: 'partyName', minWidth: 160, flex: 1.3, cellRenderer: CustomerCell },
      { colId: 'shipTo', headerName: t('col.shipTo'), minWidth: 120, flex: 0.9, cellRenderer: ShipToCell },
      { colId: 'carrier', headerName: t('col.carrier'), minWidth: 130, flex: 1, cellRenderer: CarrierCell },
      { colId: 'parcels', headerName: t('col.parcels'), field: 'parcels', minWidth: 100, flex: 0.6, cellRenderer: ParcelsCell },
      { colId: 'weight', headerName: t('col.weight'), field: 'grossWeightKg', minWidth: 90, flex: 0.5, type: 'rightAligned', cellRenderer: WeightCell },
      { colId: 'ddt', headerName: t('col.ddt'), minWidth: 110, flex: 0.7, cellRenderer: DdtCell },
      { colId: 'tracking', headerName: t('col.tracking'), minWidth: 130, flex: 0.9, cellRenderer: TrackingCell },
      { colId: 'when', headerName: t('col.when'), minWidth: 150, flex: 0.9, cellRenderer: WhenCell },
      { colId: 'export', headerName: x('list.export.col'), minWidth: 110, flex: 0.6, cellRenderer: ExportCell },
      ...(model.can.price ? [{ colId: 'freight', headerName: t('col.freight'), field: 'freightCharge' as const, minWidth: 150, flex: 0.8, type: 'rightAligned', cellRenderer: FreightCell }] : []),
      actionsColumn<ShipmentRow>({
        items: (data) => [
          { id: 'open', label: t('list.open'), href: href(data) },
          { id: 'tab', label: t('list.openNewTab'), href: href(data), target: '_blank' },
          { id: 'documents', label: t('tab.documents'), href: `${href(data)}?tab=documents` },
          // B-TH-264: Carrier & label and Tracking & delivery are one tab now (Carrier & tracking): one door.
          ...(data.transportBy === 'CARRIER' || data.labelled > 0 ? [{ id: 'carrier', label: t('tab.carrier'), href: `${href(data)}?tab=carrier` }] : []),
        ],
        menuLabel: (data) => t('list.rowMenu', { number: data.number }),
      }),
    ]
  }, [t, x, locale, model.prefix, model.cards, model.can.viewOrders, model.can.price])

  // N33: one filter bar above every grid of the page; the view of one state and a pressed cut-off card are read into it.
  const bar = listFilter(SHIPMENT_FILTERS, {
    term: model.term ?? '',
    onTerm: (term) => actions?.onFilter?.(term),
    words: { status: (value) => t(`status.${value}`) },
    drawn: true,
    ...(model.depth?.sites && model.depth.sites.length < 2 ? { hide: ['site'] } : {}),
  })
  const narrowed = model.q.trim() !== '' || (model.rows !== 'today' && model.rows !== 'all' && !bar.term) || model.rows === 'open' || model.rows === 'evidence'
  const clearFilters = () => {
    setQuery('')
    actions?.onClear?.()
  }
  const state = model.list.problem ? (
    <EmptyState title={t('list.failed')} description={t(model.list.problem)} action={<Button size="sm" onClick={() => actions?.onRetry?.()}>{t('common.retry')}</Button>} />
  ) : items && items.length === 0 && !(bar.term && !narrowed) /* N33: the frame says it */ ? (
    narrowed ? (
      <EmptyState title={t('list.noMatch.title')} description={t('list.noMatch.body')} action={<Button size="sm" onClick={clearFilters}>{t('list.clearFilters')}</Button>} />
    ) : model.rows === 'today' ? (
      <EmptyState icon={<Truck size={24} aria-hidden />} title={t('list.today.title')} description={t('list.today.body')} action={model.can.manage ? <Button size="sm" onClick={() => actions?.onNew?.()}>{t('list.new')}</Button> : undefined} />
    ) : (
      <EmptyState title={t('list.empty.title')} description={t('list.empty.body')} action={model.can.manage ? <Button size="sm" onClick={() => actions?.onNew?.()}>{t('list.new')}</Button> : undefined} />
    )
  ) : undefined

  const pressedTile = model.rows === 'DRAFT' ? 'toPack' : model.rows === 'SHIPPED' ? 'inTransit' : null

  // The page's own presses. On a phone they stand with the list: New beside its search, the end of the day first in the row under it: it is pressed
  // every evening, and nobody must look for it.
  // B-W2b-412 (design page.h "End of day (W2b manifest)", ⋯ "Book a pickup (W2b)").
  const dispatch = model.dispatch ? <DispatchBand model={model.dispatch} actions={actions?.dispatch} /> : null
  const fresh = model.can.manage ? (
    <Button size="sm" variant="primary" onClick={() => actions?.onNew?.()} aria-keyshortcuts="c" {...(phone ? { 'aria-label': t('list.new'), title: t('list.new') } : {})}>
      <PackagePlus size={phone ? 18 : 14} aria-hidden /> {phone ? null : t('list.new')}
    </Button>
  ) : null
  const listTools = (
    <span className="fw-sh-inline">
      {phone ? dispatch : null}
      {rowsSelect}
    </span>
  )

  // On a phone the numbers are one row that slides: open tracking problems, the last of them, stand first there.
  const problems = model.depth ? (exceptionsCount(model.depth) ?? 0) : 0
  const first = <Metric,>(metrics: Metric[]): Metric[] => (phone && problems > 0 ? [...metrics.slice(-1), ...metrics.slice(0, -1)] : metrics)

  return (
    <div className="fw-sh">
      <div className="fw-sh-head">
        <span className="fw-sh-status" role="status">
          {model.asOf ? t('list.updated', { time: formatTime(model.asOf, { locale }) }) : t('list.notYet')}
          {' · '}
          {t(`live.${model.live}`)}
        </span>
        {phone ? null : (
          <span className="fw-sh-inline">
            {dispatch}
            {fresh}
          </span>
        )}
      </div>

      {model.notice && (
        <Banner
          tone={model.notice.tone}
          title={t(model.notice.words.key, model.notice.words.params)}
          action={
            actions?.onDismissNotice ? (
              <Button size="sm" variant="quiet" onClick={actions.onDismissNotice}>
                {t('common.dismiss')}
              </Button>
            ) : undefined
          }
        >
          {model.notice.detail}
        </Banner>
      )}

      {model.depth ? <QueueCutOffs model={model.depth} actions={actions?.depth} cardExtra={model.dispatch ? (card) => (card.carrierCode ? <PickupCardLine rows={pickups.get(card.carrierCode)} /> : null) : undefined} /> : <CutOffStrip model={model} actions={actions} />}

      <MetricStrip
        metrics={first([
          ...TILES.map((tile) => {
            const count = model.tiles?.[tile.key] ?? null
            return {
              label: t(`tile.${tile.key}`),
              value: count === null ? '—' : String(count),
              hint: count === null && model.asOf !== null ? t('tile.unknown') : undefined,
              onClick: () => actions?.onRows?.(model.rows === tile.rows && pressedTile === tile.key ? 'today' : tile.rows),
              active: pressedTile === tile.key,
            }
          }),
          // B-W2b-410 (design sh-metrics "Exceptions"): the open tracking problems.
          ...(model.depth
            ? [
                {
                  label: d('tile.exceptions'),
                  value: exceptionsCount(model.depth) === null ? '—' : String(exceptionsCount(model.depth)),
                  onClick: () => actions?.onRows?.(model.rows === 'exceptions' ? 'today' : 'exceptions'),
                  active: model.rows === 'exceptions',
                },
              ]
            : []),
        ])}
      />

      {/* N33: one bar above the day's board and the list: a state picked in it changes between the two. */}
      <div className={phone ? 'fw-list-first' : undefined}>
        {phone ? searchField : null}
        <ListFilterBar filter={bar} />
        {phone ? fresh : null}
      </div>
      {model.depth?.grid ? (
        <QueueGrid
          model={model.depth}
          actions={actions?.depth}
          search={phone ? undefined : searchField}
          filter={bar /* N33 */}
          tools={listTools}
          keys={ownKeys}
          onHelp={() => setHelp(true)}
          selectionExtra={model.dispatch ? (rows) => dispatchSelection(rows.map((row) => ({ id: row.id, number: row.number, status: row.status, transportBy: row.transportBy, carrierCode: row.carrierCode, ...('siteId' in row ? { siteId: row.siteId } : { ddt: row.ddtNumber }) }))) : undefined}
        />
      ) : (
        <ListFrame<ShipmentRow>
          label={t('list.tableLabel')}
          rows={state ? [] : items}
          rowId={(row) => row.id}
          columns={columns}
          count={items ? t(model.list.more ? 'list.countMore' : 'list.count', { count: items.length }) : '—'}
          search={phone ? undefined : searchField}
          filter={bar /* N33 */}
          tools={listTools}
          selection={{
            selected,
            onChange: setSelected,
            actions: (
              <>
                <Button size="sm" variant="primary" aria-label={t('bulk.export', { count: picked.length })} onClick={() => actions?.onExport?.(picked.map((row) => row.id))}>
                  <Download size={13} aria-hidden /> <SelectionLabel>{t('bulk.export', { count: picked.length })}</SelectionLabel>
                </Button>
                {/* B-W2a-71 (design sh-grid selection row "Print 4 DDTs"). */}
                <Button size="sm" aria-label={t('bulk.printDdts', { count: printable })} heldReason={printHeld ? t(printHeld.key, printHeld.params) : null} onClick={() => actions?.onPrintDdts?.(picked.map((row) => row.id))}>
                  <Printer size={13} aria-hidden /> <SelectionLabel>{t('bulk.printDdts', { count: printable })}</SelectionLabel>
                </Button>
                {/* B-W2b-410 (design sh-grid selection row "Hold"). */}
                {model.depth && (
                  <Button size="sm" aria-label={d('holds.bulk.button', { count: picked.filter((row) => holdable(row.status)).length })} heldReason={!model.depth.mayHold ? d('holds.held.noManage') : picked.some((row) => holdable(row.status)) ? null : d('holds.bulk.noneOpen')} onClick={() => actions?.depth?.onHold?.(picked)}>
                    <Hand size={13} aria-hidden /> <SelectionLabel>{d('holds.bulk.button', { count: picked.filter((row) => holdable(row.status)).length })}</SelectionLabel>
                  </Button>
                )}
                {/* B-W2b-412 (design sh-grid selection row "Book pickup", "Mark handed over"). */}
                {dispatchSelection(picked.map((row) => ({ id: row.id, number: row.number, status: row.status, transportBy: row.transportBy, version: row.version, ddt: row.ddt, siteId: row.siteId, carrierCode: row.carrierCode })))}
              </>
            ),
          }}
          updates={model.updates > 0 ? { count: model.updates, onShow: () => actions?.onShowUpdates?.() } : null}
          more={model.list.more && items && items.length > 0 ? (model.rows === 'today' ? { label: t('list.moreToday'), onMore: () => actions?.onRows?.('all'), held: null } : { label: t('list.more'), onMore: () => actions?.onMore?.() }) : null}
          keys={ownKeys}
          onHelp={() => setHelp(true)}
          onOpen={(row) => actions?.onOpen?.(row.id)}
          state={state}
          focusRow={model.focusRow}
        />
      )}
      {model.rows !== 'today' && <p className="fw-sh-hint">{t('list.viewing', { view: rowsWord(model.rows) })}</p>}

      {help && (
        <Modal open onClose={() => setHelp(false)} title={t('list.keysTitle')} size="sm">
          <ul className="fw-sh-list">
            {listKeys(ownKeys, true).map((entry) => (
              <li key={entry.does}>
                <b><KeyText>{entry.keys.join(' ')}</KeyText></b> — {entry.does.startsWith('keys.') ? lists(entry.does) : entry.does}
              </li>
            ))}
          </ul>
        </Modal>
      )}

      {model.create && <NewShipmentDialog model={model.create} can={model.can} actions={actions} />}
      {model.printDdts && <PrintDdtsDialog model={model.printDdts} rows={items ?? []} can={model.can} actions={actions} />}
      {model.dispatch && <DispatchDialogs model={model.dispatch} actions={actions?.dispatch} />}
      {model.depth?.hold && <BulkHoldDialog model={model.depth.hold} actions={{ onReason: actions?.depth?.onHoldReason, onText: actions?.depth?.onHoldText, onGo: actions?.depth?.onHoldGo, onClose: actions?.depth?.onHoldClose }} />}
    </div>
  )
}

/** Design sh-cutoff: a card per carrier with today's cut-off (Countdown), what is ready and what is still to pack. */
function CutOffStrip({ model, actions }: { model: ShipmentsListModel; actions?: ShipmentsListActions }) {
  const t = useT('shipments')
  if (model.cards === null) return null
  if (model.cards.length === 0) {
    return (
      <p className="fw-sh-hint fw-sh-cutoff-none" role="status">
        <Timer size={14} aria-hidden /> {t('cutoff.none')}
      </p>
    )
  }
  return (
    <section className="fw-sh-cutoffs" aria-label={t('cutoff.label')}>
      {model.cards.map((card) => (
        <Card key={card.key} padded className="fw-sh-cutoff" onClick={() => actions?.onCarrier?.(model.carrier === card.key ? null : card.key)} pressed={model.carrier === card.key}>
          <span className="fw-sh-cutoff-name">
            <Truck size={14} aria-hidden /> {t(card.carrier.key, card.carrier.params)}
          </span>
          <span className="fw-sh-cutoff-time">
            {card.cutOff ? (
              <Countdown to={card.cutOff.at} label={(left) => t('cutoff.left', { left, time: card.cutOff!.time })} doneLabel={t('cutoff.passed', { time: card.cutOff.time })} />
            ) : (
              <span className="fw-sh-muted">{model.can.viewSettings ? t('cutoff.notSet') : t('cutoff.unknown')}</span>
            )}
          </span>
          <span className="fw-sh-cutoff-counts">
            {t('cutoff.ready', { count: card.parcelsReady })} · {card.toPack > 0 ? `${t('cutoff.toPack', { count: card.toPack })} (${t('list.garments', { count: card.garmentsToPack })})` : t('cutoff.allPacked')}
          </span>
        </Card>
      ))}
    </section>
  )
}
