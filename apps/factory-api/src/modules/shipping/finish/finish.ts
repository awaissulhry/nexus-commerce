import { GATES_OVERRIDE } from '@nexus/factory-domain/compliance/requirements/permissions'
import { said, inWords, DomainError, ForbiddenError, ValidationError } from '@nexus/factory-domain/core/errors'
import { collectionProblems, collectorOf, plateOf } from '@nexus/factory-domain/shipping/collection/rules'
import { finishRefusalPath, takeBackRefusal, TAKEN_BACK_WORDS, type FinishNote } from '@nexus/factory-domain/shipping/finish/rules'
import { BOX_LABEL_BY_HAND } from '@nexus/factory-domain/shipping/leaving/door'
import { cartonMarkCode } from '@nexus/factory-domain/shipping/cartons/marks'
import { SHIPPING_LABELS_VOID } from '@nexus/factory-domain/shipping/labels/permissions'
import { SHIPPING_DDT_CANCEL, SHIPPING_DDT_ISSUE, SHIPPING_MANAGE, SHIPPING_PACK } from '@nexus/factory-domain/shipping/permissions'
import { parcelMeasureProblems } from '@nexus/factory-domain/shipping/shipments'
import { command, type CommandCaller, type CommandTools, type CommandTx } from '../../../core/command'
import { companyLegalOf } from '../../../platform/documents/documents'
import type { FilesRuntime } from '../../../platform/files/service'
import { withGateRecords } from '../../compliance/gates/gate'
import { billedWithoutDdt } from '../../invoicing/from-shipment/without-ddt'
import { creditWaitInCommand, withCreditHolds, type CreditNo } from '../../sales/credit/check'
import { assertMay, assertMayPlan, mayOn, officeContextOf, shippingContextOf, type ShippingContext } from '../access'
import { labelPrints, labelsDue, readBench } from '../cartons/store'
import { atPrinter } from '../cartons/label-jobs'
import { labelsSoFar, printMarks } from '../cartons/marks'
import { floorUnreleasedReason, type PackCallers } from '../cells'
import { recordInCommand } from '../collection/collection'
import { cancelDdtInCommand, issueInCommand, printSafely, shipInCommand } from '../ddt/ddt'
import { liveDdtOf } from '../ddt/store'
import type { CarrierRuntime } from '../labels/carrier'
import { voidAllLabels } from '../labels/labels'
import { boxesOpenedAgain, labelsToAskNow, stillThere } from '../leaving/door'
import { whoPacks } from '../packages/packer'
import { moveInCommand, printDocuments } from '../packing/packing'
import { cancelInCommand, draftInCommand, planNewShipment } from '../shipments/shipments'
import { creditOf, goodsMayGoInCommand } from '../shipments/leave'
import { readShipment, type ShipmentHeader } from '../store'
import { assertWeighed, finishRefused, putInBoxes, sayTransport, takeSerials, weighBoxes } from './boxes'
import type { FinishBody, FinishNewBody } from './contract'
import { FINISH_ACTION, seenAtPacking } from './seen'

/**
 * The end of the packing in ONE press (rules factory-domain shipping/finish):
 *
 *   finishBox    a DRAFT: the pieces into their boxes, the numbers of garments that have one, the weights, who brings it, PACKED, then the
 *                delivery note with its number — and, with `leaves`, the goods go. A shipment packed before without its paper (the bench ended
 *                it) takes the paper here. All in one command on the Shipment, or nothing. After the commit the box labels and the note
 *                print; a printer that is missing or a file store that is down never undoes the packing, the answer says it. A customer over
 *                the credit limit: packed with its paper, the yes is asked, and only the leaving waits (`waits`)
 *   finishNew    the same for goods nobody planned yet: the shipment is made in the same command
 *   takeBack     the way back until the goods leave: labels of a courier voided (outside any transaction, as ever), then one command: the
 *                note annulled (its number stays used), the boxes open again, and with `withShipment` the shipment cancelled
 *
 * Who may what is asked piece by piece, no right is new: packing shipping.pack (the office and a floor device at its site), the note
 * shipping.ddt.issue | cancel — a bench ends the packing and its answer says OFFICE: the paper is still to be made —, who brings it and
 * "it leaves" shipping.manage, a new shipment shipping.plan or manage.
 *
 * One packer for one box: whoever has opened it (../packages/packer.ts) ends it; another person takes it over on purpose.
 */

