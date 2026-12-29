/**
 * Bid page, Bids view — the reads it makes, each through a route that already exists (the hrefs it gets have no
 * `/w/<id>` prefix: the workspace `Link` adds it). The writes go through the ads console's one write reader
 * (`_shared/adsWrite.ts`: the server's own reason, and "Send anyway" past a person's own limits).
 *
 *   GET  /api/advertising/bids?market=&productId=&campaignId=&adGroupId=           the rows, each with its one owner
 *        &portfolioIds=&campaignIds=&adGroupIds=&productIds=                       (the page's filter bar: lists, OR inside, AND across)
 *   GET  /api/advertising/automation/brain/bid-brain/why?targetId=                  the brain's newest decision
 *   GET  /api/advertising/automation/brain/bid-brain/what-if?targetId=&targetAcosPct=
 *   GET  /api/advertising/changes?entityType=AD_TARGET&entityId=&field=bid          one bid's history, with the undo handle
 *   GET  /api/advertising/control-room/guardrail-grid?search=&marketplace=          the campaign's lock (pins) and allowlist
 *   POST /api/advertising/changes/:actionLogId/undo                                 Undo one change
 *   PATCH /api/advertising/campaigns/:id/pins { pinBids }                           lock the campaign's bids / give them back
 *   GET  /api/advertising/bids/suggested?adGroupId=                                 Amazon's suggested bids, per ad group
 *   GET  /api/advertising/bids/cursor?<scope>                                       has anything moved (live)
 *   POST /api/advertising/ad-targets/bulk-bid { entries, reason }                   Change bid and Apply suggested (one or many), sent now
 *   POST /api/advertising/bids/:targetId/mode { mode }                              Auto / Manual for one keyword
 *   POST /api/advertising/bids/modes { changes }                                     the same for many, one answer per line
 *   POST /api/advertising/automation/brain/control { op: 'set-value', … }           a keyword's goal and max (goalModel.ts)
 *   GET  /api/advertising/manager/lines?level=keywords&channels=ebay                 the keywords of eBay (ebayKeywords.ts)
 *   POST /api/ebay-ads/campaigns/:id/keywords/update { updates }                    a new bid of them, one call per campaign
 */
import { getBackendUrl } from '@/lib/backend-url'
import { commandKeyFor, sendCommand } from '@/lib/command-key'
import type { AdsManagerAnswer, AdsManagerKeywordLine } from '@nexus/shared/ads-manager'
import type { ScopeApi } from '../../_shared/scopeFilter/scopeFilterModel'
import { newPress, sendPress, STOPPED_WORDS, type PressAnswer } from '../../../_parts/press'
import type { HELD } from '../../../_parts/stopTime'
import { adsWrite, SEND_NOW, writeOnce, type WriteResult } from '../../../_shared/adsWrite'
import { askedBacks } from '../../../_shared/askedBack'
import { normalBackWords } from '../../../_shared/normalBack'
import { notBackSaid, serverWords } from '../../../_shared/serverWords'
import { lostWords } from '../../../_shared/lostWords'
import { askSendAnyway, notSentPastLimits, type Gone } from '../../../_shared/sendAnyway'
import { bidsQuery, keywordSaid, type BidGridRow, type BidRow, type BidsAnswer } from './bidsModel'
import { ebayKeywordId } from './ebayKeywords'
import { goalResult, type GoalBody } from './goalModel'
import { cursorOf, type BidsCursor } from './liveModel'
import { readBulkBid, type BulkWait, type SentBid, type SuggestedAnswer, type SuggestedState } from './suggestedModel'
import type { FeedRow } from './historyModel'
import { decisionFor, type BrainDecision, type WhatIfDecision } from './whyModel'

/**
 * A read. A refusal throws the server's own words, else "HTTP 500" — never a sentence that repeats the title the page
 * puts above it ("Bids not read").
 */
async function getJson<T>(path: string): Promise<T> {
  const r = await fetch(`${getBackendUrl()}${path}`, { cache: 'no-store' })
  if (!r.ok) {
    const body = (await r.json().catch(() => null)) as { error?: unknown } | null
    const said = typeof body?.error === 'string' && body.error.trim() ? body.error.trim() : null
    throw new Error(said ?? `HTTP ${r.status}`)
  }
  return (await r.json()) as T
}

/** The read's scope; `lists` = the page's filter bar (server params). */
export interface BidsScope { market?: string | null; /** Several markets at once. */ markets?: readonly string[] | null; productId?: string | null; campaignId?: string | null; adGroupId?: string | null; lists?: ScopeApi | null }

