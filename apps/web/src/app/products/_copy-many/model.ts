/** "Copy to other markets" for many ticked products: the wire of `/api/products-tabs/copy`, and what a person has chosen. Pure. */
import { keptTicks, placeName, stopOf, type CopyItem, type Typed } from '../[id]/edit/_studio/copy-markets/model'
import { plural } from '../_tabs/places'

/** `productIds`: the ticked sizes, empty = all of it. `at`: the places where it has a listing, a draft too. */
export interface ManyProduct { id: string; name: string; sku: string; photo: string | null; productIds: string[]; sizes: number; at: string[] }
export interface ManyPlace { spot: string; market: string; name: string; account: string; accountId: string; language: string; languageName: string; products: number }
export interface LastCopy { run: string; at: string; products: number; values: number; undo: string[] }
export interface ManyStart { products: ManyProduct[]; places: ManyPlace[]; from: string | null; gone: number; aiProblem: string | null; last: LastCopy | null }
/** `list`: the name of the word list a person picks from (it stands once in `lists`). */
export type ManyItem = Omit<CopyItem, 'options'> & { list: string | null }
export type Lists = Readonly<Record<string, NonNullable<CopyItem['options']>>>
export interface ManyPlan { items: ManyItem[]; lists: Lists }
/** One product as Nexus read it. `problem`: it could not be read. */
export interface Look { id: string; items: ManyItem[]; problem: string | null }
export interface Choice { from: string; to: string[]; onlyEmpty: boolean; texts: boolean }
export interface CopyAnswer { saved: number; undo: string[]; problems: Array<{ spot: string; words: string }> }

export const MOST = 200
/** A text longer than this is no word to pick: the page "AI texts" writes it. The server proposes none either. */
const LONG_TEXT = 300

// ── The choice ──
/** Places of the same language where one of the ticked products stands already; a person ticks the others. */
export const firstTo = (start: ManyStart, from: string): string[] => { const at = start.places.find((p) => p.spot === from); return start.places.filter((p) => p.spot !== from && p.language === at?.language && p.products > 0).map((p) => p.spot) }
export const canGo = (start: ManyStart, from: string) => start.products.filter((p) => p.at.includes(from))
export const planBody = (p: ManyProduct, places: readonly ManyPlace[], c: Choice) => { const from = places.find((x) => x.spot === c.from); return { many: true, from: from?.market ?? '', account: from?.accountId, to: c.to, onlyEmpty: c.onlyEmpty, texts: c.texts, productIds: p.productIds } }
/** "12 of 40 are listed there, the others get a draft". */
export function placeWords(place: ManyPlace, all: number): string {
  if (place.products >= all) return all === 1 ? 'listed there' : `all ${all} are listed there`
  return place.products ? `${place.products} of ${all} listed there, the others get a draft` : all === 1 ? 'not listed yet: it gets a draft' : 'not listed yet: they get drafts'
}

// ── The plan ──
export type { Typed }
/** One question for every product that asks the same: this word of this field, for this place. */
export const questionKey = (i: ManyItem) => JSON.stringify([i.spot, i.fact, i.state, i.from, i.list, i.max])
/** A word to pick or to write. */
export const isQuestion = (i: ManyItem) => i.state === 'WORD' || (i.state === 'LANGUAGE' && i.from.length <= LONG_TEXT)
export const valueOf = (i: ManyItem, typed: Typed) => (isQuestion(i) ? typed[questionKey(i)] : undefined) ?? i.value
/** Why this value cannot be ticked now; null = it can. */
export const stopNow = (i: ManyItem, typed: Typed) => stopOf({ ...i, options: null }, { [i.key]: valueOf(i, typed) })
export const isReady = (i: ManyItem) => (i.state === 'NEW' || i.state === 'REPLACES') && !stopNow(i, {})
export const isLeft = (i: ManyItem) => !isReady(i) && !isQuestion(i)

