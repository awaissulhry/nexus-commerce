/**
 * "Change 3 bids": the five ways of `adjustModel.ts` and, as a sixth, the idea of Amazon (`suggestedModel.ts`), in one window
 * and with one plan. Pure. Whoever sets the bid, a person may change it; the line says who may change it after you.
 */
import { adjustNothing, adjustPlan, adjustStart, readDraft, currenciesOf, withHow, type AdjustDraft, type AdjustHow, type AdjustLine } from './adjustModel'
import { money } from '../_shared/format'
import { isLeftLow, waitsNow, normalBid, type BidGridRow } from './bidsModel'
import { isEbayRow } from './ebayKeywords'
import { LOW_NOW } from './adjustModel'
import { limitWords } from '../../../_shared/limitWords'
import { plainWords } from '../../../_shared/serverWords'
import { alreadyWords, normalNowWords } from '../../../_shared/normalBack'
import { saysStopped } from '../../../_parts/press'
import { secondsLeft, stopSays, waitWords, wayBackSays, type Queued } from '../../../_parts/stopTime'
import { applyPlan, skipWords, type SentBid, type SuggestedCell } from './suggestedModel'

export type ChangeHow = AdjustHow | 'idea'
export interface ChangeDraft extends Omit<AdjustDraft, 'how'> { how: ChangeHow }
export interface ChangePlan { lines: AdjustLine[]; send: AdjustLine[]; /** Why nothing can go yet. */ held: string | null; errors: { amount?: string; limit?: string }; /** Nothing would go at all, and why. */ nothing: string | null }

/** `to`: a bid that a link brought, in cents. It stands in the box; the person sends it. */
export const startDraft = (rows: readonly BidGridRow[], how?: ChangeHow, to?: number): ChangeDraft => (to ? { how: 'set', amount: (to / 100).toFixed(2), limit: '' } : how ? { how, amount: '', limit: '' } : adjustStart(rows))
export const nextHow = (d: ChangeDraft, how: ChangeHow): ChangeDraft => (how === 'idea' || d.how === 'idea' ? { how, amount: '', limit: '' } : withHow({ ...d, how: d.how }, how))

/** The note of a line in the words of this window: who may change the bid again after you, by name. */
const noteSaid = (note: string | null): string | null => note?.replace(/(?:Rule|Hourly plan) (“[^”]*”) may move it again/, '$1 may change it again').replace(/Engine may move it again/, 'The goal keeper may change it again').replace(/ · /g, '. ') ?? null
export function changePlan(rows: readonly BidGridRow[], d: ChangeDraft, ideaOf: (r: BidGridRow) => SuggestedCell): ChangePlan {
  const p = planOf(rows, d, ideaOf), go = new Set(p.send), lines = p.lines.map((l) => ({ ...l, note: noteSaid(l.note) }))
  return { ...p, lines, send: lines.filter((_, i) => go.has(p.lines[i]!)) }
}
function planOf(rows: readonly BidGridRow[], d: ChangeDraft, ideaOf: (r: BidGridRow) => SuggestedCell): ChangePlan {
  if (d.how !== 'idea') {
    const draft: AdjustDraft = { ...d, how: d.how }, p = adjustPlan(rows, draft)
    return { lines: p.lines, send: p.send, held: p.input.held, errors: readDraft(draft, currenciesOf(rows)).errors, nothing: adjustNothing(p) }
  }
  const p = applyPlan(rows, ideaOf), lines = p.lines.map((l): AdjustLine => ({ row: l.row, now: l.now ?? normalBid(l.row), next: l.skip ? null : l.next, skip: l.skip, note: l.skip ?? ([waitsNow(l.row, l.next) ? LOW_NOW : null, l.note].filter(Boolean).join(' · ') || null), goesManual: l.goesManual })), send = lines.filter((l) => l.next !== null)
  return { lines, send, held: null, errors: {}, nothing: send.length ? null : `Nothing to send: ${skipWords(lines) || 'no keyword is picked'}` }
}

/** Before the press: how many go to which shop, how many wait for the end of a stop, how long all of it can be stopped, and the way back. */
export function goesSaid(send: readonly AdjustLine[]): string {
  // An hour has this number in force already: the shop has it, only the normal bid moves.
  const set = send.filter((l) => !isEbayRow(l.row) && !waitsNow(l.row, l.next) && l.next !== null && l.next === l.row.bidNow && normalBid(l.row) !== l.next).length
  const low = send.filter((l) => waitsNow(l.row, l.next)).length, ebay = send.filter((l) => isEbayRow(l.row)).length, now = send.length - low - ebay - set
  if (!send.length) return 'Nothing goes to the shop before you press Send.'
  const bids = (n: number) => `${n} ${n === 1 ? 'bid' : 'bids'}`, parts = [now ? `${bids(now)} to Amazon` : '', ebay ? `${bids(ebay)} to eBay, at once` : ''].filter(Boolean), it = send.length === 1 ? 'it' : 'them'
  return [parts.length ? `${parts.join('; ')}.` : '', low ? `${bids(low)} ${low === 1 ? 'is' : 'are'} held low: yours ${low === 1 ? 'waits and goes' : 'wait and go'} when that ends.` : '',
    set ? `${bids(set)} ${set === 1 ? 'is in force already: it becomes your normal bid' : 'are in force already: they become your normal bids'}, and nothing is sent.` : '',
    now ? `After Send you can stop ${ebay ? `${send.length - ebay === 1 ? 'the one' : `the ${send.length - ebay}`} for Amazon` : it} for ${waitWords()}, and take ${it} back for 24 hours.` : `You can take ${it} back for 24 hours.`].filter(Boolean).join(' ')
}
/** "Now" in the table: the normal bid, from which a change is counted. One that did not come back is low for good until somebody sends it: there the low one. */
export const nowOf = (l: Pick<AdjustLine, 'now' | 'row'>): number | null => (isLeftLow(l.row) ? l.row.bidNow ?? null : l.now)
export const brainSaid = (send: readonly AdjustLine[]): string | null => { const n = send.filter((l) => l.goesManual).length; return n ? `${n === 1 ? 'One of them is' : `${n} of them are`} set by the Brain: it stops there until you let it in again.` : null }

