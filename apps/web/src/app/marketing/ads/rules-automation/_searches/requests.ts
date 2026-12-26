/**
 * What the pages about searches send to Nexus: a change of a person is one request that Nexus approves and carries out some
 * seconds later, and a yes or a no answers a question that waits. Until then it can be stopped. One answer for each line; no
 * write throws.
 */
import { getBackendUrl } from '@/lib/backend-url'
import { commandKeyFor, sendCommand } from '@/lib/command-key'
import { isLost, lostWords, saysLost } from '../../_shared/lostWords'
import { newPress, pressIn, queuedIn, sendPress, wasStopped, type PressIn } from '../../_parts/press'
import { stopChange, type Stopped } from '../../_parts/stopChange'
import { STOP_LOST, stopAtOf, type Queued } from '../../_parts/stopTime'
import type { RowSaid } from './useActs'
import { nothingBack, whyNotBack } from '../../_shared/wentBack'
import { serverWords } from '../../_shared/serverWords'

const JSON_HEADERS = { 'Content-Type': 'application/json' }
/** A write's answer: the body, or the refusal in the server's words with its status (409: something moved since the look). */
export type Sent<T> = { ok: true; data: T } | { ok: false; status: number; words: string; /** The refusal as it came: some say what moved. */ body?: unknown }

/** The server's own words from a refusal, else "HTTP <status>". Pure. */
export function refusalOf(status: number, body: unknown): string {
  const b = body && typeof body === 'object' ? body as { error?: unknown; reason?: unknown } : null
  for (const said of [b?.error, b?.reason]) if (typeof said === 'string' && said.trim()) return said.trim()
  return `HTTP ${status}`
}
/** The same for a write: when the server only broke, nobody knows if it is done. */
export function noOf(status: number, body: unknown): string { const no = refusalOf(status, body); return status >= 500 && (no === `HTTP ${status}` || /^internal server error$/i.test(no)) ? lostWords() : no }
export async function getJson<T>(path: string, signal?: AbortSignal): Promise<T> {
  const r = await fetch(`${getBackendUrl()}${path}`, { cache: 'no-store', signal }), body = await r.json().catch(() => null)
  if (!r.ok) throw new Error(refusalOf(r.status, body))
  return body as T
}
/** `once`: the name of this press, for a route that keeps what it received: sent again after a lost answer it runs once. */
export async function send<T>(path: string, body: unknown, once?: string, method: 'POST' | 'PATCH' | 'DELETE' = 'POST'): Promise<Sent<T>> {
  try {
    const init: RequestInit = { method, cache: 'no-store', ...(body === undefined ? {} : { headers: JSON_HEADERS, body: JSON.stringify(body) }) }, url = `${getBackendUrl()}${path}`
    const [r, j] = once ? await sendCommand(commandKeyFor(once), url, init).then((x) => [x.response, x.body] as const) : await fetch(url, init).then(async (x) => [x, await x.json().catch(() => null)] as const)
    return r.ok ? { ok: true, data: j as T } : { ok: false, status: r.status, words: noOf(r.status, j), body: j }
  } catch {
    return { ok: false, status: 0, words: lostWords() }
  }
}

/** For a route that can say `ok: false` with a good status. */
/** An undo that put nothing back answers "ok" too (`_shared/wentBack.ts`). */
export const plainly = <T,>(out: Sent<T>): Sent<T> => (out.ok && nothingBack(out.data) ? { ok: false, status: 409, words: serverWords(whyNotBack(out.data)) } : out.ok && (out.data as { ok?: unknown } | null)?.ok === false ? { ok: false, status: 409, words: refusalOf(409, out.data) } : out)

// ── yes and no ─────────────────────────────────────────────────────────────────────────────────────────────────────

