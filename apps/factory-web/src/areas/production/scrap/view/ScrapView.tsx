'use client'

import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import Link from 'next/link'
import { BarChart3, Check, Download, MoreHorizontal, Search, ShieldOff } from 'lucide-react'
import { Banner, Card, EmptyState, Menu, MetricStrip, PerformanceGraph } from '@nexus/ui/components'
import { actionsColumn, SelectionLabel, type ColDef, type ICellRendererParams } from '@nexus/ui/grid'
import { Button, Input, Pill, SegmentedControl, Select, Tag } from '@nexus/ui/primitives'
import { Modal } from '../../../../lib/i18n/ds-parts'
import { ListFrame } from '../../../../list-frame/ListFrame'
import { listKeys, type ListKey } from '../../../../list-frame/model'
import { formatDate, formatTime } from '../../../../lib/i18n/format'
import { useLocale, useT } from '../../../../lib/i18n/provider'
import { WithMessages } from '../../../../record-panels/i18n'
import { useIntoSight } from '../../../../lib/into-sight/use-into-sight'
import type { LiveState } from '../../_shared/hooks'
import type { Replacement } from '../../cutting/api'
import type { OverLimitAnswer, ScrapRow, ScrapTiles } from '../api'
import { Unread } from '../../../_shared/Unread'
import {
  APPROVAL_TONE,
  approvable,
  DIMENSIONS,
  KIND_TONE,
  materialsText,
  moneyText,
  pareto,
  periodApplies,
  PERIODS,
  reasonWord,
  REPLACEMENT_TONE,
  SCRAP_BAR,
  SCRAP_NAMESPACE,
  SCRAP_VIEWS,
  TILES,
  tileValue,
  viewAddress,
  type Dimension,
  type Period,
  type Phrase,
  type ScrapAddress,
  type ScrapCan,
  type ScrapView as SavedView,
} from '../model'
import { ReplaceDialog, ScrapItemDialog, say, type ReplaceDraftModel } from './ScrapDialogs'
// B-W2b-126: second quality (MES-133) and a rework's repair (MES-132).
import { downgradeOpenHeld, type DowngradeDraft, type SecondTotals } from '../model'
import { DowngradeDialog, type DowngradeModel, type RepairModel } from './SecondDialogs'
// owr-s5-ns-recut-w (no-stops S1b; C56): Make the recut ticket.
import type { OverrideInput } from '@nexus/factory-domain/core/overrides'
import type { RecutDraft } from '../model'
import { RecutTicketDialog } from './RecutTicketDialog'
import '../scrap.css'
// N33: the filter bar above the list (the customer too).
import { SCRAP_FILTERS } from '@nexus/factory-domain/views/filters/lists/production'
import { listFilter } from '../../../../list-frame/filters/model'
// F-PR-02: the Customer column.
import { useProductionWords } from '../../../../lib/production/words'
import type { CustomerFilterState } from '../../_shared/customer/model'
import { useCustomerCell } from '../../_shared/customer/view/CustomerFilter'
// B-W2b-F51: a refusal names the missing right in words, never its code.
import { rightRef } from '../../../../lib/i18n/rights'
import { sized } from '../../../../lib/size'
import { KeyText } from '../../../../lib/keys/keys'

export interface ScrapModel {
  readonly prefix: string
  readonly can: ScrapCan
  /** The signed-in person (a lower quantity is never decided by the one who asked). */
  readonly me: string
  readonly address: ScrapAddress
  readonly timeZone: string
  readonly rows: { readonly items: readonly ScrapRow[] | null; readonly problem: string | null }
  /** N33: the rows the chart counts (the filters without its own pressed bar); absent: the rows. */
  readonly chart?: readonly ScrapRow[]
  readonly tiles: ScrapTiles | null
  /** The open lower-quantity requests (their version and who asked). */
  readonly reductions: readonly Replacement[]
  /** They could not be read: a row must not say that nothing waits on it. */
  readonly reductionsUnread?: boolean
  readonly asOf: string | null
  readonly live: LiveState
  readonly updates: number
  readonly slow: boolean
  /** Rows shown (pages of 50 over the rows read). */
  readonly shown: number
  readonly chartOpen: boolean
  readonly busy: boolean
  /** A refused decision or replacement, in words (shown in its dialog). */
  readonly problem: Phrase | null
  readonly notice: { readonly tone: 'success' | 'danger' | 'info' | 'warning'; readonly words: Phrase } | null
  readonly replace: ReplaceDraftModel | null
  /** B-W2b-126: the downgrades' totals (the tile), the downgrade dialog, the open rework's repair. */
  readonly second?: SecondTotals | null
  readonly downgrade?: DowngradeModel | null
  readonly repair?: RepairModel | null
  /** owr-s5-ns-recut-w (no-stops S1b): Make the recut ticket of a row's open recut request (absent or null: closed). */
  readonly recut?: RecutDraft | null
  /** F-PR-02: whether a cell says a customer's name (the filter is the bar's: N33). */
  readonly customers?: CustomerFilterState
  /** Design cases. */
  readonly selected?: readonly string[]
  readonly focusRow?: number
  readonly helpOpen?: boolean
  readonly refusing?: boolean
}

