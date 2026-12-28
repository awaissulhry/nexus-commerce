'use client'

/**
 * Plan › Events (board R13).
 *
 *   Banner   the nearest last day to PO with SKUs still to order (the same banner as on Suggestions) + "Open the N SKUs"
 *            → Suggestions filtered to the event (`?event=`)
 *   List     Event (name + where it came from) · Dates · Where · Lift · Last day to PO (+ tag: passed, Tomorrow, 4 d
 *            left, 23 d) · SKUs lifted ("42 SKUs" → Suggestions filtered) · Action: Edit (CUSTOM events) or
 *            "Open in Pricing" (an event with sale prices; one from an ads rule or the event list says so: read only here)
 *            toolbar = count · search · Source · Channel · Clear | Views (Next 12 months / Every event) · Export CSV
 *   Form     EventModal; PATCH / DELETE carry the event's updatedAt → a 409 is the one banner with the server's sentence
 *
 * SKUs lifted and "still need a PO" come from the upcoming read (next 90 days); an event further out shows "—" there.
 */
import { useCallback, useMemo, useState } from 'react'
import { useSearchParams } from 'next/navigation'
import { CalendarDays, Pencil, Search } from 'lucide-react'
import { Banner, EmptyState, Modal, useToast } from '@/design-system/components'
import { GridCard, csvFileName, downloadCsv } from '@/design-system/grid'
import { DataGrid, type Column } from '@/design-system/grid/datagrid'
import { FilterBar, GridToolbar } from '@/design-system/patterns'
import { Button, Input, Pill, Select, Skeleton } from '@/design-system/primitives'
import { getBackendUrl } from '@/lib/backend-url'
import { commandConflictMessage, commandKeyFor, sendCommand } from '@/lib/command-key'
import type { UsePolledListResult } from '@/lib/sync/use-polled-list'
import Link from '@/lib/workspaces/Link'
import { useRouter } from '@/lib/workspaces/navigation'
import { ConflictBanner, RefreshFailedBanner } from '../../_ui/AreaStates'
import { ReadError } from '../../_ui/ReadError'
import { EventModal } from './EventModal'
import { PlanFooter } from './PlanFooter'
import { PLAN_API, PLAN_PATH, type PlanContext } from './PlanClient'
import {
  CHANNELS, EVENT_VIEW_WORDS, PRICING_HREF, READ_ONLY_WORDS, SOURCE_WORDS, deadlineWords, eventBanner, eventBody, eventDates, eventsCsv,
  filterEvents, liftWords, readOnly, sourceWords, suggestionsForEvent, whereWords,
  type EventForm, type EventRow, type EventSource, type EventView, type RetailEvent, type UpcomingEvent,
} from './eventsModel'
import { answerError, conflictOf, plural, readFailedWords } from './planWords'
import s from './plan.module.css'

const PAGE_SIZE = 50

export interface EventsTabProps {
  ctx: PlanContext
  read: UsePolledListResult<{ events: RetailEvent[] }>
  upcoming: UsePolledListResult<{ events: UpcomingEvent[] }>
  rows: EventRow[] | null
  view: EventView
  today: string
}

