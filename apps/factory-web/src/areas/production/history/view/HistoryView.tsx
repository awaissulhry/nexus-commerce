'use client'

import { useEffect, useMemo, useState } from 'react'
import { Lock, Search } from 'lucide-react'
import { Banner, EmptyState } from '@nexus/ui/components'
import type { ColDef, ICellRendererParams } from '@nexus/ui/grid'
import { Button, Input } from '@nexus/ui/primitives'
import { HISTORY_FILTERS } from '@nexus/factory-domain/views/filters/lists/production'
import type { Department } from '../../../../lib/department/model'
import { DeptChip } from '../../../../lib/department/view/DeptChip'
import { formatDayTime } from '../../../../lib/i18n/format'
import { useLocale, useScopedT, useT } from '../../../../lib/i18n/provider'
import { rightRef } from '../../../../lib/i18n/rights'
import { listFilter } from '../../../../list-frame/filters/model'
import { ListFrame } from '../../../../list-frame/ListFrame'
import { useListSearch } from '../../../../list-frame/search/use-list-search'
import { ProductionTabs } from '../../_shared/view/ProductionTabs'
import { PageBand } from '../../baskets/parts/PageBand'
import type { HistoryRow } from '../api'
import { ACT_TONE, actWords, basketWords, byWords, departmentOf, hiddenSites, HISTORY_NAMESPACE, HISTORY_RIGHT, historyWord, isTeamAct, noteWords, personWords, shortNamesOf, type ShortNames } from '../model'
import '../../baskets/baskets.css'
import '../history.css'

/**
 * S5 N26 — Production › Who had what, the approved pictures office-history-pc / -phone: the band, the search with the day the history
 * starts, the filter bar (session 7's), one grid (When · What · Basket · Order · Customer · Department · Team · To · From · By · Note),
 * newest first, "Show 50 more", and the banner of a site that keeps its workers' names back. On a phone each row is a card: the act and
 * its time; the basket, its order and department; who to or from, by whom, and the note.
 */

export interface HistoryModel {
  readonly canView: boolean
  readonly departments: readonly Department[]
  /** The person's sites (the banner names one whose workers stay unnamed). */
  readonly sites: readonly { readonly id: string; readonly name: string }[]
  readonly q: string
  readonly f: string
  /** null while the first page is read. */
  readonly rows: readonly HistoryRow[] | null
  /** The search found more orders or people than it reaches: the newest only. */
  readonly cut: boolean
  /** A failed read, as a key of `production`. */
  readonly problem: string | null
  readonly more: boolean
  /** "Show 50 more" did not read: why, as a key of `production`. */
  readonly moreProblem: string | null
  readonly updates: number
}

export interface HistoryActions {
  readonly onSearch: (q: string) => void
  readonly onFilter: (term: string) => void
  readonly onMore: () => void
  readonly onRetry: () => void
  readonly onShowUpdates: () => void
}