export interface ScrapActions {
  onAddress?: (next: Partial<ScrapAddress>) => void
  onMore?: () => void
  onRetry?: () => void
  onShowUpdates?: () => void
  onChart?: (open: boolean) => void
  onApprove?: (reductions: readonly Replacement[]) => void
  onRefuse?: (reduction: Replacement, note: string) => void
  /** Yes or no to a report's scrap over the site's limit (a no with its reason). */
  onAnswer?: (row: ScrapRow, answer: OverLimitAnswer) => void
  onReplace?: (rowId: string | null) => void
  onReplaceDraft?: (draft: ReplaceDraftModel['draft']) => void
  onAsk?: () => void
  onExport?: (ids: string[]) => void
  onDismissNotice?: () => void
  /** B-W2b-126: open (or close, null) Downgrade to second quality for a row; its draft; send it; withdraw a downgrade. */
  onDowngrade?: (rowId: string | null) => void
  onDowngradeDraft?: (draft: DowngradeDraft) => void
  onDowngradeGo?: () => void
  onWithdraw?: (row: ScrapRow, reason: string) => void
  /** owr-s5-ns-recut-w (no-stops S1b): open Make the recut ticket for a row's open recut request (null closes); its From; send it. */
  onRecut?: (target: { readonly rowId: string; readonly replacementId: string } | null) => void
  onRecutSource?: (source: string) => void
  /** Make the ticket; from "Do it anyway…", again with its override. */
  onRecutGo?: (override?: OverrideInput) => void
  onRecutAnywayCancel?: () => void
}

/**
 * SCR-140 — Scrap & rework (Production › Floor control; design production.scrap, workspace-list): the head (as of,
 * live, Pareto by reason, Approve N as the selection-aware primary, ⋯ Export / keys), the tiles (scrap today in pieces,
 * rework open, reports over the site's limit that wait for a yes or no (answered in the row's detail), lower quantities
 * waiting for approval, recuts to cut, downgraded to second quality — each a saved filter),
 * By reason (the pareto of scrap and rework by reason, operation or style: bars and the cumulative line; a bar
 * filters the list), and the shared list frame of every scrap and rework row with its reason and what replaces it:
 * date, work order, bundle, operation, size, part, pieces, kind, reason, lot / hide and area, replacement, approval,
 * station, value (cost grain only). A row opens its detail (`?open=`; A approve, R refuse, J / K next); Replace scrapped
 * quantity asks a recut or a lower order quantity. B-W2b-126: Second quality… sends scrapped garments to second quality
 * with a reason instead of scrap (a SECOND row; ESPR); a rework row's detail says its repair at the repair station. Never a
 * person: work orders, bundles, operations and stations.
 */
export function ScrapView({ model, actions, alone }: { model: ScrapModel; actions?: ScrapActions; /** Their own that nobody else could decide: what they may do about it (lib/alone). */ alone?: ReactNode }) {
  return (
    <WithMessages namespaces={[SCRAP_NAMESPACE, 'lists']}>
      <Page model={model} actions={actions} alone={alone} />
    </WithMessages>
  )
}

