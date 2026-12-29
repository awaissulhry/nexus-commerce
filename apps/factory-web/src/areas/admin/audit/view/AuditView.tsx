'use client'

import { useEffect, useMemo, type ReactNode } from 'react'
import Link from 'next/link'
import { FileClock, Search } from 'lucide-react'
import { Banner, Card, DetailPopover, EmptyState, KeyValue, MetricStrip, SummaryTable } from '@nexus/ui/components'
import { IdentityCell, type ColDef, type ICellRendererParams } from '@nexus/ui/grid'
import { Button, Input, SegmentedControl, Spinner, Tag } from '@nexus/ui/primitives'
import { DetailModal } from '../../../../lib/i18n/ds-parts'
import { formatDate, formatDateTime, formatTime } from '../../../../lib/i18n/format'
import { useLocale, useT } from '../../../../lib/i18n/provider'
import { AUDIT_FILTERS } from '@nexus/factory-domain/views/filters/lists/admin' // N33
import { ListFilterBar, NoRowsWithFilters } from '../../../../list-frame/filters/ListFilterBar'
import { listFilter, rowChoices, valuesIn, type ListFilter } from '../../../../list-frame/filters/model'
import { ListFrame } from '../../../../list-frame/ListFrame'
import type { ListKey } from '../../../../list-frame/model'
import { useKeysHelp } from '../../kit/list'
import { FrameState } from '../../shared/view/parts'
import { AdminPageMessages } from '../../kit/messages'
import type { AuditEntry } from '../api'
import { countryName } from '../../../me/sessions/model'
import { WhoLookedCard, type WhoLookedActions } from '../reads/view/WhoLookedCard'
import { IpField } from '../search/view/SearchFilters'
import {
  asksDays,
  changedRows,
  changeRows,
  deviceTimeDiffers,
  didKey,
  entryHref,
  fieldKey,
  fieldWords,
  findOnPage,
  narrowed,
  NO_FILTERS,
  paramsOf,
  RECORD_TYPES,
  recordHistoryFilters,
  recordHref,
  recordLabel,
  shortId,
  TILES,
  typeKey,
  valueKey,
  whereOf,
  whoOf,
  withQuery,
  type AuditFilters,
  type AuditMode,
  type AuditViewModel,
  type Words,
} from '../model'
import '../../shared/admin.css'
import '../audit.css'

export type { AuditViewModel } from '../model'

export interface AuditActions {
  onFilters?: (filters: AuditFilters) => void
  /** N33: the filter bar's new term. */
  onBar?: (term: string) => void
  onMode?: (mode: AuditMode) => void
  onFind?: (find: string) => void
  onOpen?: (id: string | null) => void
  onOlder?: () => void
  onRetry?: () => void
  /** B-W2b-413: Who looked. */
  reads?: WhoLookedActions
}

/** The field the `/` key focuses. */
export const FIND_ID = 'fw-adm-audit-find'

/**
 * SCR-018 — Admin › Audit log (design 02 admin.audit): every write as a sentence (Story, a feed) or a row (Table, the
 * Office's read-only list frame: the find field is its search, the filters its tools, "Show older" its footer, the keys
 * in its footer icon), the saved views as tiles, filters in the address, one entry in a centred DetailModal with every
 * field before → after, its context and the rows its request wrote. Fetches nothing (AuditPage.tsx reads the API).
 */
export function AuditView({ model, actions }: { model: AuditViewModel; actions?: AuditActions }) {
  return (
    <AdminPageMessages namespace="admin-audit">
      <Audit model={model} actions={actions} />
    </AdminPageMessages>
  )
}

