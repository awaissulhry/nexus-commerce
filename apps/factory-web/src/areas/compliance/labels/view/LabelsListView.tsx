'use client'

import { useEffect, useMemo, useRef } from 'react'
import Link from 'next/link'
import { Download, MoreHorizontal, Plus, Search, Tag as TagIcon, X } from 'lucide-react'
import { EmptyState, Menu, MetricStrip, type MenuItemDef } from '@nexus/ui/components'
import { actionsColumn, SelectionLabel, type ColDef, type ICellRendererParams } from '@nexus/ui/grid'
import { Button, FilterChip, Input, Skeleton, Tag } from '@nexus/ui/primitives'
import { LABEL_FILTERS } from '@nexus/factory-domain/views/filters/lists/compliance'
import { useT } from '../../../../lib/i18n/provider'
import { listFilter } from '../../../../list-frame/filters/model' // N33
import { useListSearch } from '../../../../list-frame/search/use-list-search'
import { ListFrame } from '../../../../list-frame/ListFrame'
import { listKeys, type ListKey } from '../../../../list-frame/model'
import { isPageKey } from '../../../quality/_shared/hooks'
import { Freshness, NoAccess, NoticeBanner, PageHead } from '../../../quality/_shared/parts'
import type { LabelTemplate } from '../api'
import { classWords, LABEL_BAR, LABEL_TILES, LABEL_VIEWS, labelChoices, labelHref, mmWords, shortForLanguages, tileCounts, viewRows, type LabelFilters, type LabelView } from '../model'
import { carriesGpsr, KIND_TONE, kindOf, NO_DEPTH, phraseLibraryHref } from '../depth/model'
import type { LabelsListActions, LabelsListModel } from '../view-model'
import { NewLabelDialog } from './NewLabelDialog'
import { LabelsMessages, ShortcutsDialog, StatusPill, useListWords } from './parts'

export type { LabelsListActions, LabelsListModel } from '../view-model'

/**
 * SCR-053 Labels & marking (design compliance.labels W1: lb-metrics, lb-grid, lb-new): the PPE garment labels on the ONE
 * list frame (Owner rule 2026-10-29) — count, search, Rows ▾ and the chips, swapped for Export N while rows are
 * selected; the header select-all box and shift-click ranges; the footer with the keys icon — and the tiles, each a
 * saved view. A label opens its record (the builder, its versions and test prints). New label (`c`) asks for the style
 * (or a shared code), what to start from, the languages and the size. Fetches nothing: LabelsPage.tsx reads and writes.
 */
export function LabelsListView({ model, actions }: { model: LabelsListModel; actions?: LabelsListActions }) {
  return (
    <LabelsMessages>
      <Labels model={model} actions={actions} />
    </LabelsMessages>
  )
}

