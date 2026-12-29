/** "AI fills the facts": the wire of `/api/products-tabs/ai-facts`, and what a person has chosen. Pure. */
import { plural } from '../_tabs/places'

export type AiWhich = 'MUST' | 'ALL'
export interface AiChoice { which: AiWhich; filled: boolean; facts: number; cents: number | null }
export interface AiLook {
  product: { id: string; name: string; sku: string }
  place: { spot: string; channel: string; market: string; accountId: string; name: string; account: string; language: string }
  kind: { word: 'kind' | 'category'; id: string | null; name: string | null; live: boolean; tree: boolean; cents: number | null }
  rules: string | null; choices: AiChoice[]; yours: string[]; problem: string | null
}
export interface AiLine { fact: string; label: string; must: boolean; was: string; value: string; english: string | null; read: string | null; note: string | null; options: Array<{ value: string; label: string }> | null; open: boolean; max: number | null }
export interface AiKind { id: string; name: string; path: string; like: number; of: number; why: string }
export type AiAnswer = { step: 'KIND'; kinds: AiKind[]; cents: number | null } | { step: 'FACTS'; lines: AiLine[]; silent: string[]; same: number; cents: number | null }

/** The place in the words of the page; `account` when the sheet shows one. Another account of a shop has the same market. */
export const placeKey = (at: { channel: string; market: string; accountId?: string | null }) => `${at.channel}:${at.market}${at.accountId ? `@${at.accountId}` : ''}`
export const choiceOf = (look: AiLook, which: AiWhich, filled: boolean): AiChoice => look.choices.find((c) => c.which === which && c.filled === filled) ?? { which, filled, facts: 0, cents: null }

/** "less than 1 cent", "at most 3 cents", "at most €1.20". */
export function costWords(cents: number | null): string {
  if (cents === null) return 'Nexus does not know the price of this AI model'
  if (cents < 1) return 'It costs less than 1 cent'
  const n = Math.ceil(cents)
  return `It costs at most ${n < 100 ? plural(n, 'cent') : `€${(n / 100).toFixed(2)}`}`
}
export const spentWords = (cents: number | null) => (cents === null ? '' : cents < 1 ? 'It cost less than 1 cent.' : `It cost about ${plural(Math.round(cents), 'cent')}.`)
/** After the person took a category Nexus goes on by itself, but never for more money than the page had told. */
export const goesOn = (told: number | null, now: AiChoice) => told !== null && now.cents !== null && now.facts > 0 && now.cents <= told

export type Typed = Readonly<Record<string, string>>
export const valueOf = (l: AiLine, typed: Typed) => typed[l.fact] ?? l.value
/** Why this line cannot be ticked now; null = it can. */
export function stopOf(l: AiLine, typed: Typed): string | null {
  const v = valueOf(l, typed).trim()
  if (!v) return l.options ? 'Pick a word first' : 'Write it first'
  if (l.max && v.length > l.max) return `Too long: ${v.length} of ${l.max} letters`
  return v === l.was ? 'The same stands there' : null
}
/** What one box ticks: an empty fact that the product says in its own words. A guess, a changed word and a fact that is filled are ticked alone. */
export const sureOnes = (lines: readonly AiLine[]) => lines.filter((l) => l.read && !l.was && !l.note && !stopOf(l, {})).map((l) => l.fact)
export const writesOf = (lines: readonly AiLine[], ticks: ReadonlySet<string>, typed: Typed) => lines.filter((l) => ticks.has(l.fact) && !stopOf(l, typed)).map((l) => ({ fact: l.fact, value: valueOf(l, typed).trim(), was: l.was }))
/** The line under a value: where it comes from. */
export function sourceWords(l: AiLine, typed: Typed): { words: string; sure: boolean } {
  if (typed[l.fact] !== undefined && typed[l.fact].trim() !== l.value) return { words: 'You changed it', sure: true }
  if (l.note) return { words: l.note, sure: false }
  return l.read ? { words: `The product says: “${l.read}”`, sure: true } : { words: 'The AI thinks so. The product does not say it. Look closely', sure: false }
}
const listed = (names: readonly string[], most = 12) => (names.length > most ? `${names.slice(0, most).join(', ')} and ${names.length - most} more` : names.join(', '))
export const silentWords = (silent: readonly string[]) => (silent.length ? `The product does not say: ${listed(silent)}.` : null)
export const yoursWords = (yours: readonly string[]) => (yours.length ? `Only you can say this: ${listed(yours)}. The law asks for it, so the AI never fills it.` : null)
/** What an Undo answers: null = everything is as it was. */
export const keptWords = (kept: number) => (kept ? { said: `${plural(kept, 'value')} ${kept === 1 ? 'was' : 'were'} changed since. ${kept === 1 ? 'It stays' : 'They stay'}, the rest is as it was.` } : null)
