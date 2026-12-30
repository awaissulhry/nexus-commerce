/**
 * An alert in the words of a person: one sentence, what it costs, and what each button does. The health number, and when to warn.
 * Pure (`alert.vitest.test.ts`). The alerts come from `GET /advertising/today/alerts`, with the numbers their sentences are made of.
 */
import { JUST_MOVED_DAYS } from '../_parts/money/justMoved'
import type { AdsTodayAlert, AdsTodayAlerts, AdsTodayChoice, AdsTodayHealth, AdsTodayHold, AdsTodayTrouble } from '@nexus/shared/ads-today'
import { marketName } from '../_where/whereModel'
import { count, dayWords, money, percent, whenWords } from '../campaigns/_manager/format'
import { listOf, plural, valueWords } from '../_today/values'
import { campaignPage } from '../_shared/campaignPage'

export const TROUBLE: Readonly<Record<AdsTodayTrouble, string>> = {
  no_sale: 'Clicks, no sale', too_expensive: 'Too expensive', spend_jump: 'Spend jump', sales_drop: 'Sales drop', month_budget: 'Month budget', month_goes_on: 'Not stopped at the month limit', still_paused: 'Still paused by Nexus', out_of_budget: 'Out of budget', sold_out: 'Sold out', buy_box: 'Buy box lost', old_stock: 'Old stock', still_low: 'Still low',
  ebay_over_limit: 'Over your highest rate', ebay_over_earn: 'Rate over what it earns', ebay_fees_jump: 'Fees jump', ebay_clicks_fell: 'Fewer people click', ebay_ended: 'Ended at the shop', changed_there: 'Changed at the shop', not_compared: 'Not compared',
}
const num = (a: AdsTodayAlert, k: string): number | null => (typeof a.facts[k] === 'number' ? (a.facts[k] as number) : null)
const eur = (a: AdsTodayAlert, k: string, whole = true): string => money(num(a, k), a.currency, whole)
/** What it is about: the product, else its one campaign, else its market. */
export const aboutOf = (a: AdsTodayAlert): string => a.product?.name ?? (a.campaigns.length === 1 ? a.campaigns[0]!.name : a.market ? marketName(a.market) : a.channel === 'ebay' ? 'eBay' : 'Amazon')
const clock = (m: number | null): string => (m == null ? '' : `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`)
const inCampaigns = (a: AdsTodayAlert) => (a.campaigns.length === 1 ? `the campaign “${a.campaigns[0]!.name}”` : `${a.campaigns.length} campaigns`)
const KIND_THERE: Readonly<Record<string, [string, string]>> = { budget: ['a budget', 'budgets'], ad_rate: ['a rate', 'rates'], ad_removed: ['an ad', 'ads'] }