export interface FinishDeps {
  readonly files: FilesRuntime
  readonly onError?: ((error: unknown) => void) | undefined
}

interface Plan {
  readonly context: ShippingContext
  readonly company: Awaited<ReturnType<typeof companyLegalOf>> | null
  readonly mayPassPapers: boolean
  readonly floorReason: string | null
  readonly allIn: boolean
}

const checkWeights = (boxes: FinishBody['boxes']): void => {
  const problems = (boxes ?? []).flatMap((box, index) => (box.grossWeightKg === undefined ? [] : parcelMeasureProblems({ grossWeightKg: box.grossWeightKg }, `body/boxes/${index}`)))
  if (problems.length > 0) throw new ValidationError(problems[0]!.message, problems)
}

const noteOf = async (tx: CommandTx, shipment: ShipmentHeader, mayIssue: boolean): Promise<FinishNote> =>
  (await liveDdtOf(tx, shipment.id)) ? 'THERE' : !shipment.ddtRequired ? 'NOT_NEEDED' : mayIssue ? 'MADE' : 'OFFICE'

/** Why a note made on another day is annulled, in its history. */
const NEW_DAY_WORDS = 'Made again on the day the goods leave'

/** Why goods that were to leave with the press are packed and stay: a yes over the credit limit, or a box whose new label is not on it yet. */
type LeavingWait = { readonly for: 'CREDIT' | 'LABEL'; readonly asked: boolean; readonly words: string; /** Who said no to the yes that was asked, and why. */ readonly no?: CreditNo | null }
const forCredit = (wait: Awaited<ReturnType<typeof creditWaitInCommand>>): LeavingWait | null => (wait ? { for: 'CREDIT', ...wait } : null)
const forLabel = (number: string, boxes: readonly { readonly seq: number }[]): LeavingWait | null =>
  boxes.length === 0 ? null : { for: 'LABEL', asked: false, words: `Shipment ${number} is packed and stays: box ${boxes.map((box) => box.seq).join(', ')} was opened again after its label was made. Put the new label on it, then it leaves.` }

/** Of these boxes those whose label is due now that the goods are packed: a label that is still true prints no new one, and nothing waits for it. */
async function dueAmong(tx: CommandTx, shipmentId: string, boxes: Awaited<ReturnType<typeof boxesOpenedAgain>>): ReturnType<typeof stillThere> {
  if (boxes.length === 0) return []
  const due = labelsDue(await readBench(tx, shipmentId), { status: 'PACKED', office: true })
  return (await stillThere(tx, shipmentId, boxes)).filter((box) => due.some((parcel) => parcel.id === box.id))
}

