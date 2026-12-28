'use client'

/** "What this does", beside the plan while it is made: in words, the next 24 hours, does it fit the hours that sell, what it touches. */
import { useMemo, type CSSProperties } from 'react'
import { AlertTriangle, Check, ShieldCheck } from 'lucide-react'
import { Sparkline } from '@/design-system/components'
import { Skeleton } from '@/design-system/primitives'
import { AdsLink, marketName } from '../../../_frame'
import type { Touch, Writes } from '../_data/plan'
import { hourGrid, missedHours, shareIn } from '../_model/hourNumbers'
import { clickCosts, levelIn, levelSays, nameInText, pushes, type Level, type PriceKit } from '../_model/levels'
import { at, DAYS, hh, levelThatRuns, next24, weekWords, type Moment, type Week } from '../_model/week'
import { colour } from './bits'

/** With fewer days of numbers than this, nobody can say yet which hours sell. */
const ENOUGH_DAYS = 14
const low = (s: string) => `${s.charAt(0).toLowerCase()}${s.slice(1)}`
const n = (v: number, one: string) => `${v.toLocaleString('en-GB')} ${v === 1 ? one : `${one}s`}`

export function InWords({ week, rest, levels, prices }: { week: Week; rest: string; levels: readonly Level[]; prices?: PriceKit }) {
  const other = levelIn(levels, rest)
  return (
    <>
      {weekWords(week).map((g) => <p className="say" key={g.days}><b>{g.days}:</b> {g.parts.length ? g.parts.map((p, i) => <span key={p.from}>{i > 0 && ', '}{nameInText(levelIn(levels, p.key).name)} <span className="ads-keep">{p.words}</span></span>) : 'nothing painted'}</p>)}
      <p className="say ads-muted">All other hours: {nameInText(other.name)}{prices && ` (${low(levelSays(other, prices.money ?? ((c) => (c / 100).toFixed(2))))})`}.</p>
    </>
  )
}

