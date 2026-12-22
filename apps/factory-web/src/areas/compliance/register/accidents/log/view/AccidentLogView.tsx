'use client'

import { useMemo, useRef } from 'react'
import Link from 'next/link'
import { Copy, Download, ScrollText, X } from 'lucide-react'
import { ACCIDENT_LOG_FILTERS } from '@nexus/factory-domain/views/filters/lists/compliance' // N33
import { Banner, EmptyState, Menu, MetricStrip, type MenuItemDef } from '@nexus/ui/components'
import { LawRef } from '@nexus/ui/components/LawRef/index'
import { actionsColumn, SelectionLabel, type ColDef, type ICellRendererParams } from '@nexus/ui/grid'
import { Button, FilterChip, Skeleton } from '@nexus/ui/primitives'
import { useDsWords } from '../../../../../../lib/i18n/ds-parts'
import { listFilter } from '../../../../../../list-frame/filters/model'
import { ListFrame } from '../../../../../../list-frame/ListFrame'
import { Freshness, NoAccess, PageHead } from '../../../../../quality/_shared/parts'
import type { LiveState } from '../../../../../quality/_shared/model'
import type { AccidentLog, LogEntry } from '../../api'
import { LOG_BAR, LOG_MAX, LOG_VIEWS, reportHref, REPORTS_PATH, type LogAddress, type LogView, type SafetyCan } from '../../model'
import { AuthorityCell, OutcomeTag, SafetyMessages, useWords } from '../../parts'

/**
 * SCR-422 — the accident log (design compliance.register page.h "Accident log (W2b)", moved here from W2b-4 with SAL-423; Reg.
 * (EU) 2023/988 art. 20): one line per accident a safety report recorded — its newest revision — with the day, the place, the
 * product, what came of it (coarsely, never the injury) and whether the market surveillance authority was told; the ones to
 * tell (a death or serious harm, not told) first. Tiles = saved views; Rows ▾; the filter bar (N33); the ONE
 * list frame (select-all, shift range, Copy N numbers and Export N while rows are selected, keys in the footer icon). A row
 * opens its report; ⋯ Record a revision… / The authority was told… open the report's own dialog. GPSR's reach to PPE is the
 * Owner's open question (Q37): the log is kept either way, and the page says so. Fetches nothing.
 */

export interface AccidentLogModel {
  readonly prefix: string
  readonly can: SafetyCan
  readonly address: LogAddress
  /** `total`: the accidents the filters keep (`items` may be the first page of them). */
  readonly rows: { readonly items: readonly LogEntry[] | null; readonly problem: string | null; readonly total?: number | null; readonly loadingMore?: boolean }
  readonly tiles: AccidentLog['tiles'] | null
  readonly asOf: string | null
  readonly live: LiveState
  readonly updates: number
  readonly selected?: readonly string[]
  readonly focusRow?: number
  readonly keysOpen?: boolean
}

export interface AccidentLogActions {
  onAddress?: (patch: Partial<LogAddress>) => void
  onMore?: () => void
  onRetry?: () => void
  onShowUpdates?: () => void
  onOpen?: (entry: LogEntry) => void
  onSelect?: (ids: readonly string[]) => void
  onCopy?: (numbers: readonly string[]) => void
  onExport?: (rows: readonly LogEntry[]) => void
}

export function AccidentLogView({ model, actions }: { model: AccidentLogModel; actions?: AccidentLogActions }) {
  return (
    <SafetyMessages>
      <LogBody model={model} actions={actions} />
    </SafetyMessages>
  )
}

