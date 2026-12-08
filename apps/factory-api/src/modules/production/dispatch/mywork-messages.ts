import { z } from 'zod'
import { defineContract, id, input, instant, output } from '@nexus/factory-domain/core/contracts'
import { NotFoundError } from '@nexus/factory-domain/core/errors'
// F-SA-247: the tablet's own device (its station's code) when one work order in hand is asked.
import { isUuid } from '@nexus/factory-domain/core/ids'
import { businessDate, toUtcIso } from '@nexus/factory-domain/core/time'
// B-SA-053: an order change's note for the floor and its kind, read now (STOP while held, else CHECK), never stored.
import { FLOOR_NOTE_KINDS, floorNoteKindOf } from '@nexus/factory-domain/sales/orders/change-notes'
import type { CommandCaller } from '../../../core/command'
import type { FloorContext } from '../../../core/context'
import { serverClock } from '../../../core/time'
import { systemView } from '../scans/access'
import { floorOf } from './access'
import { stationDispatch } from './dispatch'
import { cardsOfPerson } from './mine'
import { siteRowOf, type Reader } from './store'
import { dispatchWorld, type DispatchWorld } from './world'

/**
 * Open messages on my work orders (B-W2b-71; COL-036 "My next task on the floor"; design floor.mywork "For your work", "Open
 * messages on my work orders"): GET /production/dispatch/mine/messages, floor.work.
 *
 *   my work orders   what the tablet's station queue holds and what the day's assignments name the signed-in person for,
 *                    the two lists of My work, at the tablet's own site
 *   a message        an internal note written in the app on the work order's thread and marked for the floor (B-W2b-F5): the
 *                    office's, ticked "For the floor" by its writer, or another station's comment (B-W2b-47 writes those
 *                    there, marked). An office note with no tick stays in the office. Never a mail
 *   open             the thread is open, the note is at most 14 days old, and it is not the reader's own; whether it was
 *                    read stays on the tablet (nothing here records who read what: Statuto dei Lavoratori art. 4)
 *
 * The floor role reads neither threads nor messages, so the list is read through the tenant's system view after the floor's
 * checks (floor.work at the device's site, work orders of that site only), as the material flag is. What goes back is the
 * work order, where the note comes from, its words and its time: never a name, never a file, and no more than a tablet can
 * show. Words that may be cut say so. There is no money field, and nothing reads the words of a note: that is why a person
 * chooses, note by note, and the composer's tick says no prices (the Owner's rule; record-panels).
 *
 * B-SA-053 (sales page plan P8', R2; 14-change-flow §5.3): `kind` ORDER_CHANGE is an order change's "For your work" note — the
 * system's own floor note (author SYSTEM with no name: a station's comment always carries its station's code, B-W2b-47) written
 * by modules/sales/orders/change-notes.ts; only the NEWEST of each work order is listed (a later step of the same change replaces
 * it on the tablet). `check` is read now, never stored: STOP while the work order is on hold (the hold already refuses its scans),
 * else CHECK (the tablet opens it before the next Start). Whether a tablet showed it, or "Got it" was tapped, stays on the tablet:
 * nothing here records who or which station saw it (R2). A plain note is kind NOTE, check null.
 *
 * F-SA-247 (R2; 14-change-flow §5.3 "opens before the next Start (or the next cut) on that work order"): `?workOrderId=` reads the
 * notes of ONE work order in hand — the bundle on the operation screen, the work order at the cutting table — at the tablet's own
 * site, whether or not its queue or day lists it (a bundle worked off the plan still opens its note before its Start). Another
 * site's work order, or no such work order, reads as nothing (never a refusal that would say it exists). Read only, as above:
 * "Got it" stays on the tablet and nothing here takes it.
 *
 * owr-s5-1 (lane owr-, the floor chat): a basket chat's message is an office note for the floor on the same thread, about its
 * basket. It is never listed here: the floor chat is its one path, and it stays shut while the site's FLOOR_CHAT gate is off.
 * owr-s5-25 step 1: a floor note that names a basket, written while the site's FLOOR_CHAT gate is open, is about its basket too
 * (floornotes/notes.ts): it stands in that basket's chat, so it is not listed here either. Written while the gate is off it carries
 * no basket and is listed here, as before.
 */

