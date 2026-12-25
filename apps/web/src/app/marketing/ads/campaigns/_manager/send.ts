/**
 * Sends the steps of a change and says for each one what happened. Every write goes through the routes that exist, with
 * their gates, reasons and undo; nothing is reported as done that the server did not say.
 *
 *   on_its_way   the shop gets it (after the wait of the server, or at once when ads stop)
 *   saved        it is written in Nexus, and that is where it ends
 *   waits        it goes past a limit the person set: nothing was written
 *   refused      the server or the shop said no, with its reason
 *   not_sent     it goes past a limit of the person, and they said "Do not send it"
 *   nothing      the server did it and nothing moved (the bids were low already)
 *   failed       no answer: nobody knows, look again
 */
import { getBackendUrl } from '@/lib/backend-url'
import { confirmed, readNeedsConfirmation } from '../../_shared/sendAnyway'
import { limitsWords, plainWords, serverWords, type Told } from '../../_shared/serverWords'
import { backSteps, jobsOf, type Job, type Req, type Step } from './changes'
import { noteChange } from './read'
import { stopAtOf } from './wait'

export type Happened = 'on_its_way' | 'saved' | 'waits' | 'refused' | 'not_sent' | 'nothing' | 'failed' | 'stopped' | 'back' | 'tested'
export interface Outcome { step: Step; state: Happened; why?: string; /** The waiting row of the change. */ queueId?: string; /** Until when it can be stopped, by this browser's clock; none: it went at once. */ stopAt?: number; /** Its line in the change log: it can be taken back. */ logId?: string; limits?: string[] }
/** The page's rows changed when one of these happened. */
export const wrote = (o: Outcome): boolean => o.state === 'on_its_way' || o.state === 'saved' || o.state === 'back'

type Answer = Record<string, unknown> & { ok?: boolean; error?: string | null; outboundQueueId?: unknown; stopUntil?: unknown; results?: Array<{ entityId?: string; key?: string; ok: boolean; error?: string | null; blocked?: string; warning?: string | null; detail?: string; outboundQueueId?: string | null; stopUntil?: string | null; needsConfirmation?: { limits?: Array<{ reason: string }> } }>; outcomes?: Array<{ keptForAfterStop?: unknown; ok: boolean; outboundQueueId?: string | null; stopUntil?: string | null; actionLogId?: string | null; error?: string | null; needsConfirmation?: { limits: Array<{ reason: string }> } }>; needsConfirmation?: Array<{ adTargetId: string; limits: Array<{ reason: string }> }> | { limits: unknown } }
export type Post = (req: { method: string; path: string; body?: Record<string, unknown> }) => Promise<{ status: number; body: Answer }>

export const post: Post = async ({ method, path, body }) => {
  const r = await fetch(`${getBackendUrl()}${path}`, { method, ...(body ? { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) } : {}) })
  return { status: r.status, body: ((await r.json().catch(() => null)) ?? {}) as Answer }
}

const NOTHING_LOW = 'Nothing moved: its bids are low already, or a plan or the Brain holds them'
const NOTHING_BACK = 'Nothing moved: no old bids are kept for it, or a plan or the Brain holds them'

/** A bid set while a stop holds the row low: Nexus has it, nothing was sent, and the shop gets it when the stop ends. */
const AFTER_STOP = 'It waits: the shop gets it when the stop ends'

/** The row that waits, and until when. Pure. */
const wayOf = (r: { outboundQueueId?: unknown; stopUntil?: unknown }, now: number): Pick<Outcome, 'queueId' | 'stopAt'> => {
  const stopAt = stopAtOf(r.stopUntil, now)
  return typeof r.outboundQueueId === 'string' ? { queueId: r.outboundQueueId, ...(stopAt ? { stopAt } : {}) } : {}
}

/** The words of the server are never shown as they are: `serverWords`. */
const told = (s: Step): Told => ({ currency: s.line.currency, shop: s.line.channel === 'EBAY' ? 'eBay' : 'Amazon' })

