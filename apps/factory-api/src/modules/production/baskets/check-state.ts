import { businessDate, toUtcIso } from '@nexus/factory-domain/core/time'
import { isDomainError, said } from '@nexus/factory-domain/core/errors'
import { isUuid } from '@nexus/factory-domain/core/ids'
import { basketRoute } from '@nexus/factory-domain/production/baskets/route'
import { standingScans } from '@nexus/factory-domain/production/scans/rules'
import { QUALITY_GARMENTS_RELEASE, QUALITY_INSPECTIONS_RECORD } from '@nexus/factory-domain/quality/final/permissions'
import { passStepOf } from '@nexus/factory-domain/quality/final/tiles'
import type { LabelRefusal } from '@nexus/factory-domain/production/serials/rules'
import { clearedBy, garmentsAtCheck, isPaperWait, labelsMissing, labelStillToPrint, releaseWaits, releaseWaitsAhead, waitPassedBy, type LabelWait, type ReleaseWait, waitInItalian } from '@nexus/factory-domain/quality/release/basket'
import { QUALITY_INSPECTIONS_OVERRIDE } from '@nexus/factory-domain/shipping/overrides/permissions'
import type { CommandCaller } from '../../../core/command'
import { serverClock } from '../../../core/time'
import { finalReleaseGate } from '../../compliance/gates/at-steps'
import { withOwnLabel } from '../../compliance/labels/own-label'
import { inspectorOf, mayOn, type FinalHeader, type Inspector } from '../../quality/final/access'
import { netReleasedOf, type StandingCheck } from '../../quality/final/basket-check'
import { cellGate, documentBlockers, madeAny, type CellGate, type Identity } from '../../quality/final/facts'
import { preRead } from '../../quality/final/releases'
import { makersOf, readInspection, type Makers } from '../../quality/final/store'
import { whoClears } from '../../quality/final/who-clears'
import { systemView } from '../scans/access'
import { bundleFlowOf } from '../bundles/flow'
import { readBundle } from '../bundles/store'
import { readBundleScans, readOperations, type Reader } from '../scans/store'
import { dpiOf, pressPrinter } from '../serials/facts'
import { gatedLabel } from '../serials/labels'
import { labelStopOf, labelWhyOf } from '../serials/stop'
import { LABEL_HEADER } from '../serials/store'
import { needSecondPerson } from './check-list-store'
import { PAPERS, type Paper } from './check-once-contract'
import type { CheckStanding, CheckRights } from './check-state-contract'
import { readEdits } from './store'
import { madeAlone } from '../../quality/final/alone'
import { callerIdentity } from '../../quality/final/inspections'

/**
 * The final check of a basket as a screen shows it (the basket's page, the phone's home, the office's Quality check): what this reader may
 * do, the check that stands, its release — or what the release waits for now, and who can clear it. The same gate the press asks
 * (quality/final cellGate, the compliance gate), read, never remembered: a paper added a minute ago waits for nobody any more.
 */

export const readFinalHeader = async (db: Reader, workOrderId: string): Promise<FinalHeader | null> => (isUuid(workOrderId) ? withOwnLabel(db, await db.workOrder.findUnique({ where: { id: workOrderId }, select: { ...LABEL_HEADER, partyId: true } })) : null)

/** The garments a press at the quality step would sign (quality/release garmentsAtCheck, as ./check-once.ts reads it), for a basket the caller has not read. */
export async function garmentsNow(db: Reader, bundleId: string): Promise<number> {
  const bundle = (await readBundle(db, bundleId))!
  const operations = await readOperations(db, bundle.workOrderId)
  const flow = await bundleFlowOf(db, bundle, operations, standingScans(await readBundleScans(db, bundleId)))
  const route = basketRoute(operations, (await readEdits(db, [bundleId])).get(bundleId) ?? [])
  const step = passStepOf(route)
  return step ? Math.max(0, garmentsAtCheck(bundle, route, step.id, flow) - (await netReleasedOf(db, bundleId))) : flow.quantity
}

/** What stops the release beside the final check itself: the open checks' waits, and the compliance gate's own refusal. */
async function withCompliance(caller: CommandCaller, header: FinalHeader, cellId: string, gate: CellGate, open: readonly ReleaseWait[]): Promise<ReleaseWait[]> {
  const compliance = await finalReleaseGate(caller, gatedLabel(header), cellId, { certificateRefusal: gate.certificate.allowed ? null : gate.facts.certificate.words })
  return [...open, ...(compliance.refusal ? [{ code: 'COMPLIANCE' as const, message: compliance.refusal.message, fix: said('Add what is missing (Rules and papers), then release the basket.', 'Aggiungi quello che manca (Regole e documenti), poi rilascia il cesto.') }] : [])]
}