function LogBody({ model, actions }: { model: AccidentLogModel; actions?: AccidentLogActions }) {
  const { t, day } = useWords()
  const ds = useDsWords()
  const live = useRef({ actions, model })
  live.current = { actions, model }
  const rows = model.rows.items
  const selected = model.selected ?? []
  const selectedRows = (rows ?? []).filter((row) => selected.includes(row.reportId))

  const columns = useMemo<ColDef<LogEntry>[]>(() => {
    const href = (row: LogEntry, act?: 'revise' | 'told') => reportHref(live.current.model.prefix, row.reportId, act ? 'accident' : undefined, act)
    const ReportCell = ({ data }: ICellRendererParams<LogEntry>) =>
      data ? (
        <span className="fw-acc-cell">
          <Link className="fw-acc-mono" href={href(data)} tabIndex={-1}>
            {data.number}
          </Link>
          <span className="fw-acc-hint">{t(`status.${data.reportStatus}`)}</span>
        </span>
      ) : null
    const ProductCell = ({ data }: ICellRendererParams<LogEntry>) =>
      data ? (
        <span className="fw-acc-cell">
          <span>{data.style ? `${data.style.code} · ${data.style.name}` : t('garment.noStyle')}</span>
          <span className="fw-acc-hint fw-acc-mono">{[data.serial, data.batchNumber].filter(Boolean).join(' · ') || '—'}</span>
        </span>
      ) : null
    const OutcomeCell = ({ data }: ICellRendererParams<LogEntry>) => (data ? <OutcomeTag outcome={data.outcome} /> : null)
    const AuthorityColumn = ({ data }: ICellRendererParams<LogEntry>) => (data ? <AuthorityCell told={data.authority !== null} toldAt={data.authority?.toldAt ?? null} reference={data.authority?.reference ?? null} mustTell={data.mustTell} outcome={data.outcome} /> : null)
    const RevisionCell = ({ data }: ICellRendererParams<LogEntry>) => (data ? <span className="fw-acc-hint">{t('log.revisions', { count: data.revisions })}</span> : null)
    const rowItems = (data: LogEntry): MenuItemDef[] => {
      const logHeld = live.current.model.can.log ? null : t('held.NO_LOG')
      return [
        { id: 'open', label: t('row.open'), href: href(data) },
        { id: 'tab', label: t('row.openNewTab'), href: href(data), target: '_blank' },
        { id: 'revise', label: t('row.revise'), ...(logHeld ? { disabled: true, description: logHeld } : { href: href(data, 'revise') }) },
        { id: 'told', label: t('row.told'), ...(logHeld || data.authority ? { disabled: true, description: logHeld ?? t('held.TOLD') } : { href: href(data, 'told') }) },
        { id: 'copy', label: t('row.copy'), onSelect: () => live.current.actions?.onCopy?.([data.number]) },
      ]
    }
    const column = (colId: string, header: string, cellRenderer: ColDef<LogEntry>['cellRenderer'], size: { flex?: number; minWidth?: number }): ColDef<LogEntry> => ({ colId, headerName: header, cellRenderer, sortable: false, ...size })
    return [
      column('report', t('log.col.report'), ReportCell, { flex: 1, minWidth: 150 }),
      { colId: 'day', headerName: t('log.col.day'), sortable: false, flex: 0.8, minWidth: 110, valueGetter: (params) => (params.data ? day(params.data.occurredOn) : '') },
      { colId: 'place', headerName: t('log.col.place'), sortable: false, flex: 1.4, minWidth: 160, valueGetter: (params) => params.data?.place ?? '' },
      column('product', t('log.col.product'), ProductCell, { flex: 1.6, minWidth: 190 }),
      column('outcome', t('log.col.outcome'), OutcomeCell, { flex: 1, minWidth: 140 }),
      column('authority', t('log.col.authority'), AuthorityColumn, { flex: 1.2, minWidth: 160 }),
      column('revisions', t('log.col.revisions'), RevisionCell, { flex: 0.7, minWidth: 110 }),
      actionsColumn<LogEntry>({ items: rowItems, menuLabel: (data) => t('row.menu', { number: data.number }) }),
    ]
  }, [t, day])

  if (!model.can.view) return <NoAccess title={t('noAccess.title')} body={t('noAccess.body')} />

  const address = model.address
  const set = (patch: Partial<LogAddress>) => actions?.onAddress?.(patch)
  const onView = (view: LogView) => set(LOG_BAR.view(address, view))
  const term = LOG_BAR.term(address)
  const tile = (id: 'entries' | 'toTell' | 'told') => {
    const view: LogView = id === 'entries' ? 'all' : id
    const active = address.view === view
    const value = model.tiles ? model.tiles[id] : null
    return {
      label: t(`log.tile.${id}`),
      value: model.rows.items === null && !model.rows.problem ? <Skeleton width={36} height={22} /> : value === null ? '—' : String(value),
      hint: t(`log.tile.${id}Hint`),
      active,
      onClick: () => onView(active ? 'all' : view),
    }
  }
  const viewItems: MenuItemDef[] = [
    { id: 'heading', heading: true, label: t('log.rowsHeading') } as MenuItemDef,
    ...LOG_VIEWS.map((view) => ({ id: view, label: t(`log.view.${view}`), checked: address.view === view, onSelect: () => onView(view) }) as MenuItemDef),
  ]
  const chip = (key: string, label: string, onRemove: () => void) => (
    <FilterChip key={key} pressed onClick={onRemove} aria-label={t('list.removeFilter', { name: label })}>
      {label} <X size={12} aria-hidden />
    </FilterChip>
  )
  const tools = (
    <>
      <Menu label={t('log.rows', { view: t(`log.view.${address.view}`) })} items={viewItems} />
      {address.view === 'toTell' && (
        <span className="fw-acc-actions" aria-label={t('list.activeFilters')}>
          {chip('view', t('log.view.toTell'), () => onView('all'))}
        </span>
      )}
    </>
  )
  const bulk = (
    <>
      <Button size="sm" onClick={() => actions?.onCopy?.(selectedRows.map((row) => row.number))} aria-label={t('list.bulkCopy', { count: selectedRows.length })}>
        <Copy size={13} aria-hidden /> <SelectionLabel>{t('list.bulkCopy', { count: selectedRows.length })}</SelectionLabel>
      </Button>
      <Button size="sm" onClick={() => actions?.onExport?.(selectedRows)} aria-label={t('list.bulkExport', { count: selectedRows.length })}>
        <Download size={13} aria-hidden /> <SelectionLabel>{t('list.bulkExport', { count: selectedRows.length })}</SelectionLabel>
      </Button>
    </>
  )
  const state = model.rows.problem ? (
    <EmptyState
      title={t('read.failedTitle')}
      description={t(model.rows.problem)}
      action={
        <Button size="sm" onClick={() => actions?.onRetry?.()}>
          {t('common.retry')}
        </Button>
      }
    />
  ) : rows !== null && rows.length === 0 ? (
    term ? undefined : address.view === 'toTell' ? (
      <EmptyState
        title={t('list.noMatch')}
        action={
          <Button size="sm" onClick={() => onView('all')}>
            {t('list.clearAll')}
          </Button>
        }
      />
    ) : (
      <EmptyState icon={<ScrollText size={24} aria-hidden />} title={t('log.empty.title')} description={t('log.empty.body')} />
    )
  ) : undefined

  return (
    <div className="fw-q">
      <PageHead
        intro={t('log.intro')}
        status={<Freshness asOf={model.asOf} live={model.live} />}
        actions={
          <Button size="sm" variant="secondary" asChild>
            <Link href={`${model.prefix}${REPORTS_PATH}`}>{t('log.toReports')}</Link>
          </Button>
        }
      />
      <div className="fw-acc-law">
        <span className="fw-acc-hint">{t('log.lawLine')}</span>
        <LawRef law="Reg. (EU) 2023/988 art. 20" plain={t('log.law')} labels={ds.lawRef} />
      </div>
      <Banner tone="info" title={t('log.q37Title')}>
        {t('log.q37Body')}
      </Banner>
      <MetricStrip metrics={[tile('entries'), tile('toTell'), tile('told')]} />
      <ListFrame<LogEntry>
        label={t('log.table')}
        rows={model.rows.problem ? [] : rows}
        rowId={(row) => row.reportId}
        columns={columns}
        count={t('log.count', { count: model.rows.total ?? rows?.length ?? 0 })}
        tools={tools}
        filter={listFilter(ACCIDENT_LOG_FILTERS, {
          term,
          onTerm: (next) => set(LOG_BAR.change(address, next)),
          words: { outcome: (value) => t(`outcome.${value}`) },
          labels: { outcome: t('log.col.outcome'), date: t('log.col.day') },
        })}
        more={rows !== null && (model.rows.total ?? 0) > rows.length && rows.length < LOG_MAX ? { label: t('list.showMore'), onMore: () => actions?.onMore?.(), held: model.rows.loadingMore ? t('common.loading') : null } : null}
        selection={{ selected, onChange: (ids) => actions?.onSelect?.(ids), actions: bulk }}
        updates={model.updates > 0 ? { count: model.updates, onShow: () => actions?.onShowUpdates?.() } : null}
        onOpen={(row) => actions?.onOpen?.(row)}
        state={state}
        focusRow={model.focusRow}
        keysOpen={model.keysOpen}
      />
    </div>
  )
}