export const FLOOR_MESSAGES = Object.freeze({
  /** A note older than this is no longer open on a tablet. */
  days: 14,
  /** The newest notes a tablet lists. */
  rows: 30,
  /** The longest text a tablet shows; the rest stays in the office. */
  text: 1000,
})

const DAY_MS = 24 * 60 * 60 * 1000

const messageView = output({
  id: id(),
  workOrder: output({ id: id(), number: z.string() }),
  /** Where it comes from: the office, or the floor (another station). Never who. */
  from: z.enum(['OFFICE', 'FLOOR']),
  text: z.string(),
  /** The text was cut: the rest is in the office. */
  cut: z.boolean(),
  at: instant(),
  // B-SA-053: a plain note, or an order change's (the newest of its work order), and how it opens (null: a plain note).
  kind: z.enum(['NOTE', 'ORDER_CHANGE']),
  check: z.enum(FLOOR_NOTE_KINDS).nullable(),
})

/** B-SA-053: an order change's floor note (the system's own: no station code). */
const isOrderChange = (row: { readonly authorKind: string; readonly authorName: string | null }): boolean => row.authorKind === 'SYSTEM' && row.authorName === null

export const myMessagesContract = defineContract({
  // F-SA-247: one work order in hand (the operation and cutting screens, before a Start); left out: my work orders.
  querystring: input({ workOrderId: id().optional() }),
  response: { 200: output({ asOf: instant(), messages: z.array(messageView) }) },
})

export interface MyMessagesQuery {
  readonly workOrderId?: string | undefined
}

/** The work orders whose notes a tablet reads (id → number), and its station's code (its own comments stay out). */
export interface Reach {
  readonly numbers: ReadonlyMap<string, string>
  readonly station: string | null
}

/** My work orders: what the tablet's station queue holds and what the day names the signed-in person for. */
// B-OF-034 (order files tab): exported — the floor's asks for files read the same work orders (floornotes/asks.ts).
export async function myWorkOrders(caller: CommandCaller, context: FloorContext, now: Date, prebuilt: MyWorkPrebuilt = {}): Promise<Reach> {
  // gh-s4-speed-mywork: the site's world of today is built once, here: the person's cards come from it and the station's queue
  // reads it too (stationDispatch `world`), where it used to build the same world a second time (every 30 s on each tablet).
  // owr-a-gh-mywork-poll: the tablet's one poll (GET …/mywork) passes the world AND the station's queue it already read.
  const world =
    prebuilt.world ??
    (await caller.withClient(async (db: Reader) => {
      const site = await siteRowOf(db, context.siteId)
      if (!site) throw new NotFoundError('Site not found.')
      return dispatchWorld(db, site, businessDate(now, site.timezone), now)
    }))
  const queue = prebuilt.queue ?? (await stationDispatch(caller, { material: false, world }))
  const person = world.subject === 'WORKER' ? cardsOfPerson(world, context.actorId).cards.map((card) => ({ id: card.workOrder.id, number: card.workOrder.number })) : []
  return { numbers: new Map([...queue.entries.map((entry) => [entry.workOrder.id, entry.workOrder.number] as const), ...person.map((order) => [order.id, order.number] as const)]), station: queue.target?.code ?? null }
}

// ---- F-SA-247: one work order in hand, at the tablet's own site (else nothing: never a word that it exists elsewhere) -------------
async function inHand(caller: CommandCaller, context: FloorContext, workOrderId: string): Promise<Reach> {
  const station = await caller.withClient(async (db: Reader) => {
    const device = isUuid(context.deviceId) ? await db.device.findUnique({ where: { id: context.deviceId }, select: { stationId: true } }) : null
    return device?.stationId ? ((await db.station.findUnique({ where: { id: device.stationId }, select: { code: true } }))?.code ?? null) : null
  })
  const order = await systemView(caller).withClient((db: Reader) => db.workOrder.findFirst({ where: { id: workOrderId, siteId: context.siteId }, select: { id: true, number: true } }))
  return { numbers: new Map<string, string>(order ? [[order.id, order.number]] : []), station }
}
// ---- end F-SA-247

/**
 * What the tablet's one poll already read (owr-a-gh-mywork-poll): the site's world of today and the station's queue (its work orders
 * and its station are the same whether it carries material flags or not).
 */
