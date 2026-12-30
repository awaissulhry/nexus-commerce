import { said, ConflictError } from '@nexus/factory-domain/core/errors'
import type { CheckResult } from '@nexus/factory-domain/core/overrides'
import { toUtcIso } from '@nexus/factory-domain/core/time'
import type { GateKind } from '@nexus/factory-domain/planning/milestones/rules'
import { SALES_SAMPLES_DECIDE } from '@nexus/factory-domain/sales/sample-decisions/permissions'
import type { SwatchKind } from '@nexus/factory-domain/sales/sample-decisions/rules'
import type { ApprovalView, ChangeDecisionBody, SwatchView } from '@nexus/factory-domain/sales/sample-decisions/contracts'
import { command, type CommandCaller, type CommandTools } from '../../../core/command'
import { passChecks } from '../../../platform/overrides/overrides'
import { databaseRefusal, officeRound, readRoundRow, type Reader } from '../samples/store'
import { readApproval } from './decisions'
import { officeSwatch, readSwatchRow, requireOn } from './store'
import { swatchOne } from './swatches'

/**
 * owr-s4-ov7b (design/finish-audit-2026-12-03 BLOCKS A53, S2's row handed over by lead d3; the Owner 2026-12-04: "in manufacturing,
 * everything should be able to be overridden") — "Change decision…": a decision the OFFICE recorded goes back with a reason, as
 * B-PR-40's reversal puts an answer back — the round UNDER_REVIEW (the swatch undecided), the decision cleared and nothing else —
 * then the office records the new one (Decide on the sample). Each gate the round passed waits again, before work starts on its
 * order; an order already at work keeps its gate passed (said in the audit). A decision the customer or the brand gave (by link,
 * the portal, or the office deciding for them on their request) keeps its own door: Reverse. sales.samples.decide; the kit records
 * why (SAMPLE_DECISION_CHANGE, the audit's `overridden`); the database lets it through only with that (…_ov7b_sample_change_guards).
 *
 *   POST /sales/samples/rounds/:roundId/change-decision     { version, reason }
 *   POST /sales/samples/swatches/:swatchId/change-decision  { version, reason }
 */

const CHANGE = 'SAMPLE_DECISION_CHANGE'
const changeCheck = (words: string): CheckResult => ({ code: CHANGE, words, overridable: true })

/** Decided by an answer to its approval request (the customer, the brand, or the office for them): that answer's door is Reverse. */
async function decidedByAnswer(db: Reader, approvalRequestId: string | null, decidedAt: Date | null): Promise<boolean> {
  if (approvalRequestId === null || decidedAt === null) return false
  const request = await db.approvalRequest.findUnique({ where: { id: approvalRequestId }, select: { answeredAt: true } })
  return request?.answeredAt?.getTime() === decidedAt.getTime()
}

export async function changeRoundDecision(caller: CommandCaller, roundId: string, body: ChangeDecisionBody, idempotencyKey?: string): Promise<ApprovalView> {
  const { context, round: seen } = await officeRound(caller, roundId)
  requireOn(context, SALES_SAMPLES_DECIDE, { companyId: seen.companyId, partyId: seen.partyId }, 'Your role does not record sample decisions for this company or customer')
  await command(caller, { name: 'sales.samples.changeDecision', idempotencyKey, input: { roundId, ...body }, record: { type: 'SampleRound', id: roundId, expectedVersion: body.version } }, async (tools) => {
    const { tx, now } = tools
    const row = (await readRoundRow(tx, roundId))!
    if (row.stage !== 'DECIDED' || row.decision === null) throw new ConflictError(`Sample round ${row.number} is not decided: record its decision (Decide on the sample).`, `Il campione ${row.number} non è ancora deciso: registra la decisione (Decidi sul campione).`)
    if (row.decidedVia !== 'OFFICE' || (await decidedByAnswer(tx, row.approvalRequestId, row.decidedAt))) throw new ConflictError(`Sample round ${row.number} was decided by its answer: put the answer back with Reverse.`, `Il campione ${row.number} è stato deciso dalla sua risposta: per tornare indietro usa Annulla la risposta.`)
    await passChecks(tools, [changeCheck(said(`Sample round ${row.number} is decided: its decision goes back for a new one, kept in the history with your reason.`, `Il giro di campioni ${row.number} è già deciso: la decisione torna indietro per una nuova, e resta nella cronologia con il tuo motivo.`))], { reason: body.reason, codes: [CHANGE] })
    await tx.sampleRound.update({ where: { id: roundId }, data: { stage: 'UNDER_REVIEW', decision: null, decisionComments: null, decidedAt: null, decidedVia: null, decidedById: null, updatedAt: now }, select: { id: true } })
    const gates = await gatesWaitAgain(tools, context.tenantId, roundId)
    tools.audit({
      action: 'sales.samples.changeDecision',
      recordType: 'SampleRound',
      recordId: roundId,
      companyId: row.companyId,
      before: { stage: 'DECIDED', decision: row.decision, decisionComments: row.decisionComments, decidedAt: row.decidedAt ? toUtcIso(row.decidedAt) : null, decidedById: row.decidedById },
      after: { stage: 'UNDER_REVIEW', decision: null, ...gates },
    })
    tools.emit({ type: 'sample_round.changed', subject: roundId, companyId: row.companyId, payload: { sampleRoundId: roundId, number: row.number, styleId: row.styleId, stage: 'UNDER_REVIEW', previousStage: 'DECIDED', change: 'MOVED', workOrderId: null } })
    return null
  }).catch(databaseRefusal)
  return readApproval(caller, roundId)
}

