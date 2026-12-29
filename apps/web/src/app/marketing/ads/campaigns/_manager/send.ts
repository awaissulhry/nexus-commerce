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
 *   stopped      a person stopped its press (or Nexus did): nothing was sent
 *   failed       no answer: nobody knows, look again
 *
 * ONE PRESS. What can wait (`HELD`) leaves as one press with one id (`_parts/press.ts`): one request goes to its own route, several
 * go together to POST /advertising/press, which gives each one to its own route. So they leave at the same time, and one "Stop"
 * takes all of them back, or none. What must not wait (a stop, everything of eBay, what stays in Nexus) goes beside it.
 */
import { getBackendUrl } from '@/lib/backend-url'
import { askedBacks, type BackAnswer } from '../../_shared/askedBack'
import { confirmed, readNeedsConfirmation } from '../../_shared/sendAnyway'
import { limitsWords, notBackSaid, plainWords, serverWords, type Told } from '../../_shared/serverWords'
import { newPress, pressIn, queuedIn, saysStopped, sendPress, stopAll, tookBackIn, type KnownPress, type Press, type PressIn } from '../../_parts/press'
import { HELD } from '../../_parts/stopTime'
import { backSteps, jobsOf, type Job, type Req, type Step } from './changes'
import { noteChange } from './read'
import { wentBack, whyNotBack } from '../../_shared/wentBack'
import { alreadyWords, normalBackWords, normalNowWords } from '../../_shared/normalBack'

export type Happened = 'on_its_way' | 'saved' | 'waits' | 'refused' | 'not_sent' | 'nothing' | 'failed' | 'stopped' | 'back' | 'tested'
export interface Outcome { step: Step; state: Happened; why?: string; /** The waiting row of the change, and its press: that is stopped as one. */ queueId?: string; pressId?: string; /** Until when it can be stopped, by this browser's clock; none: it went at once. */ stopAt?: number; /** Its line in the change log: it can be taken back. */ logId?: string; limits?: string[] }
/** The page's rows changed when one of these happened. */
export const wrote = (o: Outcome): boolean => o.state === 'on_its_way' || o.state === 'saved' || o.state === 'back'

type Answer = Record<string, unknown> & { ok?: boolean; error?: string | null; outboundQueueId?: unknown; stopUntil?: unknown; results?: Array<{ entityId?: string; key?: string; ok: boolean; error?: string | null; blocked?: string; warning?: string | null; detail?: string; outboundQueueId?: string | null; stopUntil?: string | null; needsConfirmation?: { limits?: Array<{ reason: string }> }; becameNormal?: unknown; alreadyNormal?: unknown; actionLogId?: string | null }>; outcomes?: Array<{ keptForAfterStop?: unknown; becameNormal?: unknown; alreadyNormal?: unknown; ok: boolean; outboundQueueId?: string | null; stopUntil?: string | null; actionLogId?: string | null; error?: string | null; needsConfirmation?: { limits: Array<{ reason: string }> } }>; needsConfirmation?: Array<{ adTargetId: string; limits: Array<{ reason: string }> }> | { limits: unknown } }
/** `press`: the request is one press of the person. `known`: its answer was lost and Nexus had it already; nothing was done twice. */
export type Post = (req: { method: string; path: string; body?: Record<string, unknown>; press?: Press }) => Promise<{ status: number; body: Answer; known?: KnownPress | null }>

export const post: Post = async ({ method, path, body, press }) => {
  if (press) { const a = await sendPress(path, body ?? {}, press, method as 'POST' | 'PATCH'); return { status: a.status, body: (a.body ?? {}) as Answer, known: a.known } }
  const r = await fetch(`${getBackendUrl()}${path}`, { method, ...(body ? { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) } : {}) })
  return { status: r.status, body: ((await r.json().catch(() => null)) ?? {}) as Answer }
}

const NOTHING_LOW = 'Nothing moved: its bids are low already, or a plan or the Brain holds them'
const NOTHING_BACK = 'Nothing moved: no old bids are kept for it, or a plan or the Brain holds them'

/** A bid set while a stop holds the row low: Nexus has it, nothing was sent, and the shop gets it when the stop ends. */
const AFTER_STOP = 'It waits: the shop gets it when the stop ends'

/** The row that waits, and until when. Pure. */
type Row = { outboundQueueId?: unknown; stopUntil?: unknown }
const wayOf = (r: Row, press: PressIn | null, now: number): Pick<Outcome, 'queueId' | 'pressId' | 'stopAt'> => {
  if (typeof r.outboundQueueId !== 'string') return {}
  // A line that has no time of its own went at once, also inside of a press.
  const q = r.stopUntil === null ? null : queuedIn(press, { outboundQueueId: r.outboundQueueId, stopUntil: typeof r.stopUntil === 'string' ? r.stopUntil : null }, now)
  return q ?? { queueId: r.outboundQueueId }
}
/** What a line hears whose press was stopped while it was still being sent (press-record.ts). */
const NOT_SENT = /^not sent: |^press_stopped$/

