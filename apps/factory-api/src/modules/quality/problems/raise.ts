import { inWords, ConflictError, NotFoundError, ValidationError } from '@nexus/factory-domain/core/errors'
import { QUALITY_NCR_RAISE } from '@nexus/factory-domain/quality/ncr/permissions'
import type { NcrFromType } from '@nexus/factory-domain/quality/ncr/rules'
import type { HoldSubjectType } from '@nexus/factory-domain/quality/holds/rules'
import { command, type CommandCaller } from '../../../core/command'
import { actorOf } from '../../../core/context'
import { reasonWords } from '../../../platform/reasons/service'
import { workOrderWhere } from '../../production/work-orders/scope'
import { placeHoldInCommand } from '../holds/holds'
import { cancelNcr, closeNcrHold, officeOf, raiseNcrInCommand, reachesFor } from '../ncr/ncr'
import { NCR_RECORD } from '../ncr/store'
import { customersOf, NO_CUSTOMER, reachesCustomers } from '../wall'
import { mayAt } from './access'
import { problemFacts } from './read'

/**
 * A problem told in one window: what is wrong, the code of the thing (a basket, a lot, a work order or a garment, scanned or typed), and
 * "stop it until somebody decides". ONE command: the nonconformance (quality/ncr, its own rules and number) and, when it stops, the
 * quality hold of the same goods (quality/holds, its own right and rules), decided in this problem from the start. A problem raised by
 * mistake is taken off again with its stop; a closed one never opens again (the record is sealed): `again` raises a new one that names it.
 */

export const RAISED = 'quality.problemRaised' as const
const STOP_REASON = 'QUALITY_CHECK'

interface Thing {
  readonly type: NcrFromType & HoldSubjectType
  readonly id: string
  readonly siteId: string
}

/** What a code names, among the goods the person may raise a problem on (another customer's are as unknown as a wrong code). */
async function thingOf(caller: CommandCaller, code: string): Promise<Thing | null> {
  const actor = actorOf(officeOf(caller))
  const orders = workOrderWhere(actor, QUALITY_NCR_RAISE)
  const words = code.trim()
  const upper = words.toUpperCase()
  const either = { in: [...new Set([words, upper])] }
  return caller.withClient(async (client) => {
    const basket = await client.bundle.findFirst({ where: { code: either, workOrder: { is: orders } }, select: { id: true, siteId: true } })
    if (basket) return { type: 'Bundle', ...basket }
    const order = await client.workOrder.findFirst({ where: { AND: [orders, { number: either }] }, select: { id: true, siteId: true } })
    if (order) return { type: 'WorkOrder', ...order }
    const serial = await client.garmentSerial.findFirst({ where: { serial: either, workOrderSize: { is: { workOrder: { is: orders } } } }, select: { id: true, siteId: true } })
    if (serial) return { type: 'GarmentSerial', ...serial }
    const lot = await client.lot.findFirst({ where: { code: either }, select: { id: true, siteId: true, companyId: true } })
    if (!lot) return null
    // A lot may be a customer's own (their leather, their lining): the same wall as on the record's own page (ncr/reads.ts ncrPrefill).
    const customers = (await customersOf(client, [{ type: 'Lot', id: lot.id }])).get(`Lot:${lot.id}`) ?? NO_CUSTOMER
    return reachesCustomers(actor, QUALITY_NCR_RAISE, lot, customers) ? { type: 'Lot', id: lot.id, siteId: lot.siteId } : null
  })
}

export interface RaiseProblemBody {
  readonly siteId: string
  readonly title: string
  readonly words?: string | undefined
  readonly code?: string | undefined
  readonly quantity?: number | undefined
  readonly critical: boolean
  readonly stop: boolean
}

/** POST /quality/problems. */
export async function raiseProblem(caller: CommandCaller, body: RaiseProblemBody, key?: string) {
  const context = officeOf(caller)
  const thing = body.code ? await thingOf(caller, body.code) : null
  if (body.code && !thing) throw new ValidationError('Nothing with this code.', [{ path: 'body/code', ...inWords('Nothing with this code: check it, or leave it empty.', 'Niente con questo codice: controllalo, o lascialo vuoto.') }], 'Niente con questo codice.')
  if (body.stop && !thing) throw new ValidationError('Name what to stop.', [{ path: 'body/code', ...inWords('Give the code of what to stop.', 'Scrivi il codice di quello che vuoi fermare.') }], 'Indica che cosa fermare.')
  const { result } = await command(caller, { name: RAISED, idempotencyKey: key, input: body }, async (tools) => {
    const id = await raiseNcrInCommand(
      tools,
      {
        ...(thing ? { from: { recordType: thing.type, recordId: thing.id } } : { siteId: body.siteId }),
        title: body.title,
        ...(body.words ? { description: body.words } : {}),
        ...(body.quantity ? { quantityAffected: String(body.quantity) } : thing ? {} : { quantityAffected: '1' }),
        severity: body.critical ? 'CRITICAL' : 'MAJOR',
      },
      { actorId: context.actorId, may: (permission, row) => mayAt(context, row)(permission), reaches: reachesFor(context) },
    )
    if (body.stop && thing) await stopFor(tools, id, thing, body.title)
    return { problemId: id }
  })
  return result
}

