/**
 * Bid page, Rules view — every call the view makes (2026-10-10). Reads: the bid-rules API (list, history, preview), the
 * stored rule, its runs, the brain's clash view, a rule's waiting asks. Writes, each only after the person saved it in the
 * review dialog: the one level route, a builder rule's belt, archive / unarchive, undo of one change, roll back of one
 * run, approve / reject of asks, the Brain's Stop / Start again (after its own confirm). A rule is made and edited in the
 * bid builder (its own calls). Every refusal comes back in the server's own words.
 */
import type { EbayShown, Shown } from '../../_shared/shown'
import { getBackendUrl } from '@/lib/backend-url'
import { commandKeyFor, sendCommand, type CommandKey } from '@/lib/command-key'
import type { BidMode, BidRulesAnswer } from '../bid/rules/bidRulesModel'
import { LEVEL_OF_MODE } from '../bid/rules/bidRulesModel'
import { modeSteps, refusalWords, withBelt } from './ruleChanges'
import { ruleLevel } from '../_shared/ruleBuilderSave'
import { ebayIdOf, ebayModeBody, type EbayProposal, type EbayRule, type EbayState } from './ebayRules'
import type { StoredRule } from './ruleSettings'
import type { KillAnswer, KillBody } from '../bid/rules/brainStop'
import { askUndoResults, chunks, routeMissing, withPress, type BidOwnerInfo, type BulkResult, type WaitingSuggestion } from './waitingModel'
import { newPress, pressIn, sendPress } from '../../_parts/press'
import { askSendAnyway, notSentPastLimits } from '../../_shared/sendAnyway'
import { addApiParams, type ScopeApi } from '../_shared/scopeFilter/scopeFilterModel'
import type { ReviewResult } from '@/design-system/patterns'

const api = (path: string) => `${getBackendUrl()}/api/advertising${path}`
const JSON_HEADERS = { 'Content-Type': 'application/json' }

async function readJson<T>(res: Response): Promise<T> {
  const body = await res.json().catch(() => null)
  if (!res.ok) throw new Error(refusalWords(res.status, body))
  return body as T
}

/** `lost`: no clear answer, or only a part of it was written: nobody knows what stands there now. */
export type Outcome = { ok: true; body: unknown } | { ok: false; words: string; lost?: true }

/** `slot`: the press's key for a route that keeps command receipts — sent through sendCommand, so a resend runs once. */
async function send(path: string, method: 'POST' | 'PATCH', body?: unknown, slot?: CommandKey): Promise<Outcome> {
  try {
    const init: RequestInit = { method, headers: JSON_HEADERS, ...(body !== undefined ? { body: JSON.stringify(body) } : {}) }
    let res: Response
    let j: unknown
    if (slot) ({ response: res, body: j } = await sendCommand(slot, api(path), init))
    else {
      res = await fetch(api(path), init)
      j = await res.json().catch(() => null)
    }
    // `ok: false` beside an answer per line means "not all of them": the lines say which, and why.
    const perLine = !!j && typeof j === 'object' && ('reversed' in j || Array.isArray((j as { results?: unknown }).results))
    if (!res.ok || (j && typeof j === 'object' && (j as { ok?: unknown }).ok === false && !perLine)) return { ok: false, words: refusalWords(res.status, j), ...(res.status >= 500 ? { lost: true as const } : {}) }
    return { ok: true, body: j }
  } catch (e) {
    return { ok: false, words: `No answer: ${(e as Error).message}`, lost: true }
  }
}

// ── reads ───────────────────────────────────────────────────────────────────────────────────────────────────────────

export const marketQuery = (market: string) => (market && market !== 'all' ? `market=${encodeURIComponent(market)}` : '')

/**
 * The rules of the market; the filter bar's lists narrow the clash count only (the page narrows the rules itself).
 * `markets`: several at once; the server then counts what waits inside them.
 */
