/**
 * One press of a person: "Send", "Yes to 7", "Save". The page names it (`pressId`), the server lets all its lines wait
 * together, and one "Stop" takes all of them back, or none. This file makes a press, sends it, reads the answer, and stops
 * it. For every page of the ads: the seconds and their words are in `stopTime.ts`, the clock in `stopChange.ts`.
 *
 *   const press = newPress()
 *   const a = await sendPress('/api/advertising/…', { … }, press)      an answer that was lost is asked for again: never sent twice
 *   a.known ?? …                                                      the server had it already: this is what became of it
 *   const went = pressIn(a.body)                                      until when it can be stopped
 *   await stopAll(queued)                                             one request for one press, a word for each line
 *
 * A new press needs a new id: also "Send anyway" after a limit of one's own.
 */
import { getBackendUrl } from '@/lib/backend-url'
import { stopChange, type Stopped } from './stopChange'
import { HELD, STOP_LOST, stopAtOf, WAIT_SECONDS, type Queued } from './stopTime'

export type Press = typeof HELD & { pressId: string }
export const newPress = (): Press => ({ ...HELD, pressId: crypto.randomUUID() })

export const STOPPED_WORDS = 'Stopped. Nothing was sent'
type Said = Record<string, unknown> | null
const said = (body: unknown): Said => (body !== null && typeof body === 'object' && !Array.isArray(body) ? (body as Record<string, unknown>) : null)
const text = (v: unknown): string => (typeof v === 'string' ? v.trim() : '')

// ── the answer ──────────────────────────────────────────────────────────────────────────────────

const NEXUS = 'Nexus stopped it'
/** Why nothing of a press went, in words: the person stopped it, or Nexus did, and then with the reason it names. */
function stoppedIn(b: Said): string {
  if (b?.stoppedBy !== 'nexus') return STOPPED_WORDS
  // The server's reason stands alone in its own answers ("not sent: …, so Nexus stopped it. Send it again"): here it follows our words.
  const [why, ...rest] = text(b.stoppedWhy).replace(/^not sent:\s*/i, '').replace(/,? so Nexus stopped it/i, '').replace(/^Nexus (?=heard)/, 'it ').split(/\.\s*/).filter(Boolean)
  return [`${NEXUS}${why ? `: ${why}` : ''}`, 'Nothing was sent', ...rest].join('. ')
}
/** These words say that a press was stopped before anything went. */
export const saysStopped = (words: string | undefined): boolean => words === STOPPED_WORDS || !!words?.startsWith(NEXUS)
/** A line of a stopped press that did not go for that reason: it went to the queue, or the server says that it was stopped. */
export const wasStopped = (press: PressIn | null | undefined, line: { ok: boolean; queued: boolean; error?: string | null }): boolean => !!press?.stopped && (line.ok ? line.queued : /\bstopped\b/i.test(line.error ?? ''))

/** `stopAt`: until then the whole press can be stopped. `stopped`: it was stopped while it was still being sent, and `why` says by whom. `note`: what the server says beside a press that went (money that moved already). */
export interface PressIn { pressId: string; stopAt?: number; stopped: boolean; why?: string; note?: string }
/** What an answer says about its press. Null: nothing of it waits, or the server does not name it. */
export function pressIn(body: unknown, now = Date.now()): PressIn | null {
  const b = said(body), pressId = text(b?.pressId)
  if (!pressId) return null
  const stopped = b!.stopped === true, stopAt = stopped ? undefined : stopAtOf(b!.stopUntil, now), note = stopped ? '' : text(b!.note)
  return { pressId, stopped, ...(stopped ? { why: stoppedIn(b) } : {}), ...(stopAt ? { stopAt } : {}), ...(note ? { note } : {}) }
}
/** One line of the answer, as "Stop" needs it: with its press, or alone when the answer names none. */
export function queuedIn(press: PressIn | null, line: { outboundQueueId?: string | null; stopUntil?: string | null }, now = Date.now()): Queued | null {
  const stopAt = press?.stopped || !line.outboundQueueId ? undefined : press?.stopAt ?? stopAtOf(line.stopUntil, now)
  return stopAt ? { queueId: line.outboundQueueId!, stopAt, ...(press ? { pressId: press.pressId } : {}) } : null
}

