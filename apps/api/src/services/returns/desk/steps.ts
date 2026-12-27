/**
 * Returns — which step a return is in, what stands in "The goods", "The money" and "Clock", its ONE button, and what can be lost.
 * Every list, number and window of Returns reads this file, so the number at the tab is the length of its list. PURE.
 *
 *   answer   the buyer asks, nobody answered                     way     nothing to do: it comes, or the label is out
 *   check    it is here, nobody checked it                       pay     checked, the buyer has no money yet
 *   look     lost, not seen, not sure, the wrong thing, no order done    nothing left       amazon   Amazon ships it, so Amazon does it
 *
 * The clocks and their rules are in return-clock.ts. "Can be lost" is what we could still keep, claim or take off when nobody acts
 * before the channel pays by itself. It is an estimate, never a loss that is sure.
 */
import { italianHolidays } from '@nexus/shared/fba-working-day'
import { momentWords } from '@nexus/shared/order-needs'
import { canOf, gradeName, ODDS, OUR_FAULT, placeOf, type GradeId, type Money, type OddId, type ReasonId, type ReturnClock, type ReturnFact, type ReturnVerb, type StepId, type SwapLeaves } from '@nexus/shared/returns'
import { addDays, dayOf, daysBetween, startOf } from '../../numbers/period.js'
import { channelLabel } from '../../pim/matrix-cells.js'
import type { ReturnDue } from '../return-clock.js'
import type { Goods, Money as MoneyState } from '../return-facts.js'

const HOUR = 3_600_000
const DAY = 24 * HOUR
/** Delivered, and nobody here scanned it for so long: somebody must look for it. */
export const NOT_SEEN_HOURS = 48
/** No scan of the carrier for so many days: it may be lost. */
export const NO_SCAN_DAYS = 10
/** Paid back, and the goods never came: after so many days nobody waits for them any more. */
export const NEVER_CAME_DAYS = 60
/** "I have paid it": Amazon's money list must show it after so many days. */
export const PROOF_DAYS = 3

export interface StepPiece { quantity: number; grade: GradeId | null; place: string | null; odd: OddId | null; photos: number; note: string | null }
export interface StepFacts {
  channel: string
  ships: 'US' | 'AMAZON'
  goods: Goods
  money: MoneyState
  hasOrder: boolean
  closedWhy: string | null
  closed: boolean
  buyerKeeps: boolean
  arrivalFrom: string | null
  receivedAt: Date | null
  authorizedAt: Date | null
  inTransitAt: Date | null
  lastScanAt: Date | null
  labelAt: Date | null
  labelOurs: boolean
  carrier: string | null
  pieces: readonly StepPiece[]
  reason: ReasonId
  /** The size the buyer asked for, when a person or the reader said it and it can be swapped. */
  wants: string | null
  swap: { state: string; toSize: string; fromSize: string | null; leaves: SwapLeaves; /** Its parcel left the house. */ gone?: boolean; /** Money went back on the order and nobody knows for what: a person says if the new size still goes (swap-money.ts). `on` = the day in words. */ asks?: (Money & { on: string }) | null } | null
  refund: { /** PERSON · AMAZON (Amazon paid by itself) · CHANNEL; null = not paid. */ how: string | null; confirmedAt: Date | null; amount: Money | null; error: string | null; clearNo: boolean; paidAt: Date | null } | null
  /** A person said "paid", and Amazon's list, which is newer, does not show it. */
  notProven: boolean
  disposition: string | null
  restockedAt: Date | null
  scrappedAt: Date | null
  inspectedAt: Date | null
  paid: Money | null
  toPay: Money | null
  /** null = the grades differ: each piece loses its own percent. */
  offPercent: number | null
  withShipping: boolean
}

export const cash = (m: Money): string => new Intl.NumberFormat('en-IE', { style: 'currency', currency: m.currency }).format(m.cents / 100)
/** "€279", "€109.90": in a sentence nobody needs ".00". */
export const cashShort = (m: Money): string => cash(m).replace(/\.00$/, '')

