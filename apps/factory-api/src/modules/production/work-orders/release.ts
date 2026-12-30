import { workOrderIs } from '@nexus/factory-domain/production/work-orders/status-words'
import { serverClock } from '../../../core/time'
import { ConflictError, DomainError, InvalidStateError, type Issue } from '@nexus/factory-domain/core/errors'
import { type BusinessDate } from '@nexus/factory-domain/core/time'
import { newId } from '@nexus/factory-domain/core/ids'
import { toUtcIso } from '@nexus/factory-domain/core/time'
import { workOrderMachine } from '@nexus/factory-domain/production/work-orders/machine'
import { WORKORDERS_RELEASE } from '@nexus/factory-domain/production/work-orders/permissions'
import { draftVersionIt, releaseRefusal, type MaterialLine, type ReleaseCheckCode, type ReleaseChecklist } from '@nexus/factory-domain/production/work-orders/release'
import { beforeRelease, blockingCodes } from '@nexus/factory-domain/production/work-orders/bulk'
// owr-ov-b1 (BLOCKS B11, B13, B14, B16; the override kit): the release's stops a person passes with a reason.
import { inBoth, OverrideNeededError, overrideOutcome, type CheckResult, type OverrideInput } from '@nexus/factory-domain/core/overrides'
import { CERTIFICATES_VIEW } from '@nexus/factory-domain/compliance/certificates/permissions'
import { can } from '@nexus/factory-domain/core/permissions'
import { PRODUCT_BOM_RELEASE, PRODUCT_RELEASE_OVERRIDE } from '@nexus/factory-domain/product/bom/permissions'
import { PRODUCT_CHANGES_OVERRIDE } from '@nexus/factory-domain/product/changes/permissions'
import { CHANGE_ORDER_RELEASE_CODES } from '@nexus/factory-domain/product/release/gate'
import { releaseRevisionInCommand } from '../../product/bom/revisions' // owr-ov-b3 (BLOCKS B9)
import { checkPassable, passableCodeOf, releaseOverrides, type ReleaseOverrideRights } from '@nexus/factory-domain/production/work-orders/release-overrides'
import { actorOf, type OfficeContext, type RequestContext } from '../../../core/context'
import { passChecks } from '../../../platform/overrides/overrides'
import { assertTransition } from '@nexus/factory-domain/state/machine'
import type { CommandCaller, CommandTools, CommandTx } from '../../../core/command'
import { allocateNumber } from '../../../platform/numbering/allocate'
import { checklistOf, readBasics, readReleaseFacts, type ReleaseFacts } from './facts'
import { officeContextOf } from './access'
import { makeRepairBasket } from './repair-basket'
import { clearDraftMaterials, readWorkOrder, syncDraftOperations, type Header } from './store'
import { workOrderView, type WorkOrderView } from './views'
import { officeWorkOrder, onWorkOrder } from './work-orders'
import { readinessPart } from './release/blockers'
// B-W2b-254 (PRD-272): the one compliance gate at the work-order release (MES-004 as a requirement); refusals become GateEvents.
import { releaseGate } from '../../compliance/gates/at-steps'
import { withGateRecords } from '../../compliance/gates/gate'
// B-W2b-304 (SAL-241): the customers' credit checked again at the release (a hold stops it until a yes).
import { creditGateInCommand, withCreditHolds } from '../../sales/credit/check'
import { dropMaterialMemo } from '../dispatch/material-memo'
import { REST_WITHOUT_YES } from '@nexus/factory-domain/production/one-first/rules'
import type { FactoryClient } from '@nexus/factory-db'
import type { ExtraProblem } from '@nexus/factory-domain/production/print-start/checks'
import { unitProblems } from '../print-start/units'
import { certificateProblems } from '../../compliance/type-changes/waiting'
import { holdFirstPieces, keepWithoutYes, piecesAskedFor, yesProblemsOf } from '../one-first/yes'
import { customerAsksProblems, goodsLinesOf, priceYesProblems } from '../print-start/store'
import { untoldOf } from '../print-start/untold'
import { lookAtDesignsOf } from '../print-start/page-counts'
import type { PieceRow } from '../one-first/store'
import { companyDay } from '../../../core/zones'

/**
 * B-W2b-51: the release refused by its check (409 invalid_state with every blocker, as before), carrying the codes of the
 * checks that block it, so a bulk release says per row what holds it (MES-017).
 */
