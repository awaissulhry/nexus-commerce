'use client'

/** "What this does", beside the schedule while it is made: in words, the most it can cost, the next 24 hours, is there money when buyers come, and what to know before the click. */
import type { CSSProperties } from 'react'
import { AlertTriangle, Check, ShieldCheck } from 'lucide-react'
import { Sparkline } from '@/design-system/components'
import { Button } from '@/design-system/primitives'
import { marketName } from '../../../_frame'
import { euro, many, signOf } from '../../../_parts/money/format'
import { DAYS, dayWords, hh, HOURS, nextChange, whenWords, type Moment, type Week } from '../../dayparting/_model/week'
import { dayMost, type EmptyHours } from '../_data/board'
import { dayLimitWords, raises, sumAt, type MoneyLevel } from '../_model/levels'
import type { MonthLeft } from '../_model/month'
import { moneyWords } from '../_model/words'
import { levelOf } from './bits'
import { overCount, type LevelKit } from './LevelBox'

const Ok = ({ children }: { children: React.ReactNode }) => <span className="ads-check ok"><Check size={14} aria-hidden /><span>{children}</span></span>
const Warn = ({ children }: { children: React.ReactNode }) => <span className="ads-check warn"><AlertTriangle size={14} aria-hidden /><span>{children}</span></span>
export interface ScheduleLiveProps {
  week: Week; levels: readonly MoneyLevel[]; kit: LevelKit; now: Moment; auto: boolean; /** It is on already: a save changes what runs. */ runs: boolean
  /** The first day is still to come: "31 Dec". */ later: string | null
  empty: EmptyHours | null; noHours: boolean; left: MonthLeft | null; /** Why no schedule sets anything now. */ engine: string | null; twoClocks: boolean
  onPaint: ((on: (d: number, h: number) => boolean) => void) | null
}
/** The share of the hours without money that get more now, and the worst ones that still do not. */
export function fitOf(share: readonly (readonly number[])[], more: (d: number, h: number) => boolean): { pct: number; still: { days: number[]; hour: number } | null } | null {
  const all = share.flat().reduce((a, b) => a + b, 0)
  if (!all) return null
  const inside = share.reduce((a, r, d) => a + r.reduce((x, v, h) => x + (more(d, h) ? v : 0), 0), 0)
  // An hour of the day that most days still miss, the one with the least money first.
  const open = HOURS.map((hour) => ({ hour, days: DAYS.map((_, d) => d).filter((d) => share[d]![hour]! >= 1 && !more(d, hour)), v: share.reduce((a, r, d) => a + (more(d, hour) ? 0 : r[hour]!), 0) })).filter((x) => x.days.length >= 3).sort((a, b) => b.v - a.v)[0]
  return { pct: Math.round((inside / all) * 100), still: open ? { days: open.days, hour: open.hour } : null }
}
export function ScheduleLive({ week, levels, kit, now, auto, runs, later, empty, noHours, left, engine, twoClocks, onPaint }: ScheduleLiveProps) {
  const owns = kit.campaigns.map((c) => c.own), c = kit.currency, base = owns.reduce((a, b) => a + b, 0), seen = owns.length > 0 && !!c
  if (!kit.campaigns.length) return <div className="ads-live"><section><h4>In plain words</h4><p className="say ads-muted">Pick campaigns first. Then you see here every hour in money, and the most it can cost.</p></section></div>
  const most = week.map((r) => dayMost(r, levels, owns)), extra = most.reduce((a, v) => a + v - base, 0), n = nextChange(week, '', now), key = week[now.day]![now.hour]!, day24 = HOURS.map((i) => { const t = now.hour + i, d = (now.day + Math.floor(t / 24)) % 7; return { h: t % 24, k: week[d]![t % 24]! } }), vals = day24.map((x) => sumAt(levelOf(levels, x.k), owns))
  const more = (d: number, h: number) => { const l = levels.find((x) => x.key === week[d]![h]); return !!l && !l.dead && raises(l, owns) }, fit = empty && empty.days ? fitOf(empty.share, more) : null, painted = [...new Set(week.flat().filter(Boolean))].map((k) => levelOf(levels, k)), over = painted.filter((l) => overCount(l, kit) > 0), use = left ? (most.reduce((a, b) => a + b, 0) / 7) * left.days : 0, at = (x: { hour: number }) => (x.hour === now.hour ? 'now' : hh(x.hour))
  return (
    <div className="ads-live" aria-live="polite">
      <section><h4>In plain words, {kit.campaigns.length === 1 ? '1 campaign' : `all ${kit.campaigns.length} campaigns`}</h4>{painted.length ? moneyWords(week, levels, owns, c).map((g) => <p className="say" key={g.days}><b>{g.days}:</b> {g.text}</p>) : <p className="say">Nothing is painted yet, so nothing changes.</p>}<p className="say ads-muted">All other hours: {seen ? `${euro(base, c)}, ` : ''}each campaign’s own budget.</p></section>
      {seen && <section><h4>The most it can cost</h4><div className="ads-row ads-m-nowrap"><span className="big">{extra > 0 ? '+' : ''}{euro(Math.round(extra / 100) * 100, c)}</span><span className="ads-sub ads-grow">a week, at most. <span className="ads-keep">{euro(base * 7, c)}</span> now, up to <span className="ads-keep">{euro(Math.round((base * 7 + extra) / 100) * 100, c)}</span> with this schedule.</span></div>
        <div className="ads-mix" role="img" aria-label={`Own budget ${euro(base * 7, c)}, on top at most ${euro(Math.max(0, extra), c)}`}><i style={{ flex: base * 7, '--lv': 'var(--nds-viz-neutral)' } as CSSProperties} /><i style={{ flex: Math.max(0, extra), '--lv': 'var(--nds-viz-cat-3)' } as CSSProperties} /></div>
        {left && (use > left.cents ? <Warn>{marketName(left.market)} has <b>{euro(left.cents, c)}</b> left for {left.month}. These campaigns can use up to {euro(Math.round(use / 100) * 100, c)}: more than that.</Warn> : <Ok>{marketName(left.market)} has <b>{euro(Math.round(left.cents / 100) * 100, c)}</b> left for {left.month}. These campaigns can use at most {euro(Math.round(use / 100) * 100, c)} of it.</Ok>)}</section>}
      <section><h4>The next 24 hours</h4><div className="ads-day24" role="img" aria-label={`Levels of the next 24 hours: ${day24.map((x) => `${hh(x.h)} ${levelOf(levels, x.k).name}`).filter((_, i) => i === 0 || day24[i]!.k !== day24[i - 1]!.k).join(', ')}`}>{day24.map((x, i) => <i key={i} className={i === 0 ? 'now' : ''} style={{ '--lv': levelOf(levels, x.k).color } as CSSProperties} title={`${hh(x.h)} ${levelOf(levels, x.k).name}`} />)}</div>
        <div className="ads-axis"><span>now {hh(now.hour)}</span>{[6, 12, 18, 23].map((i) => <span key={i}>{hh((now.hour + i) % 24)}</span>)}</div>
        {seen && <><Sparkline values={vals} label="Budget of all campaigns, next 24 hours" shape="step" format={(v) => euro(v, c)} fluid height={34} domain={[0, null]} /><span className="ads-small ads-muted">{Math.min(...vals) === Math.max(...vals) ? `${euro(vals[0], c)} a day` : `Between ${euro(Math.min(...vals), c)} and ${euro(Math.max(...vals), c)} a day`}</span></>}</section>
      <section><h4>Is there money when buyers come?</h4>{fit ? <><div className="ads-row ads-m-nowrap"><span className="big">{fit.pct}%</span><span className="ads-sub ads-grow">of the hours without money (seen on {many(empty!.days, 'day')}) now get more</span></div>{fit.still && <div className="ads-row tight ads-small ads-sub ads-m-nowrap"><span className="ads-grow">Still empty: {dayWords(fit.still.days)} {hh(fit.still.hour)}</span>{onPaint && <Button size="xs" onClick={() => onPaint((d, h) => h === fit.still!.hour && fit.still!.days.includes(d))}>Paint it too</Button>}</div>}</>
        : <span className="ads-sub">{noHours ? 'Not known: these campaigns have no numbers by hour in 60 days.' : !empty ? 'Reading…' : empty.days ? 'Yes: these campaigns did not run out of money.' : 'Not known yet: Nexus has not watched these campaigns for a full day.'}</span>}</section>
      <section><h4>Good to know</h4>
        {engine && auto && <Warn><b>It will wait.</b> {engine}</Warn>}
        {!auto ? <span className="ads-check ok"><ShieldCheck size={14} aria-hidden /><span>The schedule is <b>Off</b>: it is saved and moves no money.</span></span> : later ? <Ok>It is on, and starts on <b>{later}</b>.</Ok> : <Warn><b>{runs ? 'It runs now. The new week counts within 15 minutes after you save.' : 'It starts within 15 minutes after you press Create.'}</b>{seen && painted.length > 0 && <> In this hour {key ? `${euro(base, c)} → ${euro(vals[0], c)}` : `${euro(base, c)}, as now`}{n && `, then ${whenWords(now, n) === at(n) ? hh(n.hour) : whenWords(now, n)}: ${euro(sumAt(levelOf(levels, n.key), owns), c)}`}.</>}</Warn>}
        {over.length ? <Warn><b>{over.map((l) => l.name).join(', ')}</b> is more than a budget may move in one day ({dayLimitWords(kit.limit, signOf(c))}). Nexus would send <b>nothing</b>, and the old budget stays. Choose a smaller step. (Planned: cut it to the limit.)</Warn> : <Ok>All levels are inside the day limit ({dayLimitWords(kit.limit, signOf(c))}). Other rules and schedules count in it too.</Ok>}
        <Ok>Amazon counts a budget for the whole day. If more is spent when the own budget comes back, the ads stop until the new day.</Ok>
        <Ok>All hours here are Rome time. The budget day of Amazon starts at 01:00 in winter and 02:00 in summer.{twoClocks && ' Now this schedule counts the days of Amazon; with hours in it, it counts from 00:00 in Rome.'}</Ok>
        <Ok>Giving a budget back does not count for the day limit. A budget you change by hand stays: the schedule steps back.</Ok></section>
    </div>
  )
}
