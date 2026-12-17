'use client'

import { useEffect, useMemo, useRef } from 'react'
import Link from 'next/link'
import { Download, FlaskConical, MoreHorizontal, Search, X } from 'lucide-react'
import { Banner, EmptyState, Menu, MetricStrip, type MenuItemDef } from '@nexus/ui/components'
import { actionsColumn, SelectionLabel, type ColDef, type ICellRendererParams } from '@nexus/ui/grid'
import { Button, FilterChip, Input, Skeleton, Tag } from '@nexus/ui/primitives'
import { formatDate } from '../../../../lib/i18n/format'
import { useLocale, useT } from '../../../../lib/i18n/provider'
import { LOT_TEST_FILTERS } from '@nexus/factory-domain/views/filters/lists/compliance' // N33
import { listFilter } from '../../../../list-frame/filters/model'
import { useListSearch } from '../../../../list-frame/search/use-list-search'
import { ListFrame } from '../../../../list-frame/ListFrame'
import { listKeys, type ListKey } from '../../../../list-frame/model'
import { isPageKey } from '../../../quality/_shared/hooks'
import type { Lot } from '../../../quality/_shared/lots'
import { dash, Freshness, NoAccess, NoticeBanner, PageHead } from '../../../quality/_shared/parts'
import { LEGAL_LIMIT, LOT_TILES, LOT_VIEWS, LOTS_BAR, mgKg, NO_LOT_FILTERS, type ListDialog, type LotFilters, type LotsListModel, type LotTile, type LotView, type RuleDraft } from '../model'
import { PickLotDialog, RuleDialog } from './dialogs'
import type { LotsDepth } from '../substances/frame/views' // B-W2b-267
import { CrViMark, LabMessages, LabStepUp, LotStatusPill, ShortcutsDialog, useListWords } from './parts'
// B-W2b-288 (FU2:03): the Lab cost column (the cost grain only).
import { LAB_COST_NAMESPACE, listHasLabCost } from '../lab-cost/lab-cost'
import { labCostColumn } from '../lab-cost/view/LabCostField'

export interface LotsListActions {
  /** The saved row, the filter bar or the search changed: the page writes its address. */
  onFilters?: (filters: LotFilters) => void
  onMore?: () => void
  onRetry?: () => void
  onRetryRule?: () => void
  onShowUpdates?: () => void
  onSelect?: (ids: readonly string[]) => void
  onOpen?: (lot: Lot) => void
  onDialog?: (dialog: ListDialog | null) => void
  onPickQuery?: (query: string) => void
  onPick?: (lot: Lot) => void
  onRuleDraft?: (draft: RuleDraft) => void
  onSaveRule?: () => void
  onExport?: (lots: readonly Lot[]) => void
  onCopy?: (text: string) => void
  onDismissNotice?: () => void
  onStepUpSubmit?: (code: string) => void
  onStepUpCancel?: () => void
}

/** The lot record's address (a tab, an action to open there). */
export const lotHref = (prefix: string, lotId: string, query = ''): string => `${prefix}/compliance/tests/${encodeURIComponent(lotId)}${query ? `?${query}` : ''}`

/**
 * SCR-054 Tests & substances (design compliance.tests W1: ts-rule, ts-metrics, ts-lots): the Cr VI evidence rule said at
 * rest, the saved-filter tiles, and the lots with their chromium VI result against the limit on the ONE list frame
 * (Owner rule 2026-10-29): count, search, Rows ▾ and the chips — swapped for Export N while rows are selected — the grid
 * with the header select-all box and shift-click ranges, and the footer with Show more and the keys icon. A lot opens
 * its record (its results, documents and release). Fetches nothing: LotsPage.tsx reads and writes.
 */
export function LotsView({ model, actions, depth }: { model: LotsListModel; actions?: LotsListActions; depth?: LotsDepth }) {
  return (
    <LabMessages>
      <Lots model={model} actions={actions} depth={depth} />
    </LabMessages>
  )
}

