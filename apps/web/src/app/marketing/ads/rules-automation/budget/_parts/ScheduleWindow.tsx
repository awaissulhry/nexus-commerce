'use client'

/** One budget schedule with everything about it: its week, the next 24 hours, what it did, its campaigns and what each has now, and whether it helped. */
import { useMemo, type ReactNode } from 'react'
import { Copy, Pencil } from 'lucide-react'
import { Banner, EmptyState, PerformanceGraph, Sparkline, SummaryTable } from '@/design-system/components'
import { DetailModal } from '@/design-system/patterns'
import { Button, Tag } from '@/design-system/primitives'
import { AdsLink, marketName } from '../../../_frame'
import { Tiles } from '../../../_parts/money/Fit'
import { Changes } from '../../../_parts/money/ChangeTable'
import { acosOf, euro, euro0, many, pct } from '../../../_parts/money/format'
import { NotRead, ReadingLines } from '../../../_parts/states'
import { useRead } from '../../dayparting/_data/api'
import { dateSaid, whenSaid } from '../../dayparting/_model/clock'
import { hh, HOURS } from '../../dayparting/_model/week'
import { dayMost, levelIn, ownOf, sumAt, sumNow, total, weekMore, type Camp, type EmptyHours, type Plan } from '../_data/board'
import { budgetAt } from '../_model/levels'
import { dateWords, isTrouble, moneyWords, nowWords, stateOf, STATE_WORD, takerWords, TONE, whyWords } from '../_model/words'
import { Lvl, MoneyPainter } from './bits'
import type { ScheduleTasks } from './scheduleTasks'

export const SCHEDULE_TABS = ['week', 'next', 'did', 'camps', 'help'] as const
export type ScheduleTab = (typeof SCHEDULE_TABS)[number]
export const NEW_SCHEDULE = '/marketing/ads/rules-automation/budget/new-schedule'
interface Side { watched: number; emptyByHour: number[]; currency: string | null; orders: number; spendCents?: number; salesCents?: number; acosPct?: number | null }
interface Effect { first: string | null; ready: string | null; days: number | null; before?: Side; after?: Side }