export const isOdd = (f: Pick<StepFacts, 'pieces'>): boolean => f.pieces.some((p) => p.odd)
const older = (at: Date | null, ms: number, now: Date) => !!at && now.getTime() - at.getTime() > ms
const arrived = (goods: Goods) => ['arrived', 'graded', 'in_stock', 'written_off'].includes(goods)
const MONEY_WAITS: readonly MoneyState[] = ['open', 'to_be_paid', 'unknown', 'failed']

/** Not here, and the carrier has said nothing for a long time. */
export const isLost = (f: Pick<StepFacts, 'goods' | 'lastScanAt' | 'inTransitAt'>, now: Date): boolean => f.goods === 'on_the_way' && older(f.lastScanAt ?? f.inTransitAt, NO_SCAN_DAYS * DAY, now)
/** Delivered, says the carrier or the channel, and nobody here had it in the hand. */
export const isNotSeen = (f: Pick<StepFacts, 'goods' | 'arrivalFrom' | 'receivedAt'>, now: Date): boolean => f.goods === 'arrived' && (f.arrivalFrom === 'CARRIER' || f.arrivalFrom === 'CHANNEL') && older(f.receivedAt, NOT_SEEN_HOURS * HOUR, now)

export function stepOf(f: StepFacts, now: Date): StepId {
  if (f.ships === 'AMAZON') return 'amazon'
  if (f.closed) return 'done'
  if (f.swap?.asks) return 'look'
  const waits = MONEY_WAITS.includes(f.money)
  if (f.money === 'unknown' || f.money === 'failed' || f.notProven) return 'look'
  if (!f.hasOrder && arrived(f.goods) && waits) return 'look'
  if (f.buyerKeeps) return waits ? 'pay' : 'done'
  switch (f.goods) {
    case 'requested': return 'answer'
    case 'approved': case 'on_the_way':
      if (!waits && f.money !== 'swapped' && older(f.refund?.paidAt ?? f.authorizedAt, NEVER_CAME_DAYS * DAY, now)) return 'done'
      return isLost(f, now) ? 'look' : 'way'
    case 'arrived': return isNotSeen(f, now) ? 'look' : 'check'
    case 'graded': case 'in_stock': case 'written_off': return !waits ? 'done' : isOdd(f) ? 'look' : 'pay'
    default: return 'done'
  }
}

export const dayWords = (at: Date, timeZone: string): string => new Intl.DateTimeFormat('en-GB', { timeZone, weekday: 'short', day: 'numeric', month: 'short' }).format(at).replace(',', '')
const time = (at: Date, timeZone: string) => new Intl.DateTimeFormat('en-GB', { timeZone, hour: '2-digit', minute: '2-digit' }).format(at)
const dayTime = (at: Date, timeZone: string, now: Date) => (dayOf(at, timeZone) === dayOf(now, timeZone) ? `today ${time(at, timeZone)}` : `${dayWords(at, timeZone)} ${time(at, timeZone)}`)
const many = (n: number, one: string, more = `${one}s`) => `${n} ${n === 1 ? one : more}`
const daysAgo = (at: Date, now: Date, timeZone: string) => daysBetween(dayOf(at, timeZone), dayOf(now, timeZone))
const join = (...parts: Array<string | null | undefined | false>) => parts.filter(Boolean).join(' · ') || null

const AMAZON_SAYS = (disposition: string | null): ReturnFact => {
  const d = (disposition ?? '').toUpperCase()
  if (!d) return { code: 'at_amazon', words: 'At Amazon', sub: 'Amazon checks it', tone: 'neutral' }
  return d === 'SELLABLE' ? { code: 'at_amazon', words: 'At Amazon, good', sub: 'Amazon checked it', tone: 'success' } : { code: 'at_amazon_bad', words: 'At Amazon, not good', sub: d.toLowerCase().replace(/_/g, ' '), tone: 'warning' }
}

