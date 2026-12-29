'use client'

import { useEffect, useMemo, useRef, useState } from 'react'
import Link from 'next/link'
import { Download, Plus, Search } from 'lucide-react'
import { EmptyState, MetricStrip } from '@nexus/ui/components'
import { actionsColumn, SelectionLabel, type ColDef, type ICellRendererParams } from '@nexus/ui/grid'
import { Button, Input, Select } from '@nexus/ui/primitives'
import { ListFrame } from '../../../../../list-frame/ListFrame'
import type { ListKey } from '../../../../../list-frame/model'
import { formatDate, formatTime } from '../../../../../lib/i18n/format'
import { useLocale } from '../../../../../lib/i18n/provider'
import type { CountRow } from '../../api'
import { ROW_VIEWS, TILES, type ListView } from '../../model'
// N33: the filter bar above the list.
import { COUNT_FILTERS } from '@nexus/factory-domain/views/filters/lists/warehouse'
import { listFilter } from '../../../../../list-frame/filters/model'
import { CountsMessages, KeysModal, KindTag, Money, NoCountsAccess, say, scopeText, StatusPill, useWords } from '../../parts'
import type { CountsListActions, CountsListModel } from '../../view-model'
import { NewCountDialog } from './NewCountDialog'
// B-W2b-320: Count schedule (page.h), the "Due this week" tile (cn-metrics), Due counts (cn-schedule).
import { CalendarClock } from 'lucide-react'
import { DUE_SECTION_ID, DueCounts, useCountsDepthWords } from '../../depth/view/DueCounts'
import { ScheduleDialog } from '../../depth/view/ScheduleDialog'
import { ActLine } from '../../../../../lib/undo/ActLine'
import { scrollWay } from '../../../../../lib/less-motion/scroll-way'

export type { CountsListActions, CountsListModel } from '../../view-model'

/**
 * SCR-132 — Counts (Warehouse › In the warehouse; design warehouse.counts, cn-metrics + cn-grid): the tiles that wait for
 * someone (counting, waiting for approval, to apply, the year-end inventory — each a saved row), and every cycle count and
 * year-end physical inventory on the shared list frame: number, kind, scope, state, lines counted ("84 of 120"), the
 * differences (how many; their value with the cost grain only), started and applied. No person's name in a row, a filter
 * or a total (Owner W1). New count (`c`) opens the dialog; Export N (CSV) for the selection; row ⋯ the count sheets.
 */
export function CountsListView({ model, actions }: { model: CountsListModel; actions?: CountsListActions }) {
  return (
    <CountsMessages>
      <CountsList model={model} actions={actions} />
    </CountsMessages>
  )
}

