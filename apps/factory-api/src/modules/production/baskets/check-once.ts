import { businessDate, toUtcIso } from '@nexus/factory-domain/core/time'
import { ForbiddenError, isDomainError, NotFoundError, said, bothOf } from '@nexus/factory-domain/core/errors'
import { OverrideNeededError, TICKED_WORDS } from '@nexus/factory-domain/core/overrides'
import { newId } from '@nexus/factory-domain/core/ids'
import { basketPlace, lastMove } from '@nexus/factory-domain/production/baskets/place'
import { basketRoute } from '@nexus/factory-domain/production/baskets/route'
import { checklistHold, openSteps } from '@nexus/factory-domain/production/checklists/rules'
import { standingScans } from '@nexus/factory-domain/production/scans/rules'
import { PRODUCTION_SCAN } from '@nexus/factory-domain/production/scans/permissions'
import { saysItIsOnIt } from '@nexus/factory-domain/production/serials/owed'
import type { LabelRefusal } from '@nexus/factory-domain/production/serials/rules'
import { QUALITY_GARMENTS_RELEASE, QUALITY_INSPECTIONS_RECORD } from '@nexus/factory-domain/quality/final/permissions'
import { notAsked, withNotOnIt } from '@nexus/factory-domain/quality/final/on-garment'
import { CHECKLIST_ITEMS } from '@nexus/factory-domain/quality/final/rules'
import { checkAnswers, checkedBasketOf, LABEL_POINTS, labelStillToCome, labelToComeNote, noLabelNote, NOT_ON_IT, pointsTicked, type CheckAnswers, type NotThere, type PointAnswers } from '@nexus/factory-domain/quality/final/tiles'
import { changedMeanwhileRefusal, garmentsAtCheck, goesWithoutLabel, isPaperWait, labelsMissing, labelMayWait, labelStillToPrint, labelWaitOf, notAtTheCheckRefusal, nothingToCheckRefusal, onItsPageRefusal, pointsOpenRefusal, releasedAlreadyRefusal, releasedBasketRefusal, releaseWaits, statementRefusal, waitPassedBy, type LabelWait, type ReleaseWait, waitInItalian } from '@nexus/factory-domain/quality/release/basket'
import { QUALITY_INSPECTIONS_OVERRIDE } from '@nexus/factory-domain/shipping/overrides/permissions'
import { command, type CommandCaller, type CommandTools } from '../../../core/command'
import { serverClock } from '../../../core/time'
import { finalReleaseGate, labelPrintGate, type LabelGate } from '../../compliance/gates/at-steps'
import { recordRefusals, type PendingRefusal } from '../../compliance/gates/gate'
import { inspectorOf, mayOn, signerOf, finalWorkOrder, type FinalHeader, type Inspector } from '../../quality/final/access'
import { checkWayOf, netReleasedOf, releasedBaskets, standingChecksOf, type StandingCheck } from '../../quality/final/basket-check'
import { cellGate, documentBlockers, madeInItalian, makerCheck, MakerRefusedError, ReleaseRefusedError, type Identity } from '../../quality/final/facts'
import { decideInCommand, openInCommand } from '../../quality/final/inspections'
import { preRead, releaseInCommand, type PreRead, type ReleaseMay } from '../../quality/final/releases'
import { lockRelease, makersOf, readInspection, type Makers } from '../../quality/final/store'
import { whoClears } from '../../quality/final/who-clears'
import { bundleFlowOf } from '../bundles/flow'
import { lockBundleForScan, readBundle, type BundleRow } from '../bundles/store'
import { readTicks } from '../checklists/store'
import { basketStepsAt, ticksThatCount, type BasketStep } from '../checklists/tiles'
import { mayScan, refuse, ScanRefusedError, systemView } from '../scans/access'
import { floorSender, officeSender, reportInCommand, startsWorkOrder } from '../scans/scans'
import { workStationOf, lockBundleScans, readBundleScans, readHeader, readOperations, scanWorkOrderLock, siteTimeZone, type Reader } from '../scans/store'
import { gatedLabel, labelBasketInCommand, pdfOf, printLines, type PrintedLine } from '../serials/labels'
import { AS_PDF, assertFloorReady, dpiOf, forWhomOf, isPdf, pressPrinter, type LabelTarget } from '../serials/facts'
import { labelStopOf, labelWhyOf, type LabelStop } from '../serials/stop'
import { readCells } from '../serials/store'
import type { Paper, PassAndReleaseAnswer, PassAndReleaseBody, PassManyBody } from './check-once-contract'
import { clearsIt, lacksOf, paperLanguagesOf, papersOf } from './check-state'
import { readBasket } from './read'
import { NOT_A_BASKET_WORDS, readEdits, readMoves } from './store'
import { madeAlone, switchWouldHelp } from '../../quality/final/alone'

