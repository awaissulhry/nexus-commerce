'use client'

import { useMemo } from 'react'
import Link from 'next/link'
import { CalendarCheck, Printer } from 'lucide-react'
import { EmptyState } from '@nexus/ui/components'
import { DueCell } from '@nexus/ui/components/DueCell/index'
import { SelectionLabel, type ColDef, type ICellRendererParams } from '@nexus/ui/grid'
import { Button, Select } from '@nexus/ui/primitives'
import { HEALTH_VISIT_FILTERS } from '@nexus/factory-domain/views/filters/lists/plant'
import { useDsWords } from '../../../../lib/i18n/ds-parts'
import { listFilter } from '../../../../list-frame/filters/model'
import { ListFrame } from '../../../../list-frame/ListFrame'
import { ScopeSiteChip } from '../../../../shell/scope/view/ScopeSiteChip'
import type { VisitRow } from '../api'
import { addressTerms, DUE_BAR, dueDayOf, DUE_STATUSES, HEALTH_PATH, visitSelectHeld, withAddress, type DueStatus } from '../model'
import type { HealthPageActions, HealthPageModel } from '../view-model'
import { PAGE_KEYS, personText, SectionFailed, SectionHead, useWhen, useWords, VisitStateTag, WhoLooked } from './parts'

/**
 * design sec:due — the due list, "Visits to book (QHS-253; art. 41)": person · role · visit type · due (DueCell) · booked ·
 * status. Its names come from a RECORDED read (one LIST view per company, said above the table): live changes wait behind
 * "N updates · Show" so nothing re-reads by itself. The filter bar (N33) asks no person, no role, no absence. Choose open visits → "Mark N booked" (pop:booked) and "Print N for the
 * doctor"; a row opens the visit (its own recorded read); Who looked per row for HR and the DPO.
 */
