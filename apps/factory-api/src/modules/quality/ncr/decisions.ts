import type { Uom } from '@nexus/factory-db'
import { inWords, ConflictError, ForbiddenError, InvalidStateError, NotFoundError, ValidationError, type BothWords, type Issue } from '@nexus/factory-domain/core/errors'
import { isUuid, newId } from '@nexus/factory-domain/core/ids'
import { PRODUCTION_REWORK } from '@nexus/factory-domain/production/rework/permissions'
import { PURCHASING_CLAIMS_MANAGE } from '@nexus/factory-domain/purchasing/claims/permissions'
import { approvalNeeded, outcomeWords, type DefectClass, type DispositionFollowUp, type DispositionMove, type DispositionOutcome } from '@nexus/factory-domain/quality/defects/rules'
import type { DecisionChange } from '@nexus/factory-domain/quality/ncr/changes'
import { QUALITY_NCR_APPROVE, QUALITY_NCR_MANAGE } from '@nexus/factory-domain/quality/ncr/permissions'
import { approveProblem, carryOutProblem, decisionEditorRefusal, decisionProblems, FOLLOW_UP_TYPES, MOVE_PERMISSIONS, NCR_LIMITS, problemEditable, stageWords, valueOf, type NcrStage } from '@nexus/factory-domain/quality/ncr/rules'
import { Dec, ZERO } from '@nexus/factory-domain/tax/decimal'
import { command, StaleVersionError, type CommandCaller, type CommandTools } from '../../../core/command'
import { markSaidAlone } from '../../../platform/approvals/alone'
import { moveRework, openRework } from '../../production/rework/rework'
import { readReworkReasons } from '../../production/rework/store'
import { createClaimInCommand, resolveClaim } from '../../purchasing/claims/claims'
import { lotCostOf } from '../../purchasing/claims/store'
import { postDispositionInCommand, type DispositionStockLine } from '../defects/stock'
import { answerOf, assertOpen, contextOf, lockNcrRow, may, refuse, visibleNcr } from './ncr'
import { approvesAlone, CODE_COLUMNS, DECISION_COLUMNS, readDecisions, type CodeRow, type DecisionRow, type NcrRow } from './store'
import { withUnit } from '@nexus/factory-domain/product/units/words'

/**
 * The decisions of an NCR by quantity (B-W2a-47; QHS-083, QHS-005, QHS-091; design ncr-disp: "Rows per decision: Use
 * as is · Rework · Repair · Regrade (second quality) · Return to supplier · Scrap - quantity, approval needed (by value or
 * severity rule), approver, stock move state, follow-up"; "'Use as is' on a major or any critical defect is refused";
 * "'Create rework order' (QHS-091) opens a prefilled work order; re-inspection required before release"). Each write is
 * one command: the NCR's row locked and its version bumped first (the decision trigger locks it too: two decisions of
 * one NCR take turns), then the decision at the version the caller read.
 *
 *   add / change / remove  (quality.ncr.manage) while the NCR is OPEN or CONTAINED and the decision is neither approved
 *            nor carried out: never more than is left to decide; "use as is" only on a MINOR NCR; whether it needs
 *            another person's approval by the code's rule (factory-domain approvalNeeded: the NCR's class, or the value
 *            of the goods = the lot's cost × the quantity when the NCR is in the material's base unit; unknown asks).
 *   approve  (quality.ncr.approve) once, while OPEN or CONTAINED, never by who decided it nor by who changed it since
 *            (four eyes; 409 refusal/EDITED_DECISION).
 *   carry out (quality.ncr.manage, and the right of what it makes) once approved when it must be, until the NCR is
 *            closed: the code's stock move through defects/stock.ts postDispositionInCommand (inventory.scrap |
 *            transfer | adjust | issue; the moves in the NCR's unit add up to the decision), and its follow-up record —
 *            a rework order or repair named (made from Production or the return), a supplier claim named or opened now
 *            (purchasing.claims.manage: DRAFT, the NCR named in its note). The follow-up is linked to the NCR.
 *   rework   "Create rework order" (QHS-091): production/rework openRework for the NCR's work order (its own command,
 *            production.rework; the record behind it this NCR), then the decision carried out with it.
 */

const scopeOf = (row: Pick<NcrRow, 'companyId' | 'siteId'>) => ({ companyId: row.companyId, siteId: row.siteId })

function assertDeciding(row: Pick<NcrRow, 'stage'>): void {
  assertOpen(row)
  if (!problemEditable(row.stage as NcrStage)) throw new InvalidStateError(`The NCR is ${stageWords(row.stage as NcrStage)}: decisions are added and changed while it is open or contained.`, 'Le decisioni si aggiungono e si cambiano finché la NC è aperta o contenuta.')
}

async function codeOf(tools: Pick<CommandTools, 'tx'>, id: string, path = 'dispositionCodeId'): Promise<CodeRow> {
  const code = isUuid(id) ? await tools.tx.dispositionCode.findUnique({ where: { id }, select: CODE_COLUMNS }) : null
  if (!code) refuse([{ path, ...inWords('Not a disposition code.', 'Non è una destinazione.') }], 'The disposition code is not found.', 'La destinazione non si trova.')
  return code!
}