function Page({ model, actions, alone }: { model: ScrapModel; actions?: ScrapActions; alone?: ReactNode }) {
  const t = useT(SCRAP_NAMESPACE)
  const lists = useT('lists')
  const locale = useLocale()
  const place = { locale, timeZone: model.timeZone }
  const [help, setHelp] = useState(!!model.helpOpen)
  // A bar of the chart says which rows are listed: they stand below it, so they come into sight (the tiles: lib/into-sight/rows-in-sight).
  const [list, showList] = useIntoSight<HTMLDivElement>()
  const [selected, setSelected] = useState<readonly string[]>(model.selected ?? [])
  const filtered = model.rows.items // N33: the API filters and searches
  const shown = filtered?.slice(0, model.shown) ?? null
  const shownKey = shown?.map((row) => row.id).join(',') ?? ''
  useEffect(() => setSelected((current) => current.filter((id) => shownKey.includes(id))), [shownKey])
  useEffect(() => setSelected(model.selected ?? []), [model.selected])
  const picked = (shown ?? []).filter((row) => selected.includes(row.id))
  const reach = approvable(picked, model.reductions, model.can, model.me)
  const approveHeld = !model.can.approve ? t('held.permission', { right: rightRef('production.scrap.approve') }) : model.busy ? t('held.busy') : reach.length === 0 ? t(picked.length === 0 ? 'held.approve.none' : 'held.approve.nothing') : null

  if (!model.can.view) {
    return (
      <div className="fw-scrap">
        <Card padded>
          <EmptyState icon={<ShieldOff size={24} aria-hidden />} title={t('page.noAccess.title')} description={t('page.noAccess.body', { right: rightRef('production.scrap.view') })} />
        </Card>
      </div>
    )
  }

  const ownKeys: ListKey[] = []
  const open = model.address.open ? (filtered ?? []).find((row) => row.id === model.address.open) ?? null : null
  const more = [
    ...((filtered?.length ?? 0) > 0 ? [{ id: 'export', label: t('page.export'), onSelect: () => actions?.onExport?.((filtered ?? []).map((row) => row.id)) }] : []),
    { id: 'keys', label: t('page.shortcuts'), onSelect: () => setHelp(true) },
  ]

  return (
    <div className="fw-scrap">
      <div className="fw-scrap-head">
        <span className="fw-scrap-status" role="status">
          {model.asOf ? t('common.updated', { time: formatTime(model.asOf, place) }) : t('common.notYet')}
          {' · '}
          {t(`live.${model.live}`)}
        </span>
        <span className="fw-scrap-actions">
          <Button size="sm" aria-pressed={model.chartOpen} onClick={() => actions?.onChart?.(!model.chartOpen)}>
            <BarChart3 size={14} aria-hidden /> {t('page.pareto')}
          </Button>
          <Button size="sm" variant="primary" heldReason={approveHeld} onClick={() => actions?.onApprove?.(reach)}>
            <Check size={14} aria-hidden /> {reach.length > 0 ? t('page.approveN', { count: reach.length }) : t('page.approve')}
          </Button>
          <Menu label={<MoreHorizontal size={16} aria-hidden />} align="right" triggerProps={{ 'aria-label': t('page.more') }} items={more} />
        </span>
      </div>

      {model.notice && (
        <Banner
          tone={model.notice.tone}
          title={say(t, model.notice.words)}
          action={
            <Button size="sm" variant="quiet" onClick={() => actions?.onDismissNotice?.()}>
              {t('common.dismiss')}
            </Button>
          }
        />
      )}

      {alone}

      {model.reductionsUnread && <Unread title={t('list.reductionsUnread')} onRetry={actions?.onRetry} />}

      <section aria-label={t('tiles.label')}>
        <MetricStrip
          metrics={TILES.map((tile) => {
            const value = tileValue(tile.id, model.tiles, model.second ?? null)
            const view = tile.view
            return {
              label: t(`tile.${tile.id}`),
              value,
              onClick: () => actions?.onAddress?.(viewAddress(model.address, model.address.view === view ? 'all' : view)),
              active: model.address.view === view,
              ...(tile.id === 'downgraded' ? { hint: model.second ? t('tile.downgradedHint', { today: model.second.today }) : t('tile.downgradedUnread') } : {}),
              ...(((tile.id === 'toApprove' && (model.tiles?.reductionsToApprove ?? 0) > 0) || (tile.id === 'overLimit' && (model.tiles?.waitingApproval ?? 0) > 0)) ? { accent: 'var(--nds-warning)' } : {}),
            }
          })}
        />
      </section>

      {model.chartOpen && <ParetoCard model={model} actions={actions} rows={model.chart ?? filtered ?? []} onPicked={showList} />}

      <div className="fw-scrap-rows" ref={list}>
        <ScrapList model={model} actions={actions} filtered={filtered} shown={shown} selected={selected} onSelected={setSelected} picked={picked} reach={reach} ownKeys={ownKeys} onHelp={() => setHelp(true)} />
      </div>

      {open && <ScrapItemDialog model={model} row={open} ids={(filtered ?? []).map((row) => row.id)} actions={actions} />}
      {model.replace && <ReplaceDialog model={model} actions={actions} />}
      {model.downgrade && <DowngradeDialog model={model} actions={actions} />}
      {model.recut && <RecutTicketDialog model={model} actions={actions} />}
      {help && (
        <Modal open onClose={() => setHelp(false)} title={t('common.shortcuts')} size="sm">
          <ul className="fw-scrap-list">
            {listKeys(ownKeys, true).map((entry) => (
              <li key={entry.does}>
                <span>
                  <b><KeyText>{entry.keys.join(' ')}</KeyText></b> — {entry.does.startsWith('keys.') ? lists(entry.does) : entry.does}
                </span>
              </li>
            ))}
            <li>
              <span>
                <b>A R J K</b> — {t('page.detailKeys')}
              </span>
            </li>
          </ul>
        </Modal>
      )}
    </div>
  )
}