/** The first key of `keys` this page has words for, else the fallback. */
function useWords() {
  const t = useT('admin-audit')
  const locale = useLocale()
  const say = (words: Words) => t(words.key, words.params)
  /** Whether this page has words of its own for the action (else "changed", with the code shown beside it). */
  const knows = (entry: Pick<AuditEntry, 'action'>) => t(didKey(entry.action)) !== didKey(entry.action)
  const did = (entry: Pick<AuditEntry, 'action'>) => (knows(entry) ? t(didKey(entry.action)) : t('audit.did.other'))
  // gh-b-33 (V01-P03): a record type with no words of its own is said in words too ("EmailOutbound" → "Email outbound"), never
  // as the code's name.
  const type = (recordType: string) => {
    const key = typeKey(recordType)
    const text = t(key)
    if (text !== key) return text
    const words = fieldWords(recordType)
    return words.charAt(0).toUpperCase() + words.slice(1)
  }
  const field = (name: string) => {
    const key = fieldKey(name)
    const text = t(key)
    return text === key ? fieldWords(name) : text
  }
  /** A value in words where the page has some, else as recorded. */
  const value = (name: string, raw: string | null) => {
    const known = valueKey(name, raw)
    if (!known) return raw ?? '—'
    const text = t(known.key, known.params?.day ? { day: formatDate(`${known.params.day}T12:00:00Z`, { locale }) } : undefined)
    return text === known.key ? raw! : text
  }
  const who = (entry: AuditEntry) => say(whoOf(entry))
  const record = (entry: AuditEntry) => {
    const day = /^\d{4}-\d{2}-\d{2}$/.test(entry.recordName ?? '') ? formatDate(`${entry.recordName}T12:00:00Z`, { locale }) : null
    const label = day ?? entry.recordName ?? recordLabel(entry)
    return `${type(entry.recordType)} ${label ?? (entry.recordId ? shortId(entry.recordId) : '')}`.trim()
  }
  return { t, say, did, knows, type, field, value, who, record }
}

function Audit({ model, actions }: { model: AuditViewModel; actions?: AuditActions }) {
  const words = useWords()
  const { t } = words
  const ta = useT('admin')
  const locale = useLocale()
  const filters = model.filters
  const items = model.entries.items
  const shown = items ? findOnPage(items, model.find, (entry) => `${words.who(entry)} ${words.did(entry)} ${words.record(entry)} ${entry.reason ?? ''}`) : []

  // S switches Story and Table, / goes to the find field (00 §3.17), when no field or dialog has the focus.
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.metaKey || event.ctrlKey || event.altKey || model.open) return
      const target = event.target as HTMLElement | null
      if (target && (target.closest('input, textarea, select, [contenteditable="true"], [role="dialog"]') || target.isContentEditable)) return
      if (event.key === '/') {
        event.preventDefault()
        document.getElementById(FIND_ID)?.focus()
      } else if (event.key === 's' || event.key === 'S') {
        event.preventDefault()
        actions?.onMode?.(model.mode === 'story' ? 'table' : 'story')
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  })

  if (!model.canRead) {
    return (
      <div className="fw-adm">
        <Card padded>
          <EmptyState icon={<FileClock size={24} aria-hidden />} title={ta('record.forbiddenTitle')} description={t('audit.noAccess')} />
        </Card>
      </div>
    )
  }

  const find = (
    <Input
      id={FIND_ID}
      size="sm"
      fieldClassName="fw-adm-fill"
      type="search"
      leadingIcon={<Search size={14} aria-hidden />}
      aria-label={t('audit.find.label')}
      aria-keyshortcuts="/"
      placeholder={t('audit.find.placeholder')}
      value={model.find}
      onChange={(event) => actions?.onFind?.(event.target.value)}
    />
  )
  const bar = barOf(model, actions, words)
  return (
    <div className="fw-adm fw-adm-audit">
      <div className="fw-adm-head">
        <div className="fw-adm-head-text">
          <p className="fw-adm-intro">{t('audit.intro')}</p>
          <span className="fw-adm-asof" role="status">
            {model.asOf ? <time dateTime={model.asOf}>{ta('list.updated', { time: formatTime(model.asOf, { locale }) })}</time> : ta('list.notYet')}
          </span>
        </div>
        {/* B-W2b-413: the export is the table's Export ▾ (this view's filters as CSV or Excel): the Story opens the table. */}
        {model.mode === 'story' && (
          <div className="fw-adm-actions">
            <Button size="sm" title={t('audit.exportInTable')} onClick={() => actions?.onMode?.('table')}>
              {t('audit.export')}
            </Button>
          </div>
        )}
      </div>

      <MetricStrip
        metrics={TILES.map((tile) => ({
          label: t(`audit.tile.${tile}`),
          value: model.counts ? String(model.counts[tile]) : '—',
          hint: t(`audit.tileHint.${tile}`),
          active: filters.view === tile,
          onClick: () => actions?.onFilters?.({ ...filters, view: filters.view === tile ? null : tile }),
        }))}
      />
      {!asksDays(filters.f) && <p className="fw-adm-hint">{t('audit.tilesWindow')}</p>}
      <ListFilterBar filter={bar} />

      {model.mode === 'table' ? (
        <>
          {(filters.view || filters.recordId) && <Showing model={model} />}
          {model.hiddenGrains.length > 0 && <p className="fw-adm-hint">{t('audit.hidden', { grains: model.hiddenGrains.map((grain) => ta(`grains.short.${grain}`)).join(', ') })}</p>}
          <Table model={model} entries={shown} actions={actions} find={find} bar={bar} tools={<><ModeSwitch model={model} actions={actions} /><Tools model={model} actions={actions} /></>} />
        </>
      ) : (
        <>
          <div className="fw-adm-toolbar fw-adm-audit-toolbar">
            <ModeSwitch model={model} actions={actions} />
            <span className="fw-adm-toolbar-search">{find}</span>
            <Tools model={model} actions={actions} />
          </div>
          {(filters.view || filters.recordId) && <Showing model={model} />}
          {model.hiddenGrains.length > 0 && <p className="fw-adm-hint">{t('audit.hidden', { grains: model.hiddenGrains.map((grain) => ta(`grains.short.${grain}`)).join(', ') })}</p>}
          {model.entries.problem || items === null ? (
            <States problem={model.entries.problem} onRetry={actions?.onRetry} />
          ) : items.length === 0 ? (
            <Card padded>
              {filters.f ? <NoRowsWithFilters filter={bar} /> : <NothingYet model={model} actions={actions} />}
            </Card>
          ) : shown.length === 0 ? (
            <Card padded>
              <NoMatch actions={actions} />
            </Card>
          ) : (
            <Story model={model} entries={shown} total={items.length} />
          )}
          {items && items.length > 0 && (model.nextBefore || model.older?.problem) && (
            <div className="fw-adm-audit-older">
              {model.older?.problem && <Banner tone="danger" title={ta(model.older.problem)} />}
              <Button size="sm" onClick={() => actions?.onOlder?.()} heldReason={model.older?.loading ? t('audit.held.loading') : null}>
                {model.older?.loading && <Spinner size={14} />} {t('audit.older')}
              </Button>
            </div>
          )}
        </>
      )}
      {items && items.length > 0 && !model.nextBefore && !model.older?.problem && <p className="fw-adm-hint">{t('audit.end')}</p>}
      {model.reads && <WhoLookedCard model={model.reads} actions={actions?.reads} />}

      <EntryModal model={model} entries={shown} actions={actions} />
    </div>
  )
}