/**
 * The final check of one basket in ONE press (contract: ./check-once-contract.ts). It looks first, then does — and it does with the same
 * functions as the separate commands: the scans' report (or the second Done of a basket that came back), the inspection opened and signed
 * (quality/final), the garment labels (production/serials), the release. One command, one transaction, one signature.
 *
 *   the look        everything that may stop the press, before the PIN or the code is asked: the wall, the rights (record a check and
 *                   release garments; no right to move baskets), the basket at the quality step, the nine points answered by the person
 *                   who signs (their own ticks since the basket was last sent back; in the office the points of the request), who made
 *                   the garments. Goods on a sampling plan, or with a check of the whole order under way, are finished on its page.
 *   behind the lock the basket is read again (one scan, move or route edit of a basket at a time): where it stands, its newest move, its
 *                   garments and the check that stands must be what was looked at, else nothing is written and the words say so.
 *   how many        the garments that reached the step and that its own later reports still call good (quality/release garmentsAtCheck): what
 *                   Packing found bad before the basket came back is neither signed nor released.
 *   all fine        released. A paper, a label or the second person a rule asks for is missing: the step's report and the signed check
 *                   stand, nothing is released, and the answer says what is missing and who can clear it. Nothing half-done: the next
 *                   press on the basket (theirs or another's) does the labels and the release from the signed check.
 *   the record      an inspection of this basket: its lot is the basket's garments, every one looked at; its checklist holds exactly the
 *                   answers given. A fault passed over is kept with its words, and a second person releases (the release's own rule).
 *   a repeat        the same press again answers the first one's result: nothing is written twice. It is never kept for later by a phone
 *                   without a connection: a signature is given now or not at all.
 */

export const PASS_COMMAND = 'production.baskets.passAndRelease'

type Sign = () => void | Promise<void>

const NOTHING_PASSED: ReleaseMay = () => ({ papers: false, labelsOutside: false, unpassed: false, overCell: false })
/** The press says why its garments go without a label printed here: that check, and no other, is passed with its reason. */
const WITHOUT_LABEL: ReleaseMay = (tracking) => ({ papers: false, labelsOutside: tracking === 'BATCH', unpassed: false, overCell: false })

const keyOf = (context: Inspector, clientEventId: string): string => (context.audience === 'floor' ? `${context.deviceId}.${clientEventId}` : `office.${clientEventId}`)

/** One part of the press, audited under the name its own command has. */
const partOf = (tools: CommandTools, action: string): CommandTools => ({ ...tools, audit: (entry) => tools.audit({ action, ...entry }) })

/** The basket as it stands: its own route, its place, its garments, the check that still speaks of it. Read by the look, and again behind the lock. */
async function basketNow(db: Reader, header: Pick<FinalHeader, 'id'>, bundle: BundleRow) {
  const operations = await readOperations(db, header.id)
  const flow = await bundleFlowOf(db, bundle, operations, standingScans(await readBundleScans(db, bundle.id)))
  const moves = (await readMoves(db, [bundle.id])).get(bundle.id) ?? []
  const route = basketRoute(operations, (await readEdits(db, [bundle.id])).get(bundle.id) ?? [])
  const place = basketPlace(route, flow.standing, bundle.id, moves)
  const checked = checkedBasketOf(bundle.id, route, moves)
  const good = checked.passStepId === null ? flow.quantity : garmentsAtCheck(bundle, route, checked.passStepId, flow)
  return { flow, moves, route, place, good, passStepId: checked.passStepId, check: (await standingChecksOf(db, [checked])).get(bundle.id) ?? null, released: (await releasedBaskets(db, [bundle.id])).has(bundle.id), out: await netReleasedOf(db, bundle.id) }
}
type BasketNow = Awaited<ReturnType<typeof basketNow>>

/** What must be the same behind the lock as it was in the look. */
const markOf = (now: BasketNow): string => JSON.stringify([now.place.operationId, now.passStepId, lastMove(now.moves)?.id ?? null, now.flow.quantity, now.good, now.check?.inspectionId ?? null, now.check?.release?.id ?? null, now.released, now.out])

interface Looked {
  readonly mark: string
  readonly context: Inspector
  readonly header: FinalHeader
  readonly bundle: BundleRow
  readonly garments: number
  /** PASS: the basket stands at the quality step and is not checked. RELEASE: its check is signed, its release waits. */
  readonly stage: { readonly kind: 'PASS'; readonly operationId: string; readonly answers: CheckAnswers & { ok: true }; readonly ownSteps: readonly { readonly code: string; readonly points: readonly string[] }[] } | { readonly kind: 'RELEASE'; readonly check: StandingCheck }
  readonly identity: Identity
  readonly pre: PreRead
  readonly stationId: string | null
  readonly timeZone: string
  readonly printer: { readonly printer: LabelTarget | null; readonly refusal: Awaited<ReturnType<typeof pressPrinter>>['refusal'] }
  readonly forWhom: Awaited<ReturnType<typeof forWhomOf>>
  readonly labels: LabelGate
  /** Why these garments get no label now; what no reason passes comes first. */
  readonly labelStop: LabelStop | null
  /** A compliance requirement that refuses the release today (asked beside the release's own checks), and what is recorded of it. */
  readonly compliance: { readonly wait: ReleaseWait | null; readonly pending: readonly PendingRefusal[] }
}

