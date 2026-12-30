import { said, DomainError, ForbiddenError, NotFoundError } from '@nexus/factory-domain/core/errors'
import { isUuid } from '@nexus/factory-domain/core/ids'
import { can } from '@nexus/factory-domain/core/permissions'
import { toUtcIso } from '@nexus/factory-domain/core/time'
import { SHIPPING_PACK } from '@nexus/factory-domain/shipping/permissions'
import { packerHolds } from '@nexus/factory-domain/shipping-packages/rules'
import { PACKAGE_REFUSALS, packageRefusalPath } from '@nexus/factory-domain/shipping-packages/words'
import { command, type CommandCaller } from '../../../core/command'
import { actorOf } from '../../../core/context'
import { ifNothingChanged, NothingChanged } from '../../../core/nothing-changed'
import { serverClock } from '../../../core/time'
import { workerGatesFor } from '../../people/privacy/worker-gate'
import { asTenantSystem } from '../../production/bundles/codes'
import { shippingContextOf } from '../access'
import type { Reader } from './store'

/**
 * One person packs one box: who opened a shipment to pack it has it, and the next one — at the bench or in the office — reads "Pia packs
 * it" before a second paper and a second label are made. It is a warning, never a wall: the next one takes it over with one press, and the
 * history says so. Nobody has it any more once it is packed, given back, or half a day old (somebody went home).
 *
 * The names follow the site's rule: a worker is named only where the site may name its workers, else "somebody else".
 */

export interface PackerRow {
  readonly siteId: string
  readonly packer: { readonly userId: string | null; readonly workerId: string | null; readonly since: Date } | null
}
export interface PackerView {
  readonly name: string | null
  readonly hidden: boolean
  readonly mine: boolean
  readonly since: string
}

/** Who has each of these boxes now, as this reader may read it. */
export async function packersOf<Row extends PackerRow>(db: Reader, rows: readonly Row[], me: { readonly userId: string | null; readonly workerId: string | null }, now: Date): Promise<Map<Row, PackerView>> {
  const held = rows.filter((row) => row.packer !== null && packerHolds(row.packer.since, now))
  if (held.length === 0) return new Map()
  const ids = (key: 'userId' | 'workerId') => [...new Set(held.flatMap((row) => (row.packer![key] ? [row.packer![key]!] : [])))]
  const names = async (key: 'userId' | 'workerId') => {
    const wanted = ids(key)
    if (wanted.length === 0) return new Map<string, string>()
    const people = key === 'userId' ? await db.user.findMany({ where: { id: { in: wanted } }, select: { id: true, displayName: true } }) : await db.worker.findMany({ where: { id: { in: wanted } }, select: { id: true, displayName: true } })
    return new Map(people.map((person) => [person.id, person.displayName]))
  }
  const users = await names('userId')
  const workers = await names('workerId')
  const gates = await workerGatesFor(db, [...new Set(held.map((row) => row.siteId))])
  return new Map(
    held.map((row) => {
      const { userId, workerId, since } = row.packer!
      const mine = (userId !== null && userId === me.userId) || (workerId !== null && workerId === me.workerId)
      const gate = gates.at(row.siteId)
      const name = userId !== null ? (users.get(userId) ?? null) : mine || gate.open ? (workers.get(workerId!) ?? null) : null
      return [row, { name, hidden: userId === null && !mine && !gate.open, mine, since: toUtcIso(since) }]
    }),
  )
}

const SHIPMENT = { id: true, companyId: true, siteId: true, partyId: true, number: true, status: true, packerUserId: true, packerWorkerId: true, packerSince: true } as const

/** The shipment, for who may pack it: the office over its company, site and customer; a tablet or phone at its own site. */
async function doorOf(caller: CommandCaller, shipmentId: string) {
  const context = shippingContextOf(caller)
  const system = context.audience === 'floor' ? asTenantSystem(caller, context) : caller
  const read = (db: Reader) => (isUuid(shipmentId) ? db.shipment.findUnique({ where: { id: shipmentId }, select: SHIPMENT }) : Promise.resolve(null))
  const shipment = await system.withClient(read)
  if (!shipment || (context.audience === 'floor' && shipment.siteId !== context.siteId)) throw new NotFoundError('Shipment not found.')
  if (!can(actorOf(context), SHIPPING_PACK, { companyId: shipment.companyId, siteId: shipment.siteId, ...(context.audience === 'office' ? { partyId: shipment.partyId } : {}) })) {
    if (context.audience === 'floor') throw new ForbiddenError()
    throw new NotFoundError('Shipment not found.')
  }
  const me = context.audience === 'floor' ? { userId: null, workerId: context.actorId } : { userId: 'actorId' in context ? context.actorId : null, workerId: null }
  return { context, system, shipment, me, read }
}