export function goodsFact(f: StepFacts, now: Date, timeZone: string): ReturnFact {
  const is = (code: string, words: string, sub: string | null, tone: ReturnFact['tone']): ReturnFact => ({ code, words, sub, tone })
  if (f.ships === 'AMAZON') return AMAZON_SAYS(f.disposition)
  if (f.buyerKeeps) return is('kept', 'The buyer keeps it', 'no parcel comes', 'info')
  const count = f.pieces.reduce((n, p) => n + p.quantity, 0)
  const photos = f.pieces.reduce((n, p) => n + p.photos, 0)
  const note = f.pieces.find((p) => p.note?.trim())?.note?.trim() ?? null
  const odd = f.pieces.find((p) => p.odd)
  if (odd && arrived(f.goods)) {
    const words = odd.odd === 'NOTHING' ? 'Empty parcel' : odd.odd === 'PART_MISSING' ? 'Part missing' : odd.odd === 'EXTRA' ? 'Extra item inside' : 'Wrong item inside'
    return is('odd', words, join(odd.odd === 'PART_MISSING' || odd.odd === 'EXTRA' || odd.odd === 'NOTHING' ? null : ODDS[odd.odd!].toLowerCase(), photos ? many(photos, 'photo') : null), 'danger')
  }
  switch (f.goods) {
    case 'requested': return is('with_buyer', 'With the buyer', 'not sent yet', 'neutral')
    case 'approved': {
      const since = f.labelAt ?? f.authorizedAt
      const days = since ? daysAgo(since, now, timeZone) : 0
      return is('label', f.labelAt ? 'Label sent' : 'Agreed', since ? `${days === 0 ? 'today' : many(days, 'day')}, not posted` : 'not posted', days >= 10 ? 'warning' : 'neutral')
    }
    case 'on_the_way': {
      const scan = f.lastScanAt ?? f.inTransitAt
      if (isLost(f, now)) return is('lost', 'Lost on the way back?', join(f.carrier, `no scan since ${scan ? dayWords(scan, timeZone).replace(/^\w+ /, '') : 'long'}`), 'danger')
      return is('on_the_way', 'On the way', join(f.carrier, scan && `last scan ${dayWords(scan, timeZone)}`), 'info')
    }
    case 'arrived': {
      const when = join(f.carrier, f.receivedAt && dayTime(f.receivedAt, timeZone, now))
      if (!f.hasOrder) return is('whose', 'Here, whose is it?', when, 'warning')
      return isNotSeen(f, now) ? is('not_seen', 'Delivered, not seen', when, 'danger') : is('here', 'Here, not checked', when, 'warning')
    }
    case 'in_stock': {
      const back = f.pieces.filter((p) => p.place === 'SELLABLE' || !p.place).reduce((n, p) => n + p.quantity, 0)
      const grade = gradeName(f.pieces.find((p) => p.place === 'SELLABLE')?.grade ?? f.pieces[0]?.grade)?.toLowerCase()
      return is('in_stock', 'Back in stock', join(back < count ? `${back} of ${count} pieces` : null, grade, f.restockedAt && dayWords(f.restockedAt, timeZone)), 'success')
    }
    case 'written_off': return is('written_off', 'Thrown away', join(gradeName(f.pieces[0]?.grade)?.toLowerCase(), f.scrappedAt && dayWords(f.scrappedAt, timeZone)), 'neutral')
    case 'graded': {
      const place = placeOf(f.pieces.find((p) => p.place)?.place)
      const grade = f.pieces[0]?.grade ?? null
      if (place?.id === 'SELLABLE') return is('to_stock', 'Not in stock yet', `checked: ${gradeName(grade)?.toLowerCase() ?? 'no grade'}`, 'warning')
      if (!place) return is('checked', 'Checked', gradeName(grade)?.toLowerCase() ?? null, 'info')
      const bad = grade === 'DAMAGED' || grade === 'UNUSABLE'
      return is(place.id.toLowerCase(), bad ? 'Here, damaged' : place.done, join(note && note.length <= 40 ? note.replace(/\.$/, '') : gradeName(grade)?.toLowerCase(), photos ? many(photos, 'photo') : null), bad ? 'warning' : place.tone)
    }
    default: return is('stays', 'Stays with the buyer', null, 'neutral')
  }
}

