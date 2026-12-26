/**
 * Keyword Harvest page — every call to the harvest API, ONE client for the three lanes (2026-10-11, wave 2). Shapes:
 * `./types.ts`. Contract: `02-harvest/HCORE-API.md`. Every route is `/api/advertising/harvest/…`, never cached.
 *
 * A read throws the server's own words (`{ error }`), else "HTTP <status>" — never a sentence that repeats the title the
 * page puts above it. A write never throws: it answers `{ ok: true, data }` or `{ ok: false, status, words }` (409 =
 * the plan moved since the preview → preview again), so a review can show the refusal in its own row.
 *
 * Nothing here writes to Amazon: apply and undo are ONE approval request each; skip / unskip and the rules / sources
 * writes are Nexus settings.
 */
import { getBackendUrl } from '@/lib/backend-url'
import { commandKeyFor, sendCommand, type CommandKey } from '@/lib/command-key'
import { newPress, pressIn, sendPress, wasStopped } from '../../../_parts/press'
import { lostWords } from '../../../_shared/lostWords'
import { CHANGED } from '../../../_shared/shown'
import { oneWord } from '../../bid/rules/bidRulesModel'
import { addApiParams } from '../../_shared/scopeFilter/scopeFilterModel'
import type {
  ApplyAnswer, ApplyBody, CandidateQuery, CandidatesAnswer, DecideAnswer, HarvestDestinations, HarvestMatch,
  HarvestRulesAnswer, HarvestSourcesAnswer, HistoryAnswer, HistoryQuery, NumbersAnswer, PreviewAnswer, PreviewBody,
  HarvestCandidateRow, RuleArchiveAnswer, SkipAnswer, SkipDays,
  SourcesAssignAnswer, SourcesDetachAnswer, SourcesPauseAnswer, SourcesResumeAnswer, UndoAnswer, UndoBody, WaitingDecision,
} from './types'

const BASE = '/api/advertising/harvest'
const JSON_HEADERS = { 'Content-Type': 'application/json' }

/** A write's answer: the body, or the refusal in the server's words with its status (409: the plan moved; `changed`: these rows, as they are now). */
export type Sent<T> = { ok: true; data: T } | { ok: false; status: number; words: string; changed?: HarvestCandidateRow[] }

/** The server's own words from a refusal body, else "HTTP <status>". Pure. */
export function refusalOf(status: number, body: unknown): string {
  const said = body && typeof body === 'object' ? (body as { error?: unknown }).error : null
  if (typeof said === 'string' && said.trim()) return said.trim()
  return `HTTP ${status}`
}

/** The same for a write: when the server only broke, nobody knows if it is done. */
export function noOf(status: number, body: unknown): string { const no = refusalOf(status, body); return status >= 500 && (no === `HTTP ${status}` || no === 'Internal Server Error') ? lostWords() : no }

/** The query string of a candidates read (only what is set; `state` and comma lists joined). Pure, without '?'. */
export function candidateSearch(q: CandidateQuery): string {
  const out = new URLSearchParams()
  out.set('market', q.market && q.market.trim() ? q.market.trim() : 'all')
  const put = (k: string, v: string | number | null | undefined) => { if (v != null && String(v).trim() !== '') out.set(k, String(v).trim()) }
  put('productId', q.productId)
  put('portfolioId', q.portfolioId)
  put('campaignId', q.campaignId)
  put('adGroupId', q.adGroupId)
  addApiParams(out, q.lists)
  if (q.state?.length) out.set('state', q.state.join(','))
  put('owner', q.owner)
  put('kind', q.kind)
  put('q', q.q)
  put('page', q.page)
  put('pageSize', q.pageSize)
  put('sort', q.sort)
  return out.toString()
}

async function getJson<T>(path: string): Promise<T> {
  const r = await fetch(`${getBackendUrl()}${BASE}${path}`, { cache: 'no-store' })
  const body = await r.json().catch(() => null)
  if (!r.ok) throw new Error(refusalOf(r.status, body))
  return body as T
}

