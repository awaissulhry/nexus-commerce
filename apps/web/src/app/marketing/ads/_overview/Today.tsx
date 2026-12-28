'use client'

/** Today so far, hour by hour, for Amazon. The other channels tell a day later: there it is yesterday. And: did what Nexus did alone help? */
import { Fragment, useCallback } from 'react'
import { ArrowRight, RefreshCw } from 'lucide-react'
import type { AdsOverviewToday } from '@nexus/shared/ads-overview'
import type { AdsTodayJudge } from '@nexus/shared/ads-today'
import { DayBars } from '@/design-system/charts/day-bars'
import { StageBar } from '@/design-system/charts/stage-bar'
import { Button, InfoTip, Skeleton } from '@/design-system/primitives'
import { AdsLink, marketName } from '../_frame'
import { euro, euro0, int, many, pct } from '../_parts/money/format'
import { useRead } from '../rules-automation/dayparting/_data/api'
import { mainCurrency } from './_model/numbers'
import { salesOfDay } from './ebay'
import { asked, shopsOf, type PartProps } from './parts'
import { seesCost } from '../campaigns/_manager/overview'
import { NEEDS_MONEY } from '../_shared/whole'
import { Fig } from '../_parts/money/Tiles'

const clock = (iso: string) => new Date(iso).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })
export function Today({ where, summary, go }: PartProps) {
  const s = shopsOf(where), read = useRead<AdsOverviewToday>(go && s.amazon ? `overview/today?${asked(where, null)}` : null, { every: 600_000 }), again = useCallback(() => void read.again(), [read.again]), t = read.data
  if (!s.amazon) return <Yesterday where={where} summary={summary} />
  const m = t?.money[0], weekday = t ? new Date(`${t.day}T12:00:00Z`).toLocaleDateString('en-GB', { weekday: 'long', timeZone: 'UTC' }) : '', others = t?.money.slice(1) ?? [], top = t?.markets.slice(0, 4) ?? [], place = where.places.filter((p) => p.channel.toUpperCase() === 'AMAZON'), one = place.length === 1 && place[0]!.market ? ` ${marketName(place[0]!.market)}` : ''
  return (
    <section aria-label="Today so far">
      <div className="ads-o-hd"><h3>Today so far</h3><span className="ads-small ads-sub">Amazon{one}{t?.until ? `, until ${clock(t.until)}` : ''}</span><InfoTip tip="Amazon tells us each hour, about one hour late. eBay tells us the day after. This block always shows today; the rest of the page follows the dates above." /><Button size="xs" variant="quiet" aria-label="Read today again" title="Read today again" onClick={again}><RefreshCw size={13} aria-hidden /></Button></div>
      {read.error && !t ? <p className="ads-sub">The hours could not be read. <Button size="sm" variant="link" onClick={again}>Try again</Button></p> : !t ? <Skeleton width="100%" height={150} />
        : m && t.until && m.spendCents === undefined ? <><div className="ads-o-trio"><span><em>Orders</em><b>{int(t.orders)}</b><i>from {many(t.clicks, 'click')}</i></span><span><em>Seen</em><b>{int(t.views)}</b><i>times today</i></span></div><p className="ads-small ads-sub">{NEEDS_MONEY}: the cost and the sales are hidden from you.</p></>
        : !m || !t.until ? <p className="ads-sub">Amazon has told no hour of today yet. {m?.usualDayCents !== undefined ? `Last ${weekday} the whole day cost ${euro0(m.usualDayCents, m.currency)}.` : ''}</p> : <>
          <div className="ads-o-trio"><span><em>Ads cost</em><b><Fig>{euro0(m.spendCents, m.currency)}</Fig></b><i>last {weekday} {euro0(m.usualCents, m.currency)}</i></span><span><em>Sales from ads</em><b><Fig>{euro0(m.salesCents, m.currency)}</Fig></b><i>late sales come later</i></span><span><em>Orders</em><b>{int(t.orders)}</b><i>from {many(t.clicks, 'click')}</i></span></div>
          <DayBars height={76} labels={{ idle: 'Point at an hour to see its cost.', idleTouch: 'Tap an hour to see its cost.' }} label={`Ads cost by hour today, ${euro0(m.spendCents, m.currency)}`} start="0:00" end="23:00" marker={nextHour(m.hours)} days={m.hours.map((h) => ({ id: `h${h.h}`, value: (h.spendCents ?? h.usualCents ?? 0) / 100, label: `${h.h}:00: ${euro(h.spendCents ?? h.usualCents, m.currency)}${h.spendCents == null ? ` last ${weekday}` : ''}` }))} />
          {others.length > 0 && <p className="ads-small ads-sub">Beside it: {others.map((o) => `${euro0(o.spendCents, o.currency)} of ads, ${euro0(o.salesCents, o.currency)} of sales`).join('; ')}.</p>}
          <p className="ads-small ads-sub">{many(t.views, 'view')}, ACoS {m.salesCents ? pct(((m.spendCents ?? 0) / m.salesCents) * 100) : 'not yet'}.{top.length > 1 && ` Views by market: ${top.map((x) => `${marketName(x.market)} ${pct(x.pct)}`).join(', ')}.`} <AdsLink className="ads-link" href="/marketing/ads/reporting">By the hour</AdsLink></p>
        </>}
    </section>
  )
}
const nextHour = (hours: AdsOverviewToday['money'][number]['hours']) => { const next = hours.find((h) => h.spendCents == null); return next ? { at: `h${next.h}`, label: 'Now', forecastLabel: 'last week' } : undefined }