export function ScheduleWindow({ plan: p, tab: asked, onTab, nav, held, tasks, currencyOf, onChanged, onClose }: {
  plan: Plan; tab: string | null; onTab: (t: ScheduleTab) => void; nav: { ids: string[]; onGo: (id: string) => void }; held: string | null; tasks: ScheduleTasks; currencyOf: (id: string) => string | null | undefined; onChanged: () => void; onClose: () => void
}) {
  const tab: ScheduleTab = SCHEDULE_TABS.includes(asked as ScheduleTab) ? (asked as ScheduleTab) : 'week', n = nowWords(p), w = stateOf(p), c = p.currency, edit = `${NEW_SCHEDULE}?schedule=${p.id}`
  const says: ReactNode = p.phase === 'over' ? `Ended on ${dateWords(p.stored.endDate)}. It gave all budgets back.${p.on ? ' It is still switched on, and does nothing more.' : ''}` : p.phase === 'off' ? 'Off: it sets nothing. All budgets are their own.' : p.phase === 'waits' ? `Waits. It starts on ${dateWords(p.stored.startDate)}${p.stored.endDate && !p.stored.neverExpire ? ` and ends on ${dateWords(p.stored.endDate)}` : ''}.` : p.phase === 'out' ? 'Today is a day it leaves out: it sets nothing.' : <>Now: {n.v} for {p.size === 1 ? 'its campaign' : `all ${p.size} campaigns`}, {n.s}.</>
  const empty = useRead<EmptyHours>(tab === 'week' && p.camps.length ? 'money-pages/empty-hours' : null, { body: { campaignIds: p.camps.map((x) => x.id), days: 60, timezone: p.stored.timezone } })
  const bars = useMemo(() => { const g = empty.data; if (!g || !g.days) return null; const top = Math.max(1, ...g.share.flat()); return { of: 'no money on', days: 'of 100 days without money', at: (d: number, h: number) => ({ v: g.share[d]![h]! / top, words: `${Math.round(g.share[d]![h]!)} of 100 days` }), hour: (h: number) => Math.max(...g.share.map((r) => r[h]!)) / top } }, [empty.data])
  return (
    <DetailModal open onClose={onClose} title={p.name} subtitle={says} meta={<><Tag tone={p.on ? 'positive' : 'neutral'}>{p.on ? 'Auto' : 'Off'}</Tag>{p.markets.map((m) => <Tag key={m}>{marketName(m)}</Tag>)}<Tag tone={w.tone}>{w.word}</Tag></>}
      actions={<><Button size="sm" asChild={!held} heldReason={held}>{held ? <><Copy size={13} aria-hidden /> Copy</> : <AdsLink href={`${NEW_SCHEDULE}?copy=${p.id}`}><Copy size={13} aria-hidden /> Copy</AdsLink>}</Button><Button size="sm" variant="primary" asChild><AdsLink href={edit}><Pencil size={13} aria-hidden /> {held ? 'Look at the schedule' : 'Change the schedule'}</AdsLink></Button></>}
      nav={{ ids: nav.ids, current: p.id, onGo: nav.onGo, noun: 'schedule' }} activeTab={tab} onTabChange={(t) => onTab(t as ScheduleTab)} tabs={[{ id: 'week', label: 'The week' }, { id: 'next', label: 'Next 24 hours' }, { id: 'did', label: 'What it did' }, { id: 'camps', label: 'Campaigns', count: p.size }, { id: 'help', label: 'Did it help?' }]}>
      {(tab === 'week' || tab === 'camps') && p.on && <Troubles p={p} edit={edit} held={held} onAgain={(ids) => tasks.askAgain(p.id, ids)} />}
      {tab === 'week' && <div className="ads-col ads-gap">
        {p.odd.length > 0 && <Banner tone="info" title="It has times that are no full hours">{p.odd.join(', ')}: Nexus works with the exact times. The week below shows full hours.</Banner>}
        {p.owns.length > 0 && c && <Tiles size="sm" metrics={[{ label: p.size === 1 ? 'A normal day' : 'All campaigns, a normal day', value: euro(total(p.owns), c) }, { label: 'Highest day', value: euro(Math.max(...p.week.map((r) => dayMost(r, p.levels, p.owns))), c) }, { label: 'More in a week, at most', value: euro(weekMore(p.week, p.levels, p.owns), c) }, { label: 'Changes in 7 days', value: p.changes7d }]} />}
        <MoneyPainter week={p.week} levels={p.levels} owns={p.owns} currency={c} brush="" now={p.phase === 'on' ? p.now : null} bars={bars} />
        <div className="ads-live"><section><h4>In plain words</h4>{moneyWords(p.week, p.levels, p.owns, c).map((g) => <p className="say" key={g.days}><b>{g.days}:</b> {g.text}</p>)}<p className="say ads-muted">All other hours: each campaign’s own budget.{p.draft.out.length > 0 && ` Left out: ${p.draft.out.map((o) => `${o.name ? `${o.name}, ` : ''}${dateWords(o.from)}${o.to !== o.from ? ` to ${dateWords(o.to)}` : ''}`).join('; ')}.`}{p.stored.type === 'budget-multiplier' && ' Its days are the days of Amazon: they begin at 01:00 in winter and at 02:00 in summer, Rome time.'}</p></section></div>
      </div>}
      {tab === 'next' && <Next p={p} />}
      {tab === 'did' && <Changes ask={`originKind=schedule&originId=${encodeURIComponent(p.id)}`} days={[7, 30]} currencyOf={currencyOf} held={held} places={false} onChanged={onChanged} empty={p.phase === 'off' ? 'It is off, so it changes nothing.' : p.phase === 'waits' ? `It starts on ${dateWords(p.stored.startDate)}.` : 'No change in these days.'} />}
      {tab === 'camps' && <Camps p={p} />}
      {tab === 'help' && <Help id={p.id} size={p.size} />}
    </DetailModal>
  )
}