/** The goods' value for an approval rule: the lot's cost × the quantity (minor units), when the NCR is in the lot's base unit. */
async function valueFor(tools: Pick<CommandTools, 'tx'>, ncr: NcrRow, quantity: string): Promise<number | null> {
  if (!ncr.lotId || !ncr.itemId) return null
  const item = await tools.tx.item.findUnique({ where: { id: ncr.itemId }, select: { baseUom: true } })
  if (!item || item.baseUom !== ncr.uom) return null
  const cost = await lotCostOf(tools.tx, ncr.siteId, ncr.lotId)
  const company = await tools.tx.company.findUnique({ where: { id: ncr.companyId }, select: { currency: true } })
  if (!cost || !company || cost.currency !== company.currency) return null
  return valueOf(quantity, cost.unitCost)
}

async function approvalFor(tools: Pick<CommandTools, 'tx'>, ncr: NcrRow, codeId: string, quantity: string): Promise<boolean> {
  const rule = await tools.tx.dispositionCode.findUnique({ where: { id: codeId }, select: { approvalSeverity: true, approvalAmount: true } })
  if (!rule) return false
  const value = rule.approvalAmount === null ? null : await valueFor(tools, ncr, quantity)
  return approvalNeeded({ approvalSeverity: rule.approvalSeverity as DefectClass | null, approvalAmount: rule.approvalAmount }, { severity: ncr.severity as DefectClass, value }).needed
}

function emit(tools: CommandTools, ncr: NcrRow, decision: Pick<DecisionRow, 'id' | 'seq' | 'quantity' | 'approvalRequired' | 'followUpType' | 'followUpId'>, code: Pick<CodeRow, 'code'>, change: DecisionChange, stockMoveIds: readonly string[] = []): void {
  tools.emit({
    type: 'ncr.decision_changed',
    subject: ncr.id,
    ...scopeOf(ncr),
    payload: { ncrId: ncr.id, number: ncr.number, decisionId: decision.id, seq: decision.seq, dispositionCode: code.code, change, quantity: decision.quantity.toString(), approvalRequired: decision.approvalRequired, stockMoveIds: [...stockMoveIds], followUpType: decision.followUpType, followUpId: decision.followUpId },
  })
}

const leftOf = (ncr: NcrRow, decisions: readonly DecisionRow[], except?: string) => new Dec(ncr.quantityAffected.toString()).minus(decisions.filter((decision) => decision.id !== except).reduce((sum, decision) => sum.plus(decision.quantity.toString()), ZERO))

/** The decision of this NCR at the version the caller read (inside the command, after the NCR's lock). */
async function decisionAt(tools: CommandTools, ncrId: string, decisionId: string, expectedVersion: number): Promise<DecisionRow> {
  const decision = isUuid(decisionId) ? await tools.tx.ncrDispositionLine.findUnique({ where: { id: decisionId }, select: DECISION_COLUMNS }) : null
  if (!decision || decision.ncrId !== ncrId) throw new NotFoundError('Decision not found.')
  if (decision.version !== expectedVersion) throw new StaleVersionError('NcrDispositionLine', decisionId, decision.version, expectedVersion)
  return decision
}

/** A refusal in words with its code (`refusal/<CODE>`), answered 409. */
/** `carryOutProblem` in Italian. */
const carryOutIt = (decision: { readonly doneAt: Date | null; readonly approvalRequired: boolean; readonly approvedAt: Date | null }): string =>
  decision.doneAt !== null ? 'Questa decisione è già eseguita.' : decision.approvalRequired && decision.approvedAt === null ? 'Questa decisione aspetta ancora l’approvazione di un’altra persona.' : 'Questa NC è chiusa o annullata: le sue decisioni non cambiano più.'

class DecisionRefusedError extends ConflictError {
  override name = 'DecisionRefusedError'
  override readonly issues: readonly Issue[]
  constructor(refusal: { readonly code: string; readonly message: string; readonly words?: BothWords }) {
    super(refusal.message)
    this.issues = [{ path: `refusal/${refusal.code}`, message: refusal.message, ...(refusal.words && { words: refusal.words }) }]
  }
}

/** Who changed the decision since it was made (its quality.editNcrDecision audit rows): the people who may not approve it. */
async function editorsOf(tools: Pick<CommandTools, 'tx'>, decisionId: string): Promise<string[]> {
  const rows = await tools.tx.auditLog.findMany({ where: { recordType: 'NcrDispositionLine', recordId: decisionId, action: 'quality.editNcrDecision' }, select: { actorId: true }, distinct: ['actorId'] })
  return rows.map((row) => row.actorId)
}

// ---- add, change, remove -------------------------------------------------------------------------------------------------

