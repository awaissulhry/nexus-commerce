'use client'

import { createContext, useContext, useEffect, useMemo, useRef, useState } from 'react'
import Link from 'next/link'
import { ArrowRightLeft, CalendarClock, Download, FileText, MoreHorizontal, PackageCheck, PauseCircle, Search, SlidersHorizontal, Upload, X } from 'lucide-react'
import { Banner, DetailPopover, EmptyState, Field, Menu, MetricStrip } from '@nexus/ui/components'
import { actionsColumn, SelectionLabel, type ColDef, type ICellRendererParams } from '@nexus/ui/grid'
import { Button, Input, Pill, Select } from '@nexus/ui/primitives'
import { DateField, Modal } from '../../../../lib/i18n/ds-parts'
import { ListFrame } from '../../../../list-frame/ListFrame'
import { listKeys, type ListKey } from '../../../../list-frame/model'
// N33: the filter bar.
import { STOCK_FILTERS } from '@nexus/factory-domain/views/filters/lists/warehouse'
import { listFilter } from '../../../../list-frame/filters/model'
import { formatDate, formatTime } from '../../../../lib/i18n/format'
import { INTL_LOCALE } from '../../../../lib/i18n/locales'
import { useLocale, useT } from '../../../../lib/i18n/provider'
import { OFFICE_PAGES } from '../../../../shell/nav/office-nav'
import { recordAddress } from '../../../../lib/records/record-links'
import { money, movesHref, quantity, unitCost, unitTotals } from '../../../_shared/stock/model'
import { Dual, NoAccess, QualityPill, Qty, ReadFailed, StockMessages, useUnitWord } from '../../../_shared/stock/parts'
import { AdjustDialog } from '../adjust/AdjustDialog'
import type { AdjustActions } from '../adjust/model'
import type { HoldActions } from '../daily/dialog-model'
import { HoldDialog } from '../daily/HoldDialog'
import { asOfHeldKey, asOfWall, DAILY_NAMESPACE, END_OF_DAY, reasonLabel, wallOf } from '../daily/model'
// B-W2b-327: why is it this number, In transit, Move…, Below minimum, a waiting adjustment.
import { DEPTH_NAMESPACE, isInTransit, moveStartHeldKey, placesById, transitHref, type Loaded, type MoveActions } from '../depth/model'
import type { Why } from '../depth/api'
import { WaitingBanner } from '../depth/view/AdjustParts'
import { LowList } from '../depth/view/LowList'
import { MoveDialog } from '../depth/view/MoveDialog'
import { WhyNumber } from '../depth/view/WhyNumber'
import '../depth/depth.css'
import {
  adjustHeldKey,
  dailyCan,
  hidesOf,
  holdHeldKey,
  holdSubjectsOf,
  onHandPerUnit,
  onlyKeyFields,
  overReservedKeys,
  reservedPerUnit,
  scanTarget,
  STOCK_BAR,
  STOCK_TILES,
  STOCK_VIEWS,
  stockNotices,
  tileCount,
  tileLots,
  tileStock,
  lowUnder,
  underTiles,
  valueOf,
  visibleLines,
  type StockLine,
  type StockPageActions,
  type StockPageModel,
  type StockTile,
  type StockViewKey,
} from '../model'
import { ActLine } from '../../../../lib/undo/ActLine'
import { counted } from '@nexus/factory-domain/product/units/words'
import { KeyText } from '../../../../lib/keys/keys'
import '../../../_shared/stock/stock.css'
import '../stock-pages.css'

export type { StockPageActions, StockPageModel } from '../model'

/**
 * SCR-060 — Stock (Warehouse › Main; design warehouse.stock): the status (updated · live), the notices
 * (the most serious first, the rest behind "n more"), tiles that are saved filters (lots in quarantine, waiting for their
 * Cr VI result, blocked or rejected — each with the stock they hold, per unit — and what reservations hold), and the ONE
 * list frame of stock by material, colour, lot and place (views: by material, by lot, by place, leather one row per
 * hide, on hold). Every on-hand figure opens Movements for that stock key, explained. Values only with the cost grain
 * (the columns are absent otherwise). Adjust stock (a) is one row at a time and says so; the selection exports and puts
 * lots on hold. Totals per unit, never across. N33: the filter bar (material, kind, colour, supplier, site, place, quality, reserved);
 * the tiles count under it.
 *
 * B-W2a-64: Reserved per row (lot and any-lot reservations placed per lot row; Available = on hand − held − reserved, an
 * over-reserved key said, never shown as free); a held row says the quality hold's reason; Put N lots on hold; stock as
 * of a past date (the pill, the read-only notice, every change held); the valued stock list as of the day (PDF, cost
 * grain) in a new tab; below 720 px the rows are cards.
 */
