import type { Prisma } from '@nexus/factory-db'
import { NotFoundError } from '@nexus/factory-domain/core/errors'
import { can, scopeWhere } from '@nexus/factory-domain/core/permissions'
import { FLOOR_SYNC_DISCARD, FLOOR_SYNC_VIEW } from '@nexus/factory-domain/floor-sync/permissions'
import { SAFETY_INCIDENTS_PEOPLE } from '@nexus/factory-domain/safety/incidents/permissions'
import { StaleVersionError, type CommandCaller } from '../../core/command'
import { actorOf } from '../../core/context'
import { officeOf } from '../../modules/production/scans/access'
import { workerGateFor } from '../../modules/people/privacy/worker-gate'
import { workerNames } from '../../modules/production/scans/store'
import { serverClock } from '../../core/time'
import { hurtRefusals, isOver } from './hurt'
import { readRefused, readRefusedOne, type RefusedRow, type RefusedStatus } from './store'
import { discardWithModule, refusedView } from './sync'

/**
 * The office's side of the floor sync (B-W0-30; PLT-239; design floor.sync connections "Production › Labour &
 * corrections", "Admin › Devices & printers"): the refused actions of the floor tablets of the sites the person's
 * floorsync.view reaches (scopeWhere over company and site), open by default — the ones someone must act on — and a
 * discard with a reason (floorsync.discard, can() on the tablet's company and site). A list names devices and stations,
 * never a worker; one record names its worker where the site names workers (W1 Owner answer: worker names only inside one
 * record).
 */

const devicesOf = async (db: Parameters<Parameters<CommandCaller['withClient']>[0]>[0], ids: readonly string[]) =>
  new Map((await db.device.findMany({ where: { id: { in: [...new Set(ids)] } }, select: { id: true, name: true } })).map((row) => [row.id, row.name]))

type Db = Parameters<Parameters<CommandCaller['withClient']>[0]>[0]
/** Of these: the ones about a hurt person that are over, whose health this reader does not read (./hurt.ts). */
async function healthHidden(db: Db, context: ReturnType<typeof officeOf>, rows: readonly RefusedRow[]): Promise<Set<string>> {
  const now = serverClock.now()
  const hurt = await hurtRefusals(db, rows.map((row) => row.id))
  return new Set([...hurt.values()].filter((row) => isOver(row, now) && (row.withoutName || !can(actorOf(context), SAFETY_INCIDENTS_PEOPLE, { companyId: row.companyId, siteId: row.siteId }))).map((row) => row.id))
}
/** The refused action as this reader reads it: such a one without its device and the words of who closed it. */
const officeView = (row: RefusedRow, hidden: boolean) => ({ ...refusedView(row), healthHidden: hidden, ...(hidden ? { deviceId: null, discardReason: null } : {}) })

export async function listRefused(caller: CommandCaller, query: { readonly siteId?: string | undefined; readonly deviceId?: string | undefined; readonly kind?: string | undefined; readonly status: RefusedStatus | 'ALL'; readonly limit: number }) {
  const context = officeOf(caller)
  return caller.withClient(async (db) => {
    const scope = scopeWhere(actorOf(context), FLOOR_SYNC_VIEW, { company: 'companyId', site: 'siteId' }) as Prisma.FloorRefusedActionWhereInput
    const rows = await readRefused(db, {
      scope,
      ...(query.siteId ? { siteId: query.siteId } : {}),
      ...(query.deviceId ? { deviceId: query.deviceId } : {}),
      ...(query.kind ? { kind: query.kind } : {}),
      ...(query.status !== 'ALL' ? { status: query.status } : {}),
      limit: query.limit,
    })
    const devices = await devicesOf(db, rows.map((row) => row.deviceId))
    const hidden = await healthHidden(db, context, rows)
    // Asked for one device: a hidden row in the answer would say which device it was.
    const shown = query.deviceId ? rows.filter((row) => !hidden.has(row.id)) : rows
    return { refused: shown.map((row) => ({ ...officeView(row, hidden.has(row.id)), device: hidden.has(row.id) ? null : { id: row.deviceId, name: devices.get(row.deviceId) ?? '' } })) }
  })
}

async function reachable(caller: CommandCaller, refusedId: string, permission: typeof FLOOR_SYNC_VIEW | typeof FLOOR_SYNC_DISCARD) {
  const context = officeOf(caller)
  const row = await caller.withClient((db) => readRefusedOne(db, refusedId))
  if (!row || !can(actorOf(context), permission, { companyId: row.companyId, siteId: row.siteId })) throw new NotFoundError('Refused action not found.')
  return { context, row }
}

export async function refusedOne(caller: CommandCaller, refusedId: string) {
  const { context, row } = await reachable(caller, refusedId, FLOOR_SYNC_VIEW)
  return caller.withClient(async (db) => {
    if ((await healthHidden(db, context, [row])).has(row.id)) {
      return { refused: { ...officeView(row, true), device: null, worker: null, workerHidden: true, discardedById: null, payload: {}, moduleRefusal: row.moduleRefusal } }
    }
    const devices = await devicesOf(db, [row.deviceId])
    const who = await workerGateFor(db, row.siteId)
    const names = await workerNames(db, who.lookup([row.workerId]))
    // Who discarded it: an office user, or on the floor a worker, who stays behind the same gate.
    const discardedByWorker = (await workerNames(db, [row.discardedById])).has(row.discardedById ?? '')
    return {
      refused: {
        ...officeView(row, false),
        device: { id: row.deviceId, name: devices.get(row.deviceId) ?? '' },
        worker: who.person(row.workerId, names),
        workerHidden: who.hidden(row.workerId),
        discardedById: discardedByWorker ? who.id(row.discardedById) : row.discardedById,
        payload: (row.payload ?? {}) as Record<string, unknown>,
        moduleRefusal: row.moduleRefusal,
      },
    }
  })
}

/** The office discards a refused action with a reason (version-guarded); the module's own record of it with it. */
export async function discardRefusedInOffice(caller: CommandCaller, refusedId: string, body: { readonly reason: string; readonly version: number }, idempotencyKey: string | undefined) {
  const { context, row } = await reachable(caller, refusedId, FLOOR_SYNC_DISCARD)
  if (row.status === 'OPEN' && row.version !== body.version) throw new StaleVersionError('FloorRefusedAction', row.id, row.version, body.version)
  const kept = await discardWithModule(caller, row, { discardedById: context.actorId, discardedBy: 'OFFICE', reason: body.reason.trim() }, idempotencyKey)
  return { refused: officeView(kept, (await caller.withClient((db) => healthHidden(db, context, [kept]))).has(kept.id)) }
}
