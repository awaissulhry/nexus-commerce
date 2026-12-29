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
import { LEVEL_OF_MODE, MODE_WORD, oneWord, type BidMode, type BidRulesAnswer, type RuleLevel } from '../bid/rules/bidRulesModel'
import { asksAnyway, modeSteps, NO_ANSWER_BACK, refusalWords, restoreSteps, standsAt, storedBelt, withBelt, wordOf, type Belt, type ModeBefore } from './ruleChanges'
import { ruleLevel } from '../_shared/ruleBuilderSave'
import { ebayIdOf, ebayModeBody, type EbayProposal, type EbayRule, type EbayState } from './ebayRules'
import { heldOf, type MonthOf } from '../../_shared/ebayMonth'
import { ebayMarket } from '../../_shared/ebayMarket'
import type { StoredRule } from './ruleSettings'
import type { KillAnswer, KillBody } from '../bid/rules/brainStop'
import { askUndoResults, chunks, queueOfYes, routeMissing, withPress, type AskUndone, type BidOwnerInfo, type BulkResult, type WaitingSuggestion } from './waitingModel'
import { newPress, pressIn, sendPress, STOPPED_WORDS } from '../../_parts/press'
import { askedBack, askedBacks, type BackYes } from '../../_shared/askedBack'
import { plainWords } from '../../_shared/serverWords'
import { isLost, lostWords } from '../../_shared/lostWords'
import { askSendAnyway, notSentPastLimits } from '../../_shared/sendAnyway'
import { addApiParams, type ScopeApi } from '../_shared/scopeFilter/scopeFilterModel'

const api = (path: string) => `${getBackendUrl()}/api/advertising${path}`
const JSON_HEADERS = { 'Content-Type': 'application/json' }

async function readJson<T>(res: Response): Promise<T> {
  const body = await res.json().catch(() => null)
  if (!res.ok) throw new Error(refusalWords(res.status, body))
  return body as T
}

/** `lost`: no clear answer, or only a part of it was written: nobody knows what stands there now. */
/** `now`: refused in the middle, and this mode stands there. */
export type Outcome = { ok: true; body: unknown } | { ok: false; words: string; lost?: true; now?: string; /** Of a way back that waits for a yes. */ waits?: unknown }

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
    if (!res.ok || (j && typeof j === 'object' && (j as { ok?: unknown }).ok === false && !perLine)) return { ok: false, words: refusalWords(res.status, j), ...(res.status >= 500 ? { lost: true as const } : {}), ...(res.status === 409 && (j as { needsConfirmation?: unknown } | null)?.needsConfirmation ? { waits: j } : {}) }
    return { ok: true, body: j }
  } catch {
    return { ok: false, words: lostWords(), lost: true }
  }
}

// ── reads ───────────────────────────────────────────────────────────────────────────────────────────────────────────

export const marketQuery = (market: string) => (market && market !== 'all' ? `market=${encodeURIComponent(market)}` : '')

/**
 * The rules of the market; the filter bar's lists narrow the clash count only (the page narrows the rules itself).
 * `markets`: several at once; the server then counts what waits inside them. `family`: the rules of the page Rank & share.
 */
