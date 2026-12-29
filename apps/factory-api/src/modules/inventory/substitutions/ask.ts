import type { Prisma, Uom } from '@nexus/factory-db'
import { inWords, NotFoundError, ValidationError } from '@nexus/factory-domain/core/errors'
import { type CheckResult, type OverrideInput, inBoth } from '@nexus/factory-domain/core/overrides'
import { can } from '@nexus/factory-domain/core/permissions'
import { lawWords, lawWordsIt, lotLawOf, NOT_ON_THE_LINE, OTHER_COLOUR } from '@nexus/factory-domain/inventory/issue/overrides'
import { INVENTORY_SUBSTITUTION_OVERRIDE } from '@nexus/factory-domain/inventory/overrides/permissions'
import { isUuid, newId } from '@nexus/factory-domain/core/ids'
import { quantityText } from '@nexus/factory-domain/inventory/ledger/moves'
import { baseQuantityOf } from '@nexus/factory-domain/inventory/ledger/units'
import { INVENTORY_ISSUE } from '@nexus/factory-domain/inventory/permissions'
import { askAnswer, noApproverWords, stillOpen, SUBSTITUTION_LIMITS, tooMuchRefusal, type SubstituteKind } from '@nexus/factory-domain/inventory/substitutions/rules'
import { NOT_COUNTED_WORDS, NOT_COUNTED_WORDS_IT, usabilityOf } from '@nexus/factory-domain/planning/usable'
import { Dec, ZERO } from '@nexus/factory-domain/tax/decimal'
import { command, type CommandCaller, type CommandTools } from '../../../core/command'
import { actorOf } from '../../../core/context'
import { passChecks } from '../../../platform/overrides/overrides'
import { askApproval, type Requester } from '../../../platform/approvals/engine'
import { asTenantSystem } from '../../production/bundles/codes'
import { stockContextOf, type StockContext } from '../ledger/access'
import { lockWorkOrderIssues, readPickHeader } from '../issue/store'
import { heldByQualityHolds } from '../../quality/holds/stock'
import { certificateCovering } from '../../quality/lab/store'
import { loadLine, ratioOf, standingOf } from './options'
import { changed, readItemsOf, refuse, substitutionViews, SUBSTITUTION_COLUMNS, unitsOf } from './store'
import { mayPick } from '../issue/picking' // B-PR-10
import { otherCustomersLotIds } from '../trace/wall' // FR-1j: every cell's customer, as the database
import { companyDay } from '../../../core/zones'

/**
 * Ask for a substitute (B-W2b-298; MES-139; follow-up PK1:01: "alternateUse is called with the work order's facts; the use is a
 * MaterialSubstitution with its yes, not an audit row only"). POST /inventory/substitutions, office and the floor of the work
 * order's site (inventory.issue). ONE command:
 *
 *   1. the work order's issue lock (an issue or another ask of it waits), its line read again: the pick list's need, what is
 *      issued, what nothing covers, the substitutions standing on the line
 *   2. what stands in: the line's own material (another lot, named) or one of the line's alternates (its own colour when it
 *      names one); a lot named is of the site, of that material and colour, and usable now (released, its chromium VI test
 *      passed when it needs one, on no quality hold): else refused in words
 *   3. the rule (factory-domain inventory/substitutions askAnswer → B-W2b-228 alternateUse with the work order's facts): only
 *      when short, a certificate check, a person's yes; at most what is still open of the line (a WHEN_SHORT one: the short part)
 *   4. the MaterialSubstitution WAITING with the rule's answer as given, then its yes asked of the approval engine (kind
 *      MATERIAL_SUBSTITUTION): a rule that holds → the request names it (approvalTaskId), the substitution waits; no rule →
 *      approved at once when nobody's yes is needed, else refused (NO_APPROVER: nobody could decide it) and nothing is kept
 *   5. its audit row and inventory.substitution_changed (ASKED; APPROVED too when approved at once)
 *
 * owr-ov-f (design/finish-audit-2026-12-03 BLOCKS F27; the override kit; the office with inventory.substitution.override): another
 * material that is no alternate of the line (NOT_ON_THE_LINE), or the line's untracked material in another colour than the
 * work order plans (OTHER_COLOUR), is a warning — 409 `override/<CODE>` without `override`; with it, the substitution is
 * approved at once by the override (no approval asked, nobody named as its decider: the reason is on its audit row and the
 * database reads the code). Another material outside its certificate stays a stop, an alternate or not (F21), and so do a
 * work order that is done, a lot not usable and more than is left of the line. The floor asks as before.
 * A floor worker asks through the tenant's system caller (the approval engine writes in an office or system command): the
 * request names the worker, never the tablet's user; the floor's own rights are checked first.
 */

