/**
 * A new master price: what it does in every market that follows it. The same walls and the same questions as for the price of one
 * market, so that "549" for "54.90" or a price under the costs is not sent without a word. Pure: `master.vitest.test.ts`.
 */
import { FLOOR_MARGIN, keepOf } from '@nexus/shared/price-keep'
import type { PartsRow, PriceCell, PriceColumn, PriceSize } from './answers'
import { nameOfSize, placeName } from './model'
import { many, money, pct } from './words'

export interface MasterAsk { size: PriceSize; cents: number }
interface Followed { size: PriceSize; column: PriceColumn; cell: PriceCell; priceCents: number }
export interface MasterCheck {
  /** Sizes that cannot get this price, with the words. */
  no: ReadonlyMap<string, string>
  /** What is asked once before it is saved, one sentence each. */
  asks: string[]
  /** The same for one size: its own worst sentence. */
  askOf: ReadonlyMap<string, string>
}
export interface MasterPlace { columns: readonly PriceColumn[]; parts: readonly PartsRow[]; master: string; /** The day it begins: a sale that is over by then is not in the way. */ day?: string }

/** The markets where this size follows the master price, with the price they get. */
export function followedBy(size: PriceSize, cents: number, at: Pick<MasterPlace, 'columns' | 'master'>): Followed[] {
  return at.columns.flatMap((column): Followed[] => {
    const cell = size.cells[column.key]
    return cell && cell.follows && !cell.off && column.currency === at.master ? [{ size, column, cell, priceCents: cell.percent ? Math.round(cents * (1 + cell.percent / 100)) : cents }] : []
  })
}

export function checkMaster(asks: readonly MasterAsk[], at: MasterPlace): MasterCheck {
  const no = new Map<string, string>(), askOf = new Map<string, string>()
  const say = (cents: number) => money(cents, at.master)
  const goes = asks.flatMap((a) => {
    const { size } = a, list = followedBy(size, a.cents, at)
    if (size.floorCents !== null && a.cents < size.floorCents) no.set(size.productId, `Under the floor, ${say(size.floorCents)}.`)
    else if (size.ceilingCents !== null && a.cents > size.ceilingCents) no.set(size.productId, `Over the ceiling, ${say(size.ceilingCents)}.`)
    const low = list.find((f) => f.cell.floorHow !== null && f.cell.floorHow !== 'COSTS' && f.cell.floorCents !== null && f.priceCents < f.cell.floorCents)
    if (low && !no.has(size.productId)) no.set(size.productId, `${low.cell.floorHow === 'MARGIN' ? `This product must leave ${pct(size.minMargin)}: the` : 'The'} lowest price on ${placeName(low.column)} is ${say(low.cell.floorCents!)}.`)
    return no.has(size.productId) ? [] : [{ ...a, list }]
  })
  const words: string[] = []
  const tell = (list: ReadonlyArray<{ size: PriceSize; words: string }>, all: (first: string, more: number) => string) => {
    if (!list.length) return
    for (const l of list) if (!askOf.has(l.size.productId)) askOf.set(l.size.productId, l.words)
    words.push(all(list[0].words, new Set(list.map((l) => l.size.productId)).size - 1))
  }
  const of = (size: PriceSize) => (asks.length > 1 ? `, size ${nameOfSize(size)}` : '')
  const and = (more: number, verb: string) => (more ? ` ${many(more, 'more size')} ${verb}.` : '')

  tell(goes.filter(({ size, cents }) => size.masterCents && (cents >= size.masterCents * 3 || cents * 3 <= size.masterCents)).map(({ size, cents }) => ({ size, words: `${say(size.masterCents!)} becomes ${say(cents)}${of(size)}. Is the comma in the right place?` })),
    (first, more) => `${first}${and(more, 'too')}`)
  const keeps = goes.flatMap(({ list }) => list.flatMap((f) => { const keep = f.cell.parts === null ? null : keepOf(f.priceCents, at.parts[f.cell.parts]); return keep ? [{ ...f, keep }] : [] })).sort((a, b) => a.keep.margin - b.keep.margin)
  tell(keeps.filter((f) => f.keep.keepCents < 0).map((f) => ({ size: f.size, words: `You lose ${say(-f.keep.keepCents)} for each piece on ${placeName(f.column)}${of(f.size)}.` })), (first, more) => `${first}${and(more, more === 1 ? 'loses money' : 'lose money')}`)
  const thin = keeps.filter((f) => f.keep.keepCents >= 0 && f.cell.floorCents !== null && f.priceCents < f.cell.floorCents)
  tell(thin.map((f) => ({ size: f.size, words: `It leaves ${pct(f.keep.margin)} on ${placeName(f.column)}${of(f.size)}. Under ${FLOOR_MARGIN} %.` })), (first, more) => `${first}${and(more, more === 1 ? 'is under it' : 'are under it')}`)
  const high = goes.flatMap(({ list }) => list.flatMap((f) => { const offer = f.cell.sale ?? f.cell.next; return offer && offer.priceCents >= f.priceCents && !(at.day && offer.until && offer.until < at.day) ? [{ ...f, offer }] : [] }))
  tell(high.map((f) => ({ size: f.size, words: `The sale on ${placeName(f.column)} asks ${say(f.offer.priceCents)}${of(f.size)}: that is no discount any more. The sale goes on until you end it.` })), (first, more) => `${first}${and(more, 'too')}`)
  return { no, asks: words, askOf }
}

/** Why this floor or ceiling cannot be: one of them would stand on the wrong side of the other, and then no price fits any more. */
export function crossed(sizes: readonly PriceSize[], what: 'cost' | 'floor' | 'ceiling' | 'master', cents: number | null, master: string): string | null {
  if (cents === null || (what !== 'floor' && what !== 'ceiling')) return null
  const wrong = sizes.find((z) => (what === 'floor' ? z.ceilingCents !== null && cents > z.ceilingCents : z.floorCents !== null && cents < z.floorCents))
  if (!wrong) return null
  return `${what === 'floor' ? `The floor is over the ceiling (${money(wrong.ceilingCents!, master)}` : `The ceiling is under the floor (${money(wrong.floorCents!, master)}`}${sizes.length > 1 ? `, size ${nameOfSize(wrong)}` : ''}). No price would fit.`
}