export class ReleaseBlockedError extends DomainError {
  override name = 'ReleaseBlockedError'
  constructor(
    message: string,
    issues: readonly Issue[],
    readonly codes: readonly ReleaseCheckCode[],
  ) {
    super('invalid_state', message, issues)
  }
}

// B-W2a-46: a DRAFT, or a DRAFT put on hold (its release check shows the hold as a blocker): factory-domain bulk.ts beforeRelease.

/**
 * The release (B-W1-38; MES-005, MES-076; plan A1 §2.5 "Work order"; PLAN §4.7 stage 10-work-order "release WO (frozen
 * spec)"): ONE command on the work order — its version bump locks its row; the site's release lock (an advisory lock
 * per site, waited for) makes two releases at one site take their turns, so each counts the material the other promised;
 * the style row FOR SHARE holds its revision as released until the commit (a new revision's release waits) — then the
 * release check (./facts checklistOf: THE check, the one the record shows) on the rows as they are now, a 409 listing
 * every blocker before the database is asked, and the frozen spec written: one operation per routing step at the site's
 * work centres (a draft's stored operation of a step kept in place, so its planning-board bars stay; B-W2a-F3) and
 * the planned materials (BOM line × cell), the revision's label template, the batch number from the company's BATCH
 * series (unique in the tenant), RELEASED with its time. The …_production_guards trigger checks the same at the
 * update, for every login.
 *
 * A material shortage passes only with the planner's override and its reason: recorded in the release's audit row (its
 * reason and `after.materialOverride`, read back by the record) and flagged on the event. WorkOrder has no column for it
 * yet (a later schema step).
 */

/**
 * owr-ov-b1: what the person holds beyond the release's own right — product.bom.release over the work order's company passes a cell
 * outside the revision's released scope (BLOCKS B14).
 */
export const releaseRightsOf = (context: RequestContext, companyId: string): ReleaseOverrideRights => {
  const bom = can(actorOf(context), PRODUCT_BOM_RELEASE, { companyId })
  // owr-ov-b3 (BLOCKS B9): the same right releases a DRAFT revision first ("Release revision N and start").
  return { scope: bom, revision: bom }
}

/** owr-ov-b3 (BLOCKS B9): the words of the work order's DRAFT revision this person may release first, or null. */
export function draftRevisionOfChecks(checklist: Pick<ReleaseChecklist, 'checks'>, rights: ReleaseOverrideRights): string | null {
  for (const check of checklist.checks) {
    if (check.code !== 'REVISION' || check.state !== 'BLOCKED') continue
    const issue = check.problems.find((problem) => passableCodeOf('REVISION', problem, rights) === 'REVISION_DRAFT')
    if (issue) return issue.message
  }
  return null
}

/** The override passes this code (the kit's own rule: its tick, or a reason long enough). */
const namedIn = (override: OverrideInput | undefined, code: string): boolean => overrideOutcome([{ code, words: code, overridable: true }], override).refused.length === 0

/**
 * Who passes a stop of the product's own release, by its code: owr-s4-eb (BLOCKS E10) a change order's (CHANGE_ORDER_RELEASE_CODES)
 * is product.changes.override's; every other one product.release.override's (as from Products: bom/revisions.ts releaseRevision).
 */
function releaseStopPasser(tools: CommandTools, companyId: string): (code: string) => boolean {
  const actor = actorOf(tools.context)
  const release = can(actor, PRODUCT_RELEASE_OVERRIDE, { companyId })
  const changes = can(actor, PRODUCT_CHANGES_OVERRIDE, { companyId })
  return (code) => (CHANGE_ORDER_RELEASE_CODES.has(code) ? changes : release)
}