export interface PlanLiveProps {
  week: Week; rest: string; levels: readonly Level[]; prices: PriceKit
  now: Moment; auto: boolean
  /** Low hours that do not work (`lostLowHours`). */
  lost: ReadonlySet<string>
  campaigns: number
  touch: { data: Touch | null; error: string | null; loading: boolean }
  writes: { data: Writes | null; error: string | null; loading: boolean }
  /** Why no plan sets anything now; null when they do. */
  engine: string | null
}
export function PlanLive({ week, rest, levels, prices, now, auto, lost, campaigns, touch, writes, engine }: PlanLiveProps) {
  const push = (d: number, h: number) => pushes(levelIn(levels, at(week, rest, d, h)))
  const grid = useMemo(() => hourGrid(touch.data?.hours.cells), [touch.data])
  const next = next24(week, rest, now), costs = next.map((x) => clickCosts(levelIn(levels, levelThatRuns(week, rest, lost, x.day, x.hour)), prices.normal ?? 0))
  const known = prices.money && prices.normal != null, fit = shareIn(grid, push), missed = missedHours(grid, push), t = touch.data
  const enough = !!t && t.hours.daysWithData >= ENOUGH_DAYS && fit.orders != null
  const w = writes.data, day = (v: number) => Math.round(v / 7), bidChanges = w ? day(w.byKind.suppress + w.byKind.restore) + day(w.byKind.base) : 0
  const why = [...new Set(t?.closed.map((c) => c.why))]
  return (
    <div className="ads-live" aria-live="polite">
      <section><h4>In plain words</h4><InWords week={week} rest={rest} levels={levels} prices={prices} /></section>
      <section>
        <h4>The next 24 hours</h4>
        <div className="ads-day24" role="img" aria-label={`Levels of the next 24 hours: ${next.map((x) => `${hh(x.hour)} ${levelIn(levels, x.key).name}`).filter((_, i) => i === 0 || next[i]!.key !== next[i - 1]!.key).join(', ')}`}>{next.map((x, i) => <i key={i} className={i === 0 ? 'now' : ''} style={colour(levelIn(levels, x.key))} title={`${hh(x.hour)} ${levelIn(levels, x.key).name}`} />)}</div>
        <div className="ads-axis"><span>now {hh(now.hour)}</span>{[6, 12, 18, 23].map((i) => <span key={i}>{hh((now.hour + i) % 24)}</span>)}</div>
        {known && <><Sparkline values={costs} label="Price of a click, next 24 hours" shape="step" format={prices.money!} fluid height={34} domain={[0, null]} />
          <div className="ads-row tight ads-small ads-muted"><span>A click costs {Math.min(...costs) === Math.max(...costs) ? `about ${prices.money!(costs[0]!)}` : `${prices.money!(Math.min(...costs))} to ${prices.money!(Math.max(...costs))}`}</span></div></>}
      </section>
      <section>
        <h4>Does it fit the hours that sell?</h4>
        {!campaigns ? <p className="ads-sub">Add campaigns, then Nexus can say it.</p>
          : touch.error && !t ? <p className="ads-sub">The hours could not be read. Nexus tries again every minute.</p>
          : !t ? <Skeleton width="70%" height={18} />
          : !enough ? <p className="ads-sub">Not enough days yet. Nexus can say it after 2 full weeks with orders.</p>
          : (
            <>
              <div className="ads-row"><span className="big">{fit.orders}%</span><span className="ads-sub ads-grow">of orders came in the {fit.hours} hours where you push (last {t.hours.weeks} weeks)</span></div>
              <div className="ads-mix" role="img" aria-label={`${fit.orders}% inside`}><i style={{ flex: fit.orders!, '--lv': 'var(--nds-viz-good)' } as CSSProperties} /><i style={{ flex: 100 - fit.orders!, '--lv': 'var(--nds-viz-track)' } as CSSProperties} /></div>
              {missed.length > 0 && <p className="ads-small ads-sub">Good hours you do not push: {missed.map((m, i) => <span key={i}>{i > 0 && ', '}<b>{DAYS[m.day]} {hh(m.hour)}</b>, {n(m.orders, 'order')}</span>)}</p>}
              {fit.hours > 0 && fit.spend != null && fit.sales != null && <p className="ads-small ads-sub">The push hours take <b>{fit.spend}%</b> of the spend and bring <b>{fit.sales}%</b> of the sales.</p>}
            </>
          )}
      </section>
      <section>
        <h4>What it touches</h4>
        {!campaigns ? <span className="ads-sub">No campaign yet.</span> : t ? (
          <>
            <span className="ads-check ok"><ShieldCheck size={14} aria-hidden /><span><b>{n(t.campaigns, 'campaign')}</b> · {n(t.adGroups, 'ad group')} · {n(t.bids, 'keyword')}{t.markets.length ? `, ${t.campaigns > 1 && t.markets.length === 1 ? 'all ' : ''}in ${t.markets.map(marketName).join(' and ')}` : ''}.{!t.closed.length && !t.test && ' Nexus may write to all of them.'}</span></span>
            {t.closed.length > 0 && <div className="ads-check warn"><AlertTriangle size={14} aria-hidden /><span>Nexus <b>may not change {t.closed.length} of the {t.campaigns}</b>: {t.closed.slice(0, 3).map((c) => c.name).join(', ')}{t.closed.length > 3 && ` and ${t.closed.length - 3} more`}. The plan does nothing there. {why.length === 1 ? why[0] : ''}<br /><AdsLink className="ads-link" href="/settings/advertising">Let Nexus in</AdsLink></span></div>}
            {t.archived > 0 && <span className="ads-check warn"><AlertTriangle size={14} aria-hidden /><span>{n(t.archived, 'campaign')} {t.archived === 1 ? 'is' : 'are'} archived: a plan does nothing there.</span></span>}
          </>
        ) : touch.error ? <span className="ads-sub">It could not be read. Nexus tries again every minute.</span> : <Skeleton width="80%" />}
        {campaigns > 0 && (w ? <span className="ads-check ok"><Check size={14} aria-hidden /><span>About <b>{w.perDay.toLocaleString('en-GB')} changes a day</b> go to Amazon, only when an hour changes level: {bidChanges.toLocaleString('en-GB')} for bids down and back, {day(w.byKind.placement).toLocaleString('en-GB')} for the places.</span></span>
          : writes.error ? <span className="ads-sub">How many changes it sends could not be counted now.</span> : <Skeleton width="80%" />)}
        <span className="ads-check ok"><Check size={14} aria-hidden /><span>Campaigns are never paused. When you stop the plan, every bid comes back. The place % stays as it was last.</span></span>
        {!auto && <span className="ads-check warn"><AlertTriangle size={14} aria-hidden /><span>The plan is <b>Off</b>: it is saved and sets nothing.</span></span>}
        {auto && (t?.test || engine) && <span className="ads-check warn"><AlertTriangle size={14} aria-hidden /><span>{t?.test ? 'Amazon is in test mode: the plan runs, and nothing goes to Amazon.' : engine}</span></span>}
      </section>
    </div>
  )
}