/** Story or Table (S switches them). */
function ModeSwitch({ model, actions }: { model: AuditViewModel; actions?: AuditActions }) {
  const { t } = useWords()
  return (
    <SegmentedControl
      ariaLabel={t('audit.mode.label')}
      size="sm"
      value={model.mode}
      onChange={(value) => actions?.onMode?.(value as AuditMode)}
      options={[
        { value: 'story', label: t('audit.mode.story') },
        { value: 'table', label: t('audit.mode.table') },
      ]}
    />
  )
}

/** The filter bar (N33), above the Story and the Table alike. The people, the companies and the sites are those the page may name (`users.view`, `companies.view`). */
function barOf(model: AuditViewModel, actions: AuditActions | undefined, words: { t: (key: string) => string; type: (recordType: string) => string }): ListFilter {
  const { t, type } = words
  const { f } = model.filters
  const rows = model.entries.items ?? []
  const types = [...new Set([...RECORD_TYPES, ...rows.map((entry) => entry.recordType), ...valuesIn(AUDIT_FILTERS, f, 'recordType')])]
  const sites = model.companies.flatMap((company) => company.sites.map((site) => ({ value: site.id, label: model.companies.length > 1 ? `${company.name} › ${site.name}` : site.name })))
  return listFilter(AUDIT_FILTERS, {
    term: f,
    onTerm: (next) => actions?.onBar?.(next),
    words: { surface: (value) => t(`audit.surface.${value}`), area: (value) => t(`audit.area.${value}`) },
    labels: { who: t('audit.filter.who'), surface: t('audit.filter.surface'), area: t('audit.filter.area') },
    own: {
      // Without the right to see people a link's person is named as the rows name them.
      who: model.people ? model.people.map((person) => ({ value: person.id, label: person.name })) : rowChoices(rows, (entry) => (entry.actorName && entry.actorId ? { value: entry.actorId, label: entry.actorName } : null)),
      recordType: types.map((value) => ({ value, label: type(value) })).sort((a, b) => a.label.localeCompare(b.label)),
      company: model.companies.map((company) => ({ value: company.id, label: company.name })),
      site: sites,
    },
    hide: [...(model.people ? [] : ['who']), ...(model.companies.length > 0 ? [] : ['company']), ...(sites.length > 0 ? [] : ['site'])],
    drawn: true,
  })
}