/** POST /quality/ncr/:ncrId/decisions: a quantity and its disposition. */
export async function addDecision(caller: CommandCaller, ncrId: string, body: { readonly version: number; readonly dispositionCodeId: string; readonly quantity: string; readonly note?: string | null | undefined }, idempotencyKey?: string, options: { /** The yes of a second person, also where the code's own rule asks none (../problems). */ readonly secondPerson?: boolean } = {}) {
  const { context, row } = await visibleNcr(caller, ncrId, QUALITY_NCR_MANAGE)
  assertDeciding(row)
  const { result } = await command(caller, { name: 'quality.addNcrDecision', idempotencyKey, input: { ncrId, ...body, ...(options.secondPerson ? { secondPerson: true } : {}) } }, async (tools) => {
    const { tx, now } = tools
    const ncr = await lockNcrRow(tools, ncrId, body.version)
    assertDeciding(ncr)
    const code = await codeOf(tools, body.dispositionCodeId)
    if (!code.active) refuse([{ path: 'dispositionCodeId', ...inWords(`${code.code} is inactive: pick an active disposition.`, `${code.code} non è attiva: scegli una destinazione attiva.`) }], 'The disposition is inactive.', 'La destinazione non è attiva.')
    const decisions = await readDecisions(tx, [ncrId])
    if (decisions.length >= NCR_LIMITS.decisions) throw new ConflictError(`An NCR has at most ${NCR_LIMITS.decisions} decisions.`, `Una NC ha al massimo ${NCR_LIMITS.decisions} decisioni.`)
    const problems = decisionProblems({ quantity: body.quantity, left: leftOf(ncr, decisions), uom: ncr.uom, outcome: code.outcome as DispositionOutcome, severity: ncr.severity as DefectClass, note: body.note })
    if (problems.length > 0) refuse(problems, 'The decision is not valid.', 'La decisione non è valida.')
    const approvalRequired = options.secondPerson === true || (await approvalFor(tools, ncr, code.id, body.quantity))
    const id = newId()
    const created = await tx.ncrDispositionLine.create({
      data: { id, siteId: ncr.siteId, ncrId, seq: Math.max(0, ...decisions.map((decision) => decision.seq)) + 1, dispositionCodeId: code.id, quantity: body.quantity, note: body.note?.trim() || null, decidedAt: now, decidedById: context.actorId, approvalRequired, createdAt: now, updatedAt: now, createdById: context.actorId },
      select: DECISION_COLUMNS,
    })
    tools.audit({ action: 'quality.addNcrDecision', recordType: 'NcrDispositionLine', recordId: id, ...scopeOf(ncr), after: { ncrId, seq: created.seq, code: code.code, quantity: body.quantity, approvalRequired } })
    emit(tools, ncr, created, code, 'ADDED')
    return answerOf(tools, ncrId)
  })
  return result
}

/** PATCH /quality/ncr/:ncrId/decisions/:decisionId: its code, quantity or note, before it is approved or carried out. */
export async function editDecision(caller: CommandCaller, ncrId: string, decisionId: string, body: { readonly version: number; readonly dispositionCodeId?: string | undefined; readonly quantity?: string | undefined; readonly note?: string | null | undefined }, idempotencyKey?: string) {
  const { row } = await visibleNcr(caller, ncrId, QUALITY_NCR_MANAGE)
  assertDeciding(row)
  const { result } = await command(caller, { name: 'quality.editNcrDecision', idempotencyKey, input: { ncrId, decisionId, ...body } }, async (tools) => {
    const { tx, now } = tools
    const ncr = await lockNcrRow(tools, ncrId)
    assertDeciding(ncr)
    const decision = await decisionAt(tools, ncrId, decisionId, body.version)
    if (decision.approvedAt || decision.doneAt) throw new InvalidStateError(`This decision is ${decision.doneAt ? 'carried out' : 'approved'}: what it decides no longer changes (remove it while it is neither, or decide the rest).`, `Questa decisione è ${decision.doneAt ? 'eseguita' : 'approvata'}: quello che decide non cambia più (decidi il resto con un’altra).`)
    const code = await codeOf(tools, body.dispositionCodeId ?? decision.dispositionCodeId)
    if (body.dispositionCodeId && body.dispositionCodeId !== decision.dispositionCodeId && !code.active) refuse([{ path: 'dispositionCodeId', ...inWords(`${code.code} is inactive: pick an active disposition.`, `${code.code} non è attiva: scegli una destinazione attiva.`) }], 'The disposition is inactive.', 'La destinazione non è attiva.')
    const quantity = body.quantity ?? decision.quantity.toString()
    const problems = decisionProblems({ quantity, left: leftOf(ncr, await readDecisions(tx, [ncrId]), decisionId), uom: ncr.uom, outcome: code.outcome as DispositionOutcome, severity: ncr.severity as DefectClass, note: body.note })
    if (problems.length > 0) refuse(problems, 'The decision is not valid.', 'La decisione non è valida.')
    // An answer that asked a second person keeps asking one, also where the code's own rule asks none (../problems).
    const asked = decision.approvalRequired && !(await approvalFor(tools, ncr, decision.dispositionCodeId, decision.quantity.toString()))
    const approvalRequired = asked || (await approvalFor(tools, ncr, code.id, quantity))
    const after = await tx.ncrDispositionLine.update({
      where: { id: decisionId },
      data: { dispositionCodeId: code.id, quantity, ...(body.note !== undefined ? { note: body.note?.trim() || null } : {}), approvalRequired, version: { increment: 1 }, updatedAt: now },
      select: DECISION_COLUMNS,
    })
    tools.audit({ action: 'quality.editNcrDecision', recordType: 'NcrDispositionLine', recordId: decisionId, ...scopeOf(ncr), before: { dispositionCodeId: decision.dispositionCodeId, quantity: decision.quantity.toString(), note: decision.note, approvalRequired: decision.approvalRequired }, after: { dispositionCodeId: after.dispositionCodeId, quantity, note: after.note, approvalRequired } })
    emit(tools, ncr, after, code, 'CHANGED')
    return answerOf(tools, ncrId)
  })
  return result
}