export async function fetchRules(market: string, lists?: ScopeApi | null, markets?: readonly string[] | null): Promise<BidRulesAnswer> {
  const p = addApiParams(new URLSearchParams(marketQuery(market)), lists)
  if (markets?.length) p.set('markets', markets.join(','))
  const q = p.toString()
  return readJson(await fetch(api(`/bid-rules${q ? `?${q}` : ''}`), { cache: 'no-store' }))
}

/** One day of a rule: the bids it changed, and the ACoS of the keywords it changed. */
export interface RuleDay { day: string; changes: number; acosPct?: number | null }

export async function fetchStoredRule(id: string): Promise<StoredRule> {
  const j = await readJson<{ rule: StoredRule }>(await fetch(api(`/automation-rules/${encodeURIComponent(id)}`), { cache: 'no-store' }))
  return j.rule
}

export interface BrainDiffDay { day: string; decided: number; agree: number; higher: number; lower: number; hold: number; conflicts: number; writes: number; brainWrites: number }
/** The brain's diff view: its server switch, the campaigns it owns now (LIVE or HELD) and its days. */
export async function fetchBrainDiff(market: string, lists?: ScopeApi | null): Promise<{ mode: string; owned: string[]; days: BrainDiffDay[] }> {
  const q = addApiParams(new URLSearchParams(['days=7', marketQuery(market)].filter(Boolean).join('&')), lists).toString()
  const j = await readJson<{ mode?: string; owned?: string[]; days?: BrainDiffDay[] }>(await fetch(api(`/automation/brain/bid-brain/diff?${q}`), { cache: 'no-store' }))
  return { mode: j.mode ?? '', owned: Array.isArray(j.owned) ? j.owned : [], days: Array.isArray(j.days) ? j.days : [] }
}

/** The answer of a brain request asked and approved in one click (advertising-brain.routes.ts `ask`). */
export interface BrainAsk {
  approvalId: string
  status: string
  executeAfter?: string
  needsCode?: boolean
  approve?: { ok: boolean; code?: string; error?: string }
}

/**
 * POST /automation/brain/bid-brain/enrollment — one campaign to Auto (`live`: the brain becomes its one bid writer) or
 * back to Watch (`shadow`). Asked and approved by this person in one click (no code since 2026-10-12); when the approve
 * is refused the request waits (its id comes back): approved with a code when the API asks one (`needsCode`), or rejected.
 */
export async function askEnrollment(campaignId: string, op: 'live' | 'shadow'): Promise<{ ok: true; body: BrainAsk } | { ok: false; words: string; lost?: true }> {
  const out = await send('/automation/brain/bid-brain/enrollment', 'POST', { campaignId, op, approve: true, why: 'set on the Bid page' }, commandKeyFor(`brain-bid-enrollment:${campaignId}:${op}`))
  if (!out.ok) return out
  const body = out.body as BrainAsk | null
  return body && typeof body.approvalId === 'string' ? { ok: true, body } : { ok: false, words: 'No request came back' }
}

/**
 * POST /automation/brain/kill — the Brain's Stop (op kill: runs at once on this click, recorded and undoable) or its Start
 * again (op end, approved in the same click; a refused approve leaves the request waiting, its id comes back).
 * The body is `brainStop.ts` stopBody / startBody.
 */
export async function askBrainKill(body: KillBody): Promise<{ ok: true; body: KillAnswer } | { ok: false; words: string }> {
  const out = await send('/automation/brain/kill', 'POST', body, commandKeyFor(`brain-kill:${body.op}:${body.market ?? 'all'}`))
  if (!out.ok) return out
  const answer = out.body as KillAnswer | null
  return answer && typeof answer.approvalId === 'string' ? { ok: true, body: answer } : { ok: false, words: 'No request came back' }
}