/** Everything the press writes, inside the command that holds the shipment's row. */
async function finishInCommand(tools: CommandTools, shipmentId: string, body: Omit<FinishBody, 'version'>, plan: Plan) {
  const { tx } = tools
  let shipment = (await readShipment(tx, shipmentId))!
  if (shipment.status !== 'DRAFT' && shipment.status !== 'PACKED') finishRefused('LEFT', said(`Shipment ${shipment.number} is ${shipment.status.toLowerCase()}: nothing of it is packed any more.`, `La spedizione ${shipment.number} non si imballa più.`))
  // What is to be asked of the boxes' labels, before this press weighs or fills one: a label lost before is lost, whatever the press changes.
  const labelsBefore = body.leaves ? await labelsToAskNow(tx, shipment, tools.now) : []
  const openedAgain = body.leaves ? await boxesOpenedAgain(tx, shipment) : []
  const seen = new Set<string>([...(await seenAtPacking(tx, shipment)), ...(body.overrides ?? [])])
  // The credit limit stops the leaving alone: the box is packed all the same, and the yes is asked for a shipment that is there. Goods that stay
  // whatever Finance says are refused first, as they are at the door.
  const credit = async () => {
    await goodsMayGoInCommand(tools, shipment)
    return creditWaitInCommand(tools, creditOf(shipment))
  }
  const packedBefore = shipment.status === 'PACKED'
  let waits: LeavingWait | null = body.leaves && packedBefore ? forCredit(await credit()) : null
  // Goods that stay keep their note: the new one is made on the day they leave.
  if (body.newNote && waits === null) {
    const old = await liveDdtOf(tx, shipment.id)
    if (old && packedBefore) {
      if (!plan.company || !mayOn(plan.context, SHIPPING_DDT_CANCEL, shipment)) finishRefused('NOTE_RIGHT', said(`Delivery note ${old.number} of shipment ${shipment.number} is made: a person who may annul it makes it again.`, `Il documento di trasporto ${old.number} della spedizione ${shipment.number} è fatto: lo rifà chi lo può annullare.`))
      await cancelDdtInCommand(tools, { ...old, companyId: shipment.companyId, siteId: shipment.siteId, partyId: shipment.partyId, shipmentId: shipment.id }, NEW_DAY_WORDS)
    }
  }
  const note = await noteOf(tx, shipment, plan.company !== null)
  const makesNote = note === 'MADE'
  if (shipment.status === 'PACKED' && !makesNote && !body.leaves) finishRefused('NOTHING_TO_DO', note === 'OFFICE' ? said(`Shipment ${shipment.number} is packed already: the office makes its delivery note.`, `La spedizione ${shipment.number} è già imballata: il documento di trasporto lo fa l’ufficio.`) : said(`Shipment ${shipment.number} is packed and has its paper.`, `La spedizione ${shipment.number} è imballata e ha il suo documento.`))

  await sayTransport(tools, plan.context, shipment, body.transport)
  if (body.transport) shipment = (await readShipment(tx, shipmentId))!
  if (shipment.status === 'DRAFT') {
    if (plan.allIn) await putInBoxes(tools, shipment, body.boxes, plan.floorReason)
    else await weighBoxes(tools, shipment, body.boxes)
    await takeSerials(tools, shipment, body.serials ?? [], plan.allIn)
    if (makesNote) await assertWeighed(tx, shipment.id)
    await moveInCommand(tools, shipment, 'DRAFT', 'PACKED', body.override)
  } else {
    await weighBoxes(tools, shipment, body.boxes)
    if (makesNote) await assertWeighed(tx, shipment.id)
  }
  // Packed all the same; a box that was opened again waits for its new label, which this press makes: it leaves with the next one.
  if (body.leaves && !packedBefore) waits = forCredit(await credit()) ?? forLabel(shipment.number, await dueAmong(tx, shipment.id, openedAgain))
  const leaves = body.leaves === true && waits === null
  // Who fetches it is kept in this same command, before it goes: goods never leave without the name that was typed. Also when they wait for a new label,
  // for the driver stands there; a yes over the credit limit can take days, and another one comes then.
  if ((leaves || waits?.for === 'LABEL') && body.collectedBy && shipment.transportBy === 'RECIPIENT') {
    const problems = collectionProblems({ collectedByName: body.collectedBy.name, vehiclePlate: body.collectedBy.plate ?? null }).map((issue) => ({ ...issue, path: issue.path.endsWith('vehiclePlate') ? 'body/collectedBy/plate' : 'body/collectedBy/name' }))
    if (problems.length > 0) throw new ValidationError(problems[0]!.message, problems)
    await recordInCommand(tools, shipment.id, { collectedByName: collectorOf(body.collectedBy.name), ...(body.collectedBy.plate ? { vehiclePlate: plateOf(body.collectedBy.plate) } : {}) })
  }
  if (makesNote) await issueInCommand(tools, shipment.id, plan.company!, { ship: leaves, printsLabels: { labelsBefore }, overrides: body.overrides, override: body.override }, plan.mayPassPapers)
  else if (leaves) await shipInCommand(tools, shipment.id, { printsLabels: { labelsBefore }, overrides: body.overrides, override: body.override }, plan.mayPassPapers)

  tools.audit({ action: FINISH_ACTION, recordType: 'Shipment', recordId: shipment.id, companyId: shipment.companyId, siteId: shipment.siteId, after: { note, left: leaves, ...(waits ? { waits: waits.for, asked: waits.asked, ...(waits.no ? { refused: true } : {}) } : {}), ...(seen.size > 0 ? { seen: [...seen] } : {}) } })
  const after = (await readShipment(tx, shipment.id))!
  tools.emit({ type: 'shipment.packing_changed', subject: after.id, companyId: after.companyId, siteId: after.siteId, payload: { shipmentId: after.id, number: after.number, status: after.status, change: 'status', partyId: after.partyId } })
  // An old label that somebody put right by hand at the door is on its box, and the box is gone: no new one is printed for it.
  const byHand = leaves && body.override?.codes.includes(BOX_LABEL_BY_HAND) ? labelsBefore.filter((box) => box.printedBefore && !box.neverCame).map((box) => box.id) : []
  return { shipmentId: after.id, note, left: leaves, byHand, asked: labelsBefore.map((box) => box.id), waits }
}

