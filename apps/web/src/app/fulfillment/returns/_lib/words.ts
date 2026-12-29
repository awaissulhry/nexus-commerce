/** Returns — how a sum, a moment and a piece are written on its pages, its window and its questions. One clock: the shop's. Pure. */
import type { Money, ReasonId, ReturnPiece, ReturnRow } from '@nexus/shared/returns'
import { centsWords } from '../../_lib/money'
import { dayWords, momentWords } from '../../../channels/_lib/words'

export const NOT_KNOWN = 'Not known'
/** "€109.90"; nobody knows it → "Not known", never €0.00. */
export const cash = (m: Money | null | undefined): string => (m ? centsWords(m.cents, m.currency) : NOT_KNOWN)
export const eur = (cents: number | null | undefined): string => (cents == null ? NOT_KNOWN : centsWords(cents, 'EUR'))
export const plural = (n: number, one: string, many = `${one}s`): string => `${n.toLocaleString('en-GB')} ${n === 1 ? one : many}`

/** In a sentence: "today", "yesterday", "Thu 31 Dec". */
export const dayIn = (at: string | Date, now: Date): string => dayWords(new Date(at), now).replace(/^(Today|Yesterday)$/, (w) => w.toLowerCase())
/** "today 08:50", "Mon 4 Jan 10:41". */
export const moment = (at: string | Date, now: Date): string => momentWords(new Date(at), now)
/** For a narrow cell: "Today", "2 Jan", with the year when it is another one. */
export const shortDay = (at: string | Date, now: Date): string => dayWords(new Date(at), now).replace(/^(?:Mon|Tue|Wed|Thu|Fri|Sat|Sun) /, '')

/** The name of the piece without its size: shop titles are long, the part before the first comma is what a person calls it. */
export const pieceName = (p: Pick<ReturnPiece, 'name'>): string => p.name.split(/,|;| [–—|] /)[0].trim() || p.name
export const sizeWords = (p: Pick<ReturnPiece, 'size' | 'quantity'>): string => [p.size, p.quantity > 1 ? `× ${p.quantity}` : null].filter(Boolean).join(' ')
/** "Track Boots · Black". */
export const pieceTitle = (p: Pick<ReturnPiece, 'name' | 'colour'>): string => [pieceName(p), p.colour].filter(Boolean).join(' · ')
export const buyerOf = (row: Pick<ReturnRow, 'buyer'>): string => row.buyer ?? 'the buyer'
/** "Chiara" of "Chiara Bassani"; a name of a shop account stays whole. */
export const firstName = (row: Pick<ReturnRow, 'buyer'>): string => row.buyer?.split(' ')[0] ?? 'the buyer'
/** “…” around the buyer's own words, without the last full stop. */
export const quoted = (text: string): string => `“${text.trim().replace(/\.$/, '')}”`

/** The reasons that are too long for the narrow column "Why" of a list; everywhere else the whole words stand. */
export const SHORT_REASONS: Partial<Record<ReasonId, string>> = {
  mind: 'Changed mind', colour: 'Other colour', quality: 'Not good', broken: 'Broken', wrong: 'Wrong item', late: 'Too late', other: 'Another', none: 'No reason',
}

/** What the buyer says, once: the English words, and their own when they are another text. */
export function saysOf(row: Pick<ReturnRow, 'says'>): { en: string | null; own: string | null } {
  if (!row.says) return { en: null, own: null }
  const own = row.says.own.trim(), en = row.says.en?.trim() || null
  const same = en !== null && en.replace(/\.$/, '').toLowerCase() === own.replace(/\.$/, '').toLowerCase()
  return { en: same ? null : en, own: own || null }
}
/** Does the row hold these words? A search inside a list that is read already. */
export function rowHas(row: ReturnRow, typed: string): boolean {
  const words = typed.trim().toLowerCase().replace(/^#/, '')
  if (!words) return true
  const text = [row.number, row.order?.number, row.buyer, row.city, row.says?.own, row.says?.en, row.reason.words, ...row.pieces.flatMap((p) => [p.name, p.colour, p.size, p.sku, p.ean])].filter(Boolean).join(' ').toLowerCase()
  return words.split(/\s+/).every((w) => text.includes(w))
}
/** The photos of all pieces, ours and the buyer's in the order they were made. */
export const photosOf = (row: Pick<ReturnRow, 'pieces'>): string[] => row.pieces.flatMap((p) => p.photos)
/** The sign of the money of an order, for a field. */
export const moneySign = (currency: string): string => ({ EUR: '€', GBP: '£', USD: '$' })[currency] ?? currency

/** A label that can go with a yes: the carrier's price now (null = nobody knows it), and who pays the way back. */
export interface LabelSay { cents: number | null; test: boolean; by: 'US' | 'BUYER' }
/** What the labels of the picked ones cost, in words. A price that nobody knows is said, never counted as nothing. */
export function labelWords(labels: readonly LabelSay[]): { tick: string; note: string } {
  const n = labels.length
  if (!n) return { tick: 'Send a label with it', note: 'None of the picked ones can get a label from here' }
  if (labels[0].test) return { tick: `Make ${plural(n, 'test label')}`, note: 'The carrier is switched off here: no parcel can go with it' }
  const known = labels.filter((one) => one.cents !== null), buyers = labels.filter((one) => one.by === 'BUYER').length
  const price = known.length ? `${cash({ cents: known.reduce((sum, one) => sum + one.cents!, 0), currency: 'EUR' })}${known.length < n ? ` and ${plural(n - known.length, 'label')} without a known price` : ''}` : 'the price is not known yet'
  return { tick: `Send ${plural(n, 'label')} with it: ${price}`, note: !buyers ? 'We pay the way back' : buyers === n ? 'It comes off the money of each buyer' : `We pay ${n - buyers}, ${buyers} come off the money of the buyer` }
}