/** POST /automation/brain/requests/:id/decide — approve a waiting brain request (with the code when it raises) or reject it. */
export async function decideBrainRequest(approvalId: string, decision: 'approve' | 'reject', code?: string): Promise<{ ok: true; executeAfter?: string } | { ok: false; words: string }> {
  const out = await send(`/automation/brain/requests/${encodeURIComponent(approvalId)}/decide`, 'POST', { decision, ...(code ? { code } : {}) }, commandKeyFor(`brain-request-decide:${approvalId}`))
  if (!out.ok) return out
  const body = out.body as { executeAfter?: string } | null
  return { ok: true, ...(body?.executeAfter ? { executeAfter: body.executeAfter } : {}) }
}

/**
 * Take back what the Brain was told a moment ago: an approved request runs only after its 20 seconds. True: it was stopped
 * and nothing is left waiting. False: it ran already, so the value of before has to be set again.
 */
export async function withdrawApproval(approvalId: string): Promise<boolean> {
  try {
    const res = await fetch(`${getBackendUrl()}/api/agent/fleet/approvals/${encodeURIComponent(approvalId)}/undo`, { method: 'POST', headers: JSON_HEADERS, body: '{}', cache: 'no-store' })
    const j = await res.json().catch(() => null) as { ok?: boolean } | null
    if (!res.ok || j?.ok === false) return false
    return (await decideBrainRequest(approvalId, 'reject')).ok
  } catch { return false }
}

export interface UndoPreview { found: boolean; eligible: boolean; reason?: string; groupedWith?: number }
export async function fetchUndoPreview(changeId: string): Promise<UndoPreview> {
  return readJson(await fetch(api(`/changes/${encodeURIComponent(changeId)}/undo-preview`), { cache: 'no-store' }))
}

// ── a rule's waiting asks (the Suggestions page's own endpoints) ──────────────────────────────────────────────────

/** The server's cap on one read of the suggestions list (advertising.routes.ts GET /suggestions). */
export const SUGGESTIONS_LIMIT = 1000

export async function fetchSuggestions(status: 'pending' | 'applied', market: string): Promise<{ items: WaitingSuggestion[]; capped: boolean }> {
  const q = [`status=${status}`, `limit=${SUGGESTIONS_LIMIT}`, marketQuery(market)].filter(Boolean).join('&')
  const j = await readJson<{ items?: WaitingSuggestion[]; total?: number }>(await fetch(api(`/suggestions?${q}`), { cache: 'no-store' }))
  const items = Array.isArray(j.items) ? j.items : []
  return { items, capped: typeof j.total === 'number' && j.total > SUGGESTIONS_LIMIT }
}

/** Who sets each bid of these campaigns now, by target id: one read for all of them (GET /bids?campaignIds=, 500 at most). */
export async function fetchOwners(market: string, campaignIds: readonly string[]): Promise<Map<string, BidOwnerInfo>> {
  const out = new Map<string, BidOwnerInfo>()
  const ids = [...new Set(campaignIds)].slice(0, 500)
  if (!ids.length) return out
  try {
    const q = [marketQuery(market), `campaignIds=${ids.map(encodeURIComponent).join(',')}`].filter(Boolean).join('&')
    const j = await readJson<{ rows?: Array<{ targetId: string; owner?: BidOwnerInfo }> }>(await fetch(api(`/bids?${q}`), { cache: 'no-store' }))
    for (const r of j.rows ?? []) if (r.owner) out.set(r.targetId, { kind: r.owner.kind, name: r.owner.name })
  } catch { /* unknown owner: the ask shows no Brain mark, and the server still decides at approval */ }
  return out
}