/** What of the press needs the office: who brings it, that it leaves, more than the bench's own. */
function assertOffice(context: ShippingContext, body: Pick<FinishBody, 'transport' | 'leaves' | 'newNote' | 'collectedBy'>, scope: ShipmentHeader | { companyId: string; siteId: string; partyId: string }): void {
  if ((body.leaves || body.transport || body.newNote || body.collectedBy) && (context.audience !== 'office' || !mayOn(context, SHIPPING_MANAGE, scope))) throw new ForbiddenError()
}

const mayIssueOn = (context: ShippingContext, scope: { companyId: string; siteId: string; partyId: string }): boolean => context.audience === 'office' && mayOn(context, SHIPPING_DDT_ISSUE, scope)

/** POST /shipping/packing/:shipmentId/finish (see the file's comment). */
export async function finishBox(deps: FinishDeps, callers: PackCallers, shipmentId: string, sent: FinishBody, idempotencyKey?: string) {
  const { caller } = callers
  const context = shippingContextOf(caller)
  // A payment or a price is seen by the office only: what a floor device says of it is no yes, and "It left" asks.
  const body: FinishBody = context.audience === 'office' ? sent : { ...sent, overrides: undefined }
  const shipment = await caller.withClient((client) => readShipment(client, shipmentId))
  assertMay(context, SHIPPING_PACK, SHIPPING_PACK, shipment)
  assertOffice(context, body, shipment!)
  checkWeights(body.boxes)
  const { packer } = await whoPacks(caller, shipmentId)
  if (packer && !packer.mine && !body.takeOver) finishRefused('PACKED_BY_OTHER', packer.name ? said(`${packer.name} packs this box now.`, `Adesso questa scatola la imballa ${packer.name}.`) : said('Somebody else packs this box now.', 'Adesso questa scatola la imballa qualcun altro.'))
  const plan: Plan = {
    context,
    company: mayIssueOn(context, shipment!) && shipment!.ddtRequired ? await companyLegalOf(caller, shipment!.companyId) : null,
    mayPassPapers: context.audience === 'office' && mayOn(context, GATES_OVERRIDE, shipment!),
    floorReason: await floorUnreleasedReason(callers, shipmentId),
    allIn: body.allIn ?? context.audience === 'office',
  }
  const run = () =>
    command(caller, { name: 'shipping.finishBox', idempotencyKey, input: { shipmentId, ...body }, record: { type: 'Shipment', id: shipment!.id, expectedVersion: body.version } }, (tools) => finishInCommand(tools, shipment!.id, body, plan))
  const { result } = body.leaves ? await withCreditHolds(caller, idempotencyKey, () => withGateRecords(caller, idempotencyKey, run)) : await run()
  return answerOf(deps, callers, result, body, idempotencyKey)
}

