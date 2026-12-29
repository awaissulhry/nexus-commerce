/**
 * One press of a person. A press that asks for the 20 seconds (`stopWindow: 'person'` in the body) is one thing, however many
 * changes it makes: it has one id (`pressId`), all its lines leave together, 20 seconds after the last of them was queued, and
 * one stop takes them all back (stop-writes.ts).
 *
 *   open     the press begins with the request (`pressHooks`, or `inPress` for a caller without one). Every line that may wait is
 *            queued with the same late time (PRESS_OPEN_MS), so none leaves while the others are still being queued.
 *   close    the work is done: one statement gives all of them their real time, now + 20 seconds, their jobs are asked for, and
 *            the answer, written with the late time, gets the real one (`settled`). When that statement cannot be saved, the
 *            late time stands, in the queue and in the answer.
 *   stop     also while it is open, by its id: a page may name the press itself (`pressId`, a UUID), so it has the id when the
 *            answer never comes. No line is queued after the stop, and those that are there go back.
 *   left     the process ended while it was open (a release restarts it): nobody got an answer, so none of its lines is sent.
 *            The row of the press (AdPress, press-record.ts) says when its process was last alive; left-presses.ts stops it.
 *
 * Inside a press a whole act may write more than once, or under another name (`inPersonsWindow`): the yes to a rule's question
 * (the rule stays the writer), a budget moved from one campaign to another. All of its writes wait then, whoever's name they
 * carry. A pause and an archive are stops: they never wait, and are no part of what the press can take back.
 *
 * Only a route that a person pressed opens one. An engine, a rule on Auto and a team rule's yes never pass through here, so
 * their writes wait as before.
 */
import { AsyncLocalStorage } from 'node:async_hooks'
import { randomUUID } from 'node:crypto'
import type { FastifyInstance, FastifyRequest } from 'fastify'
import prisma from '../../db.js'
import { adsSyncJobId } from '../../lib/job-id.js'
import { logger } from '../../utils/logger.js'
import { closeRecord, isPressId, IT_IS_SENT, keepAlive, NEXUS_STOPPED, pressState, recordPress } from './press-record.js'
import { JOB_AFTER_HOLD_MS, PERSON_STOP_WINDOW_MS, stopWindowOf, type StopWindow } from './stop-window.js'

/** Far longer than any bulk takes. One that is still open then is not sent all the same (left-presses.ts). */
export const PRESS_OPEN_MS = 60 * 60_000

export interface Press {
  id: string
  /** Who pressed (`user:<id>`): they may stop it, whatever else they may do. Null: nobody is signed in. */
  by: string | null
  /** The late time every line is queued with until the press closes. */
  openUntil: Date
  /** The lines that wait. */
  waiting: Array<{ id: string; syncType: string }>
  /** Set when it closed: until when its lines can be stopped. */
  stopUntil: Date | null
  /** Somebody stopped it while it was open: nothing more is queued. `nexus`: it was taken for left behind (left-presses.ts); `sent`: that too, but the money it moved is sent. */
  stopped?: 'person' | 'nexus' | 'sent'
}

/** A queued change, and until when it can be stopped (null: it went at once). */
export interface QueuedWrite { outboundQueueId: string; stopUntil: string | null }
/** The yes a write carries out: when all of its writes are stopped, the question waits again (stop-writes.ts). */
export interface Yes { id: string; suggestionId?: string; decisionId?: string; proposalId?: string }
interface PersonsWindow { press: Press; /** A whole act: every write in it waits, whoever's name it carries. */ act: boolean; queued: QueuedWrite[]; yes?: Yes }

const open = new AsyncLocalStorage<PersonsWindow>()
/** The press this code runs in, while it is open. */
export const personsWindow = (): PersonsWindow | undefined => { const w = open.getStore(); return w?.press.stopUntil ? undefined : w }

const newPress = (by: string | null, id = `press_${randomUUID()}`): Press => ({ id, by, openUntil: new Date(Date.now() + PRESS_OPEN_MS), waiting: [], stopUntil: null })
const inWindow = <T>(press: Press, work: () => T): T => open.run({ press, act: false, queued: [] }, work)

/** Runs the work as one press when the person asked for the window; inside an open press it belongs to that one. */
export async function inPress<T>(asked: { stopWindow?: StopWindow }, by: string | null, work: () => Promise<T>): Promise<T> {
  if (asked.stopWindow !== 'person' || personsWindow()) return work()
  const press = newPress(by)
  await recordPress(press)
  const done = keepAlive(press)
  let result: T
  try { result = await inWindow(press, work) } finally { done(); await closePress(press) }
  return settled(result, press)
}