function Labels({ model, actions }: { model: LabelsListModel; actions?: LabelsListActions }) {
  const t = useT('labels')
  const d = useT('compliance-labels-depth')
  const q = useT('quality')
  const lists = useListWords()
  const can = model.can
  const depth = model.depth ?? NO_DEPTH
  const all = useMemo(() => model.rows.value ?? [], [model.rows.value])
  const { filters } = model
  const rows = useMemo(() => viewRows(all, { ...filters, f: LABEL_BAR.term(filters) }, depth), [all, filters, depth])
  const choices = useMemo(() => labelChoices(model.rows.value), [model.rows.value]) // N33: the bar's choices are the labels themselves
  const latest = useRef({ filters, actions })
  latest.current = { filters, actions }
  const setFilters = (patch: Partial<LabelFilters>) => latest.current.actions?.onFilters?.({ ...latest.current.filters, ...patch })
  const setView = (view: LabelView) => setFilters(LABEL_BAR.view(filters, view))
  const search = useListSearch(filters.q, (next) => setFilters({ q: next }))
  const selectedRows = rows.filter((row) => model.selected.includes(row.id))
  const manageHeld = can.manage ? null : t('held.noManage')

  // c: New label (the frame keeps / j k x ↵ ?); never while typing, in a menu or a dialog.
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== 'c' || model.newLabel || model.shortcuts || !can.manage || !isPageKey(event)) return
      event.preventDefault()
      actions?.onNewLabel?.(true)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [actions, can.manage, model.newLabel, model.shortcuts])

  const live = useRef({ actions })
  live.current = { actions }
  const columns = useMemo<ColDef<LabelTemplate>[]>(() => {
    const LabelCell = ({ data }: ICellRendererParams<LabelTemplate>) =>
      data ? (
        <span className="fw-q-cell fw-lb-cell">
          <Link className="fw-q-name fw-q-code" href={labelHref(model.prefix, data.id)} tabIndex={-1} title={t('list.codeRevision', { code: data.code, revision: data.revision })}>
            {t('list.codeRevision', { code: data.code, revision: data.revision })}
          </Link>
          <span className="fw-q-hint" title={data.name}>{data.name}</span>
        </span>
      ) : null
    const StyleCell = ({ data }: ICellRendererParams<LabelTemplate>) =>
      data ? (
        data.style ? (
          <span className="fw-q-cell fw-lb-cell">
            {can.styles ? (
              <Link className="fw-q-link fw-q-code" href={`${model.prefix}/products/styles/${encodeURIComponent(data.style.id)}?tab=compliance`} tabIndex={-1}>
                {data.style.code}
              </Link>
            ) : (
              <span className="fw-q-code">{data.style.code}</span>
            )}
            <span className="fw-q-hint" title={classWords(data.style) ?? undefined}>{classWords(data.style) ?? t('list.notPpe')}</span>
          </span>
        ) : (
          <span className="fw-q-cell fw-lb-cell">
            <Tag tone="neutral">{t('list.shared')}</Tag>
            <span className="fw-q-hint" title={t('list.sharedHint')}>{t('list.sharedHint')}</span>
          </span>
        )
      ) : null
    // B-W2b-270: what the label is (PRD-336) and whether it carries the GPSR contact (PRD-346).
    const KindCell = ({ data }: ICellRendererParams<LabelTemplate>) =>
      data ? (
        <span className="fw-q-cell-row fw-lb-marks">
          <Tag tone={KIND_TONE[kindOf(data)]}>{d(`kind.${kindOf(data)}`)}</Tag>
          {carriesGpsr(data) && <Tag tone="neutral">{d('kind.gpsr')}</Tag>}
        </span>
      ) : null
    // B-W2b-270: the markets it cannot print for, for want of a language or an approved warning.
    const LanguagesCell = ({ data }: ICellRendererParams<LabelTemplate>) => {
      if (!data) return null
      const gaps = depth.gaps?.get(data.id) ?? []
      return (
        <span className="fw-q-cell fw-lb-speaks">
          <span className="fw-q-code">{data.languages.join(' · ') || '—'}</span>
          {gaps.length > 0 && <span className="fw-q-hint">{d('list.blocks', { markets: gaps.map((gap) => gap.market).join(', ') })}</span>}
        </span>
      )
    }
    const MakerCell = ({ data }: ICellRendererParams<LabelTemplate>) =>
      data ? (
        <span className="fw-q-cell">
          <span>{data.makerName || '—'}</span>
          <span className="fw-q-hint">{data.makerPartyId ? t('list.makerBrand') : t('list.makerCompany')}</span>
        </span>
      ) : null
    const StatusCell = ({ data }: ICellRendererParams<LabelTemplate>) => (data ? <StatusPill status={data.status} /> : null)
    const ChecksCell = ({ data }: ICellRendererParams<LabelTemplate>) => {
      if (!data) return null
      // B-W2b-270: a proof waiting for a second person's approval.
      const waiting = depth.waiting?.has(data.id) ? <Tag tone="info">{d('list.proofWaiting')}</Tag> : null
      if (data.status !== 'DRAFT')
        return (
          <span className="fw-q-cell-row fw-lb-marks">
            {shortForLanguages(data) ? <Tag tone="warning">{t('list.tooShort')}</Tag> : <span className="fw-q-hint">{t(data.status === 'ACTIVE' ? 'list.frozen' : 'list.retiredHint')}</span>}
            {waiting}
          </span>
        )
      return (
        <span className="fw-q-cell-row fw-lb-marks">
          {data.problems.length === 0 ? <Tag tone="success">{t('list.ready')}</Tag> : <Tag tone="warning">{t('list.problems', { count: data.problems.length })}</Tag>}
          {waiting}
        </span>
      )
    }
    const rowItems = (row: LabelTemplate): MenuItemDef[] => {
      const href = labelHref(model.prefix, row.id)
      const items: MenuItemDef[] = [
        { id: 'open', label: t('row.open'), href },
        { id: 'tab', label: t('row.openNewTab'), href, target: '_blank' },
      ]
      if (row.status === 'ACTIVE') items.push(can.manage ? { id: 'revise', label: t('row.revise'), href: labelHref(model.prefix, row.id, 'act=revise') } : { id: 'revise', label: t('row.revise'), disabled: true, description: t('held.noManage') })
      if (row.status !== 'RETIRED') items.push(can.manage ? { id: 'retire', label: t('row.retire'), href: labelHref(model.prefix, row.id, 'act=retire') } : { id: 'retire', label: t('row.retire'), disabled: true, description: t('held.noManage') })
      items.push({ id: 'copy', label: t('row.copy'), onSelect: () => live.current.actions?.onCopy?.(row.code) })
      return items
    }
    const column = (colId: string, header: string, cellRenderer: ColDef<LabelTemplate>['cellRenderer'], size: { flex?: number; minWidth?: number; autoHeight?: boolean }): ColDef<LabelTemplate> => ({ colId, headerName: header, cellRenderer, sortable: false, ...size })
    return [
      column('label', t('list.col.label'), LabelCell, { flex: 1.6, minWidth: 190 }),
      column('kind', d('list.col.kind'), KindCell, { flex: 1, minWidth: 150, autoHeight: true }),
      column('style', t('list.col.style'), StyleCell, { flex: 1.4, minWidth: 160 }),
      // owr-gh-s2-nl-compliance (V04-P09): "Cannot print for <markets>" was cut to "Cannot print fo" — the markets, the point of the
      // line, were hidden: the words wrap and the row grows (AG autoHeight; the row height stays the floor); 140 holds the header
      // "Languages" whole beside its menu. With Checks 165 the columns stay within the 1,267 px of a 1440 card.
      { ...column('languages', t('list.col.languages'), LanguagesCell, { flex: 0.8, minWidth: 140 }), wrapText: true, autoHeight: true },
      column('maker', t('list.col.maker'), MakerCell, { flex: 1.4, minWidth: 170 }),
      column('status', t('list.col.status'), StatusCell, { flex: 0.8, minWidth: 110 }),
      { colId: 'size', headerName: t('list.col.size'), sortable: false, flex: 0.7, minWidth: 120, valueGetter: (params) => (params.data ? t('list.size', { width: mmWords(params.data.widthMm), height: mmWords(params.data.heightMm) }) : '') },
      // owr-gh-s2-nl-compliance (V04-P09): 165 holds the "Proof waiting approval" chip whole (≈137 px + 2 × 14 px padding).
      column('checks', t('list.col.checks'), ChecksCell, { flex: 1, minWidth: 165, autoHeight: true }),
      actionsColumn<LabelTemplate>({ items: rowItems, menuLabel: (data) => t('row.menu', { code: data.code, revision: data.revision }) }),
    ]
    // The W2b reads land after the list: new columns redraw the cells that show them.
  }, [t, d, model.prefix, can.manage, can.styles, depth.waiting, depth.gaps])

  if (!can.view) return <NoAccess title={t('noAccess.title')} body={t('noAccess.body')} />

  // The bar says what it filters itself; these are the view and the search beside it.
  const term = LABEL_BAR.term(filters)
  const filtered = filters.view !== 'all' || filters.q.trim() !== ''
  const clearAll = () => {
    search.reset('')
    setFilters({ view: 'all', f: '', q: '' })
  }
  const tiles = tileCounts(model.rows.value, !!model.rows.problem, depth, filters)
  // B-W2b-270's tiles speak from their own catalogue.
  const tileWords = (id: (typeof LABEL_TILES)[number], hint = false) => (id === 'artwork' || id === 'translations' ? d(`tile.${id}${hint ? 'Hint' : ''}`) : t(`tile.${id}${hint ? 'Hint' : ''}`))
  const tile = (id: (typeof LABEL_TILES)[number]) => {
    const count = tiles[id]
    const active = filters.view === id
    return {
      label: tileWords(id),
      value: count === undefined ? <Skeleton width={36} height={22} /> : count === null ? '—' : String(count),
      hint: count === null ? t('tile.unknown') : tileWords(id, true),
      active,
      onClick: () => setView(active ? 'all' : id),
    }
  }

  const viewWords = (view: LabelView) => (view === 'artwork' || view === 'translations' ? d(`view.${view}`) : t(`view.${view}`))
  const viewItems: MenuItemDef[] = [{ id: 'heading', heading: true, label: t('list.rowsHeading') }, ...LABEL_VIEWS.map((view) => ({ id: view, label: viewWords(view), checked: filters.view === view, onSelect: () => setView(view) }))]
  const moreItems: MenuItemDef[] = [
    // B-W2b-270 (design page.h more): the phrase library the labels' warnings, care and marking words come from.
    { id: 'phrases', label: d('list.phraseLibrary'), href: phraseLibraryHref(model.prefix), description: d('list.phraseLibraryHint') },
    { id: 'export', label: t('list.exportView'), onSelect: () => actions?.onExport?.(rows), disabled: rows.length === 0, description: rows.length === 0 ? t('list.exportNothing') : t('list.exportViewHint', { count: rows.length }) },
    { id: 'sep', separator: true },
    { id: 'keys', label: t('keys.title'), onSelect: () => actions?.onShortcuts?.(true) },
  ]
  const chip = (key: string, label: string, onRemove: () => void) => (
    <FilterChip key={key} pressed onClick={onRemove} aria-label={t('list.removeFilter', { name: label })}>
      {label} <X size={12} aria-hidden />
    </FilterChip>
  )
  const tools = (
    <>
      <Menu label={t('list.rows', { view: viewWords(filters.view) })} items={viewItems} />
      {filtered && (
        <span className="fw-q-chips" aria-label={t('list.activeFilters')}>
          {filters.view !== 'all' && chip('view', viewWords(filters.view), () => setView('all'))}
          {filters.q.trim() !== '' && chip('q', `“${filters.q.trim()}”`, () => setFilters({ q: '' }))}
          <Button size="sm" variant="quiet" onClick={clearAll}>
            {t('list.clearAll')}
          </Button>
        </span>
      )}
    </>
  )

  const bulkActions = (
    <Button size="sm" onClick={() => actions?.onExport?.(selectedRows)} aria-label={t('list.bulkExport', { count: selectedRows.length })}>
      <Download size={13} aria-hidden /> <SelectionLabel>{t('list.bulkExport', { count: selectedRows.length })}</SelectionLabel>
    </Button>
  )

  // B-W2b-270: a W2b view whose own read failed says so (never drawn as an empty list).
  const depthFailed = (filters.view === 'artwork' && depth.waitingFailed) || (filters.view === 'translations' && depth.gapsFailed)
  const state = depthFailed ? (
    <EmptyState
      title={d(`list.failed.${filters.view}`)}
      description={d('list.failed.body')}
      action={
        <Button size="sm" onClick={() => actions?.onRetry?.()}>
          {q('common.retry')}
        </Button>
      }
    />
  ) : model.rows.problem ? (
    <EmptyState
      title={t('list.failedTitle')}
      description={q(model.rows.problem)}
      action={
        <Button size="sm" onClick={() => actions?.onRetry?.()}>
          {q('common.retry')}
        </Button>
      }
    />
  ) : model.rows.value !== null && rows.length === 0 && (all.length === 0 || filtered) ? (
    all.length > 0 ? (
      <EmptyState
        title={t('list.noMatch')}
        action={
          <Button size="sm" onClick={clearAll}>
            {t('list.clearAll')}
          </Button>
        }
      />
    ) : (
      <EmptyState
        icon={<TagIcon size={24} aria-hidden />}
        title={t('list.empty.title')}
        description={t(can.manage ? 'list.empty.body' : 'list.empty.bodyView')}
        action={
          can.manage ? (
            <Button variant="primary" onClick={() => actions?.onNewLabel?.(true)}>
              {t('list.new')}
            </Button>
          ) : undefined
        }
      />
    )
  ) : undefined

  const ownKeys: ListKey[] = [{ keys: ['c'], does: t('keys.new') }]

  return (
    <div className="fw-q">
      <PageHead
        intro={t('list.intro')}
        status={<Freshness asOf={model.asOf} live={model.live} />}
        actions={
          <Button size="sm" variant="primary" onClick={() => actions?.onNewLabel?.(true)} heldReason={manageHeld} aria-keyshortcuts="c">
            <Plus size={14} aria-hidden /> {t('list.new')}
          </Button>
        }
      />
      <NoticeBanner notice={model.notice} namespace="labels" onDismiss={actions?.onDismissNotice} />
      <MetricStrip metrics={LABEL_TILES.map(tile)} />

      <ListFrame<LabelTemplate>
        label={t('list.table')}
        rows={model.rows.problem ? [] : model.rows.value === null ? null : rows}
        rowId={(row) => row.id}
        columns={columns}
        count={model.rows.value === null ? '—' : t('list.count', { count: rows.length })}
        search={
          <Input
            size="sm"
            type="search"
            leadingIcon={<Search size={14} aria-hidden />}
            aria-label={t('list.search')}
            placeholder={t('list.search')}
            {...search.field}
          />
        }
        tools={tools}
        filter={listFilter(LABEL_FILTERS, { term, onTerm: (next) => setFilters(LABEL_BAR.change(filters, next)), words: { status: (value) => t(`status.${value}`), kind: (value) => d(`kind.${value}`) }, labels: { maker: t('list.col.maker') }, own: choices })}
        right={<Menu align="right" label={<MoreHorizontal size={16} aria-hidden />} triggerProps={{ 'aria-label': t('list.more') }} items={moreItems} />}
        selection={{ selected: model.selected, onChange: (ids) => actions?.onSelect?.(ids), actions: bulkActions }}
        updates={model.updates > 0 ? { count: model.updates, onShow: () => actions?.onShowUpdates?.() } : null}
        keys={ownKeys}
        onHelp={() => actions?.onShortcuts?.(true)}
        onOpen={(row) => actions?.onOpen?.(row)}
        state={state}
        focusRow={model.focusRow}
      />

      {model.newLabel && <NewLabelDialog model={model.newLabel} can={can} actions={actions} />}
      <ShortcutsDialog open={!!model.shortcuts} onClose={() => actions?.onShortcuts?.(false)} keys={listKeys(ownKeys, true).map((entry) => ({ keys: entry.keys, does: lists(entry.does) }))} />
    </div>
  )
}

export type { LabelView }