function CountsList({ model, actions }: { model: CountsListModel; actions?: CountsListActions }) {
  const t = useWords()
  const { t: td } = useCountsDepthWords()
  const locale = useLocale()
  const place = { locale, timeZone: model.timeZone }
  const [query, setQuery] = useState(model.q)
  useEffect(() => setQuery(model.q), [model.q])
  const typed = useRef(false)
  const latest = useRef(actions)
  latest.current = actions
  useEffect(() => {
    if (!typed.current) return
    const timer = setTimeout(() => latest.current?.onSearch?.(query), 300)
    return () => clearTimeout(timer)
  }, [query])
  const [selected, setSelected] = useState<readonly string[]>(model.selected ?? [])
  const [help, setHelp] = useState(!!model.helpOpen)
  const rowsKey = model.rows.items?.map((row) => row.id).join(',') ?? ''
  useEffect(() => setSelected((current) => current.filter((id) => rowsKey.includes(id))), [rowsKey])
  useEffect(() => setSelected(model.selected ?? []), [model.selected, model.view])

  // c: a new count (design kb "c new count") — never while typing, in a dialog or a menu. The frame keeps / j k x Enter ?.
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null
      if (event.metaKey || event.ctrlKey || event.altKey || model.newCount || help) return
      if (target && (target.closest('input, textarea, select, [contenteditable="true"], [role="dialog"], [role="menu"]') || target.isContentEditable)) return
      if (event.key === 'c' && model.can.manage) {
        event.preventDefault()
        latest.current?.onNew?.()
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [model.newCount, model.can.manage, help])

  const columns = useMemo<ColDef<CountRow>[]>(() => {
    const href = (row: CountRow) => `${model.prefix}/warehouse/counts/${encodeURIComponent(row.id)}`
    const NumberCell = ({ data }: ICellRendererParams<CountRow>) =>
      data ? (
        <span className="fw-stock-cell">
          <Link className="fw-stock-link fw-cn-code" href={href(data)}>
            {data.number}
          </Link>
          <span className="fw-stock-sub">{data.site.code}</span>
        </span>
      ) : null
    const KindCell = ({ data }: ICellRendererParams<CountRow>) =>
      data ? (
        <span className="fw-stock-cell">
          <span>
            <KindTag kind={data.kind} short />
          </span>
          {data.inventoryDate && <span className="fw-stock-sub">{t('list.asOf', { date: formatDate(data.inventoryDate, place) })}</span>}
        </span>
      ) : null
    const ScopeCell = ({ data }: ICellRendererParams<CountRow>) => {
      if (!data) return null
      const scope = scopeText(t, data.scope)
      return (
        <span className="fw-stock-cell fw-stock-grow" title={scope}>
          <span className="fw-stock-wrap">{scope}</span>
          {data.countTeam && <span className="fw-stock-sub">{t('list.team', { team: data.countTeam })}</span>}
        </span>
      )
    }
    const StatusCell = ({ data }: ICellRendererParams<CountRow>) => {
      if (!data) return null
      const sub =
        data.status === 'SUBMITTED'
          ? t(data.approvalRequired ? 'list.waitsApproval' : 'list.waitsApply')
          : data.status === 'APPLIED' && data.kind === 'YEAR_END'
            ? t('list.waitsSignOff')
            : data.status === 'COUNTING' && data.rejectedAt
              ? t('list.sentBack')
              : null
      return (
        <span className="fw-stock-cell">
          <span>
            <StatusPill status={data.status} />
          </span>
          {sub && <span className="fw-stock-sub">{sub}</span>}
        </span>
      )
    }
    const LinesCell = ({ data }: ICellRendererParams<CountRow>) =>
      data ? (
        <span className="fw-stock-num" title={t('list.linesTitle', { counted: data.lines.counted, all: data.lines.all })}>
          {data.status === 'DRAFT' ? '—' : t('list.lines', { counted: data.lines.counted, all: data.lines.all })}
        </span>
      ) : null
    const DiffCell = ({ data }: ICellRendererParams<CountRow>) => {
      if (!data) return null
      if (data.status === 'DRAFT') return <span className="fw-stock-num">—</span>
      return (
        <span className="fw-stock-cell">
          <span className={data.lines.differing > 0 ? 'fw-stock-num strong' : 'fw-stock-num'}>{t('list.diffs', { count: data.lines.differing })}</span>
          {model.can.cost && data.differenceAmount !== undefined && data.submittedAt && (
            <span className="fw-stock-sub">
              <Money minor={data.differenceAmount} currency={data.currency} />
            </span>
          )}
        </span>
      )
    }
    const DateCell =
      (pick: (row: CountRow) => string | null) =>
      ({ data }: ICellRendererParams<CountRow>) => {
        const value = data ? pick(data) : null
        return <span className="fw-stock-num">{value ? formatDate(value, place) : '—'}</span>
      }
    const base: ColDef<CountRow>[] = [
      { colId: 'number', headerName: t('col.number'), minWidth: 150, flex: 0.9, cellRenderer: NumberCell },
      { colId: 'kind', headerName: t('col.kind'), minWidth: 140, flex: 0.8, cellRenderer: KindCell },
      // owr-gh-s2-s4v-warehouse (V12-P02): the scope ("A1-CNT-01 · Count bay and u…") wraps and the row grows (AG autoHeight; the row
      // height stays the floor). Kind keeps its 140: a year-end count's second line is "As of 31/12/2026" ("Alla data …" in it).
      { colId: 'scope', headerName: t('col.scope'), minWidth: 220, flex: 1.7, autoHeight: true, cellRenderer: ScopeCell },
      { colId: 'status', headerName: t('col.status'), minWidth: 180, flex: 1.1, cellRenderer: StatusCell },
      { colId: 'lines', headerName: t('col.lines'), minWidth: 140, flex: 0.8, type: 'rightAligned', cellRenderer: LinesCell },
      { colId: 'diffs', headerName: t(model.can.cost ? 'col.diffsValue' : 'col.diffs'), minWidth: 170, flex: 0.9, type: 'rightAligned', cellRenderer: DiffCell },
      { colId: 'started', headerName: t('col.started'), minWidth: 115, flex: 0.6, cellRenderer: DateCell((row) => row.startedAt) },
      { colId: 'applied', headerName: t('col.applied'), minWidth: 120, flex: 0.6, cellRenderer: DateCell((row) => row.appliedAt) },
      actionsColumn<CountRow>({
        items: (data) => [
          { id: 'open', label: t('list.open'), href: href(data) },
          { id: 'tab', label: t('list.openNewTab'), href: href(data), target: '_blank' },
          { id: 'differences', label: t('tab.differences'), href: `${href(data)}?tab=differences` },
          { id: 'approval', label: t('tab.approval'), href: `${href(data)}?tab=approval` },
          ...(data.status !== 'DRAFT' && data.status !== 'CANCELLED'
            ? [
                { id: 'sheets', label: t('sheets.withExpected'), onSelect: () => actions?.onSheets?.(data.id, true) },
                { id: 'blind', label: t('sheets.blind'), onSelect: () => actions?.onSheets?.(data.id, false) },
              ]
            : []),
        ],
        menuLabel: (data) => t('list.rowMenu', { number: data.number }),
      }),
    ]
    return base
  }, [t, locale, model.prefix, model.can.cost, model.timeZone])

  if (!model.can.view) {
    return (
      <div className="fw-cn">
        <NoCountsAccess />
      </div>
    )
  }

  const tileView = TILES.find((tile) => tile.view === model.view)?.view ?? null
  const picked = (model.rows.items ?? []).filter((row) => selected.includes(row.id))
  const bar = listFilter(COUNT_FILTERS, {
    term: model.filter ?? '',
    onTerm: (term) => actions?.onFilter?.(term),
    words: { status: (value) => t(`status.${value}`), kind: (value) => t(`kind.${value}`) },
    hide: model.sites.length > 1 ? [] : ['site'],
  })
  // With only the bar on, the frame says "No rows with these filters" itself.
  const filtered = model.q.trim() !== '' || (model.view !== 'open' && !bar.term)
  const ownKeys: ListKey[] = [{ keys: ['c'], does: t('keys.new') }]
  const clearFilters = (
    <Button
      size="sm"
      onClick={() => {
        setQuery('')
        actions?.onClear?.()
      }}
    >
      {t('stock:common.clearFilters')}
    </Button>
  )
  const newButton = (
    <Button size="sm" variant="primary" heldReason={model.can.manage ? null : t('held.noManage')} onClick={() => actions?.onNew?.()} aria-keyshortcuts="c">
      <Plus size={14} aria-hidden /> {t('list.new')}
    </Button>
  )
  const state = model.rows.problem ? (
    <EmptyState title={t('list.failed')} description={t(`stock:${model.rows.problem}`)} action={<Button size="sm" onClick={() => actions?.onRetry?.()}>{t('stock:problem.retry')}</Button>} />
  ) : model.rows.items && model.rows.items.length === 0 && !(bar.term && !filtered) ? (
    filtered ? (
      <EmptyState title={t('list.noMatch')} description={t('stock:common.noMatch')} action={clearFilters} />
    ) : (
      <EmptyState title={t('list.empty')} description={t('list.emptyBody')} action={model.can.manage ? newButton : undefined} />
    )
  ) : undefined

  const search = (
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
  )
  const tools = (
    <>
      <Select size="sm" aria-label={t('list.viewLabel')} value={model.view} onChange={(event) => actions?.onView?.(event.target.value as ListView)}>
        {/* N33: one state is the bar's; the view of one state (an old link) is named here while it is on. */}
        {(ROW_VIEWS.includes(model.view) ? ROW_VIEWS : [...ROW_VIEWS, model.view]).map((view) => (
          <option key={view} value={view}>
            {t(`view.${view}`)}
          </option>
        ))}
      </Select>
    </>
  )

  return (
    <div className="fw-cn">
      <div className="fw-cn-head">
        <span className="fw-cn-status" role="status">
          {model.asOf ? t('stock:live.updated', { time: formatTime(model.asOf, place) }) : t('list.notYet')}
          {' · '}
          {t(`stock:live.${model.live}`)}
        </span>
        <span className="fw-stock-actions">
          {model.schedules && (
            <Button size="sm" onClick={() => actions?.schedules?.onSchedules?.(true)}>
              <CalendarClock size={14} aria-hidden /> {td('cd.schedule.open')}
            </Button>
          )}
          {newButton}
        </span>
      </div>

      {model.notice && (
        <ActLine
          said={model.notice}
          tone={model.notice.tone}
          title={say(t, model.notice.words) ?? ''}
          onSaid={actions?.onDismissNotice}
          action={
            actions?.onDismissNotice ? (
              <Button size="sm" variant="quiet" onClick={actions.onDismissNotice}>
                {t('stock:common.close')}
              </Button>
            ) : undefined
          }
        />
      )}

      <MetricStrip
        metrics={[
          // B-W2b-320 (cn-metrics "Due this week (W2b)"): the schedules due this week; it takes the focus to Due counts.
          ...(model.schedules
            ? [
                {
                  label: td('cd.due.tile'),
                  value: model.schedules.due.value ? String(model.schedules.due.value.tiles.dueThisWeek) : '—',
                  hint: model.schedules.due.value ? td('cd.due.tileHint', { overdue: model.schedules.due.value.tiles.overdue, today: model.schedules.due.value.tiles.dueToday }) : td('cd.due.tileHintNone'),
                  onClick: () => {
                    const heading = document.getElementById(DUE_SECTION_ID)
                    heading?.scrollIntoView({ block: 'start', behavior: scrollWay() })
                    heading?.focus({ preventScroll: true })
                  },
                  active: false,
                },
              ]
            : []),
          ...TILES.map((tile) => ({
            label: t(`tile.${tile.id}`),
            value: model.tiles ? String(tile.count(model.tiles)) : '—',
            hint: t(`tileHint.${tile.id}`),
            onClick: () => actions?.onView?.(model.view === tile.view ? 'open' : tile.view),
            active: tileView === tile.view,
          })),
        ]}
      />
      {model.schedules && <DueCounts model={model.schedules} can={model.can} prefix={model.prefix} timeZone={model.timeZone} actions={actions?.schedules} />}

      <ListFrame<CountRow>
        label={t('list.tableLabel')}
        filter={bar}
        rows={state ? [] : model.rows.items}
        rowId={(row) => row.id}
        columns={columns}
        count={model.rows.items ? t(model.rows.more ? 'list.countMore' : 'list.count', { count: model.rows.items.length }) : '—'}
        search={search}
        tools={tools}
        selection={{
          selected,
          onChange: setSelected,
          actions: (
            <Button size="sm" aria-label={t('stock:common.export', { count: picked.length })} onClick={() => actions?.onExport?.(picked.map((row) => row.id))}>
              <Download size={13} aria-hidden /> <SelectionLabel>{t('stock:common.export', { count: picked.length })}</SelectionLabel>
            </Button>
          ),
        }}
        updates={model.updates > 0 ? { count: model.updates, onShow: () => actions?.onShowUpdates?.() } : null}
        more={model.rows.more && model.rows.items && model.rows.items.length > 0 ? { label: t('list.showMore'), onMore: () => actions?.onMore?.() } : null}
        keys={ownKeys}
        onHelp={() => setHelp(true)}
        onOpen={(row) => actions?.onOpen?.(row.id)}
        state={state}
      />
      <p className="fw-cn-hint">{t(model.can.cost ? 'list.footCost' : 'list.foot')}</p>

      {model.newCount && <NewCountDialog model={model.newCount} sites={model.sites} can={model.can} actions={actions} />}
      {model.schedules?.dialog && <ScheduleDialog model={model.schedules.dialog} can={model.can} sites={model.sites} places={model.schedulePlaces ?? null} timeZone={model.timeZone} actions={actions?.schedules} />}
      {help && <KeysModal own={ownKeys} onClose={() => setHelp(false)} />}
    </div>
  )
}