/** What became of one bid, in the words of the result line: it goes, it waits, it went smaller, it did not go and why. */
export function sentSaid(s: Pick<SentBid, 'ok' | 'words' | 'queued' | 'kept' | 'normal' | 'already' | 'stepped' | 'known'>, currency: string): string {
  if (s.known !== undefined || saysStopped(s.words)) return s.words
  if (s.ok) {
    const less = s.stepped ? `. ${money(s.stepped.bidCents, currency)}, not ${money(s.stepped.wantedCents, currency)}: the largest change of one step` : ''
    return `${s.already ? alreadyWords({ alreadyNormal: s.already }, currency) : s.normal ? normalNowWords({ becameNormal: s.normal }, currency) : s.kept ? 'It waits, and comes when the stop ends' : s.queued ? 'On its way' : 'Saved in Nexus, nothing to send'}${less}`
  }
  const past = /own limits: (.*?)(?:\. Choose "Send anyway".*)?$/.exec(s.words)
  if (past) return `Not sent. ${past[1]!.split('; ').map(limitWords).join('. ')}`
  if (/^not sent:/i.test(s.words)) return `Not sent: ${s.words.replace(/^not sent:\s*/i, '').replace(/\s*\([^()]*\)\.?$/, '').replace(/\.$/, '')}. Try again`
  return `Refused: ${plainWords(s.words, { currency }) || s.words}`
}

/**
 * The line over the results: how many go, wait, or did not go, and what can still be done. `left`: those that can be stopped or
 * taken back; `undone`: what the person just did about them.
 */
export function sentLine(results: ReadonlyArray<{ ok: boolean; verb?: string }>, { kept, normal = 0, already = 0, undone, left, queued, now, known, noted = 0 }: { /** So many were in force already: nothing was sent for them. */ normal?: number; /** So many were the normal bid before, too. */ already?: number; /** Of so many only the normal bid went back: their lines say what comes when. */ noted?: number; /** The answer was lost and the server had the press: so many of these wait. */ known?: number; kept: number; undone: 'stopped' | 'back' | null; left: number; queued: readonly Queued[]; now: number }): { tone: 'success' | 'warning'; line: string } {
  const n = (verb: string) => results.filter((r) => r.ok && r.verb === verb).length, bad = results.filter((r) => !r.ok).length, stopped = n('stopped'), back = n('taken back'), sent = n('sent'), tone = bad ? 'warning' as const : 'success' as const
  // "Stop" takes the whole press back: also what Nexus had only saved goes with the ones that wait.
  const can = queued.filter((q) => q.stopAt > now), all = can.length + kept + normal
  const way = !left ? '' : ` ${can.length && all > can.length ? stopSays(Math.min(all, left), secondsLeft(Math.max(...can.map((q) => q.stopAt)), now), left) : wayBackSays(queued, left, now)}`
  const still = Math.min(already, sent), asWas = (n: number) => (n ? `${n} ${n === 1 ? 'was' : 'were'} like this already` : '')
  if (undone === 'back') return { tone, line: bad ? (results.length === 1 ? 'Not taken back: the line says why.' : 'Not all of them are taken back: the lines say why.') : noted ? `Taken back. ${back === 1 ? 'The line says when the bid changes' : 'The lines say when the bids change'}.` : `Taken back. The old ${back === 1 ? 'bid is' : 'bids are'} on ${back === 1 ? 'its' : 'their'} way, or ${back === 1 ? 'comes' : 'come'} back when the stop ends.` }
  if (undone === 'stopped') return { tone, line: `${[stopped ? `${stopped} stopped: nothing was sent` : '', back ? `${back} taken back` : '', sent - still ? `${sent - still} too late to stop` : '', asWas(still), bad ? `${bad} not sent` : ''].filter(Boolean).join(', ')}.${way}` }
  if (known !== undefined) return { tone, line: `Nexus got it, and nothing was sent twice. ${!known ? 'Nothing of it waits: the list shows what changed.' : known === sent ? `${known === 1 ? 'It waits' : `All ${known} wait`} to go.` : `${known} of ${sent} ${known === 1 ? 'waits' : 'wait'} to go: the list shows which.`}${way}` }
  const wait = Math.min(kept, sent), set = Math.min(normal, sent - wait), so = Math.min(already, sent - wait - set), go = sent - wait - set - so
  return { tone, line: `${[go ? `${go} on ${go === 1 ? 'its' : 'their'} way` : '', wait ? `${wait} ${wait === 1 ? 'waits' : 'wait'} for the end of the stop` : '', set ? `${set} saved as your normal ${set === 1 ? 'bid' : 'bids'}` : '', asWas(so), bad ? `${bad} not sent` : ''].filter(Boolean).join(', ')}.${way}` }
}