/** An address typed (matched through the sessions signed in from it: B-W2b-413), and the way out of a saved view, a record's history or an address. */
function Tools({ model, actions }: { model: AuditViewModel; actions?: AuditActions }) {
  const ta = useT('admin')
  return (
    <>
      <IpField value={model.filters.ip} onApply={(ip) => actions?.onFilters?.({ ...model.filters, ip })} />
      {narrowed(model.filters) && (
        <Button size="sm" variant="quiet" onClick={() => actions?.onFilters?.(NO_FILTERS)}>
          {ta('list.clearFilters')}
        </Button>
      )}
    </>
  )
}

/** What the list is narrowed to beyond the filters: a saved view, one record's history. */
function Showing({ model }: { model: AuditViewModel }) {
  const words = useWords()
  const { t } = words
  const filters = model.filters
  return (
    <span className="fw-adm-tags">
      {filters.view && <Tag tone="info">{t('audit.showing.view', { view: t(`audit.tile.${filters.view}`) })}</Tag>}
      {filters.recordId && <Tag tone="info">{t('audit.showing.record', { record: `${filters.recordType ? words.type(filters.recordType) : ''} ${model.recordWords ?? shortId(filters.recordId)}`.trim() })}</Tag>}
    </span>
  )
}

function NothingYet({ model, actions }: { model: AuditViewModel; actions?: AuditActions }) {
  const { t } = useWords()
  const ta = useT('admin')
  const asked = narrowed(model.filters)
  return (
    <EmptyState
      icon={<FileClock size={24} aria-hidden />}
      title={asked ? t('audit.empty.filteredTitle') : t('audit.empty.title')}
      description={asked ? t('audit.empty.filteredBody') : t('audit.empty.body')}
      action={
        asked ? (
          <Button size="sm" onClick={() => actions?.onFilters?.(NO_FILTERS)}>
            {ta('list.clearFilters')}
          </Button>
        ) : undefined
      }
    />
  )
}

function NoMatch({ actions }: { actions?: AuditActions }) {
  const { t } = useWords()
  const ta = useT('admin')
  return (
    <EmptyState
      title={ta('list.noMatch')}
      description={t('audit.find.none')}
      action={
        <Button size="sm" onClick={() => actions?.onFind?.('')}>
          {ta('list.clearSearch')}
        </Button>
      }
    />
  )
}

function States({ problem, onRetry }: { problem?: string | null; onRetry?: () => void }) {
  const ta = useT('admin')
  if (problem) {
    return (
      <Card padded>
        <EmptyState
          title={ta('list.failedTitle')}
          description={ta(problem)}
          action={
            <Button size="sm" onClick={() => onRetry?.()}>
              {ta('common.retry')}
            </Button>
          }
        />
      </Card>
    )
  }
  return (
    <Card padded aria-busy="true">
      <p className="fw-adm-loading" role="status">
        <Spinner size={14} /> {ta('list.loading')}
      </p>
    </Card>
  )
}

/** "Which time is this?" (design popover `time`). */
function TimeHelp() {
  const { t } = useWords()
  return (
    <DetailPopover trigger={<span className="fw-adm-audit-timehelp">{t('audit.time.which')}</span>} triggerLabel={t('audit.time.which')} label={t('audit.time.title')} hoverDelay={0}>
      <div className="fw-adm-audit-popover">
        <p>{t('audit.time.server')}</p>
        <p>{t('audit.time.floor')}</p>
      </div>
    </DetailPopover>
  )
}