/** Amazon's codes for the groups of an automatic campaign come as words, once for the list, its windows and its search. */
const said = (a: BidsAnswer): BidsAnswer => ({ ...a, rows: a.rows.map((r) => ({ ...r, text: keywordSaid(r.text) })) })

export const readBids = async (scope: BidsScope): Promise<BidsAnswer> =>
  said(await getJson<BidsAnswer>(`/api/advertising/bids${bidsQuery(scope)}`))

/** One bid again, as it is now (the review's "Now"): read in its own ad group, archived or paused too. */
export async function readOneBid(row: Pick<BidRow, 'targetId' | 'campaign' | 'adGroup'>): Promise<BidRow | null> {
  const qs = new URLSearchParams({ campaignId: row.campaign.id, adGroupId: row.adGroup.id, status: 'all' })
  const a = said(await getJson<BidsAnswer>(`/api/advertising/bids?${qs}`))
  return a.rows.find((r) => r.targetId === row.targetId) ?? null
}

export async function readWhy(targetId: string): Promise<BrainDecision | null> {
  const a = await getJson<unknown>(`/api/advertising/automation/brain/bid-brain/why?${new URLSearchParams({ targetId })}`)
  return decisionFor<BrainDecision>(a, targetId)
}

export async function readWhatIf(targetId: string, targetAcosPct: number): Promise<WhatIfDecision | null> {
  const qs = new URLSearchParams({ targetId, targetAcosPct: String(targetAcosPct) })
  const a = await getJson<unknown>(`/api/advertising/automation/brain/bid-brain/what-if?${qs}`)
  return decisionFor<WhatIfDecision>(a, targetId)
}

export async function readHistory(targetId: string): Promise<FeedRow[]> {
  const qs = new URLSearchParams({ entityType: 'AD_TARGET', entityId: targetId, field: 'bid', limit: '100' })
  const a = await getJson<{ items?: FeedRow[] }>(`/api/advertising/changes?${qs}`)
  return Array.isArray(a.items) ? a.items : []
}

/** The campaign's own lock on its bids, and whether automation may change it (the allowlist). */
export interface CampaignLock { bidsLocked: boolean; allowlisted: boolean }

export async function readCampaignLock(campaign: { id: string; name: string }, market: string | null): Promise<CampaignLock | null> {
  const qs = new URLSearchParams({ search: campaign.name, limit: '50' })
  if (market && market.toLowerCase() !== 'all') qs.set('marketplace', market.toUpperCase())
  const a = await getJson<{ rows?: Array<{ id: string; managed?: boolean; pins?: { bids?: boolean } }> }>(`/api/advertising/control-room/guardrail-grid?${qs}`)
  const hit = (a.rows ?? []).find((r) => r.id === campaign.id)
  return hit ? { bidsLocked: !!hit.pins?.bids, allowlisted: !!hit.managed } : null
}

/** The old bids of these changes go back; one question when some of them are past a limit of the person now. `note`: only the normal bid went back, and who does the rest. */
export async function undoChanges(ids: readonly string[]): Promise<Map<string, WriteResult & { note?: string | null }>> {
  const said = await askedBacks([...new Set(ids)], (id, yes) => writeOnce(`/api/advertising/changes/${encodeURIComponent(id)}/undo`, { reason: 'Bid page', ...yes }, 'POST'), { inTurn: true })
  return new Map([...said].map(([id, { result: r, body }]) => [id, r.ok ? { ...r, note: normalBackWords(body) } : { ...r, reason: notBackSaid(serverWords(r.reason)) }]))
}

export const setBidLock = (campaignId: string, locked: boolean): Promise<WriteResult> =>
  adsWrite(`/api/advertising/campaigns/${encodeURIComponent(campaignId)}/pins`, { pinBids: locked })

// ── keyword Auto, suggested bids, goal, live (KEYWORD-AUTO.md) ─────────────────────────────────────────────────────

/** One ad group's suggested bids, or why they could not be read. Never throws. */
export async function readSuggested(adGroupId: string): Promise<SuggestedState> {
  try {
    const r = await fetch(`${getBackendUrl()}/api/advertising/bids/suggested?${new URLSearchParams({ adGroupId })}`, { cache: 'no-store' })
    if (!r.ok) {
      const body = (await r.json().catch(() => null)) as { error?: unknown } | null
      return { kind: 'failed', error: typeof body?.error === 'string' && body.error.trim() ? body.error.trim() : `HTTP ${r.status}` }
    }
    const a = (await r.json()) as Partial<SuggestedAnswer>
    return { kind: 'ready', answer: { fetchedAt: a.fetchedAt ?? null, rows: Array.isArray(a.rows) ? a.rows : [], unavailable: a.unavailable ?? null } }
  } catch (e) {
    return { kind: 'failed', error: e instanceof Error ? e.message : String(e) }
  }
}

