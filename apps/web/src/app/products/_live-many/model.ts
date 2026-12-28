/** "Read from the shop": the wire of `/api/products-tabs/read-live`, and what a person has ticked. Pure. */
import { plural } from '../_tabs/places'

export type LiveKind = 'text' | 'fact' | 'price'
export type LiveValue = string | number | boolean | string[]
export interface LiveLine { key: string; fact: string; kind: LiveKind; label: string; productIds: string[]; skus: string[]; whole: boolean; was: string; there: string; value: LiveValue | null; stop: string | null; note: string | null }
export interface LiveProduct { id: string; sku: string; name: string; sizes: number }
/** `account`: the shop's own name there. `ids`: the products that are listed there. */
export interface LivePlace { spot: string; channel: string; name: string; account: string; ids: string[] }
export interface LivePlaces { products: LiveProduct[]; places: LivePlace[]; gone: number; max: number }
export interface LiveLook { id: string; spot: string; readAt: string; currency: string; lines: LiveLine[]; same: number; empty: string[]; notes: string[]; stop: string | null; down: boolean }
export interface TakeAnswer { saved: number; already: number; undo: string | null; problems: Array<{ label: string; words: string }> }

/** Two accounts of one channel sell in the same market: a place is never named without its account. */
export const placeName = (p: Pick<LivePlace, 'name' | 'account'>) => `${p.name} · ${p.account}`
export const lookKey = (l: Pick<LiveLook, 'id' | 'spot'>) => `${l.id}|${l.spot}`
export const tickKey = (l: Pick<LiveLook, 'id' | 'spot'>, line: Pick<LiveLine, 'key'>) => `${lookKey(l)}|${line.key}`

/** Each ticked product at each chosen place, product by product, without the ones that were read already. One that did not answer is asked again. */
export const jobsOf = (all: LivePlaces, spots: ReadonlySet<string>, read: Readonly<Record<string, LiveLook>>) => all.products.flatMap((p) => all.places.filter((x) => spots.has(x.spot) && x.ids.includes(p.id)).map((x) => ({ id: p.id, spot: x.spot }))).filter((j) => !read[lookKey(j)] || read[lookKey(j)].down)
/** So many failures of the same place one after the other, and the rest of it is not asked. */
export const DOWN_AFTER = 3

export type Show = 'all' | LiveKind
export const SHOWS: ReadonlyArray<{ value: Show; label: string }> = [{ value: 'all', label: 'All' }, { value: 'text', label: 'Texts' }, { value: 'fact', label: 'Facts' }, { value: 'price', label: 'Prices' }]
export const canTake = (l: LiveLine) => l.value !== null
export const shownLines = (look: LiveLook, show: Show) => look.lines.filter((l) => show === 'all' || l.kind === show)
export const countOf = (looks: readonly LiveLook[], show: Show) => looks.reduce((n, l) => n + shownLines(l, show).filter(canTake).length, 0)
/** What one box ticks: never a price. A price is ticked by itself, or all of them while only prices are shown. */
export const readyKeys = (looks: readonly LiveLook[], show: Show) => looks.flatMap((l) => shownLines(l, show).filter((x) => canTake(x) && (x.kind !== 'price' || show === 'price')).map((x) => tickKey(l, x)))

/** A listing that was taken over, or is read again, starts without ticks: a tick is only good for the words a person saw. */
export const ticksWithout = (ticks: ReadonlySet<string>, listings: readonly string[]) => new Set([...ticks].filter((t) => !listings.some((l) => t.startsWith(`${l}|`))))

export interface Chosen { look: LiveLook; lines: LiveLine[] }
export const chosenOf = (looks: readonly LiveLook[], ticks: ReadonlySet<string>): Chosen[] => looks.flatMap((look) => { const lines = look.lines.filter((l) => canTake(l) && ticks.has(tickKey(look, l))); return lines.length ? [{ look, lines }] : [] })
export const takeBody = ({ look, lines }: Chosen) => ({ id: look.id, spot: look.spot, readAt: look.readAt, take: lines.map((l) => ({ fact: l.fact, productIds: l.productIds, was: l.was, value: l.value })) })
/** After all of them came in: these lines say the same now on both sides. */
export const withoutLines = (look: LiveLook, gone: readonly LiveLine[]): LiveLook => { const keys = new Set(gone.map((l) => l.key)); return { ...look, lines: look.lines.filter((l) => !keys.has(l.key)), same: look.same + gone.reduce((n, l) => n + l.productIds.length, 0) } }

export const moneyWords = (value: string, currency: string) => (value ? new Intl.NumberFormat('en-GB', { style: 'currency', currency }).format(Number(value)) : '')
/** Old or new, as a person reads it. */
export const sideOf = (line: LiveLine, side: 'was' | 'there', currency: string) => (line.kind === 'price' ? moneyWords(line[side], currency) : line[side])
/** For whom a line is: the family, some sizes by name, or how many. */
export function forWhom(line: LiveLine, sizes: number): string {
  if (!sizes) return line.skus[0] ?? ''
  const n = line.productIds.length - (line.whole ? 1 : 0)
  if (!n) return 'the whole family'
  const words = n === sizes ? (n === 1 ? 'its size' : `all ${n} sizes`) : n <= 2 && !line.whole ? line.skus.join(', ') : plural(n, 'size')
  return line.whole ? `the family and ${words}` : words
}
export const takenWords = (n: number) => `${plural(n, 'value')} came into Nexus. Nothing was sent to a shop.`