export function EventsTab({ ctx, read, upcoming, rows, view, today }: EventsTabProps) {
  const { toast } = useToast()
  const router = useRouter()
  const params = useSearchParams()
  const [q, setQ] = useState('')
  const [sources, setSources] = useState<EventSource[]>([])
  const [channels, setChannels] = useState<string[]>([])
  const [offset, setOffset] = useState(0)
  const [pageSize, setPageSize] = useState(PAGE_SIZE)
  const [editing, setEditing] = useState<RetailEvent | 'new' | null>(null)
  const [deleting, setDeleting] = useState<RetailEvent | null>(null)
  const [saving, setSaving] = useState(false)
  const [formError, setFormError] = useState<string | null>(null)
  const [conflict, setConflict] = useState<string | null>(null)

  const shown = useMemo(() => (rows ? filterEvents(rows, { q, sources, channels, view, today }) : []), [rows, q, sources, channels, view, today])
  const page = shown.slice(offset, offset + pageSize)
  const filtered = !!(q.trim() || sources.length || channels.length)
  const banner = eventBanner(upcoming.data?.events ?? [])
  const refresh = useCallback(() => { read.refetch(); upcoming.refetch() }, [read, upcoming])
  const clear = () => { setQ(''); setSources([]); setChannels([]); setOffset(0) }

  const setView = (v: EventView) => {
    const next = new URLSearchParams(params?.toString() ?? '')
    next.set('tab', 'events')
    if (v === 'all') next.set('view', 'all')
    else next.delete('view')
    router.replace(`${PLAN_PATH}?${next}`, { scroll: false })
    setOffset(0)
  }

  // ── Writes (CUSTOM events only; one Idempotency-Key per press) ──
  const save = useCallback(async (form: EventForm) => {
    if (!ctx.canRun || saving) return
    const original = editing && editing !== 'new' ? editing : null
    setSaving(true)
    setFormError(null)
    try {
      const res = await sendCommand<{ id?: string; name?: string; error?: string }>(
        commandKeyFor(original ? `repl-event-update:${original.id}` : 'repl-event-create'),
        `${getBackendUrl()}${PLAN_API}/events${original ? `/${encodeURIComponent(original.id)}` : ''}`,
        { method: original ? 'PATCH' : 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(eventBody(form, original ?? undefined)) },
      )
      if (res.conflict) { setFormError(commandConflictMessage(res.conflict, 'save')); return }
      const c = conflictOf(res.response.status, res.body)
      if (c) { setEditing(null); setConflict(c.sentence); return }
      if (!res.response.ok) { setFormError(answerError(res.body, res.response.status)); return }
      setEditing(null)
      toast(`${form.name.trim()} saved. Suggestions pick it up at the next 04:30 run.`, 'success')
      refresh()
    } catch {
      setFormError('Not sure if it was saved: Nexus did not answer. Press Save event again: the same request never runs twice.')
    } finally {
      setSaving(false)
    }
  }, [ctx.canRun, saving, editing, toast, refresh])

  const remove = useCallback(async (ev: RetailEvent) => {
    setDeleting(null)
    setEditing(null)
    try {
      const res = await sendCommand<{ error?: string }>(
        commandKeyFor(`repl-event-delete:${ev.id}`),
        `${getBackendUrl()}${PLAN_API}/events/${encodeURIComponent(ev.id)}?expectedUpdatedAt=${encodeURIComponent(ev.updatedAt)}`,
        { method: 'DELETE' },
      )
      if (res.conflict) { toast(commandConflictMessage(res.conflict, 'delete'), 'danger'); return }
      const c = conflictOf(res.response.status, res.body)
      if (c) { setConflict(c.sentence); return }
      if (!res.response.ok) { toast(`${ev.name} was not deleted: ${answerError(res.body, res.response.status)}`, 'danger'); return }
      toast(`${ev.name} deleted. Suggestions drop its lift at the next 04:30 run.`, 'success')
      refresh()
    } catch {
      toast(`Not sure if ${ev.name} was deleted: Nexus did not answer. Press again: the same request never runs twice.`, 'danger')
    }
  }, [toast, refresh])

  const columns: Column<EventRow>[] = [
    {
      key: 'event', label: 'Event', render: e => (
        <span className={s.cellStack}>
          <strong>{e.name}</strong>
          <span className={s.cellSub}>{sourceWords(e)}</span>
        </span>
      ),
    },
    { key: 'dates', label: 'Dates', width: 170, render: e => eventDates(e, today) },
    { key: 'where', label: 'Where', width: 180, render: e => whereWords(e) },
    { key: 'lift', label: 'Lift', width: 90, numeric: true, render: e => liftWords(e.expectedLift) },
    {
      key: 'deadline', label: 'Last day to PO', width: 240, render: e => {
        const d = deadlineWords(e, today)
        return (
          <span className={s.cellStack}>
            <span>{d.day ?? '—'}</span>
            {d.tag && <Pill tone={d.tone} dot>{d.tag}</Pill>}
          </span>
        )
      },
    },
    {
      key: 'skus', label: 'SKUs lifted', width: 150, render: e => (e.skuCount == null
        ? <span className={s.cellSub} title="Counted for events in the next 90 days">—</span>
        : (
          <span className={s.cellStack}>
            <Link href={suggestionsForEvent(e.id)}>{plural(e.skuCount, 'SKU', 'SKUs')}</Link>
            {!!e.needPoCount && <span className={s.cellSub}>{e.needPoCount} still need a PO</span>}
          </span>
        )),
    },
    {
      // Only an event with sale prices has a page that changes it: the others say why instead of a link that leads nowhere.
      key: 'action', label: 'Action', width: 150, render: e => (e.readOnlyReason && e.readOnlyReason !== 'PRICING' ? <span className={s.cellSub} title={READ_ONLY_WORDS[e.readOnlyReason]}>{e.readOnlyReason === 'CALENDAR' ? 'From the event list' : 'From an ads rule'}</span> : readOnly(e)
        ? <Button size="sm" variant="link" touch={ctx.narrow} asChild><Link href={PRICING_HREF} title={e.readOnlyReason ? READ_ONLY_WORDS[e.readOnlyReason] : undefined}>Open in Pricing</Link></Button>
        : <Button size="sm" touch={ctx.narrow} heldReason={ctx.heldReason} onClick={() => { setFormError(null); setEditing(e) }}><Pencil size={13} aria-hidden /> Edit</Button>),
    },
  ]

  const readFailed = !rows && !!read.error
  const body = readFailed
    ? <ReadError thing="the events" error={readFailedWords(read.error)} shown={false} onRetry={refresh} reading={read.loading} />
    : !rows
      ? <div className={s.skeleton} aria-busy="true" aria-label="Reading the events">{[0, 1, 2, 3].map(i => <Skeleton key={i} height={28} />)}</div>
      : shown.length === 0
        ? (filtered
          ? <EmptyState title="No event matches" description="Clear a filter or the search to see more." action={<Button size="sm" onClick={clear}>Clear filters</Button>} />
          : (
            <EmptyState
              icon={<CalendarDays size={20} aria-hidden />}
              title={view === 'all' ? 'No event yet' : 'No event in the next 12 months'}
              description="An event lifts the suggestions of its SKUs from the last day to PO on."
              action={<Button variant="primary" heldReason={ctx.heldReason} onClick={() => setEditing('new')}>New event</Button>}
            />
          ))
        : <DataGrid<EventRow> ariaLabel="Events" size="md" columns={columns} rows={page} rowKey={e => e.id} />

  const head = {
    updatedAt: read.lastFetchedAt, failed: !!read.error, reading: read.loading, onRefresh: refresh,
    primary: { label: 'New event', onClick: () => { setFormError(null); setEditing('new') }, heldReason: ctx.heldReason },
  }

  return ctx.frame(head, (
    <>
      {rows && read.error && <RefreshFailedBanner thing="the events" error={readFailedWords(read.error)} at={read.lastFetchedAt} onRetry={refresh} reading={read.loading} />}
      {conflict && <ConflictBanner sentence={conflict} onReload={() => { setConflict(null); refresh() }} reading={read.loading} />}
      {!ctx.canRun && <Banner tone="info" title="You can look, not change">Your role can read events. Changes need the &quot;Run replenishment&quot; permission.</Banner>}
      {banner && (
        <Banner
          tone="warning"
          title={banner.title}
          action={<Button size="sm" touch={ctx.narrow} asChild><Link href={suggestionsForEvent(banner.id)}>Open the {banner.needPoCount} SKUs</Link></Button>}
        >
          {banner.text}
        </Banner>
      )}

      <GridCard
        toolbar={(
          <GridToolbar
            count={rows ? `${plural(shown.length, 'event', 'events')}${view === 'next-12' ? ' in the next 12 months' : ''}` : read.error ? 'Not read' : 'Reading…'}
            right={(
              <>
                <Select size="sm" aria-label="Views" value={view} onChange={e => setView(e.target.value as EventView)}>
                  {(Object.keys(EVENT_VIEW_WORDS) as EventView[]).map(v => <option key={v} value={v}>Views: {EVENT_VIEW_WORDS[v]}</option>)}
                </Select>
                <Button size="sm" heldReason={shown.length ? null : 'No rows to export'} onClick={() => downloadCsv(csvFileName('replenishment-events', { filtered }), eventsCsv(shown))}>Export CSV</Button>
              </>
            )}
          >
            <span className={s.toolbarSearch}>
              <Input size="sm" type="search" aria-label="Search an event" placeholder="Search an event" leadingIcon={<Search size={13} aria-hidden />} value={q} onChange={e => { setQ(e.target.value); setOffset(0) }} />
            </span>
            <FilterBar
              layout="chips"
              dimensions={[
                {
                  key: 'source', label: 'Source', kind: 'multiselect', allLabel: 'Every source', value: sources,
                  options: (Object.keys(SOURCE_WORDS) as EventSource[]).map(k => ({ value: k, label: SOURCE_WORDS[k] })),
                  onChange: next => { setSources(next as EventSource[]); setOffset(0) },
                },
                {
                  key: 'channel', label: 'Channel', kind: 'multiselect', allLabel: 'Every channel', value: channels,
                  options: CHANNELS.map(c => ({ value: c.value, label: c.label })),
                  onChange: next => { setChannels([...next]); setOffset(0) },
                },
              ]}
              onClear={filtered ? clear : undefined}
              activeCount={(q.trim() ? 1 : 0) + sources.length + channels.length}
            />
          </GridToolbar>
        )}
        footer={rows && shown.length > 0 ? (
          <PlanFooter offset={offset} pageSize={pageSize} total={shown.length} noun="events" note="an event moves a suggestion up one urgency step and shows its extra units" onPage={setOffset} onPageSize={n => { setPageSize(n); setOffset(0) }} />
        ) : undefined}
      >
        {body}
      </GridCard>

      {editing && (
        <EventModal
          event={editing === 'new' ? null : editing}
          heldReason={ctx.heldReason}
          busy={saving}
          error={formError}
          onClose={() => setEditing(null)}
          onSave={f => void save(f)}
          onDelete={e => { setEditing(null); setDeleting(e) }}
        />
      )}
      {deleting && (
        <Modal
          open
          size="sm"
          onClose={() => setDeleting(null)}
          title={`Delete "${deleting.name}"?`}
          subtitle="Suggestions drop its lift at the next 04:30 run. Nothing on a channel changes."
          footer={(
            <>
              <Button onClick={() => setDeleting(null)}>Keep it</Button>
              <Button variant="danger" heldReason={ctx.heldReason} onClick={() => void remove(deleting)}>Delete event</Button>
            </>
          )}
        />
      )}
    </>
  ))
}