const half = (percent: number) => (percent === 50 ? 'half off' : `${percent} % off`)
export function moneyFact(f: StepFacts): ReturnFact {
  const is = (code: string, words: string, sub: string | null, tone: ReturnFact['tone']): ReturnFact => ({ code, words, sub, tone })
  const name = channelLabel(f.channel)
  if (f.swap && f.swap.state === 'SENT' && f.money === 'paid') return is('paid_and_swapped', 'Paid back AND swapped', f.swap.gone ? `size ${f.swap.toSize} is gone too` : `size ${f.swap.toSize} is in Outbound: cancel it there`, 'danger')
  if (f.swap && f.swap.state === 'SENT') return is('swapped', 'Swapped', f.swap.gone ? `size ${f.swap.toSize} sent` : `size ${f.swap.toSize} is in Outbound`, 'success')
  if (f.swap?.asks) return is('swap_asks', `Does ${f.swap.toSize} still go out?`, `${cash(f.swap.asks)} went back on this order`, 'warning')
  if (f.swap && f.swap.state === 'KEPT' && f.money !== 'paid') return is('swap_kept', `Swap: ${f.swap.toSize} is kept`, `leaves when ${f.swap.fromSize ?? 'the old one'} is ${f.swap.leaves === 'HERE' ? 'here' : 'posted'}`, 'info')
  if (f.closed) return is('closed', 'Closed, not paid', f.closedWhy, 'neutral')
  if (!f.hasOrder && f.ships === 'US') return is('no_order', 'Not known', 'no order yet', 'warning')
  switch (f.money) {
    case 'paid': {
      const amount = f.refund?.amount ? cash(f.refund.amount) : null
      if (f.notProven) return is('not_proven', 'You said: paid', `${name} does not show it`, 'danger')
      if (f.refund?.how === 'PERSON') return is('said', 'You said: paid', amount, 'success')
      const byAmazon = f.refund?.how === 'AMAZON'
      const less = f.refund?.amount && f.paid && f.refund.amount.cents < f.paid.cents ? ` of ${cash(f.paid)}` : ''
      return is('paid', byAmazon ? 'Paid by Amazon' : 'Paid back', amount && `${amount}${less}`, 'success')
    }
    case 'unknown': return is('unknown', 'Not known', `no answer from ${name}`, 'danger')
    case 'failed': return is('failed', 'Failed', f.refund?.error?.replace(/^eBay rejected refund: /, '').slice(0, 80) || `${name} said no`, 'danger')
    case 'to_be_paid': return is('to_be_paid', 'To be paid', f.toPay ? `${cash(f.toPay)} in ${canOf(f.channel).page}` : `in ${canOf(f.channel).page}`, 'warning')
    case 'none': return f.ships === 'AMAZON' ? is('amazon_pays', 'Amazon pays', 'nothing to do for us', 'neutral') : is('none', 'Nothing to pay', null, 'neutral')
    default: {
      const checked = ['graded', 'in_stock', 'written_off'].includes(f.goods) || f.buyerKeeps
      if (checked && f.toPay) return is('open', 'Not paid back', `${cash(f.toPay)} ${f.offPercent === null ? 'to pay, by each grade' : f.offPercent ? `to pay, ${half(f.offPercent)}` : f.withShipping ? 'with shipping' : 'to pay'}`, 'neutral')
      return is('open', 'Not paid back', f.paid ? `${cash(f.paid)} was paid` : null, 'neutral')
    }
  }
}