export async function fetchRules(market: string, lists?: ScopeApi | null, markets?: readonly string[] | null, family?: 'rank'): Promise<BidRulesAnswer> {
  const p = addApiParams(new URLSearchParams(marketQuery(market)), lists)
  if (markets?.length) p.set('markets', markets.join(','))
  if (family) p.set('family', family)
  const q = p.toString()
  const a = await readJson<BidRulesAnswer>(await fetch(api(`/bid-rules${q ? `?${q}` : ''}`), { cache: 'no-store' }))
  return { ...a, rules: (a.rules ?? []).map(oneWord) }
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

export type AskOp = { id: string; kind: 'apply' | 'dismiss' | 'restore'; /** A number of the person's own: a bid, a budget, the % of a place. */ resultBidCents?: number; resultBudgetEur?: number; resultPlacementPct?: number; /** With a yes: what stood on the page. */ shown?: Shown }
/** One call. A yes waits the seconds of a person, so it can be stopped, all of the call as one press; a no stays in Nexus. */
async function decideOnce(ops: readonly AskOp[], confirm = false): Promise<Outcome> {
  const body = { ops, ...(confirm ? { confirmOwnLimits: true } : {}) }
  if (!ops.some((o) => o.kind === 'apply')) return send('/suggestions/bulk', 'POST', body)
  try {
    const a = await sendPress('/api/advertising/suggestions/bulk', body, newPress())
    if (a.known) return { ok: true, body: { results: ops.map((o): BulkResult => ({ id: o.id, kind: o.kind, ok: a.known!.ok, ...(a.known!.ok ? { known: a.known!.words } : { error: a.known!.words }), ...(a.known!.queue ? { queue: a.known!.queue } : {}) })) } }
    const got = (a.body as { results?: BulkResult[] } | null)?.results
    return a.status < 400 && Array.isArray(got) ? { ok: true, body: { results: withPress(got, pressIn(a.body)) } } : { ok: false, words: refusalWords(a.status, a.body) }
  } catch { return { ok: false, words: lostWords() } }
}
/**
 * POST /suggestions/bulk — a result per ask (apply / dismiss / restore; `resultBidCents`: a bid of the person's own), in calls of at most 200 (the route's limit). A
 * call that fails names its own asks; the ones decided before it keep their results.
 */
export async function decideAsks(ops: readonly AskOp[]): Promise<{ ok: true; results: BulkResult[] } | { ok: false; words: string }> {
  let results: BulkResult[] = []
  const lost = (part: readonly AskOp[], words: string) => part.map((o): BulkResult => ({ id: o.id, kind: o.kind, ok: false, error: words })), linesOf = (out: Outcome) => (out.ok ? (out.body as { results?: BulkResult[] } | null)?.results : null)
  for (const part of chunks(ops)) {
    const out = await decideOnce(part), got = linesOf(out), words = out.ok ? 'No results came back' : out.words
    if (!Array.isArray(got) && !results.length) return { ok: false, words }
    results.push(...(Array.isArray(got) ? got : lost(part, words)))
  }
  // A number of one's own past a limit of one's own: the server sent nothing and asks first. One question, after all requests, that names all that went.
  const past = results.filter((r) => !r.ok && r.needsConfirmation?.limits?.length), limits = past.flatMap((r) => r.needsConfirmation!.limits)
  if (!past.length) return { ok: true, results }
  const again = ops.filter((o) => past.some((r) => r.id === o.id)), went = results.flatMap((r) => queueOfYes(r))
  const yes = await askSendAnyway(limits, again.length, { n: went.length, queued: went, stopped: (was = () => true) => { results = results.map((r) => (queueOfYes(r).some(was) ? { id: r.id, kind: r.kind, ok: false, error: STOPPED_WORDS } : r)) } }), more: BulkResult[] = []
  if (yes) for (const part of chunks(again)) { const out = await decideOnce(part, true), got = linesOf(out); more.push(...(Array.isArray(got) ? got : lost(part, out.ok ? 'No answer for this one' : out.words))) }
  return { ok: true, results: results.map((r) => (!past.includes(r) ? r : more.find((x) => x.id === r.id) ?? { ...r, error: yes ? 'No answer for this one' : notSentPastLimits(r.needsConfirmation!.limits) })) }
}

// ── writes ──────────────────────────────────────────────────────────────────────────────────────────────────────────

/** One rule to `next`: its belt (builder rules) and its level, in the order `modeSteps` gives; a refused level rolls the belt back. `belted`: the page knows that the rule has a switch of its own. */
export async function saveMode(id: string, next: BidMode, belted?: boolean): Promise<Outcome & { before?: ModeBefore }> {
  let stored: StoredRule
  try { stored = await fetchStoredRule(id) } catch (e) { return { ok: false, words: (e as Error).message } }
  let actions: unknown = stored.actions
  const before: ModeBefore = { level: ruleLevel(stored), control: storedBelt(actions) }
  let rollback: { control: Belt } | null = null, levelSaved = false
  for (const step of modeSteps(next, actions, before.level, belted)) {
    if (step.kind === 'belt') {
      const nextActions = withBelt(actions, step.control)
      const out = await send(`/automation-rules/${encodeURIComponent(id)}`, 'PATCH', { actions: nextActions })
      if (!out.ok) return levelSaved ? { ok: false, words: `The mode is saved, but the rule may still ${step.control === 'manual' ? 'work alone' : 'ask you'}: ${out.words}`, lost: true, ...(out.lost ? {} : { now: MODE_WORD[wordOf({ level: LEVEL_OF_MODE[next], control: storedBelt(actions) })] }), before } : { ...out, before }
      if (step.rollbackOnFail) rollback = { control: step.rollbackOnFail }
      actions = nextActions
    } else {
      const out = await send(`/autonomy/rules/${encodeURIComponent(id)}`, 'PATCH', { level: step.level })
      if (!out.ok) {
        const undone = rollback ? await send(`/automation-rules/${encodeURIComponent(id)}`, 'PATCH', { actions: withBelt(actions, rollback.control) }) : null
        return undone && !undone.ok ? { ...out, lost: true, before } : { ...out, before }
      }
      levelSaved = true
    }
  }
  return { ok: true, body: { level: LEVEL_OF_MODE[next] }, before }
}
/**
 * Puts a rule back as it stood: its level and its own switch. `control` left out: the switch stays. When a step is refused, it says where the
 * rule stands. `may`: asked with what stands there and what would, both read now; a no sends nothing.
 */
export async function restoreMode(id: string, before: { level: RuleLevel; control?: Belt | null }, may: (now: BidMode, next: BidMode) => boolean = () => true): Promise<Outcome & { before?: ModeBefore }> {
  let stored: StoredRule
  try { stored = await fetchStoredRule(id) } catch (e) { return { ok: false, words: (e as Error).message } }
  const start: ModeBefore = { level: ruleLevel(stored), control: storedBelt(stored.actions) }
  const want = wordOf({ level: before.level, control: before.control === undefined ? start.control : before.control })
  if (!may(wordOf(start), want)) return { ok: false, words: 'Nothing was sent' }
  let actions: unknown = stored.actions, at = start
  for (const step of restoreSteps(before, start)) {
    const out = step.kind === 'belt' ? await send(`/automation-rules/${encodeURIComponent(id)}`, 'PATCH', { actions: withBelt(actions, step.control) }) : await send(`/autonomy/rules/${encodeURIComponent(id)}`, 'PATCH', { level: step.level })
    if (!out.ok) { if (asksAnyway(step, at, want)) break; return at === start ? (out.lost ? { ...out, words: lostWords('back'), before: start } : out) : { ...out, before: start, words: standsAt(at, want, out.lost ? NO_ANSWER_BACK : out.words), ...(out.lost ? {} : { now: MODE_WORD[wordOf(at)] }) } }
    if (step.kind === 'belt') { actions = withBelt(actions, step.control); at = { ...at, control: step.control } } else at = { ...at, level: step.level }
  }
  return { ok: true, body: { level: before.level, runs: wordOf(at) }, before: start }
}

/** Archive: the answer says what went with it (asks expired, Brain inputs ended, queued writes cancelled). */
export const archiveRule = (id: string) => send(`/bid-rules/${encodeURIComponent(id)}/archive`, 'POST', {})
export const unarchiveRule = (id: string) => send(`/bid-rules/${encodeURIComponent(id)}/unarchive`, 'POST', {})

/** Restore = unarchive (back at Off) and, when it ran before, its level again. Its own switch stayed in the archive, so it is not touched. */
export async function restoreRule(id: string, mode: BidMode): Promise<Outcome> {
  const out = await unarchiveRule(id)
  if (!out.ok || mode === 'OFF') return out
  const level = await restoreMode(id, { level: LEVEL_OF_MODE[mode] })
  return level.ok || level.words.startsWith('It is on ') ? level : { ok: false, words: `It is back, on Off: ${level.words}` }
}

/** POST /changes/:id/undo — the server re-checks the window, whether it already went and whether it reached Amazon. */
export async function undoChanges(changeIds: readonly string[], step?: () => void): Promise<Map<string, Outcome>> {
  const said = await askedBacks(changeIds, (id, yes) => backOf(`/changes/${encodeURIComponent(id)}/undo`, 'undone from the Bid page', yes), { inTurn: true, step })
  return new Map([...said].map(([id, { out }]) => {
    if (!out.ok) return [id, plainNo(out)]
    const b = (out.body ?? {}) as { ok?: boolean; reversed?: number; reason?: string; failed?: number }
    return [id, b.reversed ? out : { ok: false, words: plainWords(b.reason) || 'Nothing was taken back' }]
  }))
}
/** Why it did not go back, without the names of fields; a lost answer keeps its own words. */
const plainNo = (out: Extract<Outcome, { ok: false }>): Outcome => (out.lost ? out : { ...out, words: plainWords(out.words) || 'It did not go back' })
const backOf = async (path: string, reason: string, yes: BackYes) => { const out = await send(path, 'POST', { reason, ...yes }); return { out, status: out.ok ? 200 : out.waits ? 409 : 0, body: out.ok ? out.body : out.waits } }

/** POST /actions/:executionId/rollback — the whole run, inside its 24 h. */
export async function rollbackRun(execId: string): Promise<Outcome> {
  const { out } = await askedBack((yes) => backOf(`/actions/${encodeURIComponent(execId)}/rollback`, 'operator rollback from the Bid page', yes))
  if (!out.ok) return out.words.includes('rollback_window_expired') ? { ok: false, words: 'Older than 24 h: undo its changes one by one.' } : plainNo(out)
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
  const write = body !== undefined
  let res: Response
  try { res = await fetch(`${getBackendUrl()}/api/ebay-ads${path}`, write ? { method: 'POST', headers: JSON_HEADERS, body: JSON.stringify(body) } : { cache: 'no-store' }) } catch (e) { throw write ? new TypeError(lostWords()) : e }
  if (write && isLost(res) && !((await res.clone().json().catch(() => null)) as { error?: string } | null)?.error) throw new TypeError(lostWords())
  return readJson<T>(res)
}
export async function fetchEbayRules(): Promise<{ rules: EbayRule[]; state: EbayState | null; asks: EbayProposal[] }> {
  const [r, s, p] = await Promise.all([
    ebay<{ rules: EbayRule[] }>('/automation/rules'),
    ebay<{ state: EbayState; ceilings?: MonthOf[] }>('/automation/state').then((x) => ({ ...x.state, held: heldOf(x.ceilings).map((c) => ebayMarket(c.marketplace)) }), () => null),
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
export async function undoAsks(ruleId: string, suggestionIds: readonly string[], currencyOf?: (id: string) => string | null): Promise<Record<string, AskUndone>> {
  const out = await send(`/bid-rules/${encodeURIComponent(ruleId)}/asks/undo`, 'POST', { suggestionIds }, commandKeyFor(`bid-ask-undo:${ruleId}`))
  if (!out.ok) return Object.fromEntries(suggestionIds.map((id) => [id, { ok: false, words: out.words, verb: 'undone' }]))
  return askUndoResults(suggestionIds, out.body, currencyOf)
}