function ParetoCard({ model, actions, rows, onPicked }: { model: ScrapModel; actions?: ScrapActions; rows: readonly ScrapRow[]; onPicked: () => void }) {
  const t = useT(SCRAP_NAMESPACE)
  const locale = useLocale()
  const bars = pareto(rows, model.address.by, locale)
  const label = (key: string, text: string) => (key === '' ? t('pareto.other') : text)
  return (
    <Card padded className="fw-scrap-card">
      <div className="fw-scrap-card-head">
        <h2 className="fw-scrap-h2">{t('pareto.title')}</h2>
        <SegmentedControl
          size="sm"
          ariaLabel={t('pareto.dimension')}
          value={model.address.by}
          onChange={(value) => actions?.onAddress?.({ by: value as Dimension, group: null })}
          options={DIMENSIONS.map((dimension) => ({ value: dimension, label: t(`pareto.by.${dimension}`) }))}
        />
      </div>
      {bars.length === 0 ? (
        <p className="fw-scrap-hint">{t('pareto.none')}</p>
      ) : (
        <div className="fw-scrap-pareto">
          <PerformanceGraph
            data={bars.map((bar) => ({ group: label(bar.key, bar.label), pieces: bar.pieces, cumulative: bar.cumulative }))}
            xKey="group"
            left={{ key: 'pieces', label: t('pareto.pieces'), color: 'var(--nds-danger)', axis: 'left', shape: 'bar', axisLabel: t('pareto.pieces') }}
            right={{ key: 'cumulative', label: t('pareto.cumulative'), color: 'var(--nds-info)', axis: 'right', domain: [0, 100], format: (value) => `${value} %`, axisLabel: t('pareto.cumulative') }}
            height={220}
          />
          <ul className="fw-scrap-bars" aria-label={t('pareto.filter')}>
            {bars.map((bar) => (
              <li key={bar.key || 'other'}>
                <Button size="sm" variant={model.address.group === bar.key ? 'primary' : 'quiet'} aria-pressed={model.address.group === bar.key} heldReason={bar.key === '' ? t('pareto.otherHeld') : null} onClick={() => {
                  actions?.onAddress?.({ group: model.address.group === bar.key ? null : bar.key })
                  if (model.address.group !== bar.key) onPicked()
                }}>
                  <span className="fw-scrap-bar-label">{label(bar.key, bar.label)}</span>
                  <span className="fw-scrap-num">{t('pareto.barValue', { pieces: bar.pieces, cumulative: bar.cumulative })}</span>
                </Button>
              </li>
            ))}
          </ul>
        </div>
      )}
      <p className="fw-scrap-hint">{t('pareto.hint')}</p>
    </Card>
  )
}