/** The name of the trouble beside one alert. A campaign that waits for a choice is not "still paused by Nexus": nobody knows who did it. */
export const troubleOf = (a: AdsTodayAlert): string => (a.trouble === 'still_paused' && num(a, 'asks') ? 'Waits for you' : TROUBLE[a.trouble])
export function titleOf(a: AdsTodayAlert): string {
  const p = aboutOf(a), n = num(a, 'n') ?? a.campaigns.length
  // Money hidden from this person: the trouble by its name alone.
  if (a.choices.length === 0) return `${troubleOf(a)}: ${p}`
  switch (a.trouble) {
    case 'no_sale': return `${p}: ${eur(a, 'cost')} spent, no sale`
    case 'too_expensive': { const s = num(a, 'sales'), c = num(a, 'cost'); return `${p} costs too much${s && c ? `: ACoS ${percent((c / s) * 100, 0)}` : ''}${num(a, 'goal') != null ? `, the goal is ${percent(num(a, 'goal'), 0)}` : ''}` }
    case 'spend_jump': { const c = num(a, 'cost') ?? 0, b = num(a, 'beforeCost') ?? 0; return `${p}: the ads cost ${b ? `${(c / b).toFixed(1)} times as much` : 'much more'}` }
    case 'sales_drop': { const s = num(a, 'sales') ?? 0, b = num(a, 'beforeSales') ?? 0; return s ? `${p}: sales from ads fell by ${percent(100 - (s / (b || 1)) * 100, 0)}` : `${p}: no sale from ads any more` }
    case 'month_budget': return `${p} uses up its month budget on ${dayWords(`${a.facts.month}-${String(num(a, 'endDay') ?? 1).padStart(2, '0')}`)}`
    case 'month_goes_on': return `${p} is at its month limit, but Brands and Display go on`
    case 'still_paused': return num(a, 'asks') ? (n === 1 ? `“${a.campaigns[0]?.name ?? p}” is off and waits for you` : `${n} campaigns in ${a.market ? marketName(a.market) : 'Amazon'} are off and wait for you`) : n === 1 ? `“${a.campaigns[0]?.name ?? p}” is still paused by Nexus` : `${n} campaigns in ${a.market ? marketName(a.market) : 'Amazon'} are still paused by Nexus`
    case 'out_of_budget': return n === 1 ? `A campaign that sells in ${p} runs out of money` : `${n} campaigns that sell in ${p} run out of money`
    case 'sold_out': return `${p} is sold out, but its ads still cost money`
    case 'still_low': return `${p} is back in stock, but its bids are still low`
    case 'buy_box': return `${p}: another seller has the buy box`
    case 'old_stock': return `${p} has old stock at Amazon`
    case 'ebay_over_limit': return `eBay raised ${n === 1 ? 'a rate' : `${n} rates`} over your limit of ${percent(num(a, 'limit'), 1)}`
    case 'ebay_over_earn': return `${n === 1 ? 'A rate is' : `${n} rates are`} higher than the ${n === 1 ? 'listing earns' : 'listings earn'}`
    case 'ebay_fees_jump': return `eBay ad fees in ${p} were ${num(a, 'times') ?? 'many'} times a usual day`
    case 'ebay_clicks_fell': return `Fewer people click your eBay ads in ${p}`
    case 'ebay_ended': return `“${p}” ended at eBay, not here`
    case 'changed_there': { const w = KIND_THERE[String(a.facts.kind)] ?? ['a value', 'values']; return n === 1 ? `Somebody changed ${w[0]} at eBay${a.facts.about ? `: ${a.facts.about}` : ''}` : `Somebody changed ${n} ${w[1]} at eBay ${a.market ? marketName(a.market) : ''}`.trim() }
    case 'not_compared': return num(a, 'hours') == null ? 'Nexus never compared itself with Amazon' : `Nexus and Amazon were not compared for ${num(a, 'hours')} hours`
  }
}
export function textOf(a: AdsTodayAlert): string {
  const days = num(a, 'days') ?? 7, n = num(a, 'n') ?? a.campaigns.length, markets = (num(a, 'markets') ?? 1) > 1 ? ` in ${num(a, 'markets')} markets` : ''
  if (a.choices.length === 0) return 'You may not see the money of the ads, so the numbers stay hidden.'
  switch (a.trouble) {
    case 'no_sale': return `${count(num(a, 'clicks'))} clicks in ${days} days in ${inCampaigns(a)}${markets}, and nobody bought.`
    case 'too_expensive': return `${eur(a, 'cost')} of ads brought ${eur(a, 'sales')} of sales in ${days} days, in ${inCampaigns(a)}${markets}. ${a.facts.goalFrom === 'nexus' ? 'You set no goal, so Nexus takes 50%.' : num(a, 'goal') == null ? 'Each campaign is over its own goal.' : ''}`.trim()
    case 'spend_jump': return `${eur(a, 'cost')} in ${days} days, ${eur(a, 'beforeCost')} in the ${days} days before. It sold ${eur(a, 'sales')}.`
    case 'sales_drop': return `${eur(a, 'sales')} in ${days} days, ${eur(a, 'beforeSales')} in the ${days} days before. The ads cost ${eur(a, 'cost')}. A price, the stock, or a change of the ads can be the reason.`
    case 'month_budget': return `${eur(a, 'spent')} of ${eur(a, 'budget')} are spent. At ${eur(a, 'perDay')} a day the money does not last until the end of the month.${num(a, 'stops') ? ` “Stop at the limit” is on: then its bids go very low${num(a, 'pauses') ? `, and ${plural(num(a, 'pauses')!, 'campaign')} of Brands and Display ${num(a, 'pauses') === 1 ? 'is' : 'are'} paused` : ''}.${num(a, 'goesOn') && !num(a, 'pauses') ? ' Sponsored Brands and Display do not stop.' : ''}` : ''}`
    case 'month_goes_on': {
      const them = n === 1 ? 'it' : 'them', they = `${plural(n, 'campaign')} ${n === 1 ? 'goes' : 'go'} on, for about ${eur(a, 'perDay', false)} a day`, head = `${eur(a, 'spent')} are spent, the limit is ${eur(a, 'budget')}.`
      if (num(a, 'pauses') === 1) return `${head} Nexus pauses Brands and Display there, but ${they}: somebody switched ${them} on again, or Nexus may not change ${them}. Pause ${them} at Amazon if the money must stop.`
      return `${head} Very low bids do not stop Sponsored Brands and Display: ${they}. ${num(a, 'pauses') === 0 ? 'Switch on “Pause Brands at the limit” in the Budget Manager' : `Pause ${them} at Amazon`} if the money must stop.`
    }
    case 'still_paused': return num(a, 'asks') ? `Amazon gave no answer when Nexus switched ${n === 1 ? 'it' : 'them'} at the month limit, so Nexus does not know if a person switched ${n === 1 ? 'it' : 'them'} off. ${n === 1 ? 'It stays' : 'They stay'} off until you choose: switch ${n === 1 ? 'it' : 'them'} on, or leave ${n === 1 ? 'it' : 'them'} off.` : `Nexus paused ${n === 1 ? 'it' : 'them'} at the month limit. That is over for more than a day, but Amazon does not have ${n === 1 ? 'it' : 'them'} on again. Nexus asks on by itself.`
    case 'out_of_budget': return `Their day budget was used up ${num(a, 'most') == null ? 'on more days than one' : `on up to ${num(a, 'most')} of the last ${num(a, 'of') ?? 14} days`}${num(a, 'first') != null ? `, the first one at ${clock(num(a, 'first'))}` : ''}. After that nobody sees them until midnight.`
    case 'sold_out': return `${inCampaigns(a).replace(/^./, (x) => x.toUpperCase())} ${a.campaigns.length === 1 ? 'has' : 'have'} nothing else to sell. ${a.facts.next ? `The next delivery is planned for ${dayWords(String(a.facts.next))}.` : 'Nexus knows of no delivery on its way.'}`
    case 'still_low': return `${count(num(a, 'units'))} pieces are there. ${inCampaigns(a).replace(/^./, (x) => x.toUpperCase())} ${a.campaigns.length === 1 ? 'was' : 'were'} put low${a.facts.by ? ` by “${a.facts.by}”` : ''}, and nobody gave the old bids back.`
    case 'buy_box': return 'While somebody else has the buy box, your ads are not shown.'
    case 'old_stock': return 'These pieces cost more for each month they lie there.'
    case 'ebay_over_limit': return `“${a.campaigns[0]?.name ?? ''}” has a rate that eBay moves. The highest one is ${percent(num(a, 'most'), 1)} now. Your limit is changed in the campaign.`
    case 'ebay_over_earn': return `In “${a.campaigns[0]?.name ?? ''}” a sale costs more than it earns: the worst rate is ${num(a, 'worst') ?? 'some'} points too high.`
    case 'ebay_fees_jump': return `${eur(a, 'fees', false)} yesterday, ${eur(a, 'usual', false)} on a usual day.`
    case 'ebay_clicks_fell': return `${percent(num(a, 'now'), 2)} of the views became a click yesterday, ${percent(num(a, 'usual'), 2)} on a usual day.`
    case 'ebay_ended': return `It ended on ${dayWords(String(a.facts.day))}. Its listings have no ads from this campaign any more.`
    case 'changed_there': return 'Nexus set another value before. Put the value of Nexus back, or keep the one at eBay: then Nexus works on from there.'
    case 'not_compared': return 'So a change that somebody made at Amazon would not be seen here. Nexus compares again by itself.'
  }
}
const MONEY_UNDER: Readonly<Partial<Record<AdsTodayTrouble, string>>> = { no_sale: 'without a sale', too_expensive: 'over the goal', spend_jump: 'more than before', month_budget: 'missing at the end', month_goes_on: 'until the month ends', sold_out: 'for nothing, 7 days', ebay_fees_jump: 'more than a usual day' }
export const moneyOf = (a: Pick<AdsTodayAlert, 'moneyCents' | 'currency' | 'trouble'>): { sum: string; under: string } => (a.moneyCents == null ? { sum: '–', under: 'cannot be counted' } : { sum: money(a.moneyCents, a.currency, true), under: MONEY_UNDER[a.trouble] ?? '' })
export const sinceOf = (a: AdsTodayAlert, days: number): string => (a.since ? `Since ${whenWords(a.since).replace(/ \d\d:\d\d$/, '')}` : a.trouble === 'month_budget' || a.trouble === 'month_goes_on' ? 'This month' : a.trouble === 'out_of_budget' ? 'In 14 days' : `In ${days} days`)
/** "Italy and Germany", "Amazon Italy". */
export const whereOf = (a: AdsTodayAlert): string => (a.market ? marketName(a.market) : a.trouble === 'not_compared' ? 'All markets' : 'More markets')