/** DELETE /quality/ncr/:ncrId/decisions/:decisionId?version=: while the NCR is open or contained and it is not carried out. */
export async function removeDecision(caller: CommandCaller, ncrId: string, decisionId: string, query: { readonly version: number }, idempotencyKey?: string) {
  const { row } = await visibleNcr(caller, ncrId, QUALITY_NCR_MANAGE)
  assertDeciding(row)
  const { result } = await command(caller, { name: 'quality.removeNcrDecision', idempotencyKey, input: { ncrId, decisionId, ...query } }, async (tools) => {
    const { tx } = tools
    const ncr = await lockNcrRow(tools, ncrId)
    assertDeciding(ncr)
    const decision = await decisionAt(tools, ncrId, decisionId, query.version)
    if (decision.doneAt) throw new InvalidStateError('This decision is carried out: it is kept.', 'Questa decisione è eseguita: resta.')
    const code = await codeOf(tools, decision.dispositionCodeId)
    await tx.ncrDispositionLine.delete({ where: { id: decisionId }, select: { id: true } })
    tools.audit({ action: 'quality.removeNcrDecision', recordType: 'NcrDispositionLine', recordId: decisionId, ...scopeOf(ncr), before: { seq: decision.seq, code: code.code, quantity: decision.quantity.toString(), approvedAt: decision.approvedAt } })
    emit(tools, ncr, decision, code, 'REMOVED')
    return answerOf(tools, ncrId)
  })
  return result
}

// ---- approve ------------------------------------------------------------------------------------------------------------

/** POST /quality/ncr/:ncrId/decisions/:decisionId/approve: the second person (never who decided it). */
export async function approveDecision(caller: CommandCaller, ncrId: string, decisionId: string, body: { readonly version: number; readonly note?: string | null | undefined }, idempotencyKey?: string) {
  const { context, row } = await visibleNcr(caller, ncrId, QUALITY_NCR_APPROVE)
  assertOpen(row)
  const { result } = await command(caller, { name: 'quality.approveNcrDecision', idempotencyKey, input: { ncrId, decisionId, ...body } }, async (tools) => {
    const { tx, now } = tools
    const ncr = await lockNcrRow(tools, ncrId)
    const decision = await decisionAt(tools, ncrId, decisionId, body.version)
    const editors = await editorsOf(tools, decisionId)
    const alone = (decision.decidedById === context.actorId || editors.includes(context.actorId)) && (await approvesAlone(tx, ncr, context.actorId))
    const problem = approveProblem({ stage: ncr.stage as NcrStage, approvalRequired: decision.approvalRequired, approved: decision.approvedAt !== null, done: decision.doneAt !== null, decidedById: decision.decidedById, approverId: context.actorId, alone })
    if (problem) throw new ConflictError(problem, !decision.approvalRequired ? 'Questa decisione non ha bisogno di un’approvazione.' : decision.approvedAt !== null ? 'Questa decisione è già approvata.' : decision.decidedById === context.actorId ? 'Hai deciso tu: la approva un’altra persona.' : 'Le decisioni si approvano finché la NC è aperta o contenuta.')
    const edited = alone ? null : decisionEditorRefusal({ seq: decision.seq, editorIds: editors, approverId: context.actorId })
    if (edited) throw new DecisionRefusedError(edited)
    if (alone) await markSaidAlone(tx, ncr.companyId, context.actorId)
    const code = await codeOf(tools, decision.dispositionCodeId)
    const after = await tx.ncrDispositionLine.update({ where: { id: decisionId }, data: { approvedAt: now, approvedById: context.actorId, version: { increment: 1 }, updatedAt: now }, select: DECISION_COLUMNS })
    tools.audit({ action: 'quality.approveNcrDecision', recordType: 'NcrDispositionLine', recordId: decisionId, ...scopeOf(ncr), before: { approvedAt: null }, after: { approvedAt: now, approvedById: context.actorId, ...(alone ? { alone: true } : {}) }, ...(body.note?.trim() ? { reason: body.note.trim() } : {}) })
    emit(tools, ncr, after, code, 'APPROVED')
    return answerOf(tools, ncrId)
  })
  return result
}

// ---- carry out ----------------------------------------------------------------------------------------------------------

export interface CarryOutBody {
  readonly version: number
  readonly note?: string | null | undefined
  readonly stock?: { readonly lines: readonly DispositionStockLine[]; readonly toLocationId?: string | null | undefined; readonly workOrderId?: string | null | undefined } | undefined
  readonly followUp?: { readonly type: 'ReworkOrder' | 'RepairOrder' | 'SupplierClaim'; readonly id: string } | undefined
  readonly claim?: { readonly kind: 'RETURN' | 'CLAIM'; readonly reasonCode: string; readonly reasonNote?: string | null | undefined; readonly remedy?: 'CREDIT' | 'REPLACEMENT' | null | undefined; readonly hideIds?: readonly string[] | undefined } | undefined
}