/** The words of the server are never shown as they are: `serverWords`. */
const told = (s: Step): Told => ({ currency: s.line.currency, shop: s.line.channel === 'EBAY' ? 'eBay' : 'Amazon' })

/** What the server adds to a press: "It is sent. Look at both budgets." (it could not be taken back, though its sending broke off). */
export const noteIn = (body: Record<string, unknown> | null | undefined): string | undefined => (typeof body?.note === 'string' && body.note.trim() ? plainWords(body.note) || body.note.trim() : undefined)
/** What an answer says about each step of its request. `press`: said by the answer of the whole press. Pure. */
export function readAnswer(job: Job, status: number, body: Answer, now = Date.now(), press: PressIn | null = pressIn(body, now)): Outcome[] {
  const note = noteIn(body), read = readLines(job, status, body, now, press).map((o) => (note && o.state === 'on_its_way' ? { ...o, why: o.why ?? note } : o))
  // Somebody stopped the press while it was being sent: what was queued went back, and the rest was never queued.
  return press?.stopped ? read.map((o) => (o.state === 'on_its_way' || o.state === 'stopped' ? { step: o.step, state: 'stopped', why: press.why } : o)) : read
}
function readLines(job: Job, status: number, body: Answer, now: number, press: PressIn | null): Outcome[] {
  const okay = status >= 200 && status < 300
  const done = (step: Step): Happened => (step.to === 'shop' ? 'on_its_way' : 'saved')
  const waiting = readNeedsConfirmation(status, body)
  if (waiting) return job.steps.map((step) => ({ step, state: 'waits', limits: waiting.map((l) => l.reason), why: limitsWords(waiting.map((l) => l.reason), told(step)) }))
  const no = (step: Step, said: unknown, why: () => string): Outcome => (typeof said === 'string' && NOT_SENT.test(said) ? { step, state: 'stopped' } : { step, state: 'refused', why: why() })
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
      const normal = r.ok ? normalNowWords(r, step.line.currency) : null, so = r.ok ? alreadyWords(r, step.line.currency) : null
      if (so) return { step, state: 'nothing', why: so }
      if (normal) return { step, state: 'saved', why: normal, ...(r.actionLogId ? { logId: r.actionLogId } : {}) }
      if (r.ok && r.keptForAfterStop) return { step, state: 'saved', why: AFTER_STOP, ...(r.actionLogId ? { logId: r.actionLogId } : {}) }
      return r.ok ? { step, state: r.outboundQueueId ? 'on_its_way' : 'saved', ...wayOf(r, press, now), ...(r.actionLogId ? { logId: r.actionLogId } : {}) } : no(step, r.error, () => serverWords(r.error, told(step)))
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
      const normal = normalNowWords(r, step.line.currency), so = alreadyWords(r, step.line.currency)
      if (so) return { step, state: 'nothing', why: so }
      if (normal) return { step, state: 'saved', why: normal, ...(r.actionLogId ? { logId: r.actionLogId } : {}) }
      if (/^0 /.test(r.detail ?? '')) return { step, state: 'nothing', why: step.many === 'suppress' ? NOTHING_LOW : NOTHING_BACK }
      return r.warning ? { step, state: /already/.test(r.warning) ? 'nothing' : done(step), why: plainWords(r.warning, told(step)) || undefined, ...wayOf(r, press, now) } : { step, state: done(step), ...wayOf(r, press, now) }
    })
  }
  if (!okay || body.ok === false) return job.steps.map((step) => (status >= 500 && !body.reason && !body.error ? { step, state: 'failed', why: reason(step) } : no(step, body.error ?? body.reason, () => reason(step))))
  const logId = typeof body.actionLogId === 'string' ? body.actionLogId : undefined
  if (body.alreadyNormal) return job.steps.map((step) => ({ step, state: 'nothing', why: alreadyWords(body, step.line.currency)! }))
  if (body.becameNormal) return job.steps.map((step) => ({ step, state: 'saved', why: normalNowWords(body, step.line.currency)!, ...(logId ? { logId } : {}) }))
  if (body.keptForAfterStop) return job.steps.map((step) => ({ step, state: 'saved', why: AFTER_STOP, ...(logId ? { logId } : {}) }))
  return job.steps.map((step) => ({ step, state: done(step), ...wayOf(body, press, now), ...(logId ? { logId } : {}) }))
}

