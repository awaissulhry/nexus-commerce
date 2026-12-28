'use client'

/**
 * Calendar: every real date of the business. On top what needs a person; then the kinds; then a month, 14 days or a list, with the
 * chosen day at the right. A date opens the page that owns it; a drag asks one question and has its Undo.
 */
import { useCallback, useEffect, useMemo, useState } from 'react'
import { useSearchParams } from 'next/navigation'
import { ChevronLeft, ChevronRight, Plus } from 'lucide-react'
import { Banner, EmptyState, Modal, useNarrow } from '@/design-system/components'
import { Button, FilterChip, SegmentedControl, Skeleton } from '@/design-system/primitives'
import { useAuth } from '@/lib/auth/AuthProvider'
import { useInvalidationChannel } from '@/lib/sync/invalidation-channel'
import Link from '@/lib/workspaces/Link'
import { AreaPage } from '../../../fulfillment/_area/AreaShell'
import { useAnswer } from '../../../insights/_lib/useAnswer'
import { useKeys } from '../../../insights/_parts/useKeys'
import { command, send } from '../../../pricing/_lib/api'
import { PlannedWindow } from '../../../pricing/_sales/PlannedWindow'
import { SaleWindow, type SaleStart } from '../../../pricing/_sales/SaleWindow'
import { typedNumber } from '../../../pricing/_lib/words'
import { useOffer, useProblem } from '../../../pricing/_shell/messages'
import type { CalendarAnswer, DayAnswer, Entry, Kind, MoveAnswer, Need } from '../_lib/answers'
import { addDays, dayWords, isDay, lastDay, monthName, monthOn, onDay, progress, spanWords, weekday, dayNo, weeksOf } from '../_lib/days'
import { AddForm, AddRow, DayPanel, EntryBody, type AddKind } from './DayPanel'
import { EditWindow, type Draft } from './EditWindow'
import { FourteenDays } from './FourteenDays'
import { KINDS, kindOf } from './kinds'
import { ListView } from './ListView'
import { MonthBoard } from './MonthBoard'
import { MoveWindow } from './MoveWindow'
import kinds from './kinds.module.css'
import p_ from './panel.module.css'
import s from './calendar.module.css'

type View = 'month' | '14' | 'list'
const LIST_DAYS = 44, NEEDS_SHOWN = 4
const EVENTS = '/fulfillment/replenishment/events'