/** The follow-up record named: of the NCR's site (company), live, and for a rework the NCR is the record behind it. */
async function namedFollowUp(tools: CommandTools, ncr: NcrRow, decision: DecisionRow, followUp: NonNullable<CarryOutBody['followUp']>): Promise<{ type: string; id: string; moveIds: string[] }> {
  const { tx } = tools
  const at = 'followUp/id'
  if (followUp.type === 'ReworkOrder') {
    const rework = isUuid(followUp.id) ? await tx.reworkOrder.findUnique({ where: { id: followUp.id }, select: { id: true, siteId: true, status: true, quantity: true, recordType: true, recordId: true } }) : null
    if (!rework || rework.siteId !== ncr.siteId) refuse([{ path: at, ...inWords("Not a rework order of the NCR's site.", 'Non è un ordine di rilavorazione dello stabilimento della NC.') }], 'The rework order is not found.', 'L’ordine di rilavorazione non si trova.')
    if (rework!.status === 'CANCELLED') refuse([{ path: at, ...inWords('This rework order is cancelled.', 'Questo ordine di rilavorazione è annullato.') }], 'The rework order is cancelled.', 'L’ordine di rilavorazione è annullato.')
    if (rework!.recordType !== 'Nonconformance' || rework!.recordId !== ncr.id) refuse([{ path: at, ...inWords(`This rework order was not opened for ${ncr.number}: open it from the NCR (Create rework order).`, `Questo ordine di rilavorazione non è nato da ${ncr.number}: aprilo dalla NC (Crea ordine di rilavorazione).`) }], 'Another rework order.', 'Un altro ordine di rilavorazione.')
    if (new Dec(rework!.quantity).gt(decision.quantity.toString())) refuse([{ path: at, ...inWords(`The rework sends back ${rework!.quantity}; the decision is ${withUnit(decision.quantity.toString(), ncr.uom, 'en')}.`, `La rilavorazione rimanda ${rework!.quantity}; la decisione è di ${withUnit(decision.quantity.toString(), ncr.uom, 'it')}.`) }], 'The rework is larger than the decision.', 'La rilavorazione è più grande della decisione.')
  } else if (followUp.type === 'RepairOrder') {
    const repair = isUuid(followUp.id) ? await tx.repairOrder.findUnique({ where: { id: followUp.id }, select: { companyId: true, stage: true } }) : null
    if (!repair || repair.companyId !== ncr.companyId) refuse([{ path: at, ...inWords("Not a repair of the NCR's company.", 'Non è una riparazione della società della NC.') }], 'The repair is not found.', 'La riparazione non si trova.')
    if (repair!.stage === 'CANCELLED') refuse([{ path: at, ...inWords('This repair is cancelled.', 'Questa riparazione è annullata.') }], 'The repair is cancelled.', 'La riparazione è annullata.')
  }
  let moveIds: string[] = []
  if (followUp.type === 'SupplierClaim') {
    const claim = isUuid(followUp.id) ? await tx.supplierClaim.findUnique({ where: { id: followUp.id }, select: { companyId: true, siteId: true, partyId: true, status: true, lines: { select: { moveId: true }, orderBy: { seq: 'asc' } } } }) : null
    if (!claim || claim.siteId !== ncr.siteId) refuse([{ path: at, ...inWords("Not a supplier claim of the NCR's site.", 'Non è una contestazione a un fornitore dello stabilimento della NC.') }], 'The claim is not found.', 'La contestazione non si trova.')
    if (ncr.supplierId && claim!.partyId !== ncr.supplierId) refuse([{ path: at, ...inWords("The claim is to another supplier than the NCR's.", 'La contestazione è a un fornitore diverso da quello della NC.') }], 'Another supplier.', 'Un altro fornitore.')
    if (claim!.status === 'CANCELLED') refuse([{ path: at, ...inWords('This claim is cancelled.', 'Questa contestazione è annullata.') }], 'The claim is cancelled.', 'La contestazione è annullata.')
    moveIds = claim!.lines.flatMap((line) => (line.moveId ? [line.moveId] : []))
  }
  const used = await tx.ncrDispositionLine.findFirst({ where: { followUpType: followUp.type, followUpId: followUp.id, id: { not: decision.id } }, select: { ncrId: true, seq: true } })
  if (used) refuse([{ path: at, ...inWords(used.ncrId === ncr.id ? `Decision ${used.seq} of this NCR is carried out with it already.` : 'Another NCR is carried out with it already.', used.ncrId === ncr.id ? `Con questo documento è già eseguita la decisione ${used.seq} di questa NC.` : 'Con questo documento è già eseguita un’altra NC.') }], 'The record is used already.', 'Il documento è già usato.')
  return { type: followUp.type, id: followUp.id, moveIds }
}