/** The people who can clear each of these, and whether this reader is one of them. */
async function peopleFor(caller: CommandCaller, header: FinalHeader, input: { readonly inspectionId: string | null; readonly inspector: Identity; readonly codes: readonly ReleaseWait['code'][] }) {
  const context = inspectorOf(caller)
  const people = await systemView(caller).withClient((db: Reader) =>
    whoClears(
      db,
      { tenantId: context.tenantId, workOrderId: header.id, number: header.number, companyId: header.companyId, siteId: header.siteId, partyId: header.partyId },
      { ...input, reader: context.audience === 'floor' ? 'FLOOR' : 'OFFICE', now: serverClock.now() },
    ),
  )
  return (code: ReleaseWait['code']) => {
    const who = people.get(code)
    return { people: who?.people ?? [], toldAt: who?.toldAt ? toUtcIso(who.toldAt) : null }
  }
}

/** This reader's own role clears it: the paper's keeper, whoever may release a lot. */
export const clearsIt = (context: Inspector, code: ReleaseWait['code'], header: FinalHeader): boolean => mayOn(context, clearedBy(code), header)

/** The papers a DOCUMENTS wait names, by their own code. */
export const papersOf = (code: ReleaseWait['code'], gate: Pick<CellGate, 'facts'>): Paper[] => (code === 'DOCUMENTS' ? PAPERS.filter((paper) => gate.facts.documents.some((document) => document.code === paper)) : [])

/** The languages those papers are not on file in (the label speaks them, so they do too); empty: there is no such paper at all. */
export const paperLanguagesOf = (code: ReleaseWait['code'], gate: Pick<CellGate, 'facts'>): string[] => (code === 'DOCUMENTS' ? [...new Set(gate.facts.documents.flatMap((document) => document.languages ?? []))] : [])

/** The same, paper by paper. */
export const lacksOf = (code: ReleaseWait['code'], gate: Pick<CellGate, 'facts'>): { paper: Paper; languages: string[] }[] =>
  papersOf(code, gate).map((paper) => ({ paper, languages: [...new Set(gate.facts.documents.filter((document) => document.code === paper).flatMap((document) => document.languages ?? []))] }))

/** A wait with, for a label, why none can be printed. */
type Wait = ReleaseWait & { readonly label?: LabelWait; readonly labelWhy?: LabelRefusal['why'] }

const waitViewOf = (context: Inspector, header: FinalHeader, gate: CellGate, wait: Wait, peopleOf: Awaited<ReturnType<typeof peopleFor>>) => ({
  ...wait,
  ...waitInItalian(wait),
  paper: isPaperWait(wait.code),
  // Who may release says why it goes without a label; who makes a label is another question, and not theirs.
  ...(wait.code === 'LABELS' ? { people: [], toldAt: null } : peopleOf(wait.code)),
  mine: clearsIt(context, wait.code, header),
  styleId: header.styleId,
  papers: papersOf(wait.code, gate),
  languages: paperLanguagesOf(wait.code, gate),
  lacks: lacksOf(wait.code, gate),
  pass: waitPassedBy(wait.code, gate.facts.tracking, wait.label),
  label: wait.label ?? null,
  labelWhy: labelWhyOf(wait.labelWhy),
})

/**
 * The label the release needs and nobody can print here now; null: it is printed, or the press prints it. Everything the print itself asks
 * is asked here: the printer, the rules for the label, and the label as it would come out.
 */
async function labelWait(caller: CommandCaller, header: FinalHeader, cellId: string, gate: CellGate, garments: number): Promise<Wait | null> {
  if (!labelsMissing(gate.facts, garments)) return null
  const printer = await pressPrinter(caller, header, undefined).catch((error: unknown) => {
    // A reader who prints no labels: their press says so itself, before the signature.
    if (isDomainError(error)) return null
    throw error
  })
  const stop = await labelStopOf(caller, header, { cellId, tracking: gate.facts.tracking, printer: printer?.refusal ?? null, dpi: dpiOf(printer?.printer), certificateSaid: !gate.certificate.allowed })
  return stop ? { code: 'LABELS', message: stop.refusal.message, fix: stop.refusal.fix, label: stop.wait, ...(stop.refusal.why ? { labelWhy: stop.refusal.why } : {}) } : null
}

/**
 * What the release of this basket would wait for if its check were signed now: the press's own gate, asked before the signature, so that a
 * person signs a sentence that is true and the paper can be added first. A label nobody can print here is among them.
 */