export function CalendarPage() {
  const params = useSearchParams()
  const { status, has } = useAuth(), authed = status === 'authed'
  const narrow = useNarrow(), offer = useOffer(), problem = useProblem()
  const [tick, setTick] = useState(0)
  const refresh = useCallback(() => setTick((n) => n + 1), [])
  // Until the first answer: the day of this device. Then the day of the business.
  const [today, setToday] = useState(() => new Intl.DateTimeFormat('en-CA').format(new Date()))
  const [chosen, setView] = useState<View | null>(() => { const v = params?.get('view'); return v === '14' || v === 'list' || v === 'month' ? v : null })
  // A phone starts with the list; the 14 days need a wide screen.
  const view: View = narrow ? (chosen === 'month' ? 'month' : 'list') : chosen ?? 'month'
  const wanted = params?.get('day')
  const [day, setDay] = useState(() => (isDay(wanted) ? wanted : today))
  const [month, setMonth] = useState(() => { const m = params?.get('month'); return m && isDay(`${m}-01`) ? `${m}-01` : monthOn(isDay(wanted) ? wanted : today, 0) })
  const [first, setFirst] = useState(() => (isDay(wanted) ? wanted : today))
  const [on, setOn] = useState<Kind[] | null>(null)
  const [picked, setPicked] = useState<string | null>(() => params?.get('open') ?? null)
  const [adding, setAdding] = useState<'Reminder' | 'Note' | null>(() => (params?.get('new') === 'reminder' ? 'Reminder' : params?.get('new') === 'note' ? 'Note' : null))
  const [sheet, setSheet] = useState<'ADD' | Entry | null>(null)
  const [sale, setSale] = useState<SaleStart | null>(null)
  const [price, setPrice] = useState<string | null>(null)
  const [edit, setEdit] = useState<Draft | null>(null)
  const [editError, setEditError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [move, setMove] = useState<{ entry: Entry; days: number } | null>(null)
  const [allNeeds, setAllNeeds] = useState(false)
  /** What was just moved, written or taken away here: it shows before the server has read everything again. */
  const [mine, setMine] = useState<{ moved: Record<string, { from: string; until: string | null }>; added: Entry[]; gone: string[]; done: Record<string, boolean> }>({ moved: {}, added: [], gone: [], done: {} })

  const weeks = weeksOf(month)
  const [from, until] = view === 'month' ? [weeks[0], addDays(weeks[weeks.length - 1], 6)] : view === '14' ? [first, addDays(first, 13)] : [today, addDays(today, LIST_DAYS)]
  const read = useAnswer<CalendarAnswer>(authed ? `/calendar?${new URLSearchParams({ from, until })}` : null, tick)
  const daily = useAnswer<DayAnswer>(authed ? `/calendar/day?${new URLSearchParams({ day: view === 'list' ? today : day })}` : null, tick)
  const { data } = read
  useEffect(() => {
    if (!data) return
    setMine({ moved: {}, added: [], gone: [], done: {} })
    if (data.today !== today) { setToday(data.today); setDay((d) => (d === today ? data.today : d)); setFirst((d) => (d === today ? data.today : d)) }
  }, [data, today])
  useInvalidationChannel(['po.updated', 'po.received', 'inbound.updated', 'inbound.received', 'listing.updated', 'replenishment.suggestion_changed'], refresh)
  // The address says what is on the screen: it can be sent to somebody.
  useEffect(() => {
    const q = new URLSearchParams({ ...(chosen ? { view: chosen } : {}), ...(view === 'month' && month !== monthOn(today, 0) ? { month: month.slice(0, 7) } : {}), ...(day !== today ? { day } : {}) }).toString()
    window.history.replaceState(window.history.state, '', `${window.location.pathname}${q ? `?${q}` : ''}`)
  }, [chosen, view, month, day, today])

  const every = useMemo(() => [...(data?.entries ?? []), ...mine.added].filter((e) => !mine.gone.includes(e.id)).map((e) => ({ ...e, ...(mine.moved[e.id] ?? {}), ...(mine.done[e.id] === undefined || !e.own ? {} : { own: { ...e.own, done: mine.done[e.id] } }) })), [data?.entries, mine])
  const may = useMemo(() => KINDS.filter((k) => !data || data.kinds.includes(k.id)), [data])
  const shown = useMemo(() => on ?? may.map((k) => k.id), [on, may])
  const entries = useMemo(() => every.filter((e) => shown.includes(e.kind)), [every, shown])
  // The numbers on the chips are of the time on the screen, the same as the board shows.
  const inRange = (e: Entry) => (e.from <= until && lastDay(e) >= from) || (view !== 'month' && e.tone === 'late' && e.from < from && from === today)
  const count = (k: Kind) => every.filter((e) => e.kind === k && inRange(e)).length
  const broken = new Set(data?.failed.flatMap((f) => f.kinds) ?? [])

  // ── moving about ──
  const pickDay = (d: string) => { setDay(d); setAdding(null); if (view === 'month' && d.slice(0, 7) !== month.slice(0, 7)) setMonth(monthOn(d, 0)) }
  const pickEntry = (e: Entry, d: string) => { setPicked(e.id); setAdding(null); if (narrow) { setSheet(e); return } setDay(view === 'list' ? (e.from < today && lastDay(e) >= today ? today : e.tone === 'late' ? today : e.from) : d) }
  const go = (n: number) => { if (view === '14') setFirst((f) => addDays(f, n * 7)); else setMonth((m) => monthOn(m, n)) }
  const toToday = () => { setMonth(monthOn(today, 0)); setFirst(today); setDay(today) }

  // ── writing ──
  const held: Record<AddKind, string | null> = useMemo(() => {
    const no = (right: string, what: string) => (!authed || has(right) ? null : `You do not have the right to ${what}. Ask an owner.`)
    const price_ = no('pricing.edit', 'change prices'), notes = no('marketing.campaigns.manage', 'write in the Calendar')
    return { Sale: price_, 'Price change': price_, Event: no('replenishment.run', 'change events'), Reminder: notes, Note: notes }
  }, [authed, has])
  const ahead = (d: string) => (d > today ? d : addDays(today, 1))
  const add = (k: AddKind) => {
    if (k === 'Sale') setSale({ products: [], pick: true, firstDay: ahead(day), hint: seasonOf(entries, day) })
    else if (k === 'Price change') setPrice(ahead(day))
    else if (k === 'Event') setEdit({ id: null, kind: 'EVENT', title: '', from: day, until: '', words: '', lift: '1.2', prep: '30' })
    else setAdding(k)
    if (narrow && k !== 'Reminder' && k !== 'Note') setSheet(null)
  }
  const saveOwn = async (kind: 'Reminder' | 'Note', title: string) => {
    const on_ = day
    // It stands on its day at once.
    const draft: Entry = { id: 'own:new', kind: kind === 'Note' ? 'note' : 'reminder', from: on_, until: null, text: title, title, detail: '', owner: null, lock: 'It is being saved', tone: null, facts: [], source: null }
    setMine((m) => ({ ...m, added: [...m.added, draft] })); setAdding(null); setSheet(null)
    const answer = await command<{ id: string }>('POST', '/calendar/entries', { kind: kind.toUpperCase(), title, from: on_ })
    if (answer.data === null) { setMine((m) => ({ ...m, added: m.added.filter((e) => e !== draft) })); problem(`Not saved: ${answer.error}`); return }
    const { id } = answer.data
    setPicked(id)
    offer(`${kind} saved for ${dayWords(on_)}.`, async () => { const back = await send('POST', `/calendar/entries/${encodeURIComponent(id)}/remove`, {}); refresh(); return back.error })
    refresh()
  }
  const saveDraft = async (d: Draft) => {
    setBusy(true); setEditError(null)
    const until_ = d.until && d.until !== d.from ? d.until : null
    const event = { name: d.title.trim(), startDate: d.from, endDate: until_ ?? d.from, description: d.words.trim() || null, expectedLift: typedNumber(d.lift) ?? 1, prepLeadTimeDays: typedNumber(d.prep) ?? 0 }
    const own = { kind: d.kind, title: d.title.trim(), from: d.from, until: until_, words: d.words }
    const answer = d.kind === 'EVENT'
      ? d.id ? await command<{ id?: string }>('PATCH', `${EVENTS}/${d.id.slice(6)}`, { ...event, expectedUpdatedAt: d.updatedAt }) : await command<{ id?: string }>('POST', EVENTS, event)
      : d.id ? await send<{ id?: string }>('PATCH', `/calendar/entries/${encodeURIComponent(d.id)}`, own) : await command<{ id?: string }>('POST', '/calendar/entries', own)
    setBusy(false)
    // The window stays open with the words of what went wrong: nothing that was typed is lost.
    if (answer.data === null) { setEditError(answer.error); return }
    setEdit(null); setSheet(null); setDay(d.from); if (view === 'month') setMonth(monthOn(d.from, 0))
    offer(`“${d.title.trim()}” is saved.`)
    refresh()
  }
  const removeDraft = async (d: Draft) => {
    if (!d.id) return
    const id = d.id
    setEdit(null); setSheet(null); setMine((m) => ({ ...m, gone: [...m.gone, id] }))
    const event = d.kind === 'EVENT'
    const answer = event ? await command<object>('DELETE', `${EVENTS}/${id.slice(6)}${d.updatedAt ? `?expectedUpdatedAt=${encodeURIComponent(d.updatedAt)}` : ''}`) : await send<object>('POST', `/calendar/entries/${encodeURIComponent(id)}/remove`, {})
    if (answer.data === null) { setMine((m) => ({ ...m, gone: m.gone.filter((x) => x !== id) })); problem(`Not taken away: ${answer.error}`); return }
    offer(`“${start(d)}” is taken away.`, async () => {
      const back = event ? await command('POST', EVENTS, { name: d.title, startDate: d.from, endDate: d.until || d.from, description: d.words || null, expectedLift: typedNumber(d.lift) ?? 1, prepLeadTimeDays: typedNumber(d.prep) ?? 0 }) : await send('POST', `/calendar/entries/${encodeURIComponent(id)}/put-back`, {})
      refresh()
      return back.error
    })
    refresh()
  }
  const done = async (e: Entry) => {
    const next = !e.own?.done
    setMine((m) => ({ ...m, done: { ...m.done, [e.id]: next } })); if (sheet !== null) setSheet(null)
    const answer = await send<object>('PATCH', `/calendar/entries/${encodeURIComponent(e.id)}`, { done: next })
    if (answer.data === null) problem(answer.error)
    refresh()
  }
  const doMove = async (e: Entry, to: { from: string; until: string | null }) => {
    setMove(null); setSheet(null)
    setMine((m) => ({ ...m, moved: { ...m.moved, [e.id]: to } }))
    if (picked === e.id && !narrow) setDay(to.from)
    const answer = await send<MoveAnswer>('POST', '/calendar/move', { id: e.id, ...to, yes: true })
    if (answer.data === null) { setMine((m) => { const { [e.id]: _gone, ...moved } = m.moved; return { ...m, moved } }); problem(`Not moved: ${answer.error}`); return }
    const undo = answer.data.undo
    offer(answer.data.words ?? `“${e.title}” is moved.`, undo ? async () => {
      setMine((m) => ({ ...m, moved: { ...m.moved, [e.id]: { from: undo.from, until: undo.until } } }))
      const back = await send<MoveAnswer>('POST', '/calendar/move', { ...undo, yes: true })
      refresh()
      return back.error
    } : undefined)
    refresh()
  }
  // Nobody else sees a note or a reminder: it moves at once, with Undo.
  const askMove = (e: Entry, days: number) => { setPicked(e.id); if (days !== 0 && (e.kind === 'note' || e.kind === 'reminder')) void doMove(e, { from: addDays(e.from, days), until: e.until ? addDays(e.until, days) : null }); else setMove({ entry: e, days }) }
  const openEdit = (e: Entry) => {
    const event = e.kind === 'event'
    setEditError(null)
    setEdit({ id: e.id, kind: event ? 'EVENT' : e.kind === 'note' ? 'NOTE' : 'REMINDER', title: e.own?.title ?? e.title, from: e.from, until: e.until ?? '', words: e.own?.words ?? '', lift: String(e.own?.lift ?? 1), prep: e.facts.find(([k]) => k === 'Order')?.[1].match(/\d+/)?.[0] ?? '30', updatedAt: e.own?.updatedAt })
  }
  const pressNeed = (n: Need) => { if ('plan' in n.button) { setSale({ products: [], pick: true, name: n.button.plan.name, firstDay: n.button.plan.firstDay, lastDay: n.button.plan.lastDay, hint: n.what }); return } setPicked(n.entry) }

  useKeys({ t: toToday, m: () => setView('month'), l: () => setView('list'), r: () => { if (!held.Reminder) add('Reminder') }, n: () => { if (!held.Note) add('Note') }, ArrowLeft: () => { if (view !== 'list') go(-1) }, ArrowRight: () => { if (view !== 'list') go(1) } })

  // ── the parts ──
  const title = narrow ? 'Calendar' : view === '14' ? `${dayWords(first)} – ${dayWords(addDays(first, 13))}` : view === 'list' ? 'From today, 6 weeks' : `${monthName(month)} ${month.slice(0, 4)}`
  const views = <SegmentedControl size="sm" touch={narrow} ariaLabel="View" value={view} onChange={(v) => setView(v as View)} options={narrow ? [{ value: 'list', label: 'List' }, { value: 'month', label: 'Month' }] : [{ value: 'month', label: 'Month' }, { value: '14', label: '14 days' }, { value: 'list', label: 'List' }]} />
  const allOn = on === null
  const press = (k: Kind) => setOn((was) => { if (was === null) return [k]; const next = was.includes(k) ? was.filter((x) => x !== k) : [...was, k]; return next.length === 0 || next.length === may.length ? null : next })
  const chips = (
    <div className={`${s.chips} ${kinds.kinds}`} role="group" aria-label="Which dates">
      <FilterChip pressed={allOn} count={data ? may.reduce((n, k) => n + count(k.id), 0) : undefined} onClick={() => setOn(null)}>All</FilterChip>
      {may.map((k) => (
        <FilterChip key={k.id} pressed={!allOn && shown.includes(k.id)} count={data ? count(k.id) : undefined} badge={broken.has(k.id) ? 'not read' : undefined} title={`From: ${k.from}`} onClick={() => press(k.id)}>
          <span className={s.chip} data-kind={k.id}><k.icon size={13} aria-hidden />{k.label}</span>
        </FilterChip>
      ))}
    </div>
  )
  const needs = data?.needs ?? []
  const visibleNeeds = narrow || allNeeds ? needs : needs.slice(0, NEEDS_SHOWN)
  const strip = needs.length > 0 && (
    <section className={s.needs} aria-label="Needs you">
      {!narrow && <h2>Needs you <span>{needs.length}</span></h2>}
      {visibleNeeds.map((n) => (
        <div key={n.id} className={s.need} data-tone={n.tone}>
          <b title={n.when}>{n.when}</b>
          <small title={n.what}>{n.what}</small>
          {'href' in n.button ? <Button size={narrow ? undefined : 'xs'} touch={narrow} asChild><Link href={n.button.href}>{n.button.label}</Link></Button> : <Button size={narrow ? undefined : 'xs'} touch={narrow} onClick={() => pressNeed(n)}>{n.button.label}</Button>}
        </div>
      ))}
      {!narrow && !allNeeds && needs.length > NEEDS_SHOWN && <Button size="sm" variant="link" onClick={() => setAllNeeds(true)}>{needs.length - NEEDS_SHOWN} more</Button>}
    </section>
  )
  const trouble = (
    <>
      {read.error && data && <div className={s.trouble}><Banner tone="warning" title="The calendar could not be read again. These are the dates of before." action={<Button size="sm" touch={narrow} onClick={read.again}>Try again</Button>}>{read.error}</Banner></div>}
      {!!data?.failed.length && <div className={s.trouble}><Banner tone="warning" title={`${data.failed.map((f) => f.words).join(', ')} could not be read`} action={<Button size="sm" touch={narrow} onClick={read.again}>Try again</Button>}>The other dates are here. An empty day can have more.</Banner></div>}
    </>
  )
  const nothing = !data && (read.noRight ? <EmptyState title="You do not have the right to see the Calendar" description="Ask an owner of this business." /> : read.error ? <EmptyState title="The Calendar could not be read" description={read.error} action={<Button onClick={read.again}>Try again</Button>} /> : null)
  const windows = (
    <>
      {sale && <SaleWindow start={sale} onClose={() => setSale(null)} onSent={refresh} />}
      {price && <PlannedWindow start={{ products: [], pick: true, day: price }} onClose={() => setPrice(null)} onSent={refresh} />}
      {edit && <EditWindow key={edit.id ?? 'new'} start={edit} touch={narrow} error={editError} busy={busy} onClose={() => setEdit(null)} onSave={(d) => void saveDraft(d)} onRemove={(d) => void removeDraft(d)} />}
      {move && <MoveWindow entry={move.entry} days={move.days} today={today} touch={narrow} onClose={() => setMove(null)} onYes={(from_, until_) => void doMove(move.entry, { from: from_, until: until_ })} />}
    </>
  )
  const more = (k: 'Reminder' | 'Note', text: string) => { setAdding(null); setSheet(null); setEditError(null); setEdit({ id: null, kind: k === 'Note' ? 'NOTE' : 'REMINDER', title: text, from: day, until: '', words: '', lift: '1', prep: '0' }) }

  if (narrow) {
    return (
      <AreaPage title={title} kind="sheet" actions={<Button touch variant="primary" onClick={() => { setAdding('Reminder'); setSheet('ADD') }}><Plus size={14} aria-hidden /> Add</Button>}>
        <div className={`${s.phone} ${kinds.kinds}`}>
          {strip}
          <div className={s.phoneBar}>{views}{view === 'month' && <span className={s.phoneNav}><Button touch aria-label="Month before" onClick={() => go(-1)}><ChevronLeft size={16} aria-hidden /></Button><b>{monthName(month).slice(0, 3)}</b><Button touch aria-label="Next month" onClick={() => go(1)}><ChevronRight size={16} aria-hidden /></Button></span>}</div>
          {chips}
          {trouble}
          {nothing}
          {!data && !nothing && <div className={s.wait}>{[0, 1, 2, 3].map((i) => <Skeleton key={i} height={92} />)}</div>}
          {data && view === 'month' && <PhoneMonth month={month} today={today} entries={entries} day={day} onDay={pickDay} />}
          {data && <ListView narrow entries={entries} today={today} daily={daily.data} from={view === 'month' ? day : today} until={view === 'month' ? day : addDays(today, LIST_DAYS)} picked={picked} onEntry={pickEntry} />}
        </div>
        {sheet === 'ADD' && (
          <Modal open onClose={() => setSheet(null)} size="sm" sheet title={`Add on ${dayWords(day)}`}>
            <div className={p_.sheet}><AddRow touch held={held} adding={adding} onAdd={add} />{adding && !held[adding] && <AddForm touch kind={adding} day={day} onSave={(text) => void saveOwn(adding, text)} onMore={(text) => more(adding, text)} onStop={() => setSheet(null)} />}</div>
          </Modal>
        )}
        {sheet && sheet !== 'ADD' && (
          <Modal open onClose={() => setSheet(null)} size="sm" sheet title={sheet.title} subtitle={`${kindOf(sheet.kind).one} · ${sheet.until ? `${spanWords(sheet)} · ${progress(sheet, onDay(sheet, today) ? today : sheet.from, today)}` : dayWords(sheet.from)}${sheet.source ? ` · ${sheet.source}` : ''}`}>
            <div className={`${p_.sheet} ${kinds.kinds}`}><EntryBody touch e={every.find((e) => e.id === sheet.id) ?? sheet} onMove={(e) => { setSheet(null); setMove({ entry: e, days: 0 }) }} onEdit={openEdit} onDone={(e) => void done(e)} /></div>
          </Modal>
        )}
        {windows}
      </AreaPage>
    )
  }
  const actions = (
    <span className={s.actions}>
      <span className={s.nav}>
        <Button size="sm" aria-label={view === '14' ? 'One week back' : 'Month before'} heldReason={view === 'list' ? 'The list starts today' : null} onClick={() => go(-1)}><ChevronLeft size={15} aria-hidden /></Button>
        <Button size="sm" onClick={toToday}>Today</Button>
        <Button size="sm" aria-label={view === '14' ? 'One week on' : 'Next month'} heldReason={view === 'list' ? 'Scroll the list to go on' : null} onClick={() => go(1)}><ChevronRight size={15} aria-hidden /></Button>
      </span>
      {views}
      <Button size="sm" variant="primary" heldReason={held.Reminder} onClick={() => setAdding('Reminder')}><Plus size={13} aria-hidden /> Add</Button>
    </span>
  )
  return (
    <AreaPage title={title} kind="sheet" actions={actions}>
      <div className={`${s.page} ${kinds.kinds}`} data-calendar-fill="">
        {strip}
        {chips}
        {trouble}
        <div className={s.main}>
          {nothing ? <div className={s.wait}>{nothing}</div> : !data ? <div className={s.wait} aria-busy="true" aria-label="Reading the dates">{Array.from({ length: 6 }, (_, i) => <Skeleton key={i} height={84} />)}</div>
            : view === 'month' ? <MonthBoard month={month} today={today} entries={entries} day={day} picked={picked} heldAdd={held.Reminder} onDay={pickDay} onEntry={pickEntry} onAdd={(d) => { setDay(d); setAdding('Reminder') }} onMove={askMove} />
              : view === '14' ? <FourteenDays entries={entries} first={first} today={today} day={day} picked={picked} shown={shown} onDay={pickDay} onEntry={pickEntry} onMove={askMove} />
                : <ListView entries={entries} from={from} until={until} today={today} daily={daily.data} picked={picked} onEntry={pickEntry} />}
          <DayPanel unread={data ? undefined : read.error || read.noRight ? 'The dates of this day are not known: they could not be read' : 'Reading the dates of this day'} day={day} today={today} entries={entries} hidden={every.filter((e) => onDay(e, day)).length - entries.filter((e) => onDay(e, day)).length} daily={daily.data} picked={picked} adding={adding} held={held}
            onPick={setPicked} onAdd={add} onSave={(k, text) => void saveOwn(k, text)} onMore={more} onStopAdd={() => setAdding(null)} onMove={(e) => setMove({ entry: e, days: 0 })} onEdit={openEdit} onDone={(e) => void done(e)} />
        </div>
      </div>
      {windows}
    </AreaPage>
  )
}
const start = (d: Draft) => d.title.trim() || 'It'
/** The law of a sale season that this day is in, for the window "New sale". */
function seasonOf(entries: readonly Entry[], day: string): string | undefined {
  const season = entries.filter((e) => e.id.startsWith('public:sales-') && !e.id.includes('-end-') && e.from <= addDays(day, 14)).at(-1)
  return season ? `${season.title}: ${dayWords(season.from)}. ${season.detail}` : undefined
}

/** On a phone a month is small squares with coloured dots; the dates of the chosen day stand under it. */
function PhoneMonth({ month, today, entries, day, onDay: pick }: { month: string; today: string; entries: readonly Entry[]; day: string; onDay: (d: string) => void }) {
  return (
    <div className={s.mini} role="group" aria-label={monthName(month)}>
      {['M', 'T', 'W', 'T', 'F', 'S', 'S'].map((d, i) => <span key={i} aria-hidden>{d}</span>)}
      {weeksOf(month).flatMap((w) => Array.from({ length: 7 }, (_, i) => addDays(w, i))).map((d) => {
        const mine = entries.filter((e) => onDay(e, d))
        return <Button key={d} variant="quiet" className={s.miniDay} aria-pressed={d === day} data-out={d.slice(0, 7) !== month.slice(0, 7) ? '' : undefined} data-today={d === today ? '' : undefined} aria-label={`${weekday(d)} ${dayNo(d)} ${monthName(d)}, ${mine.length} dates`} onClick={() => pick(d)}>{dayNo(d)}<i>{mine.slice(0, 4).map((e) => <em key={e.id} data-kind={e.kind} data-tone={e.tone ?? undefined} />)}</i></Button>
      })}
    </div>
  )
}