// ── Clock ───────────────────────────────────────────────────────────

/** Saturday, Sunday and the holidays of Italy: nobody is here. */
export function weAreClosed(at: Date, timeZone: string): boolean {
  const day = dayOf(at, timeZone)
  const weekday = new Date(`${day}T00:00:00Z`).getUTCDay()
  return weekday === 0 || weekday === 6 || italianHolidays(Number(day.slice(0, 4))).some((h) => h.day === day)
}
/** The first moment of the next Monday. */
export function nextMonday(now: Date, timeZone: string): Date {
  const today = dayOf(now, timeZone)
  const weekday = new Date(`${today}T00:00:00Z`).getUTCDay()
  return startOf(addDays(today, ((8 - weekday) % 7) || 7), timeZone)
}
export const endsToday = (at: Date, now: Date, timeZone: string) => dayOf(at, timeZone) <= dayOf(now, timeZone)

function thenWords(f: StepFacts, due: ReturnDue, daysLeft: number): string {
  const full = f.paid ? cashShort(f.paid) : null
  if (f.money === 'unknown') return 'Do not pay two times'
  // Late: it is no forecast any more.
  if (daysLeft < 0) return { amazon_answer: 'A claim can come any day', amazon_auto_refund: 'Amazon can have paid by itself', ebay_answer: 'The buyer can ask eBay now', ebay_refund: 'eBay can pay it by itself now', etsy_answer: 'A case can come any day', law_refund: 'Law: the 14 days are over' }[due.code]
  switch (due.code) {
    case 'amazon_answer': return full ? `Then a claim over ${full}` : 'Then an A-to-z claim'
    case 'amazon_auto_refund': return f.goods === 'arrived' ? 'Then Amazon pays, no claim' : `Then Amazon pays ${full ?? 'in full'}`
    case 'ebay_answer': return OUR_FAULT.includes(f.reason) ? `Then eBay pays ${full ? `${full} in full` : 'in full'}` : 'Then the buyer can ask eBay'
    case 'ebay_refund': return `Then eBay pays ${full ? `${full} in full` : 'in full'}`
    case 'etsy_answer': return 'Then a case on Etsy'
    case 'law_refund': return daysLeft <= 3 ? 'Law: the 14 days end' : 'Law: 14 days to pay back'
  }
}

/** Days with a clock are short; later ones are a date. */
export function clockView(f: StepFacts, step: StepId, due: ReturnDue | null, now: Date, timeZone: string, channelDate: boolean): ReturnClock | null {
  if (!due || step === 'way' || step === 'done' || step === 'amazon') {
    // The buyer has 14 days to send it, once we said yes.
    if (step !== 'way' || f.goods !== 'approved' || !f.authorizedAt) return null
    const at = new Date(f.authorizedAt.getTime() + 14 * DAY)
    const left = Math.floor((at.getTime() - now.getTime()) / DAY)
    if (left > 5) return null
    return { code: 'buyer_sends', at: at.toISOString(), words: dayWords(at, timeZone), left: left < 0 ? `${many(-left, 'day')} over` : left === 0 ? 'today' : `${many(left, 'day')} left`, then: 'The buyer must send it by then', rule: 'The buyer has 14 days to send it back after we said yes (Directive 2011/83/EU art. 14).', tone: 'neutral', closed: false, about: true }
  }
  const at = new Date(due.at)
  const ms = at.getTime() - now.getTime()
  const days = daysBetween(dayOf(now, timeZone), dayOf(at, timeZone))
  const closed = ms > 0 && !endsToday(at, now, timeZone) && days <= 4 && weAreClosed(at, timeZone)
  const hours = Math.floor(ms / HOUR)
  const left = ms < 0 ? `${-ms < 2 * DAY ? `${Math.max(1, Math.floor(-ms / HOUR))} h` : many(Math.floor(-ms / DAY), 'day')} late` : closed ? 'we are closed' : ms < 2 * DAY ? (hours < 1 ? 'less than 1 h left' : `${hours} h left`) : `${many(days, 'day')} left`
  const words = Math.abs(days) <= 4 ? momentWords(at, now, timeZone).replace(/^t/, 'T').replace(/ \d{1,2} \w{3}(?= \d{2}:\d{2}$)/, days < 0 ? '$&' : '') : dayWords(at, timeZone)
  return {
    code: due.code, at: due.at, words, left, then: thenWords(f, due, Math.floor(ms / DAY)), rule: due.why, closed, about: due.code.startsWith('ebay') ? !channelDate : due.code !== 'law_refund',
    tone: ms < 27 * HOUR || endsToday(at, now, timeZone) ? 'danger' : at < nextMonday(now, timeZone) || ms < 3 * DAY ? 'warning' : 'neutral',
  }
}