/** What an answer says about each step of its request. Pure. */
export function readAnswer(job: Job, status: number, body: Answer, now = Date.now()): Outcome[] {
  const okay = status >= 200 && status < 300
  const done = (step: Step): Happened => (step.to === 'shop' ? 'on_its_way' : 'saved')
  const waiting = readNeedsConfirmation(status, body)
  if (waiting) return job.steps.map((step) => ({ step, state: 'waits', limits: waiting.map((l) => l.reason), why: limitsWords(waiting.map((l) => l.reason), told(step)) }))
  const reason = (step: Step) => serverWords(body.reason ?? (body.refusal as { reason?: unknown } | undefined)?.reason ?? body.message ?? body.error, { ...told(step), status })
  if (Array.isArray(body.outcomes) && okay) {
    // Many bids: one answer for each, in the order they were asked, without the ones that wait for the person.
    const held = new Map((Array.isArray(body.needsConfirmation) ? body.needsConfirmation : []).map((x) => [x.adTargetId, x.limits.map((l) => l.reason)]))
    const asked = job.steps.length === body.outcomes.length ? job.steps : job.steps.filter((s) => !held.has(s.line.id))
    return job.steps.map((step): Outcome => {
      const limits = held.get(step.line.id)
      if (limits) return { step, state: 'waits', limits, why: limitsWords(limits, told(step)) }
      const r = body.outcomes![asked.indexOf(step)]
      if (!r) return { step, state: 'failed', why: 'The server did not say what happened to it.' }
      if (r.ok && r.keptForAfterStop) return { step, state: 'saved', why: AFTER_STOP, ...(r.actionLogId ? { logId: r.actionLogId } : {}) }
      return r.ok ? { step, state: r.outboundQueueId ? 'on_its_way' : 'saved', ...wayOf(r, now), ...(r.actionLogId ? { logId: r.actionLogId } : {}) } : { step, state: 'refused', why: serverWords(r.error, told(step)) }
    })
  }
  if (Array.isArray(body.results) && okay) {
    return job.steps.map((step, i): Outcome => {
      // eBay answers for each listing; one step can carry all listings of a campaign.
      if (!step.many && body.results!.length && body.results!.every((x) => x.entityId === undefined)) {
        const bad = body.results!.filter((x) => !x.ok), some = bad.length < body.results!.length
        return { step, state: some ? done(step) : 'refused', ...(bad.length ? { why: `${bad.length} of ${body.results!.length} listings refused: ${serverWords(bad[0]!.blocked ?? bad[0]!.error, told(step))}` } : {}) }
      }
      const r = body.results!.find((x) => x.entityId === step.line.id || x.key === step.line.id) ?? (step.many?.startsWith('ebay:') ? body.results![i] : undefined)
      if (!r) return { step, state: 'failed', why: 'The server did not say what happened to it.' }
      if (r.needsConfirmation) { const limits = (r.needsConfirmation.limits ?? []).map((l) => l.reason); return { step, state: 'waits', limits, why: limitsWords(limits, told(step)) } }
      if (!r.ok) return { step, state: 'refused', why: serverWords(r.blocked ?? r.error, told(step)) }
      if (/^0 /.test(r.detail ?? '')) return { step, state: 'nothing', why: step.many === 'suppress' ? NOTHING_LOW : NOTHING_BACK }
      return r.warning ? { step, state: /already/.test(r.warning) ? 'nothing' : done(step), why: plainWords(r.warning, told(step)) || undefined, ...wayOf(r, now) } : { step, state: done(step), ...wayOf(r, now) }
    })
  }
  if (!okay || body.ok === false) return job.steps.map((step) => ({ step, state: status >= 500 && !body.reason && !body.error ? 'failed' : 'refused', why: reason(step) }))
  const logId = typeof body.actionLogId === 'string' ? body.actionLogId : undefined
  if (body.keptForAfterStop) return job.steps.map((step) => ({ step, state: 'saved', why: AFTER_STOP, ...(logId ? { logId } : {}) }))
  return job.steps.map((step) => ({ step, state: done(step), ...wayOf(body, now), ...(logId ? { logId } : {}) }))
}

async function run(jobs: readonly Job[], send: Post, over: boolean, told: (o: Outcome[]) => void): Promise<Outcome[]> {
  const out: Outcome[] = [], rest = [...jobs]
  const worker = async () => {
    for (let job = rest.shift(); job; job = rest.shift()) {
      let got: Outcome[]
      try {
        const { status, body } = await send({ ...job.req, body: over ? confirmed(job.req.body) : job.req.body })
        got = readAnswer(job, status, body)
      } catch { got = job.steps.map((step) => ({ step, state: 'failed', why: 'No answer from Nexus. Look at it again before you send it once more.' })) }
      out.push(...got); told(got)
    }
  }
  await Promise.all(Array.from({ length: Math.min(4, jobs.length) }, worker))
  return out
}