type AskOp = { id: string; kind: 'apply' | 'dismiss' | 'restore'; resultBidCents?: number; shown?: Shown }
/** One call. A yes waits the seconds of a person, so it can be stopped, all of the call as one press; a no stays in Nexus. */
async function decideOnce(ops: readonly AskOp[], confirm = false): Promise<Outcome> {
  const body = { ops, ...(confirm ? { confirmOwnLimits: true } : {}) }
  if (!ops.some((o) => o.kind === 'apply')) return send('/suggestions/bulk', 'POST', body)
  try {
    const a = await sendPress('/api/advertising/suggestions/bulk', body, newPress())
    if (a.known) return { ok: true, body: { results: ops.map((o): BulkResult => ({ id: o.id, kind: o.kind, ok: a.known!.ok, ...(a.known!.ok ? { known: a.known!.words } : { error: a.known!.words }), ...(a.known!.queue ? { queue: a.known!.queue } : {}) })) } }
    const got = (a.body as { results?: BulkResult[] } | null)?.results
    return a.status < 400 && Array.isArray(got) ? { ok: true, body: { results: withPress(got, pressIn(a.body)) } } : { ok: false, words: refusalWords(a.status, a.body) }
  } catch (e) { return { ok: false, words: `No answer: ${(e as Error).message}` } }
}
/**
 * POST /suggestions/bulk — a result per ask (apply / dismiss / restore; `resultBidCents`: a bid of the person's own), in calls of at most 200 (the route's limit). A
 * call that fails names its own asks; the ones decided before it keep their results.
 */
export async function decideAsks(ops: readonly AskOp[]): Promise<{ ok: true; results: BulkResult[] } | { ok: false; words: string }> {
  const results: BulkResult[] = []
  for (const part of chunks(ops)) {
    const out = await decideOnce(part)
    let got = out.ok ? (out.body as { results?: BulkResult[] } | null)?.results : null
    // A number of one's own past a limit of one's own: the server sent nothing and asks first.
    const past = (Array.isArray(got) ? got : []).filter((r) => !r.ok && r.needsConfirmation?.limits?.length), limits = past.flatMap((r) => r.needsConfirmation!.limits)
    if (past.length) {
      const again = part.filter((o) => past.some((r) => r.id === o.id)), yes = await askSendAnyway(limits, again.length), sent = yes ? await decideOnce(again, true) : null, more = sent?.ok ? (sent.body as { results?: BulkResult[] } | null)?.results : null
      got = got!.map((r) => (!past.includes(r) ? r : more?.find((x) => x.id === r.id) ?? { ...r, error: !sent ? notSentPastLimits(limits) : sent.ok ? 'No answer for this one' : sent.words }))
    }
    if (Array.isArray(got)) { results.push(...got); continue }
    const words = out.ok ? 'No results came back' : out.words
    if (!results.length) return { ok: false, words }
    results.push(...part.map((o) => ({ id: o.id, kind: o.kind, ok: false, error: words })))
  }
  return { ok: true, results }
}

// ── writes ──────────────────────────────────────────────────────────────────────────────────────────────────────────

/** One rule to `next`: its belt (builder rules) and its level, in the order `modeSteps` gives; a refused level rolls the belt back. */
export async function saveMode(id: string, next: BidMode): Promise<Outcome> {
  let stored: StoredRule
  try { stored = await fetchStoredRule(id) } catch (e) { return { ok: false, words: (e as Error).message } }
  let actions: unknown = stored.actions
  let rollback: { control: 'manual' | 'automate' } | null = null, levelSaved = false
  for (const step of modeSteps(next, actions, ruleLevel(stored))) {
    if (step.kind === 'belt') {
      const nextActions = withBelt(actions, step.control)
      const out = await send(`/automation-rules/${encodeURIComponent(id)}`, 'PATCH', { actions: nextActions })
      if (!out.ok) return levelSaved ? { ok: false, words: `The mode is saved, but the rule may still ${step.control === 'manual' ? 'work alone' : 'ask you'}: ${out.words}`, lost: true } : out
      if (step.rollbackOnFail) rollback = { control: step.rollbackOnFail }
      actions = nextActions
    } else {
      const out = await send(`/autonomy/rules/${encodeURIComponent(id)}`, 'PATCH', { level: step.level })
      if (!out.ok) {
        const undone = rollback ? await send(`/automation-rules/${encodeURIComponent(id)}`, 'PATCH', { actions: withBelt(actions, rollback.control) }) : null
        return undone && !undone.ok ? { ...out, lost: true } : out
      }
      levelSaved = true
    }
  }
  return { ok: true, body: { level: LEVEL_OF_MODE[next] } }
}

