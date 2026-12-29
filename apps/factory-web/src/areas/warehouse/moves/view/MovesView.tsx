'use client'

import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import Link from 'next/link'
import { Download, MoreHorizontal, Search, SlidersHorizontal, Trash2, X } from 'lucide-react'
import { Banner, Card, DetailPopover, EmptyState, Menu, MetricStrip, SummaryTable } from '@nexus/ui/components'
import { actionsColumn, SelectionLabel, type ColDef, type ICellRendererParams } from '@nexus/ui/grid'
import { Button, Input, Pill, Select, Spinner } from '@nexus/ui/primitives'
import { Modal } from '../../../../lib/i18n/ds-parts'
import { ListFrame } from '../../../../list-frame/ListFrame'
import { listKeys, type ListKey } from '../../../../list-frame/model'
import { formatDate, formatDateTime, formatTime } from '../../../../lib/i18n/format'
import { useLocale, useT } from '../../../../lib/i18n/provider'
import { recordAddress } from '../../../../lib/records/record-links'
import { OFFICE_PAGES } from '../../../../shell/nav/office-nav'
import type { LedgerRow, MoveReason } from '../../../_shared/stock/api'
import { money, quantity, reverseHeldKey, signed } from '../../../_shared/stock/model'
import { NoAccess, Qty, ReadFailed, ReasonTag, StockMessages } from '../../../_shared/stock/parts'
import { AdjustDialog } from '../../stock/adjust/AdjustDialog'
import type { AdjustActions } from '../../stock/adjust/model'
import type { WriteOffActions } from '../../stock/daily/dialog-model'
import { DAILY_NAMESPACE, reasonLabel } from '../../stock/daily/model'
import { WriteOffDialog } from '../../stock/daily/WriteOffDialog'
import { explainsFigure, hasKey, MOVE_BAR, MOVE_TILES, openPeriod, PERIODS, runningBalances, sideKey, tileActive, tileCount, tileFilter, writeOffHeldKey, type MovesPageActions, type MovesPageModel, type Period } from '../model'
import { MoveDetailModal, ReverseDialog } from './MoveDialogs'
// B-W2b-327: the balance bridge, posting days, adjustments waiting for a yes.
import { DEPTH_NAMESPACE } from '../../stock/depth/model'
import { BalanceBridge } from '../../stock/depth/view/BalanceBridge'
import { WaitingBanner, waitingWords } from '../../stock/depth/view/AdjustParts'
import { requestHref } from '../../stock/depth/model'
import type { MoveRow } from '../model'
// N33: the filter bar.
import { MOVE_FILTERS } from '@nexus/factory-domain/views/filters/lists/warehouse'
import { listFilter } from '../../../../list-frame/filters/model'
import { ActLine } from '../../../../lib/undo/ActLine'
import { wordFor } from '@nexus/factory-domain/product/units/words'
import { KeyText } from '../../../../lib/keys/keys'
import '../../stock/depth/depth.css'
import '../../../_shared/stock/stock.css'
import '../../stock/stock-pages.css'

export type { MovesPageActions, MovesPageModel } from '../model'

/**
 * SCR-064 — Movements (Warehouse › Main; design warehouse.moves, Owner answer W2 B): the append-only stock ledger as ONE
 * long fast grid that reads its next page as you scroll (no pages, no Show more). Opened from a stock figure it explains
 * the figure first ("why is it this number": the moves summed by reason, adds up ✓ or the gap in words), then the rows
 * with their running balance. Tiles are saved filters (adjustments, scraps, count differences, reversals; moves not
 * valued yet with the cost grain only). No edit anywhere: a move is reversed one at a time from its detail, with the
 * mirror shown first (an issue to a work order or its return: the whole of it). A floor move names its tablet, never a worker (Owner answer W1); values with the cost grain only.
 * B-W2a-64: Write off… (the shared dialog: reason, photo, an NCR, the value leaving stock), the Write-offs tile and the
 * count differences tile (30 days), the text search across the whole ledger, the filter's whole count, and a write-off's
 * reason in words on its row.
 * N33: material, lot, place, reason, day, note, reversals, posting date and site are in the bar above the list; the period and
 * what it counts by stay beside the search, and a colour or a hide a link names stays a chip.
 */