/** `slot`: the press's key for a route that keeps command receipts — sent through sendCommand, so a resend runs once. */
async function send<T>(path: string, body: unknown, slot?: CommandKey): Promise<Sent<T>> {
  try {
    const init: RequestInit = { method: 'POST', headers: JSON_HEADERS, body: JSON.stringify(body ?? {}), cache: 'no-store' }
    let r: Response
    let j: unknown
    if (slot) ({ response: r, body: j } = await sendCommand(slot, `${getBackendUrl()}${BASE}${path}`, init))
    else {
      r = await fetch(`${getBackendUrl()}${BASE}${path}`, init)
      j = await r.json().catch(() => null)
    }
    const changed = r.status === 409 ? (j as { changed?: HarvestCandidateRow[] } | null)?.changed : undefined
    if (!r.ok) return { ok: false, status: r.status, words: changed ? CHANGED : noOf(r.status, j), ...(changed ? { changed } : {}) }
    return { ok: true, data: j as T }
  } catch {
    return { ok: false, status: 0, words: lostWords() }
  }
}

// ── terms ─────────────────────────────────────────────────────────────────────────────────────────────────────────────

/** GET /candidates — one page of terms, the tiles' totals, the bar and the data day. */
export const readCandidates = (q: CandidateQuery): Promise<CandidatesAnswer> => getJson(`/candidates?${candidateSearch(q)}`)

/** GET /destinations — the product's portfolio → campaign → ad group tree, by a candidate or by market + product. */
export function readDestinations(by: { candidateId: string; match?: HarvestMatch } | { market: string; productId: string; match?: HarvestMatch }): Promise<HarvestDestinations> {
  const qs = new URLSearchParams()
  if ('candidateId' in by) qs.set('candidateId', by.candidateId)
  else { qs.set('market', by.market); qs.set('productId', by.productId) }
  if (by.match) qs.set('match', by.match)
  return getJson(`/destinations?${qs}`)
}

/** POST /numbers — the weeks and the places of at most 100 terms (writes nothing). */
export async function readNumbers(items: ReadonlyArray<{ id: string; term: string; adGroupIds: readonly string[] }>): Promise<NumbersAnswer> {
  const out = await send<NumbersAnswer>('/numbers', { items })
  if (!out.ok) throw new Error(out.words)
  return out.data
}

/** GET /history — harvest records (every actor), judged, with undo availability. */
export function readHistory(q: HistoryQuery): Promise<HistoryAnswer> {
  const qs = new URLSearchParams({ market: q.market && q.market.trim() ? q.market.trim() : 'all' })
  if (q.productId) qs.set('productId', q.productId)
  if (q.days) qs.set('days', String(q.days))
  if (q.actor) qs.set('actor', q.actor)
  if (q.verdict) qs.set('verdict', q.verdict)
  if (q.ids?.length) qs.set('ids', q.ids.join(','))
  return getJson(`/history?${qs}`)
}

/** POST /preview — the change set step by step, with its planHash. Writes nothing. */
export const previewHarvest = (body: PreviewBody): Promise<Sent<PreviewAnswer>> => send('/preview', body)

/** POST /apply — ONE apply-harvest request (202). 409: the plan moved since the preview → preview again. */
export const applyHarvest = (body: ApplyBody): Promise<Sent<ApplyAnswer>> => send('/apply', body, commandKeyFor(`harvest-apply:${body.planHash}:${JSON.stringify(body.items.map((i) => i.shown ?? null))}`))

/** POST /undo — ONE request: lift the blocks each harvest added, then pause its keyword (never archive). */
export const undoHarvests = (body: UndoBody): Promise<Sent<UndoAnswer>> => send('/undo', body, commandKeyFor(`harvest-undo:${body.harvestIds.join(',')}`))

/** POST /skip — hide terms 7 d, 30 d or for good (Nexus only, at once; unskip is its undo). */
export const skipTerms = (ids: readonly string[], days: SkipDays): Promise<Sent<SkipAnswer>> => send('/skip', { ids, days })

/** POST /unskip — show skipped terms again. */
export const unskipTerms = (ids: readonly string[]): Promise<Sent<SkipAnswer>> => send('/unskip', { ids })

