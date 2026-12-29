'use client'

/** The month budgets of the chosen markets: how much is spent, where the month ends, what stops. The same read as the Budget Manager. */
import { useState } from 'react'
import { sideBySide } from '../_parts/words'
import { ArrowRight, CirclePause } from 'lucide-react'
import type { AdsMonthAnswer } from '@nexus/shared/ads-month'
import { cpcHere, type EbayDashboard } from './ebay'
import { StageBar } from '@/design-system/charts/stage-bar'
import { Button, InfoTip, Skeleton, Tag } from '@/design-system/primitives'
import { AdsLink } from '../_frame'
import { dayWords, guardWords, lineOf, monthName, placeWords, sums, sumWords, withoutPlan, type MonthLine, withoutMoney } from '../budget-manager/_model/month'
import { Card } from '../_parts/Card'
import { euro0, many, pct } from '../_parts/money/format'
import { NotRead } from '../_parts/states'
import { useRead, type Read } from '../rules-automation/dayparting/_data/api'
import { seesCost } from '../campaigns/_manager/overview'
import { NEEDS_MONEY } from '../_shared/whole'
import { shopsOf, type PartProps } from './parts'

const FIRST = 6
export function MonthCard({ where, summary, go, put, month, held }: PartProps & { month: Read<AdsMonthAnswer>; held: string | null }) {
  const s = shopsOf(where), m = month.data, [all, setAll] = useState(false), ebay = useRead<EbayDashboard>(go && s.ebay ? '../ebay-ads/dashboard' : null), blind = withoutMoney(m?.rows ?? []), lines = m && !blind ? m.rows.filter((r) => where.has(r.channel, r.market) && !r.tag).map((r) => lineOf(r, {}, m)) : [], name = m ? monthName(m.month) : '', channels = [s.amazon && 'Amazon', s.ebay && 'eBay'].filter(Boolean).join(' and ')
  const looks = summary.data?.channels.filter((c) => !c.hasOwnShop && c.numbers.cost?.length) ?? [], caps = sums(lines, (l) => l.cap), spent = sums(lines, (l) => (l.cap ? l.row.spendCents : null)), one = caps.length === 1 && spent.length === 1 && caps[0]!.currency === spent[0]!.currency, with_ = lines.filter((l) => l.cap), begun = m ? withoutPlan(lines, (l) => l.budget).filter((l) => l.row.last.budgetCents != null) : []
  const ends = with_.reduce((a, l) => a + (l.look.endsCents ?? l.row.spendCents ?? 0), 0), cpc = cpcHere(ebay.data, where.has)
  const lane = (key: string, title: string, l: { cap: number; spent: number | null; end: number | null; currency: string | null; bad?: { word: string; tone: 'danger' | 'warning' } | null; stopped?: boolean }) => {
    const over = !!l.bad
    return <div className="ads-o-lane" key={key}><div className="h"><b>{title}</b><span>{l.spent == null ? '–' : euro0(l.spent, l.currency)} of {euro0(l.cap, l.currency)}</span></div>
      <StageBar variant="meter" label={`Month budget ${title}`} size="sm" max={Math.max(1, l.cap / 100)} format={(v) => euro0(v * 100, l.currency)} markers={m ? [{ at: (l.cap / 100) * (m.done / m.days), label: 'Today' }] : undefined} segments={[{ id: 's', label: 'spent', value: (l.spent ?? 0) / 100, tone: over || l.stopped ? 'bad' : 'good' }]} wordsText={`${l.spent == null ? 'Not known yet' : euro0(l.spent, l.currency)} of ${euro0(l.cap, l.currency)}`}
        words={l.bad ? <span className="ads-row tight" style={{ gap: 6 }}><Tag tone={l.bad.tone}>{l.bad.word}</Tag>{l.end != null && !l.stopped && <span>would end at {euro0(l.end, l.currency)}</span>}</span> : l.end == null ? <>Known after the first day</> : l.end > l.cap ? <>Just fits: ends at about {euro0(l.end, l.currency)}</> : <>Fits. Ends at about {euro0(l.end, l.currency)}</>} /></div>
  }
  const bad = (l: MonthLine) => (l.row.stopped ? { word: 'Stopped: very low bids', tone: 'danger' as const } : l.row.heldSince ? { word: 'Nexus stopped, the ads go on', tone: 'warning' as const } : l.fits ? null : l.stops ? { word: l.look.emptyDay && m ? `Stops ${dayWords(m.month, l.look.emptyDay)}` : 'Stops', tone: 'danger' as const } : { word: `${euro0(l.look.overCents, l.row.currency)} over`, tone: 'warning' as const })
  const shown = all ? with_ : with_.slice(0, FIRST)
  return (
    <Card title="Month budget" sub={channels ? `${channels}.${m ? ` Today is day ${Math.min(m.days, m.done + 1)} of ${m.days}.` : ''}` : 'Google and Meta keep their own budgets.'} right={<AdsLink className="ads-link ads-small" href="/marketing/ads/budget-manager">Budget Manager <ArrowRight size={12} aria-hidden style={{ display: 'inline', verticalAlign: '-1px' }} /></AdsLink>}>
      {looks.length > 0 && <p className="ads-small ads-sub">{looks.map((c) => c.label).join(' and ')} keep their own budgets. Nexus only reads them: {looks.every((c) => seesCost(c.numbers)) ? sideBySide(looks.flatMap((c) => c.numbers.cost!.map((x) => euro0(x.spendCents!, x.currency)))) : '–'} in {many(summary.data!.window.days, 'day')}.</p>}
      {!channels ? null : month.error && !m ? <NotRead what="The month budgets" onRetry={() => void month.again()}>They are as before, and the helpers go on.</NotRead> : !m ? <Skeleton width="100%" height={180} /> : blind ? <p className="ads-sub">{NEEDS_MONEY}. Its budgets are hidden from you; the helpers go on.</p> : <>
        {begun.length > 0 && <p className="ads-check warn"><span><b>{name} has begun: {many(begun.length, 'market has', 'markets have')} no budget.</b> {guardWords(begun)} <AdsLink className="ads-link" href="/marketing/ads/budget-manager">Copy last month…</AdsLink></span></p>}
        {!with_.length ? <p className="ads-sub">No month budget is set here. <AdsLink className="ads-link" href="/marketing/ads/budget-manager">Set the first one</AdsLink></p> : <div className="ads-o-lanes">
          {with_.length > 1 && (one ? lane('all', where.choice.markets === null && where.choice.places === null ? 'All markets' : 'Together', { cap: caps[0]!.cents, spent: spent[0]!.cents, end: m.done ? ends : null, currency: caps[0]!.currency, bad: ends > caps[0]!.cents * 1.01 ? { word: `${euro0(ends - caps[0]!.cents, caps[0]!.currency)} over`, tone: 'warning' } : null }) : <div className="ads-o-lane"><div className="h"><b>All markets</b><span>{sumWords(spent)} of {sumWords(caps)}</span></div></div>)}
          {shown.map((l) => lane(l.id, placeWords(l.row), { cap: l.cap!, spent: l.row.spendCents ?? null, end: l.look.lineCents, currency: l.row.currency, bad: bad(l), stopped: !!l.row.stopped }))}</div>}
        {with_.length > FIRST && <span><Button size="sm" variant="link" onClick={() => setAll(!all)}>{all ? 'Show fewer' : `Show ${with_.length - FIRST} more`}</Button></span>}
        {where.only('ebay') && <div><Button size="sm" heldReason={held} onClick={() => put({ win: 'ebay-pause' })}><CirclePause size={13} aria-hidden /> Pause the eBay campaigns…</Button></div>}
        <p className="ads-small ads-sub">{with_.length > 0 && 'The small line is where the money should be today. '}{s.ebay && with_.some((l) => l.row.standing) && <>At 100% Nexus stops in that eBay market until the next month. <b>The ads go on</b> and may cost more. </>}{cpc && <>By day, eBay: the keyword campaigns have {sideBySide(cpc.money.map((x) => euro0(x.dailyBudgetCents, x.currency)))} together, yesterday {cpc.money.length === 1 && cpc.money[0]!.dailyBudgetCents ? pct(((cpc.money[0]!.ydayFeesCents ?? 0) / cpc.money[0]!.dailyBudgetCents) * 100) : sideBySide(cpc.money.map((x) => euro0(x.ydayFeesCents, x.currency)))} used.{cpc.limitedCount > 0 && <> <AdsLink className="ads-link" href="/marketing/ads/campaigns?level=campaigns&hide=budget_yesterday">{many(cpc.limitedCount, 'was', 'were')} almost empty</AdsLink>.</>} <InfoTip tip="eBay may spend up to 2 times a day budget on one day; in a month never more than 30.4 times." /></>}</p>
      </>}
    </Card>
  )
}