/** Send the steps, four requests at a time; a step that waits for another goes after it, and not at all when that failed. */
export async function sendSteps(steps: readonly Step[], o: { /** The person said "Send anyway". */ over?: boolean; send?: Post; told?: (o: Outcome[]) => void } = {}): Promise<Outcome[]> {
  const send = o.send ?? post, told = o.told ?? (() => {})
  const first = await run(jobsOf(steps.filter((s) => !s.after)), send, !!o.over, told)
  const later = steps.filter((s) => s.after)
  const failed = new Map(first.filter((f) => f.state !== 'on_its_way' && f.state !== 'saved' && f.state !== 'nothing').map((f) => [f.step.id, f]))
  const held = later.filter((s) => failed.has(s.after!)).map((step): Outcome => ({ step, state: 'refused', why: `Not changed: ${failed.get(step.after!)!.why ?? 'the step before it did not work'}` }))
  const second = await run(jobsOf(later.filter((s) => !failed.has(s.after!))), send, !!o.over, told)
  noteChange()
  const at = new Map([...first, ...second, ...held].map((r) => [r.step.id, r]))
  return steps.map((s) => at.get(s.id)).filter((x): x is Outcome => !!x)
}

const NO_ANSWER = 'No answer from Nexus. Look at it again.'
/** THE ONE WAY to stop a change that waits, by the row of its answer: null when it is stopped, else why not, in the server's words. */
export async function stopRow(queueId: string, send: Post = post): Promise<string | null> {
  try {
    const { status, body } = await send({ method: 'DELETE', path: `/api/advertising/mutations/${encodeURIComponent(queueId)}` })
    return status < 300 && body.ok !== false ? null : plainWords(body.reason) || 'It has left already. Take it back instead'
  } catch { return NO_ANSWER }
}

/** Stop what still waits. One that has left meanwhile stays "on its way" and says why, in the server's words. */
export async function stopWaiting(outcomes: readonly Outcome[], send: Post = post): Promise<Outcome[]> {
  const out = await Promise.all(outcomes.map(async (o): Promise<Outcome> => {
    if (o.state !== 'on_its_way' || !o.queueId || !o.stopAt) return o
    const why = await stopRow(o.queueId, send)
    return why === null ? { ...o, state: 'stopped' } : { ...o, ...(why === NO_ANSWER ? {} : { stopAt: undefined }), why } // without an answer it can be tried once more
  }))
  noteChange()
  return out
}

/** Put the old values back: by the change log where it can, else by writing the old value again. */
export async function takeBack(outcomes: readonly Outcome[], send: Post = post): Promise<Outcome[]> {
  const own = backSteps(outcomes.filter((o) => wrote(o) && !o.logId).map((o) => o.step))
  const [again, undone] = await Promise.all([
    run(jobsOf(own), send, true, () => {}),
    Promise.all(outcomes.filter((o) => wrote(o) && o.logId).map(async (o): Promise<Outcome> => {
      try {
        const { status, body } = await send({ method: 'POST', path: `/api/advertising/changes/${encodeURIComponent(o.logId!)}/undo`, body: { reason: 'taken back in the Ad Manager' } })
        return status < 300 && body.ok !== false ? { ...o, state: 'back' } : { ...o, why: serverWords(body.reason ?? body.error, { ...told(o.step), status }) }
      } catch { return { ...o, why: 'No answer from Nexus. Look at it again.' } }
    })),
  ])
  noteChange()
  const byId = new Map<string, Outcome>([...undone.map((o) => [o.step.id, o] as const), ...again.map((o) => [o.step.id.replace(/^back:/, ''), o] as const)])
  return outcomes.map((o) => { const b = byId.get(o.step.id); return !b ? o : b.state === 'back' || wrote(b) ? { ...o, state: 'back' as const, why: undefined } : { ...o, why: b.why } })
}
/** Can this be stopped, or taken back? */
export const canStop = (o: Outcome, now = Date.now()): boolean => o.state === 'on_its_way' && !!o.queueId && (o.stopAt ?? 0) > now
export const canTakeBack = (o: Outcome): boolean => wrote(o) && o.state !== 'back' && (!!o.logId || !!o.step.back)

export type { Req }