export function HistoryView({ model, actions }: { readonly model: HistoryModel; readonly actions?: HistoryActions }) {
  const t = useT(HISTORY_NAMESPACE)
  const scoped = useScopedT(HISTORY_NAMESPACE)
  const locale = useLocale()
  const { rows } = model
  const [selected, setSelected] = useState<readonly string[]>([])
  useEffect(() => setSelected((now) => now.filter((id) => rows?.some((row) => row.id === id))), [rows])
  const search = useListSearch(model.q, (q) => actions?.onSearch(q))
  const short = useMemo(() => shortNamesOf(rows ?? []), [rows])
  const columns = useColumns(model.departments, short)

  if (!model.canView) return <EmptyState title={t('noAccess.title')} description={t('noAccess.body', { right: rightRef(HISTORY_RIGHT) })} />

  const bar = listFilter(HISTORY_FILTERS, { term: model.f, onTerm: (term) => actions?.onFilter(term), words: { act: (act) => actWords(locale, act) } })
  const clear = () => {
    search.reset('')
    actions?.onSearch('')
  }
  const state = model.problem ? (
    <EmptyState title={t('list.failed')} description={scoped(`production:${model.problem}`)} action={<Button size="sm" onClick={() => actions?.onRetry()}>{t('list.retry')}</Button>} />
  ) : rows && rows.length === 0 && model.q ? (
    <EmptyState title={t('list.noMatch.title')} description={t('list.noMatch.body')} action={<Button size="sm" onClick={clear}>{t('list.noMatch.clear')}</Button>} />
  ) : rows && rows.length === 0 && !model.f /* N33: with a filter on, the frame says it */ ? (
    <EmptyState title={t('list.empty.title')} description={t('list.empty.body')} />
  ) : undefined
  const hidden = hiddenSites(rows ?? [], model.sites)

  return (
    <div className="fw-whist">
      <PageBand title={t('head.title')} line={t('head.line')} />
      <ProductionTabs active="history" />
      {model.cut ? <Banner tone="warning" title={t('list.cut')} /> : null}
      <ListFrame<HistoryRow>
        label={t('list.table')}
        rows={rows}
        rowId={(row) => row.id}
        columns={columns}
        count={rows ? t(model.more ? 'list.countMore' : 'list.count', { count: rows.length }) : '—'}
        filter={bar}
        search={<Input size="sm" type="search" leadingIcon={<Search size={13} aria-hidden />} aria-label={t('list.search')} placeholder={t('list.search')} {...search.field} />}
        tools={<span className="fw-whist-since">{t('list.since')}</span>}
        selection={{ selected, onChange: setSelected, actions: null, exportSelected: true }}
        updates={model.updates > 0 ? { count: model.updates, onShow: () => actions?.onShowUpdates() } : null}
        more={model.more && rows?.length ? { label: t('list.more'), onMore: () => actions?.onMore() } : null}
        state={state}
        cards={{
          fields: {
            what: { role: 'title' },
            when: { role: 'aside' },
            basket: { role: 'subtitle', draw: (row) => <CardPlace row={row} departments={model.departments} /> },
            order: { role: 'hidden' },
            customer: { role: 'hidden' },
            department: { role: 'hidden' },
            team: { role: 'hidden' },
            to: { role: 'hidden' },
            from: { role: 'hidden' },
            by: { role: 'hidden' },
            note: { role: 'footer', draw: (row) => <CardPeople row={row} short={short} /> },
          },
        }}
      />
      {model.moreProblem ? <Banner tone="danger" title={scoped(`production:${model.moreProblem}`)} /> : null}
      {hidden.map((site) => (
        <Banner key={site.id} tone="warning" icon={<Lock size={16} aria-hidden />}>
          <b>{site.name ? t('hidden.site', { site: site.name }) : t('hidden.unknown')}</b> {t('hidden.body')}
        </Banner>
      ))}
    </div>
  )
}

/** The picture's columns fit a 1440 page: each takes the least it needs, the note takes what is left. */
function useColumns(departments: readonly Department[], short: ShortNames): ColDef<HistoryRow>[] {
  const t = useT(HISTORY_NAMESPACE)
  const reasonT = useT('hand-acts')
  const locale = useLocale()
  return useMemo(() => {
    const text = (colId: string, value: (row: HistoryRow) => string, minWidth: number, flex: number, rest: ColDef<HistoryRow> = {}): ColDef<HistoryRow> => ({
      colId,
      headerName: t(`col.${colId}`),
      valueGetter: (params) => (params.data ? value(params.data) : ''),
      valueFormatter: (params) => (params.value as string) || '—',
      minWidth,
      width: minWidth,
      ...(flex ? { flex } : {}),
      ...rest,
    })
    const whole = (person: HistoryRow['by'] | null | undefined) => (person ? personWords(person, locale) : null)
    return [
      text('when', (row) => row.at, 96, 0, { valueFormatter: (params) => (params.value ? formatDayTime(params.value as string, { locale }) : '') }),
      text('what', (row) => actWords(locale, row.act), 166, 0.6, { tooltipValueGetter: (params) => (params.value as string) || null, cellRenderer: (params: ICellRendererParams<HistoryRow>) => (params.data ? <Act row={params.data} /> : null) }),
      text('basket', (row) => basketWords(row, locale), 88, 0, { cellRenderer: (params: ICellRendererParams<HistoryRow>) => (params.data ? <Basket row={params.data} /> : null) }),
      text('order', (row) => row.order?.number ?? '', 116, 0.6),
      text('customer', (row) => row.customer?.name ?? row.customer?.code ?? '', 104, 0.8),
      text('department', (row) => departmentText(row, locale, t('list.all')), 152, 0, { cellRenderer: (params: ICellRendererParams<HistoryRow>) => (params.data ? <Where row={params.data} departments={departments} /> : null) }),
      text('team', (row) => row.team?.name ?? '', 94, 0.6),
      text('to', (row) => personWords(row.to, locale, short), 72, 0.4, { tooltipValueGetter: (params) => whole(params.data?.to) }),
      text('from', (row) => personWords(row.from, locale, short), 84, 0.4, { tooltipValueGetter: (params) => whole(params.data?.from) }),
      text('by', (row) => byWords(row, t, locale, short), 108, 0.6, { tooltipValueGetter: (params) => whole(params.data?.by) }),
      text('note', (row) => noteWords(row, t, reasonT, { locale }), 154, 1.6, { cellClass: 'fw-whist-note', valueFormatter: (params) => (params.value as string) ?? '', tooltipValueGetter: (params) => (params.value as string) || null }),
    ]
  }, [t, reasonT, locale, departments, short])
}

