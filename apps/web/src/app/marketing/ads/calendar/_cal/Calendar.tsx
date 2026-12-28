'use client'

/** Calendar: what comes, and are we ready? Sale days, goods, plans that run and days with nothing to sell on one line. It opens the makers that exist already. */
import { useMemo, useState } from 'react'
import { AlertTriangle, ArrowRight, CalendarPlus, ChevronLeft, ChevronRight, Clock, Percent, Sun, Truck, type LucideIcon } from 'lucide-react'
import type { AdsCalClash, AdsCalDate, AdsCalendar, AdsCalKind } from '@nexus/shared/ads-calendar'
import { ADS_CAL_KINDS } from '@nexus/shared/ads-calendar'
import { CountMeter } from '@/design-system/charts/count-meter'
import { Banner, Listbox, ToolbarButton, useNarrow } from '@/design-system/components'
import { Button, FilterChip, SegmentedControl, Tag } from '@/design-system/primitives'
import { usePermission } from '@/lib/auth/AuthProvider'
import { useRouter } from '@/lib/workspaces/navigation'
import { AdsLink, AdsPage, useWhere } from '../../_frame'
import { Card } from '../../_parts/Card'
import { NotRead, ReadingLines } from '../../_parts/states'
import { useAddress } from '../../_today/useAddress'
import { listOf } from '../../_today/values'
import { count } from '../../campaigns/_manager/format'
import { useRead } from '../../rules-automation/dayparting/_data/api'
import { agendaOf, at, checkWords, clashWords, hrefOf, inDays, isNear, iso, KIND, LONG, longDay, monday, placeIn, plus, readyFor, saysOf, spanWords, weekName, weekOf } from './model'
import { DateWindow, LaterWindow, NewDateWindow } from './windows'
import './calendar.css'

export const KIND_ICON: Readonly<Record<AdsCalKind, LucideIcon>> = { sale: Percent, season: Sun, goods: Truck, plan: Clock, trouble: AlertTriangle }
const WEEKDAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'], WEEKS = 6, Mark = ({ kind, big }: { kind: AdsCalKind; big?: boolean }) => { const Icon = KIND_ICON[kind]; return <span className="ads-c-kind" data-k={kind} data-big={big || undefined}><Icon size={big ? 13 : 12} aria-hidden /></span> }

