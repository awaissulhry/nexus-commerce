/**
 * The view Words: one word that costs money in many searches. A word can waste for one product and sell for another, so the
 * server judges each product alone, and a block lands only where the word wastes. Pure.
 */
import type { ScopeApi } from '../../_shared/scopeFilter/scopeFilterModel'
import { cash, plural, searches } from '../../_searches/words'
import { holdFrom, holdOf, onlyRead, type StateSaid } from '../waste/rows'
import type { Where, WasteItem } from '../waste/wasteTypes'
import type { WordItem } from '../waste/useWasteTasks'
import type { WordDetail, WordPlace, WordRow, WordTerm } from './wordsTypes'
import { plainWords } from '../../../_shared/serverWords'

export const WORD_SHOWS = ['all', 'wasting', 'sold', 'protected', 'blocked'] as const
export type WordShow = (typeof WORD_SHOWS)[number]
export const WORD_SHOW: Readonly<Record<WordShow, string>> = { all: 'All words', wasting: 'Wasting', sold: 'It also sells', protected: 'Protected', blocked: 'Blocked' }
export const alsoSells = (v: Pick<WordRow, 'state' | 'd'>): boolean => v.state === 'WASTING' && v.d.orders > 0
export const fitsWord = ({ v }: Pick<WordItem, 'v'>, show: WordShow): boolean => (show === 'all' ? true : show === 'sold' ? alsoSells(v) : show === 'wasting' ? v.state === 'WASTING' : show === 'protected' ? v.state === 'PROTECTED' : v.state === 'BLOCKED' || v.state === 'PARTLY_BLOCKED')
export const wordCounts = (list: readonly WordItem[]): Record<WordShow, number> => Object.fromEntries(WORD_SHOWS.map((s) => [s, list.filter((r) => fitsWord(r, s)).length])) as Record<WordShow, number>

const why = (v: Pick<WordRow, 'verb'>): string | null => { const h = v.verb.held; return h ? holdFrom(h.reason)?.why ?? holdOf(h)!.why : null }
export function wordState(v: WordRow): StateSaid {
  switch (v.state) {
    case 'PROTECTED': return { word: 'Protected', tone: 'info', why: why(v) ?? 'It is one of your protected words' }
    case 'BLOCKED': return { word: 'Blocked', tone: 'positive', why: 'A block stops this word where it costs money' }
    case 'PARTLY_BLOCKED': return { word: 'Part blocked', tone: 'warning', why: `Blocked in ${plural(v.places.blocked, 'ad group')}, and it still wastes in ${v.places.open}` }
    case 'HELD': return { word: 'Cannot be blocked', tone: 'neutral', why: why(v) ?? 'Nexus may not block it' }
    case 'WASTING': return alsoSells(v) ? { word: 'It also sells', tone: 'warning', why: `It wastes for one product, and sold ${plural(v.d.orders, 'time')} for others` } : { word: 'Wasting', tone: 'danger', why: null }
    default: return v.d.orders > 0 ? { word: 'Sells', tone: 'positive', why: `It sold ${plural(v.d.orders, 'time')}` } : { word: 'Not enough yet', tone: 'neutral', why: 'It did not cost enough yet to say that it is waste' }
  }
}
/** Why the word cannot be blocked now, or null. */
export function blockHeld(r: Pick<WordItem, 'v' | 'block'>, held: string | null): string | null {
  const { v } = r
  if (held) return held
  if (r.block) return onlyRead(v)
  if (v.state === 'PROTECTED') return 'It is a protected word. Take the protection away first'
  const h = why(v)
  if (h) return h
  return v.verb.places > 0 ? null : v.state === 'BLOCKED' ? 'It is blocked already where it costs money' : 'It wastes in no ad group that is open'
}
export const blockWord = (v: Pick<WordRow, 'id'>, where: Where, scope?: ScopeApi | null): WasteItem => ({ rowId: v.id, action: 'NEGATE_PHRASE', where, ...(scope && Object.values(scope).some(Boolean) ? { scope: scope as Readonly<Record<string, string | undefined>> } : {}) })