/** The basket as this person may reach it with the right to release garments; another site's, customer's or a restricted one is unknown. */
async function reached(caller: CommandCaller, context: Inspector, bundleId: string): Promise<{ readonly bundle: BundleRow; readonly header: FinalHeader }> {
  const bundle = await caller.withClient((db: Reader) => readBundle(db, bundleId))
  if (!bundle || (context.audience === 'floor' && bundle.siteId !== context.siteId)) throw new NotFoundError(NOT_A_BASKET_WORDS)
  const header = await finalWorkOrder(caller, bundle.workOrderId, QUALITY_GARMENTS_RELEASE, NOT_A_BASKET_WORDS, 'UNKNOWN')
  if (context.audience === 'floor') {
    const view = await readBasket(caller, bundle.id)
    if (view.restricted !== null) throw new NotFoundError(NOT_A_BASKET_WORDS)
    await assertFloorReady(caller, header.siteId)
  }
  return { bundle, header }
}

/** The office's points as answers: each named once, good or not on the garment. */
const marksOf = (marks: readonly string[]): PointAnswers => new Map(marks.map((mark) => (mark.startsWith(NOT_ON_IT) ? [mark.slice(NOT_ON_IT.length), null] : [mark, true])))

/** The step's own list, looked at in the office: a step whose points are all answered, or one the person named. */
function lookedAt(steps: readonly BasketStep[], answers: PointAnswers, faults: ReadonlySet<string>, named: ReadonlySet<string>): { code: string; points: string[] }[] {
  return steps.flatMap((step) => {
    if (step.tile || step.photo) return []
    if (!step.points) return named.has(step.code) ? [{ code: step.code, points: [] }] : []
    if (!step.points.every((point) => answers.has(point) || faults.has(point))) return []
    return [{ code: step.code, points: step.points.filter((point) => answers.has(point)).map((point) => (answers.get(point) === null ? `${NOT_ON_IT}${point}` : point)) }]
  })
}

/** The reason somebody typed (read as the system: the floor has no history) when the work went out without a label (work-orders/release-overrides NO_LABEL); null: none was typed. */
async function whyNoLabel(db: Reader, workOrderId: string): Promise<string | null> {
  const rows = await db.auditLog.findMany({ where: { recordType: 'WorkOrder', recordId: workOrderId }, select: { after: true }, orderBy: [{ at: 'desc' }], take: 50 })
  for (const { after } of rows) {
    const passed = (after as { overridden?: { codes?: readonly string[]; reason?: string } } | null)?.overridden
    if (passed?.codes?.includes('NO_LABEL')) return passed.reason && passed.reason !== TICKED_WORDS ? passed.reason : null
  }
  return null
}

