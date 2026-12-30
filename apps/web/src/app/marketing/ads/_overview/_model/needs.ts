/**
 * The plan of the day: what needs a person now, the most serious first, each with the one thing that repairs it. Pure
 * (`needs.vitest.test.ts`). It is made of reads that other pages have too, so a number here is the number there. A part that could not
 * be read is said: the page never says "all good" when it does not know.
 */
import { adsMonthPlus, type AdsMonthAnswer } from '@nexus/shared/ads-month'
import type { AdsOverviewGaps } from '@nexus/shared/ads-overview'
import type { AdsTodayAlert } from '@nexus/shared/ads-today'
import { backWords, lineOf, dayWords, goesOnWords, guardWords, haltOf, haltWords, keptOffWords, listWords, monthName, notFitting, placeWords, willPause, withoutPlan, type MonthLine } from '../../budget-manager/_model/month'
import { euro0, many, pct } from '../../_parts/money/format'
import { leavesWords, limitsFrom } from '../../_shared/leaves'

export type NeedIcon = 'money' | 'low' | 'block' | 'rate' | 'cost' | 'ad' | 'empty'
export interface Need {
  id: string
  tone: 'danger' | 'warning' | 'success'
  icon: NeedIcon
  title: string
  text: string
  /** What it costs, in one short number and what that number is. */
  money: string | null
  under: string | null
  /** The button that does it, or opens where it is done. */
  yes: { label: string; href?: string; win?: string }
  look?: string
}
/** `ready`: how many of them one press can stop; the others wait for a yes, or something holds them. */
export interface Waste { n: number; money: string | null; ready: number; days: number | null; first: { text: string; clicks: number } | null }
/** null: could not be read; undefined: it is still read, or it is not asked here. */
export interface NeedParts { month?: AdsMonthAnswer | null; waste?: Waste | null; gaps?: AdsOverviewGaps | null; empty?: number | null; /** The alerts are read: what they say themselves is not said a second time here. */ alerts?: boolean }