// ── what a button does ──────────────────────────────────────────────────────────────────────────

const goesOnRepair = (one: boolean, off = false): string => off ? '“Pause Brands at the limit” is off for this market. Switch it on in the Budget Manager, and Nexus pauses them at its next look. If they may go on, there is nothing to do.' : (one ? 'Nexus cannot stop it. “Open the page” shows which campaign it is. Pause it at Amazon to stop it. If it may go on, there is nothing to do.' : 'Nexus cannot stop them. “Open the page” shows which campaigns these are. Pause them at Amazon to stop them. If they may go on, there is nothing to do.')
export function repairWords(a: AdsTodayAlert, c: AdsTodayChoice): { label: string; says: string } {
  const n = c.lines.length, one = c.lines[0], some = (k: number, x: string) => plural(k, x), low = c.lines.reduce((s, l) => s + (typeof l.next?.v === 'number' && typeof l.now?.v === 'number' ? l.next.v - l.now.v : 0), 0)
  switch (c.repair) {
    case 'bids_low': return { label: `Put ${some(n, 'campaign')} very low`, says: 'The ads stay on and cost almost nothing. The old bids are kept, and you can give them back.' }
    case 'bids_down': return a.channel === 'ebay' ? { label: `Lower ${some(n, 'rate')}`, says: 'Each rate goes down to what its listing earns before ads.' } : { label: `Lower ${some(n, 'bid')} by 20%`, says: 'Only keywords over the goal, with enough clicks to say so. Never past a limit of yours. You may be seen a little less.' }
    case 'give_back': return { label: `Give ${some(n, 'campaign')} the old bids back`, says: 'The bids of before the stop come back.' }
    case 'budget_more': return { label: `More budget for ${some(n, 'campaign')}`, says: `Up to ${money(low, a.currency, true)} a day more in all. It is spent only when people click.` }
    case 'budget_down': return a.trouble === 'month_budget' ? { label: `Slow down ${aboutOf(a)}`, says: 'Every day budget goes down by 30%, your limit for one day. If it is still too much tomorrow, this alert comes back.' } : { label: `Lower ${some(n, 'budget')} by 30%`, says: 'They may cost less a day. The bids stay.' }
    case 'month_more': return { label: `Give the month ${valueWords(one?.next, a.currency)}`, says: `The month budget goes from ${valueWords(one?.now, a.currency)} to ${valueWords(one?.next, a.currency)}, so the ads stay on. The change stays in Nexus.` }
    case 'block': return { label: 'Block searches that only cost…', says: 'Negative targeting lists the searches of these campaigns that never sold. You choose there.' }
    case 'drift_back': return { label: n === 1 ? (one!.next?.v === 'ad' ? 'Put the ad back' : `Back to ${valueWords(one!.next, a.currency)}`) : `Put ${n} values back`, says: 'eBay gets the value of Nexus again.' }
    case 'drift_keep': return { label: n === 1 ? (one!.now?.v === 'gone' ? 'Leave it without an ad' : `Keep ${valueWords(one!.now, a.currency)}`) : `Keep ${n} values of eBay`, says: 'It becomes your wish, and Nexus works on from there. Nothing is sent.' }
    case 'look': return { label: 'Look at it…', says: a.trouble === 'month_goes_on' ? goesOnRepair(num(a, 'n') === 1, num(a, 'pauses') === 0) : a.trouble === 'still_paused' ? num(a, 'asks') ? '“Open the page” shows them. Press “Switch it on” or “Leave it off” there.' : '“Open the page” shows them. Press “Bring back” there, or switch them on at Amazon.' : outWords(c, a.trouble) || 'Nexus cannot repair this alone: it needs you.' }
  }
}
/** What is not in the list of a repair, and why. '' when nothing is missing. */
export function outWords(c: AdsTodayChoice, trouble: AdsTodayTrouble | null = null): string {
  const { other = 0, limit = 0, lately = 0 } = c.out ?? {}, bids = c.repair === 'bids_down' || (c.repair === 'look' && trouble === 'too_expensive'), what = (k: number) => plural(k, bids ? 'keyword' : 'campaign'), up = c.repair === 'budget_more' || (c.repair === 'look' && trouble === 'out_of_budget')
  return [other > 0 && `${what(other)} of Sponsored Brands or Display ${other === 1 ? 'is' : 'are'} not in it: change ${other === 1 ? 'it' : 'them'} at Amazon.`, limit > 0 && `${what(limit)} ${limit === 1 ? 'is' : 'are'} not in it: ${limit === 1 ? 'it cannot' : 'they cannot'} go ${up ? 'higher' : 'lower'} inside your own limits.`, lately > 0 && `${what(lately)} ${lately === 1 ? 'was' : 'were'} ${up ? 'raised' : 'lowered'} in the last ${JUST_MOVED_DAYS} days: the numbers do not show it yet.`].filter(Boolean).join(' ')
}
/** The head of the number that explains a line. */
export const MORE_HEAD: Readonly<Record<NonNullable<AdsTodayChoice['more']>, string>> = { acos: 'ACoS', cost: 'Ads cost', clicks: 'Clicks', sales: 'Sales', limit: 'At most', empty_at: 'Empty at' }
/** A repair that writes something here (not a way to another page). */
export const writes = (c: AdsTodayChoice): boolean => c.repair !== 'look' && c.repair !== 'block' && c.lines.length > 0 && !c.held
/** It cannot wait for a Stop: very low bids go at once, the old bids come back at once, and eBay takes everything at once. */
export const atOnce = (a: Pick<AdsTodayAlert, 'channel'>, c: AdsTodayChoice): boolean => a.channel === 'ebay' || c.repair === 'bids_low' || c.repair === 'give_back'
export const firstRepair = (a: AdsTodayAlert): AdsTodayChoice | null => a.choices.find(writes) ?? null
/** What "Repair all" holds. Slowing down a market is a choice of the person, so it is never in it; so is keeping what somebody changed. */
export const inAll = (a: AdsTodayAlert): AdsTodayChoice | null => (a.trouble === 'month_budget' ? null : a.choices.find((c) => writes(c) && c.repair !== 'month_more' && c.repair !== 'drift_keep') ?? null)