/** The searches with this word, by name: two of them, or one when it is long, and how many more. */
export function examplesSaid(v: Pick<WordRow, 'examples' | 'terms'>): string {
  const { show, rest } = examplesOf(v)
  return show.length ? `${show.join(' · ')}${rest > 0 ? ` · ${rest} more` : ''}` : searches(v.terms)
}
/** One or two searches by their name, and how many more there are. */
export function examplesOf(v: Pick<WordRow, 'examples' | 'terms'>): { show: string[]; rest: number } {
  const two = v.examples ?? [], show = two.slice(0, two.join().length > 42 ? 1 : 2)
  return { show, rest: v.terms - show.length }
}
export interface Term { text: string; clicks: number; orders: number; spend: number | undefined; places: number; rowId: string }
/** The searches with this word, each once: a search that ran in several ad groups is one line. */
export function termsOf(list: readonly WordTerm[]): Term[] {
  const by = new Map<string, Term>()
  for (const t of list) {
    const was = by.get(t.text), spend = t.d?.spendCents, d = { clicks: t.d?.clicks ?? 0, orders: t.d?.orders ?? 0 }
    if (was) { was.clicks += d.clicks; was.orders += d.orders; was.places += 1; if (was.spend !== undefined && spend !== undefined) was.spend += spend } else by.set(t.text, { text: t.text, ...d, spend: t.d ? spend : 0, places: 1, rowId: t.rowId })
  }
  return [...by.values()].sort((a, b) => (b.spend ?? 0) - (a.spend ?? 0) || b.clicks - a.clicks || a.text.localeCompare(b.text))
}
/** Why a block of the word leaves this ad group out. */
export function placeWhy(p: Pick<WordPlace, 'state' | 'held' | 'blockedBy' | 'd'>): string | null {
  if (p.state === 'OPEN') return null
  if (p.state === 'BLOCKED') return p.blockedBy ? `Blocked already by “${p.blockedBy.text}”` : 'Blocked already'
  if (p.state === 'HELD') return p.held ? holdFrom(p.held.reason)?.why ?? plainWords(p.held.reason).replace(/\.\s*$/, '') : 'Nexus may not block it here'
  return p.d.orders > 0 ? `It sold ${p.d.orders === 1 ? 'once' : `${p.d.orders} times`} here` : 'Not enough money spent yet'
}
export interface Stops { places: number; campaigns: number; terms: number; spend: number | undefined; orders: number }
/** What one block of this word stops: only the ad groups where it wastes and nothing holds it. */
export function stopsOf(places: readonly WordPlace[]): Stops {
  const open = places.filter((p) => p.state === 'OPEN')
  return { places: open.length, campaigns: new Set(open.map((p) => p.campaignId)).size, terms: open.reduce((n, p) => n + p.terms, 0), spend: open.every((p) => typeof p.d.spendCents === 'number') ? open.reduce((n, p) => n + p.d.spendCents!, 0) : undefined, orders: open.reduce((n, p) => n + p.d.orders, 0) }
}
export const stopsSaid = (v: Pick<WordRow, 'currency' | 'market'>, s: Stops): string => `${searches(s.terms)}, ${cash(v, s.spend)}, ${plural(s.orders, 'order')}`
/** The product it wastes for, against the others it has. */
export const productsOf = (d: Pick<WordDetail, 'products'>): { bad: string[]; good: string[] } => { const of = (met: boolean) => d.products.filter((p) => p.test.met === met).map((p) => p.product?.name ?? 'campaigns with several products'); return { bad: of(true), good: of(false) } }
export const wordText = (r: Pick<WordItem, 'v'>): string => [r.v.word, ...(r.v.examples ?? []), r.v.product?.name ?? '', wordState(r.v).word, r.v.market].join(' ')
/** In the window that blocks: first where the block stops something, then what is left out. Both keep their order. */
export const stopsFirst = <P extends Pick<WordPlace, 'state'>>(places: readonly P[]): P[] => [...places.filter((p) => p.state === 'OPEN'), ...places.filter((p) => p.state !== 'OPEN')]