const NO_ANSWER_YET = 'No answer from Nexus. Look at it again before you send it once more.'
/** Its answer was lost, and Nexus had the press already. It says how many of its changes wait, not which. Pure. */
export function readKnown(steps: readonly Step[], known: KnownPress): Outcome[] {
  if (!known.ok) return steps.map((step) => ({ step, state: saysStopped(known.words) ? 'stopped' : 'failed', why: known.words }))
  const { queue } = known, some = queue && known.lines < steps.length ? `. ${known.lines} of the ${steps.length} are there: look at the list after it` : ''
  return steps.map((step): Outcome => (queue ? { step, state: 'on_its_way', why: `${known.words}${some}`, pressId: queue.pressId, queueId: queue.queueId, stopAt: queue.stopAt } : { step, state: 'failed', why: `${known.words}. Look at the list` }))
}

const waitsForStop = (job: Job): boolean => job.req.body.stopWindow === HELD.stopWindow
/** So many requests go together in one press; the server takes no more. */
export const PRESS_MOST = 500
type Bundle = { jobs: Job[]; press?: Press }
/** What can wait is one press; all other requests go by themselves. */
export function bundlesOf(jobs: readonly Job[]): Bundle[] {
  const held = jobs.filter(waitsForStop), out: Bundle[] = []
  for (let i = 0; i < held.length; i += PRESS_MOST) out.push({ jobs: held.slice(i, i + PRESS_MOST), press: newPress() })
  return [...out, ...jobs.filter((j) => !waitsForStop(j)).map((j) => ({ jobs: [j] }))]
}
async function ask({ jobs, press }: Bundle, send: Post, over: boolean): Promise<Outcome[]> {
  const reqs = jobs.map((j) => ({ ...j.req, body: over ? confirmed(j.req.body) : j.req.body })), steps = jobs.flatMap((j) => j.steps)
  try {
    if (jobs.length === 1) { const a = await send({ ...reqs[0]!, ...(press ? { press } : {}) }); return a.known ? readKnown(steps, a.known) : readAnswer(jobs[0]!, a.status, a.body) }
    const { status, body, known } = await send({ method: 'POST', path: '/api/advertising/press', body: { requests: reqs }, press })
    if (known) return readKnown(steps, known)
    const all = pressIn(body), note = noteIn(body), answers = Array.isArray(body.answers) ? (body.answers as Array<{ status: number; body: Answer | null }>) : null
    return jobs.flatMap((job, i) => (answers ? (answers[i] ? readAnswer(job, answers[i]!.status, { ...(note ? { note } : {}), ...answers[i]!.body }, Date.now(), all) : job.steps.map((step): Outcome => ({ step, state: 'failed', why: NO_ANSWER_YET }))) : readAnswer(job, status, body)))
  } catch { return steps.map((step) => ({ step, state: 'failed', why: NO_ANSWER_YET })) }
}
interface Sending { /** The person said "Send anyway". */ over?: boolean; send?: Post; told?: (o: Outcome[]) => void; /** The presses, before the first of them is sent: "Stop" works from that moment. */ began?: (pressIds: string[]) => void }
async function run(jobs: readonly Job[], o: Sending): Promise<Outcome[]> {
  const rest = bundlesOf(jobs), out: Outcome[] = [], most = Math.min(4, rest.length)
  o.began?.(rest.flatMap((b) => (b.press ? [b.press.pressId] : [])))
  const worker = async () => { for (let b = rest.shift(); b; b = rest.shift()) { const got = await ask(b, o.send ?? post, !!o.over); out.push(...got); o.told?.(got) } }
  await Promise.all(Array.from({ length: most }, worker))
  return out
}

/** Send the steps, four requests at a time; a step that waits for another goes after it, and not at all when that failed. */
export async function sendSteps(steps: readonly Step[], o: Sending = {}): Promise<Outcome[]> {
  const first = await run(jobsOf(steps.filter((s) => !s.after)), o)
  const later = steps.filter((s) => s.after)
  const failed = new Map(first.filter((f) => f.state !== 'on_its_way' && f.state !== 'saved' && f.state !== 'nothing').map((f) => [f.step.id, f]))
  const held = later.filter((s) => failed.has(s.after!)).map((step): Outcome => ({ step, state: 'refused', why: `Not changed: ${failed.get(step.after!)!.why ?? 'the step before it did not work'}` }))
  const second = await run(jobsOf(later.filter((s) => !failed.has(s.after!))), o)
  noteChange()
  const at = new Map([...first, ...second, ...held].map((r) => [r.step.id, r]))
  return steps.map((s) => at.get(s.id)).filter((x): x is Outcome => !!x)
}