const RULES = '/marketing/ads/rules-automation', ONLY = (ids: readonly { id: string }[]) => ids.map((c) => encodeURIComponent(c.id)).join(',')
/** The page where it is looked at. */
export function pageOf(a: AdsTodayAlert): string {
  const one = a.campaigns.length === 1 ? a.campaigns[0]!.id : null
  if (a.channel === 'ebay') return one ? campaignPage('ebay', one) : '/marketing/ads/campaigns?chs=ebay'
  switch (a.trouble) {
    case 'month_budget': return '/marketing/ads/budget-manager'
    case 'still_paused': return `/marketing/ads/budget-manager?win=paused${a.market ? `&market=${encodeURIComponent(a.market)}` : ''}`
    case 'month_goes_on': return num(a, 'pauses') === 0 ? `/marketing/ads/budget-manager?open=${encodeURIComponent(`amazon-${a.market}`)}` : `/marketing/ads/campaigns?level=campaigns&kind=sb,sd&status=on&chs=amazon${a.market ? `&mks=${encodeURIComponent(a.market)}` : ''}`
    case 'out_of_budget': return `${RULES}/budget`
    case 'not_compared': return '/marketing/ads/settings?tab=trust'
    default: return one ? campaignPage('amazon', one) : `/marketing/ads/campaigns${a.product ? `?product=${encodeURIComponent(a.product.id)}` : ''}`
  }
}
export const blockHref = (a: AdsTodayAlert): string => `${RULES}/negative-targeting?show=wasting${a.campaigns.length ? `&campaign=${ONLY(a.campaigns.slice(0, 50))}` : ''}`
export const whyHref = (a: AdsTodayAlert): string => `/marketing/ads/changelog?${a.product ? `product=${encodeURIComponent(a.product.id)}` : `campaign=${encodeURIComponent(a.campaigns[0]?.id ?? '')}`}`