function Story({ model, entries, total }: { model: AuditViewModel; entries: readonly AuditEntry[]; total: number }) {
  const words = useWords()
  const { t } = words
  const locale = useLocale()
  const days: Array<{ day: string; entries: AuditEntry[] }> = []
  for (const entry of entries) {
    const day = formatDate(entry.at, { locale })
    const last = days[days.length - 1]
    if (last && last.day === day) last.entries.push(entry)
    else days.push({ day, entries: [entry] })
  }
  return (
    <Card className="fw-adm-tablecard">
      <div className="fw-adm-audit-countline">
        <p className="fw-adm-count" role="status">
          {t('audit.count', { shown: entries.length, total })}
        </p>
        <TimeHelp />
      </div>
      <div className="fw-adm-audit-story">
        {days.map((group) => (
          <section key={group.day} aria-label={group.day}>
            <h3 className="fw-adm-audit-day">{group.day}</h3>
            <ol className="fw-adm-audit-lines">
              {group.entries.map((entry) => {
                const href = recordHref(model.prefix, entry)
                return (
                  <li key={entry.id} className="fw-adm-audit-line">
                    <span className="fw-adm-audit-sentence">
                      <Link className="fw-adm-name" href={entryHref(model.prefix, model, entry.id)}>
                        {words.who(entry)} {words.did(entry)}
                      </Link>{' '}
                      {href ? (
                        <Link className="fw-adm-audit-record" href={href}>
                          {words.record(entry)}
                        </Link>
                      ) : (
                        <span className="fw-adm-audit-record">{words.record(entry)}</span>
                      )}
                    </span>
                    <span className="fw-adm-audit-meta">
                      <Time entry={entry} /> · {t(`audit.surface.${entry.audience}`)}
                      {entry.reason && (
                        <>
                          {' · '}
                          {t('audit.why', { reason: entry.reason })}
                        </>
                      )}
                    </span>
                  </li>
                )
              })}
            </ol>
          </section>
        ))}
      </div>
    </Card>
  )
}

/** The server's time in the viewer's zone; the device's too when the floor recorded a different one (PLT-084). */
function Time({ entry, full = false }: { entry: AuditEntry; full?: boolean }) {
  const { t } = useWords()
  const locale = useLocale()
  const text = (value: string) => (full ? formatDateTime(value, { locale }) : formatTime(value, { locale }))
  return (
    <>
      <time dateTime={entry.at}>{text(entry.at)}</time>
      {deviceTimeDiffers(entry) && entry.deviceTime && <span className="fw-adm-audit-device"> {t('audit.deviceTime', { time: text(entry.deviceTime) })}</span>}
    </>
  )
}

/** What changed, in a cell of two lines: the first field from → to, then the next one or how many more. */
export function ChangedCell({ entry }: { entry: AuditEntry }) {
  const words = useWords()
  const rows = changedRows(entry.before, entry.after)
  if (rows.length === 0) return <span className="fw-adm-hint">{words.t('audit.change.none')}</span>
  const line = (row: (typeof rows)[number]) => words.t('audit.change.row', { field: words.field(row.field), from: words.value(row.field, row.from), to: words.value(row.field, row.to) })
  return (
    <span className="fw-adm-two">
      <span className="fw-adm-audit-change" title={line(rows[0]!)}>
        {line(rows[0]!)}
      </span>
      {rows.length === 2 ? (
        <span className="fw-adm-audit-change" title={line(rows[1]!)}>
          {line(rows[1]!)}
        </span>
      ) : rows.length > 2 ? (
        <span className="fw-adm-hint">{words.t('audit.change.more', { count: rows.length - 1 })}</span>
      ) : null}
    </span>
  )
}

/** When (a link that opens the entry; the tablet's own time under it when it differs) and, for a screen reader, what. */
export function TimeCell({ model, entry }: { model: Pick<AuditViewModel, 'prefix' | 'filters' | 'mode'>; entry: AuditEntry }) {
  const words = useWords()
  const locale = useLocale()
  const when = formatDateTime(entry.at, { locale })
  return (
    <IdentityCell
      noImage
      href={entryHref(model.prefix, model, entry.id)}
      title={
        <>
          {when}
          <span className="fw-adm-sr"> — {words.t('audit.openEntry', { what: `${words.who(entry)} ${words.did(entry)}` })}</span>
        </>
      }
      titleAttr={when}
      sub={deviceTimeDiffers(entry) && entry.deviceTime ? <span className="fw-adm-ellipsis" title={words.t('audit.deviceTime', { time: formatDateTime(entry.deviceTime, { locale }) })}>{words.t('audit.deviceTime', { time: formatDateTime(entry.deviceTime, { locale }) })}</span> : undefined}
    />
  )
}