export function Calendar() {
  const [q, put] = useAddress(), router = useRouter(), where = useWhere(), narrow = useNarrow(), [today] = useState(() => iso(Date.now())), [span] = useState(() => { const from = `${today.slice(0, 7)}-01`; return { from, to: iso(Date.UTC(Number(from.slice(0, 4)) + 1, Number(from.slice(5, 7)) - 1, 1) - 1) } }), read = useRead<AdsCalendar>(`calendar?${new URLSearchParams(span)}`, { every: 600_000 }), c = read.data
  const mayBudget = usePermission('ads.campaigns.manage'), asked = q.get('from'), start = monday(asked && /^\d{4}-\d{2}-\d{2}$/.test(asked) ? asked : today), end = plus(start, WEEKS * 7 - 1), off = (q.get('hide') ?? '').split(',').filter(Boolean), product = q.get('product'), list = q.get('view') === 'list' || narrow, win = q.get('win')
  // The places of the bar: a date without a market belongs to all of them.
  const near = useMemo(() => (c?.dates ?? []).filter((d) => !where.ready || where.list.state === 'reading' || isNear(d, where.has)), [c, where]), clashes = useMemo(() => (c?.clashes ?? []).filter((x) => near.some((d) => d.id === x.date)), [c, near]), ready = useMemo(() => readyFor(c?.ready ?? [], near, !where.ready || where.list.state === 'reading' || where.has('AMAZON')), [c, near, where]), shown = near.filter((d) => !off.includes(d.kind) && (!product || d.products.some((p) => p.id === product))), products = useMemo(() => [...new Map(near.flatMap((d) => d.products.map((p) => [p.id, p.name] as const)))].sort((a, b) => a[1].localeCompare(b[1])), [near])
  const open = (d: AdsCalDate) => { const href = hrefOf(d); if (href) router.push(href); else put({ win: d.id }, true) }, go = (day: string) => put({ from: monday(day) === monday(today) ? null : monday(day) }), one = c?.dates.find((d) => d.id === win) ?? null, later = win?.startsWith('later:') ? c?.clashes.find((x) => x.id === win.slice('later:'.length)) ?? null : null, close = () => put({ win: null })
  return (
    <AdsPage where title="Calendar" subtitle="What comes, and are you ready for it." actions={<Button size="sm" variant="primary" onClick={() => put({ win: 'new' }, true)}><CalendarPlus size={14} aria-hidden /> New date</Button>}>
      {read.error && !c ? <NotRead what="The calendar" onRetry={() => void read.again()}>{read.error}</NotRead> : !c ? <ReadingLines rows={9} label="the calendar" /> : <>
        {c.unread.length > 0 && <NotRead what={listOf(c.unread).replace(/^./, (x) => x.toUpperCase())} onRetry={() => void read.again()}>The other dates are right. What is missing is not “nothing planned”.</NotRead>}
        <Year c={c} dates={shown} start={start} end={end} onGo={go} />
        {clashes.slice(0, 3).map((x) => <Clash key={x.id} x={x} held={mayBudget ? null : 'Needs the permission to change campaigns'} onLater={() => put({ win: `later:${x.id}` }, true)} onLook={() => { const d = c.dates.find((y) => y.id === x.date); if (d) open(d) }} />)}
        {clashes.length > 3 && <p className="ads-sub">And {clashes.length - 3} more clashes: they stand in red below.</p>}
        <div className="ads-c-cal">
          <section className="ads-card">
            <div className="ads-c-bar"><span className="ads-row tight"><ToolbarButton icon={<ChevronLeft size={16} />} label="Earlier" onClick={() => go(plus(start, -28))} /><ToolbarButton icon={<ChevronRight size={16} />} label="Later" onClick={() => go(plus(start, 28))} /></span><h3>{list ? `From ${longDay(start > today ? start : today)}` : `${longDay(start)} to ${longDay(end)}`}</h3>{start !== monday(today) && <Button size="xs" onClick={() => go(today)}>Today</Button>}<span className="ads-grow" />
              {products.length > 0 && <Listbox size="sm" ariaLabel="Product" value={product ?? 'all'} onChange={(v) => put({ product: v === 'all' ? null : String(v) })} options={[{ value: 'all', label: 'All products' }, ...products.map(([value, label]) => ({ value, label }))]} />}{!narrow && <SegmentedControl size="sm" ariaLabel="View" value={list ? 'list' : 'weeks'} onChange={(v) => put({ view: v === 'list' ? 'list' : null })} options={[{ value: 'weeks', label: '6 weeks' }, { value: 'list', label: 'List' }]} />}</div>
            <div className="ads-c-legend" role="group" aria-label="What to show">{ADS_CAL_KINDS.map((k) => <FilterChip key={k} pressed={!off.includes(k)} count={near.filter((d) => d.kind === k).length} onClick={() => put({ hide: (off.includes(k) ? off.filter((x) => x !== k) : [...off, k]).join(',') || null })}><Mark kind={k} /> {KIND[k].many}</FilterChip>)}</div>
            {list ? <Agenda c={c} dates={shown} from={start > today ? start : today} today={today} onOpen={open} /> : <Weeks c={c} dates={shown} start={start} today={today} onOpen={open} />}
          </section>
          <aside className="ads-col ads-gap">
            <Card title="Are you ready?" sub="The next sale days, and what is missing." right={<AdsLink className="ads-link ads-small" href="/marketing/calendar">Calendar of the shop</AdsLink>}>
              {where.ready && !where.has('AMAZON') && where.has('EBAY') && <p className="ads-sub">Plans by date change budgets and bids on Amazon only, so none stands here for eBay.</p>}
              {ready.length ? <ul className="ads-c-ready">{ready.slice(0, 5).map((r) => { const d = c.dates.find((x) => x.id === r.id)!, ok = r.checks.filter((x) => x.ok).length, miss = r.checks.filter((x) => !x.ok).map((x) => checkWords(x, d).name); return <li key={r.id}><CountMeter label={`${d.name}, checks`} value={ok} max={r.checks.length} shape="ring" size="md" showWords={false} /><span className="t"><b>{d.name}</b><em>{inDays(d, today)}, {spanWords(d)}</em><span><b>{ok} of {r.checks.length}</b> ready{miss.length > 0 && `. Missing: ${miss.join(', ')}`}</span></span><Button size="sm" aria-label={`Look at ${d.name}`} onClick={() => put({ win: d.id }, true)}>Look</Button></li> })}</ul> : <p className="ads-sub">No sale days in the next three months. Add one with “New date”.</p>}
              {(!where.ready || where.has('AMAZON')) && <p className="ads-c-soft"><Mark kind="sale" /><span><b>Prime Day, Amazon spring sale</b> Amazon says the days a few weeks before. Then add them here.</span></p>}
            </Card>
            <Card title="Weather" sub="Cold weeks sell gloves, dry weeks sell jackets." right={<Tag>Planned</Tag>}><p className="ads-sub">Nexus does not show it here yet, and no ad changes for it.</p></Card>
          </aside>
        </div>
      </>}
      {one && c && <DateWindow d={one} ready={ready.find((r) => r.id === one.id) ?? null} today={today} during={c.dates.filter((x) => x.id !== one.id && x.from <= one.to && x.to >= one.from && x.kind !== 'season')} onOpen={(d) => { close(); open(d) }} onClose={close} />}
      {later && <LaterWindow x={later} d={c?.dates.find((d) => d.id === later.date) ?? null} onClose={close} onChanged={() => void read.again()} />}
      {win === 'new' && <NewDateWindow today={today} onClose={close} onMade={() => { close(); void read.again() }} />}
    </AdsPage>
  )
}
function Clash({ x, held, onLater, onLook }: { x: AdsCalClash; held: string | null; onLater: () => void; onLook: () => void }) {
  return <Banner tone="danger" title={`Two dates clash: ads for ${x.product.name}, and nothing to sell`} action={<span className="ads-row tight"><Button size="sm" onClick={onLook}>Look</Button>{x.schedule && x.free && <Button size="sm" variant="primary" heldReason={held ?? undefined} onClick={onLater}>Start it on {longDay(x.free)}…</Button>}</span>}>{clashWords(x)}</Banner>
}