// ── the health ──────────────────────────────────────────────────────────────────────────────────

export interface Pull { id: string; label: string; n: number; each: number; most: number; note: string; loss: number }
/**
 * One number of 100: what pulls it down, one trouble counted once. A part that did not answer is left out, and then the number is too
 * good: `unread` says which.
 */
export function healthOf(alerts: AdsTodayAlerts | null, health: AdsTodayHealth | null): { now: number; pulls: Pull[]; unread: string[] } | null {
  if (!alerts) return null
  const open = alerts.alerts.filter((a) => !a.mark || a.mark.state === 'seen'), of = (t: AdsTodayTrouble) => open.filter((a) => a.trouble === t), names = (xs: readonly string[]) => listOf([...new Set(xs)].slice(0, 3)) + (new Set(xs).size > 3 ? ' …' : '')
  const serious = open.filter((a) => a.serious), look = open.filter((a) => !a.serious), holds = health?.holds ?? null, sold = holds?.filter((h) => h.trouble === 'sold_out') ?? [], old = holds?.filter((h) => h.trouble === 'old_stock') ?? [], empty = of('out_of_budget').reduce((n, a) => n + a.campaigns.length, 0), rules = health?.rules ?? null
  const pull = (id: string, one: string, many: string, n: number, each: number, most: number, note: string): Pull => ({ id, label: n === 1 ? one : many, n, each, most, note, loss: Math.min(most, n * each) })
  const pulls = [
    pull('serious', 'serious alert', 'serious alerts', serious.length, 6, 30, names(serious.map(aboutOf))), pull('look', 'alert to look at', 'alerts to look at', look.length, 2, 15, names(look.map(aboutOf))), pull('sold', 'product with ads, sold out', 'products with ads, sold out', sold.length, 5, 25, names(sold.map((h) => h.product.name))),
    pull('empty', 'campaign that runs out of money', 'campaigns that run out of money', empty, 3, 15, ''), pull('old', 'product with old stock', 'products with old stock', old.length, 2, 10, names(old.map((h) => h.product.name))),
    pull('alone', 'missing: no rule runs alone', 'missing: no rule runs alone', rules && rules.steps.AUTO === 0 ? 1 : 0, 8, 8, ''), pull('looks', 'thing more: over 100 looks of rules failed', 'over 100 looks of rules failed', rules && rules.failed > 100 ? 1 : 0, 7, 7, ''),
  ].filter((p) => p.n > 0)
  const unread = [...alerts.unread, ...(health ? health.unread : ['stock and helpers'])]
  return { now: Math.max(0, 100 - pulls.reduce((n, p) => n + p.loss, 0)), pulls, unread }
}
/** What pulls it down most, in a few words: the tile says it without a press. */
const PULL: Readonly<Record<string, string>> = { serious: 'serious alerts', look: 'alerts to look at', sold: 'sold out', empty: 'no money left', old: 'old stock', alone: 'no rule runs alone', looks: 'looks that failed' }
export function pullWords(pulls: readonly Pull[]): string {
  const by = [...pulls].sort((x, y) => y.loss - x.loss), more = by.length - 2
  return by.slice(0, 2).map((p) => `−${p.loss} ${PULL[p.id] ?? p.label}`).join(', ') + (more > 0 ? `, and ${more} more` : '')
}
export const healthWords = (n: number): string => (n >= 80 ? 'Good' : n >= 50 ? 'Needs a look' : 'Bad')