/** The campaigns that do not have what the schedule asks for: how many, why, and what a person can do. */
function Troubles({ p, edit, held, onAgain }: { p: Plan; edit: string; held: string | null; onAgain: (ids: string[]) => void }) {
  const all = p.camps.flatMap((c) => { const x = p.states.get(c.id); return x && (isTrouble(x.word) || x.word === 'way' || x.word === 'kept') ? [{ c, x }] : [] }), no = all.filter((a) => a.x.word === 'refused' || a.x.word === 'missed'), back = all.filter((a) => a.x.word === 'back' || a.x.word === 'you'), way = all.filter((a) => a.x.word === 'way')
  if (!no.length && !back.length && !way.length) return null
  const why = [...new Set(no.map((a) => `${a.x.word}|${whyWords(a.x.why)}`))], day = no.some((a) => /move in one day/.test(whyWords(a.x.why))), can = back.filter((a) => a.x.setCents != null && !a.c.noWrite && !a.c.locked)
  return (
    <div className="ads-col ads-m-troubles">
      {no.length > 0 && <Banner tone="danger" title={`${no.length} of ${p.size} did not get this budget`} action={<Button size="sm" asChild><AdsLink href={edit}>{held ? 'Look at the level' : 'Change the level…'}</AdsLink></Button>}>
        {why.map((k) => { const [word, words] = k.split('|') as [string, string], cs = no.filter((a) => a.x.word === word && whyWords(a.x.why) === words); return <span className="ads-m-line" key={k}><b>{cs.length} {word === 'missed' ? 'not at Amazon' : 'refused'}</b>, {cs.map((a) => a.c.name).join(', ')}: {words}.</span> })}
        {day ? 'Make the level smaller, or change the own budget in steps over some days.' : 'Nexus tries again at its next check.'}</Banner>}
      {back.length > 0 && <Banner tone="warning" title={back.every((a) => a.x.word === 'you') ? `You hold ${many(back.length, 'campaign')}` : back.length === 1 ? `It stepped back on 1 campaign, for ${takerWords(back[0]!.x)}` : `It stepped back on ${back.length} campaigns`} action={<Button size="sm" heldReason={held ?? (can.length ? null : 'Nexus may not write there now')} onClick={() => onAgain(can.map((a) => a.c.id))}>Set {can.length > 1 ? 'them' : 'it'} again…</Button>}>
        {back.map(({ c, x }) => <span className="ads-m-line" key={c.id}>“{c.name}” has {euro(c.budgetCents, c.currency)}{x.by ? `: ${takerWords(x)} changed it${x.by.at ? `, ${whenSaid(x.by.at).replace(/^(Today|Yesterday)/, (t) => t.toLowerCase())}` : ''}` : ''}{x.setCents != null ? `. The schedule wanted ${euro(x.setCents, c.currency)}` : ''}.</span>)}It leaves {back.length === 1 ? 'this campaign' : 'these campaigns'} alone until the next painted hours, and gives nothing back there.</Banner>}
      {way.length > 0 && <Banner tone="info" title={`${way.length === 1 ? '1 budget is' : `${way.length} budgets are`} on ${way.length === 1 ? 'its' : 'their'} way`}>{way.map((a) => a.c.name).join(', ')}. Amazon answers in about 1 minute.</Banner>}
    </div>
  )
}

function Next({ p }: { p: Plan }) {
  const c = p.currency, on = p.phase === 'on', day = HOURS.map((i) => { const t = p.now.hour + i, d = (p.now.day + Math.floor(t / 24)) % 7; return { h: t % 24, k: on ? p.week[d]![t % 24]! : '' } }), parts: Array<{ from: number; to: number; k: string }> = []
  for (const x of day) { const l = parts.at(-1); if (l && l.k === x.k) l.to = (x.h + 1) % 24; else parts.push({ from: x.h, to: (x.h + 1) % 24, k: x.k }) }
  const big = [...p.camps].filter((x) => ownOf(x) != null).sort((a, b) => ownOf(b)! - ownOf(a)!)[0], seen = p.owns.length > 0 && !!c
  return (
    <div className="ads-col ads-gap">
      {!on && <p className="ads-sub">{p.phase === 'off' ? 'It is off: every campaign keeps its own budget.' : p.phase === 'over' ? 'It has ended: every campaign keeps its own budget.' : p.phase === 'waits' ? `It starts on ${dateWords(p.stored.startDate)}: until then every campaign keeps its own budget.` : 'Today is left out: every campaign keeps its own budget.'}</p>}
      {seen && <Sparkline values={day.map((x) => sumAt(p, levelIn(p, x.k)))} label="Budget of all campaigns, next 24 hours" shape="step" format={(v) => euro(v, c)} fluid height={64} domain={[0, null]} />}
      <SummaryTable label="Next 24 hours" density="roomy" stackOnPhone columns={['From', 'To', 'Level', 'All campaigns', big ? 'Example: the biggest campaign' : '']} align={[undefined, undefined, undefined, 'right', 'right']} rows={parts.map((r, i) => { const l = levelIn(p, r.k); return { id: String(i), cells: [i === 0 ? <b key="n">Now</b> : hh(r.from), hh(r.to), <Lvl key="l" level={l} />, seen ? <b key="v">{euro(i === 0 && on ? sumNow(p) : sumAt(p, l), c)} a day</b> : '–', big ? l ? `${euro(ownOf(big), big.currency)} → ${euro(budgetAt(l, ownOf(big)!), big.currency)}` : euro(ownOf(big), big.currency) : ''] } })} />
      <p className="ads-sub">Amazon counts a budget for the whole day. When the lower budget comes back and more is already spent, the ads stop until midnight.</p>
    </div>
  )
}