/** Runs a whole act of a person in their press when they asked for the window; else as it is, and `queued` stays empty. */
export async function inPersonsWindow<T>(asked: { stopWindow?: StopWindow }, work: () => Promise<T>, about: Omit<Yes, 'id'> = {}): Promise<{ result: T; queued: QueuedWrite[] }> {
  const outer = personsWindow()
  // Inside an open act it is a part of that one, asked or not: many answers of one press (routes/advertising-press.routes.ts).
  if (asked.stopWindow !== 'person' && !outer?.act) return { result: await work(), queued: [] }
  if (!outer) return inPress({ stopWindow: 'person' }, null, () => inPersonsWindow(asked, work, about))
  // An act inside an act (the places of a yes) carries the same yes, and what it queues is the outer one's too.
  const yes = Object.keys(about).length ? { id: randomUUID(), ...about } : outer.yes
  const window: PersonsWindow = { press: outer.press, act: true, queued: [], ...(yes ? { yes } : {}) }
  try { return { result: await open.run(window, work), queued: window.queued } } finally { outer.queued.push(...window.queued) }
}

/** What an answer says about what it queued: every change, and until when all of them can still be stopped. Nothing queued: nothing. */
export function stopFields(queued: readonly QueuedWrite[]): { queued?: QueuedWrite[]; stopUntil?: string | null } {
  if (!queued.length) return {}
  const times = queued.map((q) => q.stopUntil)
  return { queued: [...queued], stopUntil: times.includes(null) ? null : (times as string[]).sort()[0]! }
}

/** The work of the press is done: its lines get their real time, all the same, and their jobs. */
export async function closePress(press: Press): Promise<void> {
  if (press.stopUntil) return
  press.stopUntil = press.openUntil
  const ids = press.waiting.map((w) => w.id), at = new Date()
  let unknown: string[] = []
  for (let tries = 1; tries <= 3; tries++) {
    const until = new Date(Date.now() + PERSON_STOP_WINDOW_MS)
    try {
      unknown = await prisma.$transaction(async (tx) => {
        // The row of the press first, as a stop does: whichever comes second sees the other.
        press.stopped = await closeRecord(tx, press.id, at)
        if (press.stopped) return []
        if (ids.length) await tx.outboundSyncQueue.updateMany({ where: { id: { in: ids }, syncStatus: 'PENDING', holdUntil: press.openUntil }, data: { holdUntil: until } })
        const known = new Set(ids)
        return [...new Set((await tx.adMutation.findMany({ where: { changeSetId: press.id }, select: { outboundQueueId: true } })).flatMap((l) => (l.outboundQueueId && !known.has(l.outboundQueueId) ? [l.outboundQueueId] : [])))]
      }, { timeout: 60_000 })
      press.stopUntil = until
      break
    } catch (err) {
      logger.error('[person-press] the lines of a press could not get their time', { pressId: press.id, lines: ids.length, tries, leavesAt: press.openUntil, error: err instanceof Error ? err.message : String(err) })
    }
  }
  if (press.stopped) return
  if (press.stopUntil === press.openUntil) await prisma.$transaction((tx) => closeRecord(tx, press.id, at)).catch(() => undefined)
  if (unknown.length) await stopUnknown(press, unknown)
  if (!press.waiting.length) return
  // The typed rows only repeat it.
  await prisma.adMutation.updateMany({ where: { changeSetId: press.id, holdUntil: press.openUntil }, data: { holdUntil: press.stopUntil } }).catch(() => undefined)
  await askForJobs(press)
}

/**
 * A line that was saved although the database never said so (the connection ended with the last word): the answer names it as not
 * sent, so it is not. Left alone it had the late time, and went an hour later.
 */
async function stopUnknown(press: Press, ids: readonly string[]): Promise<void> {
  const { cancelTogether } = await import('./stop-writes.js')
  const out = await cancelTogether(ids)
  logger.warn('[person-press] lines the answer names as not saved were saved: stopped', { pressId: press.id, lines: ids.length, stopped: out.count, error: out.error })
}