async function stopFor(tools: Parameters<typeof placeHoldInCommand>[0], ncrId: string, thing: Thing, words: string): Promise<void> {
  const reasons = await reasonWords(tools.tx, 'HOLD')
  const reasonCode = reasons.has(STOP_REASON) ? STOP_REASON : [...reasons.keys()][0]
  if (!reasonCode) throw new ConflictError('The list of reasons for a hold is empty: fill it first.', 'L’elenco dei motivi di blocco è vuoto: prima riempilo.')
  const placed = await placeHoldInCommand(tools, { subjectType: thing.type, subjectIds: [thing.id], reasonCode, reasonNote: words.slice(0, 200), sourceType: 'Nonconformance', sourceId: ncrId })
  await tools.tx.qualityHold.update({ where: { id: placed.hold.id }, data: { ncrId, version: { increment: 1 }, updatedAt: tools.now }, select: { id: true } })
  tools.audit({ action: 'quality.decideHoldInNcr', recordType: 'QualityHold', recordId: placed.hold.id, companyId: placed.hold.companyId, siteId: placed.hold.siteId, before: { ncrId: null }, after: { ncrId } })
}

/** The stops this problem itself asked for, let go because it is decided (or was none). A hold somebody placed for another reason stays. */
export async function letGoItsStops(caller: CommandCaller, problemId: string, note: string, key: string | undefined): Promise<void> {
  const holds = await caller.withClient((client) => client.qualityHold.findMany({ where: { ncrId: problemId, status: 'ACTIVE', sourceType: 'Nonconformance', sourceId: problemId }, orderBy: [{ id: 'asc' }], select: { id: true } }))
  for (const hold of holds) {
    const version = (await caller.withClient((client) => client.nonconformance.findUnique({ where: { id: problemId }, select: { version: true } })))!.version
    await closeNcrHold(caller, problemId, hold.id, { version, note }, key ? `${key}:stop:${hold.id}` : undefined)
  }
}

/** POST /quality/problems/:problemId/mistake: it was no problem; its stop is let go and it is cancelled (kept on the record). */
export async function notAProblem(caller: CommandCaller, problemId: string, key?: string) {
  const { problem, standing } = await problemFacts(caller, problemId)
  if (problem.stage !== 'OPEN' && problem.stage !== 'CONTAINED') throw new ConflictError('This problem is decided already.', 'Questo problema è già deciso.')
  if (standing) throw new ConflictError('This problem has an answer: take it back first.', 'Questo problema ha una risposta: prima ritirala.')
  await letGoItsStops(caller, problemId, 'It was no problem.', key)
  const now = await caller.withClient((client) => client.nonconformance.findUnique({ where: { id: problemId }, select: { version: true } }))
  await cancelNcr(caller, problemId, { version: now!.version, reason: 'It was no problem.' }, key ? `${key}:cancel` : undefined)
  return { problemId }
}

/** POST /quality/problems/:problemId/again: a closed problem came back: a new one with the same goods that names the old one. */
export async function openAgain(caller: CommandCaller, problemId: string, key?: string) {
  const context = officeOf(caller)
  const { problem } = await problemFacts(caller, problemId)
  if (problem.stage !== 'CLOSED' && problem.stage !== 'CANCELLED') throw new ConflictError('This problem is still open.', 'Questo problema è ancora aperto.')
  const old = await caller.withClient((client) => client.nonconformance.findUnique({ where: { id: problemId }, select: { sourceType: true, sourceId: true, styleId: true, colourwayId: true, size: true, serial: true, workOrderId: true, itemId: true, lotId: true, supplierId: true, defectCodeId: true, foundAt: true, source: true } }))
  if (!old) throw new NotFoundError('Problem not found.')
  const { result } = await command(caller, { name: 'quality.problemOpenedAgain', idempotencyKey: key, input: { problemId } }, async (tools) => {
    const id = await raiseNcrInCommand(
      tools,
      {
        siteId: problem.siteId,
        title: problem.title,
        description: `Again: ${problem.number}.${problem.description ? ` ${problem.description}` : ''}`.slice(0, 2000),
        quantityAffected: problem.quantity,
        uom: problem.uom as never,
        severity: problem.critical ? 'CRITICAL' : 'MAJOR',
        source: old.source as never,
        foundAt: old.foundAt as never,
        styleId: old.styleId,
        colourwayId: old.colourwayId,
        size: old.size,
        serial: old.serial,
        workOrderId: old.workOrderId,
        itemId: old.itemId,
        lotId: old.lotId,
        supplierId: old.supplierId,
        defectCodeId: old.defectCodeId,
        ...(old.sourceType === 'Bundle' && old.sourceId ? { links: [{ recordType: 'Bundle', recordId: old.sourceId }] } : {}),
      },
      { actorId: context.actorId, may: (permission, row) => mayAt(context, row)(permission), reaches: reachesFor(context) },
    )
    tools.audit({ action: 'quality.problemOpenedAgain', recordType: NCR_RECORD, recordId: problemId, companyId: problem.companyId, siteId: problem.siteId, after: { again: id } })
    return { problemId: id }
  })
  return result
}