/** Has anything moved in this scope? null when it did not answer (the next ask tries again). */
export async function readCursor(scope: BidsScope): Promise<BidsCursor | null> {
  try {
    const r = await fetch(`${getBackendUrl()}/api/advertising/bids/cursor${bidsQuery(scope)}`, { cache: 'no-store' })
    return r.ok ? cursorOf(await r.json()) : null
  } catch {
    return null
  }
}

/** What a bulk send says it is, in the change feed: the page and which of its two bid actions sent it. */
export const BID_REASON = { suggested: 'Bid page: suggested bid', change: 'Bid page: change bid' } as const
export type BidReason = (typeof BID_REASON)[keyof typeof BID_REASON]

/** When it goes: at once, or after the seconds in which the page can stop it (`_parts/stopTime.ts` HELD). */
type Timing = typeof SEND_NOW | typeof HELD
async function postBulk(entries: ReadonlyArray<{ targetId: string; bidCents: number }>, confirm: boolean, reason: string, timing: Timing): Promise<PressAnswer> {
  const path = '/api/advertising/ad-targets/bulk-bid', body = { entries: entries.map((e) => ({ adTargetId: e.targetId, bidCents: e.bidCents })), reason, ...(confirm ? { confirmOwnLimits: true } : {}) }
  // Bids that wait their seconds are one press: one "Stop" takes all of them back.
  if ('stopWindow' in timing) return sendPress(path, body, newPress())
  const r = await fetch(`${getBackendUrl()}${path}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ...body, ...timing }) })
  return { status: r.status, body: await r.json().catch(() => ({})), known: null }
}

/**
 * Send many bids (Change bid, Apply suggested) in one call, at once or with the seconds to stop them (`timing`), and read each row's answer with its change's Undo handle.
 * Past his own limits (3A) it asks "Send anyway" once for every row that waits, and sends those again with his yes.
 * Never throws. `reason`: what the change feed says sent them (BID_REASON here).
 */
export async function sendBids(entries: ReadonlyArray<{ targetId: string; bidCents: number }>, reason: string, timing: Timing = SEND_NOW): Promise<SentBid[]> {
  const out = new Map<string, SentBid>()
  const run = async (list: ReadonlyArray<{ targetId: string; bidCents: number }>, confirm: boolean): Promise<BulkWait[]> => {
    try {
      const { status, body, known } = await postBulk(list, confirm, reason, timing)
      if (known) { for (const x of list) out.set(x.targetId, { targetId: x.targetId, ok: known.ok, words: known.words, actionLogId: null, queued: known.ok, ...(known.ok ? { known: known.lines } : {}), ...(known.queue ? { queue: known.queue } : {}) }); return [] }
      const read = readBulkBid(list, status, body)
      for (const r of read.results) out.set(r.targetId, r)
      return read.waits
    } catch {
      for (const x of list) out.set(x.targetId, { targetId: x.targetId, ok: false, words: lostWords(), actionLogId: null })
      return []
    }
  }
  const waits = await run(entries, false)
  if (waits.length) {
    const limits = waits.flatMap((w) => w.limits)
    const again = entries.filter((e) => waits.some((w) => w.adTargetId === e.targetId))
    const went = [...out.values()].flatMap((r) => (r.ok && r.queue ? [{ id: r.targetId, queue: r.queue }] : [])), stopped: Gone['stopped'] = (was = () => true, tookBack) => {
      for (const { id, queue } of went) if (was(queue)) out.set(id, { targetId: id, ok: false, words: STOPPED_WORDS, actionLogId: null })
      for (const r of [...out.values()]) if (r.actionLogId && tookBack?.has(r.actionLogId)) out.set(r.targetId, { targetId: r.targetId, ok: false, words: STOPPED_WORDS, actionLogId: null })
    }
    if (await askSendAnyway(limits, again.length, { n: went.length, queued: went.map((w) => w.queue), stopped })) await run(again, true)
    else for (const e of again) out.set(e.targetId, { targetId: e.targetId, ok: false, words: notSentPastLimits(waits.filter((w) => w.adTargetId === e.targetId).flatMap((w) => w.limits)), actionLogId: null })
  }
  return entries.map((e) => out.get(e.targetId) ?? { targetId: e.targetId, ok: false, words: 'No answer from the server.', actionLogId: null })
}

export interface KeywordModeChange { targetId: string; mode: 'AUTO' | 'MANUAL' }
/** The same for many in one request (200 at a time), an answer per keyword. Never throws. */
export async function setKeywordModes(changes: readonly KeywordModeChange[]): Promise<Record<string, { ok: boolean; words: string }>> {
  const out: Record<string, { ok: boolean; words: string }> = {}
  for (let i = 0; i < changes.length; i += 200) {
    const part = changes.slice(i, i + 200)
    try {
      const r = await fetch(`${getBackendUrl()}/api/advertising/bids/modes`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ changes: part }) })
      const b = (await r.json().catch(() => null)) as { results?: Array<{ targetId: string; ok: boolean; words: string }>; error?: string } | null
      for (const c of part) { const x = b?.results?.find((y) => y.targetId === c.targetId); out[c.targetId] = x ? { ok: x.ok, words: x.words } : { ok: false, words: b?.error ?? `Not saved (HTTP ${r.status})` } }
    } catch { for (const c of part) out[c.targetId] = { ok: false, words: lostWords() } }
  }
  return out
}

// ── eBay ────────────────────────────────────────────────────────────────────────────────────────────────────────────

const EBAY_PAGE = 200, EBAY_PAGES = 10
/** The keywords of eBay of the last 7 days, those that cost most first; `more`: how many stand beyond the 2,000 read. */
export async function readEbayKeywords(markets: readonly string[] | null): Promise<{ lines: AdsManagerKeywordLine[]; more: number }> {
  const day = (back: number) => new Date(Date.now() - back * 86_400_000).toISOString().slice(0, 10), lines: AdsManagerKeywordLine[] = []
  let page = 1, pages = 1, all = 0
  do {
    const q = new URLSearchParams({ level: 'keywords', channels: 'ebay', from: day(7), to: day(1), status: 'on', size: String(EBAY_PAGE), page: String(page), ...(markets ? { markets: markets.join(',') } : {}) })
    const a = await getJson<AdsManagerAnswer<AdsManagerKeywordLine>>(`/api/advertising/manager/lines?${q}`)
    lines.push(...a.lines); pages = a.page.pages; all = a.page.lines
  } while (++page <= Math.min(pages, EBAY_PAGES))
  return { lines, more: Math.max(0, all - lines.length) }
}
/** New bids of eBay keywords: the route takes one campaign at a time and answers in the order it was asked. Never throws. */
export async function sendEbayBids(list: ReadonlyArray<{ row: BidGridRow; bidCents: number }>): Promise<Record<string, { ok: boolean; words: string }>> {
  const out: Record<string, { ok: boolean; words: string }> = {}
  for (const campaign of new Set(list.map((l) => l.row.campaign.id))) {
    const mine = list.filter((l) => l.row.campaign.id === campaign)
    try {
      const r = await fetch(`${getBackendUrl()}/api/ebay-ads/campaigns/${encodeURIComponent(campaign)}/keywords/update`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ updates: mine.map((l) => ({ keywordId: ebayKeywordId(l.row), bidCents: l.bidCents })) }) })
      const b = (await r.json().catch(() => null)) as { mode?: string; results?: Array<{ ok: boolean; error?: string | null }>; error?: string; message?: string } | null
      mine.forEach((l, i) => { const x = b?.results?.[i]; out[l.row.targetId] = !r.ok || !x ? { ok: false, words: `Refused: ${b?.error ?? b?.message ?? `HTTP ${r.status}`}` } : x.ok ? { ok: true, words: b?.mode === 'sandbox' ? 'Saved: eBay is in test mode' : 'Sent to eBay' } : { ok: false, words: `Refused: ${x.error ?? 'eBay gave no reason'}` } })
    } catch { for (const l of mine) out[l.row.targetId] = { ok: false, words: lostWords() } }
  }
  return out
}

/** One goal setting through the brain's control route (approved in the same click; it runs 20 seconds later: `approvalId` stops it until then). Never throws. */
export async function saveGoalSetting(body: GoalBody): Promise<{ ok: boolean; words: string; warnings: string[]; approvalId?: string }> {
  try {
    const { response, body: answer } = await sendCommand(commandKeyFor(`brain-control:${body.ref}:${body.key}`), `${getBackendUrl()}/api/advertising/automation/brain/control`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
    const approvalId = (answer as { approvalId?: unknown } | null)?.approvalId
    return { ...goalResult(response.status, answer), ...(typeof approvalId === 'string' ? { approvalId } : {}) }
  } catch {
    return { ok: false, words: lostWords(), warnings: [] }
  }
}