/** POST /quality/ncr/:ncrId/decisions/:decisionId/carry-out: the code's stock move and its follow-up record. */
export async function carryOut(caller: CommandCaller, ncrId: string, decisionId: string, body: CarryOutBody, idempotencyKey?: string) {
  const { context, row } = await visibleNcr(caller, ncrId, QUALITY_NCR_MANAGE)
  assertOpen(row)
  const { result } = await command(caller, { name: 'quality.carryOutNcrDecision', idempotencyKey, input: { ncrId, decisionId, ...body } }, async (tools) => {
    const { tx, now } = tools
    const ncr = await lockNcrRow(tools, ncrId)
    const decision = await decisionAt(tools, ncrId, decisionId, body.version)
    const problem = carryOutProblem({ stage: ncr.stage as NcrStage, approvalRequired: decision.approvalRequired, approved: decision.approvedAt !== null, done: decision.doneAt !== null })
    if (problem) throw new ConflictError(problem, carryOutIt(decision))
    const code = await codeOf(tools, decision.dispositionCodeId)
    const move = code.stockMoveReason as DispositionMove | null
    const followUpKind = code.followUp as DispositionFollowUp | null
    const words = outcomeWords(code.outcome as DispositionOutcome)

    // The follow-up first (a claim's goods that went back give an ADJUSTMENT move).
    let followUp: { type: string; id: string; moveIds: string[] } | null = null
    if (followUpKind === null && (body.followUp || body.claim)) refuse([{ path: 'followUp', ...inWords(`${code.code} opens no other record.`, `${code.code} non apre altri documenti.`) }], `${words} opens no other record.`)
    if (followUpKind !== null) {
      const type = FOLLOW_UP_TYPES[followUpKind]
      if (body.followUp && body.claim) refuse([{ path: 'claim', ...inWords('Name the claim or open one, not both.', 'Indica la contestazione o aprine una, non tutte e due.') }], 'Name the claim or open one.', 'Indica la contestazione o aprine una.')
      if (body.followUp) {
        if (body.followUp.type !== type) refuse([{ path: 'followUp/type', ...inWords(`${code.code} is carried out with a ${type.replace(/([a-z])([A-Z])/g, '$1 $2').toLowerCase()}.`, `${code.code} si esegue con un altro tipo di documento.`) }], 'Another kind of record.', 'Un altro tipo di documento.')
        followUp = await namedFollowUp(tools, ncr, decision, body.followUp)
      } else if (body.claim && followUpKind === 'SUPPLIER_CLAIM') {
        if (!may(contextOf(tools), PURCHASING_CLAIMS_MANAGE, ncr)) throw new ForbiddenError("Opening the supplier claim needs the right to keep supplier claims at the NCR's site.", 'Per aprire la contestazione al fornitore serve il permesso di tenere le contestazioni nello stabilimento della NC.')
        if (!ncr.supplierId) refuse([{ path: 'claim', ...inWords('The NCR names no supplier: name it first.', 'La NC non indica un fornitore: prima indicalo.') }], 'No supplier.', 'Nessun fornitore.')
        if (!ncr.lotId) refuse([{ path: 'claim', ...inWords('The NCR names no lot: name the lot whose goods go back first.', 'La NC non indica un lotto: prima indica il lotto della merce che torna indietro.') }], 'No lot.', 'Nessun lotto.')
        const internalNote = `NCR ${ncr.number}: ${ncr.title}`.slice(0, 1000)
        const resolved = await resolveClaim(tools, { kind: body.claim.kind, partyId: ncr.supplierId!, siteId: ncr.siteId, reasonCode: body.claim.reasonCode, reasonNote: body.claim.reasonNote ?? null, remedy: body.claim.remedy, internalNote, from: { lotId: ncr.lotId!, ...(body.claim.hideIds ? { hideIds: body.claim.hideIds } : {}) } }, 'LOT')
        const created = await createClaimInCommand(tools, resolved, { internalNote })
        followUp = { type: 'SupplierClaim', id: created.id, moveIds: [] }
      } else {
        const how = followUpKind === 'REWORK_ORDER' ? 'create the rework order (Create rework order) or name the one opened for this NCR' : followUpKind === 'REPAIR_ORDER' ? 'name its repair' : 'name the supplier claim, or open one now'
        refuse([{ path: 'followUp', ...inWords(`${code.code} is carried out with its follow-up record: ${how}.`, `${code.code} si esegue con il suo documento: indicalo o crealo da qui.`) }], 'The follow-up record is missing.', 'Manca il documento che segue.')
      }
    }

    // The stock move: the code's, posted now; or (ADJUSTMENT with a supplier claim) the claim's goods that went back.
    let stockMoveIds: string[] = []
    if (move === null && body.stock) refuse([{ path: 'stock', ...inWords(`${code.code} moves no stock.`, `${code.code} non sposta merce.`) }], `${words} moves no stock.`)
    if (move !== null) {
      const permission = MOVE_PERMISSIONS[move]
      if (body.stock) {
        if (!may(contextOf(tools), permission, ncr)) throw new ForbiddenError("This stock move needs a right your role does not hold at the NCR's site.", 'Per questo movimento di magazzino serve un permesso che il tuo ruolo non ha nello stabilimento della NC.')
        const posted = await postDispositionInCommand(tools, {
          dispositionCodeId: code.id,
          siteId: ncr.siteId,
          lines: body.stock.lines,
          toLocationId: body.stock.toLocationId ?? null,
          workOrderId: body.stock.workOrderId ?? null,
          reference: ncr.number,
          note: body.note?.trim() || decision.note || ncr.title,
          secondYes: decision.approvalRequired && decision.approvedAt !== null,
          key: `ncr:${decision.id}`,
          path: 'body/stock',
        })
        stockMoveIds = posted.moves.map((entry) => entry.id)
        // In the NCR's unit, the moves add up to the decision.
        const units = new Map((await tx.item.findMany({ where: { id: { in: [...new Set(posted.moves.map((entry) => entry.itemId))] } }, select: { id: true, baseUom: true } })).map((item) => [item.id, item.baseUom as Uom]))
        if (posted.moves.every((entry) => units.get(entry.itemId) === ncr.uom)) {
          const total = posted.moves.reduce((sum, entry) => sum.plus(entry.baseQuantity), ZERO)
          if (!total.eq(decision.quantity.toString())) {
            throw new ValidationError(`The moves take ${withUnit(total.toFixed(4), ncr.uom, 'en')}; the decision is ${withUnit(decision.quantity.toFixed(4), ncr.uom, 'en')}: move exactly that, or change the decision first.`, [{ path: 'body/stock/lines', ...inWords(`${total.toFixed(4)} of ${withUnit(decision.quantity.toFixed(4), ncr.uom, 'en')}.`, `${total.toFixed(4)} di ${withUnit(decision.quantity.toFixed(4), ncr.uom, 'it')}.`) }], `I movimenti prendono ${withUnit(total.toFixed(4), ncr.uom, 'it')}; la decisione è di ${withUnit(decision.quantity.toFixed(4), ncr.uom, 'it')}: sposta esattamente quella quantità, o prima cambia la decisione.`)
          }
        }
      } else if (followUp && followUp.moveIds.length > 0 && move === 'ADJUSTMENT') {
        const moves = await tx.stockMove.findMany({ where: { id: { in: followUp.moveIds } }, select: { id: true, reason: true }, orderBy: { id: 'asc' } })
        stockMoveIds = moves.filter((entry) => entry.reason === 'ADJUSTMENT').map((entry) => entry.id)
      }
      if (stockMoveIds.length === 0) refuse([{ path: 'stock', ...inWords(`${code.code} posts a ${move} move: name what moves${move === 'ADJUSTMENT' && followUpKind === 'SUPPLIER_CLAIM' ? ', or name the claim whose goods went back' : ''}.`, `${code.code} muove il magazzino: indica che cosa si sposta${move === 'ADJUSTMENT' && followUpKind === 'SUPPLIER_CLAIM' ? ', oppure la contestazione con cui la merce è tornata indietro' : ''}.`) }], 'The stock move is missing.', 'Manca il movimento di magazzino.')
    }

    const after = await tx.ncrDispositionLine.update({
      where: { id: decisionId },
      data: { doneAt: now, stockMoveId: stockMoveIds[0] ?? null, followUpType: followUp?.type ?? null, followUpId: followUp?.id ?? null, version: { increment: 1 }, updatedAt: now },
      select: DECISION_COLUMNS,
    })
    if (followUp && !(await tx.ncrLink.findFirst({ where: { ncrId, recordType: followUp.type, recordId: followUp.id }, select: { id: true } }))) {
      await tx.ncrLink.create({ data: { id: newId(), siteId: ncr.siteId, ncrId, recordType: followUp.type, recordId: followUp.id, note: `Decision ${decision.seq}`, createdAt: now, createdById: context.actorId }, select: { id: true } })
    }
    tools.audit({ action: 'quality.carryOutNcrDecision', recordType: 'NcrDispositionLine', recordId: decisionId, ...scopeOf(ncr), before: { doneAt: null }, after: { doneAt: now, stockMoveIds, followUpType: after.followUpType, followUpId: after.followUpId }, ...(body.note?.trim() ? { reason: body.note.trim() } : {}) })
    emit(tools, ncr, after, code, 'CARRIED_OUT', stockMoveIds)
    return { ...(await answerOf(tools, ncrId)), stockMoveIds, followUp: followUp ? { type: followUp.type, id: followUp.id } : null }
  })
  return result
}