function Lots({ model, actions, depth }: { model: LotsListModel; actions?: LotsListActions; depth?: LotsDepth }) {
  const t = useT('lab')
  const q = useT('quality')
  const locale = useLocale()
  const can = model.can
  const dialog = model.dialog ?? null
  const rows = useMemo(() => model.rows.value ?? [], [model.rows.value])
  const selectedRows = rows.filter((row) => model.selected.includes(row.id))
  const open = (next: ListDialog | null) => actions?.onDialog?.(next)
  const { filters } = model
  const term = LOTS_BAR.term(filters)
  const latest = useRef({ filters, actions })
  latest.current = { filters, actions }
  const setFilters = (patch: Partial<LotFilters>) => latest.current.actions?.onFilters?.({ ...latest.current.filters, ...patch })
  const setView = (view: LotView) => setFilters(LOTS_BAR.view(filters, view))
  const search = useListSearch(filters.q, (next) => setFilters({ q: next }))
  const clearAll = () => {
    search.reset('')
    setFilters(NO_LOT_FILTERS)
  }
  const testHeld = can.lotsTest ? null : t('held.test')
  const lists = useListWords()
  // B-W2b-288 (FU2:03): the column shows when the API sent the lab prices (it drops them without the cost grain).
  const w = useT(LAB_COST_NAMESPACE)
  const showCost = listHasLabCost(rows)

  // c: Record test result (the frame's keys are / j k x ↵ ?; the same rule skips fields, menus and dialogs).
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== 'c' || dialog || !can.lotsTest || !isPageKey(event)) return
      event.preventDefault()
      actions?.onDialog?.({ kind: 'pick' })
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [actions, can.lotsTest, dialog])

  // The cells reach the page's actions through a ref: a new actions object on each render must not rebuild the columns.
  const live = useRef({ actions })
  live.current = { actions }
  const columns = useMemo<ColDef<Lot>[]>(() => {
    const LotCell = ({ data }: ICellRendererParams<Lot>) =>
      data ? (
        <span className="fw-q-cell">
          <Link className="fw-q-name fw-q-code" href={lotHref(model.prefix, data.id)} tabIndex={-1}>
            {data.code}
          </Link>
          <span className="fw-q-hint">{data.receivedAt ? t('list.received', { date: formatDate(data.receivedAt, { locale }) }) : t('list.opening')}</span>
        </span>
      ) : null
    const MaterialCell = ({ data }: ICellRendererParams<Lot>) =>
      data ? (
        <span className="fw-q-cell">
          <span className="fw-q-cell-row">
            <span className="fw-q-code">{data.item.code}</span>
            {data.item.isPpeComponent && <Tag tone="info">{t('list.ppeComponent')}</Tag>}
          </span>
          <span className="fw-q-hint">{data.item.name}</span>
        </span>
      ) : null
    const CrViCell = ({ data }: ICellRendererParams<Lot>) => (data ? <CrViMark lot={data} /> : null)
    const StatusCell = ({ data }: ICellRendererParams<Lot>) =>
      data ? (
        <span className="fw-q-cell">
          <LotStatusPill status={data.qualityStatus} />
          {data.receipt?.status === 'REVERSED' && <span className="fw-q-hint">{t('list.receiptReversed')}</span>}
        </span>
      ) : null
    const HoldCell = ({ data }: ICellRendererParams<Lot>) => (data ? <span className="fw-q-hint">{dash(data.qualityStatus === 'QUARANTINE' ? data.hold : null)}</span> : null)
    const rowItems = (lot: Lot): MenuItemDef[] => {
      const href = lotHref(model.prefix, lot.id)
      const items: MenuItemDef[] = [
        { id: 'open', label: t('row.open'), href },
        { id: 'tab', label: t('row.openNewTab'), href, target: '_blank' },
      ]
      if (lot.crVi.required && lot.qualityStatus !== 'REJECTED' && lot.crVi.status !== 'FAIL')
        items.push(can.lotsTest ? { id: 'result', label: t('row.result'), href: lotHref(model.prefix, lot.id, 'tab=results&act=result') } : { id: 'result', label: t('row.result'), disabled: true, description: t('held.test') })
      if (lot.qualityStatus === 'QUARANTINE')
        items.push(can.lotsRelease ? { id: 'release', label: t('row.release'), href: lotHref(model.prefix, lot.id, 'tab=release&act=release') } : { id: 'release', label: t('row.release'), disabled: true, description: t('held.release') })
      if (lot.qualityStatus === 'QUARANTINE' || lot.qualityStatus === 'BLOCKED')
        items.push(can.lotsReject ? { id: 'reject', label: t('row.reject'), href: lotHref(model.prefix, lot.id, 'tab=release&act=reject') } : { id: 'reject', label: t('row.reject'), disabled: true, description: t('held.reject') })
      items.push({ id: 'copy', label: t('row.copy'), onSelect: () => live.current.actions?.onCopy?.(lot.code) })
      return items
    }
    const column = (colId: string, header: string, cellRenderer: ColDef<Lot>['cellRenderer'], size: { flex?: number; minWidth?: number }): ColDef<Lot> => ({ colId, headerName: header, cellRenderer, sortable: false, ...size })
    return [
      column('lot', t('list.col.lot'), LotCell, { flex: 1.2, minWidth: 150 }),
      // owr-gh-s2-nl-compliance (V04-P27): the code with its "PPE component" chip and a long material name may need a third line —
      // the words wrap and the row grows with them (AG autoHeight; the row height stays the floor), as the customers list (T26):
      // nothing is cut through by the row line, nothing clipped with no "…". The same for the evidence words.
      { ...column('material', t('list.col.material'), MaterialCell, { flex: 2, minWidth: 200 }), wrapText: true, autoHeight: true },
      column('crVi', t('list.col.crVi'), CrViCell, { flex: 1.6, minWidth: 190 }),
      { colId: 'evidence', headerName: t('list.col.evidence'), sortable: false, flex: 1.1, minWidth: 140, wrapText: true, autoHeight: true, valueGetter: (params) => (params.data?.crVi.evidence ? t(`evidence.${params.data.crVi.evidence}`) : '—') },
      { colId: 'tested', headerName: t('list.col.tested'), sortable: false, flex: 0.8, minWidth: 110, valueGetter: (params) => (params.data?.crVi.testedOn ? formatDate(params.data.crVi.testedOn, { locale }) : '—') },
      // B-W2b-288 (FU2:03)
      ...(showCost ? [labCostColumn<Lot>(w('labCost.column'), locale)] : []),
      column('status', t('list.col.status'), StatusCell, { flex: 1, minWidth: 130 }),
      column('hold', t('list.col.hold'), HoldCell, { flex: 1.4, minWidth: 160 }),
      actionsColumn<Lot>({ items: rowItems, menuLabel: (data) => t('row.menu', { code: data.code }) }),
    ]
    // The cells close over the words and the rights: a change of language or rights rebuilds them.
  }, [t, locale, model.prefix, can.lotsTest, can.lotsRelease, can.lotsReject, /* B-W2b-288 */ showCost, w])

  if (!can.lotsView) return <NoAccess title={t('noAccess.title')} body={t('noAccess.body')} />

  const filtered = filters.view !== 'all' || filters.q.trim() !== ''

  // ---- the rule at rest ----
  const rule = model.rule
  const ruleBanner = rule.problem ? (
    <Banner
      tone="warning"
      title={t('rule.failed')}
      action={
        <Button size="sm" onClick={() => actions?.onRetryRule?.()}>
          {q('common.retry')}
        </Button>
      }
    />
  ) : rule.value ? (
    <Banner
      tone="info"
      title={t(`rule.title.${rule.value.crViEvidenceRule}`)}
      action={
        <Button size="sm" onClick={() => open({ kind: 'rule' })} heldReason={can.settingsManage ? null : t('held.rule')}>
          {t('rule.change')}
        </Button>
      }
    >
      {t('rule.limit', { limit: mgKg(rule.value.legalLimitMgKg ?? LEGAL_LIMIT, locale) })} {t(`rule.source.${rule.value.source}`)}
    </Banner>
  ) : (
    <Skeleton height={56} />
  )

  // ---- the tiles ----
  const tile = (id: LotTile) => {
    const active = filters.view === id
    const count = model.tiles ? model.tiles[id] : model.tiles
    return {
      label: t(`tile.${id}`),
      value: count === undefined ? <Skeleton width={36} height={22} /> : count === null ? '—' : String(count),
      hint: count === null ? t('tile.unknown') : t(`tile.${id}Hint`),
      active,
      onClick: () => setView(active ? 'all' : id),
    }
  }

  // ---- the toolbar's menus and chips ----
  const viewItems: MenuItemDef[] = [{ id: 'heading', heading: true, label: t('list.rowsHeading') }, ...LOT_VIEWS.map((view) => ({ id: view, label: t(`view.${view}`), checked: filters.view === view, onSelect: () => setView(view) }))]
  const moreItems: MenuItemDef[] = [
    {
      id: 'export',
      label: t('list.exportView'),
      onSelect: () => actions?.onExport?.(rows),
      disabled: rows.length === 0,
      description: rows.length === 0 ? t('list.exportNothing') : t('list.exportViewHint', { count: rows.length }),
    },
    { id: 'rule', label: t('rule.change'), onSelect: () => open({ kind: 'rule' }), disabled: !can.settingsManage, description: can.settingsManage ? undefined : t('held.rule') },
    ...(depth?.more ?? []), // B-W2b-267: Restricted substance list, Test plan rules
    { id: 'sep', separator: true },
    { id: 'keys', label: t('keys.title'), onSelect: () => open({ kind: 'shortcuts' }) },
  ]
  const chip = (key: string, label: string, onRemove: () => void) => (
    <FilterChip key={key} pressed onClick={onRemove} aria-label={t('list.removeFilter', { name: label })}>
      {label} <X size={12} aria-hidden />
    </FilterChip>
  )
  const tools = (
    <>
      <Menu label={t('list.rows', { view: t(`view.${filters.view}`) })} items={viewItems} />
      {filtered && (
        <span className="fw-q-chips" aria-label={t('list.activeFilters')}>
          {filters.view !== 'all' && chip('view', t(`view.${filters.view}`), () => setView('all'))}
          {filters.q.trim() !== '' && chip('q', `“${filters.q.trim()}”`, () => setFilters({ q: '' }))}
          <Button size="sm" variant="quiet" onClick={clearAll}>
            {t('list.clearAll')}
          </Button>
        </span>
      )}
    </>
  )

  // ---- the bulk action: export says its reach (a lot is released one at a time, with its code typed) ----
  const bulkActions = (
    <Button size="sm" onClick={() => actions?.onExport?.(selectedRows)} aria-label={t('list.bulkExport', { count: selectedRows.length })}>
      <Download size={13} aria-hidden /> <SelectionLabel>{t('list.bulkExport', { count: selectedRows.length })}</SelectionLabel>
    </Button>
  )

  // ---- states in place of the grid (the toolbar stays) ----
  const state = model.rows.problem ? (
    <EmptyState
      title={t('list.failedTitle')}
      description={q(model.rows.problem)}
      action={
        <Button size="sm" onClick={() => actions?.onRetry?.()}>
          {q('common.retry')}
        </Button>
      }
    />
  ) : model.rows.value !== null && rows.length === 0 ? (
    !filtered && term ? undefined : filtered ? (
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
        icon={<FlaskConical size={24} aria-hidden />}
        title={t('list.empty.title')}
        description={t('list.empty.body')}
        action={
          <Button variant="primary" onClick={() => open({ kind: 'pick' })} heldReason={testHeld}>
            {t('list.record')}
          </Button>
        }
      />
    )
  ) : undefined

  const ownKeys: ListKey[] = [{ keys: ['c'], does: t('keys.record') }, ...(depth?.keys ?? [])]

  return (
    <div className="fw-q">
      <PageHead
        intro={t('list.intro')}
        status={<Freshness asOf={model.asOf} live={model.live} />}
        actions={
          <Button size="sm" variant="primary" onClick={() => open({ kind: 'pick' })} heldReason={testHeld}>
            {t('list.record')}
          </Button>
        }
      />
      {ruleBanner}
      <NoticeBanner notice={model.notice} namespace="lab" onDismiss={actions?.onDismissNotice} />
      <MetricStrip metrics={[...LOT_TILES.map(tile), ...(depth?.tiles ?? [])]} />
      {depth?.switcher}

      <ListFrame<Lot>
        label={t('list.table')}
        rows={model.rows.problem ? [] : model.rows.value}
        rowId={(row) => row.id}
        columns={columns}
        count={t('list.count', { count: rows.length })}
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
        filter={listFilter(LOT_TEST_FILTERS, { term, onTerm: (next) => setFilters(LOTS_BAR.change(filters, next)), words: { status: (value) => t(`status.${value}`), crVi: (value) => t(`crVi.${value}`) }, labels: { status: t('list.col.status'), crVi: t('list.col.crVi'), tested: t('list.col.tested') } })}
        right={<Menu align="right" label={<MoreHorizontal size={16} aria-hidden />} triggerProps={{ 'aria-label': t('list.more') }} items={moreItems} />}
        selection={{ selected: model.selected, onChange: (ids) => actions?.onSelect?.(ids), actions: bulkActions }}
        updates={model.updates > 0 ? { count: model.updates, onShow: () => actions?.onShowUpdates?.() } : null}
        more={model.nextCursor ? { label: t('list.showMore', { count: 50 }), onMore: () => actions?.onMore?.(), held: model.loadingMore ? q('common.loading') : null } : null}
        keys={ownKeys}
        onHelp={() => open({ kind: 'shortcuts' })}
        onOpen={(row) => actions?.onOpen?.(row)}
        state={state}
        focusRow={model.focusRow}
      />

      <PickLotDialog
        open={dialog?.kind === 'pick'}
        rows={model.pick ?? { value: null, problem: null }}
        query={model.pickQuery ?? ''}
        prefix={model.prefix}
        onQuery={(text) => actions?.onPickQuery?.(text)}
        onPick={(lot) => actions?.onPick?.(lot)}
        onClose={() => open(null)}
      />
      <RuleDialog
        open={dialog?.kind === 'rule'}
        settings={model.rule.value}
        draft={model.ruleDraft ?? null}
        busy={!!model.busy}
        problem={model.dialogProblem ?? null}
        onDraft={(draft) => actions?.onRuleDraft?.(draft)}
        onSave={() => actions?.onSaveRule?.()}
        onClose={() => open(null)}
      />
      <LabStepUp state={model.stepUp} onSubmit={actions?.onStepUpSubmit} onCancel={actions?.onStepUpCancel} />
      <ShortcutsDialog open={dialog?.kind === 'shortcuts'} onClose={() => open(null)} keys={listKeys(ownKeys, true).map((entry) => ({ keys: entry.keys, does: lists(entry.does) }))} />
    </div>
  )
}