/** The channel pays by itself then, and a claim or a lower amount is over. */
const CHANNEL_PAYS = ['amazon_answer', 'amazon_auto_refund', 'ebay_answer', 'ebay_refund']
/** What can be lost, in the money of the order; null = nothing, or nobody knows. A clock that ended a week ago has done what it does. */
export function canBeLost(f: StepFacts, step: StepId, clock: ReturnClock | null, now: Date): Money | null {
  if (!clock || !f.paid) return null
  if (f.money === 'unknown') return f.toPay ?? f.refund?.amount ?? f.paid
  if (now.getTime() - new Date(clock.at).getTime() > 7 * DAY) return null
  if (!CHANNEL_PAYS.includes(clock.code)) return null
  if (step === 'pay') return f.toPay && f.toPay.cents < f.paid.cents ? { cents: f.paid.cents - f.toPay.cents, currency: f.paid.currency } : null
  return step === 'answer' || step === 'check' || step === 'look' ? f.paid : null
}

// ── The one button ──────────────────────────────────────────────────

export function verbOf(f: StepFacts, step: StepId, now: Date): ReturnVerb | null {
  const can = canOf(f.channel)
  const there = f.channel === 'ETSY' ? 'Open on Etsy' : `Open ${can.page}`
  const pay = (): ReturnVerb => (can.pay === true ? { id: 'pay', label: f.toPay ? `Pay ${cash(f.toPay)}` : 'Pay back' } : { id: 'pay_there', label: there })
  switch (step) {
    case 'answer':
      if (f.wants && can.swap === true) return { id: 'swap', label: `Swap to ${f.wants}`, about: f.wants }
      return can.yes === true ? { id: 'approve', label: 'Approve' } : { id: 'answer_there', label: there }
    case 'check': return { id: 'check', label: 'Check in' }
    case 'pay': return pay()
    case 'look':
      if (f.swap?.asks) return { id: 'swap_asks', label: `Send ${f.swap.toSize}?` }
      if (f.notProven) return { id: 'pay_there', label: there }
      if (!f.hasOrder) return { id: 'find_order', label: 'Find the order' }
      if (f.money === 'unknown') return { id: 'compare', label: `Compare with ${channelLabel(f.channel)}` }
      if (f.money === 'failed') return f.refund?.clearNo ? { id: 'pay_other', label: 'Pay another way' } : { id: 'compare', label: `Compare with ${channelLabel(f.channel)}` }
      if (isLost(f, now)) return f.labelOurs ? { id: 'claim', label: f.carrier ? `Ask ${f.carrier}` : 'Ask the carrier' } : { id: 'find_parcel', label: 'Find the parcel' }
      if (isNotSeen(f, now)) return { id: 'find_parcel', label: 'Find the parcel' }
      return can.pay === true ? { id: 'pay', label: 'Decide the money' } : { id: 'pay_there', label: there }
    default: return null
  }
}