async function look(caller: CommandCaller, context: Inspector, bundleId: string, body: PassAndReleaseBody): Promise<Looked> {
  const { bundle, header } = await reached(caller, context, bundleId)
  const facts = await caller.withClient(async (db: Reader) => {
    return { ...(await basketNow(db, header, bundle)), makers: await makersOf(db, header.id), stationId: context.audience === 'floor' ? await workStationOf(db, context.deviceId) : null, timeZone: await siteTimeZone(db, header.siteId) }
  })
  if (facts.check?.release) refuse(releasedAlreadyRefusal(bundle.code))
  if (facts.released) refuse(releasedBasketRefusal(bundle.code))

  const inspection = facts.check ? await caller.withClient((db: Reader) => readInspection(db, facts.check!.inspectionId)) : null
  const pre = await preRead(caller, header, inspection)
  const identity = pre.releaser
  const maker = makerCheck(identity, facts.makers, header.number)
  // Alone in the company, a garment that does not protect (quality/final/alone): who made it looks at it too, and the records say so.
  const alone = (maker.made || facts.makers.unnamed) && (await caller.withClient((db: Reader) => madeAlone(db, { identity, workOrderIds: [header.id], permission: QUALITY_INSPECTIONS_RECORD })))
  if (maker.made && !alone) throw new MakerRefusedError(maker.words, madeInItalian(header.number), await caller.withClient((db: Reader) => switchWouldHelp(db, { identity, workOrderId: header.id, permission: QUALITY_INSPECTIONS_RECORD })))

  /** The stage, once it is known whether the garments have their label. */
  let stageOf: (labelToCome: boolean) => Looked['stage']
  let garments: number
  if (facts.check && inspection) {
    const check = facts.check
    stageOf = () => ({ kind: 'RELEASE', check })
    garments = inspection.lotSize
  } else {
    if (!mayOn(context, QUALITY_INSPECTIONS_RECORD, header) || (context.audience === 'floor' && !mayScan(context, PRODUCTION_SCAN, header))) throw new ForbiddenError("This needs a right your role does not hold over the work order's company and site.", 'Per questo serve un permesso che il tuo ruolo non ha per la società e lo stabilimento di questo ordine di lavoro.')
    const operationId = facts.passStepId
    if (!operationId || facts.place.operationId !== operationId || (body.workOrderOperationId !== undefined && body.workOrderOperationId !== operationId)) return refuse(notAtTheCheckRefusal(bundle.code))
    const at = await caller.withClient((db: Reader) => basketStepsAt(db, { workOrder: header, route: facts.route, operationId, bundleId: bundle.id, moves: facts.moves }))
    if (at.way?.way !== 'TILES') return refuse(onItsPageRefusal(bundle.code, at.way?.way === 'PAGE' ? at.way.why : 'PLAN'))
    const ticks = ticksThatCount(at, await caller.withClient((db: Reader) => readTicks(db, bundle.id, operationId)))
    // What this garment has not was never asked: the record says so, whatever a screen from before sends.
    const ticked = withNotOnIt(context.audience === 'floor' ? pointsTicked(at.steps, ticks, context.actorId) : marksOf(body.points ?? []), at.notOnIt)
    const noLabel = header.labelTemplateId === null ? noLabelNote(await systemView(caller).withClient((db: Reader) => whyNoLabel(db, header.id))) : null
    if (facts.makers.unnamed && body.notMakerStatement !== true && !alone) return refuse(statementRefusal(bundle.code))
    if (facts.good < 1) return refuse(nothingToCheckRefusal(bundle.code))
    // Its release was taken back while a part of it is on a shipment: what is still in the house is looked at, and released again.
    garments = facts.good - facts.out
    if (garments < 1) return refuse(releasedBasketRefusal(bundle.code))
    stageOf = (labelToCome) => {
      // Without a label nobody can look at one: the record says that it is not there, and why, whatever was ticked of its points. A fault of a point
      // the law asks for is still no pass, unless the order went out without a label at all.
      const notThere: NotThere | null = labelToCome ? { codes: LABEL_POINTS, note: noLabel ?? labelToComeNote } : null
      const answered = notThere ? labelStillToCome(ticked) : ticked
      // A fault somebody wrote on a point is kept, also on one that this garment was not asked (two products checked together).
      const named = new Set((body.faults ?? []).map((fault) => fault.code))
      const answers = checkAnswers(answered, (body.faults ?? []).filter((fault) => noLabel === null || !notThere?.codes.includes(fault.code)), [...notAsked(at.notOnIt.filter((code) => !named.has(code))), ...(notThere ? [notThere] : [])])
      if (!answers.ok) return refuse(pointsOpenRefusal(bundle.code, answers.message, answers.fix))
      if (answers.faults.length > 0 && !mayOn(context, QUALITY_INSPECTIONS_OVERRIDE, header)) {
        return refuse(pointsOpenRefusal(bundle.code, said('your role does not pass a garment over a point that is not good.', 'il tuo ruolo non può passare un capo con un punto che non va.'), said('Press Not good, or ask who may.', 'Premi Non va bene, o chiedi a chi può.')))
      }
      const ownSteps = context.audience === 'office' ? lookedAt(at.steps, answered, new Set(answers.faults.map((fault) => fault.code)), new Set(body.steps ?? [])) : []
      // The step's own list holds its Done (the report's rule): said before the signature.
      const held = checklistHold(openSteps(at.steps.filter((step) => !step.tile && !ownSteps.some((own) => own.code === step.code)), ticks), { bundleCode: bundle.code })
      if (held) return refuse(held)
      return { kind: 'PASS', operationId, answers, ownSteps }
    }
  }

  const printer = await pressPrinter(caller, header, body.printerId)
  const forWhom = await forWhomOf(caller, header, (await caller.withClient((db: Reader) => readCells(db, header.id))).filter((cell) => cell.id === bundle.workOrderSizeId))
  const labels = await labelPrintGate(caller, gatedLabel(header), [bundle.workOrderSizeId])
  const gate = await caller.withClient(async (db: Reader) =>
    cellGate(db, { tenantId: context.tenantId, header, cellId: bundle.workOrderSizeId, basketId: bundle.id, inspection, quantity: garments, serialIds: [], releaser: identity, inspector: inspection ? pre.inspector : identity, documents: pre.documents ?? (await documentBlockers(db, header)), certificates: pre.certificates, today: businessDate(serverClock.now()), makers: facts.makers }),
  )
  const compliance = await finalReleaseGate(caller, gatedLabel(header), bundle.workOrderSizeId, { certificateRefusal: gate.certificate.allowed ? null : gate.facts.certificate.words })
  const pending = [...compliance.pending, ...(compliance.refusal?.gateRefusals ?? [])]
  const wait: ReleaseWait | null = compliance.refusal ? { code: 'COMPLIANCE', message: compliance.refusal.message, fix: said('Add what is missing (Rules and papers), then release the basket.', 'Aggiungi quello che manca (Regole e documenti), poi rilascia il cesto.') } : null
  const labelStop = await labelStopOf(caller, header, { cellId: bundle.workOrderSizeId, tracking: gate.facts.tracking, printer: printer.refusal, dpi: dpiOf(printer.printer), forWhom, gate: labels, certificateSaid: !gate.certificate.allowed })
  const stage = stageOf(labelStillToPrint(gate.facts, garments) && !saysItIsOnIt(body.override?.reason))
  // A press that only releases does all of it or nothing: what still stops it is said before the signature.
  if (stage.kind === 'RELEASE') {
    const open = releaseWaits(gate.checks)
    if (open.length > 0 || compliance.refusal) await recordRefusals(caller, pending, keyOf(context, body.clientEventId))
    if (open.length > 0) throw new ReleaseRefusedError(gate.checks.filter((check) => open.some((entry) => entry.code === check.code)))
    if (compliance.refusal) throw compliance.refusal
    if (labelStop && labelsMissing(gate.facts, garments) && !goesWithoutLabel(gate.facts.tracking, labelStop.wait, body.override)) {
      const { refusal } = labelStop
      const pass = waitPassedBy('LABELS', gate.facts.tracking, labelStop.wait)
      throw pass ? new OverrideNeededError([{ code: pass, words: refusal.message, overridable: true }]) : new ReleaseRefusedError([{ code: 'LABELS', state: 'OPEN', message: refusal.message, fix: refusal.fix }])
    }
  }
  return { mark: markOf(facts), context, header, bundle, garments, stage, identity, pre, stationId: facts.stationId, timeZone: facts.timeZone, printer, forWhom, labels, labelStop, compliance: { wait, pending } }
}