export function StockView({ model, actions, adjustActions, holdActions, moveActions }: { model: StockPageModel; actions?: StockPageActions; adjustActions?: AdjustActions; holdActions?: HoldActions; moveActions?: MoveActions }) {
  return (
    <StockMessages extra={['warehouse-stock', DAILY_NAMESPACE, DEPTH_NAMESPACE]}>
      <Stock model={model} actions={actions} adjustActions={adjustActions} holdActions={holdActions} moveActions={moveActions} />
    </StockMessages>
  )
}

/**
 * B-W2b-327 (design st-grid "every quantity cell is a link: W2b opens the WhyNumber popover first"): what the quantity
 * cells read beside their row — the open "why is it this number" and its read — kept in a context so the grid's cells
 * keep their place while it loads.
 */
interface WhyCellContext {
  prefix: string
  why: { lineId: string; state: Loaded<Why> } | null
  onWhy?: (line: StockLine | null) => void
  onRetry?: () => void
  title: string
}
const WhyContext = createContext<WhyCellContext>({ prefix: '', why: null, title: '' })

/** The on-hand figure: a button that opens "Why is it 84,20 m²?" (key w on a focused row). */
function OnHandCell({ data }: ICellRendererParams<StockLine>) {
  const context = useContext(WhyContext)
  const t = useT(DEPTH_NAMESPACE)
  const s = useT('stock')
  const locale = useLocale()
  if (!data) return null
  const open = context.why?.lineId === data.id
  const figure = data.item.tracking === 'HIDE' && !data.hide ? <Dual hides={data.hides} area={data.onHand} uom={data.item.baseUom} /> : <Qty value={data.onHand} uom={data.item.baseUom} strong />
  const words = `${counted(quantity(data.onHand, locale), s(`uom.${data.item.baseUom}`))}`
  return (
    <DetailPopover
      trigger={<span className="fw-wd-why-trigger">{figure}</span>}
      triggerLabel={t('wd.why.open', { quantity: words })}
      triggerClassName="fw-wd-why-button"
      label={context.title}
      hoverDelay={0}
      open={open}
      onOpenChange={(next) => context.onWhy?.(next ? data : null)}
    >
      {open ? <WhyNumber state={context.why!.state} prefix={context.prefix} onRetry={context.onRetry} /> : null}
    </DetailPopover>
  )
}

const focusedRowId = (): string | null => (typeof document === 'undefined' ? null : ((document.activeElement as HTMLElement | null)?.closest('.ag-row')?.getAttribute('row-id') ?? null))