async function waitsAhead(caller: CommandCaller, header: FinalHeader, basket: { readonly bundleId: string; readonly workOrderSizeId: string; readonly garments: number }, makers: Makers): Promise<Pick<CheckRights, 'waits' | 'labelToCome'>> {
  const context = inspectorOf(caller)
  const pre = await preRead(caller, header, null)
  const gate = await caller.withClient(async (db: Reader) =>
    cellGate(db, { tenantId: context.tenantId, header, cellId: basket.workOrderSizeId, basketId: basket.bundleId, inspection: null, quantity: basket.garments, serialIds: [], releaser: pre.releaser, inspector: null, documents: pre.documents ?? (await documentBlockers(db, header)), certificates: pre.certificates, today: businessDate(serverClock.now()), makers }),
  )
  const label = await labelWait(caller, header, basket.workOrderSizeId, gate, basket.garments)
  const waits: Wait[] = [...(await withCompliance(caller, header, basket.workOrderSizeId, gate, releaseWaitsAhead(gate.facts, basket.garments))), ...(label ? [label] : [])]
  const labelToCome = labelStillToPrint(gate.facts, basket.garments)
  if (waits.length === 0) return { waits: [], labelToCome }
  const peopleOf = await peopleFor(caller, header, { inspectionId: null, inspector: pre.releaser, codes: waits.map((wait) => wait.code) })
  return { waits: waits.map((wait) => waitViewOf(context, header, gate, wait, peopleOf)), labelToCome }
}

/**
 * What this reader may do with a check at the quality step; `statementNeeded`: the site's records cannot tell who made the garments;
 * `secondName`: the rule asks another person for the release; `here`: the basket is checked on its own page (the tiles), so what its
 * release would wait for is said there.
 */
export async function checkRightsOf(caller: CommandCaller, header: FinalHeader, basket: { readonly bundleId: string; readonly workOrderSizeId: string; readonly garments: number; readonly here: boolean }): Promise<CheckRights> {
  const context = inspectorOf(caller)
  const mayPass = mayOn(context, QUALITY_INSPECTIONS_RECORD, header) && mayOn(context, QUALITY_GARMENTS_RELEASE, header)
  const makers = mayPass ? await caller.withClient((db: Reader) => makersOf(db, header.id)) : null
  const alone = makers?.unnamed ? await caller.withClient(async (db: Reader) => madeAlone(db, { identity: await callerIdentity(caller), workOrderIds: [header.id], permission: QUALITY_INSPECTIONS_RECORD })) : false
  const secondName = (await caller.withClient((db: Reader) => needSecondPerson(db, context.tenantId, [{ bundleId: header.id, workOrderId: header.id, workOrderSizeId: basket.workOrderSizeId, overridden: false }]))).size > 0
  const ahead = makers && basket.here && basket.garments > 0 ? await waitsAhead(caller, header, basket, makers) : { waits: [], labelToCome: false }
  return {
    mayPass,
    mayOverFault: mayPass && mayOn(context, QUALITY_INSPECTIONS_OVERRIDE, header),
    statementNeeded: (makers?.unnamed ?? false) && !alone,
    secondName,
    garments: basket.garments,
    ...ahead,
  }
}

export async function checkStandingOf(caller: CommandCaller, header: FinalHeader, basket: { readonly workOrderSizeId: string }, check: StandingCheck): Promise<CheckStanding> {
  const context = inspectorOf(caller)
  const mine = (worker: string | null, user: string | null) => (context.audience === 'floor' ? worker === context.actorId : user === context.actorId)
  const base = { inspectionId: check.inspectionId, passedAt: toUtcIso(check.decidedAt), mine: mine(check.inspectorWorkerId, check.inspectorUserId), garments: check.lotSize, faults: check.overrideReason }
  if (check.release) {
    return { ...base, release: { id: check.release.id }, waits: [], secondPerson: null, mayRelease: false }
  }
  const now = serverClock.now()
  const inspection = (await caller.withClient((db: Reader) => readInspection(db, check.inspectionId)))!
  const pre = await preRead(caller, header, inspection)
  const gate = await caller.withClient(async (db: Reader) =>
    cellGate(db, { tenantId: context.tenantId, header, cellId: basket.workOrderSizeId, inspection, quantity: inspection.lotSize, serialIds: [], releaser: pre.releaser, inspector: pre.inspector, documents: pre.documents ?? (await documentBlockers(db, header)), certificates: pre.certificates, today: businessDate(now) }),
  )
  const label = await labelWait(caller, header, basket.workOrderSizeId, gate, inspection.lotSize)
  const waits: Wait[] = [...(await withCompliance(caller, header, basket.workOrderSizeId, gate, releaseWaits(gate.checks).filter((wait) => wait.code !== 'MAKER'))), ...(label ? [label] : [])]
  const second = gate.reasons.length > 0 && !gate.alone
  const peopleOf = await peopleFor(caller, header, { inspectionId: check.inspectionId, inspector: pre.inspector ?? pre.releaser, codes: [...waits.map((wait) => wait.code), ...(second ? (['SECOND_PERSON'] as const) : [])] })
  return {
    ...base,
    release: null,
    waits: waits.map((wait) => waitViewOf(context, header, gate, wait, peopleOf)),
    secondPerson: second ? peopleOf('SECOND_PERSON') : null,
    // A label nobody can print here is passed with a reason by whoever may release the basket.
    mayRelease: waits.every((wait) => waitPassedBy(wait.code, gate.facts.tracking, wait.label) !== null) && mayOn(context, QUALITY_GARMENTS_RELEASE, header) && (gate.alone || !madeAny(pre.releaser, gate.makers)),
  }
}
