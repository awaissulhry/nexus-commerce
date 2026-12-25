import type { FastifyRequest } from 'fastify'
import { InvalidStateError, NotFoundError } from '@nexus/factory-domain/core/errors'
import { newId } from '@nexus/factory-domain/core/ids'
import { businessDate, toUtcIso } from '@nexus/factory-domain/core/time'
import { formatDate } from '@nexus/factory-domain/documents/format'
import { INVENTORY_TRANSFER } from '@nexus/factory-domain/inventory/permissions'
import { OWN_UNDO_MINUTES } from '@nexus/factory-domain/inventory/stock-now/acts'
import { command } from '../../../core/command'
import { asTenantSystem } from '../../production/bundles/codes'
import { floorOf } from '../../production/cutting/cut'
import { hideOfSite } from '../../production/cutting/photos'
import { keyFor, deliveryRefused } from './delivery'
import { withUndoLeft } from './undo-left'

/**
 * "THIS HIDE HAS A HOLE", said by who has it in the hands (inventory.transfer at its site): written on the hide's own line of defects, which the
 * cutting table shows before a cut and the office on the hide. No point on the map: nobody at the shelf can say one, and a made-up one would
 * send the cutter to the wrong place; the photo shows where. A second press on the same day writes nothing twice. The way back: who said it, a few
 * minutes long, while the line is as they left it.
 */

const COLUMNS = { id: true, code: true, state: true, defects: true, siteId: true } as const
const GONE = ['CONSUMED', 'SCRAPPED', 'RETURNED']

/** POST /inventory/warehouse-phone/hides/:hideId/hole */
export async function sayHole(request: FastifyRequest, hideId: string, idempotencyKey: string | undefined) {
  const context = floorOf(request)
  const found = await hideOfSite(request, hideId, INVENTORY_TRANSFER)
  const company = await request.withClient((db) => db.company.findUnique({ where: { id: found.companyId }, select: { locale: true, timezone: true } }))
  const { result } = await command(request, { name: 'inventory.hideHole', idempotencyKey, input: { hideId: found.id } }, async (tools) => {
    await tools.tx.$queryRaw`SELECT id FROM "Hide" WHERE id = ${found.id}::uuid FOR UPDATE`
    const hide = await tools.tx.hide.findUniqueOrThrow({ where: { id: found.id }, select: COLUMNS })
    if (GONE.includes(hide.state)) throw new InvalidStateError('This hide is cut or gone: nothing is written on it any more.')
    const words = `${company?.locale === 'en' ? 'Hole' : 'Buco'} (${formatDate(businessDate(tools.now, company?.timezone), company?.locale === 'en' ? 'en' : 'it')})`
    const before = hide.defects?.trim() || null
    const after = before?.includes(words) ? before : [before, words].filter(Boolean).join(' · ')
    // Said twice: one hole, and its Undo still knows what stood there before.
    if (after !== before) await tools.tx.hide.update({ where: { id: hide.id }, data: { defects: after, version: { increment: 1 } }, select: { id: true } })
    tools.audit({ action: after === before ? 'inventory.hideHoleAgain' : 'inventory.hideHole', recordType: 'Hide', recordId: hide.id, companyId: found.companyId, siteId: found.siteId, before: { defects: before }, after: { defects: after, workerId: context.actorId } })
    return { hideId: hide.id, code: hide.code, defects: after, undoUntil: toUtcIso(new Date(tools.now.getTime() + OWN_UNDO_MINUTES * 60_000)) }
  })
  return withUndoLeft(result)
}

/** POST /inventory/warehouse-phone/hides/:hideId/hole/back */
export async function holeBack(request: FastifyRequest, hideId: string, idempotencyKey: string | undefined) {
  const context = floorOf(request)
  const found = await hideOfSite(request, hideId, INVENTORY_TRANSFER)
  // The floor does not read the history: the system looks who said it.
  const { result } = await command(asTenantSystem(request, context), { name: 'inventory.hideHoleBack', idempotencyKey: keyFor('hide-hole-back', idempotencyKey ?? newId()), input: { hideId: found.id } }, async (tools) => {
    await tools.tx.$queryRaw`SELECT id FROM "Hide" WHERE id = ${found.id}::uuid FOR UPDATE`
    const [said, hide] = [
      await tools.tx.auditLog.findFirst({ where: { recordType: 'Hide', recordId: found.id, action: { in: ['inventory.hideHole', 'inventory.hideHoleBack'] } }, orderBy: [{ at: 'desc' }, { id: 'desc' }], select: { action: true, at: true, before: true, after: true } }),
      await tools.tx.hide.findUnique({ where: { id: found.id }, select: COLUMNS }),
    ]
    if (!hide) throw new NotFoundError('Hide not found.')
    const after = said?.after as { defects?: string | null; workerId?: string } | null | undefined
    if (!said || said.action !== 'inventory.hideHole' || after?.workerId !== context.actorId) throw deliveryRefused('NOT_YOURS', 'Only who said it takes it back. The office can change it too.')
    if (tools.now.getTime() - said.at.getTime() > OWN_UNDO_MINUTES * 60_000) throw deliveryRefused('TOO_LATE', 'Too late to take it back here. The office can do it.')
    if ((hide.defects ?? null) !== (after?.defects ?? null)) throw deliveryRefused('CHANGED', 'Somebody wrote more on this hide meanwhile: the office changes it.')
    const before = (said.before as { defects?: string | null } | null)?.defects ?? null
    await tools.tx.hide.update({ where: { id: hide.id }, data: { defects: before, version: { increment: 1 } }, select: { id: true } })
    tools.audit({ action: 'inventory.hideHoleBack', recordType: 'Hide', recordId: hide.id, companyId: found.companyId, siteId: found.siteId, before: { defects: hide.defects }, after: { defects: before, workerId: context.actorId } })
    return { hideId: hide.id, code: hide.code, defects: before }
  })
  return result
}
