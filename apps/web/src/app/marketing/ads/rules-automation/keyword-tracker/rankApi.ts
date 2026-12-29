/** Every call of the page Rank & share. A read throws with the server's words; a write says how it went, and never throws. */
import { newPress, pressIn, queuedIn, sendPress, type PressIn } from '../../_parts/press'
import { askedBack } from '../../_shared/askedBack'
import { normalBackWords } from '../../_shared/normalBack'
import { isLost, lostWords } from '../../_shared/lostWords'
import { plainWords } from '../../_shared/serverWords'
import { getJson, noOf, plainly, send, type Sent } from '../_searches/requests'
import type { RowSaid, Stop } from '../_searches/useActs'
import type { Applied, BidLook, ChangesAnswer, MarketsAnswer, RulesNumbers, ShareAnswer, TermAnswer, WeeksAnswer, WordsAnswer } from './rankTypes'

const ADS = '/api/advertising'
export interface Scope { line?: string; portfolio?: string; campaign?: string }
export interface Asked extends Scope { market: string; week: string | null }
const query = (o: Readonly<Record<string, string | number | null | undefined>>): string => { const p = new URLSearchParams(); for (const [k, v] of Object.entries(o)) if (v != null && v !== '') p.set(k, String(v)); return p.toString() }
const scopeOf = ({ line, portfolio, campaign }: Scope) => ({ line, portfolio, campaign })

/** The whole market of a week, brand words too: the page leaves them out itself, so its switch costs no read. */
export const readShare = (a: Asked, adDays: string) => getJson<ShareAnswer>(`${ADS}/share-of-voice-page?${query({ market: a.market, ...scopeOf(a), branded: 1, limit: 2000, adWindow: adDays, period: a.week })}`)
export const readWeeks = (a: Asked) => getJson<WeeksAnswer>(`${ADS}/rank-share/weeks?${query({ market: a.market, week: a.week, ...scopeOf(a) })}`)
export const readTerm = (a: Asked, word: string) => getJson<TermAnswer>(`${ADS}/rank-share/term?${query({ market: a.market, q: word, week: a.week, ...scopeOf(a) })}`)
export const readMarkets = () => getJson<MarketsAnswer>(`${ADS}/rank-share/markets`)
export const readWords = (market: string) => getJson<WordsAnswer>(`${ADS}/rank-share/words?${query({ market })}`)
export const readRuleNumbers = () => getJson<RulesNumbers>(`${ADS}/rank-share/rules`)
export const readChanges = (market: string, word: string, days: number) => getJson<ChangesAnswer>(`${ADS}/keyword-actions/changes?${query({ market, term: word, days, limit: 200 })}`)

// ── one bid for all lines of a search ────────────────────────────────────────────────────────────────────────────────

export const readLook = (market: string, word: string, cents: number, sleeping: boolean) => getJson<BidLook>(`${ADS}/keyword-actions/preview?${query({ market, term: word, bidCents: cents, includeSuppressed: sleeping ? 1 : null, lines: 1 })}`)

/** What became of a press: each line by its id, one thing to stop, and the handle that takes all of it back later. */
export interface BidsSent { said: RowSaid; lines: Record<string, RowSaid>; stop: Omit<Stop, 'rows'> | null; proposalId: string | null; undo: string | null; sent: number; known?: true; /** The lines whose hour had this number in force already: nothing was sent for them, it is their normal bid now. */ normal?: string[] }
const nothing = (words: string, proposalId: string | null = null, lines: Record<string, RowSaid> = {}): BidsSent => ({ said: { ok: false, words }, lines, stop: null, proposalId, undo: null, sent: 0 })
const NORMAL_NOW = 'It is your normal bid now'
const lineSaid = (r: Applied['rows'][number]): RowSaid => (r.outcome === 'APPLIED' ? { ok: true, words: r.becameNormal ? NORMAL_NOW : 'On its way' } : { ok: false, words: r.code === 'campaign_suppressed' ? 'This campaign is held low now. When that ends, its old bid comes back, over yours' : r.reason ?? 'Refused' })