const rowOf = (shipment: { readonly siteId: string; readonly packerUserId: string | null; readonly packerWorkerId: string | null; readonly packerSince: Date | null }): PackerRow => ({
  siteId: shipment.siteId,
  packer: shipment.packerSince === null ? null : { userId: shipment.packerUserId, workerId: shipment.packerWorkerId, since: shipment.packerSince },
})

async function viewOf(system: CommandCaller, shipmentId: string, me: { readonly userId: string | null; readonly workerId: string | null }) {
  return system.withClient(async (db) => {
    const shipment = await db.shipment.findUniqueOrThrow({ where: { id: shipmentId }, select: SHIPMENT })
    const row = rowOf(shipment)
    const packer = shipment.status === 'DRAFT' ? ((await packersOf(db, [row], me, serverClock.now())).get(row) ?? null) : null
    return { shipmentId, packer }
  })
}

/** POST /shipping/packer/:shipmentId/open {takeOver}: I pack it. Somebody else has it: 409 PACKED_BY_OTHER, unless it is taken over. */
export async function openBox(caller: CommandCaller, shipmentId: string, takeOver: boolean, idempotencyKey?: string) {
  const { system, shipment, me } = await doorOf(caller, shipmentId)
  await command(system, { name: 'shipping.openBox', idempotencyKey, input: { shipmentId, takeOver } }, async (tools) => {
    await tools.tx.$executeRaw`SELECT 1 FROM "Shipment" WHERE "id" = ${shipment.id}::uuid FOR UPDATE`
    const now = await tools.tx.shipment.findUniqueOrThrow({ where: { id: shipment.id }, select: SHIPMENT })
    // Packed, or gone: there is nothing to open.
    if (now.status !== 'DRAFT') throw new NothingChanged()
    const row = rowOf(now)
    const has = (await packersOf(tools.tx, [row], me, tools.now)).get(row)
    if (has?.mine) throw new NothingChanged()
    if (has && !takeOver) {
      const message = has.name ? said(`${has.name} packs this box now.`, `Adesso questa scatola la imballa ${has.name}.`) : said(PACKAGE_REFUSALS.PACKED_BY_OTHER.en, PACKAGE_REFUSALS.PACKED_BY_OTHER.it)
      throw new DomainError('conflict', message, [{ path: packageRefusalPath('PACKED_BY_OTHER'), message }])
    }
    await tools.tx.shipment.update({ where: { id: shipment.id }, data: { packerUserId: me.userId, packerWorkerId: me.workerId, packerSince: tools.now }, select: { id: true } })
    tools.audit({
      recordType: 'Shipment',
      recordId: shipment.id,
      companyId: shipment.companyId,
      siteId: shipment.siteId,
      ...(has ? { before: { packerUserId: now.packerUserId, packerWorkerId: now.packerWorkerId } } : {}),
      after: { packerUserId: me.userId, packerWorkerId: me.workerId, ...(has ? { takenOver: true } : {}) },
    })
    changed(tools, shipment)
    return null
  }).catch(ifNothingChanged(() => null))
  return viewOf(system, shipment.id, me)
}

/** POST /shipping/packer/:shipmentId/leave: I do not pack it any more. */
export async function leaveBox(caller: CommandCaller, shipmentId: string, idempotencyKey?: string) {
  const { system, shipment, me } = await doorOf(caller, shipmentId)
  await command(system, { name: 'shipping.leaveBox', idempotencyKey, input: { shipmentId } }, async (tools) => {
    const own = me.userId ? { packerUserId: me.userId } : { packerWorkerId: me.workerId }
    const { count } = await tools.tx.shipment.updateMany({ where: { id: shipment.id, ...own }, data: { packerUserId: null, packerWorkerId: null, packerSince: null } })
    if (count === 0) throw new NothingChanged()
    tools.audit({ recordType: 'Shipment', recordId: shipment.id, companyId: shipment.companyId, siteId: shipment.siteId, before: own, after: { packerUserId: null, packerWorkerId: null } })
    changed(tools, shipment)
    return null
  }).catch(ifNothingChanged(() => null))
  return viewOf(system, shipment.id, me)
}

/** GET /shipping/packer/:shipmentId */
export async function whoPacks(caller: CommandCaller, shipmentId: string) {
  const { system, shipment, me } = await doorOf(caller, shipmentId)
  return viewOf(system, shipment.id, me)
}

function changed(tools: Parameters<Parameters<typeof command>[2]>[0], shipment: { readonly id: string; readonly companyId: string; readonly siteId: string; readonly partyId: string }): void {
  tools.emit({ type: 'shipment.packer_changed', subject: shipment.id, companyId: shipment.companyId, siteId: shipment.siteId, payload: { shipmentId: shipment.id, partyId: shipment.partyId } })
}