/** POST /shipping/finish: a new shipment, packed in the same command. */
export async function finishNew(deps: FinishDeps, callers: PackCallers, { create, ...body }: FinishNewBody, idempotencyKey?: string) {
  const { caller } = callers
  const context = officeContextOf(caller)
  checkWeights(body.boxes)
  const made = await planNewShipment(caller, create)
  const scope = { companyId: made.draft.order.companyId, siteId: made.draft.siteId, partyId: made.draft.order.partyId }
  if (!mayOn(context, SHIPPING_PACK, scope)) throw new ForbiddenError()
  assertOffice(context, body, scope)
  const plan: Plan = { context, company: mayIssueOn(context, scope) ? await companyLegalOf(caller, scope.companyId) : null, mayPassPapers: mayOn(context, GATES_OVERRIDE, scope), floorReason: null, allIn: true }
  const run = () =>
    command(caller, { name: 'shipping.finishNew', idempotencyKey, input: { create, ...body } }, async (tools) => {
      const { id } = await draftInCommand(tools, made.draft, made.byCell, made.cells, create.override ?? body.override)
      return finishInCommand(tools, id, body, plan)
    })
  const { result } = body.leaves ? await withCreditHolds(caller, idempotencyKey, () => withGateRecords(caller, idempotencyKey, run)) : await run()
  return answerOf(deps, callers, result, body, idempotencyKey)
}

const printKey = (key: string | undefined, what: string): string | undefined => (key ? `${key}.${what}` : undefined)