export interface AskInput {
  readonly workOrderId: string
  readonly bomLineId: string
  readonly toItemId: string
  readonly toItemColourId?: string | null | undefined
  readonly toLotId?: string | undefined
  readonly quantity: string
  readonly uom?: Uom | undefined
  readonly baseQuantity?: string | undefined
  readonly reasonCode?: string | undefined
  readonly reason: string
  readonly note?: string | undefined
  /** owr-ov-f (BLOCKS F27): "Do it anyway…" — the office's warnings passed and why. */
  readonly override?: OverrideInput | undefined
}

const OPEN_STATUSES = ['DRAFT', 'RELEASED', 'IN_PROGRESS', 'ON_HOLD']

async function askInCommand(tools: CommandTools, context: StockContext, body: AskInput, requester: Requester, offers = false) {
  const { tx, now } = tools
  const tenantId = (tools.context as { tenantId: string }).tenantId
  await lockWorkOrderIssues(tx, tenantId, body.workOrderId)
  const loaded = await loadLine(tx, context, body.workOrderId, body.bomLineId)
  const { header, line, own, site } = loaded
  if (!OPEN_STATUSES.includes(header.status)) refuse({ code: 'NOT_OPEN', ...inWords(`Work order ${header.number} is ${header.status.toLowerCase().replace('_', ' ')}: a substitute is asked for a work order that is not done.`, `L’ordine di lavoro ${header.number} non è più aperto: un sostituto si chiede per un ordine di lavoro non ancora finito.`) })

  // owr-ov-f (F27): what the office person may pass with a reason (inventory.substitution.override), as warnings.
  const mayOverride = offers && context.audience === 'office' && can(actorOf(context), INVENTORY_SUBSTITUTION_OVERRIDE, { companyId: header.companyId, siteId: header.siteId })
  const checks: CheckResult[] = []

  // 2. What stands in.
  const kind: SubstituteKind = body.toItemId === line.itemId ? 'OWN_MATERIAL' : 'ALTERNATE'
  const alternate = kind === 'ALTERNATE' ? loaded.alternates.find((row) => row.itemId === body.toItemId) : null
  if (kind === 'ALTERNATE' && !alternate) {
    const named = loaded.alternates.map((row) => `${row.priority}. ${loaded.items.get(row.itemId)?.code ?? '?'}`)
    const refusal = { code: 'NOT_ON_THE_LINE', ...inWords(`That material is not an alternate of line ${line.seq} (${own.code})${named.length > 0 ? `: its alternates are ${named.join(', ')}` : ': the line has no alternates'}. Another lot of ${own.code} needs its lot named.`, `Quel materiale non è un’alternativa della riga ${line.seq} (${own.code})${named.length > 0 ? `: le sue alternative sono ${named.join(', ')}` : ': la riga non ha alternative'}. Per un altro lotto di ${own.code} indica il lotto.`) } as const
    if (!mayOverride) refuse(refusal)
    const it = `Quel materiale non è un’alternativa della riga ${line.seq} (${own.code})${named.length > 0 ? `: le sue alternative sono ${named.join(', ')}` : ': la riga non ha alternative'}. Per un altro lotto di ${own.code} indica il lotto.`
    checks.push({ code: NOT_ON_THE_LINE, ...inBoth(refusal.message, it), overridable: true })
  }
  // owr-ov-f (F27): another material than the line's and its alternates' is read here.
  const item = kind === 'OWN_MATERIAL' ? own : (loaded.items.get(body.toItemId) ?? (await readItemsOf(tx, [body.toItemId])).get(body.toItemId))
  // A finished garment is no material: its answer is the one of an id that is not there.
  if (!item || item.kind === 'FINISHED') throw new ValidationError('Not a material of this business.', [{ path: 'body/toItemId', ...inWords('A material of the item library.', 'Un materiale del nostro elenco.') }], 'Non è un nostro materiale.')
  if (kind === 'OWN_MATERIAL' && !body.toLotId) {
    // owr-ov-f (F27): the line's untracked material in another colour than the work order plans, with a reason.
    const otherColour = own.tracking === 'NONE' && typeof body.toItemColourId === 'string' && !line.colourIds.includes(body.toItemColourId)
    if (!(otherColour && mayOverride)) throw new ValidationError(`Another lot of ${own.code}: name the lot.`, [{ path: 'body/toLotId', ...inWords('Name the lot of the line’s own material that stands in.', 'Indica il lotto dello stesso materiale che lo sostituisce.') }], `Un altro lotto di ${own.code}: indica il lotto.`)
    checks.push({ code: OTHER_COLOUR, ...inBoth(`${own.code} in another colour than work order ${header.number} plans for line ${line.seq}: it stands in only with a reason.`, `${own.code} in un colore diverso da quello che l’ordine di lavoro ${header.number} prevede per la riga ${line.seq}: lo sostituisce solo con un motivo.`), overridable: true })
  }
  const lot = body.toLotId ? await tx.lot.findUnique({ where: { id: body.toLotId }, select: { id: true, code: true, siteId: true, itemId: true, itemColourId: true, qualityStatus: true, requiresCrViTest: true, crViStatus: true, ownerPartyId: true } }) : null
  // FR-1g (the brand wall): another customer's own lot answers as a lot not of this site (the work order's own rule, as its pick list).
  const otherCustomers = lot !== null && lot.ownerPartyId !== null && (await otherCustomersLotIds(tx, header, [lot.id])).size > 0
  if (body.toLotId && (!lot || otherCustomers || lot.siteId !== header.siteId || lot.itemId !== item.id)) throw new ValidationError(`Not a lot of ${item.code} at ${site.code}.`, [{ path: 'body/toLotId', ...inWords(`A lot of ${item.code} at ${site.code}.`, `Un lotto di ${item.code} in ${site.code}.`) }], `Non è un lotto di ${item.code} in ${site.code}.`)
  let colourId: string | null = alternate?.itemColourId ?? (body.toItemColourId !== undefined ? body.toItemColourId : (lot?.itemColourId ?? null))
  if (alternate?.itemColourId && body.toItemColourId !== undefined && body.toItemColourId !== alternate.itemColourId) {
    throw new ValidationError(`Alternate ${alternate.priority} (${item.code}) names its colour: it is used in that colour.`, [{ path: 'body/toItemColourId', ...inWords('The alternate’s own colour.', 'Il colore dell’alternativa.') }], `L’alternativa ${alternate.priority} (${item.code}) ha il suo colore: si usa in quel colore.`)
  }
  if (lot && lot.itemColourId !== colourId) {
    if (body.toItemColourId === undefined && !alternate?.itemColourId) colourId = lot.itemColourId
    else throw new ValidationError(`Lot ${lot.code} is of another colour.`, [{ path: 'body/toLotId', ...inWords('A lot of the substitute’s colour.', 'Un lotto del colore del sostituto.') }], `Il lotto ${lot.code} è di un altro colore.`)
  }
  if (colourId !== null) {
    const colour = await tx.itemColour.findUnique({ where: { id: colourId }, select: { itemId: true } })
    if (!colour || colour.itemId !== item.id) throw new ValidationError(`Not a colour of ${item.code}.`, [{ path: 'body/toItemColourId', ...inWords(`A colour of ${item.code}.`, `Un colore di ${item.code}.`) }], `Non è un colore di ${item.code}.`)
  }
  if (lot) {
    const usability = usabilityOf(lot)
    const held = await heldByQualityHolds(tx, { lotIds: [lot.id], hideIds: [] })
    // owr-ov-f (BLOCKS F40, a bug): the law only where it applies (chromium VI, a PPE part).
    if (!usability.usable) refuse({ code: 'LOT_NOT_USABLE', ...inWords(`Lot ${lot.code}: ${NOT_COUNTED_WORDS[usability.reason]}. Only released stock stands in${lawWords(lotLawOf(lot, item.isPpeComponent))}.`, `Lotto ${lot.code}: ${NOT_COUNTED_WORDS_IT[usability.reason]}. Come sostituto va solo merce rilasciata${lawWordsIt(lotLawOf(lot, item.isPpeComponent))}.`) })
    if (held.lots.has(lot.id)) refuse({ code: 'LOT_NOT_USABLE', ...inWords(`Lot ${lot.code} is on a quality hold: it stands in once quality releases it.`, `Il lotto ${lot.code} è in sospeso per la qualità: si può usare quando la qualità lo rilascia.`) })
  }

  // How much.
  const uom = body.uom ?? (item.baseUom as Uom)
  const base = baseQuantityOf({ quantity: body.quantity, uom, baseQuantity: body.baseQuantity ?? null }, unitsOf(item))
  if (base.problem) throw new ValidationError(base.problem.message, [{ path: `body/${base.problem.path}`, message: base.problem.message }])
  if (new Dec(base.baseQuantity).lte(ZERO)) throw new ValidationError('How much stands in: above 0.', [{ path: 'body/quantity', ...inWords('Above 0.', 'Maggiore di 0.') }], 'Quanto ne sostituisce: maggiore di 0.')

  // 3. The rule, with the work order's facts.
  const today = await companyDay(tx, header.companyId, now)
  // owr-ov-f (F27, F21): another material outside its certificate never stands in for a PPE line or as a PPE part — an alternate
  // or not (the override's). Another lot of the line's own material is the same certified item as the line.
  const certificateRequired = kind === 'ALTERNATE' && ((alternate?.certificateCheck ?? false) || own.isPpeComponent || item.isPpeComponent)
  const certificate = certificateRequired ? await certificateCovering(tx, { itemId: item.id, companyId: header.companyId }, today) : null
  const ownShort = new Dec(line.short).gt(ZERO)
  const answer = askAnswer({
    kind,
    line: { seq: line.seq, materialCode: own.code },
    alternate: alternate ? { priority: alternate.priority, code: item.code, allowedWhen: alternate.allowedWhen, certificateCheck: alternate.certificateCheck } : null,
    certificateRequired,
    certificate: certificate ? { number: certificate.number, validTo: certificate.validTo } : null,
    ownShort,
    substituteCode: item.code,
  })
  refuse(answer.refusal)
  const onlyShort = alternate?.allowedWhen === 'WHEN_SHORT'
  const ratio = ratioOf(loaded, kind, item, alternate?.qty ?? null)
  if (ratio === null) throw new ValidationError(`${item.code} does not convert to line ${line.seq}'s unit.`, [{ path: 'body/toItemId', ...inWords('Its units do not convert.', 'Le sue unità non si convertono.') }], `${item.code} non si converte nell’unità della riga ${line.seq}.`)
  const standing = await standingOf(tx, loaded)
  const open = stillOpen({ toIssue: line.toIssue, short: line.short, standing: quantityText(standing), onlyShort })
  refuse(tooMuchRefusal({ asked: ratio.times(base.baseQuantity), open, ownCode: own.code, baseUom: own.baseUom, onlyShort }))
  // owr-ov-f (F27): the warnings passed with the person's reason, or refused 409 `override/<CODE>` (before anything is written).
  const overridden = (await passChecks(tools, checks, body.override)).length > 0

  // 4. The record, then its yes.
  const reason = body.reason.trim()
  const id = newId()
  const createdById = tools.context.audience === 'office' ? tools.context.actorId : null
  const data: Prisma.MaterialSubstitutionUncheckedCreateInput = {
    id,
    siteId: header.siteId,
    workOrderId: header.id,
    styleRevisionId: loaded.revisionId,
    bomLineId: line.bomLineId,
    fromItemId: line.itemId,
    toItemId: item.id,
    toItemColourId: colourId,
    toLotId: lot?.id ?? null,
    alternateId: alternate?.id ?? null,
    quantity: body.quantity,
    uom,
    baseQuantity: base.baseQuantity,
    reasonCode: body.reasonCode?.trim() || null,
    reason,
    ruleAnswer: JSON.parse(JSON.stringify(answer.ruleAnswer)) as Prisma.InputJsonObject,
    requestedById: 'userId' in requester ? requester.userId : null,
    requestedByWorkerId: 'workerId' in requester ? requester.workerId : null,
    note: body.note?.trim() || null,
    createdAt: now,
    updatedAt: now,
    createdById,
  }
  await tx.materialSubstitution.create({ data, select: { id: true } })
  // owr-ov-f (F27): overridden, it is approved at once by the override (no yes asked; nobody is named as its decider).
  const asked = overridden ? ({ asked: false } as const) : await askApproval(tools, { kind: 'MATERIAL_SUBSTITUTION', recordId: id, requester, note: reason })
  let approvedAtOnce = false
  if (asked.asked) {
    await tx.materialSubstitution.update({ where: { id }, data: { approvalTaskId: asked.taskId, version: { increment: 1 }, updatedAt: now }, select: { id: true } })
  } else if (answer.needsPerson && !overridden) {
    refuse({ code: 'NO_APPROVER', message: noApproverWords(alternate ? `Alternate ${alternate.priority} (${item.code})` : `Another lot of ${own.code}`) })
  } else {
    // Nobody's yes is needed (an ALWAYS alternate, a WHEN_SHORT one while short) and no rule asks one: approved at once.
    await tx.materialSubstitution.update({ where: { id }, data: { status: 'APPROVED', decidedAt: now, version: { increment: 1 }, updatedAt: now }, select: { id: true } })
    approvedAtOnce = true
  }
  const row = (await tx.materialSubstitution.findUnique({ where: { id }, select: SUBSTITUTION_COLUMNS }))!

  // 5. Its trace.
  tools.audit({
    action: 'inventory.substitute',
    recordType: 'MaterialSubstitution',
    recordId: id,
    companyId: header.companyId,
    siteId: header.siteId,
    after: {
      workOrderId: header.id,
      bomLineId: line.bomLineId,
      kind,
      fromItemId: line.itemId,
      toItemId: item.id,
      toItemColourId: colourId,
      toLotId: lot?.id ?? null,
      alternateId: alternate?.id ?? null,
      quantity: body.quantity,
      uom,
      baseQuantity: base.baseQuantity,
      ruleAnswer: answer.ruleAnswer,
      certificate: certificate ? { id: certificate.id, number: certificate.number } : null,
      status: row.status,
      approvalTaskId: row.approvalTaskId,
      askedOnFloor: 'workerId' in requester,
    },
    reason,
  })
  changed(tools, row, header.companyId, 'ASKED', row.status)
  if (approvedAtOnce) changed(tools, row, header.companyId, 'APPROVED')
  const [view] = await substitutionViews(tx, [row])
  return {
    substitution: view!,
    approval: asked.asked ? { asked: true, taskId: asked.taskId, approverRoleId: asked.approverRoleId, approverUserId: asked.approverUserId, dueAt: asked.dueAt } : { asked: false, taskId: null, approverRoleId: null, approverUserId: null, dueAt: null },
    approvedAtOnce,
  }
}