export function DueSection({ model, actions, onHelp }: { model: HealthPageModel; actions?: HealthPageActions | undefined; onHelp: () => void }) {
  const t = useWords()
  const ds = useDsWords()
  const when = useWhen()
  const { address, scope } = model
  const due = model.due?.status === 'ready' ? model.due.value : null
  const rows = due?.rows ?? null
  const selected = model.dueSelected ?? []
  const picked = (rows ?? []).filter((row) => selected.includes(row.id) && visitSelectHeld(row) === null)
  const frame = model.frame.status === 'ready' ? model.frame.value : null
  const manage = frame?.can.manage ?? model.can.manage
  const views = frame?.can.views ?? model.can.views
  const visitHref = (row: VisitRow) => `${model.prefix}${HEALTH_PATH}${addressTerms(withAddress(address, { visit: row.id, judge: null, judgement: null, plan: null, planVisits: false }))}`

  const columns = useMemo<ColDef<VisitRow>[]>(() => {
    const PersonCell = ({ data }: ICellRendererParams<VisitRow>) =>
      data ? (
        <span className="fw-hv-cell">
          <Link href={visitHref(data)}>{data.employee.name}</Link>
          {data.employee.employeeCode ? <span className="fw-hv-muted">{data.employee.employeeCode}</span> : null}
        </span>
      ) : null
    const DueCellOf = ({ data }: ICellRendererParams<VisitRow>) => {
      if (!data) return null
      if (data.status === 'CANCELLED') return <span className="fw-hv-muted">—</span>
      const value = data.status === 'DONE' ? { state: 'done' as const, doneOn: data.doneOn } : { due: dueDayOf(data) }
      return <DueCell value={value} today={model.today} formatDate={(iso) => when.day(iso)} labels={{ ...ds.dueCell, validUntil: (text) => t('due.dueOn', { date: text }) }} />
    }
    // owr-gh-s2-nl-plant: Due 200 holds "Overdue by 12 days" whole (was "Overdue by 3 da…"); Person, Role and Status give the 25 px.
    const built: ColDef<VisitRow>[] = [
      { colId: 'person', headerName: t('col.person'), minWidth: 185, flex: 1.4, valueGetter: (params) => (params.data ? personText(params.data.employee) : ''), cellRenderer: PersonCell },
      { colId: 'role', headerName: t('col.role'), minWidth: 150, flex: 1.2, valueGetter: (params) => (params.data ? (params.data.role ? `${params.data.role.code} · ${params.data.role.name}` : '—') : '') },
      { colId: 'type', headerName: t('col.type'), minWidth: 170, flex: 1.2, valueGetter: (params) => (params.data ? t(`visitType.${params.data.type}`) : '') },
      { colId: 'due', headerName: t('col.due'), minWidth: 200, flex: 1.1, valueGetter: (params) => (params.data ? dueDayOf(params.data) : ''), cellRenderer: DueCellOf },
      {
        colId: 'booked',
        headerName: t('col.booked'),
        minWidth: 170,
        flex: 1.2,
        valueGetter: (params) => (params.data?.booked ? [when.day(params.data.booked.on), params.data.booked.place].filter(Boolean).join(' · ') : params.data ? '—' : ''),
      },
      { colId: 'status', headerName: t('col.status'), minWidth: 110, flex: 0.9, valueGetter: (params) => (params.data ? t(`visitState.${params.data.state}`) : ''), cellRenderer: ({ data }: ICellRendererParams<VisitRow>) => (data ? <VisitStateTag state={data.state} /> : null) },
    ]
    if (scope.allSites) built.splice(2, 0, { colId: 'site', headerName: t('col.site'), minWidth: 140, flex: 1, valueGetter: (params) => params.data?.employee.site.name ?? '' })
    if (views) {
      built.push({
        colId: 'who',
        headerName: t('col.who'),
        minWidth: 90,
        maxWidth: 110,
        sortable: false,
        // an icon-only column: its name "Who looked" whole, no menu to cut it to "Who loo…" (owr-gh-s2-nl-plant)
        suppressHeaderMenuButton: true,
        valueGetter: () => '',
        cellRenderer: ({ data }: ICellRendererParams<VisitRow>) =>
          data ? <WhoLooked of={{ recordType: 'HEALTH_VISIT', recordId: data.id }} state={model.whoLooked} onOpen={actions?.onWhoLooked} label={t('who.visit', { name: data.employee.name })} compact /> : null,
      })
    }
    return built
    // The words follow the language; the log follows its read.
  }, [t, ds, when, scope.allSites, views, model.today, model.whoLooked, model.prefix, address])

  const tools = (
    <Select size="sm" aria-label={t('due.statusLabel')} value={address.status} onChange={(event) => actions?.onAddress?.(DUE_BAR.view(address, event.target.value as DueStatus))}>
      {DUE_STATUSES.map((status) => (
        <option key={status} value={status}>
          {t(`dueStatus.${status}`)}
        </option>
      ))}
    </Select>
  )
  const bar = listFilter(HEALTH_VISIT_FILTERS, {
    term: DUE_BAR.term(address),
    onTerm: (term) => actions?.onAddress?.(DUE_BAR.change(address, term)),
    labels: { type: t('col.type') },
    words: { status: (value) => t(value === 'DUE' ? 'visitStatus.DUE' : `visitState.${value}`), type: (value) => t(`visitType.${value}`) },
    hide: scope.allSites ? [] : ['site'],
  })

  const state =
    model.due?.status === 'error' ? (
      <SectionFailed title={t('due.failed')} problem={model.due.problem} onRetry={actions?.onRetryDue} />
    ) : rows && rows.length === 0 && !bar.term ? (
      address.status !== 'open' ? (
        <EmptyState title={t('due.noneMatchTitle')} description={t('due.noneMatch')} />
      ) : (
        <EmptyState
          title={t('due.emptyTitle')}
          description={t('due.empty')}
          action={
            manage ? (
              <Button size="sm" onClick={() => actions?.onAddress?.({ planVisits: true })}>
                {t('band.planVisits')}
              </Button>
            ) : undefined
          }
        />
      )
    ) : undefined

  const printHref = `${model.prefix}${HEALTH_PATH}/print?visits=${picked.map((row) => row.id).join(',')}`
  const bookHeld = !manage ? t('held.manage') : picked.length === 0 ? t('held.book.none') : picked.length > 100 ? t('held.book.tooMany', { most: 100 }) : null

  return (
    <section className="fw-hv-section" aria-labelledby="fw-hv-due" id="fw-hv-due-list">
      <SectionHead id="fw-hv-due" title={t('due.title')} note={due ? t('due.recorded', { time: when.at(due.at) }) : model.due === null ? t('due.waiting') : t('due.note')}>
        <ScopeSiteChip model={scope} />
      </SectionHead>
      <ListFrame<VisitRow>
        label={t('due.label')}
        title={t('due.title')}
        listKey={null}
        rows={model.due === null || model.due.status === 'loading' ? null : rows}
        rowId={(row) => row.id}
        columns={columns}
        count={rows ? t('due.count', { count: rows.length }) : '—'}
        tools={tools}
        filter={bar}
        selection={{
          selected,
          onChange: (ids) => actions?.onDueSelected?.(ids),
          actions: (
            <>
              <Button size="sm" variant="primary" aria-label={t('bulk.book', { count: picked.length })} heldReason={bookHeld} onClick={() => actions?.onBook?.(picked.map((row) => row.id))}>
                <CalendarCheck size={13} aria-hidden /> <SelectionLabel>{t('bulk.book', { count: picked.length })}</SelectionLabel>
              </Button>
              <Button size="sm" asChild={picked.length > 0} heldReason={picked.length === 0 ? t('held.book.none') : null}>
                {picked.length > 0 ? (
                  <a href={printHref} target="_blank" rel="noopener noreferrer">
                    <Printer size={13} aria-hidden /> <SelectionLabel>{t('bulk.print', { count: picked.length })}</SelectionLabel>
                  </a>
                ) : (
                  <>
                    <Printer size={13} aria-hidden /> <SelectionLabel>{t('bulk.print', { count: 0 })}</SelectionLabel>
                  </>
                )}
              </Button>
            </>
          ),
        }}
        isRowSelectable={(row) => {
          const held = visitSelectHeld(row)
          return held ? t(held) : null
        }}
        updates={model.dueUpdates > 0 ? { count: model.dueUpdates, onShow: () => actions?.onDueUpdates?.() } : null}
        keys={PAGE_KEYS(t)}
        onHelp={onHelp}
        onOpen={(row) => actions?.onAddress?.({ visit: row.id })}
        more={due?.more ? { label: t('due.more'), onMore: () => actions?.onDueMore?.(), held: model.dueMore ? t('common.reading') : null } : null}
        state={state}
        cards={{ fields: { person: { role: 'title' } } }}
        today={model.today}
      />
      {model.due?.status === 'loading' && <span className="fw-hv-slow">{t('common.stillLoading')}</span>}
    </section>
  )
}