/** After the commit: what became of it, and what prints. Nothing here undoes the press: a paper that did not print says why. */
async function answerOf(deps: FinishDeps, callers: PackCallers, done: Awaited<ReturnType<typeof finishInCommand>>, body: Pick<FinishBody, 'print' | 'printerId'>, idempotencyKey?: string) {
  const { caller } = callers
  const context = shippingContextOf(caller)
  const attempt = async (print: () => Promise<readonly { readonly jobId: string }[]>): Promise<{ printed: boolean; jobIds: string[]; problem: string | null }> => {
    try {
      const jobs = await print()
      return { printed: jobs.length > 0, jobIds: jobs.map((job) => job.jobId), problem: null }
    } catch (error) {
      if (!(error instanceof DomainError)) throw error
      return { printed: false, jobIds: [], problem: error.message }
    }
  }
  const nothing = { printed: false, jobIds: [] as string[], problem: null }
  const live = await caller.withClient((client) => liveDdtOf(client, done.shipmentId))
  const file = live && context.audience === 'office' ? await printSafely(deps.files, caller, live.id, deps.onError) : null
  const before = await caller.withClient((client) => readBench(client, done.shipmentId))
  const shipment = (await caller.withClient((client) => readShipment(client, done.shipmentId)))!
  // A press that is sent again may answer from before this was kept.
  const byHand = done.byHand ?? []
  const asked = { status: shipment.status, office: context.audience === 'office' }
  const known = asked.office ? await labelsSoFar(callers, shipment, before) : null
  const plain = labelsDue(before, asked).filter((box) => !byHand.includes(box.id))
  // A label that says something else by now, and nobody made due (a product was renamed): this press brings the new one too.
  const other = before.parcels.filter((box) => known?.get(box.id)?.word === 'OTHER' && !byHand.includes(box.id) && !plain.includes(box) && labelPrints(before, box, asked))
  const due = [...plain, ...other]
  const labels = body.print === false || due.length === 0 ? nothing : await attempt(async () => (await printMarks(callers, done.shipmentId, { ...(body.printerId ? { printerId: body.printerId } : {}), ...(byHand.length + other.length > 0 ? { parcelIds: due.map((box) => box.id) } : {}) }, printKey(idempotencyKey, 'labels'))).jobs)
  const over = due.filter((box) => known?.get(box.id)?.had).map((box) => box.cartonNumber ?? box.seq)
  // What a paper must still bring: a label that is due and did not print, and one that says something else and cannot be printed here. Goods that left:
  // the door asked of every other label the printer did not call printed, and somebody answered. Else only its word counts.
  const isDue = (parcelId: string): boolean => due.some((box) => box.id === parcelId)
  const filled = before.parcels.filter((parcel) => before.lines.some((line) => line.parcelId === parcel.id))
  const settled = (parcelId: string): boolean => byHand.includes(parcelId) || known?.get(parcelId)?.word === 'SAID' || (done.left && known?.get(parcelId)?.word === 'OPEN')
  const toPaper = asked.office ? filled.filter((box) => (isDue(box.id) ? !labels.printed : !settled(box.id))).map((box) => box.id) : []
  const there = asked.office && filled.length > 0 && due.length === 0 && toPaper.length === 0
  // Sent just before the press, with no word of the printer yet: too fresh for the door to ask, and still to be watched.
  const waiting = done.left ? await caller.withClient((client) => atPrinter(client, shipment.number, before.parcels)) : new Map<string, string>()
  const coming = filled.filter((box) => waiting.get(box.id) === 'WAITS' && !isDue(box.id) && !byHand.includes(box.id) && !(done.asked ?? []).includes(box.id)).map((box) => box.id)
  const paper = body.print === false || !file?.file ? { ...nothing, problem: file?.pdfProblem ?? null } : await attempt(async () => (await printDocuments(caller, done.shipmentId, { documents: ['DDT'] }, printKey(idempotencyKey, 'note'))).jobs)
  // The printing moved the version: the answer has the one a next act sends.
  const now = (await caller.withClient((client) => readShipment(client, done.shipmentId)))!
  const pieces = (parcelId: string): number => before.lines.filter((line) => line.parcelId === parcelId).reduce((sum, line) => sum + line.quantity, 0)
  return {
    shipment: { id: now.id, number: now.number, status: now.status, version: now.version },
    boxes: before.parcels.map((parcel) => ({ parcelId: parcel.id, seq: parcel.seq, of: before.parcels.length, code: cartonMarkCode(now.number, parcel.cartonNumber ?? parcel.seq), grossWeightKg: parcel.grossWeightKg?.toFixed(4) ?? null, pieces: pieces(parcel.id) })),
    labels: { due: due.length > 0, there, over, ...labels, boxIds: labels.printed ? due.map((box) => box.id) : [], toPaper, coming },
    note: { state: done.note, id: live?.id ?? null, number: live?.number ?? null, fileId: file?.file?.id ?? null, ...paper },
    left: done.left,
    waits: done.waits && { ...done.waits, no: done.waits.no ?? null },
  }
}

export interface TakeBackBody {
  readonly version?: number | undefined
  readonly reason?: string | undefined
  readonly withShipment?: boolean | undefined
}

