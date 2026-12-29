/** The view Keywords: what a cell says and what a filter keeps. Pure, over the rows of GET /advertising/bids (`bidsModel.ts`). */
import type { KeywordShow } from '../address'
import { money, moneyText } from '../_shared/format'
import { isContested, isLeftLow, isLowNow, waitsNow, matchWord, normalBid, OWNER_WORD, ownerWords, writerName, type BidGridRow, type OwnerKind } from './bidsModel'
import { deliveryChip } from './liveModel'

/** Who sets a bid, as the list and its filter say it. */
export const SETTER: Readonly<Record<OwnerKind, string>> = { ...OWNER_WORD, ENGINE: 'Goal keeper', NONE: 'Nobody' }
/** Its name under the tag: the rule, the plan, the engine. */
export const setterName = (row: Pick<BidGridRow, 'owner'>): string | null => {
  const o = row.owner
  if (o.kind === 'NONE' || o.kind === 'PERSON') return null
  if (o.kind === 'BRAIN') return /stopped/i.test(o.name ?? '') ? 'Stopped' : null
  const name = o.kind === 'ENGINE' ? o.name?.trim() ?? '' : writerName(o)
  return name && name !== SETTER[o.kind] ? name : null
}

export type BidState = 'low' | 'left' | 'hour' | 'wait' | 'way' | 'arrived' | 'refused'
/**
 * The bid of a row: always the normal one, in large; and one small line when there is something to know: held low now, another
 * bid for this hour, or what became of the newest change.
 */
export function bidSaid(row: BidGridRow, now = Date.now()): { bid: string; state: BidState | null; line: string | null; why: string | null } {
  const normal = normalBid(row), bid = moneyText(normal, row.currency), at = typeof row.bidNow === 'number' ? money(row.bidNow, row.currency) : null
  // Without an amount for a person who may not see money: the state is no amount.
  if (isLowNow(row)) {
    const old = normal === null ? 'The old bid' : bid, own = normal === null ? 'The normal bid' : bid, low = (words: string) => (at ? `${words}: ${at}` : words)
    if (row.goingBack) return { bid, state: 'low', line: 'coming back', why: `The stop is over. The old bid${normal === null ? '' : `, ${bid},`} is coming back now${at ? `; at the shop it is still ${at}` : ''}.` }
    if (isLeftLow(row)) return { bid, state: 'left', line: low('still low'), why: `${old} did not come back by itself.${normal === null ? '' : ' Open the keyword to send it.'}` }
    if (row.lowWhy) return { bid, state: 'low', line: low('low now'), why: `The Brain put it low for now${row.lowWhy === 'brain_stopped' ? ', and the Brain is stopped' : ''}. ${own} comes back when the reason is over, for example when the product is in stock again.` }
    return { bid, state: 'low', line: low('low now'), why: `${row.nightFloor ? 'Low for now, by the hourly plan' : 'Held low for now'}. ${own} comes back when that ends.${waitsNow(row) ? ' A bid you set now waits until then.' : ''}` }
  }
  if (at && normal !== null && normal !== row.bidNow) return { bid, state: 'hour', line: `this hour: ${at}`, why: `The plan of this hour has it at ${at}. After it, ${bid} comes back.` }
  const chip = deliveryChip(row, now), last = row.lastChange, step = last && typeof last.from === 'number' && typeof last.to === 'number' ? `${money(last.from, row.currency)} → ${money(last.to, row.currency)}` : 'The newest change'
  if (chip === 'waiting') return { bid, state: 'wait', line: 'Not sent yet', why: 'The newest change is saved in Nexus and goes to the shop in a moment.' }
  if (chip === 'sent') return { bid, state: 'way', line: 'On its way', why: `${step} is on its way to the shop.` }
  if (chip === 'failed') return { bid, state: 'refused', line: 'Refused', why: 'The shop or a limit of yours refused the newest change. Its history says why.' }
  if (chip === 'live') return { bid, state: 'arrived', line: 'Arrived', why: `${step} arrived at the shop.` }
  return { bid, state: null, line: null, why: null }
}

const HELPS: readonly OwnerKind[] = ['RULE', 'PLAN', 'ENGINE', 'BRAIN']
/** May Nexus set it? Only the Brain can be told so keyword by keyword; what a rule, a plan or the goal keeper sets says "Yes" and has no switch. */
export const mayWords = (row: Pick<BidGridRow, 'auto' | 'owner'>): string => (row.auto === 'AUTO' ? 'Yes' : row.auto === 'MANUAL' || row.owner.kind === 'PERSON' ? 'Only you' : HELPS.includes(row.owner.kind) ? 'Yes' : 'No helper')
/** Why there is no switch, and what to do instead. */
export function noSwitchWhy(row: Pick<BidGridRow, 'autoWhy' | 'owner'>): string {
  const why = (row.autoWhy?.trim() || 'No helper runs this campaign').replace(/\.?$/, '.')
  return HELPS.includes(row.owner.kind) ? `${why} To keep it for yourself, lock the bids of its campaign.` : why
}

export interface KeywordFilter { who: readonly OwnerKind[]; shows: readonly KeywordShow[]; match: readonly string[] }
export function keeps(row: BidGridRow, f: KeywordFilter, clashes: ReadonlySet<string>): boolean {
  if (f.who.length && !f.who.includes(row.owner.kind)) return false
  if (f.match.length && !f.match.includes(matchWord(row.match))) return false
  return f.shows.every((s) => showsIt(row, s, clashes))
}
export function showsIt(row: BidGridRow, s: KeywordShow, clashes: ReadonlySet<string>): boolean {
  if (s === 'two') return clashes.has(row.targetId)
  if (s === 'also') return isContested(row.owner)
  if (s === 'changed') return row.changes7d > 0
  if (s === 'low') return isLowNow(row)
  if (s === 'left') return isLeftLow(row)
  return row.delivery === 'failed'
}
export const SHOW_WORDS: Readonly<Record<KeywordShow, string>> = { two: 'Two want it', also: 'More than one sets it', changed: 'Changed in 7 days', low: 'Low now', left: 'Did not come back', refused: 'Last change refused' }

export const wordsOf = (row: BidGridRow): string => `${row.text} ${matchWord(row.match)} ${row.campaign.name} ${row.adGroup.name} ${row.portfolio?.name ?? ''} ${SETTER[row.owner.kind]} ${ownerWords(row.owner)}`