export interface Question { key: string; spot: string; fact: string; label: string; from: string; state: ManyItem['state']; note: string | null; open: boolean; list: string | null; max: number | null; items: ManyItem[]; /** Whose. */ products: string[] }
export function questionsOf(looks: readonly Look[]): Question[] {
  const all = new Map<string, Question>()
  for (const { id, items } of looks) for (const i of items.filter(isQuestion)) {
    const key = questionKey(i), had = all.get(key)
    if (had) { had.items.push(i); if (!had.products.includes(id)) had.products.push(id) } else all.set(key, { key, spot: i.spot, fact: i.fact, label: i.label, from: i.from, state: i.state, note: i.note, open: i.open, list: i.list, max: i.max, items: [i], products: [id] })
  }
  return [...all.values()]
}
export const isOpen = (q: Question, typed: Typed) => !(typed[q.key] ?? q.items[0].value).trim()
/** After a word was picked or written for a question: which of its values are ticked. */
export const ticksFor = (ticks: ReadonlySet<string>, q: Question, value: string): ReadonlySet<string> => { const next = new Set(ticks); for (const i of q.items) if (stopNow(i, { [q.key]: value })) next.delete(i.key); else next.add(i.key); return next }

export const readyItems = (looks: readonly Look[]) => looks.flatMap((l) => l.items.filter(isReady))
export const writesOf = (look: Look, ticks: ReadonlySet<string>, typed: Typed) => look.items.filter((i) => ticks.has(i.key) && !isLeft(i) && !stopNow(i, typed)).map((i) => ({ spot: i.spot, fact: i.fact, productIds: i.productIds, value: valueOf(i, typed).trim(), was: i.was }))
export const jobsOf = (looks: readonly Look[], ticks: ReadonlySet<string>, typed: Typed) => looks.flatMap((look) => { const writes = writesOf(look, ticks, typed); return writes.length ? [{ look, writes }] : [] })
export const countOf = (looks: readonly Look[], ticks: ReadonlySet<string>, typed: Typed) => jobsOf(looks, ticks, typed).reduce((sum, j) => ({ values: sum.values + j.writes.length, products: sum.products + 1 }), { values: 0, products: 0 })

/** A new answer takes the place of the old one; a new product stands at the end, so no line moves while Nexus reads. */
export const putLook = (looks: readonly Look[], next: Look): Look[] => (looks.some((l) => l.id === next.id) ? looks.map((l) => (l.id === next.id ? next : l)) : [...looks, next])
/** A tick stays only on a value that still says the same after it was read again. */
export function ticksAfter(ticks: ReadonlySet<string>, before: readonly ManyItem[], now: readonly ManyItem[]): ReadonlySet<string> {
  const mine = new Set(before.map((i) => i.key)), full = (list: readonly ManyItem[]) => list.map((i): CopyItem => ({ ...i, options: null }))
  return new Set([...[...ticks].filter((k) => !mine.has(k)), ...keptTicks(ticks, full(before), full(now))])
}
/** These values stand there now. */
export const withoutWritten = (look: Look, written: ReadonlyArray<{ spot: string; fact: string; productIds: string[] }>): Look => { const gone = new Set(written.map((w) => `${w.spot}|${w.fact}|${w.productIds[0]}`)); return { ...look, items: look.items.filter((i) => !gone.has(i.key)) } }

// ── What is left out, and why ──
const WHY: Partial<Record<ManyItem['state'], string>> = { SAME: 'the same already', KEEPS: 'filled there, stays' }
/** One line for each reason of a place: "Style, Season: the same already". */
export function leftLines(items: readonly ManyItem[], spot: string): string[] {
  const by = new Map<string, Set<string>>()
  for (const i of items.filter((x) => x.spot === spot && isLeft(x))) { const why = WHY[i.state] ?? i.note ?? 'it cannot come over'; by.set(why, (by.get(why) ?? new Set()).add(i.label)) }
  return [...by].map(([why, labels]) => `${[...labels].join(', ')}: ${why}`)
}

export const leftCount = (looks: readonly Look[]) => looks.reduce((n, l) => n + l.items.filter(isLeft).length, 0)

// ── Words ──
export const some = (names: readonly string[], most = 5) => (names.length > most ? `${names.slice(0, most - 1).join(', ')} and ${names.length - most + 1} more` : names.join(', '))
export const copiedWords = (values: number, products: number) => `${plural(values, 'value')} of ${plural(products, 'product')} copied. Nothing was sent.`
export const troubleWords = (places: readonly ManyPlace[], problems: CopyAnswer['problems']) => problems.map((p) => { const at = places.find((x) => x.spot === p.spot); return `${at ? placeName(at) : p.spot}: ${p.words}` })
export const chunks = <T,>(list: readonly T[], size: number): T[][] => Array.from({ length: Math.ceil(list.length / size) }, (_, i) => list.slice(i * size, (i + 1) * size))