// ---- Create rework order (QHS-091) -------------------------------------------------------------------------------------

export interface ReworkBody {
  readonly version: number
  readonly reworkAtOperationId: string
  readonly workOrderSizeId?: string | undefined
  readonly bundleId?: string | null | undefined
  readonly foundAtOperationId?: string | null | undefined
  readonly reasonCode?: string | undefined
  readonly description?: string | undefined
  readonly split?: boolean | undefined
  readonly printerId?: string | null | undefined
  /** B-W2b-113: scrap every garment through the rework (garments still in work: the plan's rework scrap path). */
  readonly scrapAll?: boolean | undefined
}

/**
 * POST /quality/ncr/:ncrId/decisions/:decisionId/rework: the decision's rework order for the NCR's work order (B-W2a-13's
 * rework loop, its own command: production.rework; the garments go back to the operation named and are inspected again),
 * then the decision carried out with it. A repeat with the same Idempotency-Key answers both again.
 *
 * B-W2b-113 (plan default for the open design choice: "a garment in work scrapped from an NCR posts through the existing
 * rework scrap path"): `scrapAll` records the rework order done with every garment scrapped (production's own move, its own
 * command: production.reworkDone), so the cost ledger posts their scrap by the rework order (B-W2b-22) — garments in work
 * have no stock to move, so a SCRAP decision cannot carry them out (the database asks a SCRAP code for its stock move).
 */