/** "Stop" means nothing of the press: a bid that Nexus had only saved went back with it. Pure. */
export const wentWithIt = (outcomes: readonly Outcome[], tookBack: ReadonlySet<string>): Outcome[] => outcomes.map((o) => (o.logId && tookBack.has(o.logId) && wrote(o) ? { ...o, state: 'stopped', why: undefined } : o))

/** Stop what still waits: one request for a press, however many changes it has. One that was too late says why, in words. */
export async function stopWaiting(outcomes: readonly Outcome[]): Promise<Outcome[]> {
  const waits = (o: Outcome) => o.state === 'on_its_way' && !!o.queueId && !!o.stopAt
  const said = await stopAll(outcomes.filter(waits).map((o) => ({ queueId: o.queueId!, stopAt: o.stopAt!, ...(o.pressId ? { pressId: o.pressId } : {}) })))
  noteChange()
  return wentWithIt(outcomes, tookBackIn(said.values())).map((o): Outcome => {
    const s = waits(o) ? said.get(o.queueId!) : undefined
    if (!s) return o
    return s.ok ? { ...o, state: 'stopped', why: undefined } : { ...o, why: plainWords(s.words) || s.words, ...(s.again ? {} : { stopAt: undefined }) }
  })
}

/** The line still says that the change was sent, and it was: so the reason says what did not work. */
const NOT_BACK = 'Not taken back'
/** Put the old values back: by the change log where it can, else by writing the old value again. */
export async function takeBack(outcomes: readonly Outcome[], send: Post = post): Promise<Outcome[]> {
  const own = backSteps(outcomes.filter((o) => wrote(o) && !o.logId).map((o) => o.step)), again = new Map<string, Outcome>(), logged = outcomes.filter((o) => wrote(o) && o.logId)
  // The old values that are written again. Without a yes first: one that is past a limit of the person waits for it, in the same question as the others.
  const write = async (yes: boolean): Promise<BackAnswer> => {
    const got = await run(jobsOf(yes ? own.filter((s) => again.get(s.id)?.state === 'waits') : own), { send, over: yes }), waits = got.filter((o) => o.state === 'waits'), money = new Set(waits.map((o) => o.step.line.currency))
    for (const o of got) again.set(o.step.id, o)
    return { status: waits.length ? 409 : 200, went: got.filter(wrote).length, body: { needsConfirmation: { limits: waits.flatMap((o) => o.limits ?? []).map((reason) => ({ limit: '', reason })), changes: waits.length, currency: money.size === 1 ? [...money][0] : null } } }
  }
  const said = await askedBacks<Outcome | 'own', BackAnswer>([...logged, ...(own.length ? ['own' as const] : [])], (o, yes) => (o === 'own' ? write(!!yes.confirmOwnLimits)
    : send({ method: 'POST', path: `/api/advertising/changes/${encodeURIComponent(o.logId!)}/undo`, body: { reason: 'taken back in the Ad Manager', ...yes } }).catch(() => ({ status: 0, body: {} }))))
  const undone = logged.map((o): Outcome => { const { status, body } = said.get(o)!; return !status ? { ...o, why: `${NOT_BACK}: no answer from Nexus. Look at it again` } : wentBack(status, body) ? { ...o, state: 'back', why: normalBackWords(body) ?? undefined } : { ...o, why: notBackSaid(serverWords(whyNotBack(body), { ...told(o.step), status })) } })
  noteChange()
  // An undo that did not work leaves its line as it was, and that is one that was sent: only an old value that was written again is "back" by being sent.
  const byId = new Map<string, Outcome>([...undone.map((o) => [o.step.id, o] as const), ...[...again.values()].map((o): [string, Outcome] => [o.step.id.replace(/^back:/, ''), wrote(o) ? { ...o, state: 'back', why: undefined } : o])])
  return outcomes.map((o) => { const b = byId.get(o.step.id); return !b ? o : b.state === 'back' ? { ...o, state: 'back' as const, why: b.why } : { ...o, why: b.why && !b.why.startsWith(NOT_BACK) ? `${NOT_BACK}: ${b.why}` : b.why ?? NOT_BACK } })
}
/** Can this be stopped, or taken back? */
export const canStop = (o: Outcome, now = Date.now()): boolean => o.state === 'on_its_way' && !!o.queueId && (o.stopAt ?? 0) > now
export const canTakeBack = (o: Outcome): boolean => wrote(o) && o.state !== 'back' && (!!o.logId || !!o.step.back)

export type { Req }