// ── stock ───────────────────────────────────────────────────────────────────────────────────────

export const HOLD: Readonly<Record<AdsTodayHold['trouble'], { word: string; tone: 'danger' | 'warning' | 'info' | 'positive' }>> = { sold_out: { word: 'Sold out', tone: 'danger' }, back: { word: 'Back in stock', tone: 'positive' }, ends_soon: { word: 'Ends soon', tone: 'warning' }, buy_box: { word: 'Buy box lost', tone: 'warning' }, sizes_gone: { word: 'Sizes gone', tone: 'warning' }, old_stock: { word: 'Old stock', tone: 'info' } }
const HOLD_SHORT: Readonly<Record<AdsTodayHold['trouble'], string>> = { sold_out: 'sold out', back: 'may have the bids back', ends_soon: 'ending soon', buy_box: 'without the buy box', sizes_gone: 'with sizes gone', old_stock: 'with old stock' }
/** What is wrong with the products of the card, each kind that there is with its number. Pure. */
export const holdsWords = (holds: ReadonlyArray<Pick<AdsTodayHold, 'trouble'>>): string => listOf((Object.keys(HOLD_SHORT) as Array<AdsTodayHold['trouble']>).flatMap((k) => { const n = holds.filter((h) => h.trouble === k).length; return n ? [`${n} ${HOLD_SHORT[k]}`] : [] }))
export const stockWords = (h: AdsTodayHold): string => (h.units == null ? 'Not known' : h.trouble === 'old_stock' && h.oldUnits ? `${count(h.oldUnits)} old of ${count(h.units)}` : h.daysLeft != null && h.units > 0 ? `${count(h.units)}, about ${plural(h.daysLeft, 'day')}` : count(h.units))
export const nextWords = (h: AdsTodayHold): string => (h.next ? `${dayWords(h.next.day)}${h.next.units ? `, ${count(h.next.units)}` : ''}` : 'None known')