function Camps({ p }: { p: Plan }) {
  const c = p.currency, most = (x: Camp) => { const own = ownOf(x); return own == null ? null : Math.max(...p.week.flat().map((k) => budgetAt(levelIn(p, k), own))) }, spend = p.camps.every((x) => x.spendCents !== undefined)
  const word = (x: Camp) => { const s = p.states.get(x.id); return !p.on || p.phase === 'over' ? <Tag key="t" tone="neutral">{p.phase === 'over' ? 'Given back' : 'Own budget'}</Tag> : s ? <span key="t" title={[s.why ? whyWords(s.why) : '', s.by ? `by ${takerWords(s)}` : ''].filter(Boolean).join(', ') || undefined}><Tag tone={TONE[s.word]}>{STATE_WORD[s.word]}</Tag></span> : <Tag key="t" tone="neutral">Waits</Tag> }
  if (!p.camps.length && !p.gone.length) return <EmptyState title="It has no campaign" description="So it sets nothing. Add some with “Change the schedule”." />
  return (
    <div className="ads-col ads-gap">
      <SummaryTable label="Campaigns" density="roomy" stackOnPhone columns={['Campaign', 'Own budget', 'Now', 'Highest', 'Spend 30 d', 'ACoS', 'At Amazon']} align={[undefined, 'right', 'right', 'right', 'right', 'right', undefined]} widths={['33%', '11%', '10%', '10%', '12%', '9%', '15%']}
        rows={[...p.camps.map((x) => ({ id: x.id, cells: [<AdsLink key="a" className="ads-link" href={`/marketing/ads/campaigns/${x.id}`}>{x.name}</AdsLink>, euro(ownOf(x), x.currency), <b key="n">{euro(x.budgetCents, x.currency)}</b>, euro(most(x), x.currency), euro0(x.spendCents, x.currency), pct(acosOf(x.spendCents, x.salesCents)), word(x)] })),
          ...(p.camps.length > 1 && c && p.owns.length ? [{ id: 'sum', tone: 'total' as const, cells: ['Together', euro(total(p.owns), c), <b key="n">{euro(sumNow(p), c)}</b>, euro(p.camps.reduce((a, x) => a + (most(x) ?? 0), 0), c), spend ? euro0(p.camps.reduce((a, x) => a + (x.spendCents ?? 0), 0), c) : '–', '', ''] }] : [])]} />
      {p.gone.length > 0 && <p className="ads-sub">{many(p.gone.length, 'campaign')} of this schedule {p.gone.length === 1 ? 'is' : 'are'} archived or gone, so nothing is set there: {p.gone.join(', ')}.</p>}
    </div>
  )
}

function Help({ id, size }: { id: string; size: number }) {
  const read = useRead<Effect>(`money-pages/schedules/${encodeURIComponent(id)}/effect`), e = read.data
  if (!e) return read.error ? <NotRead what="Before and after" onRetry={() => void read.again()} /> : <ReadingLines rows={4} label="before and after" />
  if (!e.days || !e.before || !e.after) return <EmptyState title="Not known yet" description={e.first ? `Nexus compares the same number of days before and after its first change, ${dateSaid(e.first)}.${e.ready ? ` Come back on ${dateSaid(e.ready)}.` : ''}` : 'It has changed no budget yet. Nexus compares the days before and after its first change.'} />
  const b = e.before, a = e.after, hours = (s: Side) => s.emptyByHour.reduce((x, y) => x + y, 0) / Math.max(1, size), h1 = (v: number) => `${v.toFixed(1)} h`, watched = b.watched > 0 && a.watched > 0
  const delta = (x: number | undefined, y: number | undefined, good: boolean) => (x == null || y == null ? undefined : { value: `${x >= y ? '+' : '−'}${euro(Math.abs(Math.round(x - y)), a.currency)}`, ...(good ? { positive: x >= y } : { tone: 'neutral' as const }) })
  return (
    <div className="ads-col ads-gap">
      <Tiles size="sm" metrics={[watched ? { label: 'Hours without money, a campaign', value: `${h1(hours(a))} a day`, hint: `was ${h1(hours(b))}` } : { label: 'Hours without money', value: '–', hint: 'Nexus did not watch before it began' }, { label: 'Spend a day', value: euro(a.spendCents, a.currency), delta: delta(a.spendCents, b.spendCents, false) }, { label: 'Sales a day', value: euro(a.salesCents, a.currency), delta: delta(a.salesCents, b.salesCents, true) }, { label: 'ACoS', value: pct(a.acosPct), hint: `was ${pct(b.acosPct)}` }]} />
      {watched && <PerformanceGraph data={HOURS.map((h) => ({ h: String(h), before: b.emptyByHour[h] ?? 0, after: a.emptyByHour[h] ?? 0 })) as never} xKey="h" height={220} left={{ key: 'before', label: 'Campaigns without money, before', color: 'var(--nds-viz-neutral)', axis: 'left', shape: 'bar', format: (v) => v.toFixed(1) }} right={{ key: 'after', label: 'Campaigns without money, now', color: 'var(--nds-viz-cat-3)', axis: 'left', shape: 'line', format: (v) => v.toFixed(1) }} />}
      <p className="ads-sub">Only its {many(size, 'campaign')}, {e.days} days before its first change and the last {e.days} full days. Season also moves sales, so read it as a sign, not as a proof.</p>
    </div>
  )
}
