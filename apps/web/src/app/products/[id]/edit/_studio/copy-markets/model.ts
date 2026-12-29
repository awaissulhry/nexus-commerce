/** "Copy to other markets": the wire of `/api/products-tabs/copy`, and what a person has chosen. Pure. */
import { plural } from '../../../../_tabs/places'

export type CopyState = 'NEW' | 'REPLACES' | 'SAME' | 'KEEPS' | 'WORD' | 'LANGUAGE' | 'LOCKED' | 'NONE'
export interface CopyItem { key: string; open: boolean; spot: string; fact: string; label: string; productIds: string[]; sizes: number; whole: boolean; was: string; value: string; from: string; state: CopyState; note: string | null; options: Array<{ value: string; label: string }> | null; long: boolean; max: number | null }
/** `account`: the shop's own name there. */
export interface CopyPlace { spot: string; name: string; account: string; language: string; languageName: string; first: boolean; listed: boolean }
export interface CopyPlan { product: { id: string; name: string }; from: { spot: string; name: string; account: string; language: string }; places: CopyPlace[]; facts: Array<{ key: string; label: string; text: boolean; value: string }>; items: CopyItem[]; aiProblem: string | null }

/** Two accounts of one channel sell in the same market: a place is never named without its account. */
export const placeName = (p: Pick<CopyPlace, 'name' | 'account'>) => `${p.name} · ${p.account}`

/** A value a person typed, picked or took from the AI wins over the proposal. */
export type Typed = Readonly<Record<string, string>>
export const valueOf = (i: CopyItem, typed: Typed) => typed[i.key] ?? i.value
/** Rows a person can save; the others only say why not. */
export const canTake = (i: CopyItem) => ['NEW', 'REPLACES', 'WORD', 'LANGUAGE'].includes(i.state)
/** Why this row cannot be ticked now; null = it can. */
export function stopOf(i: CopyItem, typed: Typed): string | null {
  if (!canTake(i)) return i.note ?? 'The same stands there'
  const v = valueOf(i, typed).trim()
  if (!v) return i.state === 'WORD' ? 'Pick a word first' : 'Write it first'
  if (i.max && v.length > i.max) return `Too long: ${v.length} of ${i.max} letters`
  return v === i.was ? 'The same stands there' : null
}
/** What comes over as it is: the rows the one box of a place ticks. Nothing is ticked before a person looked, and a picked word or another language is ticked alone. */
export const readyKeys = (items: readonly CopyItem[]) => items.filter((i) => (i.state === 'NEW' || i.state === 'REPLACES') && !stopOf(i, {})).map((i) => i.key)
/** After another place or fact was chosen, a tick stays only on a row that still says the same. */
export const keptTicks = (ticks: ReadonlySet<string>, before: readonly CopyItem[], now: readonly CopyItem[]) => new Set(now.filter((i) => { const was = ticks.has(i.key) && before.find((b) => b.key === i.key); return !!was && was.was === i.was && was.value === i.value && was.state === i.state }).map((i) => i.key))
export const toAsk = (items: readonly CopyItem[], typed: Typed) => items.filter((i) => (i.state === 'WORD' || i.state === 'LANGUAGE') && !valueOf(i, typed).trim() && !!i.from && i.from.length <= 300)
export const writesOf = (items: readonly CopyItem[], ticks: ReadonlySet<string>, typed: Typed) => items.filter((i) => ticks.has(i.key) && !stopOf(i, typed)).map((i) => ({ spot: i.spot, fact: i.fact, productIds: i.productIds, value: valueOf(i, typed).trim(), was: i.was }))
/** What a person typed while the AI was looking stays: its words fill only what is still empty. */
export const withWords = (typed: Typed, words: Typed): { typed: Typed; taken: string[] } => { const taken = Object.keys(words).filter((k) => words[k].trim() && !typed[k]?.trim()); return { typed: { ...typed, ...Object.fromEntries(taken.map((k) => [k, words[k]])) }, taken } }
/** What an Undo answers: null = everything is as it was. */
export const keptWords = (kept: number) => (kept ? { said: `${plural(kept, 'value')} ${kept === 1 ? 'was' : 'were'} changed after the copy. ${kept === 1 ? 'It stays' : 'They stay'}, the rest is as it was.` } : null)
export const forWhom = (i: CopyItem) => (i.whole && i.sizes === 1 ? 'the whole family' : `${i.sizes} ${i.sizes === 1 ? 'size' : 'sizes'}`)