/** The action in words; one this page has no words for says "changed" with its code under it. */
export function ActionCell({ entry }: { entry: AuditEntry }) {
  const words = useWords()
  if (words.knows(entry)) return <>{words.did(entry)}</>
  return (
    <span className="fw-adm-two">
      <span>{words.did(entry)}</span>
      <code className="fw-adm-code">{entry.action}</code>
    </span>
  )
}

/** The Table's columns (one entry per row, newest first). */
export function useAuditColumns(model: Pick<AuditViewModel, 'prefix' | 'filters' | 'mode' | 'companies'>): ColDef<AuditEntry>[] {
  const words = useWords()
  const { t } = words
  const { prefix, filters, mode, companies } = model
  // The page reads the filters from the address on each render: their content, not their identity, is the dependency.
  const filtersKey = JSON.stringify(filters)
  return useMemo<ColDef<AuditEntry>[]>(() => {
    const at = { prefix, filters, mode }
    return [
      { colId: 'time', headerName: t('audit.col.time'), flex: 1.2, minWidth: 160, cellRenderer: ({ data }: ICellRendererParams<AuditEntry>) => (data ? <TimeCell model={at} entry={data} /> : null) },
      { colId: 'who', headerName: t('audit.col.who'), flex: 1.2, minWidth: 140, valueGetter: ({ data }) => (data ? words.who(data) : ''), tooltipValueGetter: ({ value }) => value as string },
      { colId: 'where', headerName: t('audit.col.where'), flex: 1.2, minWidth: 140, valueGetter: ({ data }) => (data ? (whereOf(data, companies) ?? '—') : ''), tooltipValueGetter: ({ value }) => value as string },
      { colId: 'surface', headerName: t('audit.col.surface'), flex: 0.7, minWidth: 90, valueGetter: ({ data }) => (data ? t(`audit.surface.${data.audience}`) : '') },
      { colId: 'action', headerName: t('audit.col.action'), flex: 1.3, minWidth: 150, cellRenderer: ({ data }: ICellRendererParams<AuditEntry>) => (data ? <ActionCell entry={data} /> : null) },
      {
        colId: 'record',
        headerName: t('audit.col.record'),
        flex: 1.3,
        minWidth: 160,
        cellRenderer: ({ data }: ICellRendererParams<AuditEntry>) => {
          if (!data) return null
          const href = recordHref(prefix, data)
          return href ? (
            <Link className="fw-adm-name" href={href}>
              {words.record(data)}
            </Link>
          ) : (
            words.record(data)
          )
        },
      },
      { colId: 'changed', headerName: t('audit.col.changed'), flex: 1.8, minWidth: 220, cellRenderer: ({ data }: ICellRendererParams<AuditEntry>) => (data ? <ChangedCell entry={data} /> : null) },
      { colId: 'why', headerName: t('audit.col.why'), flex: 1, minWidth: 120, valueGetter: ({ data }) => (data ? (data.reason ?? '—') : ''), tooltipValueGetter: ({ value }) => value as string },
    ]
    // `words` reads `t`; it is rebuilt with it. `filters` changes with `filtersKey`.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [t, prefix, filtersKey, mode, companies])
}

/** The Table: the Office's read-only list frame (search = the find field, tools = Story / Table and the filters). */
function Table({ model, entries, actions, find, tools, bar }: { model: AuditViewModel; entries: readonly AuditEntry[]; actions?: AuditActions; find: ReactNode; tools: ReactNode; bar: ListFilter }) {
  const words = useWords()
  const { t } = words
  const ta = useT('admin')
  const columns = useAuditColumns(model)
  const own: ListKey[] = [{ keys: ['s'], does: t('audit.keys.mode') }]
  const { onHelp, help } = useKeysHelp(own, false)
  const items = model.entries.items
  const state: ReactNode = model.entries.problem ? (
    <FrameState problem={model.entries.problem} onRetry={actions?.onRetry} />
  ) : items && items.length === 0 ? (
    model.filters.f ? undefined /* N33: the frame says it */ : <NothingYet model={model} actions={actions} />
  ) : items && entries.length === 0 ? (
    <NoMatch actions={actions} />
  ) : undefined
  const older = items && items.length > 0 && (model.nextBefore || model.older?.problem)
  return (
    <>
      <ListFrame<AuditEntry>
        label={t('audit.tableLabel')}
        rows={model.entries.problem ? [] : items === null ? null : entries}
        rowId={(entry) => entry.id}
        columns={columns}
        count={items ? t('audit.count', { shown: entries.length, total: items.length }) : '—'}
        search={find}
        tools={tools}
        filter={bar}
        right={<TimeHelp />}
        more={older ? { label: t('audit.older'), onMore: () => actions?.onOlder?.(), held: model.older?.loading ? t('audit.held.loading') : null } : null}
        keys={own}
        onHelp={onHelp}
        onOpen={(entry) => actions?.onOpen?.(entry.id)}
        state={state}
      />
      {model.older?.problem && <Banner tone="danger" title={ta(model.older.problem)} />}
      {help}
    </>
  )
}

function EntryModal({ model, entries, actions }: { model: AuditViewModel; entries: readonly AuditEntry[]; actions?: AuditActions }) {
  const words = useWords()
  const { t } = words
  const locale = useLocale()
  const open = model.open
  const entry = open?.entry ?? null
  const href = entry ? recordHref(model.prefix, entry) : null
  const ids = entries.map((item) => item.id)
  return (
    <DetailModal
      open={!!open}
      onClose={() => actions?.onOpen?.(null)}
      title={entry ? `${words.who(entry)} ${words.did(entry)}` : t('audit.entry.title')}
      subtitle={entry ? `${words.record(entry)} · ${formatDateTime(entry.at, { locale })}` : undefined}
      meta={
        entry ? (
          <>
            <Tag>{t(`audit.surface.${entry.audience}`)}</Tag>
            <Tag>{words.type(entry.recordType)}</Tag>
          </>
        ) : undefined
      }
      actions={
        entry ? (
          <>
            <Button size="sm" asChild>
              <Link href={withQuery(`${model.prefix}/admin/audit`, paramsOf(recordHistoryFilters(entry), model.mode))}>{t('audit.entry.history')}</Link>
            </Button>
            {href ? (
              <Button size="sm" variant="primary" asChild>
                <Link href={href}>{t('audit.entry.openRecord')}</Link>
              </Button>
            ) : (
              <Button size="sm" variant="primary" heldReason={t('audit.held.noPage', { type: words.type(entry.recordType) })}>
                {t('audit.entry.openRecord')}
              </Button>
            )}
          </>
        ) : undefined
      }
      nav={open && entry && ids.includes(open.id) ? { ids, current: open.id, onGo: (id) => actions?.onOpen?.(id), noun: t('audit.entry.noun') } : undefined}
    >
      {!open ? null : !entry ? (
        <Banner tone="info" title={t('audit.entry.notShownTitle')}>
          {t('audit.entry.notShownBody')}
        </Banner>
      ) : (
        <EntryDetail model={model} entry={entry} />
      )}
    </DetailModal>
  )
}

/**
 * The body of an open entry (exported for the tests: the DetailModal draws its body only in the browser): every field
 * before → after, why, how and where (with both times), and the other rows the same request wrote.
 */
export function EntryDetail({ model, entry }: { model: AuditViewModel; entry: AuditEntry }) {
  const words = useWords()
  const { t } = words
  const ta = useT('admin')
  const locale = useLocale()
  const open = model.open
  const siblings = open?.siblings.items?.filter((item) => item.id !== entry.id) ?? null
  return (
    <div className="fw-adm-modal-body fw-adm-audit-entry">
      <section aria-labelledby="fw-adm-audit-changes">
        <h3 id="fw-adm-audit-changes" className="fw-adm-audit-heading">
          {t('audit.entry.changes')}
        </h3>
        <ChangeTable entry={entry} />
        {model.hiddenGrains.length > 0 && <p className="fw-adm-hint">{t('audit.hidden', { grains: model.hiddenGrains.map((grain) => ta(`grains.short.${grain}`)).join(', ') })}</p>}
      </section>
      <section aria-labelledby="fw-adm-audit-why">
        <h3 id="fw-adm-audit-why" className="fw-adm-audit-heading">
          {t('audit.entry.why')}
        </h3>
        <p>{entry.reason ?? t('audit.entry.noReason')}</p>
      </section>
      <section aria-labelledby="fw-adm-audit-context">
        <h3 id="fw-adm-audit-context" className="fw-adm-audit-heading">
          {t('audit.entry.context')} · <TimeHelp />
        </h3>
        <KeyValue
          columns={2}
          labelCase="sentence"
          items={[
            { label: t('audit.ctx.who'), value: words.who(entry) },
            { label: t('audit.ctx.where'), value: whereOf(entry, model.companies) ?? '—' },
            { label: t('audit.ctx.serverTime'), value: formatDateTime(entry.at, { locale }), hint: t('audit.ctx.utc', { time: entry.at }) },
            { label: t('audit.ctx.deviceTime'), value: entry.deviceTime ? formatDateTime(entry.deviceTime, { locale }) : '—', hint: entry.deviceTime ? t('audit.ctx.utc', { time: entry.deviceTime }) : undefined },
            { label: t('audit.ctx.device'), value: entry.deviceName ?? '—' },
            { label: t('audit.ctx.surface'), value: t(`audit.surface.${entry.audience}`) },
            { label: t('audit.ctx.action'), value: <code className="fw-adm-code">{entry.action}</code> },
            { label: t('audit.ctx.record'), value: <code className="fw-adm-code">{`${entry.recordType} ${entry.recordId ?? '—'}`}</code> },
            { label: t('audit.ctx.request'), value: <code className="fw-adm-code">{entry.requestId}</code> },
            { label: t('audit.ctx.key'), value: entry.idempotencyKey ? <code className="fw-adm-code">{entry.idempotencyKey}</code> : '—', hint: t('audit.ctx.keyHint') },
          ]}
        />
        {/* B-W2b-413 ("IP in the table"): the country of the session it was written in, never the address. */}
        <p className="fw-adm-hint">{open?.country === undefined ? ta('list.loading') : open.country ? t('audit.ctx.ipCountry', { country: countryName(open.country, locale) }) : t('audit.ctx.ip')}</p>
      </section>
      <section aria-labelledby="fw-adm-audit-same">
        <h3 id="fw-adm-audit-same" className="fw-adm-audit-heading">
          {t('audit.entry.same')}
        </h3>
        {open?.siblings.problem ? (
          <Banner tone="danger" title={ta(open.siblings.problem)} />
        ) : siblings === null ? (
          <p className="fw-adm-loading" role="status">
            <Spinner size={14} /> {ta('list.loading')}
          </p>
        ) : siblings.length === 0 ? (
          <p className="fw-adm-hint">{t('audit.entry.sameNone')}</p>
        ) : (
          <ul className="fw-adm-audit-lines">
            {siblings.map((item) => (
              <li key={item.id} className="fw-adm-audit-line">
                <Link className="fw-adm-name" href={entryHref(model.prefix, model, item.id)}>
                  {words.did(item)} {words.record(item)}
                </Link>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  )
}

function ChangeTable({ entry }: { entry: AuditEntry }) {
  const words = useWords()
  const { t } = words
  const rows = changeRows(entry.before, entry.after)
  if (rows.length === 0) return <p className="fw-adm-hint">{t('audit.entry.noFields')}</p>
  return (
    <SummaryTable
      label={t('audit.entry.changesLabel')}
      columns={[t('audit.col.field'), t('audit.col.before'), t('audit.col.after')]}
      widths={['30%', '35%', '35%']}
      align={['left', 'left', 'left']}
      density="roomy"
      stackOnPhone
      rows={rows.map((row) => ({
        id: row.field,
        cells: [
          <span key="field" className="fw-adm-cell-row">
            {words.field(row.field)}
            {row.changed && <Tag tone="info">{t('audit.entry.changed')}</Tag>}
          </span>,
          <span key="from" className="fw-adm-audit-value">
            {words.value(row.field, row.from)}
          </span>,
          <span key="to" className="fw-adm-audit-value">
            {words.value(row.field, row.to)}
          </span>,
        ],
      }))}
    />
  )
}
