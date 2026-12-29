import { NotFoundError, InvalidStateError } from '@nexus/factory-domain/core/errors'
import { newId } from '@nexus/factory-domain/core/ids'
import { compositionOf } from '@nexus/factory-domain/compliance/labels/rules'
import { inBoth, type CheckResult } from '@nexus/factory-domain/core/overrides'
import { command, type CommandCaller } from '../../../core/command'
import { lackingIn, partsOf } from '../../compliance/labels/preview'
import { passChecks } from '../../../platform/overrides/overrides'
import { namedWorker } from '../calls/station'
import { scanWorkOrderLock } from '../scans/store'
import { asTenantSystem, fibresOfWork, workerOf } from './facts'
import { mayPrint } from './owed'
import { readHeader } from './store'

/**
 * POST /production/serials/work-orders/:workOrderId/without-fibres: "Print without them". A garment label that names no fibres for a textile part
 * waits, because the law asks for them (Reg. (EU) 1007/2011); whoever may print these labels says, with a reason, that they print as they are.
 *
 * One yes for all garments of the work order and for that label (factory-db HoldPass LABEL_FIBRES), kept with who, when and what for (`named`),
 * never changed: a part, a material or a substitute that was not named then asks again. The
 * print itself is the press after it, on a printer or as a PDF alike. Nothing is taken from the label: fibres that somebody fills in later are
 * printed from then on (compliance/labels/preview).
 */
export const LABEL_WITHOUT_FIBRES = 'LABEL_WITHOUT_FIBRES'
const STOP: CheckResult = { code: LABEL_WITHOUT_FIBRES, ...inBoth('The label names no fibres for a textile part: say why it prints without them.', 'L’etichetta non dice le fibre di una parte tessile: di’ perché si stampa senza.'), overridable: true }

export async function printWithoutFibres(caller: CommandCaller, workOrderId: string, body: { readonly reason: string }, idempotencyKey?: string): Promise<{ workOrderId: string; labelTemplateId: string }> {
  const context = workerOf(caller)
  const header = await caller.withClient((db) => readHeader(db, workOrderId))
  if (!header || !mayPrint(context, header)) throw new NotFoundError('Work order not found.')
  const labelTemplateId = header.labelTemplateId
  if (!labelTemplateId) throw new InvalidStateError(`Work order ${header.number} has no garment label yet.`, `L’ordine di lavoro ${header.number} non ha ancora un’etichetta del capo.`)
  const reason = body.reason.trim()
  // What is missing now, in every colour: a yes is for something, and it is kept for what. Something new asks again.
  const reader = context.audience === 'office' ? caller : asTenantSystem(caller)
  const lacks = await reader.withClient(async (db) => {
    const fibres = await fibresOfWork(db, header, true)
    const label = await db.labelTemplate.findUnique({ where: { id: labelTemplateId }, select: { composition: true } })
    return fibres && label ? lackingIn(compositionOf(label.composition).composition, [...fibres.lines.values()]) : []
  })
  if (lacks.length === 0) throw new InvalidStateError('The label names the fibres of every textile part now: print it.', 'Adesso l’etichetta dice le fibre di ogni parte in tessuto: stampala.')
  const { result } = await command(caller, { name: 'production.labelWithoutFibres', idempotencyKey, input: { workOrderId, ...body } }, async (tools) => {
    const { tx, now } = tools
    await scanWorkOrderLock(tx, context.tenantId, header.id)
    await passChecks(tools, [STOP], { reason, codes: [LABEL_WITHOUT_FIBRES] })
    // Two people who say it at once: one yes stands, and both go on (the lock of the database's own guard, factory_hold_pass_check).
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(concat_ws('|', 'factory.hold-pass', ${context.tenantId}::uuid, ${labelTemplateId}::uuid), 0))`
    const said = new Set((await tx.holdPass.findMany({ where: { workOrderId: header.id, kind: 'LABEL_FIBRES', recordId: labelTemplateId }, select: { named: true } })).flatMap((pass) => pass.named ?? []))
    const named = lacks.map((lack) => lack.key).filter((key) => !said.has(key))
    if (named.length > 0) {
      const worker = context.audience === 'floor' ? await namedWorker(tx, header.siteId, context.actorId) : null
      await tx.holdPass.create({
        data: {
          id: newId(),
          companyId: header.companyId,
          siteId: header.siteId,
          workOrderId: header.id,
          bundleId: null,
          kind: 'LABEL_FIBRES',
          recordId: labelTemplateId,
          reason,
          named,
          givenAt: now,
          givenByUserId: context.audience === 'office' ? context.actorId : null,
          givenByWorkerId: worker?.workerId ?? null,
          employeeId: worker?.employeeId ?? null,
          deviceId: context.audience === 'floor' ? context.deviceId : null,
        },
        select: { id: true },
      })
    }
    tools.audit({ recordType: 'WorkOrder', recordId: header.id, companyId: header.companyId, siteId: header.siteId, after: { labelWithoutFibres: { labelTemplateId, parts: partsOf(lacks), materials: lacks.map(({ code, lacks: why, by }) => ({ code, lacks: why, ...(by ? { by } : {}) })), ...(named.length === 0 ? { already: true } : {}) } } })
    return { workOrderId: header.id, labelTemplateId }
  })
  return result
}
