/** What the parcel page says on top, in the buyer's words: pure, so each sentence can be tested. A day nobody said is never written. */
import type { BuyerWords } from '../../_outside/buyerWords'
import { fill } from '../../_outside/buyerWords'
import { clockWords, dayOf, daysBetween, dayWords, weekdayWords } from '../../_outside/days'
import type { Lang } from '../../_outside/languages'
import type { PageGoods } from '../../_outside/Goods'
import type { Tone } from '../../_outside/OutsideFrame'

export interface ParcelPage {
  state: 'soon' | 'way' | 'late' | 'here' | 'missed' | 'problem' | 'back' | 'cancelled'
  promisedDay: string | null
  newDay: string | null
  deliveredAt: string | null
  nowPlace: string | null
  steps: Array<{ key: 'order' | 'packed' | 'left' | 'way' | 'driver' | 'door'; at: string | null; is: 'done' | 'now' | 'next' }>
  language: string
  timeZone: string
  carrier: { name: string | null; url: string | null }
  places: { from: string | null; to: string | null }
  goods: PageGoods[] | null
}

export const TONE: Record<ParcelPage['state'], Tone> = { soon: 'blue', way: 'blue', late: 'amber', here: 'green', missed: 'amber', problem: 'amber', back: 'plain', cancelled: 'plain' }

export function parcelSays(page: ParcelPage, w: BuyerWords, lang: Lang, now: number): { title: string; sub: string } {
  const p = w.parcel
  switch (page.state) {
    case 'here': return { title: p.here, sub: page.deliveredAt ? fill(p.hereS, { day: dayWords(dayOf(page.deliveredAt, page.timeZone), lang), time: clockWords(page.deliveredAt, lang, page.timeZone) }) : p.hereS0 }
    case 'late': {
      if (!page.newDay) return { title: p.late, sub: page.promisedDay ? fill(p.lateNoDay, { day: dayWords(page.promisedDay, lang) }) : p.noDay }
      const day = dayWords(page.newDay, lang)
      if (!page.promisedDay) return { title: p.late, sub: fill(p.newDayOnly, { day }) }
      // "Monday 11 January, not Friday": the weekday is enough only while there is one of it between the two.
      const near = Math.abs(daysBetween(page.promisedDay, page.newDay)) < 7
      return { title: p.late, sub: fill(p.newDay, { day, old: near ? weekdayWords(page.promisedDay, lang) : dayWords(page.promisedDay, lang) }) }
    }
    case 'missed': return { title: p.missed, sub: p.missedS }
    case 'problem': return { title: p.problem, sub: p.problemS }
    case 'back': return { title: p.back, sub: p.backS }
    case 'cancelled': return { title: p.cancelled, sub: p.cancelledS }
    case 'soon': return { title: page.steps.find((step) => step.key === 'packed')?.is !== 'next' ? p.packed : p.soon, sub: page.promisedDay ? fill(p.comes, { day: dayWords(page.promisedDay, lang) }) : p.soonS }
    default: {
      const day = page.newDay ?? page.promisedDay
      if (!day) return { title: p.way, sub: p.noDay }
      const away = daysBetween(dayOf(now, page.timeZone), day)
      return away === 0 ? { title: p.today, sub: dayWords(day, lang) } : away === 1 ? { title: p.tomorrow, sub: dayWords(day, lang) } : { title: p.way, sub: fill(p.comes, { day: dayWords(day, lang) }) }
    }
  }
}