interface Passed {
  readonly bundleId: string
  readonly code: string
  readonly workOrderId: string
  readonly garments: number
  readonly resumed: boolean
  readonly inspection: { readonly id: string; readonly number: string | null }
  readonly release: { readonly id: string; readonly number: string | null; readonly releasedAt: string } | null
  readonly waits: { readonly code: ReleaseWait['code']; readonly message: string; readonly fix: string; readonly papers?: readonly Paper[]; readonly languages?: readonly string[]; readonly lacks?: readonly { readonly paper: Paper; readonly languages: readonly string[] }[]; readonly pass?: string | null; readonly label?: LabelWait | null; readonly labelWhy?: LabelRefusal['why'] }[]
  readonly scanId: string | null
  readonly printerId: string | null
  /** The labels are a PDF (./../serials/garment-pdf); absent on a receipt from before. */
  readonly pdf?: boolean
  readonly printed: PrintedLine[]
}

/** The step's own list, looked at by the office person: one tick each, naming no worker, station or device. */
async function tickOwnSteps(tools: CommandTools, seen: Looked, stage: Looked['stage'] & { kind: 'PASS' }): Promise<void> {
  const { bundle, header, context } = seen
  for (const step of stage.ownSteps) {
    const id = newId()
    await tools.tx.operationChecklistResult.create({
      data: { id, siteId: header.siteId, workOrderId: header.id, workOrderOperationId: stage.operationId, bundleId: bundle.id, stepCode: step.code, outcome: 'DONE', points: [...step.points], serverTime: tools.now, createdById: context.actorId },
      select: { id: true },
    })
    tools.audit({ action: 'production.tickChecklistStep', recordType: 'OperationChecklistResult', recordId: id, companyId: header.companyId, siteId: header.siteId, after: { workOrderId: header.id, bundleId: bundle.id, operationId: stage.operationId, stepCode: step.code, outcome: 'DONE', points: step.points, by: 'OFFICE' } })
  }
}