export interface WaitingDecision { approvalId: string; decide: 'approve' | 'reject'; code?: string; /** With a yes to a rule's question: the stamp of what stood on the page. Other content since, and nothing is sent. */ shown?: { stamp: string } }
/** `queued`: what the yes to a rule put in the queue, and until when it can be stopped; `executeAfter`: when a request runs. */
export interface Decided {
  approvalId: string; ok: boolean; status?: string; executeAfter?: string | null; error?: string; code?: string
  queued?: Array<{ outboundQueueId: string; stopUntil?: string | null }>
  /** The press of these yeses, as the answer named it. */ press?: PressIn | null
  /** The server had this press already: what it said, and whether it can be stopped. */ queue?: Queued; known?: string
}
export interface DecideAnswer { results: Decided[] }
/** Answers questions that wait, as the person on the page. Every yes of one call is one press: one time to stop, one stop. */
export async function decideAt(path: string, decisions: readonly WaitingDecision[], reason?: string): Promise<Sent<DecideAnswer>> {
  const body = { decisions, ...(reason ? { reason } : {}) }
  if (!decisions.some((d) => d.decide === 'approve')) {
    const out = await send<DecideAnswer>(path, body)
    return out
  }
  try {
    const a = await sendPress(path, body, newPress())
    if (a.known) { const { ok, words, queue } = a.known; return { ok: true, data: { results: decisions.map((d) => ({ approvalId: d.approvalId, ok, ...(ok ? { queued: [], known: words } : { error: words }), ...(queue ? { queue } : {}) })) } } }
    // One question alone answers with its own refusal, and its line stands beside it.
    const results = (a.body as DecideAnswer | null)?.results
    if (a.status >= 400 && !results?.length) return { ok: false, status: a.status, words: noOf(a.status, a.body) }
    const press = pressIn(a.body)
    return { ok: true, data: { results: (results ?? []).map((r) => (wasStopped(press, { ...r, queued: !!r.queued?.length }) ? { approvalId: r.approvalId, ok: false, error: press!.why } : { ...r, press })) } }
  } catch { return { ok: false, status: 0, words: lostWords() } }
}

/** The server asks for the approver's code (it does not since October, but it may again). */
const CODE = new Set(['mfa_required', 'mfa_invalid'])
export interface Outcome { known?: true; said: RowSaid; queued: Queued[]; code: boolean }
/** What an approved request says: on its way until then, or why not. */
export function requested(way: 'own' | 'ask', id: string, a: { ok: boolean; executeAfter?: string | null; error?: string; code?: string }): Outcome {
  if (a.ok) { const at = stopAtOf(a.executeAfter); return { said: { ok: true, words: 'On its way' }, queued: at ? [{ queueId: `${way}:${id}`, stopAt: at }] : [], code: false } }
  const code = !!a.code && CODE.has(a.code)
  return { said: { ok: false, words: code ? 'It waits for the code of your authenticator app' : a.error ?? 'Not approved' }, queued: [], code }
}
/** One question's answer. The yes to a rule's question goes at once, or waits its seconds when the server names what it queued. */
export function answered(a: Decided, yes: boolean): Outcome {
  if (a.ok && !yes) return { said: { ok: true, words: 'No, saved' }, queued: [], code: false }
  if (a.ok && a.queued) return { said: { ok: true, words: a.known ?? 'On its way' }, ...(a.known ? { known: true as const } : {}), queued: (a.queue ? [a.queue] : a.queued.flatMap((q) => queuedIn(a.press ?? null, q) ?? [])).map((q) => ({ ...q, queueId: `queue:${q.queueId}` })), code: false }
  return requested('ask', a.approvalId, a)
}

// ── the stop ───────────────────────────────────────────────────────────────────────────────────────────────────────

/** An approved request that has not run yet waits for a yes again. */
export const takeBackApproval = async (approvalId: string): Promise<Sent<unknown>> => plainly(await send(`/api/agent/fleet/approvals/${encodeURIComponent(approvalId)}/undo`, {}))
const LATE = /too late|already (executing|executed|applied|done)|going to Amazon/i
/** Takes back what a person started by hand before it ran: the request waits again first, then it is refused, so nothing is left. */
export async function dropOwn(approvalId: string, decide: string, reason: string): Promise<Sent<unknown>> {
  const back = await takeBackApproval(approvalId)
  if (!back.ok) return back
  const out = await decideAt(decide, [{ approvalId, decide: 'reject' }], reason)
  if (!out.ok) return out
  const r = out.data.results[0]
  return r?.ok ? { ok: true, data: null } : { ok: false, status: 409, words: r?.error ?? 'Not taken back' }
}
/**
 * How a thing is stopped, written before its id: a yes waits again after it (`ask:`), what a person started by hand is gone
 * (`own:`), a change that already stands in the queue leaves it (`queue:`).
 */
export const stopWith = (drop: (approvalId: string) => Promise<{ ok: true } | { ok: false; words: string }>) => async (id: string): Promise<Stopped> => {
  const at = id.indexOf(':'), way = id.slice(0, at), of = id.slice(at + 1)
  if (way === 'queue') return stopChange(of)
  const out = way === 'own' ? await drop(of) : await takeBackApproval(of)
  if (out.ok) return { ok: true, sent: false, words: way === 'own' ? 'Stopped. Nothing was sent' : 'Stopped. It waits for you again' }
  const late = LATE.test(out.words)
  // No answer, or Nexus could not do it: nothing is decided, and Stop stays.
  if (!late && ('status' in out ? isLost(out as { status: number }) : saysLost(out.words))) return { ok: false, sent: false, again: true, words: STOP_LOST }
  return { ok: false, sent: late, words: late ? 'Too late to stop it: Amazon gets it now' : `Not stopped: ${out.words}` }
}