/** 12 months at a glance: how much a year ago sold, and what stands on it. A press on a month shows its weeks. The marks are drawn for the eye: the list below says each one. */
function Year({ c, dates, start, end, onGo }: { c: AdsCalendar; dates: readonly AdsCalDate[]; start: string; end: string; onGo: (day: string) => void }) {
  const most = Math.max(1, ...c.demand.map((d) => d.units ?? 0)), known = c.demand.some((d) => d.units !== null), months = Array.from({ length: 12 }, (_, i) => iso(Date.UTC(Number(c.from.slice(0, 4)), Number(c.from.slice(5, 7)) - 1 + i, 1))), x = (day: string) => placeIn(day, c.from, c.to), best = [...c.demand].sort((a, b) => (b.units ?? 0) - (a.units ?? 0))[0]
  const lane = (kinds: readonly AdsCalKind[]) => dates.filter((d) => kinds.includes(d.kind) && !d.off).map((d) => { const l = x(d.from), w = x(plus(d.to, 1)) - l; return <i key={d.id} data-k={d.kind} title={`${d.name}, ${spanWords(d)}`} style={{ left: `${l}%`, width: `max(8px, ${w}%)` }} /> })
  return (
    <Card title="The year" sub={known ? 'Bars: the pieces you sold in the same week a year ago. Press a month to see its weeks.' : 'Press a month to see its weeks. Nexus has no sales of a year ago yet.'}>
      <div className="ads-c-year"><div className="win" aria-hidden style={{ left: `calc(var(--lab) + (100% - var(--lab)) * ${x(start) / 100})`, width: `calc((100% - var(--lab)) * ${Math.max(0, x(plus(end, 1)) - x(start)) / 100})` }} />
        <div className="ln months"><span className="lab" /><div className="tr">{months.map((m) => { const on = plus(start, 21).slice(0, 7) === m.slice(0, 7), name = LONG[Number(m.slice(5, 7)) - 1]!; return <Button key={m} size="xs" variant="quiet" aria-pressed={on} aria-label={`${name} ${m.slice(0, 4)}`} onClick={() => onGo(m < c.today && c.today.slice(0, 7) === m.slice(0, 7) ? c.today : m)}>{name.slice(0, 3)}</Button> })}</div></div>
        {known && <div className="ln dem"><span className="lab">Demand</span><div className="tr" role="img" aria-label={`Pieces a week, a year ago. The most in the week of ${longDay(best!.week)}: ${count(best!.units)}`}>{c.demand.map((d) => <i key={d.week} title={`Week of ${longDay(d.week)}: ${d.units === null ? 'not known' : count(d.units)}`} data-high={(d.units ?? 0) > most * 0.72 || undefined} style={{ height: `${((d.units ?? 0) / most) * 100}%` }} />)}</div></div>}
        <div className="ln" aria-hidden><span className="lab">Sales</span><div className="tr">{lane(['sale', 'season'])}</div></div><div className="ln" aria-hidden><span className="lab">Plans</span><div className="tr">{lane(['plan'])}</div></div><div className="ln" aria-hidden><span className="lab">Goods</span><div className="tr">{lane(['trouble', 'goods'])}</div></div>
      </div>
    </Card>
  )
}
const dayName = (c: AdsCalendar, day: string): string => c.holidays.filter((h) => h.day === day).map((h) => `${h.name} (${h.markets.join(', ')})`).join(', ')
function Weeks({ c, dates, start, today, onOpen }: { c: AdsCalendar; dates: readonly AdsCalDate[]; start: string; today: string; onOpen: (d: AdsCalDate) => void }) {
  const red = new Set(c.clashes.map((x) => x.date))
  return <div className="ads-c-weeks"><div className="wd" aria-hidden>{WEEKDAYS.map((d) => <span key={d}>{d}</span>)}</div>{Array.from({ length: WEEKS }, (_, w) => {
    const a = plus(start, w * 7), { placed, lanes } = weekOf(dates, a)
    return <div className="wk" key={a} style={{ '--lanes': Math.max(2, lanes) } as React.CSSProperties}>{WEEKDAYS.map((_n, i) => { const day = plus(a, i), free = dayName(c, day); return <div className="dy" key={day} style={{ gridColumn: i + 1 }} data-now={day === today || undefined} data-past={day < today || undefined} data-we={i > 4 || undefined}><b aria-label={longDay(day)}>{Number(day.slice(8))}</b>{(day.endsWith('-01') || (!w && !i)) && <span>{LONG[Number(day.slice(5, 7)) - 1]!.slice(0, 3)}</span>}{free && <em title={free}>{free}</em>}</div> })}
      {placed.map(({ d, from, to, lane, cut, more }) => <Button key={d.id} size="xs" variant="quiet" className="ev" data-k={d.kind} data-off={d.off || undefined} data-clash={red.has(d.id) || undefined} data-cut={cut || undefined} data-more={more || undefined} style={{ gridColumn: `${from + 1} / ${to + 2}`, gridRow: lane + 2 }} title={`${d.name}, ${spanWords(d)}. ${saysOf(d)}`} aria-label={`${KIND[d.kind].one}: ${d.name}, ${spanWords(d)}${red.has(d.id) ? ', clash' : ''}`} onClick={() => onOpen(d)}><Icon kind={d.kind} /><span>{d.name}</span></Button>)}</div>
  })}</div>
}
const Icon = ({ kind }: { kind: AdsCalKind }) => { const I = KIND_ICON[kind]; return <I size={12} aria-hidden /> }
/** The same dates as a list, week by week: for a phone, and for people who like lists. */
function Agenda({ c, dates, from, today, onOpen }: { c: AdsCalendar; dates: readonly AdsCalDate[]; from: string; today: string; onOpen: (d: AdsCalDate) => void }) {
  const weeks = agendaOf(dates, from, 120), red = new Set(c.clashes.map((x) => x.date))
  if (!weeks.length) return <p className="ads-sub">Nothing in these four months.</p>
  return <div className="ads-c-agenda">{weeks.map((w) => <section key={w.week}><h4>{weekName(w.week, today)}<span>{c.holidays.filter((h) => h.day >= w.week && h.day <= plus(w.week, 6)).map((h) => `${h.name} ${longDay(h.day)} (${h.markets.join(', ')})`).join(' · ')}</span></h4><ul>{w.dates.map((d) => <li key={d.id}><span className="dt"><b>{Number(d.from.slice(8))}</b><em>{LONG[Number(d.from.slice(5, 7)) - 1]!.slice(0, 3)}</em></span><Mark kind={d.kind} big /><span className="t"><b>{d.name}</b><em>{d.from !== d.to && `until ${longDay(d.to)}. `}{saysOf(d)}</em></span>{red.has(d.id) ? <Tag tone="danger">Clash</Tag> : d.off ? <Tag>Off</Tag> : null}<Button size="sm" aria-label={`Open ${d.name}`} onClick={() => onOpen(d)}><ArrowRight size={14} aria-hidden /></Button></li>)}</ul></section>)}</div>
}
export const daysLong = (d: Pick<AdsCalDate, 'from' | 'to'>): number => Math.round((at(d.to) - at(d.from)) / 86_400_000) + 1