/** Changes of one press are one thing to stop: `add` puts what hangs on them together. Its `queueId` is the press's. */
export function byPress<Q extends Queued>(list: readonly Q[], add: (a: Q, b: Q) => Q): Q[] {
  const out = new Map<string, Q>()
  for (const q of list) { const key = q.pressId ?? `alone:${q.queueId}`, was = q.pressId ? out.get(key) : undefined; out.set(key, was ? { ...add(was, q), queueId: `press:${q.pressId}` } : q) }
  return [...out.values()]
}

/** The server had this id already, or its "Stop" was there first, so nothing was done (again): what became of it. */
export interface KnownPress { ok: boolean; words: string; /** How many of its changes wait. The server does not say which: a line may have been refused the first time. */ lines: number; queue?: Queued }
export function knownPress(status: number, body: unknown, now = Date.now()): KnownPress | null {
  const b = said(body)
  // The person's own "Stop" was there before the press: nothing was begun.
  if (status === 409 && b?.error === 'press_stopped') return { ok: false, lines: 0, words: stoppedIn(b) }
  if (status !== 409 || b?.error !== 'press_id_used') return null
  const p = said(b.press), id = text(p?.pressId)
  const lines = Number(p?.lines) || 0
  if (!p) return { ok: false, lines, words: text(b.message) || 'Nexus has this already. Nothing was sent twice' }
  if (p.stopped === true) return { ok: false, lines, words: stoppedIn(p) }
  // Still being sent: its 20 seconds have not begun, and it can be stopped all the same.
  const stopAt = p.open === true ? now + WAIT_SECONDS * 1000 : lines > 0 ? stopAtOf(p.stopUntil, now) : undefined
  return { ok: true, lines, words: p.open === true ? 'It is being sent now' : 'Nexus got it the first time. Nothing was sent twice', ...(id && stopAt ? { queue: { queueId: id, pressId: id, stopAt } } : {}) }
}

/** The presses that this page is sending now. */
const sending = new Set<string>()
export interface PressAnswer { status: number; body: unknown; known: KnownPress | null }
/** Sends a press. When its answer is lost it is asked for once more with the same id: the server then says what became of it. Throws when there is no answer at all. */
export async function sendPress(path: string, body: Record<string, unknown>, press: Press, method: 'POST' | 'PATCH' = 'POST'): Promise<PressAnswer> {
  const ask = async () => { const r = await fetch(`${getBackendUrl()}${path}`, { method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ...body, ...press }) }); return { status: r.status, body: (await r.json().catch(() => null)) as unknown } }
  // Lost: no answer, or the gateway's own page in place of the server's words.
  sending.add(press.pressId)
  try {
    const first = await ask().catch(() => null), a = !first || (first.status >= 502 && first.status <= 504 && !said(first.body)) ? await ask() : first
    return { ...a, known: knownPress(a.status, a.body) }
  } finally { sending.delete(press.pressId) }
}

// ── the stop ────────────────────────────────────────────────────────────────────────────────────