/** Each gate the round passed waits again (B-PR-40's way); an order already at work keeps its gate passed. */
async function gatesWaitAgain(tools: CommandTools, tenantId: string, roundId: string): Promise<{ gatesWaiting: string[]; gatesKept: string[] }> {
  const gates = await tools.tx.orderGate.findMany({
    where: { sampleRoundId: roundId, passedAt: { not: null } },
    select: { id: true, companyId: true, salesOrderId: true, partyId: true, kind: true, overriddenAt: true, salesOrder: { select: { number: true } } },
    orderBy: { id: 'asc' },
  })
  const gatesWaiting: string[] = []
  const gatesKept: string[] = []
  for (const gate of gates) {
    const [work] = await tools.tx.$queryRaw<{ started: boolean }[]>`SELECT "factory_sales_order_work_started"(${tenantId}::uuid, ${gate.salesOrderId}::uuid) AS started`
    if (work?.started) {
      gatesKept.push(gate.id)
      continue
    }
    await tools.tx.orderGate.update({ where: { id: gate.id }, data: { passedAt: null, passedById: null, version: { increment: 1 }, updatedAt: tools.now }, select: { id: true } })
    tools.audit({ action: 'planning.gates.changeDecision', recordType: 'OrderGate', recordId: gate.id, companyId: gate.companyId, before: { passed: true }, after: { passed: false, sampleRoundId: roundId } })
    tools.emit({
      type: 'order_gate.changed',
      subject: gate.id,
      companyId: gate.companyId,
      payload: { gateId: gate.id, salesOrderId: gate.salesOrderId, number: gate.salesOrder.number, partyId: gate.partyId, kind: gate.kind as GateKind, change: 'EDITED', via: null, passed: false, startedBefore: gate.overriddenAt !== null },
    })
    gatesWaiting.push(gate.id)
  }
  return { gatesWaiting, gatesKept }
}

export async function changeSwatchDecision(caller: CommandCaller, swatchId: string, body: ChangeDecisionBody, idempotencyKey?: string): Promise<SwatchView> {
  const { context, scope } = await officeSwatch(caller, swatchId)
  requireOn(context, SALES_SAMPLES_DECIDE, scope, 'Your role does not record swatch decisions for this company or customer')
  await command(caller, { name: 'sales.samples.swatchChangeDecision', idempotencyKey, input: { swatchId, ...body }, record: { type: 'SampleSwatch', id: swatchId, expectedVersion: body.version } }, async (tools) => {
    const { tx, now } = tools
    const row = (await readSwatchRow(tx, swatchId))!
    if (row.decision === null) throw new ConflictError('The swatch is not decided: record its decision.', 'Il campione di materiale non è ancora deciso: registra la decisione.')
    if (row.decidedVia !== 'OFFICE' || (await decidedByAnswer(tx, row.approvalRequestId, row.decidedAt))) throw new ConflictError('The swatch was decided by its answer: put the answer back with Reverse.', 'Il campione di materiale è stato deciso dalla sua risposta: per tornare indietro usa Annulla la risposta.')
    await passChecks(tools, [changeCheck(said('The swatch is decided: its decision goes back for a new one, kept in the history with your reason.', 'Il campione di materiale è già deciso: la decisione torna indietro per una nuova, e resta nella cronologia con il tuo motivo.'))], { reason: body.reason, codes: [CHANGE] })
    await tx.sampleSwatch.update({ where: { id: swatchId }, data: { decision: null, decisionComments: null, decidedAt: null, decidedVia: null, decidedById: null, updatedAt: now }, select: { id: true } })
    tools.audit({
      action: 'sales.samples.swatchChangeDecision',
      recordType: 'SampleSwatch',
      recordId: swatchId,
      companyId: scope.companyId,
      before: { decision: row.decision, decisionComments: row.decisionComments, decidedAt: row.decidedAt ? toUtcIso(row.decidedAt) : null, decidedById: row.decidedById },
      after: { decision: null },
    })
    tools.emit({
      type: 'sample_swatch.changed',
      subject: swatchId,
      companyId: scope.companyId,
      payload: { sampleSwatchId: swatchId, styleId: row.styleId, roundId: row.roundId, partyId: row.partyId, kind: row.kind as SwatchKind, change: 'UPDATED', decision: null, via: null },
    })
    return null
  }).catch(databaseRefusal)
  return swatchOne(caller, swatchId)
}