/** The report, the check opened and the check signed: the same functions as their own commands, in this one's transaction. */
async function passInCommand(tools: CommandTools, seen: Looked, stage: Looked['stage'] & { kind: 'PASS' }, makers: Makers, body: PassAndReleaseBody): Promise<{ readonly inspectionId: string; readonly scanId: string | null }> {
  const { context, header, bundle, garments, identity } = seen
  await scanWorkOrderLock(tools.tx, context.tenantId, header.id)
  await tickOwnSteps(tools, seen, stage)
  const sender = context.audience === 'floor' ? floorSender(context) : officeSender(context, header.siteId)
  const report = await reportInCommand(partOf(tools, 'production.reportScan'), {
    sender,
    bundle,
    scanned: bundle.code,
    input: { clientScanId: body.clientEventId, bundleId: bundle.id, workOrderOperationId: stage.operationId, good: garments },
    lines: [],
    counts: { good: garments, scrap: 0, rework: 0 },
    deviceTime: null,
    stationId: seen.stationId,
    timeZone: seen.timeZone,
    track: undefined,
    officeCheck: context.audience === 'office',
    // Its check is signed below, in the same command.
    inspected: true,
  })
  // Every garment of the basket is looked at: the sample is the lot, and no defect is accepted.
  const opened = await openInCommand(
    partOf(tools, 'quality.inspection.open'),
    { context, header, identity, assignee: { userId: null, workerId: null }, dueAt: null, bundleId: bundle.id, makers },
    { workOrderId: header.id, lotSize: garments, sampleSize: garments, inspectionLevel: '100 %', aqlMajor: '0', aqlMinor: '0', acceptMajor: 0, acceptMinor: 0 },
  )
  const { version } = (await readInspection(tools.tx, opened.id))!
  const faults = stage.answers.faults.map((fault) => `${CHECKLIST_ITEMS.find((item) => item.code === fault.code)?.words ?? fault.code}: ${fault.note}`)
  await decideInCommand(
    partOf(tools, 'quality.inspection.decide'),
    { context, header, inspectionId: opened.id, binding: null, photoCounts: new Map(), identity, may: { softChecks: mayOn(context, QUALITY_INSPECTIONS_OVERRIDE, header) }, makers },
    { version, result: 'PASS', checklist: stage.answers.answers, ...(faults.length > 0 ? { overrideReason: faults.join(' · ') } : {}), ...(body.notMakerStatement !== undefined ? { notMakerStatement: body.notMakerStatement } : {}) },
  )
  return { inspectionId: opened.id, scanId: 'id' in report ? report.id : null }
}

async function pressInCommand(tools: CommandTools, seen: Looked, body: PassAndReleaseBody): Promise<Passed> {
  const { tx, now } = tools
  const { context, header, bundle, garments, identity, stage } = seen
  await scanWorkOrderLock(tx, context.tenantId, header.id)
  const locked = await lockBundleForScan(tx, bundle.id)
  if (!locked || locked.bundle.status !== 'ACTIVE') return refuse(notAtTheCheckRefusal(bundle.code))
  await lockBundleScans(tx, context.tenantId, locked.bundle.siteId, bundle.id)
  const stands = await basketNow(tx, header, (await readBundle(tx, bundle.id))!)
  if (stands.released) refuse(releasedAlreadyRefusal(bundle.code))
  if (markOf(stands) !== seen.mark) refuse(changedMeanwhileRefusal(bundle.code))
  // An inspection of the whole order opened since the look: it checks this basket now, and one basket has one check.
  if (stage.kind === 'PASS' && (await checkWayOf(tx, header, bundle.id)).way !== 'TILES') refuse(changedMeanwhileRefusal(bundle.code))
  // Who made the garments, read ONCE behind the lock for every rule of this press; the database asks its own at the signature and the release.
  const makers = await makersOf(tx, header.id)
  let inspectionId: string
  let scanId: string | null = null
  if (stage.kind === 'PASS') ({ inspectionId, scanId } = await passInCommand(tools, seen, stage, makers, body))
  else inspectionId = stage.check.inspectionId
  await lockRelease(tx, context.tenantId, header.id)

  const inspection = (await readInspection(tx, inspectionId))!
  const pre: PreRead = stage.kind === 'PASS' ? { ...seen.pre, inspector: identity } : seen.pre
  const gate = await cellGate(tx, {
    tenantId: context.tenantId,
    header,
    cellId: bundle.workOrderSizeId,
    inspection,
    quantity: garments,
    serialIds: [],
    releaser: identity,
    inspector: pre.inspector,
    documents: pre.documents ?? (await documentBlockers(tx, header)),
    certificates: pre.certificates,
    today: businessDate(now),
    makers,
  })
  let waits: (ReleaseWait & { readonly label?: LabelWait; readonly labelWhy?: LabelRefusal['why'] })[] = [...releaseWaits(gate.checks), ...(seen.compliance.wait ? [seen.compliance.wait] : [])]
  let printed: PrintedLine[] = []
  let release: Passed['release'] = null
  if (waits.length === 0) {
    const labelled = await labelBasketInCommand(partOf(tools, 'production.printGarmentLabels'), {
      workOrderId: header.id,
      bundleId: bundle.id,
      cellId: bundle.workOrderSizeId,
      garments,
      printer: seen.printer.printer,
      noPrinter: seen.printer.refusal,
      forWhom: seen.forWhom,
      compliance: seen.labels,
    })
    printed = labelled.printed
    // What no reason passes is said before what one does: a printer that is away never hides the certificate.
    const refused = labelled.refusal ? { refusal: labelled.refusal, wait: labelWaitOf(labelled.refusal, header.labelTemplateId !== null) } : null
    const stop = refused && seen.labelStop && !labelMayWait(seen.labelStop.wait) ? seen.labelStop : refused
    const without = stop !== null && goesWithoutLabel(gate.facts.tracking, stop.wait, body.override)
    if (stop && !without) waits = [{ code: 'LABELS', message: stop.refusal.message, fix: stop.refusal.fix, label: stop.wait, ...(stop.refusal.why ? { labelWhy: stop.refusal.why } : {}) }]
    else {
      const made = await releaseInCommand(partOf(tools, 'quality.garments.release'), { context, header, pre, may: without ? WITHOUT_LABEL : NOTHING_PASSED, makers }, { ...(without ? { override: body.override } : {}), inspectionId, workOrderSizeId: bundle.workOrderSizeId, quantity: garments, ...(labelled.serialIds.length > 0 ? { serialIds: labelled.serialIds } : {}) })
      release = { id: made.id, number: made.number, releasedAt: toUtcIso(now) }
    }
  }
  if (!release && stage.kind === 'RELEASE') throw new ReleaseRefusedError(waits.map((wait) => ({ code: wait.code === 'COMPLIANCE' ? 'CERTIFICATE' : wait.code, state: 'OPEN', message: wait.message, fix: wait.fix })))
  if (!release) {
    tools.emit({
      type: 'quality.release_waits',
      subject: inspectionId,
      companyId: header.companyId,
      siteId: header.siteId,
      payload: { inspectionId, workOrderId: header.id, number: header.number, partyId: header.partyId, bundleId: bundle.id, code: bundle.code, waits: waits.map((wait) => wait.code) },
    })
  }
  tools.audit({
    recordType: 'Bundle',
    recordId: bundle.id,
    companyId: header.companyId,
    siteId: header.siteId,
    after: { workOrderId: header.id, code: bundle.code, garments, inspectionId, releaseId: release?.id ?? null, ...(waits.length > 0 ? { waits: waits.map((wait) => wait.code) } : {}), resumed: stage.kind === 'RELEASE' },
  })
  return {
    bundleId: bundle.id,
    code: bundle.code,
    workOrderId: header.id,
    garments,
    resumed: stage.kind === 'RELEASE',
    inspection: { id: inspectionId, number: inspection.number },
    release,
    waits: waits.map(({ code, message, fix, label, labelWhy }) => ({ code, message, fix, papers: papersOf(code, gate), languages: paperLanguagesOf(code, gate), lacks: lacksOf(code, gate), pass: waitPassedBy(code, gate.facts.tracking, label), label: label ?? null, ...(labelWhy ? { labelWhy } : {}) })),
    scanId,
    printerId: seen.printer.printer?.id ?? null,
    pdf: seen.printer.printer !== null && isPdf(seen.printer.printer),
    printed,
  }
}