/** Carries out a bid that waits, as one press: it can be stopped for some seconds, all lines together. */
export async function applyAsk(proposalId: string, sleeping = false): Promise<BidsSent> {
  try {
    const a = await sendPress(`${ADS}/keyword-actions/apply`, { proposalId, ...(sleeping ? { includeSuppressed: true } : {}) }, newPress())
    if (a.known) return a.known.ok ? { said: { ok: true, words: a.known.words }, lines: {}, stop: a.known.queue ?? null, proposalId, undo: null, sent: a.known.lines, known: true } : nothing(a.known.words, proposalId)
    const b = a.body as (Applied & { error?: string }) | null, lines = Object.fromEntries((b?.rows ?? []).map((r) => [r.adTargetId, lineSaid(r)]))
    if (a.status >= 400 || !b?.applied) return nothing(noOf(a.status, a.body), proposalId, lines)
    const press: PressIn | null = pressIn(a.body)
    if (press?.stopped) return nothing(press.why ?? 'Stopped. Nothing was sent', proposalId, lines)
    const queued = b.rows.flatMap((r) => queuedIn(press, r) ?? []), normal = b.rows.flatMap((x) => (x.becameNormal ? [x.adTargetId] : []))
    return { said: { ok: true, words: normal.length && normal.length === b.applied ? NORMAL_NOW : 'On its way' }, lines, stop: queued.length ? { queueId: press ? `press:${press.pressId}` : queued[0]!.queueId, stopAt: Math.max(...queued.map((q) => q.stopAt)), ...(press ? { pressId: press.pressId } : {}) } : null, proposalId, undo: b.undoHandleActionLogId, sent: b.applied, ...(normal.length ? { normal } : {}) }
  } catch { return nothing(lostWords(), proposalId) }
}
/** Writes down one bid for all lines of a search. Nothing is sent: it waits for a yes. */
export async function keepBid(market: string, word: string, cents: number, sleeping: boolean): Promise<Sent<{ id: string }>> {
  return send<{ id: string }>(`${ADS}/keyword-actions/propose`, { market, term: word, bidCents: cents, ...(sleeping ? { includeSuppressed: true } : {}) })
}
export const sayNo = async (proposalId: string): Promise<Sent<unknown>> => plainly(await send(`${ADS}/keyword-actions/dismiss`, { proposalId }))
export const takeNoBack = async (proposalId: string): Promise<Sent<unknown>> => plainly(await send(`${ADS}/keyword-actions/dismiss`, { proposalId, back: true }))
/** Sets the bids now. What did not go is not left waiting: nobody asked for a question. */
export async function setBids(market: string, word: string, cents: number, sleeping: boolean): Promise<BidsSent> {
  const made = await keepBid(market, word, cents, sleeping)
  if (!made.ok) return nothing(made.words)
  const out = await applyAsk(made.data.id, sleeping)
  if (!out.said.ok) await sayNo(made.data.id)
  return out
}
/** Puts back a change of these bids; the ones that were set together go back together. A line that changed since stays, and the answer says so. */
export async function takeBack(actionLogId: string): Promise<{ ok: boolean; words: string }> {
  const { out } = await askedBack(async (yes) => { const out = await send<{ reversed: number; changedSince?: number; reason?: string; failed?: number }>(`${ADS}/keyword-actions/undo`, { actionLogId, ...yes }); return { out, status: out.ok ? 200 : out.status, body: out.ok ? out.data : out.body } })
  if (!out.ok) return { ok: false, words: isLost(out) ? out.words : plainWords(out.words) || 'It did not go back' }
  const b = { ...out.data, reason: out.data.reason && `${plainWords(out.data.reason)}.` }, only = normalBackWords(b)
  return { ok: true, words: `${only ? `${only}.` : `${b.reversed === 1 ? '1 bid goes' : `${b.reversed} bids go`} back now.`}${b.changedSince && b.reason ? ` ${b.reason}` : ''}` }
}

// ── lists ────────────────────────────────────────────────────────────────────────────────────────────────────────────

const LISTS = `${ADS}/keyword-watchlists`, at = (id: string) => `${LISTS}/${encodeURIComponent(id)}`
export interface Term { id: string; term: string; isBranded: boolean; addedFrom: string | null }
export const readTerms = async (id: string): Promise<Term[]> => (await getJson<{ items: Term[] }>(`${at(id)}/terms`)).items
export const makeList = async (market: string, name: string) => plainly(await send<{ watchlist: { id: string } }>(LISTS, { market, name }))
export const renameList = async (id: string, name: string) => plainly(await send(at(id), { name }, undefined, 'PATCH'))
export const openWith = async (id: string) => plainly(await send(at(id), { isDefault: true }, undefined, 'PATCH'))
export const dropList = async (id: string) => plainly(await send<{ deleted: { terms: number; promoted: string | null } }>(at(id), undefined, undefined, 'DELETE'))
export const addWords = async (id: string, terms: readonly string[], addedFrom = 'manual') => plainly(await send<{ result: { added: number; duplicates: number } }>(`${at(id)}/terms`, { terms, addedFrom }))
export const bringSet = async (id: string, coverageSetId: string) => plainly(await send<{ result: { added: number; duplicates: number } }>(`${at(id)}/import`, { coverageSetId }))
export const dropWords = async (id: string, termIds: readonly string[]) => plainly(await send<{ removed: number }>(`${at(id)}/terms`, { termIds }, undefined, 'DELETE'))
export const markBrand = async (id: string, termId: string, isBranded: boolean) => plainly(await send(`${at(id)}/terms/${encodeURIComponent(termId)}`, { isBranded }, undefined, 'PATCH'))

// ── places from a file ───────────────────────────────────────────────────────────────────────────────────────────────

export interface Place { keyword: string; marketplace: string; organicRank: number; capturedAt: string }
export const loadPlaces = (ranks: readonly Place[]) => send<{ ingested: number }>(`${ADS}/keyword-ranks`, { ranks: ranks.map((r) => ({ ...r, source: 'file' })) })