export function MovesView({ model, actions, adjustActions, writeOffActions }: { model: MovesPageModel; actions?: MovesPageActions; adjustActions?: AdjustActions; writeOffActions?: WriteOffActions }) {
  return (
    <StockMessages extra={['warehouse-stock', DAILY_NAMESPACE, DEPTH_NAMESPACE]}>
      <Moves model={model} actions={actions} adjustActions={adjustActions} writeOffActions={writeOffActions} />
    </StockMessages>
  )
}

const focusedRowId = (): string | null => (typeof document === 'undefined' ? null : ((document.activeElement as HTMLElement | null)?.closest('.ag-row')?.getAttribute('row-id') ?? null))

function Moves({ model, actions, adjustActions, writeOffActions }: { model: MovesPageModel; actions?: MovesPageActions; adjustActions?: AdjustActions; writeOffActions?: WriteOffActions }) {
  const t = useT('warehouse-stock')
  const s = useT('stock')
  const d = useT(DAILY_NAMESPACE)
  const w = useT(DEPTH_NAMESPACE)
  const lists = useT('lists')
  const locale = useLocale()
  const place = { locale, timeZone: model.timeZone }
  const { address, can } = model
  const [selected, setSelected] = useState<readonly string[]>(model.selected ?? [])
  const [help, setHelp] = useState(!!model.helpOpen)
  const rowIds = model.rows?.map((row) => row.id).join(',') ?? ''
  useEffect(() => setSelected((current) => current.filter((id) => rowIds.includes(id))), [rowIds])
  const balances = useMemo(() => (model.rows ? runningBalances(model.rows, model.closing) : null), [model.rows, model.closing])
  const rowOf = (id: string | null) => (id ? (model.rows?.find((row) => row.id === id) ?? null) : null)
  const latest = useRef(actions)
  latest.current = actions
  const [query, setQuery] = useState(address.q)
  useEffect(() => setQuery(address.q), [address.q])
  const typed = useRef(false)
  useEffect(() => {
    if (!typed.current) return
    const timer = setTimeout(() => latest.current?.onAddress?.({ q: query }), 300)
    return () => clearTimeout(timer)
  }, [query])
  const writeOffReasons = useMemo(() => model.writeOffReasons ?? [], [model.writeOffReasons])

  // r: reverse the focused move (its detail, where the reversal is shown first); a: adjust.
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null
      if (event.metaKey || event.ctrlKey || event.altKey || help || model.detail || model.reverse || model.adjust || model.writeOff) return
      if (target && (target.closest('input, textarea, select, [contenteditable="true"], [role="dialog"], [role="menu"]') || target.isContentEditable)) return
      if (event.key === 'r') {
        const row = rowOf(focusedRowId())
        if (!row || reverseHeldKey(row, can)) return
        event.preventDefault()
        latest.current?.onReverse?.(row)
      } else if (event.key === 'a' && can.adjust && explainsFigure(address)) {
        event.preventDefault()
        latest.current?.onAdjust?.()
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  })

  const columns = useMemo<ColDef<LedgerRow>[]>(() => {
    const docHref = (row: LedgerRow) => (row.document ? `${model.prefix}${row.document.type === 'GoodsReceipt' ? `/warehouse/receipts/${encodeURIComponent(row.document.id)}` : recordAddress({ type: 'WorkOrder', id: row.document.id }, OFFICE_PAGES)}` : null)
    const sideWords = (side: LedgerRow['from']) => {
      const key = sideKey(side)
      return key ? { main: s(key), sub: '' } : { main: side.location?.code ?? '—', sub: side.location?.name ?? '' }
    }
    // B-W2b-327 (SCM-196): a move dated apart says the day it counts on in the books under the day it happened.
    const WhenCell = ({ data }: ICellRendererParams<LedgerRow>) => {
      const postingDate = (data as MoveRow | undefined)?.postingDate ?? null
      return data ? (
        <span className="fw-stock-cell" title={t('mv.clocks', { device: formatDateTime(data.occurredAt, place), server: formatDateTime(data.createdAt, place) })}>
          <span className="fw-stock-num">{formatDateTime(data.occurredAt, place)}</span>
          <span className={postingDate ? 'fw-stock-sub fw-stock-warning' : 'fw-stock-sub'}>{postingDate ? w('wd.posting.countsOnShort', { day: formatDate(`${postingDate}T12:00:00Z`, { locale, timeZone: 'UTC' }) }) : data.siteCode}</span>
        </span>
      ) : null
    }
    const ReasonCell = ({ data }: ICellRendererParams<LedgerRow>) =>
      data ? (
        <span className="fw-stock-cell">
          <span className={data.reversedById ? 'fw-stock-struck' : undefined}>
            <ReasonTag reason={data.reason} />
          </span>
          <span className="fw-stock-sub">
            {data.reversalOfId ? (
              <button type="button" className="fw-stk-reason-button" onClick={() => actions?.onOpen?.(data.reversalOfId)}>
                {t('mv.reversalOf')}
              </button>
            ) : data.reversedById ? (
              <button type="button" className="fw-stk-reason-button" onClick={() => actions?.onOpen?.(data.reversedById)}>
                {t('mv.reversedBy')}
              </button>
            ) : data.writeOff ? (
              t('mv.writeOff', { reason: reasonLabel(writeOffReasons, data.writeOff.reasonCode, locale) })
            ) : (
              ''
            )}
          </span>
        </span>
      ) : null
    const MaterialCell = ({ data }: ICellRendererParams<LedgerRow>) =>
      data ? (
        <span className="fw-stock-cell fw-stock-grow">
          <span className="fw-stock-wrap" title={`${data.item.code} · ${data.item.name}`}>
            {data.item.code} · {data.item.name}
          </span>
          <span className="fw-stock-sub">{data.colour ? `${data.colour.code} ${data.colour.name}` : ''}</span>
        </span>
      ) : null
    const LotCell = ({ data }: ICellRendererParams<LedgerRow>) =>
      data ? (
        <span className="fw-stock-cell">
          {data.lot ? (
            <Link className="fw-stock-link" href={`${model.prefix}${recordAddress({ type: 'Lot', id: data.lot.id }, OFFICE_PAGES)}`}>
              {data.lot.code}
            </Link>
          ) : (
            <span className="fw-stock-sub">—</span>
          )}
          {data.hide && (
            <Link className="fw-stock-link fw-stock-sub" href={`${model.prefix}${recordAddress({ type: 'Hide', id: data.hide.id }, OFFICE_PAGES)}`}>
              {data.hide.code}
            </Link>
          )}
        </span>
      ) : null
    const RouteCell = ({ data }: ICellRendererParams<LedgerRow>) => {
      if (!data) return null
      const from = sideWords(data.from)
      const to = sideWords(data.to)
      return (
        <span className="fw-stock-cell" title={`${[from.main, from.sub].filter(Boolean).join(' · ')} → ${[to.main, to.sub].filter(Boolean).join(' · ')}`}>
          <span className="fw-stock-ellipsis">{from.main}</span>
          <span className="fw-stock-sub">→ {to.main}</span>
        </span>
      )
    }
    const QuantityCell = ({ data }: ICellRendererParams<LedgerRow>) => {
      if (!data) return null
      const keyed = hasKey(address)
      const unit = s(`uom.${data.item.baseUom}`)
      return (
        <span className="fw-stock-cell">
          <span className={`fw-stock-num${data.reversedById ? ' fw-stock-struck' : ''}`}>{keyed ? `${signed(data.delta, locale)} ${unit}` : `${quantity(data.baseQuantity, locale)} ${unit}`}</span>
          {data.uom !== data.item.baseUom && <span className="fw-stock-sub">{t('mv.asEntered', { quantity: quantity(data.quantity, locale), unit: wordFor(quantity(data.quantity, locale), s(`uom.${data.uom}`)) })}</span>}
        </span>
      )
    }
    const BalanceCell = ({ data }: ICellRendererParams<LedgerRow>) => (data && balances ? <Qty value={balances.get(data.id) ?? null} uom={data.item.baseUom} /> : null)
    const DocumentCell = ({ data }: ICellRendererParams<LedgerRow>) => {
      if (!data) return null
      const href = docHref(data)
      // A write-off's note is kept as "<CODE>: <note>": its own note is shown (the reason is in the reason cell).
      const note = data.writeOff ? data.writeOff.note : data.note
      const extra = note ?? (href && data.reference && data.reference !== data.document?.number ? data.reference : null)
      return (
        <span className="fw-stock-cell" title={[data.document?.number ?? data.reference, note].filter(Boolean).join(' · ') || undefined}>
          {href && data.document ? (
            <Link className="fw-stock-link" href={href}>
              {data.document.number}
            </Link>
          ) : (
            <span className="fw-stock-ellipsis">{data.reference ?? '—'}</span>
          )}
          {extra && <span className="fw-stock-sub">{extra}</span>}
        </span>
      )
    }
    const PostedCell = ({ data }: ICellRendererParams<LedgerRow>) => {
      if (!data) return null
      const by = data.postedBy
      const main = by.audience === 'FLOOR' ? (by.device ? s('postedBy.FLOOR', { device: by.device.name }) : s('postedBy.floorNoDevice')) : by.audience === 'SYSTEM' ? s('postedBy.SYSTEM') : (by.name ?? s('postedBy.officeNoName'))
      return <span className="fw-stock-ellipsis">{main}</span>
    }
    const ValueCell = ({ data }: ICellRendererParams<LedgerRow>) => (data ? <span className="fw-stock-num">{data.valuation ? money(data.valuation.valueAmount, data.valuation.currency, locale) : '—'}</span> : null)
    return [
      { colId: 'when', headerName: t('mv.col.when'), minWidth: 155, flex: 0.8, cellRenderer: WhenCell },
      { colId: 'reason', headerName: t('mv.col.reason'), minWidth: 140, flex: 0.9, cellRenderer: ReasonCell },
      // owr-gh-s2-s4v-warehouse (V12-P11): "Lot · hide" holds a whole code — "SEED-LOT-LEA-01" and "…-09", "SEED-HIDE-0002" and "…-0009"
      // looked the same cut ("PROTO-LOT-KAN-01" is ~130 px): 160. The material ("SEED-LIN-W39 · S…", "P-LEA-KAN · Kang…") wraps and the
      // row grows to it (AG autoHeight; the row height stays the floor), so Material gives 25 and From → to 10: the owner's columns
      // with Value still take the 1,270 px they took (N12: 1,190 now — the old 80 px ⋯ became the design system's actionsColumn).
      { colId: 'material', headerName: t('mv.col.material'), minWidth: 135, flex: 1.3, autoHeight: true, cellRenderer: MaterialCell },
      { colId: 'lot', headerName: t('mv.col.lot'), minWidth: 160, flex: 0.8, cellRenderer: LotCell },
      { colId: 'route', headerName: t('mv.col.route'), minWidth: 130, flex: 1, cellRenderer: RouteCell },
      { colId: 'quantity', headerName: t('mv.col.quantity'), minWidth: 105, flex: 0.7, type: 'rightAligned', cellRenderer: QuantityCell },
      ...(balances ? ([{ colId: 'balance', headerName: t('mv.col.balance'), minWidth: 100, flex: 0.7, type: 'rightAligned', cellRenderer: BalanceCell }] satisfies ColDef<LedgerRow>[]) : []),
      { colId: 'document', headerName: t('mv.col.documentNote'), minWidth: 150, flex: 1.1, cellRenderer: DocumentCell },
      { colId: 'posted', headerName: t('mv.col.posted'), minWidth: 115, flex: 0.8, cellRenderer: PostedCell },
      ...(can.cost ? ([{ colId: 'value', headerName: s('money.value'), minWidth: 100, flex: 0.7, type: 'rightAligned', cellRenderer: ValueCell }] satisfies ColDef<LedgerRow>[]) : []),
      actionsColumn<LedgerRow>({
        items: (data) => {
          const held = reverseHeldKey(data, can)
          const href = docHref(data)
          const keyHref = `${model.prefix}/warehouse/moves?${new URLSearchParams({ site: data.siteId, item: data.item.id, ...(data.colour ? { colour: data.colour.id } : {}), ...(data.lot ? { lot: data.lot.id } : {}), ...(data.hide ? { hide: data.hide.id } : {}) }).toString()}`
          return [
            { id: 'open', label: t('mv.openMove'), onSelect: () => actions?.onOpen?.(data.id) },
            { id: 'reverse', label: t('mv.reverse'), disabled: !!held, ...(held ? { description: s(held) } : {}), onSelect: () => !held && actions?.onReverse?.(data) },
            ...(href && data.document ? [{ id: 'doc', label: t('mv.openDocument', { number: data.document.number }), href }] : []),
            { id: 'key', label: t('mv.showKey'), href: keyHref },
          ]
        },
        menuLabel: (data) => t('mv.rowMenu', { reason: s(`reason.${data.reason}`), material: data.item.code }),
      }),
    ]
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [t, s, w, locale, model.prefix, can, balances, address.item, address.lot, address.hide, address.location, writeOffReasons])

  if (!can.stockView) {
    return (
      <div className="fw-stock">
        <NoAccess permission="inventory.stock.view" />
      </div>
    )
  }

  const explain = model.explain?.status === 'ready' ? model.explain.value : null
  const chips: { name: 'colour' | 'hide'; label: string }[] = []
  const firstRow = model.rows?.[0]
  if (address.colour) chips.push({ name: 'colour', label: t('mv.chip.colour', { code: explain?.colour?.code ?? firstRow?.colour?.code ?? '…' }) })
  if (address.hide) chips.push({ name: 'hide', label: t('mv.chip.hide', { code: explain?.hide?.code ?? firstRow?.hide?.code ?? '…' }) })

  const term = MOVE_BAR.term(address)
  const filter = listFilter(MOVE_FILTERS, {
    term,
    onTerm: (next) => actions?.onAddress?.(MOVE_BAR.change(address, next)),
    hide: model.sites.length === 1 ? ['site'] : [],
    labels: { date: w('wd.posting.byEntry') },
    words: {
      reason: (value) => s(`reason.${value}`),
      note: (value) => t(`mv.note.${value}`),
      reversed: (value) => t(`mv.reversed.${value}`),
      dated: (value) => w(value === 'back' ? 'wd.posting.datedBack' : 'wd.posting.datedSame'),
    },
  })
  // What filters beside the bar; with the bar alone the frame itself says that no row has these filters.
  const beside = chips.length > 0 || address.writeOffs !== null || address.q.trim() !== '' || address.period !== openPeriod(address)
  const clearFilters = (
    <Button
      size="sm"
      onClick={() => {
        typed.current = false
        setQuery('')
        actions?.onAddress?.({ site: null, item: null, colour: null, lot: null, hide: null, location: null, reasons: [], note: null, reversed: null, writeOffs: null, dated: null, by: 'entry', q: '', period: '30d', f: '' })
      }}
    >
      {s('common.clearFilters')}
    </Button>
  )
  const state = model.problem ? (
    <ReadFailed problem={model.problem} onRetry={() => actions?.onRetry?.()} />
  ) : model.rows && model.rows.length === 0 ? (
    beside ? (
      <EmptyState title={s('common.noMatch')} action={clearFilters} />
    ) : term !== '' ? undefined : (
      <EmptyState
        title={t('mv.empty.title')}
        description={t('mv.empty.body')}
        action={
          can.receive ? (
            <Button size="sm" variant="primary" asChild>
              <Link href={`${model.prefix}/warehouse/receipts`}>{t('st.empty.receive')}</Link>
            </Button>
          ) : undefined
        }
      />
    )
  ) : undefined

  const search = (
    <Input
      size="sm"
      type="search"
      leadingIcon={<Search size={13} aria-hidden />}
      aria-label={t('mv.searchAll')} title={t('mv.searchAll')}
      placeholder={t('mv.search')}
      value={query}
      onChange={(event) => {
        typed.current = true
        setQuery(event.target.value)
      }}
      onKeyDown={(event) => {
        if (event.key === 'Enter') {
          event.preventDefault()
          typed.current = false
          latest.current?.onAddress?.({ q: query })
        }
      }}
    />
  )
  const tools = (
    <span className="fw-stock-actions">
      <Select size="sm" aria-label={t('mv.period.label')} value={address.period} onChange={(event) => actions?.onAddress?.({ period: event.target.value as Period })}>
        {PERIODS.map((period) => (
          <option key={period} value={period}>
            {t(`mv.period.${period}`)}
          </option>
        ))}
      </Select>
      {/* B-W2b-327 (SCM-196): the period by the day it happened or the day it counts on in the books. */}
      <Select size="sm" aria-label={w('wd.posting.byLabel')} value={address.by} onChange={(event) => actions?.onAddress?.({ by: event.target.value === 'posting' ? 'posting' : 'entry' })}>
        <option value="entry">{w('wd.posting.byEntry')}</option>
        <option value="posting">{w('wd.posting.byPosting')}</option>
      </Select>
    </span>
  )

  const tiles = MOVE_TILES.filter((tile) => tile !== 'unvalued' || can.cost)
  const pickedRows = (model.rows ?? []).filter((row) => selected.includes(row.id))
  const ownKeys: ListKey[] = [
    { keys: ['r'], does: t('mv.keyReverse') },
    ...(can.adjust ? [{ keys: ['a'], does: t('st.keyAdjust') }] : []),
  ]
  const adjustHeld = !can.adjust ? t('st.held.noAdjust') : !explainsFigure(address) ? t('mv.held.noKey') : null
  const writeOffHeld = writeOffHeldKey(address, can)
  const total = model.rowCount ?? null
  const count = model.rows
    ? model.done
      ? t('mv.countAll', { count: total ?? model.rows.length })
      : total !== null
        ? t('mv.countOf', { loaded: model.rows.length, count: total })
        : t('mv.countLoaded', { count: model.rows.length })
    : '—'

  return (
    <div className="fw-stock">
      <div className="fw-stock-head">
        <span className="fw-stock-actions">
          <span className="fw-stk-status" role="status">
            {model.asOf ? s('live.updated', { time: formatTime(model.asOf, place) }) : t('st.notYet')}
            {' · '}
            {s(`live.${model.live}`)}
            {' · '}
            {t(`mv.period.${address.period}`)}
          </span>
          <WaitingPopover model={model} actions={actions} />
        </span>
        <span className="fw-stock-actions">
          <Menu
            label={<MoreHorizontal size={16} aria-hidden />}
            align="right"
            triggerProps={{ 'aria-label': s('common.more') }}
            items={[
              { id: 'export', icon: <Download size={14} aria-hidden />, label: t('mv.exportLoaded'), disabled: !model.rows || model.rows.length === 0, onSelect: () => model.rows && actions?.onExport?.(model.rows) },
              { id: 'keys', label: t('st.shortcuts'), onSelect: () => setHelp(true) },
            ]}
          />
          <Button size="sm" heldReason={writeOffHeld ? d(writeOffHeld) : null} onClick={() => actions?.onWriteOff?.()}>
            <Trash2 size={14} aria-hidden /> {t('mv.writeOffOpen')}
          </Button>
          <Button size="sm" variant="primary" heldReason={adjustHeld} onClick={() => actions?.onAdjust?.()} aria-keyshortcuts="a">
            <SlidersHorizontal size={14} aria-hidden /> {t('st.adjust')}
          </Button>
        </span>
      </div>

      {model.notice && <ActLine said={model.notice} tone={model.notice.tone} title={t(model.notice.key, model.notice.params)} onSaid={actions?.onNotice ? () => actions.onNotice?.() : undefined} onDismiss={() => actions?.onNotice?.()} />}
      {model.waitingNotice && <WaitingBanner waiting={model.waitingNotice} prefix={model.prefix} timeZone={model.timeZone} onDismiss={() => actions?.onDismissWaitingNotice?.()} />}

      {explainsFigure(address) && <WhyPanel model={model} actions={actions} />}

      <MetricStrip
        metrics={tiles.map((tile) => {
          const value = tileCount(tile, model.counts)
          return {
            label: t(`mv.tile.${tile}`),
            value: value === null ? '—' : String(value),
            hint: t(`mv.tileHint.${tile}`),
            ...(tileFilter(tile) ? { active: tileActive(tile, address), onClick: () => actions?.onAddress?.(MOVE_BAR.tile(address, tile)) } : {}),
          }
        })}
      />

      {address.writeOffs && (
        <div className="fw-stk-chips">
          <Button size="sm" variant="tonal" aria-label={t('st.removeChip', { chip: t('mv.chip.writeOffs') })} onClick={() => actions?.onAddress?.({ writeOffs: null })}>
            {t('mv.chip.writeOffs')} <X size={12} aria-hidden />
          </Button>
        </div>
      )}

      {chips.length > 0 && (
        <div className="fw-stk-chips" aria-label={t('mv.chips')}>
          {chips.map((chip) => (
            <Button
              key={chip.name}
              size="sm"
              variant="tonal"
              aria-label={t('st.removeChip', { chip: chip.label })}
              onClick={() => actions?.onAddress?.({ [chip.name]: null })}
            >
              {chip.label} <X size={12} aria-hidden />
            </Button>
          ))}
        </div>
      )}

      <ListFrame<LedgerRow>
        label={t('mv.tableLabel')}
        rows={state ? [] : model.rows}
        rowId={(row) => row.id}
        columns={columns}
        count={
          <span className="fw-stock-inline">
            {count}
            {model.loadingMore && <Spinner size={12} />}
          </span>
        }
        search={search}
        tools={tools}
        filter={filter}
        selection={{
          selected,
          onChange: setSelected,
          actions: (
            <>
              <Button size="sm" aria-label={s('common.export', { count: pickedRows.length })} onClick={() => actions?.onExport?.(pickedRows)}>
                <Download size={13} aria-hidden /> <SelectionLabel>{s('common.export', { count: pickedRows.length })}</SelectionLabel>
              </Button>
              <span className="fw-stk-hint">{t('mv.oneAtATime')}</span>
            </>
          ),
        }}
        updates={model.updates > 0 ? { count: model.updates, onShow: () => actions?.onShowUpdates?.() } : null}
        endless={{ onNearEnd: () => actions?.onMore?.(), loading: model.loadingMore, done: model.done }}
        keys={ownKeys}
        onHelp={() => setHelp(true)}
        onOpen={(row) => actions?.onOpen?.(row.id)}
        state={state}
        focusRow={model.focusRow}
      />

      {model.detail && <MoveDetailModal model={model} actions={actions} />}
      {model.reverse && <ReverseDialog model={model} actions={actions} />}
      {model.adjust && <AdjustDialog model={model.adjust} actions={adjustActions} />}
      {model.writeOff && <WriteOffDialog model={model.writeOff} actions={writeOffActions} />}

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
 * "Why is it this number" (design mv-why): the figure, the moves summed by reason (a reason filters the grid to it), adds
 * up ✓ or the gap in words — and since B-W2b-327 the balance bridge (start → each reason → on hand, the DS Waterfall) over
 * the address's period, read from `GET /inventory/why` (by the days the moves happened, or count on in the books).
 */
function WhyPanel({ model, actions }: { model: MovesPageModel; actions?: MovesPageActions }) {
  const t = useT('warehouse-stock')
  const s = useT('stock')
  const w = useT(DEPTH_NAMESPACE)
  const locale = useLocale()
  const loaded = model.explain
  if (!loaded || loaded.status === 'loading') {
    return (
      <Card padded>
        <p className="fw-stk-hint" role="status">
          <Spinner size={14} /> {t('mv.why.loading')}
        </p>
      </Card>
    )
  }
  if (loaded.status === 'error') return <ReadFailed problem={loaded.problem} onRetry={() => actions?.onRetry?.()} />
  const why = loaded.value
  const unit = s(`uom.${why.uom}`)
  const what = [`${why.item.code} · ${why.item.name}`, why.colour?.name, why.lot ? t('adj.lot', { code: why.lot.code }) : null, why.hide ? t('adj.hide', { code: why.hide.code }) : null, why.location ? why.location.code : t('mv.why.wholeSite')].filter(Boolean).join(' · ')
  const q = (value: string) => quantity(value, locale)
  const day = (value: string) => formatDate(`${value}T12:00:00Z`, { locale, timeZone: 'UTC' })
  const pickReason = (reason: MoveReason) => actions?.onAddress?.({ reasons: model.address.reasons.length === 1 && model.address.reasons[0] === reason ? [] : [reason] })
  return (
    <Card padded>
      <div className="fw-stk-why">
        <div className="fw-wd-stack">
          <SummaryTable
            label={t('mv.why.tableLabel')}
            columns={[t('mv.why.col.reason'), t('mv.why.col.moves'), t('mv.why.col.in'), t('mv.why.col.out'), t('mv.why.col.net')]}
            align={['left', 'right', 'right', 'right', 'right']}
            widths={['34%', undefined, undefined, undefined, undefined]}
            stackOnPhone
            rows={[
              ...(why.period.from ? [{ id: 'start', cells: [w('wd.why.startOn', { day: day(why.period.from) }), '', '', '', `${q(why.start)} ${unit}`] }] : []),
              ...why.steps.map((row) => ({
                id: row.reason,
                cells: [
                  <button key="r" type="button" className="fw-stk-reason-button" aria-pressed={model.address.reasons.includes(row.reason)} onClick={() => pickReason(row.reason)}>
                    {s(`reason.${row.reason}`)}
                  </button>,
                  String(row.moves),
                  `${q(row.in)} ${unit}`,
                  `${q(row.out)} ${unit}`,
                  `${signed(row.net, locale)} ${unit}`,
                ],
              })),
              { id: 'sum', cells: [<b key="s">{t('mv.why.sum')}</b>, String(why.moves), '', '', <b key="n">{`${q(why.sum)} ${unit}`}</b>] },
            ]}
          />
          <BalanceBridge why={why} prefix={model.prefix} />
        </div>
        <div className="fw-stk-why-sum">
          <span className="fw-stk-hint">{t('mv.why.title')}</span>
          <p className="fw-stk-why-figure">{`${q(why.end)} ${unit}`}</p>
          <span className="fw-stock-sub" title={what}>
            {what}
          </span>
          <span className="fw-stk-hint">{why.period.from ? w('wd.why.period', { from: day(why.period.from), to: day(why.period.to) }) : w('wd.why.periodAll', { to: day(why.period.to) })}</span>
          <span className="fw-stk-hint">{w(why.basis === 'POSTING' ? 'wd.why.basisPosting' : 'wd.why.basisEntry')}</span>
          {why.addsUp ? <Banner tone="success" title={t('mv.why.addsUp', { quantity: q(why.end), unit })} /> : <Banner tone="danger" title={t('mv.why.gap', { gap: signed(why.gap, locale), unit })} />}
          {why.end !== why.onHandNow && <span className="fw-stk-hint">{w('wd.why.now', { quantity: q(why.onHandNow), unit })}</span>}
          <span className="fw-stk-hint">{t('mv.why.formula')}</span>
        </div>
      </div>
    </Card>
  )
}

/**
 * Waiting for approval (design warehouse.moves pop:mv-approval; page.conn Approvals): the adjustments worth more than the
 * warehouse rules' value that wait for a yes — what, the stock from → to, "Waiting for approval by Finance since 10:42" and
 * Open request (Home › Approvals). Shown once there is one; `?waiting=` opens it (Approvals links a request's subject here).
 */
const noSubscribe = () => () => {}
const onClient = () => true
const onServer = () => false

function WaitingPopover({ model, actions }: { model: MovesPageModel; actions?: MovesPageActions }) {
  const w = useT(DEPTH_NAMESPACE)
  const s = useT('stock')
  const locale = useLocale()
  const place = { locale, timeZone: model.timeZone }
  // Opened from the address (`?waiting=`) only once the page is hydrated: a popover open on the server's first render
  // would draw a portal the server's HTML does not have.
  const hydrated = useSyncExternalStore(noSubscribe, onClient, onServer)
  const waiting = model.waiting
  if (!waiting || waiting.status === 'loading') return null
  const count = waiting.status === 'ready' ? waiting.value.count : null
  if (count === 0) return null
  const rows = waiting.status === 'ready' ? waiting.value.rows : []
  const focus = model.address.waiting && model.address.waiting !== 'all' ? model.address.waiting : null
  return (
    <DetailPopover
      trigger={
        <span className="fw-stock-inline">
          <Pill tone={count === null ? 'danger' : 'warning'}>{count === null ? '!' : String(count)}</Pill> {w('wd.waiting.button')}
        </span>
      }
      triggerLabel={count === null ? w('wd.waiting.buttonFailed') : w('wd.waiting.buttonLabel', { count })}
      label={w('wd.waiting.title')}
      hoverDelay={0}
      open={hydrated && model.address.waiting !== null}
      onOpenChange={(open) => actions?.onWaiting?.(open)}
    >
      <div className="fw-wd-why">
        <h3 className="fw-wd-h3">{w('wd.waiting.title')}</h3>
        {waiting.status === 'error' ? (
          <Banner
            tone="danger"
            title={s(waiting.problem)}
            action={
              <Button size="sm" onClick={() => actions?.onRetryWaiting?.()}>
                {s('problem.retry')}
              </Button>
            }
          />
        ) : (
          <ul className="fw-wd-moves">
            {rows.map((row) => (
              <li key={row.requestId} aria-current={focus === row.requestId || focus === row.taskId ? 'true' : undefined}>
                <span className="fw-stock-cell">
                  <b>{`${row.item.code} · ${row.location.code}`}</b>
                  <span className="fw-stock-sub">{w(row.direction === 'IN' ? 'wd.waiting.up' : 'wd.waiting.down', { quantity: quantity(row.baseQuantity, locale), unit: wordFor(quantity(row.baseQuantity, locale), s(`uom.${row.item.baseUom}`)), from: quantity(row.onHand.from, locale), to: quantity(row.onHand.to, locale) })}</span>
                  <span className="fw-stock-sub">{waitingWords(w, row, place)}</span>
                </span>
                <Link className="fw-stock-link" href={requestHref(model.prefix, row.taskId)}>
                  {w('wd.waiting.open')}
                </Link>
              </li>
            ))}
          </ul>
        )}
        {waiting.status === 'ready' && waiting.value.count > rows.length && <p className="fw-wd-muted">{w('wd.waiting.more', { count: waiting.value.count - rows.length })}</p>}
        <p className="fw-wd-muted">{w('wd.waiting.note')}</p>
      </div>
    </DetailPopover>
  )
}