function ScrapList({
  model,
  actions,
  filtered,
  shown,
  selected,
  onSelected,
  picked,
  reach,
  ownKeys,
  onHelp,
}: {
  model: ScrapModel
  actions?: ScrapActions
  filtered: readonly ScrapRow[] | null
  shown: readonly ScrapRow[] | null
  selected: readonly string[]
  onSelected: (ids: string[]) => void
  picked: readonly ScrapRow[]
  reach: readonly Replacement[]
  ownKeys: ListKey[]
  onHelp: () => void
}) {
  const t = useT(SCRAP_NAMESPACE)
  const locale = useLocale()
  const place = { locale, timeZone: model.timeZone }
  const [query, setQuery] = useState(model.address.q)
  useEffect(() => setQuery(model.address.q), [model.address.q])
  const typed = useRef(false)
  const latest = useRef(actions)
  latest.current = actions
  useEffect(() => {
    if (!typed.current) return
    const timer = setTimeout(() => latest.current?.onAddress?.({ q: query }), 300)
    return () => clearTimeout(timer)
  }, [query])

  const words = useProductionWords()
  const customerCell = useCustomerCell(model.customers?.names ?? false)
  const columns = useMemo<ColDef<ScrapRow>[]>(() => {
    const WhenCell = ({ data }: ICellRendererParams<ScrapRow>) =>
      data ? (
        <span className="fw-scrap-cell">
          <span className="fw-scrap-num">{formatDate(data.at, place)}</span>
          <span className="fw-scrap-sub">{formatTime(data.at, place)}</span>
        </span>
      ) : null
    const BundleCell = ({ data }: ICellRendererParams<ScrapRow>) =>
      data ? (
        <span className="fw-scrap-cell fw-scrap-grow">
          <span className="fw-scrap-wrap">{data.bundle?.code ?? '—'}</span>
          <span className="fw-scrap-sub">{t('list.sizePart', { size: `${data.cell.colourwayCode} ${sized(data.cell.size)}`, part: data.part ?? t('list.whole') })}</span>
        </span>
      ) : null
    const WorkOrderCell = ({ data }: ICellRendererParams<ScrapRow>) =>
      data ? (
        <span className="fw-scrap-cell">
          {model.can.workOrders ? (
            <Link className="fw-scrap-link" href={`${model.prefix}/production/work-orders/${data.workOrder.id}`}>
              {data.workOrder.number}
            </Link>
          ) : (
            <span>{data.workOrder.number}</span>
          )}
          <span className="fw-scrap-sub">{data.workOrder.style?.code ?? ''}</span>
        </span>
      ) : null
    const KindCell = ({ data }: ICellRendererParams<ScrapRow>) =>
      data ? (
        <span className="fw-scrap-cell">
          <span>
            <Pill tone={KIND_TONE[data.kind]}>{t(`kind.${data.kind}`)}</Pill>
          </span>
          {data.kind === 'REWORK' && data.status && <span className="fw-scrap-sub">{t(`rework.${data.status}`)}</span>}
          {data.kind === 'SECOND' && data.downgrade?.withdrawn && <span className="fw-scrap-sub">{t('second.withdrawn')}</span>}
        </span>
      ) : null
    const ReasonCell = ({ data }: ICellRendererParams<ScrapRow>) => (data ? <span className="fw-scrap-wrap" title={data.reasonCode}>{reasonWord(data, locale)}</span> : null)
    const ReplacementCell = ({ data }: ICellRendererParams<ScrapRow>) =>
      data ? (
        data.replacements.length === 0 ? (
          <span className="fw-scrap-hint">—</span>
        ) : (
          <span className="fw-scrap-inline">
            {data.replacements.map((replacement) => (
              <Tag key={replacement.id} tone={REPLACEMENT_TONE[replacement.status] ?? 'neutral'}>
                {t('replacement.chip', { kind: t(`replacement.kind.${replacement.kind}`), quantity: replacement.quantity, status: t(`replacement.status.${replacement.status}`) })}
              </Tag>
            ))}
          </span>
        )
      ) : null
    const ApprovalCell = ({ data }: ICellRendererParams<ScrapRow>) => {
      if (!data) return null
      const reduce = data.replacements.find((replacement) => replacement.kind === 'REDUCE')
      // A report over the site's limit: its yes or no (a lower quantity is asked only after the yes).
      if (!reduce && data.approval) return <Pill tone={APPROVAL_TONE[data.approval.state]}>{t(`overLimit.state.${data.approval.state}`)}</Pill>
      return reduce ? <Pill tone={REPLACEMENT_TONE[reduce.status] ?? 'neutral'}>{t(`approval.${reduce.status}`)}</Pill> : <span className="fw-scrap-hint">—</span>
    }
    return [
      // owr-s5-gh-visual-2 (V11-P21): at 1440 the Pieces header shrank to "P…" and others were cut ("Bundle, siz…", "Lot / hide and…"),
      // the values too ("SEED-BN-00…", "BLK 52 · whole …", "Visible stitc…"). Pieces takes 90 (its name and its menu), from Kind
      // (−8: the "Second quality" pill holds) and Operation (−10, wraps); the long headers wrap; bundle, operation, reason and lot
      // wrap and the row grows to them (AG autoHeight). The table stays over its card (pinned More, scroll hint: BASE gh-b-19).
      { colId: 'at', headerName: t('col.date'), minWidth: 110, flex: 0.6, cellRenderer: WhenCell, valueGetter: (params) => params.data?.at ?? '' },
      { colId: 'workOrder', headerName: t('col.workOrder'), minWidth: 120, flex: 0.8, cellRenderer: WorkOrderCell, valueGetter: (params) => params.data?.workOrder.number ?? '' },
      { colId: 'customer', headerName: words.t('customer.column'), minWidth: 110, flex: 0.7, valueGetter: (params) => (params.data ? customerCell(params.data) : '') },
      { colId: 'bundle', headerName: t('col.bundle'), minWidth: 125, flex: 0.9, wrapHeaderText: true, autoHeaderHeight: true, autoHeight: true, cellRenderer: BundleCell, valueGetter: (params) => params.data?.bundle?.code ?? '' },
      { colId: 'operation', headerName: t('col.operation'), minWidth: 105, flex: 0.9, wrapText: true, autoHeight: true, valueGetter: (params) => (params.data?.operation ? `${params.data.operation.seq} · ${params.data.operation.name}` : '—') },
      { colId: 'pieces', headerName: t('col.pieces'), minWidth: 90, flex: 0.35, type: 'rightAligned', valueGetter: (params) => params.data?.pieces ?? 0 },
      { colId: 'kind', headerName: t('col.kind'), minWidth: 120, flex: 0.7, cellRenderer: KindCell },
      { colId: 'reason', headerName: t('col.reason'), minWidth: 115, flex: 0.9, autoHeight: true, cellRenderer: ReasonCell },
      { colId: 'lot', headerName: t('col.lot'), minWidth: 140, flex: 1.2, wrapHeaderText: true, autoHeaderHeight: true, wrapText: true, autoHeight: true, valueGetter: (params) => (params.data ? materialsText(params.data, locale) : '') },
      { colId: 'replacement', headerName: t('col.replacement'), minWidth: 135, flex: 1.1, cellRenderer: ReplacementCell },
      { colId: 'approval', headerName: t('col.approval'), minWidth: 90, flex: 0.55, cellRenderer: ApprovalCell },
      { colId: 'station', headerName: t('col.station'), minWidth: 75, flex: 0.45, valueGetter: (params) => params.data?.station?.code ?? '—' },
      ...(model.can.cost ? [{ colId: 'value', headerName: t('col.value'), minWidth: 100, flex: 0.7, type: 'rightAligned', valueGetter: (params) => (params.data ? moneyText(params.data.value, params.data.currency, locale) : '') } satisfies ColDef<ScrapRow>] : []),
      actionsColumn<ScrapRow>({
        items: (data) => [
          { id: 'open', label: t('common.open'), onSelect: () => actions?.onAddress?.({ open: data.id }) },
          ...(data.kind === 'SCRAP' ? [{ id: 'replace', label: t('replace.open'), onSelect: () => actions?.onReplace?.(data.id) }] : []),
          // B-W2b-126: held rows say why in the detail; the menu offers it only where it can go.
          ...(data.kind === 'SCRAP' && !downgradeOpenHeld(data, model.can) ? [{ id: 'second', label: t('second.open'), onSelect: () => actions?.onDowngrade?.(data.id) }] : []),
          ...(model.can.workOrders ? [{ id: 'workOrder', label: t('list.workOrder'), href: `${model.prefix}/production/work-orders/${data.workOrder.id}` }] : []),
        ],
        menuLabel: (data) => t('list.rowMenu', { number: data.workOrder.number }),
      }),
    ]
  }, [t, locale, model.prefix, model.can.workOrders, model.can.cost, model.can.downgrade, model.timeZone, actions, words, customerCell])

  const items = model.rows.items
  // N33: the filter bar (the one kind and the one customer of an older link are read into it).
  const bar = listFilter(SCRAP_FILTERS, {
    term: SCRAP_BAR.term(model.address),
    onTerm: (term) => actions?.onAddress?.({ ...SCRAP_BAR.change(model.address, term), group: null }),
    words: { kind: (value) => t(`kind.${value}`), approval: (value) => t(`approval.${value}`) },
  })
  const narrowed = model.address.q.trim() !== '' || (model.address.view !== 'all' && model.address.view !== 'second') || model.address.group !== null
  const state = model.rows.problem ? (
    <EmptyState title={t('list.failed')} description={t(model.rows.problem)} action={<Button size="sm" onClick={() => actions?.onRetry?.()}>{t('common.retry')}</Button>} />
  ) : filtered && filtered.length === 0 && !(bar.term && !narrowed) /* N33: the frame says it */ ? (
    narrowed ? (
      <EmptyState
        title={t('list.noMatch.title')}
        description={t('list.noMatch.body')}
        action={
          <Button
            size="sm"
            onClick={() => {
              setQuery('')
              actions?.onAddress?.({ q: '', view: 'all', kind: null, group: null, party: null, f: '' })
            }}
          >
            {t('common.clearFilters')}
          </Button>
        }
      />
    ) : (
      <EmptyState title={t('list.empty.title')} description={t('list.empty.body')} />
    )
  ) : undefined

  return (
    <>
      <ListFrame<ScrapRow>
        label={t('list.tableLabel')}
        filter={bar /* N33 */}
        rows={state ? [] : shown}
        rowId={(row) => row.id}
        columns={columns}
        count={filtered ? t('common.countOf', { count: shown?.length ?? 0, total: filtered.length }) : '—'}
        search={
          <Input
            size="sm"
            type="search"
            leadingIcon={<Search size={13} aria-hidden />}
            aria-label={t('list.search')}
            placeholder={t('list.search')}
            value={query}
            onChange={(event) => {
              typed.current = true
              setQuery(event.target.value)
            }}
          />
        }
        tools={
          <span className="fw-scrap-inline">
            <Select size="sm" aria-label={t('list.viewLabel')} value={model.address.view} onChange={(event) => actions?.onAddress?.(viewAddress(model.address, event.target.value as SavedView))}>
              {SCRAP_VIEWS.map((view) => (
                <option key={view} value={view}>
                  {t(`view.${view}`)}
                </option>
              ))}
            </Select>
            {/* N33: open work is every date's, and a day picked in the bar says its own days. */}
            {periodApplies(model.address) && (
              <Select size="sm" aria-label={t('list.periodLabel')} value={model.address.period} onChange={(event) => actions?.onAddress?.({ period: event.target.value as Period })}>
                {PERIODS.map((period) => (
                  <option key={period} value={period}>
                    {t(`period.${period}`)}
                  </option>
                ))}
              </Select>
            )}
          </span>
        }
        selection={{
          selected,
          onChange: onSelected,
          actions: (
            <>
              <Button size="sm" variant="primary" heldReason={!model.can.approve ? t('held.permission', { right: rightRef('production.scrap.approve') }) : reach.length === 0 ? t('held.approve.nothing') : model.busy ? t('held.busy') : null} onClick={() => actions?.onApprove?.(reach)}>
                <Check size={13} aria-hidden /> <SelectionLabel>{t('page.approveN', { count: reach.length })}</SelectionLabel>
              </Button>
              <Button size="sm" aria-label={t('bulk.export', { count: picked.length })} onClick={() => actions?.onExport?.(picked.map((row) => row.id))}>
                <Download size={13} aria-hidden /> <SelectionLabel>{t('bulk.export', { count: picked.length })}</SelectionLabel>
              </Button>
            </>
          ),
        }}
        updates={model.updates > 0 ? { count: model.updates, onShow: () => actions?.onShowUpdates?.() } : null}
        more={filtered && shown && filtered.length > shown.length ? { label: t('common.more'), onMore: () => actions?.onMore?.() } : null}
        keys={ownKeys}
        onHelp={onHelp}
        onOpen={(row) => actions?.onAddress?.({ open: row.id })}
        state={state}
        focusRow={model.focusRow}
      />
      {model.slow && items === null && !model.rows.problem && (
        <p className="fw-scrap-hint" role="status">
          {t('list.loadingSlow')}
        </p>
      )}
      <p className="fw-scrap-hint">{t('list.hint', { period: t(`period.${periodApplies(model.address) ? model.address.period : 'all'}`) })}</p>
    </>
  )
}
