'use client'

import type { ReactNode } from 'react'
import { Printer } from 'lucide-react'
import { Banner } from '@nexus/ui/components'
import { Button, Spinner } from '@nexus/ui/primitives'
import { formatDate } from '../../../../../lib/i18n/format'
import { useLocale } from '../../../../../lib/i18n/provider'
import type { Employee } from '../../../_shared/api'
import { EMPLOYEE_FILTERS } from '@nexus/factory-domain/views/filters/lists/people'
import { EMPLOYEE_BAR, filteredBy, hoursText, type EmployeesAddress } from '../../../_shared/model'
import { PeopleMessages, useWords } from '../../../_shared/parts'
import { pageTimeZone } from '../../../../../lib/i18n/clock'
import { usePrintedWhen } from '../../../../../lib/session/printed-when'

/** SCR-084-print — the staff list on paper: one view model, nothing fetched. */
export interface StaffPrintModel {
  readonly person: string
  readonly at: string
  readonly company: string
  /** The top bar's site; null = all sites. */
  readonly site: string | null
  readonly address: EmployeesAddress
  readonly rows: { readonly value: readonly Employee[] | null; readonly problem: string | null; readonly cut: boolean }
}

/**
 * People › Employees › Staff list (design people.employees tab:staff-print): the view the list shows, with its filters
 * written on top (company, site, the tile or rows, the search), who printed it and when; the register's columns — name,
 * name on the floor, code, type, site, department, home line, team, lead, role, contract, start, end, status. Never pay,
 * attendance, health or a per-person work figure.
 */
export function StaffPrintView({ model }: { model: StaffPrintModel }) {
  return (
    <PeopleMessages>
      <StaffList model={model} />
    </PeopleMessages>
  )
}

/** A word of a name that is a code (upper-case letters and digits joined by hyphens: "A1-3", "B1-1"). */
const CODE_WORD = /^[A-Z0-9]+(?:-[A-Z0-9]+)+$/

/**
 * A floor name keeps its code part whole: "Seed Agency A1-3" breaks as "Seed Agency" / "A1-3", never "A1-" / "3"
 * (owr-gh-s2-open-nolane V05-P11). Only the code word is kept on one line; the name still wraps at its spaces, and a
 * code word is no wider than the column's longest word, so the column keeps its width.
 */
export function floorName(name: string): ReactNode {
  return name.split(/(\s+)/).map((word, index) => (CODE_WORD.test(word) ? <span key={index} className="fw-pp-keep">{word}</span> : word))
}

function StaffList({ model }: { model: StaffPrintModel }) {
  const t = useWords()
  const locale = useLocale()
  const printed = usePrintedWhen()
  const place = { locale, timeZone: pageTimeZone() }
  const rows = model.rows.value
  const day = (value: string | null) => (value ? formatDate(`${value}T12:00:00Z`, place) : '—')
  const bar = EMPLOYEE_BAR.term(model.address) // N33
  const SAYS: Readonly<Record<string, string>> = { kind: 'kind', contract: 'contract', status: 'lifecycle', notice: 'noticeState' }
  const filters = [
    t('print.company', { name: model.company }),
    model.site ? t('print.site', { name: model.site }) : t('print.allSites'),
    model.address.tile ? t('print.tile', { tile: t(`tile.${model.address.tile}`) }) : t('print.rows', { rows: t(`rows.${model.address.rows}`) }),
    ...(model.address.q.trim() ? [t('print.search', { q: model.address.q.trim() })] : []),
    ...(bar ? [t('print.filters', { filters: filteredBy(EMPLOYEE_FILTERS, bar, (field) => t(`col.${field === 'line' ? 'homeLine' : field}`), (field, value) => (SAYS[field] ? t(`${SAYS[field]}.${value}`) : value)) })] : []),
  ]
  const columns = ['name', 'floorName', 'code', 'kind', 'site', 'department', 'homeLine', 'team', 'lead', 'role', 'contract', 'start', 'end', 'status'] as const
  // owr-gh-c-visual-p4 (glitch hunt V05-P11): each cell names its column, for the phone's stacked rows (people.css); paper keeps the table.
  const label = (column: (typeof columns)[number]) => t(`csv.${column}`)
  return (
    <article className="fw-pp-print">
      <header className="fw-pp-print-head">
        <h1 className="fw-pp-print-title">{t('staff.title', { count: rows?.length ?? 0 })}</h1>
        <p className="fw-pp-hint" suppressHydrationWarning>{t('print.meta', { at: printed(model.at), person: model.person })}</p>
        <Button className="fw-pp-print-button" variant="secondary" onClick={() => window.print()} heldReason={rows && rows.length > 0 ? null : t('print.held')}>
          <Printer size={14} aria-hidden /> {t('print.button')}
        </Button>
      </header>
      <p className="fw-pp-text">{filters.join(' · ')}</p>
      {model.rows.problem ? (
        <Banner tone="danger" title={t('list.failed')}>
          {t(model.rows.problem)}
        </Banner>
      ) : !rows ? (
        <p className="fw-pp-hint" role="status">
          <Spinner size={14} /> {t('record.loading')}
        </p>
      ) : rows.length === 0 ? (
        <p className="fw-pp-text">{t('staff.none')}</p>
      ) : (
        <>
          {model.rows.cut && <Banner tone="warning" title={t('staff.cut', { count: rows.length })} />}
          <div className="fw-pp-table-wrap">
            <table className="fw-pp-table fw-pp-table-stack">
              <thead>
                <tr>
                  {columns.map((column) => (
                    <th key={column} scope="col">
                      {label(column)}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {rows.map((row) => {
                  const hours = hoursText(row.weeklyMinutes, locale)
                  return (
                    <tr key={row.id}>
                      <td data-label={label('name')}>{row.name}</td>
                      <td data-label={label('floorName')}>{floorName(row.displayName)}</td>
                      {/* owr-gh-s2-nl-people V05-P11: a code is one token — never broken at its hyphen ("PROTO-A1-" / "CHEN") */}
                      <td className="fw-pp-num" data-label={label('code')}>{row.employeeCode ?? '—'}</td>
                      <td data-label={label('kind')}>{t(`kind.${row.kind}`)}</td>
                      <td data-label={label('site')}>{row.site.code}</td>
                      <td data-label={label('department')}>{row.department ?? '—'}</td>
                      <td data-label={label('homeLine')}>{row.homeLine?.code ?? '—'}</td>
                      <td data-label={label('team')}>{row.team ? `${row.team.code} · ${row.team.name}` : '—'}</td>
                      <td data-label={label('lead')}>{row.isLead ? t('team.isLead') : (row.lead?.name ?? '—')}</td>
                      <td data-label={label('role')}>{row.jobRole ?? '—'}</td>
                      <td data-label={label('contract')}>{row.contract ? `${t(`contract.${row.contract}`)}${hours ? ` · ${t('contract.hours', { hours })}` : ''}` : '—'}</td>
                      <td data-label={label('start')}>{day(row.startDate)}</td>
                      <td data-label={label('end')}>{day(row.endDate)}</td>
                      <td data-label={label('status')}>{t(`lifecycle.${row.lifecycle}`)}</td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
        </>
      )}
      <p className="fw-pp-hint">{t('staff.foot')}</p>
    </article>
  )
}