/** What the press did, with who can clear what the release waits for. The labels go on the printer after the commit (a resend: once). */
async function answerOf(caller: CommandCaller, context: Inspector, passed: Passed, replayed: boolean): Promise<PassAndReleaseAnswer> {
  const header = await finalWorkOrder(caller, passed.workOrderId, QUALITY_GARMENTS_RELEASE, NOT_A_BASKET_WORDS, 'UNKNOWN')
  let problem: string | null = null
  let pdf: string[] = []
  if (passed.printed.length > 0 && (passed.printerId !== null || passed.pdf)) {
    const { printer } = passed.printerId === null ? { printer: AS_PDF } : await pressPrinter(caller, header, passed.printerId).catch(() => ({ printer: null }))
    const lines = printer ? await printLines(caller, header, printer, passed.printed) : []
    if (printer) pdf = pdfOf(printer, lines)
    problem = printer ? (lines.flatMap((line) => [line.problem ?? null, ...line.serials.map((serial) => serial.problem ?? null)]).find((words) => words !== null) ?? null) : 'The label printer is not there any more: print the labels again on another one.'
  }
  const signer = signerOf(context)
  const people =
    passed.waits.length === 0
      ? new Map()
      : await systemView(caller).withClient((db: Reader) =>
          whoClears(
            db,
            { tenantId: context.tenantId, workOrderId: header.id, number: header.number, companyId: header.companyId, siteId: header.siteId, partyId: header.partyId },
            { inspectionId: passed.inspection.id, inspector: { userIds: new Set(signer.userId ? [signer.userId] : []), workerIds: new Set(signer.workerId ? [signer.workerId] : []) }, codes: passed.waits.map((wait) => wait.code), reader: context.audience === 'floor' ? 'FLOOR' : 'OFFICE', now: serverClock.now() },
          ),
        )
  return {
    bundleId: passed.bundleId,
    code: passed.code,
    garments: passed.garments,
    released: passed.release !== null,
    resumed: passed.resumed,
    inspection: passed.inspection,
    release: passed.release,
    waits: passed.waits.map((wait) => {
      const who = people.get(wait.code)
      return { ...wait, paper: isPaperWait(wait.code), ...waitInItalian(wait), people: who?.people ?? [], toldAt: who?.toldAt ? toUtcIso(who.toldAt) : null, mine: clearsIt(context, wait.code, header), styleId: header.styleId, papers: [...(wait.papers ?? [])], languages: [...(wait.languages ?? [])], lacks: (wait.lacks ?? []).map(({ paper, languages }) => ({ paper, languages: [...languages] })), pass: wait.pass ?? null, label: wait.label ?? null, labelWhy: labelWhyOf(wait.labelWhy) }
    }),
    labels: { printed: passed.printed.reduce((sum, line) => sum + line.count, 0), problem, pdf },
    replayed,
  }
}

