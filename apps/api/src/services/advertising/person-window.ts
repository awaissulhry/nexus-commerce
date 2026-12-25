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
import { JOB_AFTER_HOLD_MS, PERSON_STOP_WINDOW_MS, stopWindowOf, type StopWindow } from './stop-window.js'

/** Far longer than any bulk takes. A press whose process ended in the middle leaves then. */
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
}

/** A queued change, and until when it can be stopped (null: it went at once). */
export interface QueuedWrite { outboundQueueId: string; stopUntil: string | null }
/** The yes a write carries out: when all of its writes are stopped, the question waits again (stop-writes.ts). */
export interface Yes { id: string; suggestionId?: string; decisionId?: string; proposalId?: string }
interface PersonsWindow { press: Press; /** A whole act: every write in it waits, whoever's name it carries. */ act: boolean; queued: QueuedWrite[]; yes?: Yes }

const open = new AsyncLocalStorage<PersonsWindow>()
/** The press this code runs in, while it is open. */
export const personsWindow = (): PersonsWindow | undefined => { const w = open.getStore(); return w?.press.stopUntil ? undefined : w }

const newPress = (by: string | null): Press => ({ id: `press_${randomUUID()}`, by, openUntil: new Date(Date.now() + PRESS_OPEN_MS), waiting: [], stopUntil: null })
const inWindow = <T>(press: Press, work: () => T): T => open.run({ press, act: false, queued: [] }, work)

/** Runs the work as one press when the person asked for the window; inside an open press it belongs to that one. */
export async function inPress<T>(asked: { stopWindow?: StopWindow }, by: string | null, work: () => Promise<T>): Promise<T> {
  if (asked.stopWindow !== 'person' || personsWindow()) return work()
  const press = newPress(by)
  let result: T
  try { result = await inWindow(press, work) } finally { await closePress(press) }
  return settled(result, press)
}

/** Runs a whole act of a person in their press when they asked for the window; else as it is, and `queued` stays empty. */
export async function inPersonsWindow<T>(asked: { stopWindow?: StopWindow }, work: () => Promise<T>, about: Omit<Yes, 'id'> = {}): Promise<{ result: T; queued: QueuedWrite[] }> {
  if (asked.stopWindow !== 'person') return { result: await work(), queued: [] }
  const outer = personsWindow()
  if (!outer) return inPress(asked, null, () => inPersonsWindow(asked, work, about))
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
  if (!press.waiting.length) return
  const ids = press.waiting.map((w) => w.id)
  for (let tries = 1; tries <= 3; tries++) {
    const until = new Date(Date.now() + PERSON_STOP_WINDOW_MS)
    try {
      await prisma.outboundSyncQueue.updateMany({ where: { id: { in: ids }, syncStatus: 'PENDING', holdUntil: press.openUntil }, data: { holdUntil: until } })
      press.stopUntil = until
      break
    } catch (err) {
      logger.error('[person-press] the lines of a press could not get their time', { pressId: press.id, lines: ids.length, tries, leavesAt: press.openUntil, error: err instanceof Error ? err.message : String(err) })
    }
  }
  // The typed rows only repeat it.
  await prisma.adMutation.updateMany({ where: { changeSetId: press.id, holdUntil: press.openUntil }, data: { holdUntil: press.stopUntil } }).catch(() => undefined)
  await askForJobs(press)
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
  const late = press.openUntil.toISOString(), real = press.stopUntil.toISOString(), seen = new Set<object>()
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

const PRESS = Symbol('person-press')
/**
 * For the routes a person presses: a request whose body asks for the window is one press, and its answer names it (`pressId`, and
 * `stopUntil` for the whole of it). First in the plugin, so that every route of it is covered.
 */
export function pressHooks(app: FastifyInstance): void {
  type Pressed = FastifyRequest & { [PRESS]?: Press; authUser?: { id?: string } }
  app.addHook('preHandler', (request: Pressed, _reply, done) => {
    if (request[PRESS] || !stopWindowOf((request.body as { stopWindow?: unknown } | null | undefined)?.stopWindow).stopWindow) return done()
    request[PRESS] = newPress(request.authUser?.id ? `user:${request.authUser.id}` : null)
    inWindow(request[PRESS], done)
  })
  app.addHook('preSerialization', async (request: Pressed, _reply, payload: unknown) => {
    const press = request[PRESS]
    if (!press) return payload
    await closePress(press)
    settled(payload, press)
    if (!press.waiting.length || payload === null || typeof payload !== 'object' || Array.isArray(payload)) return payload
    const own = payload as { stopUntil?: unknown }
    return { ...own, pressId: press.id, ...(own.stopUntil === undefined ? { stopUntil: press.stopUntil!.toISOString() } : {}) }
  })
  // The work threw, or answered with nothing: what it queued leaves in its time all the same.
  app.addHook('onResponse', async (request: Pressed) => { if (request[PRESS]) await closePress(request[PRESS]) })
}