export async function askSubstitute(caller: CommandCaller, body: AskInput, idempotencyKey?: string) {
  const context = stockContextOf(caller)
  if (context.audience === 'system') throw new NotFoundError('Work order not found.')
  if (!isUuid(body.workOrderId)) throw new NotFoundError('Work order not found.')
  const header = await caller.withClient((db) => readPickHeader(db, body.workOrderId))
  if (!header || !mayPick(context, INVENTORY_ISSUE, header)) throw new NotFoundError('Work order not found.') // B-PR-10: and its customer
  if ([...body.reason.trim()].length === 0 || [...body.reason].length > SUBSTITUTION_LIMITS.reason) throw new ValidationError('Say why in words (1 to 1000 characters).', [{ path: 'body/reason', ...inWords('1 to 1000 characters.', 'Da 1 a 1000 caratteri.') }], 'Di’ perché, a parole (da 1 a 1000 caratteri).')
  if (context.audience === 'floor') {
    // The floor's request is written by the tenant's system caller (the approval engine's rule), naming the worker.
    const system = asTenantSystem(caller, context)
    const requester: Requester = { workerId: context.actorId, siteId: context.siteId }
    const { result } = await command(system, { name: 'inventory.substitute', idempotencyKey, input: { ...body, workerId: context.actorId, deviceId: context.deviceId } }, (tools) =>
      askInCommand(tools, system.factoryContext as StockContext, body, requester),
    )
    return result
  }
  // owr-ov-f (F27): the office's ask offers "Do it anyway…" (askInCommand checks the right).
  const { result } = await command(caller, { name: 'inventory.substitute', idempotencyKey, input: body }, (tools) => askInCommand(tools, context, body, { userId: context.actorId }, true))
  return result
}