/** What the same press did before (a resend after a lost answer): its own receipt, this person's. */
async function pressedBefore(caller: CommandCaller, context: Inspector, bundleId: string, key: string): Promise<Passed | null> {
  const receipt = await caller.withClient((db: Reader) => db.idempotencyReceipt.findFirst({ where: { scope: PASS_COMMAND, key, actorId: context.actorId }, select: { response: true } }))
  const result = (receipt?.response as { readonly result?: Passed } | null | undefined)?.result
  return result && result.bundleId === bundleId ? result : null
}

async function pressed(caller: CommandCaller, context: Inspector, seen: Looked, body: PassAndReleaseBody, key: string): Promise<PassAndReleaseAnswer> {
  try {
    const { result, replayed } = await command(caller, { name: PASS_COMMAND, idempotencyKey: key, input: { bundleId: seen.bundle.id, ...body } }, (tools) => pressInCommand(tools, seen, body))
    if (!replayed) {
      if (result.scanId !== null) {
        const workOrder = await caller.withClient((db: Reader) => readHeader(db, result.workOrderId))
        if (workOrder) await startsWorkOrder(caller, workOrder, result.scanId)
      }
      if (result.release === null) await recordRefusals(caller, seen.compliance.pending, key)
    }
    return answerOf(caller, context, result, replayed)
  } catch (error) {
    // The same press twice at once: the second waited for the first one's locks and found its work done.
    const first = error instanceof ScanRefusedError ? await pressedBefore(caller, context, seen.bundle.id, key) : null
    if (first) return answerOf(caller, context, first, true)
    throw error
  }
}

/** A check as most of them are: this person looked, every point is good or not on the garment, nothing is passed with a reason, and the records name
 * every maker (else they sign that they made none of it: a sentence of its own, with its own PIN). */
const isNormalCheck = (seen: Looked, body: PassAndReleaseBody): boolean => seen.stage.kind === 'PASS' && seen.stage.answers.faults.length === 0 && !body.override && body.notMakerStatement !== true

/** POST /production/baskets/:bundleId/pass-and-release (see the file's head). */
export async function passAndRelease(caller: CommandCaller, bundleId: string, body: PassAndReleaseBody, options: { readonly sign: Sign; /** The signature of a normal check (left out: as every other). */ readonly signCheck?: Sign }): Promise<PassAndReleaseAnswer> {
  const context = inspectorOf(caller)
  const key = keyOf(context, body.clientEventId)
  const before = await pressedBefore(caller, context, bundleId, key)
  if (before) return answerOf(caller, context, before, true)
  const seen = await look(caller, context, bundleId, body)
  await (isNormalCheck(seen, body) ? (options.signCheck ?? options.sign) : options.sign)()
  return pressed(caller, context, seen, body, key)
}

/** A refusal of one basket as the list shows it: its code (the first issue's), its words and what to do. */
function problemOf(error: unknown): { code: string; message: string; messageIt?: string; fix: string | null; fixIt?: string } {
  const both = (code: string, message: string, fix: string | null, known?: string) => {
    const messageIt = known ?? bothOf(message)?.it
    const fixIt = fix === null ? undefined : bothOf(fix)?.it
    return { code, message, ...(messageIt ? { messageIt } : {}), fix, ...(fixIt ? { fixIt } : {}) }
  }
  if (error instanceof ScanRefusedError) return both(error.refusal.code, error.refusal.message, error.refusal.fix)
  if (isDomainError(error)) return both(error.issues?.[0]?.path ?? error.code, error.message, error.issues?.[1]?.message ?? null, error.words?.it)
  throw error
}

/** POST /production/baskets/pass-and-release (the office): one signature, then each basket its own act; one that is refused holds up no other. */
export async function passMany(caller: CommandCaller, body: PassManyBody, options: { readonly sign: Sign }) {
  const context = inspectorOf(caller)
  if (context.audience !== 'office') throw new ForbiddenError()
  const results: { bundleId: string; answer: PassAndReleaseAnswer | null; problem: ReturnType<typeof problemOf> | null }[] = []
  let signed = false
  for (const { bundleId, ...basket } of body.baskets) {
    try {
      const answer = await passAndRelease(caller, bundleId, basket, {
        sign: async () => {
          if (!signed) await options.sign()
          signed = true
        },
      })
      results.push({ bundleId, answer, problem: null })
    } catch (error) {
      // The code that is not given yet stops the whole list (the first signature asks for it); after it, only this basket.
      if (!signed && isDomainError(error) && error.issues?.some((entry) => entry.path === 'stepUp')) throw error
      results.push({ bundleId, answer: null, problem: problemOf(error) })
    }
  }
  return { results }
}