/** Archive: the answer says what went with it (asks expired, Brain inputs ended, queued writes cancelled). */
export const archiveRule = (id: string) => send(`/bid-rules/${encodeURIComponent(id)}/archive`, 'POST', {})
export const unarchiveRule = (id: string) => send(`/bid-rules/${encodeURIComponent(id)}/unarchive`, 'POST', {})

/**
 * Back to the mode of before. The server opens Auto only to a rule that runs, so from Off the way leads over Ask me; when
 * Auto stays closed, the rule asks you, and the answer says so.
 */
export async function backToMode(id: string, was: BidMode, now: BidMode): Promise<Outcome> {
  if (was !== 'AUTO' || now !== 'OFF') return saveMode(id, was)
  const on = await saveMode(id, 'ASK')
  if (!on.ok) return on
  const auto = await saveMode(id, 'AUTO')
  return auto.ok ? auto : { ok: false, words: `It is on Ask me now, not on Auto: ${auto.words}` }
}

/** Restore = unarchive (back at Off) and, when it had another mode, that mode again. */
export async function restoreRule(id: string, mode: BidMode): Promise<Outcome> {
  const out = await unarchiveRule(id)
  if (!out.ok || mode === 'OFF') return out
  const level = await backToMode(id, mode, 'OFF')
  return level.ok || mode === 'AUTO' ? level : { ok: false, words: `It is back, on Off: ${level.words}` }
}

/** POST /changes/:id/undo — the server re-checks the window, whether it already went and whether it reached Amazon. */
export async function undoChange(changeId: string): Promise<Outcome> {
  const out = await send(`/changes/${encodeURIComponent(changeId)}/undo`, 'POST', { reason: 'undone from the Bid page' })
  if (!out.ok) return out
  const b = (out.body ?? {}) as { ok?: boolean; reversed?: number; reason?: string; failed?: number }
  if (!b.reversed) return { ok: false, words: b.reason ?? 'Nothing was reversed.' }
  return out
}

/** POST /actions/:executionId/rollback — the whole run, inside its 24 h. */
export async function rollbackRun(execId: string): Promise<Outcome> {
  const out = await send(`/actions/${encodeURIComponent(execId)}/rollback`, 'POST', { reason: 'operator rollback from the Bid page' })
  if (!out.ok) return out.words.includes('rollback_window_expired') ? { ok: false, words: 'Older than 24 h: undo its changes one by one.' } : out
  const b = (out.body ?? {}) as { reversed?: number; skipped?: number; failed?: number; changedSince?: number; reason?: string }
  // Group 3 — rows that changed since the run are not put back: the answer's reason says which.
  return { ok: true, body: `${b.reversed ?? 0} reversed${b.skipped ? ` · ${b.skipped} skipped` : ''}${b.failed ? ` · ${b.failed} failed` : ''}${b.changedSince && b.reason ? ` · ${b.reason}` : ''}` }
}

/** The place of one rule in the order (1 to 999, the lower number first): the rule's own route and gate. */
export const savePriority = (id: string, priority: number) => send(`/automation-rules/${encodeURIComponent(id)}`, 'PATCH', { priority })

/** Where a rule may act. The server refuses a choice that no campaign fits, and answers how many it covers. */
export interface ScopeValue { scopeMarketplace: string | null; scopePortfolioId: string | null; scopeCampaignId: string | null; scopeProductId: string | null }
export const saveScope = (id: string, scope: ScopeValue) => send(`/autonomy/rules/${encodeURIComponent(id)}/scope`, 'PATCH', scope)

// ── eBay: its rules and their questions have routes of their own ────────────────────────────────────────────────────