function Stock({ model, actions, adjustActions, holdActions, moveActions }: { model: StockPageModel; actions?: StockPageActions; adjustActions?: AdjustActions; holdActions?: HoldActions; moveActions?: MoveActions }) {
  const t = useT('warehouse-stock')
  const w = useT(DEPTH_NAMESPACE)
  const s = useT('stock')
  const d = useT(DAILY_NAMESPACE)
  const lists = useT('lists')
  const locale = useLocale()
  const unitWord = useUnitWord()
  const place = { locale, timeZone: model.timeZone }
  const { address, can } = model
  const daily = useMemo(() => model.daily ?? dailyCan([]), [model.daily])
  const pastDate = !!address.asOf
  const [query, setQuery] = useState(address.q)
  useEffect(() => setQuery(address.q), [address.q])
  const typed = useRef(false)
  const latest = useRef(actions)
  latest.current = actions
  useEffect(() => {
    if (!typed.current) return
    const timer = setTimeout(() => latest.current?.onAddress?.({ q: query }), 300)
    return () => clearTimeout(timer)
  }, [query])
  const [selected, setSelected] = useState<readonly string[]>(model.selected ?? [])
  const [help, setHelp] = useState(!!model.helpOpen)
  const [moreNotices, setMoreNotices] = useState(false)
  const crViLots = useMemo(() => new Set(model.crViLots), [model.crViLots])
  const extras = useMemo(() => ({ reservations: pastDate ? [] : (model.reservations ?? []), holds: daily.holdsView && !pastDate ? (model.holds ?? []) : [] }), [model.reservations, model.holds, daily.holdsView, pastDate])
  const lines = useMemo(() => (model.rows ? visibleLines(model.rows, address, can.cost, crViLots, extras) : null), [model.rows, address, can.cost, crViLots, extras])
  const lineIds = lines?.map((line) => line.id).join(',') ?? ''
  useEffect(() => setSelected((current) => current.filter((id) => lineIds.includes(id))), [lineIds])
  useEffect(() => setSelected(model.selected ?? []), [model.selected, address.view])
  const lineOf = (id: string | null) => (id ? (lines?.find((line) => line.id === id) ?? null) : null)
  const picked = (lines ?? []).filter((line) => selected.includes(line.id))
  const adjustLine = picked.length === 1 ? picked[0]! : null
  const several = (model.rows ?? []).some((row) => row.siteId !== model.rows?.[0]?.siteId) || model.sites.length > 1
  const holdReasons = useMemo(() => model.holdReasons ?? [], [model.holdReasons])
  const asOfShown = address.asOf ? asOfWall(address.asOf, model.timeZone) : null
  const asOfDay = asOfShown ? formatDate(`${asOfShown.day}T12:00:00Z`, { locale, timeZone: 'UTC' }) : null

  // a: adjust the focused row (else the one selected); the list frame owns the other keys.
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null
      if (event.metaKey || event.ctrlKey || event.altKey || help || model.adjust || model.hold || model.asOfDialog || model.move) return
      if (target && (target.closest('input, textarea, select, [contenteditable="true"], [role="dialog"], [role="menu"]') || target.isContentEditable)) return
      // B-W2b-327: w = why is this number (the focused row's quantity).
      if (event.key === 'w' && address.tile !== 'low') {
        const line = lineOf(focusedRowId()) ?? adjustLine
        if (!line) return
        event.preventDefault()
        actions?.onWhy?.(line)
        return
      }
      if (event.key !== 'a') return
      const line = lineOf(focusedRowId()) ?? adjustLine
      if (!line || adjustHeldKey(line, can, pastDate)) return
      event.preventDefault()
      actions?.onAdjust?.(line)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  })

  const currency = (line: StockLine) => model.currencies?.[line.item.id] ?? null
  const holdWords = (line: StockLine) => (line.hold ? t('st.heldBy', { reason: reasonLabel(holdReasons, line.hold.reasonCode, locale), day: formatDate(line.hold.placedAt, place) }) : null)
  const reservationsOf = (line: StockLine) =>
    (model.reservations ?? []).filter((entry) => entry.siteId === line.siteId && entry.itemId === line.item.id && entry.itemColourId === (line.colour?.id ?? null) && (entry.lotId === null || entry.lotId === (line.lot?.id ?? null))).reduce((sum, entry) => sum + entry.reservations, 0)
  const places = useMemo(() => placesById(model.places), [model.places])
  // B-W2b-327: Below minimum's words are this step's catalogue's.
  const tileLabel = (tile: StockTile) => (tile === 'low' ? w('wd.low.tile') : t(`st.tile.${tile}`))
  const lotHref = (id: string) => `${model.prefix}${recordAddress({ type: 'Lot', id }, OFFICE_PAGES)}`
  const hideHref = (id: string) => `${model.prefix}${recordAddress({ type: 'Hide', id }, OFFICE_PAGES)}`

  const columns = useMemo<ColDef<StockLine>[]>(() => {
    const keyOf = (line: StockLine) => ({ siteId: line.siteId, itemId: line.item.id, itemColourId: line.colour?.id, lotId: line.lot?.id, hideId: line.hide?.id, locationId: line.location.id, why: true })
    const past = t('st.asOf.notKept')
    const MaterialCell = ({ data }: ICellRendererParams<StockLine>) =>
      data ? (
        <span className="fw-stock-cell fw-stock-grow">
          <span className="fw-stock-wrap" title={`${data.item.code} · ${data.item.name}`}>
            {data.item.code} · {data.item.name}
          </span>
          <span className="fw-stock-sub">{data.colour ? `${data.colour.code} ${data.colour.name}` : t(`st.tracking.${data.item.tracking}`)}</span>
        </span>
      ) : null
    const LotCell = ({ data }: ICellRendererParams<StockLine>) =>
      data ? (
        data.lot ? (
          <span className="fw-stock-cell">
            <Link className="fw-stock-link" href={lotHref(data.lot.id)}>
              {data.lot.code}
            </Link>
            {data.hide ? (
              <Link className="fw-stock-link fw-stock-sub" href={hideHref(data.hide.id)}>
                {data.hide.code}
              </Link>
            ) : (
              <span className="fw-stock-sub">{data.hides > 0 ? s('hides', { count: data.hides }) : ''}</span>
            )}
          </span>
        ) : (
          <span className="fw-stock-sub">{t('st.noLot')}</span>
        )
      ) : null
    const QualityCell = ({ data }: ICellRendererParams<StockLine>) => {
      if (!data) return null
      if (!data.lot) return <span className="fw-stock-sub">{t('st.noQuality')}</span>
      // A quality hold says its reason (B-W2a-64: held stock in words, never as free to use).
      const held = holdWords(data)
      const wait = held ?? (data.lot.qualityStatus === 'RELEASED' ? null : s(crViLots.has(data.lot.id) ? 'wait.crVi' : data.lot.qualityStatus === 'QUARANTINE' ? 'wait.release' : data.lot.qualityStatus === 'BLOCKED' ? 'wait.blocked' : 'wait.rejected'))
      return (
        <span className="fw-stock-cell fw-stock-grow">
          <span className="fw-stk-pills">
            <QualityPill status={data.lot.qualityStatus} />
          </span>
          {/* Two lines, as every row: a quality hold's reason in words on the second (the cards show its pill). */}
          {wait && (
            <span className={data.hold ? 'fw-stock-sub fw-stk-held' : 'fw-stock-sub'} title={wait}>
              {wait}
            </span>
          )}
        </span>
      )
    }
    const LocationCell = ({ data }: ICellRendererParams<StockLine>) =>
      data ? (
        <span className="fw-stock-cell fw-stock-grow">
          <span className="fw-stock-ellipsis">{data.location.code}</span>
          <span className="fw-stock-sub">{several ? `${data.siteCode} · ${data.location.name}` : data.location.name}</span>
        </span>
      ) : null
    // B-W2b-327 (design st-grid "In transit (W2b)"): a transfer's goods on the site's transit place, linked to Transfers.
    const InTransitCell = ({ data }: ICellRendererParams<StockLine>) =>
      data ? (
        isInTransit(data, places) ? (
          <Link className="fw-stock-link" href={transitHref(model.prefix, data.siteId)} title={w('wd.transit.link')}>
            <Qty value={data.onHand} uom={data.item.baseUom} />
          </Link>
        ) : (
          <span className="fw-stock-sub">—</span>
        )
      ) : null
    const PastCell = () => (
      <span className="fw-stock-sub" title={past}>
        —
      </span>
    )
    const ReservedCell = ({ data }: ICellRendererParams<StockLine>) => {
      if (!data) return null
      if (data.reserved === null) return <PastCell />
      const count = reservationsOf(data)
      return (
        <span className="fw-stock-cell" title={count > 0 ? t('st.reservations', { count }) : undefined}>
          <Qty value={data.reserved} uom={data.item.baseUom} />
          {count > 0 && <span className="fw-stock-sub">{t('st.reservations', { count })}</span>}
        </span>
      )
    }
    const HeldCell = ({ data }: ICellRendererParams<StockLine>) => (data ? data.held === null ? <PastCell /> : <Qty value={data.held} uom={data.item.baseUom} /> : null)
    const AvailableCell = ({ data }: ICellRendererParams<StockLine>) => {
      if (!data) return null
      if (data.available === null) return <PastCell />
      // B-W2b-327: goods in transit are not usable at the site until a transfer receives them.
      if (isInTransit(data, places)) return <span className="fw-stock-sub">{w('wd.transit.notHere')}</span>
      const below = Number(data.available) < 0
      return (
        <span className="fw-stock-cell">
          <Qty value={data.available} uom={data.item.baseUom} />
          {below && <span className="fw-stock-sub">{t('st.overReserved')}</span>}
          {data.ofCustomer && <span className="fw-stock-sub">{t('st.ofCustomer')}</span>}
        </span>
      )
    }
    const UnitCostCell = ({ data }: ICellRendererParams<StockLine>) => (data ? <span className="fw-stock-num">{unitCost(data.unitCost, currency(data), locale)}</span> : null)
    const ValueCell = ({ data }: ICellRendererParams<StockLine>) => (data ? <span className="fw-stock-num">{money(data.value, currency(data), locale)}</span> : null)
    return [
      // owr-gh-s2-s4v-warehouse (V12-P01/P28): the table has no room to give at 1440 (its least widths already pass the card), so a
      // long material name ("SEED-LIN-W36 · Seed …" four times: which one?), a hold's reason ("On hold: Quality che…") and a place's
      // name ("In transit to pl…") wrap and the row grows to them (AG autoHeight; the row height stays the floor): nothing is cut.
      { colId: 'material', headerName: t('st.col.material'), minWidth: 190, flex: 1.5, autoHeight: true, cellRenderer: MaterialCell },
      { colId: 'lot', headerName: t('st.col.lot'), minWidth: 165, flex: 1.1, cellRenderer: LotCell },
      { colId: 'quality', headerName: t('st.col.quality'), minWidth: 160, flex: 0.9, autoHeight: true, cellRenderer: QualityCell },
      { colId: 'location', headerName: t('st.col.location'), minWidth: 120, flex: 0.9, autoHeight: true, cellRenderer: LocationCell },
      { colId: 'onHand', headerName: t('st.col.onHand'), minWidth: 155, flex: 0.9, type: 'rightAligned', cellRenderer: OnHandCell },
      { colId: 'inTransit', headerName: w('wd.transit.col'), minWidth: 110, flex: 0.6, type: 'rightAligned', cellRenderer: InTransitCell },
      { colId: 'reserved', headerName: t('st.col.reserved'), minWidth: 120, flex: 0.7, type: 'rightAligned', cellRenderer: ReservedCell },
      { colId: 'held', headerName: t('st.col.held'), minWidth: 125, flex: 0.7, type: 'rightAligned', cellRenderer: HeldCell },
      { colId: 'available', headerName: t('st.col.available'), minWidth: 125, flex: 0.7, type: 'rightAligned', cellRenderer: AvailableCell },
      ...(can.cost
        ? ([
            { colId: 'unitCost', headerName: s('money.unitCost'), minWidth: 130, flex: 0.7, type: 'rightAligned', cellRenderer: UnitCostCell },
            { colId: 'value', headerName: s('money.value'), minWidth: 105, flex: 0.7, type: 'rightAligned', cellRenderer: ValueCell },
          ] satisfies ColDef<StockLine>[])
        : []),
      actionsColumn<StockLine>({
        items: (data) => {
          const held = adjustHeldKey(data, can, pastDate)
          const holdHeld = holdHeldKey([data], daily, pastDate)
          const moveHeld = moveStartHeldKey([data], can, pastDate)
          return [
            ...(data.lot ? [{ id: 'lot', label: t('st.openLot', { code: data.lot.code }), href: lotHref(data.lot.id) }] : []),
            ...(data.hide ? [{ id: 'hide', label: t('st.openHide', { code: data.hide.code }), href: hideHref(data.hide.id) }] : []),
            { id: 'moves', label: t('st.showMoves'), href: movesHref(model.prefix, keyOf(data)) },
            { id: 'adjust', label: t('st.adjustRow'), disabled: !!held, ...(held ? { description: t(held) } : {}), onSelect: () => !held && actions?.onAdjust?.(data) },
            { id: 'hold', label: t('st.holdRow'), disabled: !!holdHeld, ...(holdHeld ? { description: d(holdHeld) } : {}), onSelect: () => !holdHeld && actions?.onHold?.([data]) },
            // B-W2b-327: Move… to another place of the site.
            { id: 'move', label: w('wd.move.row'), disabled: !!moveHeld, ...(moveHeld ? { description: w(moveHeld) } : {}), onSelect: () => !moveHeld && actions?.onMove?.([data]) },
          ]
        },
        menuLabel: (data) => t('st.rowMenu', { material: data.item.code, place: data.location.code }),
      }),
    ]
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [t, s, d, w, locale, model.prefix, can, crViLots, several, model.currencies, model.reservations, holdReasons, pastDate, daily, places])

  if (!can.stockView) {
    return (
      <div className="fw-stock">
        <NoAccess permission="inventory.stock.view" />
      </div>
    )
  }

  const over = model.rows && !pastDate ? overReservedKeys(model.rows, can.cost, model.reservations ?? []) : 0
  const notices = pastDate ? stockNotices(null, model.truncated, null) : stockNotices(model.counts, model.truncated, can.cost ? model.unvalued : null, over).filter((notice) => !model.dismissed.includes(notice.id))
  const [firstNotice, ...otherNotices] = notices
  const barTerm = STOCK_BAR.term(address) // N33
  const under = underTiles(address)
  const reservedLinesAll = model.rows ? visibleLines(model.rows, { ...address, view: 'material', q: '', tile: 'reserved', f: under }, false, crViLots, extras) : null
  const tileWords = (tile: StockTile) => {
    if (tile === 'reserved') return reservedLinesAll === null ? '—' : t('st.tileRows', { count: reservedLinesAll.length })
    if (tile === 'low') return model.low?.status === 'ready' ? w('wd.low.tileCount', { count: onlyKeyFields(under) ? lowUnder(model.low.value.rows, under).length : model.low.value.count }) : '—'
    // N33: under the bar the tiles count the lots of its rows (the API's count knows one site only); never of a cut answer.
    if (under) return model.rows && !model.truncated ? s('lots', { count: tileLots(model.rows, tile, crViLots, under) }) : '—'
    const count = tileCount(tile, model.counts)
    return count === null ? '—' : s('lots', { count })
  }

  const filtered = address.q.trim() !== '' || address.tile === 'crvi' /* N33: the other tiles are in the bar */ || address.view === 'quarantine' || address.view === 'lot' || address.view === 'leather'
  const clearFilters = (
    <Button
      size="sm"
      onClick={() => {
        setQuery('')
        actions?.onAddress?.({ q: '', tile: null, view: 'material', f: '', site: null })
      }}
    >
      {s('common.clearFilters')}
    </Button>
  )
  const state = model.problem ? (
    <ReadFailed problem={model.problem} onRetry={() => actions?.onRetry?.()} />
  ) : model.rows && model.rows.length === 0 && !filtered && !barTerm ? (
    pastDate ? (
      <EmptyState icon={<PackageCheck size={22} aria-hidden />} title={t('st.asOf.empty', { day: asOfDay ?? '' })} />
    ) : (
      <EmptyState
        icon={<PackageCheck size={22} aria-hidden />}
        title={t('st.empty.title')}
        description={t('st.empty.body')}
        action={
          <span className="fw-stock-actions">
            {can.receive && (
              <Button size="sm" variant="primary" asChild>
                <Link href={`${model.prefix}/warehouse/receipts`}>{t('st.empty.receive')}</Link>
              </Button>
            )}
            {can.openingImport && (
              <Button size="sm" asChild>
                <Link href={`${model.prefix}/admin/import?importer=inventory.opening`}>{t('st.importOpening')}</Link>
              </Button>
            )}
          </span>
        }
      />
    )
  ) : lines && lines.length === 0 && (filtered || !barTerm) /* N33: only the bar on: the frame says it, with its Clear */ ? (
    <EmptyState title={s('common.noMatch')} action={filtered ? clearFilters : undefined} />
  ) : undefined

  const search = (
    <Input
      size="sm"
      type="search"
      leadingIcon={<Search size={13} aria-hidden />}
      aria-label={t('st.searchAll')} title={t('st.searchAll')}
      placeholder={t('st.search')}
      value={query}
      onChange={(event) => {
        typed.current = true
        setQuery(event.target.value)
      }}
      onKeyDown={(event) => {
        if (event.key === 'Enter') {
          event.preventDefault()
          typed.current = false
          // A scanned (or typed) hide tag or lot code that names one record opens it; anything else filters.
          const hit = model.rows ? scanTarget(model.rows, query) : null
          if (hit) latest.current?.onOpenRecord?.(hit.type, hit.id)
          else latest.current?.onAddress?.({ q: query })
        }
      }}
    />
  )
  const tools = (
    <span className="fw-stock-actions">
      <Select size="sm" aria-label={t('st.viewLabel')} value={address.view} onChange={(event) => actions?.onAddress?.({ view: event.target.value as StockViewKey })}>
        {STOCK_VIEWS.map((view) => (
          <option key={view} value={view}>
            {t(`st.view.${view}`)}
          </option>
        ))}
      </Select>
      {(address.tile === 'crvi' || address.tile === 'low') /* N33: the other tiles show in the bar */ && (
        <Button size="sm" variant="tonal" onClick={() => actions?.onAddress?.({ tile: null })} aria-label={t('st.removeChip', { chip: tileLabel(address.tile) })}>
          {tileLabel(address.tile)} <X size={12} aria-hidden />
        </Button>
      )}
    </span>
  )
  // N33: the filter bar. Below minimum lists materials, not stock: only what those rows can say.
  const filter = listFilter(STOCK_FILTERS, {
    term: barTerm,
    onTerm: (term) => actions?.onAddress?.(STOCK_BAR.change(address, term)),
    hide: [...(model.sites.length === 1 ? ['site'] : []), ...(address.tile === 'low' ? ['supplier', 'place', 'quality', 'reserved'] : []), ...(pastDate ? ['reserved'] : [])],
    words: { materialKind: (kind) => s(`materialKind.${kind}`), quality: (status) => s(`quality.${status}`), reserved: (value) => t(value === 'true' ? 'st.reservedYes' : 'st.reservedNo') },
  })
  const filterTotals = lines ? unitTotals(onHandPerUnit(lines), unitWord, locale) : '—'
  const pickedTotals = unitTotals(onHandPerUnit(picked), unitWord, locale)
  const value = can.cost && lines ? valueOf(lines, currency) : null
  const ownKeys: ListKey[] = [
    { keys: ['a'], does: t('st.keyAdjust') },
    { keys: ['w'], does: w('wd.why.key') },
  ]
  const adjustHeld = adjustHeldKey(adjustLine, can, pastDate)
  const pickedLots = holdSubjectsOf(picked).subjects.length
  const holdHeld = holdHeldKey(picked, daily, pastDate)
  const bulkMoveHeld = moveStartHeldKey(picked, can, pastDate)
  const today = wallOf(model.now ? Date.parse(model.now) : Date.now(), model.timeZone).day
  const valuedDay = asOfShown?.day ?? today
  const valuedHref = `${model.prefix}/finance/reports/print?${new URLSearchParams({ asOf: valuedDay, ...(address.site ? { site: address.site } : {}) }).toString()}`
  const bulk = (
    <>
      <Button size="sm" aria-label={s('common.export', { count: picked.length })} onClick={() => actions?.onExport?.(picked)}>
        <Download size={13} aria-hidden /> <SelectionLabel>{s('common.export', { count: picked.length })}</SelectionLabel>
      </Button>
      <Button size="sm" variant="warning" aria-label={t('st.holdLots', { count: pickedLots })} heldReason={holdHeld ? d(holdHeld) : null} onClick={() => actions?.onHold?.(picked)}>
        <PauseCircle size={13} aria-hidden /> <SelectionLabel>{t('st.holdLots', { count: pickedLots })}</SelectionLabel>
      </Button>
      <Button size="sm" aria-label={w('wd.move.bulk', { count: picked.length })} heldReason={bulkMoveHeld ? w(bulkMoveHeld) : null} onClick={() => actions?.onMove?.(picked)}>
        <ArrowRightLeft size={13} aria-hidden /> <SelectionLabel>{w('wd.move.bulk', { count: picked.length })}</SelectionLabel>
      </Button>
      <span className="fw-stk-totals">{t('st.selectedTotals', { totals: pickedTotals })}</span>
    </>
  )

  return (
    <div className="fw-stock">
      <div className="fw-stock-head">
        <span className="fw-stock-actions">
          <span className="fw-stk-status" role="status">
            {model.asOf ? s('live.updated', { time: formatTime(model.asOf, place) }) : t('st.notYet')}
            {' · '}
            {pastDate ? t('st.asOf.paused') : s(`live.${model.live}`)}
          </span>
          {asOfDay && (
            <Pill tone="info">
              <CalendarClock size={12} aria-hidden /> {t('st.asOf.pill', { day: asOfDay })}
            </Pill>
          )}
        </span>
        <span className="fw-stock-actions">
          <Menu
            label={<MoreHorizontal size={16} aria-hidden />}
            align="right"
            triggerProps={{ 'aria-label': s('common.more') }}
            items={[
              { id: 'asof', icon: <CalendarClock size={14} aria-hidden />, label: t('st.asOf.open'), onSelect: () => actions?.onAsOf?.(asOfShown ? { day: asOfShown.day, time: asOfShown.time } : { day: new Date(Date.parse(`${today}T12:00:00Z`) - 86_400_000).toISOString().slice(0, 10), time: END_OF_DAY }) },
              ...(can.openingImport && !pastDate ? [{ id: 'import', icon: <Upload size={14} aria-hidden />, label: t('st.importOpening'), href: `${model.prefix}/admin/import?importer=inventory.opening` }] : []),
              { id: 'export', icon: <Download size={14} aria-hidden />, label: t('st.exportView'), disabled: !lines || lines.length === 0, onSelect: () => lines && actions?.onExport?.(lines) },
              can.cost
                ? { id: 'valued', icon: <FileText size={14} aria-hidden />, label: t('st.valued', { day: formatDate(`${valuedDay}T12:00:00Z`, { locale, timeZone: 'UTC' }) }), href: valuedHref, target: '_blank' as const }
                : { id: 'valued', icon: <FileText size={14} aria-hidden />, label: t('st.valued', { day: formatDate(`${valuedDay}T12:00:00Z`, { locale, timeZone: 'UTC' }) }), disabled: true, description: s('common.costHeld') },
              { id: 'keys', label: t('st.shortcuts'), onSelect: () => setHelp(true) },
            ]}
          />
          <Button size="sm" variant="primary" heldReason={adjustHeld ? t(adjustHeld) : null} onClick={() => adjustLine && actions?.onAdjust?.(adjustLine)} aria-keyshortcuts="a">
            <SlidersHorizontal size={14} aria-hidden /> {t('st.adjust')}
          </Button>
        </span>
      </div>

      {asOfShown && asOfDay && (
        <Banner
          tone="info"
          title={t('st.asOf.notice', { day: asOfDay, time: asOfShown.time })}
          action={
            <Button size="sm" onClick={() => actions?.onNow?.()}>
              {t('st.asOf.backToNow')}
            </Button>
          }
        >
          {t('st.asOf.noticeBody')}
        </Banner>
      )}

      {model.notice && <ActLine said={model.notice} tone={model.notice.tone} title={t(model.notice.key, model.notice.params)} onSaid={actions?.onNotice ? () => actions.onNotice?.() : undefined} onDismiss={() => actions?.onNotice?.()} />}
      {model.waiting && <WaitingBanner waiting={model.waiting} prefix={model.prefix} timeZone={model.timeZone} onDismiss={() => actions?.onDismissWaiting?.()} />}

      {firstNotice && (
        <div className="fw-stk-notices">
          {[firstNotice, ...(moreNotices ? otherNotices : [])].map((notice) => (
            <Banner
              key={notice.id}
              tone={notice.tone}
              title={t(notice.key, notice.params)}
              onDismiss={() => actions?.onDismiss?.(notice.id)}
              action={
                notice.tile && address.tile !== notice.tile ? (
                  <Button size="sm" onClick={() => actions?.onAddress?.(STOCK_BAR.tile(address, notice.tile ?? null))}>
                    {t('st.notice.show')}
                  </Button>
                ) : undefined
              }
            />
          ))}
          {otherNotices.length > 0 && (
            <span>
              <Button size="sm" variant="link" onClick={() => setMoreNotices((open) => !open)}>
                {moreNotices ? t('st.notice.fewer') : t('st.notice.more', { count: otherNotices.length })}
              </Button>
            </span>
          )}
        </div>
      )}

      {/* Tiles count today's lots and reservations: as of a past date there are none to count. */}
      {!pastDate && (
        <MetricStrip
          metrics={STOCK_TILES.map((tile) => ({
            label: tileLabel(tile),
            value: tileWords(tile),
            hint: tile === 'low' ? w('wd.low.tileHint') : model.rows ? unitTotals(tile === 'reserved' ? reservedPerUnit(reservedLinesAll ?? []) : tileStock(model.rows, tile, crViLots, extras, under), unitWord, locale) : '—',
            active: address.tile === tile,
            onClick: () => actions?.onAddress?.(STOCK_BAR.tile(address, address.tile === tile ? null : tile)),
          }))}
        />
      )}

      {address.tile === 'low' ? (
        <LowList model={model} actions={actions} search={search} tools={tools} filter={filter} />
      ) : (
      <WhyContext.Provider value={{ prefix: model.prefix, why: model.why ?? null, onWhy: actions?.onWhy, onRetry: actions?.onRetryWhy, title: w('wd.why.label') }}>
      <ListFrame<StockLine>
        label={t('st.tableLabel')}
        rows={state ? [] : lines}
        rowId={(line) => line.id}
        columns={columns}
        count={lines ? t('st.count', { count: lines.length }) : '—'}
        search={search}
        tools={tools}
        filter={filter}
        selection={{ selected, onChange: setSelected, actions: bulk }}
        updates={model.updates > 0 && !pastDate ? { count: model.updates, onShow: () => actions?.onShowUpdates?.() } : null}
        keys={ownKeys}
        onHelp={() => setHelp(true)}
        onOpen={(line) => (line.hide ? actions?.onOpenRecord?.('Hide', line.hide.id) : line.lot ? actions?.onOpenRecord?.('Lot', line.lot.id) : undefined)}
        state={state}
        focusRow={model.focusRow}
        // Below 720 px the same rows as cards (B-W2b-18: the list frame's DS GridCardList, replacing the composed StockCards).
        cards={{ hrefOf: (line) => (line.hide ? hideHref(line.hide.id) : line.lot ? lotHref(line.lot.id) : null) }}
      />
      </WhyContext.Provider>
      )}
      {address.tile !== 'low' && lines && lines.length > 0 && (
        <p className="fw-stk-totals">
          {t('st.totals', { totals: filterTotals })}
          {hidesOf(lines) > 0 ? ` · ${s('hides', { count: hidesOf(lines) })}` : ''}
          {!pastDate && reservedPerUnit(lines).length > 0 ? ` · ${t('st.reservedTotals', { totals: unitTotals(reservedPerUnit(lines), unitWord, locale) })}` : ''}
          {can.cost && <> · {t('st.totalValue', { value: value ? money(value.amount, value.currency, locale) : '—' })}</>}
        </p>
      )}

      {model.adjust && <AdjustDialog model={model.adjust} actions={adjustActions} />}
      {model.hold && <HoldDialog model={model.hold} actions={holdActions} />}
      {model.move && <MoveDialog model={model.move} places={model.places ?? []} actions={moveActions} />}
      {model.asOfDialog && <AsOfDialog model={model} actions={actions} />}

      {help && (
        <Modal open onClose={() => setHelp(false)} title={t('st.shortcuts')} size="sm">
          <ul className="fw-stk-keys">
            {listKeys(ownKeys, true).map((entry) => (
              <li key={entry.does}>
                <b><KeyText>{entry.keys.join(' ')}</KeyText></b> — {entry.does.startsWith('keys.') ? lists(entry.does) : entry.does}
              </li>
            ))}
          </ul>
        </Modal>
      )}
    </div>
  )
}