/** `lines`: the ones that were too late, each with its own reason. */
export interface PressStop extends Stopped { lines: Readonly<Record<string, { sent: boolean; words: string }>> }
const NOT = 'Nothing was stopped'
/** Why a stop was refused. All of a press is stopped or nothing. Pure. */
export function stopRefused(status: number, body: unknown): PressStop {
  const b = said(body), late = (Array.isArray(b?.tooLate) ? b!.tooLate : []).flatMap((x) => { const l = said(x), id = text(l?.outboundQueueId); return id ? [[id, { sent: l!.alreadySent === true, words: text(l!.reason) || 'Too late to stop it' }] as const] : [] })
  const error = text(b?.error), first = late[0]?.[1].words, left = error === 'one_has_left'
  const own = left ? (late.length > 1 ? `${NOT}: ${late.length} of them left already. Take them back instead.` : first) : first
  const words = text(b?.message) || own || (error === 'not_found' ? `${NOT}: Nexus does not know this change.` : error === 'not_yours' ? `${NOT}: somebody else made this change.` : error === 'nothing_to_stop' ? 'Nothing of it waits any more.' : status >= 500 ? STOP_LOST : `${NOT}. The server answered ${status}.`)
  // Nothing was saved, or the server is in trouble: the same press can be stopped again.
  return { ok: false, sent: left, words, lines: Object.fromEntries(late), ...(status >= 500 ? { again: true } : {}) }
}
/**
 * Stops a press, also while it is still being sent: a stop can then be there before the press is, and the server does not know
 * it yet (404), so it is asked again until the press has its answer, and once more after that. Only an "ok" is a stop. Never throws.
 */
export async function stopPress(pressId: string, wait = 300): Promise<PressStop> {
  for (;;) {
    const open = sending.has(pressId), out = await stopOnce(pressId)
    if (out.ok || out.status !== 404 || !open) { const { status: _, ...rest } = out; return rest }
    await new Promise((r) => setTimeout(r, wait))
  }
}
async function stopOnce(pressId: string): Promise<PressStop & { status: number }> {
  try {
    const r = await fetch(`${getBackendUrl()}/api/advertising/mutations/stop`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ pressId }) }), b = (await r.json().catch(() => null)) as unknown
    const took = said(b)?.tookBack, tookBack = Array.isArray(took) ? took.filter((x): x is string => typeof x === 'string') : []
    return r.ok && said(b)?.ok !== false ? { ok: true, sent: false, words: STOPPED_WORDS, lines: {}, status: r.status, ...(tookBack.length ? { tookBack } : {}) } : { ...stopRefused(r.status, b), status: r.status }
  } catch { return { ok: false, sent: false, again: true, words: STOP_LOST, lines: {}, status: 0 } }
}

/** What a refused stop says to one line (null: to the whole press): its own reason, or that another line held it. Pure. */
export function stopFor(out: PressStop, queueId: string | null): Stopped {
  const { lines, ...all } = out
  if (all.ok || queueId === null || !Object.keys(lines).length) return all
  const mine = lines[queueId]
  return mine ? { ok: false, ...mine } : { ok: false, sent: all.sent, words: 'Not stopped: another one left first' }
}
/** Of all these answers: the lines that went back with the stop of their press. Pure. */
export const tookBackIn = (said: Iterable<Stopped>): ReadonlySet<string> => new Set([...said].flatMap((s) => s.tookBack ?? []))
/**
 * Stops all of these: one request for a press, however many of its lines stand here, and one for each change that no press
 * holds (`alone`: how that one is stopped). A word for each, by its `queueId` (a page may write its own word and ":" before it). Never throws.
 */
export async function stopAll(list: readonly Queued[], alone: (queueId: string) => Promise<Stopped> = stopChange): Promise<ReadonlyMap<string, Stopped>> {
  const presses = new Map<string, Promise<PressStop>>(), out = new Map<string, Stopped>()
  await Promise.all([...new Map(list.map((q) => [q.queueId, q])).values()].map(async (q) => {
    if (!q.pressId) { out.set(q.queueId, await alone(q.queueId)); return }
    if (!presses.has(q.pressId)) presses.set(q.pressId, stopPress(q.pressId))
    const line = q.queueId.slice(q.queueId.indexOf(':') + 1)
    out.set(q.queueId, stopFor(await presses.get(q.pressId)!, line === q.pressId ? null : line))
  }))
  return out
}