// ── when to warn me ─────────────────────────────────────────────────────────────────────────────

type Say = Array<string | 'n'>
export interface LimitWords { trouble: AdsTodayTrouble; group: 'Money' | 'Products' | 'eBay' | 'Nexus'; /** `n`: the box with the number. */ say: Say; unit?: { before?: '€'; after?: string }; /** What the person writes, times this, is what is kept. */ times?: number; min: number; max: number }
export const LIMITS: readonly LimitWords[] = [
  { trouble: 'no_sale', group: 'Money', say: ['A campaign spent', 'n', 'or more and sold nothing'], unit: { before: '€' }, times: 100, min: 1, max: 10_000 },
  { trouble: 'too_expensive', group: 'Money', say: ['ACoS over the goal, and serious from', 'n', 'the goal'], unit: { after: '×' }, min: 1, max: 20 },
  { trouble: 'spend_jump', group: 'Money', say: ['The ads cost more than', 'n', 'the days before'], unit: { after: '×' }, min: 1.1, max: 20 },
  { trouble: 'sales_drop', group: 'Money', say: ['Sales are under', 'n', 'of the days before'], unit: { after: '%' }, min: 1, max: 99 },
  { trouble: 'month_budget', group: 'Money', say: ['A market will be over its month budget by', 'n', 'or more'], unit: { after: '%' }, min: 0, max: 500 },
  { trouble: 'month_goes_on', group: 'Money', say: ['A market is at its month limit, and Brands or Display go on'], min: 0, max: 0 },
  { trouble: 'still_paused', group: 'Money', say: ['Nexus paused a campaign at the month limit, and it is not on again a day after, or it waits for your choice'], min: 0, max: 0 },
  { trouble: 'out_of_budget', group: 'Money', say: ['A campaign that sells is empty on', 'n', 'of 14 days'], min: 1, max: 14 },
  { trouble: 'sold_out', group: 'Products', say: ['A product is sold out, and its ads go on'], min: 0, max: 0 }, { trouble: 'still_low', group: 'Products', say: ['A product is back, and its bids are still low'], min: 0, max: 0 },
  { trouble: 'buy_box', group: 'Products', say: ['Another seller has the buy box'], min: 0, max: 0 }, { trouble: 'old_stock', group: 'Products', say: ['Pieces lie at Amazon longer than', 'n', 'days'], min: 90, max: 730 },
  { trouble: 'ebay_over_limit', group: 'eBay', say: ['eBay raised a moving rate over the limit you set'], min: 0, max: 0 }, { trouble: 'ebay_over_earn', group: 'eBay', say: ['A rate is higher than the listing earns before ads'], min: 0, max: 0 },
  { trouble: 'ebay_fees_jump', group: 'eBay', say: ['The fees of yesterday are', 'n', 'a usual day'], unit: { after: '×' }, min: 1.1, max: 50 }, { trouble: 'ebay_clicks_fell', group: 'eBay', say: ['Clicks for 100 views fell under', 'n', 'of a usual day'], unit: { after: '%' }, min: 1, max: 99 },
  { trouble: 'ebay_ended', group: 'eBay', say: ['A campaign ended in the last', 'n', 'days, and not in Nexus'], min: 1, max: 30 },
  { trouble: 'changed_there', group: 'Nexus', say: ['Somebody changed a budget, a rate or an ad at eBay'], min: 0, max: 0 }, { trouble: 'not_compared', group: 'Nexus', say: ['Nexus and Amazon were not compared for', 'n', 'hours'], min: 7, max: 720 },
]
/** What a person wrote, as it is kept; null: it is no number that this limit takes. */
export function limitOf(l: LimitWords, text: string): number | null {
  const s = text.trim().replace(',', '.'), n = Number(s)
  return !/^\d+(\.\d+)?$/.test(s) || n < l.min || n > l.max ? null : Math.round(n * (l.times ?? 1) * 100) / 100
}
export const limitText = (l: LimitWords, n: number | null): string => (n == null ? '' : String(n / (l.times ?? 1)))

/** The helpers of the chosen shops. One of them is of eBay, all others work on Amazon: with only one shop chosen the others say nothing about it. */
const helpersFor = <T extends { id: string }>(list: readonly T[], shops: { amazon: boolean; ebay: boolean }): T[] => (shops.amazon === shops.ebay ? [...list] : list.filter((h) => (h.id === 'ebay') === shops.ebay))
/** What is said of the helpers, and what their trouble takes from the health, is of the chosen shops. */
export const ofShops = (h: AdsTodayHealth | null, shops: { amazon: boolean; ebay: boolean }): AdsTodayHealth | null => (h?.helpers ? { ...h, helpers: helpersFor(h.helpers, shops) } : h)