/**
 * Stock as of a date (design warehouse.stock pop:st-asof, opened from ⋯ "Stock as of a date…"): the day (a DateField, no
 * later than today) and the time (end of day by default), "Now" back to the stock now, the note that values use that
 * day's valuation rows and that held / reserved / available are not kept for past days; "Show stock as of this date" is
 * held with its reason (no day, a moment still to come).
 */
function AsOfDialog({ model, actions }: { model: StockPageModel; actions?: StockPageActions }) {
  const d = useT(DAILY_NAMESPACE)
  const s = useT('stock')
  const locale = useLocale()
  const draft = model.asOfDialog!
  const now = model.now ? Date.parse(model.now) : Date.now()
  const today = wallOf(now, model.timeZone).day
  const heldKey = asOfHeldKey(draft.day, draft.time, now, model.timeZone)
  const set = (patch: Partial<typeof draft>) => actions?.onAsOf?.({ ...draft, ...patch })
  return (
    <Modal
      open
      onClose={() => actions?.onAsOf?.(null)}
      size="sm"
      title={d('asof.title')}
      footer={
        <>
          <Button size="sm" variant="quiet" onClick={() => actions?.onNow?.()}>
            {d('asof.now')}
          </Button>
          <span className="grow" />
          <Button size="sm" onClick={() => actions?.onAsOf?.(null)}>
            {s('common.cancel')}
          </Button>
          <Button size="sm" variant="primary" heldReason={heldKey ? d(heldKey) : null} onClick={() => actions?.onAsOfShow?.(draft)}>
            <CalendarClock size={13} aria-hidden /> {d('asof.show')}
          </Button>
        </>
      }
    >
      <div className="fw-stk-form">
        <div className="fw-stk-asof">
          <Field label={d('asof.day')} required>
            <DateField value={draft.day} onChange={(day) => set({ day })} locale={INTL_LOCALE[locale]} max={today} ariaLabel={d('asof.day')} clearable={false} />
          </Field>
          <Field label={d('asof.time')} hint={d('asof.timeHint')}>
            <Input type="time" value={draft.time} onChange={(event) => set({ time: event.target.value || END_OF_DAY })} aria-label={d('asof.time')} />
          </Field>
        </div>
        <p className="fw-stk-hint">{d('asof.note')}</p>
      </div>
    </Modal>
  )
}