const BM = '/marketing/ads/budget-manager'
export function needsOf(p: NeedParts, near: (channel: string, market: string | null) => boolean): Need[] {
  const out: Need[] = [], m = p.month
  if (m) {
    const lines = m.rows.filter((r) => near(r.channel, r.market)).map((r) => lineOf(r, {}, m)).filter((l) => !l.row.tag), name = monthName(m.month), first = dayWords(adsMonthPlus(m.month, 1), 1)
    const begun = withoutPlan(lines, (l) => l.budget).filter((l) => l.row.last.budgetCents != null)
    if (begun.length) out.push({ id: 'month-none', tone: 'danger', icon: 'money', title: `${name} has begun: ${listWords(begun.map((l) => placeWords(l.row)))} ${begun.length === 1 ? 'has' : 'have'} no budget`, text: guardWords(begun), money: null, under: null, yes: { label: 'Set the budget…', href: BM } })
    for (const l of lines.filter((x) => haltOf(x.row))) out.push({ id: `stopped-${l.id}`, tone: 'danger', icon: 'low', title: `The money of ${placeWords(l.row)} is spent`, text: `${m.engine.state === 'stopped' ? `${haltWords([l.row])}. ${backWords(first, m.engine.state)}` : `${haltWords([l.row], first)}.`} ${keptOffWords([l.row])} ${goesOnWords([l.row], true)}`.replace(/ +/g, ' ').trim(), money: euro0(l.cap, l.row.currency), under: 'spent', yes: { label: 'Raise the budget…', href: `${BM}?open=${encodeURIComponent(l.id)}` }, look: haltOf(l.row)!.low ? `${BM}?tab=campaigns&f=low` : `${BM}?win=paused&market=${encodeURIComponent(l.id)}` })
    for (const l of notFitting(lines).filter((x) => !(p.alerts && x.row.channel === 'AMAZON' && x.cap === x.budget)).sort((a, b) => (b.look.overCents ?? 0) - (a.look.overCents ?? 0))) out.push(monthNeed(l, m.month, first))
  }
  const over = p.gaps?.rates?.over ?? 0, worst = p.gaps?.rates?.worst
  if (over && !p.alerts) out.push({ id: 'rates', tone: 'danger', icon: 'rate', title: `${over === 1 ? '1 eBay rate is' : `${over} eBay rates are`} over what the listing leaves for ads`, text: worst && (worst.ratePct === undefined || worst.earnsPct === undefined) ? `Like “${short(worst.name)}”. Each sale with an ad loses money.` : worst ? `Like “${short(worst.name)}”: the rate is ${pct(worst.ratePct, 1)}. ${leavesWords(limitsFrom(worst.earnsPct, worst.earnsTax)!)} Each sale with an ad loses money.` : 'Each sale with an ad loses money.', money: String(over), under: over === 1 ? 'rate' : 'rates', yes: { label: 'Look at the rates…', href: '/marketing/ads/campaigns?chs=ebay&level=ads' } })
  if (p.empty && !p.alerts) out.push({ id: 'empty', tone: 'warning', icon: 'empty', title: `${many(p.empty, 'campaign')} ${p.empty === 1 ? 'has' : 'have'} no money left today`, text: 'Their day budget is used up. Their ads are not shown until midnight.', money: String(p.empty), under: p.empty === 1 ? 'campaign' : 'campaigns', yes: { label: 'Look at the budgets…', href: `${BM}?tab=campaigns&f=empty` } })
  if (p.waste?.n) out.push({ id: 'waste', tone: 'warning', icon: 'block', title: `${many(p.waste.n, 'search or keyword', 'searches and keywords')} brought clicks and no sale`, text: p.waste.first ? `Like “${short(p.waste.first.text)}”: ${many(p.waste.first.clicks, 'click')}, nobody bought.` : 'People clicked, and nobody bought.', money: p.waste.money, under: p.waste.money && p.waste.days ? `in ${p.waste.days} days` : null, ...(p.waste.ready ? { yes: { label: 'Stop them…', win: 'block' }, look: `${WASTE_PAGE}?show=wasting` } : { yes: { label: 'Look at them', href: `${WASTE_PAGE}?show=wasting` } }) })
  const gap = (id: string) => p.gaps?.gaps.find((g) => g.id === id), cost = gap('cost'), costs = (cost?.amazon ?? 0) + (cost?.ebay ?? 0), ads = gap('no_ad')?.ebay ?? 0
  if (costs) out.push({ id: 'cost', tone: 'warning', icon: 'cost', title: `${many(costs, 'product cost is', 'product costs are')} missing`, text: 'Without it Nexus cannot know if an ad earns, and no rule changes these alone.', money: String(costs), under: costs === 1 ? 'cost' : 'costs', yes: { label: 'Enter costs…', win: 'gap-cost' } })
  if (ads) out.push({ id: 'no_ad', tone: 'success', icon: 'ad', title: `${many(ads, 'eBay listing is', 'eBay listings are')} for sale without an ad`, text: 'You pay only when one sells.', money: String(ads), under: ads === 1 ? 'listing' : 'listings', yes: { label: 'Start their ads…', win: 'gap-no_ad' } })
  return out
}
/** The market that is stopped says itself that Brands and Display go on: its alert is not shown beside it. */
export const saysIt = (needs: readonly Need[], a: Pick<AdsTodayAlert, 'trouble' | 'channel' | 'market'>): boolean => a.trouble === 'month_goes_on' && needs.some((n) => n.id === `stopped-${a.channel}-${a.market}`)
export const WASTE_PAGE = '/marketing/ads/rules-automation/negative-targeting'
const short = (s: string) => (s.length > 46 ? `${s.slice(0, 44).trimEnd()}…` : s)
function monthNeed(l: MonthLine, month: string, first: string): Need {
  const who = placeWords(l.row), day = l.look.emptyDay ? dayWords(month, l.look.emptyDay) : null, base = { id: `month-${l.id}`, icon: 'money' as const, money: euro0(l.look.overCents, l.row.currency), yes: { label: 'Look at the budget…', href: `${BM}?open=${encodeURIComponent(l.id)}` } }
  if (l.stops) return { ...base, tone: 'danger', title: `${who} runs out of money${day ? ` on about ${day}` : ''}`, text: `Then Nexus puts its bids very low until ${first}${willPause(l.row)}. ${goesOnWords([l.row])}`.trim(), under: 'missing' }
  return { ...base, tone: 'warning', title: `${who} goes over its month budget`, text: l.held ? 'Nexus may only read it, so it cannot stop it.' : l.row.standing ? 'At the limit only Nexus stops. The ads go on.' : 'Nothing stops it there.', under: 'over' }
}

const COUNT = ['', 'One thing needs', 'Two things need', 'Three things need', 'Four things need', 'Five things need', 'Six things need']
/** The sentence on top. `more`: there are others behind the ones that stand here; `done`: all of these are done; `unread`: parts that did not answer; `reading`: parts that are still on their way. */
export function planHead(needs: number, earns: boolean | null, o: { unread: readonly string[]; reading: boolean; more?: boolean; done?: boolean }): string {
  const start = earns ? 'Your ads earn money. ' : ''
  if (needs && o.done) return o.more ? 'These are done. The rest can wait a little.' : 'All done. Your ads are in good hands.'
  if (needs && o.more) return `${start}${needs === 1 ? 'Start with this one.' : `Start with these ${['', '', 'two', 'three', 'four', 'five'][needs] ?? needs}.`}`
  if (needs) return `${start}${COUNT[needs] ?? `${needs} things need`} you today.`
  if (o.reading) return `${start}Nexus looks what needs you today.`
  return o.unread.length ? `${start}What needs you today, Nexus could not read.` : `${start}Nothing needs you here today.`
}