/** The act: its dot and its word (never the colour alone). */
function Act({ row }: { readonly row: HistoryRow }) {
  const locale = useLocale()
  return (
    <span className="fw-whist-act">
      <span className={`fw-whist-dot is-${ACT_TONE[row.act]}`} aria-hidden />
      <span className="fw-whist-act-t">{actWords(locale, row.act)}</span>
    </span>
  )
}

function Basket({ row }: { readonly row: HistoryRow }) {
  const locale = useLocale()
  return <span className={row.basket ? 'fw-whist-code' : 'fw-whist-grey'}>{basketWords(row, locale)}</span>
}

function departmentText(row: HistoryRow, locale: string, all: string): string {
  if (isTeamAct(row)) return all
  const { department, ready } = departmentOf(row)
  return ready ? historyWord(locale, 'readyToShip') : (department?.shortName ?? department?.name ?? '')
}

/** The department's chip (its number, tone and short name); "all" of a whole order; Ready to ship after the last step. */
function Where({ row, departments }: { readonly row: HistoryRow; readonly departments: readonly Department[] }) {
  const t = useT(HISTORY_NAMESPACE)
  const locale = useLocale()
  const look = departments.find((one) => one.id === departmentOf(row).department?.id)
  if (look && !isTeamAct(row)) return <DeptChip dept={look} />
  const words = departmentText(row, locale, t('list.all'))
  return words ? <span className="fw-whist-grey">{words}</span> : null
}

/** A card's second line: the basket, its order, the department. */
function CardPlace({ row, departments }: { readonly row: HistoryRow; readonly departments: readonly Department[] }) {
  return (
    <span className="fw-whist-place">
      <Basket row={row} />
      {row.order?.number ? <span>{row.order.number}</span> : null}
      {isTeamAct(row) ? null : <Where row={row} departments={departments} />}
    </span>
  )
}

/** A card's last line: "From Omar · by Tilde · phone · Given 10:02 → 10:40". */
function CardPeople({ row, short }: { readonly row: HistoryRow; readonly short: ShortNames }) {
  const t = useT(HISTORY_NAMESPACE)
  const reasonT = useT('hand-acts')
  const locale = useLocale()
  const note = noteWords(row, t, reasonT, { locale })
  const named = (side: 'to' | 'from') => (row[side] ? <span>{t(`card.${side}`)} <b>{personWords(row[side], locale, short)}</b></span> : null)
  const team = isTeamAct(row) && row.team?.name ? <b>{row.team.name}</b> : null
  return (
    <span className="fw-whist-people">
      {row.to || row.from || team ? (
        <span>
          {named('to')}
          {row.to && row.from ? ' ' : null}
          {named('from')}
          {team && (row.to || row.from) ? ' ' : null}
          {team}
        </span>
      ) : null}{' '}
      <span>{t('card.by', { name: byWords(row, t, locale, short) })}</span>{' '}
      {note ? <span>{note}</span> : null}
    </span>
  )
}