/** POST /shipping/packing/:shipmentId/take-back (see the file's comment). */
export async function takeBack(carrier: () => CarrierRuntime, caller: CommandCaller, shipmentId: string, body: TakeBackBody, idempotencyKey?: string) {
  const context = shippingContextOf(caller)
  const shipment = await caller.withClient((client) => readShipment(client, shipmentId))
  assertMay(context, SHIPPING_PACK, SHIPPING_PACK, shipment)
  const office = context.audience === 'office'
  const cancels = body.withShipment === true && shipment!.packageId === null
  if (cancels) {
    if (!office) throw new ForbiddenError()
    assertMayPlan(context, shipment)
  }
  const reason = body.reason?.trim() || TAKEN_BACK_WORDS
  const factsOf = async (tx: CommandTx) => {
    const now = (await readShipment(tx, shipment!.id))!
    const live = await liveDdtOf(tx, now.id)
    const labelled = await tx.parcel.count({ where: { shipmentId: now.id, OR: [{ trackingNumber: { not: null } }, { labelledAt: { not: null } }] } })
    const refusal = takeBackRefusal({ number: now.number, status: now.status, liveNote: live?.number ?? null, labelled, mayCancelNote: office && mayOn(context, SHIPPING_DDT_CANCEL, now), mayVoidLabels: office && mayOn(context, SHIPPING_LABELS_VOID, now) })
    // The shipment would go too: not while an invoice bills its goods (they travel with it, there is no note).
    const invoiced = cancels && !refusal && !now.ddtRequired && (await billedWithoutDdt(tx, now.id))
    return { now, live, labelled, refusal: invoiced ? { code: 'INVOICED' as const, ...inWords(`An invoice bills the goods of shipment ${now.number}: discard the draft first, or credit the invoice.`, `Una fattura riguarda la merce della spedizione ${now.number}: prima elimina la bozza, oppure fai una nota di credito.`) } : refusal }
  }
  const before = await caller.withClient((client) => factsOf(client))
  if (before.refusal) finishRefused(before.refusal.code, before.refusal.message)
  // The courier is told first, outside any transaction; a label it keeps stops here, and nothing of the packing is undone.
  if (before.labelled > 0) await voidAllLabels(carrier(), caller, shipment!.id, { reason, ...(body.version === undefined ? {} : { version: body.version }) }, printKey(idempotencyKey, 'labels'))
  const version = before.labelled > 0 ? undefined : body.version
  const { result } = await command(caller, { name: 'shipping.takeBackPacking', idempotencyKey, input: { shipmentId, ...body }, record: { type: 'Shipment', id: shipment!.id, expectedVersion: version } }, async (tools) => {
    const { now, live, labelled, refusal } = await factsOf(tools.tx)
    if (refusal) finishRefused(refusal.code, refusal.message)
    if (labelled > 0) throw new DomainError('conflict', 'The courier keeps a label of this shipment: it stays packed.', [{ path: finishRefusalPath('LABEL_RIGHT'), ...inWords('The courier keeps a label of this shipment: it stays packed.', 'Il corriere ha già un’etichetta di questa spedizione: resta imballata.') }])
    if (live) await cancelDdtInCommand(tools, { ...live, companyId: now.companyId, siteId: now.siteId, partyId: now.partyId, shipmentId: now.id }, reason)
    await moveInCommand(tools, now, 'PACKED', 'DRAFT')
    if (cancels) await cancelInCommand(tools, now.id, reason)
    tools.audit({ action: 'shipping.takeBackPacking', recordType: 'Shipment', recordId: now.id, companyId: now.companyId, siteId: now.siteId, after: { note: live?.number ?? null, labelsVoided: before.labelled, cancelled: cancels }, reason })
    tools.emit({ type: 'shipment.packing_changed', subject: now.id, companyId: now.companyId, siteId: now.siteId, payload: { shipmentId: now.id, number: now.number, status: cancels ? 'CANCELLED' : 'DRAFT', change: 'status', partyId: now.partyId } })
    return { note: live?.number ?? null }
  })
  const after = (await caller.withClient((client) => readShipment(client, shipment!.id)))!
  return { shipment: { id: after.id, number: after.number, status: after.status, version: after.version }, note: result.note, labelsVoided: before.labelled }
}