export async function reworkFromDecision(caller: CommandCaller, ncrId: string, decisionId: string, body: ReworkBody, idempotencyKey?: string) {
  const { context, row } = await visibleNcr(caller, ncrId, QUALITY_NCR_MANAGE)
  assertOpen(row)
  if (!may(context, PRODUCTION_REWORK, row)) throw new ForbiddenError("A rework order needs the right to send garments to rework at the NCR's site.", 'Per un ordine di rilavorazione serve il permesso di mandare capi in rilavorazione nello stabilimento della NC.')
  const decision = await caller.withClient((client) => client.ncrDispositionLine.findUnique({ where: { id: decisionId }, select: DECISION_COLUMNS }))
  if (!decision || decision.ncrId !== ncrId) throw new NotFoundError('Decision not found.')
  if (decision.version !== body.version) throw new StaleVersionError('NcrDispositionLine', decisionId, decision.version, body.version)
  const code = await caller.withClient((client) => client.dispositionCode.findUnique({ where: { id: decision.dispositionCodeId }, select: CODE_COLUMNS }))
  if (!code || code.followUp !== 'REWORK_ORDER') throw new ConflictError(`${code?.code ?? 'This disposition'} opens no rework order.`, `${code?.code ?? 'Questa destinazione'} non apre un ordine di rilavorazione.`)
  const problem = carryOutProblem({ stage: row.stage as NcrStage, approvalRequired: decision.approvalRequired, approved: decision.approvedAt !== null, done: decision.doneAt !== null })
  if (problem) throw new ConflictError(problem, carryOutIt(decision))
  if (!row.workOrderId) refuse([{ path: 'workOrderId', ...inWords('The NCR names no work order: name it on the NCR first.', 'La NC non indica un ordine di lavoro: prima indicalo sulla NC.') }], 'No work order.', 'Nessun ordine di lavoro.')
  if (row.uom !== 'PCS' || !decision.quantity.isInteger()) refuse([{ path: 'quantity', ...inWords('A rework order sends back whole garments: the decision is in pieces.', 'Un ordine di rilavorazione rimanda capi interi: la decisione deve essere in pezzi.') }], 'Not whole garments.', 'Non sono capi interi.')
  // The cell: named, else the NCR's colourway and size on the work order, else its only cell.
  let workOrderSizeId = body.workOrderSizeId
  if (!workOrderSizeId) {
    const cells = await caller.withClient((client) => client.workOrderSize.findMany({ where: { workOrderId: row.workOrderId! }, select: { id: true, colourwayId: true, size: true } }))
    const matching = cells.filter((cell) => (!row.colourwayId || cell.colourwayId === row.colourwayId) && (!row.size || cell.size === row.size))
    workOrderSizeId = matching.length === 1 ? matching[0]!.id : cells.length === 1 ? cells[0]!.id : undefined
  }
  if (!workOrderSizeId && !body.bundleId) refuse([{ path: 'workOrderSizeId', ...inWords('Name the cell (colourway and size) of the garments, or their bundle.', 'Indica il colore e la taglia dei capi, oppure il loro cesto.') }], 'Name the cell.', 'Indica colore e taglia.')
  const reasonCode = body.reasonCode ?? (await caller.withClient((client) => readReworkReasons(client)))[0]?.code
  if (!reasonCode) refuse([{ path: 'reasonCode', ...inWords('No active rework reason: add one in Floor rules & codes.', 'Nessun motivo di rilavorazione attivo: aggiungine uno in Regole e codici di reparto.') }], 'No rework reason.', 'Nessun motivo di rilavorazione.')
  const opened = await openRework(
    caller,
    {
      workOrderId: row.workOrderId!,
      ...(workOrderSizeId ? { workOrderSizeId } : {}),
      ...(body.bundleId !== undefined ? { bundleId: body.bundleId } : {}),
      ...(body.foundAtOperationId !== undefined ? { foundAtOperationId: body.foundAtOperationId } : {}),
      reworkAtOperationId: body.reworkAtOperationId,
      quantity: Number(decision.quantity.toFixed(0)),
      reasonCode: reasonCode!,
      description: (body.description?.trim() || `${row.number}: ${row.title}`).slice(0, 1000),
      recordType: 'Nonconformance',
      recordId: ncrId,
      ...(body.split !== undefined ? { split: body.split } : {}),
      ...(body.printerId !== undefined ? { printerId: body.printerId } : {}),
    },
    idempotencyKey ? `${idempotencyKey}:rework` : undefined,
  )
  // B-W2b-113: garments still in work scrapped through the rework: done at once with every garment scrapped.
  if (body.scrapAll) {
    await moveRework(caller, opened.rework.id, 'done', { version: opened.rework.version, good: 0, scrap: Number(decision.quantity.toFixed(0)), note: `${row.number}: scrapped from the NCR` }, idempotencyKey ? `${idempotencyKey}:scrap` : undefined)
  }
  // A repeat of the same key answers the same rework (its receipt) and the same carrying out.
  const carried = await carryOut(caller, ncrId, decisionId, { version: body.version, followUp: { type: 'ReworkOrder', id: opened.rework.id } }, idempotencyKey ? `${idempotencyKey}:carry` : undefined)
  return { record: carried.record, reworkId: opened.rework.id, ticket: opened.ticket ?? null }
}