/** Redis that hangs must not hold the answer: the minute sweep sends what has no job. */
const JOBS_TIMEOUT_MS = 3_000
async function askForJobs(press: Press): Promise<void> {
  const delay = Math.max(0, press.stopUntil!.getTime() - Date.now()) + JOB_AFTER_HOLD_MS
  const ask = async () => {
    const { adsSyncQueue } = await import('../../lib/queue.js')
    for (let i = 0; i < press.waiting.length; i += 1_000) {
      await adsSyncQueue.addBulk(press.waiting.slice(i, i + 1_000).map((w) => ({ name: w.syncType, data: { queueId: w.id, syncType: w.syncType }, opts: { delay, jobId: adsSyncJobId(w.id) } })))
    }
  }
  const failed = (err: unknown) => logger.warn('[person-press] no jobs for a press (the minute sweep sends it)', { pressId: press.id, error: err instanceof Error ? err.message : String(err) })
  await Promise.race([ask().catch(failed), new Promise<void>((done) => { setTimeout(done, JOBS_TIMEOUT_MS).unref?.() })])
}

/** The answer was written while the press was open, with its late time; now the real one stands there. Changes the answer itself. */
export function settled<T>(answer: T, press: Press): T {
  if (!press.stopUntil || !press.waiting.length) return answer
  const late = press.openUntil.toISOString(), real = press.stopped ? null : press.stopUntil.toISOString(), seen = new Set<object>()
  const walk = (x: unknown): void => {
    if (x === null || typeof x !== 'object' || seen.has(x)) return
    const plain = Array.isArray(x) || Object.getPrototypeOf(x) === Object.prototype || Object.getPrototypeOf(x) === null
    if (!plain) return
    seen.add(x)
    for (const [key, value] of Object.entries(x)) { if (value === late) (x as Record<string, unknown>)[key] = real; else walk(value) }
  }
  walk(answer)
  return answer
}

const PRESS = Symbol('person-press'), DONE = Symbol('person-press-done')
/**
 * For the routes a person presses: a request whose body asks for the window is one press, and its answer names it (`pressId`, and
 * `stopUntil` for the whole of it; `stopped` and `stoppedBy` when a person, or Nexus, stopped it before that). First in the plugin,
 * so that every route of it is covered. The page may name the press itself (`pressId` in the body, a UUID): taken when it is new,
 * else refused with words; `press_stopped` when the person's stop of this id was here first.
 */
export function pressHooks(app: FastifyInstance): void {
  type Pressed = FastifyRequest & { [PRESS]?: Press; [DONE]?: () => void; authUser?: { id?: string } }
  app.addHook('preHandler', (request: Pressed, reply, done) => {
    const body = request.body as { stopWindow?: unknown; pressId?: unknown } | null | undefined
    if (request[PRESS] || !stopWindowOf(body?.stopWindow).stopWindow) return done()
    const own = body!.pressId
    if (own != null && !isPressId(own)) {
      void reply.code(400).send({ ok: false, error: 'press_id_invalid', message: 'The id of a press is a UUID.' })
      return
    }
    const press = newPress(request.authUser?.id ? `user:${request.authUser.id}` : null, own as string | undefined)
    recordPress(press).then(async (record) => {
      if (record === 'stopped') return void reply.code(409).send({ ok: false, error: 'press_stopped', message: 'You stopped this before it was sent, so nothing was changed.', pressId: press.id, stopped: true, stoppedBy: 'person', stopUntil: null })
      if (record === 'used') return void reply.code(409).send({ ok: false, error: 'press_id_used', message: 'Nexus has a press with this id already, so nothing was done again. A new press needs a new id.', press: await pressState(press.id) })
      request[PRESS] = press
      request[DONE] = keepAlive(press)
      inWindow(press, done)
    }).catch((err: Error) => done(err))
  })
  app.addHook('preSerialization', async (request: Pressed, _reply, payload: unknown) => {
    const press = request[PRESS]
    if (!press) return payload
    request[DONE]?.()
    await closePress(press)
    settled(payload, press)
    if (press.stopped === 'sent' && payload !== null && typeof payload === 'object' && !Array.isArray(payload)) return { ...payload, pressId: press.id, stopped: false, stopUntil: null, note: IT_IS_SENT }
    if (press.stopped) return payload !== null && typeof payload === 'object' && !Array.isArray(payload) ? { ...payload, pressId: press.id, stopped: true, stoppedBy: press.stopped, stopUntil: null, ...(press.stopped === 'nexus' ? { stoppedWhy: NEXUS_STOPPED } : {}) } : payload
    if (!press.waiting.length || payload === null || typeof payload !== 'object' || Array.isArray(payload)) return payload
    const own = payload as { stopUntil?: unknown }
    return { ...own, pressId: press.id, ...(own.stopUntil === undefined ? { stopUntil: press.stopUntil!.toISOString() } : {}) }
  })
  // The work threw, or answered with nothing: what it queued leaves in its time all the same.
  app.addHook('onResponse', async (request: Pressed) => { request[DONE]?.(); if (request[PRESS]) await closePress(request[PRESS]) })
}