export interface MyWorkPrebuilt {
  readonly world?: DispatchWorld
  readonly queue?: Pick<Awaited<ReturnType<typeof stationDispatch>>, 'entries' | 'target'>
}

/** GET /production/dispatch/mine/messages (F-SA-247: `?workOrderId=`, one work order in hand). */
export async function myWorkMessages(caller: CommandCaller, query: MyMessagesQuery = {}, prebuilt: MyWorkPrebuilt = {}) {
  const context = floorOf(caller)
  const now = prebuilt.world?.now ?? serverClock.now()
  const answer = { asOf: toUtcIso(now), messages: [] as z.infer<typeof messageView>[] }
  const { numbers, station } = query.workOrderId ? await inHand(caller, context, query.workOrderId) : await myWorkOrders(caller, context, now, prebuilt)
  if (numbers.size === 0) return answer
  return systemView(caller).withClient(async (db: Reader) => {
    const threads = await db.thread.findMany({ where: { recordType: 'WorkOrder', recordId: { in: [...numbers.keys()] }, siteId: context.siteId, status: 'OPEN' }, select: { id: true, recordId: true } })
    if (threads.length === 0) return answer
    const orderOf = new Map(threads.map((thread) => [thread.id, thread.recordId]))
    const rows = await db.message.findMany({
      where: {
        threadId: { in: threads.map((thread) => thread.id) },
        direction: 'INTERNAL_NOTE',
        channel: 'APP',
        forFloor: true,
        // owr-s5-1 (the floor chat): never a message of the floor chat. On a work order's thread only a basket's chat writes an
        // about (its basket, aboutKind 'Bundle': the database's factory_message_about_check allows no other kind there; owr-s5-25: a
        // floor note naming a basket while the gate is open is in that basket's chat too), so a note with no about is a floor note
        // or an office note for the floor. `aboutKind: null`, never NOT 'Bundle' (NULL in SQL: fx-3).
        aboutKind: null,
        at: { gte: new Date(now.getTime() - FLOOR_MESSAGES.days * DAY_MS) },
        bodyText: { not: '' },
        // Not the reader's own comment, nor their station's at a site that names no worker (B-W2b-47: the station's code).
        NOT: [{ authorKind: 'WORKER', authorId: context.actorId }],
        // fx-3 (B-SA-053): the station's own comment out, an order change (SYSTEM, no name) in — never NOT (SYSTEM AND name = code):
        // with no name that is NOT (true AND NULL), NULL in SQL, and the order change dropped out with the station's comment.
        ...(station ? { OR: [{ authorKind: { not: 'SYSTEM' as const } }, { authorName: null }, { authorName: { not: station } }] } : {}),
      },
      orderBy: [{ at: 'desc' }, { id: 'desc' }],
      take: FLOOR_MESSAGES.rows,
      select: { id: true, threadId: true, authorKind: true, /* B-SA-053 */ authorName: true, bodyText: true, at: true },
    })
    // B-SA-053: the work orders' state now (STOP / CHECK), and only the newest order-change note of each (rows are newest first).
    const statuses = new Map((await db.workOrder.findMany({ where: { id: { in: [...new Set(threads.map((thread) => thread.recordId))] } }, select: { id: true, status: true } })).map((row) => [row.id, row.status as string]))
    const changed = new Set<string>()
    const messages = rows.flatMap((row) => {
      const workOrderId = orderOf.get(row.threadId)!
      const orderChange = isOrderChange(row)
      if (orderChange && changed.has(workOrderId)) return []
      if (orderChange) changed.add(workOrderId)
      const from = row.authorKind === 'USER' || orderChange ? ('OFFICE' as const) : ('FLOOR' as const)
      return [{ id: row.id, workOrder: { id: workOrderId, number: numbers.get(workOrderId)! }, from, text: row.bodyText.slice(0, FLOOR_MESSAGES.text), cut: row.bodyText.length > FLOOR_MESSAGES.text, at: toUtcIso(row.at), kind: orderChange ? ('ORDER_CHANGE' as const) : ('NOTE' as const), check: orderChange ? floorNoteKindOf(statuses.get(workOrderId) ?? '') : null }]
    })
    return { ...answer, messages }
  })
}