/** eBay, Google and Meta tell a day after it is over. */
function Yesterday({ where, summary }: Pick<PartProps, 'where' | 'summary'>) {
  const s = summary.data, d = [...(s?.days ?? [])].reverse().find((x) => x.numbers.clicks != null || x.numbers.cost?.length), cur = s ? mainCurrency(s) : 'EUR', names = where.places.length ? [...new Set(where.places.map((p) => p.channel.toUpperCase()))].map((c) => (c === 'EBAY' ? 'eBay' : c === 'GOOGLE' ? 'Google' : c === 'META' ? 'Meta' : c)).join(' and ') : 'eBay', ebay = where.only('ebay'), costs = d && !seesCost(d.numbers) ? [{ currency: cur, spendCents: null }] : d?.numbers.cost?.length ? d.numbers.cost : [{ currency: cur, spendCents: 0 }], sales = salesOfDay(d?.sales ?? [])
  return (
    <section aria-label="The newest day">
      <div className="ads-o-hd"><h3>{d && d.date === s?.days.at(-1)?.date ? 'Yesterday' : 'The newest day'}</h3><span className="ads-small ads-sub">{names}{d ? `, ${new Date(`${d.date}T12:00:00Z`).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', timeZone: 'UTC' })}` : ''}</span></div>
      {!s ? summary.error ? <p className="ads-sub">It could not be read.</p> : <Skeleton width="100%" height={70} /> : !d ? <p className="ads-sub">No day of these places was read yet.</p>
        : <div className="ads-o-trio"><span><em>{ebay ? 'Ad fees' : 'Ads cost'}</em><b>{costs.map((c, i) => <Fragment key={c.currency}>{i ? ' ' : ''}<Fig>{`${i ? '+ ' : ''}${euro0(c.spendCents, c.currency)}`}</Fig></Fragment>)}</b><i>{ebay ? 'can move for 72 hours' : 'as they count it'}</i></span><span><em>Sales with an ad</em><b>{sales.length ? sales.map((x, i) => <Fragment key={i}>{i ? ' ' : ''}<Fig>{`${i ? '· ' : ''}${x.map((y) => euro0(y.cents, y.currency)).join(' + ')}`}</Fig></Fragment>) : '–'}</b><i>{sales.length > 1 ? 'one for each channel' : ebay ? 'after any click' : 'in your own shop'}</i></span><span><em>Sold</em><b>{d.numbers.orders == null ? '–' : int(d.numbers.orders)}</b><i>from {many(d.numbers.clicks ?? 0, 'click')}</i></span></div>}
      <p className="ads-sub">{names} {/ and /.test(names) ? 'tell' : 'tells'} us {/ and /.test(names) ? 'their' : 'its'} numbers one day later, and never by the hour. For Amazon you see today by the hour.</p>
    </section>
  )
}

/** Counted by the page Suggestions: the same read, so the same number. */
export function Helped({ where, go }: Pick<PartProps, 'where' | 'go'>) {
  const s = shopsOf(where), read = useRead<AdsTodayJudge>(go && s.amazon ? 'today/judge' : null), c = read.data?.counts, all = c ? c.better + c.same + c.worse + c.few : 0, to = (help: string) => `/marketing/ads/suggestions?view=alone&help=${help}`
  return (
    <section aria-label="Did Nexus help?">
      <div className="ads-o-hd"><h3>Did Nexus help?</h3>{s.amazon && <span className="ads-small ads-sub">Amazon, all markets</span>}<InfoTip tip="Only for what Nexus did alone. A week after each change of a bid, budget or place it compares 3 full days before and after. “Too few” = under 20 clicks or €10." /></div>
      {!s.amazon ? <p className="ads-sub">{s.ebay ? 'eBay is not judged yet. Planned: 30 days after each change of a rate.' : 'Nexus changes nothing there, so there is nothing to judge.'}</p> : !c ? read.error ? <p className="ads-sub">It could not be read. This does not mean that nothing got worse. <Button size="sm" variant="link" onClick={() => void read.again()}>Try again</Button></p> : <Skeleton width="100%" height={64} /> : !all ? <p className="ads-sub">Nothing was judged in {read.data!.days} days. The first answer comes a week after a change that Nexus made alone.</p> : <>
        <StageBar label={`Changes judged in ${read.data!.days} days`} size="sm" percent={false} noun="changes" linkAs={AdsLink as never} segments={[{ id: 'better', label: 'Better', value: c!.better, tone: 'good', href: to('better') }, { id: 'same', label: 'Same', value: c!.same, tone: 'neutral', href: to('same') }, { id: 'worse', label: 'Worse', value: c!.worse, tone: 'bad', href: to('worse') }, { id: 'few', label: 'Too few', value: c!.few, tone: 'warn', href: to('few') }]} />
        <AdsLink className="ads-link ads-small" href="/marketing/ads/suggestions?view=alone">See what Nexus did alone, and take it back <ArrowRight size={12} aria-hidden style={{ display: 'inline', verticalAlign: '-1px' }} /></AdsLink></>}
    </section>
  )
}