/** A refusal's issues as checks: `override/<CODE>` passable only by who holds that code's right, `check/<CODE>` never. */
const stopsOf = (error: OverrideNeededError, mayPass: (code: string) => boolean): CheckResult[] =>
  (error.issues ?? []).map((issue) => {
    const code = issue.path.replace(/^(override|check)\//, '')
    return { code, words: issue.message, ...(issue.words ? { said: issue.words } : {}), overridable: issue.path.startsWith('override/') && mayPass(code) }
  })

/**
 * owr-ov-b3 (BLOCKS B9): the product's own release of the work order's DRAFT revision, inside this command
 * (modules/product/bom/revisions.ts releaseRevisionInCommand: every check, write, audit row and event of it, as from Products). The
 * kit's note REVISION_DRAFT first; the product's own "Release as is" stops pass with the same reason for a holder of their right
 * (releaseStopPasser: product.release.override; a change order's, owr-s4-eb E10, product.changes.override). When they ask for it, the refusal names REVISION_DRAFT and theirs, so the window asks for every code at
 * once (and a stop this person may not pass is `check/<CODE>`: refused, never offered).
 */
async function releaseDraftRevisionInCommand(tools: CommandTools, target: { readonly styleId: string; readonly revisionId: string; readonly companyId: string; readonly words: string; readonly it: string; readonly others: readonly CheckResult[] }, override: OverrideInput): Promise<void> {
  const revisionCheck = { code: 'REVISION_DRAFT', ...inBoth(target.words, target.it), overridable: true }
  await passChecks(tools, [revisionCheck], override)
  const mayPass = releaseStopPasser(tools, target.companyId)
  const codes = override.codes.filter(mayPass)
  const row = await tools.tx.styleRevision.findUniqueOrThrow({ where: { id: target.revisionId }, select: { version: true } })
  try {
    await releaseRevisionInCommand(tools, target.styleId, target.revisionId, { version: row.version, ...(codes.length > 0 ? { override: { reason: override.reason, codes } } : {}) })
  } catch (error) {
    if (!(error instanceof OverrideNeededError)) throw error
    const theirs = stopsOf(error, mayPass)
    const seen = new Set<string>()
    throw new OverrideNeededError([revisionCheck, ...target.others, ...theirs].filter((check) => !seen.has(check.code) && seen.add(check.code)))
  }
}

/**
 * owr-ov-b3 (BLOCKS B9): the stops the product's own release of a DRAFT revision gives now, tried inside a command the caller rolls back
 * (the print's preview): none when it would release; each "Release as is" stop this person may pass (releaseStopPasser) under
 * its own code, `overridable`; any other refusal as a stop in its words.
 */
export async function productStopsInCommand(tools: CommandTools, target: { readonly styleId: string; readonly revisionId: string; readonly companyId: string }): Promise<{ readonly code: string; readonly words: string; readonly overridable: boolean }[]> {
  const mayPass = releaseStopPasser(tools, target.companyId)
  const row = await tools.tx.styleRevision.findUniqueOrThrow({ where: { id: target.revisionId }, select: { version: true } })
  try {
    await releaseRevisionInCommand(tools, target.styleId, target.revisionId, { version: row.version })
    return []
  } catch (error) {
    if (error instanceof OverrideNeededError) return stopsOf(error, mayPass)
    if (error instanceof DomainError) return (error.issues && error.issues.length > 0 ? error.issues : [{ path: 'release', message: error.message }]).map((issue) => ({ code: 'PRODUCT_RELEASE', words: issue.message, overridable: false }))
    throw error
  }
}

/** The release check of a work order as the record shows it (a DRAFT; afterwards the frozen spec card replaces it). */
export async function releaseCheck(caller: CommandCaller, workOrderId: string) {
  const workOrder = await officeWorkOrder(caller, workOrderId)
  const rights = releaseRightsOf(officeContextOf(caller), workOrder.companyId)
  return caller.withClient(async (client) => {
    if (!beforeRelease(workOrder)) return checkAnswer(workOrder, null)
    // The record shows the plan's readiness beside the checks: read it always here.
    const facts = await readReleaseFacts(client, await readBasics(client, workOrder), serverClock.now(), undefined, 'always')
    return checkAnswer(workOrder, checklistOf(facts, null), facts.material, facts.blockers, rights)
  })
}

function checkAnswer(workOrder: Pick<Header, 'id' | 'number' | 'status' | 'version' | 'heldFromStatus'>, checklist: ReleaseChecklist | null, material: readonly MaterialLine[] = [], blockers: ReleaseFacts['blockers'] | null = null, rights: ReleaseOverrideRights = { scope: false }) {
  return {
    workOrderId: workOrder.id,
    number: workOrder.number,
    status: workOrder.status,
    version: workOrder.version,
    frozen: !beforeRelease(workOrder),
    releasable: checklist?.releasable ?? false,
    // owr-ov-b1: `overridable` — BLOCKED, and this reader passes every problem of it with a reason ("Release anyway…").
    checks: checklist ? checklist.checks.map((check) => ({ ...check, problems: [...check.problems], overridable: checkPassable(check, rights) })) : [],
    blockers: checklist ? [...checklist.blockers] : [],
    materials: material.map((line) => ({ ...line, held: [...line.held] })),
    // B-W2a-46: the plan's readiness beside the checks, and the holds that block the release.
    readiness: readinessPart(blockers?.readiness ?? null),
    holds: blockers ? blockers.holds.map((hold) => ({ ...hold })) : [],
  }
}

/**
 * What the print asks of a whole order, asked of a work order released by hand (and said before the press, where many are released at once: ./bulk-release):
 * an open wish of the customer, a second person's yes to its price, the customer's yes to the first piece that speaks for these lines, the
 * certificate, and what a made-to-measure piece says of itself. `hold`: the release itself holds the
 * first pieces until it ends; who only reads holds nothing.
 */
export async function orderQuestions(db: FactoryClient | CommandTx, context: OfficeContext, lineIds: readonly string[], sizeIds: readonly string[], day: BusinessDate, hold?: (orderIds: readonly string[]) => Promise<void>): Promise<{ readonly pieces: readonly PieceRow[]; readonly checks: readonly CheckResult[] }> {
  const orders = lineIds.length === 0 ? [] : await db.salesOrderLine.findMany({ where: { id: { in: [...lineIds] } }, select: { orderId: true, companyId: true, partyId: true, order: { select: { number: true } } }, distinct: ['orderId'] })
  await hold?.(orders.map((order) => order.orderId))
  const problems: ExtraProblem[] = []
  const pieces: PieceRow[] = []
  for (const { orderId, companyId, partyId, order } of orders) {
    // One work order may make several orders: each wish says whose it is.
    const own = (await goodsLinesOf(db, orderId)).filter((line) => lineIds.includes(line.id))
    const wishes = [...(await customerAsksProblems(db, orderId)), ...(await priceYesProblems(db, orderId)), ...(await untoldOf(db, context, { id: orderId, companyId, partyId }, own))]
    problems.push(...(orders.length === 1 ? wishes : wishes.map((wish) => ({ ...wish, words: `${order.number}: ${wish.words}`, ...(wish.said ? { said: { en: `${order.number}: ${wish.said.en}`, it: `${order.number}: ${wish.said.it}` } } : {}) }))))
    const mine = await piecesAskedFor(db, orderId, lineIds)
    pieces.push(...mine.map(({ piece }) => piece))
    problems.push(...yesProblemsOf(mine))
  }
  const numbers = orders.length > 0 && orders.every(({ companyId, partyId }) => can(actorOf(context), CERTIFICATES_VIEW, { companyId, partyId }))
  problems.push(...(await certificateProblems(db, { sizeIds, numbers }, day)), ...(await unitProblems(db, lineIds.map((id) => ({ id })), day)))
  const codes = [...new Set(problems.map((problem) => problem.code))]
  return {
    pieces,
    checks: codes.map((code) => {
      const mine = problems.filter((problem) => problem.code === code)
      return { code, words: mine.map((problem) => problem.words).join(' '), said: { en: mine.map((problem) => problem.said?.en ?? problem.words).join(' '), it: mine.map((problem) => problem.said?.it ?? problem.words).join(' ') }, overridable: true }
    }),
  }
}

/** Two releases at one site take their turns (waited for, never refused): each sees what the other promised. */
async function lockSiteReleases(tx: CommandTx, tenantId: string, siteId: string): Promise<void> {
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(concat_ws('|', 'factory.work-order-release', ${tenantId}::uuid, ${siteId}::uuid), 0))`
}

export interface ReleaseInput {
  readonly version?: number | undefined
  /** The planner's override of a material shortage, with its reason. */
  readonly materialOverride?: { readonly reason: string } | undefined
  /**
   * owr-ov-b1 (the override kit; BLOCKS B13, B14, B16): the release's passable stops (factory-domain work-orders/release-overrides:
   * BOM_GAP, SIZE_RANGE, RELEASE_SCOPE, MEASUREMENTS) passed with a reason — the record's "Release anyway…", and "Print and start the
   * work" for every work order it releases.
   */
  readonly override?: OverrideInput | undefined
}

/** workorders.release: the release, or a 409 with every blocker in words. */
export async function releaseWorkOrder(caller: CommandCaller, workOrderId: string, body: ReleaseInput, idempotencyKey?: string): Promise<{ workOrder: WorkOrderView }> {
  const { tenantId } = officeContextOf(caller)
  const workOrder = await officeWorkOrder(caller, workOrderId, WORKORDERS_RELEASE)
  if (!beforeRelease(workOrder)) throw new InvalidStateError(`Work order ${workOrder.number} is ${workOrder.status}; it was released already.`, `L’ordine di lavoro ${workOrder.number} è ${workOrderIs(workOrder.status)}: è già stato rilasciato.`)
  await lookAtDesignsOf(caller, [workOrder.id])
  const answer = await withCreditHolds(caller, idempotencyKey, () => withGateRecords(caller, idempotencyKey, () => onWorkOrder(caller, workOrder, { name: 'workorders.release', idempotencyKey, input: { workOrderId, ...body }, version: body.version }, (tools) => releaseInCommand(tools, { tenantId }, workOrder.id, body, { byHand: true }))))
  dropMaterialMemo({ tenantId, companyId: workOrder.companyId, siteId: workOrder.siteId }) // gh-s4-speed-material-memo: the floor's flags read the plan again
  return answer
}

// ── owb- (order workflow, S3 ss2 step 2.1 (a)): the release's body, MOVED (not changed) into the one in-command seam ──────────────
/**
 * The release of one work order inside a command that is open already: today's route (above, on the work order: its version bump
 * locks the row) and "Print and start the work" (modules/production/print-start, ONE command on the order: `bumpVersion` locks the
 * work order's row and bumps its version here, as the route's command does). Every check, write, audit row and event of the release,
 * as before; the caller checks its own right (workorders.release, or production.print.start) and wraps the command in
 * withCreditHolds + withGateRecords (their records are written after a rollback).
 */
export async function releaseInCommand(tools: CommandTools, context: { readonly tenantId: string }, workOrderId: string, body: ReleaseInput, options: { readonly bumpVersion?: boolean; /** Released by hand: the order's own questions are asked here (the print asked them for the whole order). */ readonly byHand?: boolean } = {}): Promise<{ workOrder: WorkOrderView }> {
  const { tenantId } = context
  const workOrder = (await readWorkOrder(tools.tx, workOrderId))!
  if (options.bumpVersion) {
    await tools.tx.$queryRaw`SELECT 1 FROM "WorkOrder" WHERE "id" = ${workOrder.id}::uuid FOR UPDATE`
    await tools.tx.workOrder.update({ where: { id: workOrder.id }, data: { version: { increment: 1 } }, select: { id: true } })
  }
  {
    const { tx, now } = tools
    await lockSiteReleases(tx, tenantId, workOrder.siteId)
    await tx.$queryRaw`SELECT 1 FROM "Style" WHERE "id" = ${workOrder.styleId}::uuid FOR SHARE`
    const current = (await readWorkOrder(tx, workOrder.id))!
    if (!beforeRelease(current)) throw new InvalidStateError(`Work order ${current.number} is ${current.status}; it was released already.`, `L’ordine di lavoro ${current.number} è ${workOrderIs(current.status)}: è già stato rilasciato.`)

    let facts = await readReleaseFacts(tx, await readBasics(tx, current), now, undefined, 'whenShort')
    const override = body.materialOverride ?? null
    let checklist = checklistOf(facts, override)
    const rights = releaseRightsOf(tools.context, current.companyId)
    // owr-ov-b3 (BLOCKS B9): "Release revision N and start" — its DRAFT revision released first (the product's own release, in this
    // command) when the reason names REVISION_DRAFT; then the work order's checks again, on the revision as released.
    const draft = draftRevisionOfChecks(checklist, rights)
    if (draft && facts.revision && namedIn(body.override, 'REVISION_DRAFT')) {
      // The work order's other stops it may pass go with the product's in one refusal, so the window asks for every code at once.
      const others = releaseOverrides(checklist, rights).warnings.filter((check) => check.code !== 'REVISION_DRAFT')
      await releaseDraftRevisionInCommand(tools, { styleId: current.styleId, revisionId: facts.revision.id, companyId: current.companyId, words: draft, it: draftVersionIt(facts.revision.revision, facts.current?.revision ?? null), others }, body.override!)
      facts = await readReleaseFacts(tx, await readBasics(tx, (await readWorkOrder(tx, current.id))!), now, undefined, 'whenShort')
      checklist = checklistOf(facts, override)
    }
    // owr-ov-b1 (the override kit): a stop nobody passes refuses as today (every blocker listed); the passable ones wait for a reason.
    const sorted = releaseOverrides(checklist, rights)
    const blocked = sorted.hard.length === 0 ? null : new ReleaseBlockedError(releaseRefusal(current.number, checklist), checklist.blockers, blockingCodes(checklist.checks))
    // B-W2b-254: after W1's checklist (a repair checks no requirement, as it checks no certificate). W1's refusal stays the answer.
    if (current.kind !== 'REPAIR') await releaseGate(tools, { id: current.id, number: current.number, companyId: current.companyId, siteId: current.siteId, styleId: current.styleId, labelTemplateId: facts.label?.id ?? facts.ownLabel?.id ?? null }, blocked)
    else if (blocked) throw blocked
    // owr-ov-b1: without the reason (or a code not named) 409 `override/<CODE>`; with it the release goes on and every audit row of the
    // act carries `after.overridden = { codes, reason }` (core/command).
    const office = tools.context.audience === 'office' ? tools.context : null // a release by hand is a person's of the office
    const asked = options.byHand && office && current.kind !== 'REPAIR' ? await orderQuestions(tx, office, facts.cells.flatMap((cell) => (cell.salesOrderLineId ? [cell.salesOrderLineId] : [])), facts.cells.map((cell) => cell.id), await companyDay(tx, current.companyId, now), (orderIds) => holdFirstPieces(tx, orderIds)) : { pieces: [], checks: [] }
    const passed = new Set((await passChecks(tools, [...sorted.warnings, ...asked.checks], body.override)).map((check) => check.code))
    if (passed.has(REST_WITHOUT_YES)) keepWithoutYes(tools, asked.pieces)
    assertTransition(workOrderMachine, current.status, 'RELEASED', { releaseBlockers: [] })
    // B-W2b-304: every customer whose order lines it makes, over its credit limit where the company holds: 409 in words.
    await creditGateInCommand(tools, { step: 'RELEASE', recordType: 'WorkOrder', recordId: current.id, label: `Work order ${current.number}`, companyId: current.companyId, partyIds: facts.cells.flatMap((cell) => (cell.partyId ? [cell.partyId] : [])) })
    const revision = facts.revision!
    // owr-ov-b2 (BLOCKS B10): null — its revision names no label, passed with a reason (NO_LABEL); the database lets it carry none. Its
    // garments use the product's own label when there is one (compliance/labels/own-label).
    const label = facts.label
    const overridden = checklist.checks.find((check) => check.code === 'MATERIAL' && check.state === 'OVERRIDDEN') ?? null

    // The frozen spec: the draft's planned materials (if any) replaced by the ones built now, and its stored operations
    // brought to the spec (B-W2a-F3): an operation whose routing step stays keeps its row, so the planning board's bars
    // that book it stay; one whose step goes away is refused while a bar of the working plan books it (./store
    // syncDraftOperations). owr-ov-b4 (BLOCKS B26): one a published plan books or a file ask names stays, as an extra
    // operation (no cancel forced). A repair (B-W2a-12, MES-019) keeps the steps stored on its draft as they are, and plans
    // no material.
    const repair = current.kind === 'REPAIR'
    const actorId = tools.context.audience === 'office' ? tools.context.actorId : null
    const materials = repair ? 0 : await clearDraftMaterials(tx, current.id)
    // owr-ov-bmig (BLOCKS B12): NO_WORK_CENTRE passed with a reason — the steps of a kind with no active work centre on the site are
    // left out of the work order (the release guard reads the same code); the others keep their places.
    const operations = passed.has('NO_WORK_CENTRE') ? facts.spec.operations.filter((op) => op.workCentreId !== null) : facts.spec.operations
    const synced = repair
      ? null
      : await syncDraftOperations(tx, current, revision.id, operations, actorId, {
          doing: 'The release',
          then: 'release it',
          published: 'cancel this work order and make a new one',
          keepHeld: true, // owr-ov-b4 (BLOCKS B26)
        })
    const cleared = { operations: synced?.removed ?? 0, materials, ...(synced && synced.kept > 0 ? { kept: synced.kept } : {}), ...(synced && synced.held > 0 ? { extra: synced.held } : {}) }
    if (!repair) await tx.workOrderMaterial.createMany({
      data: facts.spec.materials.map((material) => ({
        id: newId(),
        siteId: current.siteId,
        workOrderId: current.id,
        styleRevisionId: revision.id,
        bomLineId: material.bomLineId,
        itemId: material.itemId,
        itemColourId: material.itemColourId,
        workOrderSizeId: material.cellId,
        quantity: material.quantity,
        uom: material.uom,
        baseQuantity: material.baseQuantity,
        createdById: actorId,
      })),
    })

    const batch = await allocateNumber(tools, { companyId: current.companyId, kind: 'BATCH' }, { type: 'WorkOrder', id: current.id })
    const taken = await tx.workOrder.findFirst({ where: { batchNumber: batch.formatted }, select: { number: true } })
    if (taken) {
      throw new ConflictError(`Batch number ${batch.formatted} is already on work order ${taken.number}: a batch number is unique in the tenant, so give each company's batch series its own prefix.`, `Il numero di lotto ${batch.formatted} è già sull’ordine di lavoro ${taken.number}: un numero di lotto è unico in tutto il gruppo. Dai alla serie di ogni azienda il suo prefisso.`)
    }
    await tx.workOrder.update({
      where: { id: current.id },
      data: { status: 'RELEASED', labelTemplateId: label?.id ?? null, batchNumber: batch.formatted, releasedAt: now, releasedById: actorId },
      select: { id: true },
    })

    // A repair is on the floor from here on: its one garment in a basket of its own.
    const basket = repair ? await makeRepairBasket(tools, { id: current.id, siteId: current.siteId }) : null

    const pieces = facts.cells.reduce((sum, cell) => sum + cell.quantity, 0)
    const materialOverride = overridden ? { reason: override!.reason.trim(), shortages: overridden.problems.map((problem) => problem.message) } : null
    tools.audit({
      recordType: 'WorkOrder',
      recordId: current.id,
      companyId: current.companyId,
      siteId: current.siteId,
      before: { status: 'DRAFT', ...(cleared.operations + cleared.materials + (cleared.kept ?? 0) > 0 ? { draftSpec: cleared } : {}) },
      after: {
        status: 'RELEASED',
        releasedAt: toUtcIso(now),
        batchNumber: batch.formatted,
        styleRevisionId: revision.id,
        revision: revision.revision,
        labelTemplateId: label?.id ?? null,
        cells: facts.cells.length,
        pieces,
        operations: operations.length,
        materials: facts.spec.materials.length,
        // owr-ov-b1: a check passed with the kit's reason reads OVERRIDDEN (its codes and reason: `after.overridden`).
        checks: checklist.checks.map((check) => ({ code: check.code, state: check.state === 'BLOCKED' && passed.size > 0 ? 'OVERRIDDEN' : check.state })),
        materialOverride,
        ...(basket ? { basket: basket.code } : {}),
      },
      ...(materialOverride ? { reason: materialOverride.reason } : {}),
    })
    tools.emit({
      type: 'workorder.released',
      subject: current.id,
      companyId: current.companyId,
      siteId: current.siteId,
      payload: {
        workOrderId: current.id,
        number: current.number,
        partyId: current.partyId, // B-PR-09: its one customer, for the office's live wall
        batchNumber: batch.formatted,
        siteId: current.siteId,
        styleId: current.styleId,
        styleRevisionId: revision.id,
        labelTemplateId: label?.id ?? null,
        salesOrderIds: facts.orders.map((order) => order.id),
        cells: facts.cells.length,
        pieces,
        operations: operations.length,
        materials: facts.spec.materials.length,
        materialOverride: materialOverride !== null,
      },
    })
    // The record reads the override back from this audit row, which command() writes after the work: say it here.
    const view = await workOrderView(tx, (await readWorkOrder(tx, current.id))!, tools.now)
    const release = view.release && materialOverride ? { ...view.release, materialOverride: { ...materialOverride, byId: actorId, at: toUtcIso(now) } } : view.release
    return { workOrder: { ...view, release } }
  }
}
// ── end owb- (S3 ss2) ──