async function ebay<T>(path: string, body?: unknown): Promise<T> {
  const res = await fetch(`${getBackendUrl()}/api/ebay-ads${path}`, body === undefined ? { cache: 'no-store' } : { method: 'POST', headers: JSON_HEADERS, body: JSON.stringify(body) })
  return readJson<T>(res)
}
export async function fetchEbayRules(): Promise<{ rules: EbayRule[]; state: EbayState | null; asks: EbayProposal[] }> {
  const [r, s, p] = await Promise.all([
    ebay<{ rules: EbayRule[] }>('/automation/rules'),
    ebay<{ state: EbayState }>('/automation/state').then((x) => x.state, () => null),
    ebay<{ proposals: EbayProposal[] }>('/automation/proposals?status=PENDING'),
  ])
  return { rules: r.rules ?? [], state: s, asks: p.proposals ?? [] }
}
export async function saveEbayMode(id: string, next: BidMode): Promise<Outcome> {
  try { return { ok: true, body: await ebay(`/automation/rules/${encodeURIComponent(ebayIdOf(id))}`, ebayModeBody(next)) } } catch (e) { return { ok: false, words: (e as Error).message, ...(e instanceof TypeError ? { lost: true as const } : {}) } }
}
/** `shown`: the value of now that stood on the page, for each. */
export interface EbaySaid { id: string; ok: boolean; detail: string; changed?: { now: string; next: string; stamp?: string } }
export async function decideEbay(ids: readonly string[], yes: boolean, shown: Readonly<Record<string, EbayShown>> = {}): Promise<EbaySaid[]> {
  try {
    const said = (await ebay<{ results?: EbaySaid[] } | null>('/automation/proposals/decide', { ids, decision: yes ? 'approve' : 'reject', ...(yes ? { shown } : {}) }))?.results ?? []
    return ids.map((id) => said.find((r) => r.id === id) ?? { id, ok: false, detail: 'No answer for this one' })
  } catch (e) { return ids.map((id) => ({ id, ok: false, detail: (e as Error).message })) }
}
/** Puts one change of an approved eBay question back (the server's own way back). */
export async function takeBackEbay(id: string): Promise<{ ok: boolean; detail: string }> {
  try { return { ok: true, detail: (await ebay<{ detail: string }>(`/automation/proposals/${encodeURIComponent(id)}/rollback`, {})).detail } } catch (e) { return { ok: false, detail: (e as Error).message } }
}

// ── undo of approved asks (audit R4) ────────────────────────────────────────────────────────────────────────────────

let askUndoRoute: boolean | null = null

/**
 * Does the server have POST /bid-rules/:id/asks/undo? Asked once (an empty list changes nothing): until it does, an
 * approval offers no Undo — never the old one, which wrote the old bid as a person's bid.
 */
export async function askUndoSupported(ruleId: string): Promise<boolean> {
  if (askUndoRoute !== null) return askUndoRoute
  try {
    const res = await fetch(api(`/bid-rules/${encodeURIComponent(ruleId)}/asks/undo`), { method: 'POST', headers: JSON_HEADERS, body: JSON.stringify({ suggestionIds: [] }) })
    const body = await res.json().catch(() => null)
    askUndoRoute = !routeMissing(res.status, body)
  } catch {
    return false
  }
  return askUndoRoute
}

/** POST /bid-rules/:id/asks/undo — the old bids back as the rule's undo, and the asks wait again; a result per ask. */
export async function undoAsks(ruleId: string, suggestionIds: readonly string[]): Promise<Record<string, ReviewResult>> {
  const out = await send(`/bid-rules/${encodeURIComponent(ruleId)}/asks/undo`, 'POST', { suggestionIds }, commandKeyFor(`bid-ask-undo:${ruleId}`))
  if (!out.ok) return Object.fromEntries(suggestionIds.map((id) => [id, { ok: false, words: out.words, verb: 'undone' }]))
  return askUndoResults(suggestionIds, out.body)
}