/** POST /waiting/decide — approve / reject harvest requests as the person on the page (the Approvals page's own path).
 *  A yes to a rule's card carries its stamp (`shown`): other content since, and nothing is sent. */
export async function decideWaiting(decisions: readonly WaitingDecision[], reason?: string): Promise<Sent<DecideAnswer>> {
  const body = { decisions, ...(reason ? { reason } : {}) }
  if (!decisions.some((d) => d.decide === 'approve')) return send('/waiting/decide', body)
  try {
    const a = await sendPress(`${BASE}/waiting/decide`, body, newPress())
    if (a.known) { const { ok, words, queue } = a.known; return { ok: true, data: { results: decisions.map((d) => ({ approvalId: d.approvalId, ok, ...(ok ? { queued: [], known: words } : { error: words }), ...(queue ? { queue } : {}) })) } } }
    if (a.status >= 400) return { ok: false, status: a.status, words: noOf(a.status, a.body) }
    const press = pressIn(a.body)
    return { ok: true, data: { results: ((a.body as DecideAnswer | null)?.results ?? []).map((r) => (wasStopped(press, { ...r, queued: !!r.queued?.length }) ? { approvalId: r.approvalId, ok: false, error: press!.why } : { ...r, press })) } }
  } catch { return { ok: false, status: 0, words: lostWords() } }
}

// ── rules ─────────────────────────────────────────────────────────────────────────────────────────────────────────────

const marketParam = (market: string | null | undefined) => (market && market !== 'all' ? `?market=${encodeURIComponent(market)}` : '')

export const readHarvestRules = async (market: string | null): Promise<HarvestRulesAnswer> => { const a = await getJson<HarvestRulesAnswer>(`/rules${marketParam(market)}`); return { ...a, rules: (a.rules ?? []).map(oneWord) } }

export const archiveHarvestRule = (id: string): Promise<Sent<RuleArchiveAnswer>> => send(`/rules/${encodeURIComponent(id)}/archive`, {})
export const unarchiveHarvestRule = (id: string): Promise<Sent<RuleArchiveAnswer>> => send(`/rules/${encodeURIComponent(id)}/unarchive`, {})

// ── sources ───────────────────────────────────────────────────────────────────────────────────────────────────────────

export const readHarvestSources = (market: string): Promise<HarvestSourcesAnswer> => getJson(`/sources?market=${encodeURIComponent(market)}`)
export const assignSources = (ruleId: string, adGroupIds: readonly string[]): Promise<Sent<SourcesAssignAnswer>> => send('/sources/assign', { ruleId, adGroupIds })
export const detachSources = (adGroupIds: readonly string[], ruleId?: string | null): Promise<Sent<SourcesDetachAnswer>> =>
  send('/sources/detach', { adGroupIds, ...(ruleId ? { ruleId } : {}) })
export const pauseSources = (adGroupIds: readonly string[], reason?: string): Promise<Sent<SourcesPauseAnswer>> =>
  send('/sources/pause', { adGroupIds, ...(reason ? { reason } : {}) })
export const resumeSources = (adGroupIds: readonly string[]): Promise<Sent<SourcesResumeAnswer>> => send('/sources/resume', { adGroupIds })

// ── an approval's undo window ─────────────────────────────────────────────────────────────────────────────────────────

/**
 * Take back an approve that has not run yet (the approvals' own undo window: POST /api/agent/fleet/approvals/:id/undo).
 * The Done screen's Undo after an Approve, a harvest or an undo of a harvest approved on this page.
 */
export async function takeBackApproval(approvalId: string): Promise<Sent<unknown>> {
  try {
    const r = await fetch(`${getBackendUrl()}/api/agent/fleet/approvals/${encodeURIComponent(approvalId)}/undo`, { method: 'POST', headers: JSON_HEADERS, body: '{}', cache: 'no-store' })
    const j = await r.json().catch(() => null)
    if (!r.ok || (j && typeof j === 'object' && (j as { ok?: unknown }).ok === false)) return { ok: false, status: r.status, words: refusalOf(r.status, j) }
    return { ok: true, data: j }
  } catch {
    return { ok: false, status: 0, words: lostWords('stopped') }
  }
}
