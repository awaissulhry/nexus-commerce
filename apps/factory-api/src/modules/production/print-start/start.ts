import { CERTIFICATES_VIEW } from '@nexus/factory-domain/compliance/certificates/permissions'
import { can } from '@nexus/factory-domain/core/permissions'
import { SALES_MEASUREMENTS_VIEW } from '@nexus/factory-domain/sales/measure-link/permissions'
import { actorOf } from '../../../core/context'
import { DomainError, ForbiddenError, NotFoundError, type Issue } from '@nexus/factory-domain/core/errors'
import { newId } from '@nexus/factory-domain/core/ids'
import { MAX_BLOCK_SIZE } from '@nexus/factory-domain/numbering/blocks'
import { sizeFitsStyle } from '@nexus/factory-domain/product/styles/to-measure'
import { basketsAtPrint, MAX_BASKET_BLOCK, tooManyBasketsWords } from '@nexus/factory-domain/production/baskets/at-print'
// owr-ov-b1 (BLOCKS B13, B14, B16; the override kit): the release's passable stops, named with one reason.
import { inBoth, OverrideNeededError, overrideOutcome, TICKED_WORDS, type OverrideInput } from '@nexus/factory-domain/core/overrides'
import { REST_WITHOUT_YES } from '@nexus/factory-domain/production/one-first/rules'
import { passChecks } from '../../../platform/overrides/overrides' // owr-ov-bmig (B4)
import { LABEL_NUMBER_PATH, LABEL_ROOM_PATH } from '@nexus/factory-domain/production/work-orders/release'
import { NO_LABEL_PATH, RELEASE_OVERRIDE_WORDS } from '@nexus/factory-domain/production/work-orders/release-overrides'
import { shareBasketsAtPrint } from '@nexus/factory-domain/production/order-teams/at-print'
import {
  makingSiteInactiveWords, // FR-2 (R2 #16)
  makingSiteWords,
  MATERIAL_REASON_WORDS,
  PRINT_REFUSED_WORDS,
  printProblems,
  protectionNotSaidWords,
  revisionObsoleteWords, // FR-2 (R2 #16)
  sameSizeTwice,
  sameSizeTwiceWords,
  WORK_ORDER_SERIES_WORDS,
  workOrderRefusedWords,
  type ExtraProblem,
  type ProblemParams,
  type WorkOrderChecks,
} from '@nexus/factory-domain/production/print-start/checks'
import { NO_SIZE_YET_WORDS, notConfirmedWords, printedAlreadyWords, PRINT_START_ORDER_STATUSES } from '@nexus/factory-domain/production/print-start/prints'
import { stopSaid } from '@nexus/factory-domain/production/print-start/said'
import { beforeRelease } from '@nexus/factory-domain/production/work-orders/bulk'
import { drawingProblems, drawingSeen, isAboutDrawing } from './drawing'
import { lookAtDesigns } from './page-counts'
import { untoldOf } from './untold'
import { sheetsKeptBack } from './kept-back'
import { divideShared, type Divided } from './divide'
import { stopNames } from './names'
import { command, type CommandCaller, type CommandTools } from '../../../core/command'
import { allocateScanIds } from '../../../platform/numbering/scan-ids'
import { withGateRecords } from '../../compliance/gates/gate'
import { withCreditHolds } from '../../sales/credit/check'
import { shareDesignsWithFloor } from '../../sales/orders/floor-designs'
import { checklistOf, readBasics, readReleaseFacts } from '../work-orders/facts'
import { releaseInCommand, releaseRightsOf } from '../work-orders/release'
import { hasSeries, readWorkOrder } from '../work-orders/store'
import { createWorkOrderInCommand, type ChangeWorkOrderSource } from '../work-orders/work-orders'
import { basketsAtPrintBySite, customerAsksProblems, designFilesOf, designAnswerOf, draftGroupsOf, goodsLinesOf, measurementFilesOf, measuresToCome, orderNow, priceYesProblems, printOrder, printsOf, sizesToFollowProblems, workOrdersOf, type PrintLine } from './store'
import { keepToMeasureInCommand } from './to-measure'
import { unitProblems } from './units'
import { layOwnWaysInCommand, ownWaysOf, wayAtCutting } from './own-ways'
import { keepStructuresInCommand } from '../structures/keep' // owb-ss6 6.4 (b)
import { dropMaterialMemo } from '../dispatch/material-memo'
import { giveToOnlyTeam } from '../order-teams/no-team'
import { certificateProblems } from '../../compliance/type-changes/waiting'
import { holdFirstPieces, keepWithoutYes, linesAtStart, startProblems } from '../one-first/yes'
import { companyDay } from '../../../core/zones'

/**
 * POST /production/orders/:orderId/print-and-start (production.print.start; owb- order workflow, S3 ss2 step 2.2; settles L1, L6,
 * L7, L8; plan.md § 5 A, D, G, H). ONE command on the order (its version bump locks it), all or nothing — a refusal rolls back the
 * work orders and the baskets (withCreditHolds / withGateRecords still write their records after the rollback):
 *
 *   1. refused unless the order is CONFIRMED, IN_PRODUCTION or PARTLY_SHIPPED (its first piece left before the rest) and has no FIRST print ("Printed on … — use Print again…")
 *   2. the OrderPrint FIRST row, FIRST (its pages: each goods line's design page; its cards stay empty — the baskets come after it
 *      in this command, and the FIRST print prints every one of them: print numbers are 1 + the AGAIN rows naming a page or card)
 *   3. the missing DRAFTs, as "Make work orders…" makes them (one per style × site × revision × customer), for the person who prints
 *      (createWorkOrderInCommand, right 'PRINT'); a work order it cannot make is refused in step 4, each cause in its own words
 *      (vid PR-17: MAKING_SITE, WORK_ORDER_SERIES, SAME_SIZE_TWICE; FR-2: MAKING_SITE_INACTIVE, REVISION_OBSOLETE; else WORK_ORDERS with
 *      the create's own words); a size out of the
 *      style's range is made all the same: its release warns SIZE_RANGE (the override kit's B14)
 *   4. today's release checks of every DRAFT, listed at once: law, money, structure, hold refuse (409, each problem an issue
 *      `problem/<CODE>`); a material shortage goes on only with `materialReason` (today's materialOverride.reason); owr-print-override
 *      and owr-ov-b1 (the Owner, 2026-12-04: "everything should be able to be overridden"): a release stop this person may pass
 *      (work-orders/release-overrides: BOM_GAP, SIZE_RANGE, RELEASE_SCOPE with product.bom.release, MEASUREMENTS — a made-to-measure
 *      unit's draft is made all the same in step 3) goes on only with `override: { reason, codes }` naming every one (the kit)
 *      and so do the two questions of the whole order: REST_WITHOUT_YES (../one-first/yes: a first piece without the customer's yes, or a yes to
 *      another version; a line that waits for its own yes while others can start is left out, FIRST_YES_WAITS) and CERTIFICATE_CHECK (compliance/type-changes/waiting: a change of what the certificate covers, not checked yet)
 *   5. each DRAFT released (releaseInCommand: today's release, moved not changed — its credit gate and compliance gate included)
 *   6. the design of every line, and the order's picture, shared with the floor that makes them (shareDesignsWithFloor)
 *   7. where the site makes baskets at print (ProductionSettings.basketsAtPrint): the baskets of the work orders released here
 *      (basketsAtPrint: one garment a basket, small parts one a cell), `madeAtPrint` true, no cut log entry, the codes from the
 *      tenant's BUNDLE counter in blocks of ≤ 1000 — and NO production.bundle_created (the brand keeper reads it as CUTTING; the
 *      bench's attach emits it when the cuts go on). Elsewhere no basket: the cards say "Basket cards print at cutting on this site".
 *      A line that goes another way than its product (its own, the customer's, the model's, its structure's): its baskets get that way as their
 *      own route here (./own-ways.ts), so the card, the phone and the board all follow it.
 *   8. an order without a team goes to its site's only open team, unless the person said no (`noTeam`; ../order-teams/no-team.ts); the
 *      open OrderTeam rows that split the work take their baskets (shareBasketsAtPrint), in line order
 *   owr-s2-ov2b (BLOCKS A11, A13): a line whose sizes are still to follow prints its KNOWN sizes — "Line N: N pieces still follow",
 *      a warning (no reason asked); the rest take a later work order of the same line when their sizes come
 *   9. ONE audit row on the SalesOrder (owr-print-override: with `warnings`, every warning the print went on past), the event
 *      production.order_print_started (ids only); a warning gone past with a reason (MATERIAL, and the kit's codes passed by each
 *      release) is the override kit's note (owr-b-61 core/command `tools.overridden`): `after.overridden = { codes, reason }` on every
 *      audit row of the print
 * The order moves to IN_PRODUCTION later, as today (the handler sales.ordersFollowWorkOrders on workorder.released).
 */

export interface PrintAndStartInput {
  readonly version?: number | undefined
  /** Why the work starts with a material short (asked when the checks found a shortage). */
  readonly materialReason?: string | undefined
  /** owr-ov-b1 (the override kit): the release's passable stops the preview listed (`overrideCodes`), named with one reason. */
  readonly override?: OverrideInput | undefined
  /** The preview's `drawingSeen`: what the person read about the drawing and its pages. Left out: not compared. */
  readonly drawingSeen?: string | undefined
  /** The person said no to "It goes to <the site's only team>" (the preview's `onlyTeam`): the order stays without a team. */
  readonly noTeam?: boolean | undefined
}

/** A refusal of the print in words (409): its code as `refusal/<CODE>`, or every problem as `problem/<CODE>`. */
function refusedPrint(code: string, words: string): never {
  throw new DomainError('conflict', words, [{ path: `refusal/${code}`, message: words }])
}

/** createWorkOrderInCommand's `change`: the print has no change record to mark APPLIED (its id is never read). */
const NO_CHANGE: ChangeWorkOrderSource = { changeId: 'print-and-start', inCommand: async () => {} }
/** gh-s1-desk (E12): the print went on while the customer's design approval still waited (a note of the print's history row). */
const DRAWING_ASKS_NOW = { en: 'The pages of the products changed since this window opened. Read the question again, then print.', it: 'Le pagine dei prodotti sono cambiate da quando si è aperta questa finestra. Rileggete la domanda, poi stampate.' }

const DESIGN_WAITS = 'DESIGN_WAITS'
const DESIGN_WAITS_WORDS = 'The customer had not approved the design yet: printed anyway.'
const DESIGN_BEFORE = 'DESIGN_BEFORE'
const DESIGN_BEFORE_WORDS = 'The customer had been asked about the picture before this one: printed anyway.'

export async function printAndStart(caller: CommandCaller, orderId: string, body: PrintAndStartInput, idempotencyKey?: string, options: { /** Every stop that may be passed comes as the kit's own (`override/<CODE>`), the short material too: the page has the kit's window. */ readonly kit?: boolean; /** Also what waits for the yes to its own first piece: the press asks why. */ readonly withoutYes?: boolean | undefined } = {}) {
  const { order, context } = await printOrder(caller, orderId)
  await lookAtDesigns(caller, [order.id])
  const reason = body.materialReason?.trim() ? body.materialReason.trim() : null
  // "Start anyway", a tick: the release keeps why it went on in the app's own words.
  const materialTicked = reason === null && (body.override?.codes.includes('MATERIAL') ?? false)
  let released: readonly { readonly companyId: string; readonly siteId: string }[] = [] // gh-s4-speed-material-memo
  const { result } = await withCreditHolds(caller, idempotencyKey, () =>
    withGateRecords(caller, idempotencyKey, () =>
      command(caller, { name: 'production.printAndStart', idempotencyKey, input: { orderId, ...body }, record: { type: 'SalesOrder', id: order.id, expectedVersion: body.version } }, async (tools) => {
        const { tx } = tools
        const current = await orderNow(tx, order.id)
        // 1. Only a confirmed order, printed once.
        if (!PRINT_START_ORDER_STATUSES.includes(current.status)) refusedPrint('NOT_CONFIRMED', notConfirmedWords(current.status))
        const earlier = (await printsOf(tx, current.id)).find((row) => row.kind === 'FIRST')
        if (earlier && !options.kit) refusedPrint('PRINTED', printedAlreadyWords(await companyDay(tx, current.companyId, earlier.createdAt)))

        // What this press starts: the lines that wait for the yes to their own first piece stay ("Make the rest" starts them later, also after
        // the others were printed); when nothing else is left, the press asks. Read before the print's own row stands there.
        await holdFirstPieces(tx, [current.id])
        const at = await linesAtStart(tx, current, await goodsLinesOf(tx, current.id, true), earlier !== undefined, options.withoutYes === true)
        if (earlier && at.over && at.noSize) throw new DomainError('conflict', NO_SIZE_YET_WORDS.en, [{ path: 'refusal/NO_SIZE', message: NO_SIZE_YET_WORDS.en, words: NO_SIZE_YET_WORDS }], { en: NO_SIZE_YET_WORDS.en, it: NO_SIZE_YET_WORDS.it })
        if (earlier && at.over) refusedPrint('PRINTED', printedAlreadyWords(await companyDay(tx, current.companyId, earlier.createdAt)))
        const yes = startProblems(at)

        // 2. The FIRST print, first. Of an order that starts in parts each part has its own, with a page row for every line of it.
        const { lines } = at
        const inParts = earlier !== undefined || at.left.length > 0
        const lineIds = lines.map((line) => line.id)
        const seqOf = new Map(lines.map((line) => [line.id, line.seq]))
        const files = await designFilesOf(tx, lines)
        // Every page this press prints, by its kind: a measurement sheet too (alone, of a line without a design page), when this person may print it.
        const sheets = can(actorOf(context), SALES_MEASUREMENTS_VIEW, { companyId: current.companyId, partyId: current.partyId }) ? await measurementFilesOf(tx, lines) : new Map<string, unknown>()
        const printId = newId()
        await tx.orderPrint.create({
          data: { id: printId, companyId: current.companyId, partyId: current.partyId, salesOrderId: current.id, kind: 'FIRST', pages: lines.flatMap((line) => [...(inParts || files.has(line.id) ? [{ salesOrderLineId: line.id, page: 1, kind: 'DESIGN' }] : []), ...(sheets.has(line.id) ? [{ salesOrderLineId: line.id, page: 1, kind: 'MEASUREMENTS' }] : [])]), cards: [], createdById: context.actorId },
          select: { id: true },
        })

        // 3. + 4. The missing DRAFTs, as "Make work orders…" makes them, and today's release checks of every DRAFT — the ONE rule the
        // preview reads too (owr-s3-27: printChecksInCommand).
        const found = await printChecksInCommand(tools, context, current, lines, body.override ?? null)
        const { drafts, checks } = found
        // A press with no window asks what the window would have said; the approved drawing that is on no paper is asked by both.
        const refusals = [...found.refusals, ...yes, ...(options.kit ? [...(await untoldOf(tx, context, current, lines)), ...(await sheetsKeptBack(tx, context, current, lines, true))] : await drawingProblems(tx, current.id, lines))]
        // A tick is about the products it named: another one that must be asked about since is read first.
        if (body.drawingSeen !== undefined && refusals.some((problem) => isAboutDrawing(problem.code)) && body.drawingSeen !== drawingSeen(refusals)) {
          throw new DomainError('conflict', DRAWING_ASKS_NOW.en, [{ path: 'refusal/DRAWING_ASKS_NOW', message: DRAWING_ASKS_NOW.en, words: DRAWING_ASKS_NOW }], { en: DRAWING_ASKS_NOW.en, it: DRAWING_ASKS_NOW.it })
        }
        // owr-s2-ov2b (BLOCKS A11, A13): a line whose sizes are still to follow prints its known sizes — the rest a warning, kept in the
        // print's audit (`warnings`). vid PR-17: a work order the print cannot make — its cause, a stop (STRUCTURE).
        const answer = printProblems(checks, [...refusals, ...(await customerAsksProblems(tx, current.id)), ...(await sizesToFollowProblems(tx, lines)), ...(await waysAtPrint(tx, current.id, lines, drafts)).problems, ...(await priceYesProblems(tx, current.id))], releaseRightsOf(context, current.companyId))
        const issuesOf = (problems: typeof answer.problems): Issue[] => problems.map((problem) => ({ path: `problem/${problem.code}`, message: problem.workOrderNumber ? `${problem.workOrderNumber}: ${problem.words}` : problem.words, ...(problem.said ? { words: problem.said } : {}) }))
        if (answer.refused) throw new DomainError('conflict', PRINT_REFUSED_WORDS.en, issuesOf(answer.problems), { en: PRINT_REFUSED_WORDS.en, it: PRINT_REFUSED_WORDS.it })
        if (options.kit) {
          const codes = [...(answer.needsMaterialReason && reason === null ? ['MATERIAL'] : []), ...answer.overrideCodes]
          const missing = overrideOutcome(codes.map((code) => ({ code, words: code, overridable: true })), body.override).refused.map((check) => check.code)
          const names = missing.length > 0 ? await stopNames(tx, checks, lines.map((line) => line.styleId)) : {}
          if (missing.length > 0) throw new OverrideNeededError(answer.problems.filter((problem) => missing.includes(problem.code)).map((problem) => ({ code: problem.code, words: problem.words, said: stopSaid(problem, names) ?? undefined, overridable: true })))
        }
        if (answer.needsMaterialReason && reason === null && !materialTicked) throw new DomainError('conflict', MATERIAL_REASON_WORDS.en, issuesOf(answer.problems), { en: MATERIAL_REASON_WORDS.en, it: MATERIAL_REASON_WORDS.it })
        // owr-ov-b1: every passable stop named in the kit's override, with a reason (each release passes its own with it).
        if (overrideOutcome(answer.overrideCodes.map((code) => ({ code, words: code, overridable: true })), body.override).refused.length > 0) {
          throw new DomainError('conflict', RELEASE_OVERRIDE_WORDS.en, issuesOf(answer.problems), { en: RELEASE_OVERRIDE_WORDS.en, it: RELEASE_OVERRIDE_WORDS.it })
        }
        // What the whole order asks (the yes to its first piece, its certificate): passed here, once; each release passes its own below.
        const asked = await passChecks(tools, refusals.flatMap((problem) => (problem.override ? [{ code: problem.override, words: problem.words, ...(problem.said ? { said: problem.said } : {}), overridable: true }] : [])), body.override)
        // Which product started without its page, or with an older one: by name, in both languages, for the order's history.
        const passed = refusals.flatMap(({ override, said }) => (override && said && isAboutDrawing(override) && asked.some((check) => check.code === override) ? [{ code: override, said }] : []))
        if (asked.some((check) => check.code === REST_WITHOUT_YES)) keepWithoutYes(tools, at.ask.map(({ piece }) => piece))
        const wordedCodes = answer.overrideCodes.filter((code) => code.startsWith('PRICE_YES_') || code === 'CUSTOMER_ASKS')
        // The material shortage gone past with its reason: the override kit's note on every audit row of the print.
        if (answer.needsMaterialReason) tools.overridden(reason === null ? { codes: ['MATERIAL'], reason: '', ticked: ['MATERIAL'] } : { codes: ['MATERIAL'], reason })
        // After the material (its words stand on the print too): why the work starts although the customer, or a second person, has not answered.
        if (wordedCodes.length > 0) tools.overridden({ codes: wordedCodes, reason: body.override!.reason })

        // 5. Each DRAFT released, today's release (a shortage passes with its reason; the passable stops with the kit's).
        const overrides = { ...(reason !== null || materialTicked ? { materialOverride: { reason: reason ?? TICKED_WORDS } } : {}), ...(answer.overrideCodes.length > 0 && body.override ? { override: body.override } : {}) }
        for (const draft of drafts) await releaseInCommand(tools, context, draft.id, overrides, { bumpVersion: true })
        released = drafts

        // 6. The design of every line, and the order's picture, for the floor that makes them.
        await shareDesignsWithFloor(tools, { salesOrderId: current.id, atPrint: true, reason: 'Print and start the work: the floor sees the design of each line' })

        // 7. The baskets, where the site makes them at print.
        const sites = [...new Set(drafts.map((draft) => draft.siteId))]
        const switches = await basketsAtPrintBySite(tx, sites)
        const releasedHere = new Set(drafts.map((draft) => draft.id))
        const basketed = (await workOrdersOf(tx, lineIds)).filter((workOrder) => releasedHere.has(workOrder.id) && switches.get(workOrder.siteId))
        const made = await makeBasketsInCommand(tools, context, basketed, seqOf)
        // A line that goes another way than its product: its baskets get that way as their own route (./own-ways.ts).
        const lineOfCell = new Map(basketed.flatMap((workOrder) => workOrder.cells.map((cell) => [cell.id, cell.salesOrderLineId] as const)))
        const siteOfWork = new Map(basketed.map((workOrder) => [workOrder.id, workOrder.siteId]))
        const { ways } = await waysAtPrint(tx, current.id, lines, drafts) // again: the released work orders carry their steps now
        const ownWays = await layOwnWaysInCommand(tools, context, ways, made.map((basket) => ({ id: basket.id, siteId: siteOfWork.get(basket.workOrderId)!, workOrderId: basket.workOrderId, lineId: lineOfCell.get(basket.workOrderSizeId) ?? null, quantity: basket.quantity })))

        // 8. An order without a team goes to the site's only team (../order-teams/no-team.ts; the window said so). The teams that split
        // the order's work take their baskets, in line order.
        await giveToOnlyTeam(tools, current, sites, { actorId: context.actorId, leaveOut: body.noTeam === true })
        const teams = await tx.orderTeam.findMany({ where: { salesOrderId: current.id, endedAt: null }, select: { id: true, inCharge: true, basketShare: true, bundleIds: true }, orderBy: [{ createdAt: 'asc' }, { id: 'asc' }] })
        const shares = shareBasketsAtPrint(teams.map((team) => ({ orderTeamId: team.id, inCharge: team.inCharge, basketShare: team.basketShare })), made.map((basket) => ({ bundleId: basket.id })))
        for (const team of teams) {
          const taken = shares.get(team.id)
          if (!taken || taken.length === 0) continue
          await tx.orderTeam.update({ where: { id: team.id }, data: { bundleIds: [...team.bundleIds, ...taken], version: { increment: 1 } }, select: { id: true } })
        }

        // owb-ss6 6.4 (b): the order keeps each line's structure (OrderLineStructureKept): a later rule change changes nothing on it.
        await keepStructuresInCommand(tx, { id: current.id, companyId: current.companyId, partyId: current.partyId, printId, lineIds }, context.actorId, tools.now)

        // 9. One audit row, one event. The row names every warning the print went on past (`warnings`); the ones passed with a reason
        // are the override kit's note on every row of the print (owr-b-61: `after.overridden = { codes, reason }`).
        const workOrders = drafts.map((draft) => ({ id: draft.id, number: draft.number }))
        const warnings: { code: string; workOrderNumber: string | null; words: string }[] = answer.problems.filter((problem) => problem.class === 'WARN').map((problem) => ({ code: problem.code, workOrderNumber: problem.workOrderNumber, words: problem.words }))
        // gh-s1-desk (glitch hunt 12-07, E12): the window says "The history keeps that you went on." — the print's row now names the
        // design that still waited for the customer (the preview's own check), so the words are true.
        const design = await designAnswerOf(tx, current.id, lineIds)
        if (design.waits && !options.kit) warnings.push({ code: DESIGN_WAITS, workOrderNumber: null, words: DESIGN_WAITS_WORDS })
        if (design.before && !options.kit) warnings.push({ code: DESIGN_BEFORE, workOrderNumber: null, words: DESIGN_BEFORE_WORDS })
        tools.audit({
          action: 'production.printAndStart',
          recordType: 'SalesOrder',
          recordId: current.id,
          companyId: current.companyId,
          after: { printId, workOrders, ...(found.divided.length > 0 ? { divided: found.divided } : {}), baskets: made.length, ...(ownWays > 0 ? { ownWays } : {}), materialReason: reason, warnings, ...(passed.length > 0 ? { passed } : {}), teams: Object.fromEntries([...shares].map(([teamId, ids]) => [teamId, ids.length])) },
          ...(reason ? { reason } : {}),
        })
        tools.emit({ type: 'production.order_print_started', subject: current.id, companyId: current.companyId, payload: { salesOrderId: current.id, printId, workOrderIds: workOrders.map((entry) => entry.id), baskets: made.length, partyId: current.partyId } })
        return { printId, orderId: current.id, workOrders, baskets: made.length, version: tools.record!.version }
      }),
    ),
  )
  // gh-s4-speed-material-memo: each site it released on — its floor's flags read the plan again.
  for (const draft of released) dropMaterialMemo({ tenantId: context.tenantId, companyId: draft.companyId, siteId: draft.siteId })
  return result
}

/** The ways of the lines whose work orders this print releases (./own-ways.ts), with what cannot be done: the preview's dry run says it before the press. */
export async function waysAtPrint(tx: CommandTools['tx'], orderId: string, lines: readonly PrintLine[], drafts: readonly Pick<PrintDraft, 'id' | 'siteId'>[]) {
  const released = new Set(drafts.map((draft) => draft.id))
  const workOrders = (await workOrdersOf(tx, lines.map((line) => line.id))).filter((workOrder) => released.has(workOrder.id))
  const switches = await basketsAtPrintBySite(tx, [...new Set(workOrders.map((workOrder) => workOrder.siteId))])
  const here = await ownWaysOf(tx, orderId, workOrders.filter((workOrder) => switches.get(workOrder.siteId)))
  const elsewhere = await ownWaysOf(tx, orderId, workOrders.filter((workOrder) => !switches.get(workOrder.siteId)))
  const seqOf = new Map(lines.map((line) => [line.id, line.seq]))
  const later = [...new Set(elsewhere.ways.map((way) => seqOf.get(way.lineId) ?? 0))].sort((a, b) => a - b)
  return { ways: here.ways, problems: [...here.problems, ...(later.length > 0 ? [wayAtCutting(later)] : [])] }
}

/** A DRAFT the print releases: its id, number and site, and whether THIS command made it (step 3). */
export interface PrintDraft {
  readonly id: string
  readonly number: string
  readonly siteId: string
  readonly styleId: string
  readonly styleCode: string
  readonly companyId: string
  /** The label template the release freezes (the compliance gate reads it, as the release's gate does). */
  readonly labelTemplateId: string | null
  /** owr-ov-b3 (BLOCKS B9): its revision (a DRAFT one the release may release first). */
  readonly revisionId: string | null
  readonly made: boolean
}

/** The product a missing or too narrow garment label is about: the window names it, and makes the missing one. */
const labelParamsOf = (style: { readonly id: string; readonly code: string }): Record<string, ProblemParams> => {
  const product = { style: style.code, styleId: style.id }
  return { [NO_LABEL_PATH]: product, [LABEL_NUMBER_PATH]: product, [LABEL_ROOM_PATH]: product }
}

/**
 * Steps 3 and 4 of the print, in ONE place (owr-s3-27: the command runs them, and the preview runs them in a transaction it rolls back,
 * so it names every problem the press will answer — a work order still to make included): the missing DRAFTs, as "Make work orders…"
 * makes them (createWorkOrderInCommand, right 'PRINT'), then today's release checks of every DRAFT of the order (no override), by work
 * order.
 *
 * vid PR-17 (found while scripting OFF-10, 2026-12-20: "Size 52 is not in the style's size range." came out as "a making site or a number
 * series is missing"): a work order it cannot make is one of `refusals`, each cause its own code and words, every one at once —
 * MAKING_SITE (lines with no site where the company has several plants), WORK_ORDER_SERIES (no active series: said once), SAME_SIZE_TWICE
 * (two lines of one colour and size, by size), FR-2: MAKING_SITE_INACTIVE (the lines' site is not an active plant) and REVISION_OBSOLETE
 * (the lines are ordered to an obsolete revision), by the create's issue path, else WORK_ORDERS: the create's own words (its problems',
 * when it lists them). A size out
 * of the style's range is no refusal: the cell is made (the create's `anySize` for the print) and its release check warns SIZE_RANGE,
 * with the line, the size and the range (`params`). The press refuses while there is a refusal (and the whole command rolls back).
 */
export async function printChecksInCommand(
  tools: CommandTools,
  context: Parameters<typeof createWorkOrderInCommand>[1],
  current: Parameters<typeof draftGroupsOf>[1] & { readonly id: string; readonly partyId: string },
  lines: readonly PrintLine[],
  /** owr-ov-bmig (B4): the press's override (null: none); undefined — the preview's rolled-back dry run. */
  override?: OverrideInput | null,
  /** "Make one first" (../one-first): one piece of this size, of the ONE line given, and nothing else. */
  onePiece?: { readonly size: string },
): Promise<{ drafts: PrintDraft[]; checks: WorkOrderChecks[]; refusals: ExtraProblem[]; divided: Divided[] }> {
  const { tx } = tools
  const before = new Set((await workOrdersOf(tx, lines.map((line) => line.id))).map((workOrder) => workOrder.id))
  await keepToMeasureInCommand(tools, lines)
  // A prepared work order that makes another order too is divided: only this order starts. (One piece made first takes nothing from a prepared one.)
  const divided = onePiece ? [] : await divideShared(tools, context, lines)
  const open = await draftGroupsOf(tx, current, lines)
  const groups = onePiece ? open.map((group) => ({ ...group, pieces: 1, lines: group.lines.map((line) => ({ ...line, sizes: line.sizes.filter((size) => size.size === onePiece.size).map((size) => ({ ...size, quantity: 1 })) })) })) : open
  const refusals: ExtraProblem[] = []
  const refuse = (code: ExtraProblem['code'], words: string, params?: ProblemParams): void => {
    refusals.push({ code, workOrderNumber: null, words, ...(params ? { params } : {}) })
  }
  // vid PR-17: no number series — no work order the print makes can be numbered (said once, not once per work order).
  const noSeries = groups.length > 0 && !(await hasSeries(tx, current.companyId, 'WORK_ORDER'))
  if (noSeries) refuse('WORK_ORDER_SERIES', WORK_ORDER_SERIES_WORDS)
  const lineOf = new Map(lines.map((line) => [line.id, line]))
  // owr-ov-bmig (BLOCKS B4): a made-to-measure unit with no measurement profile is made all the same with a reason (MEASUREMENTS: its
  // measures in the order's files); the cell guard reads the code, so the press passes it before the draft is written. The preview's
  // dry run (rolled back) sets it too, so its release checks list the warning the press then asks a reason for.
  const bare = await tx.salesOrderLine.findMany({ where: { id: { in: groups.flatMap((group) => group.lines.map((line) => line.salesOrderLineId)) }, kind: 'MADE_TO_MEASURE', measurementProfileId: null }, select: { seq: true }, orderBy: { seq: 'asc' } })
  if (bare.length > 0) {
    const words = `Line ${bare.map((line) => line.seq).join(', ')}: a made-to-measure unit with no measurement profile is made with its measures in the order's files.`
    if (override === undefined) await tx.$queryRaw`SELECT "factory_override_allow"(ARRAY['MEASUREMENTS']::text[], 'the print preview (rolled back)') AS ok`
    else await passChecks(tools, [{ code: 'MEASUREMENTS', ...inBoth(words, `${bare.length === 1 ? 'Riga' : 'Righe'} ${bare.map((line) => line.seq).join(', ')}: un capo su misura senza scheda delle misure si fa con le misure che sono nei file dell’ordine.`), overridable: true }], override)
  }
  for (const group of groups) {
    // vid PR-17: each cause its own words; the work orders that can be made are made (and checked) all the same, so every one is said.
    if (!group.siteId) {
      refuse('MAKING_SITE', makingSiteWords(group.styleCode), { style: group.styleCode })
      continue
    }
    const twice = sameSizeTwice(group.lines.flatMap((entry) => {
      const line = lineOf.get(entry.salesOrderLineId)
      return line ? [{ seq: line.seq, colourwayId: line.colourwayId, sizes: entry.sizes }] : []
    }))
    for (const clash of twice) refuse('SAME_SIZE_TWICE', sameSizeTwiceWords(group.styleCode, clash.lines, clash.size), { style: group.styleCode, lines: clash.lines.join(', '), size: clash.size })
    if (twice.length > 0 || noSeries) continue
    try {
      await createWorkOrderInCommand(
        tools,
        context,
        { siteId: group.siteId, ...(group.styleRevisionId ? { styleRevisionId: group.styleRevisionId } : {}), lines: group.lines.map((line) => ({ salesOrderLineId: line.salesOrderLineId, sizes: [...line.sizes] })) },
        NO_CHANGE,
        'PRINT',
      )
    } catch (error) {
      // A refusal in words (thrown before the create writes: the transaction goes on); a right or a line out of reach stays the error it is.
      if (!(error instanceof DomainError) || error instanceof ForbiddenError || error instanceof NotFoundError) throw error
      // FR-2 (R2 #16): the two rare causes by the refusal's path (never its English): the lines' making site is not an active plant;
      // the lines are ordered to a revision that is OBSOLETE now (read again: the path alone also holds "not a revision of the style").
      const path = error.issues?.[0]?.path
      if (path === 'body/siteId') {
        refuse('MAKING_SITE_INACTIVE', makingSiteInactiveWords(group.styleCode), { style: group.styleCode })
        continue
      }
      const obsolete = path === 'body/styleRevisionId' && group.styleRevisionId ? await tx.styleRevision.findUnique({ where: { id: group.styleRevisionId }, select: { revision: true, status: true } }) : null
      if (obsolete?.status === 'OBSOLETE') {
        refuse('REVISION_OBSOLETE', revisionObsoleteWords(group.styleCode, obsolete.revision), { style: group.styleCode, revision: obsolete.revision })
        continue
      }
      const cause = error.issues && error.issues.length > 0 ? [...new Set(error.issues.map((issue) => issue.message))].join(' ') : error.message
      refuse('WORK_ORDERS', workOrderRefusedWords(group.styleCode, cause), { style: group.styleCode, cause })
    }
  }
  const drafts: PrintDraft[] = []
  const checks: WorkOrderChecks[] = []
  const starting = new Set<string>()
  const sizeIds: string[] = []
  for (const workOrder of await workOrdersOf(tx, lines.map((line) => line.id))) {
    const header = (await readWorkOrder(tx, workOrder.id))!
    if (!beforeRelease(header)) continue
    const facts = await readReleaseFacts(tx, await readBasics(tx, header), tools.now, undefined, 'whenShort')
    for (const cell of facts.cells) if (cell.salesOrderLineId) starting.add(cell.salesOrderLineId)
    sizeIds.push(...facts.cells.map((cell) => cell.id))
    // vid PR-17: a cell out of the style's range — its line, size and the range, for SIZE_RANGE's words (the CELLS check's path).
    const range = facts.style.sizes.join(', ')
    const outside = facts.cells.filter((cell) => cell.lineSeq !== null && !sizeFitsStyle(cell.size, facts.style))
    const params = Object.fromEntries(outside.map((cell): [string, ProblemParams] => [`cells/${cell.id}/size`, { line: cell.lineSeq!, size: cell.size, range }]))
    checks.push({ workOrderNumber: workOrder.number, product: { id: header.styleId, code: facts.style.code }, checklist: checklistOf(facts, null), params: { ...params, ...labelParamsOf(facts.style) } })
    drafts.push({ id: workOrder.id, number: workOrder.number, siteId: workOrder.siteId, styleId: header.styleId, styleCode: facts.style.code, companyId: header.companyId, labelTemplateId: facts.label?.id ?? facts.ownLabel?.id ?? null, revisionId: header.styleRevisionId ?? null, made: !before.has(workOrder.id) })
  }
  // Nobody said yet if the product protects its rider: that is asked first and alone, for what it needs by law follows from the answer.
  const styleIds = [...new Set(drafts.map((draft) => draft.styleId))]
  const notSaid = new Map((styleIds.length === 0 ? [] : await tx.style.findMany({ where: { id: { in: styleIds }, protectionSaid: false }, select: { id: true, code: true, name: true }, orderBy: { code: 'asc' } })).map((style) => [style.id, style]))
  for (const style of notSaid.values()) {
    const said = protectionNotSaidWords(style.name)
    refusals.push({ code: 'PROTECTION_NOT_SAID', workOrderNumber: null, product: { id: style.id, code: style.code }, words: said.en, said })
  }
  for (const [index, entry] of checks.entries()) {
    if (!notSaid.has(drafts[index]!.styleId)) continue
    checks[index] = { ...entry, checklist: { ...entry.checklist, checks: entry.checklist.checks.map((check) => (check.code === 'CERTIFICATE' && check.state === 'BLOCKED' ? { ...check, state: 'NOT_REQUIRED', problems: [] } : check)) } }
  }
  // A version that its certificate does not cover yet: asked before its work starts, of one piece too.
  const today = await companyDay(tx, current.companyId, tools.now) // a question of the order: on its company's clock
  const numbers = can(actorOf(context), CERTIFICATES_VIEW, { companyId: current.companyId, partyId: current.partyId })
  refusals.push(...(await certificateProblems(tx, { sizeIds, numbers }, today)))
  // Whose measures: every line this print PRINTS a page of, whatever became of its work order before (prepared, or released by hand).
  refusals.push(...(await measuresToCome(tx, onePiece ? null : current.id, lines)))
  // What a made-to-measure piece says of itself before the leather is cut: only of the lines this press starts.
  refusals.push(...(await unitProblems(tx, [...starting].map((id) => ({ id })), today)))
  return { drafts, checks, refusals, divided }
}

/**
 * Inside the print's command: the baskets of these work orders (just released, at sites that make baskets at print), in line order,
 * with codes from the tenant's BUNDLE counter (blocks of ≤ 1000). No production.bundle_created (see the module's head). The answer:
 * the baskets made, in line order.
 */
export async function makeBasketsInCommand(
  tools: CommandTools,
  context: Parameters<typeof allocateScanIds>[0]['context'],
  workOrders: Awaited<ReturnType<typeof workOrdersOf>>,
  seqOf: ReadonlyMap<string, number>,
): Promise<{ id: string; workOrderId: string; workOrderSizeId: string; quantity: number }[]> {
  if (workOrders.length === 0) return []
  const { tx } = tools
  const active = await tx.bundle.groupBy({ by: ['workOrderSizeId'], where: { workOrderId: { in: workOrders.map((workOrder) => workOrder.id) }, status: 'ACTIVE' }, _count: { _all: true } })
  const activeOf = new Map(active.map((row) => [row.workOrderSizeId, row._count._all]))
  const plan = basketsAtPrint({
    switchOn: true,
    workOrders: workOrders.map((workOrder) => ({
      workOrderId: workOrder.id,
      status: workOrder.status as 'RELEASED',
      kind: workOrder.kind as 'SIZE_GRID',
      smallParts: workOrder.smallParts,
      cells: workOrder.cells.map((cell) => ({ workOrderSizeId: cell.id, quantity: cell.quantity, activeBundles: activeOf.get(cell.id) ?? 0 })),
    })),
  })
  if (!plan.ok) {
    const words =
      plan.refusal.code === 'TOO_MANY'
        ? tooManyBasketsWords(plan.refusal.count ?? 0) // owr-ov-b1 (BLOCKS B27): the preview says the same before the press
        : plan.refusal.code === 'ALREADY_MADE'
          ? 'A cell of these work orders has baskets already: use Print again… to print their cards.'
          : 'A work order of this order is not released: the baskets are made once it is.'
    refusedPrint(`BASKETS_${plan.refusal.code}`, words)
  }
  // In line order: the order's line seq, then the work order's cell order (basketsAtPrint keeps work order and cell order).
  const siteOf = new Map(workOrders.map((workOrder) => [workOrder.id, workOrder.siteId]))
  const lineOfCell = new Map(workOrders.flatMap((workOrder) => workOrder.cells.map((cell) => [cell.id, cell.salesOrderLineId] as const)))
  const baskets = plan.baskets.map((basket, index) => ({ ...basket, index })).sort((a, b) => (seqOf.get(lineOfCell.get(a.workOrderSizeId) ?? '') ?? 0) - (seqOf.get(lineOfCell.get(b.workOrderSizeId) ?? '') ?? 0) || a.index - b.index)
  const codes: string[] = []
  for (let start = 0; start < baskets.length; start += MAX_BLOCK_SIZE) {
    const count = Math.min(MAX_BLOCK_SIZE, baskets.length - start)
    codes.push(...(await allocateScanIds({ tx, context, now: tools.now }, 'BUNDLE', count)).codes)
  }
  const createdById = context.audience === 'office' ? context.actorId : null
  const rows = baskets.map((basket, index) => ({
    id: newId(),
    siteId: siteOf.get(basket.workOrderId)!,
    workOrderId: basket.workOrderId,
    workOrderSizeId: basket.workOrderSizeId,
    code: codes[index]!,
    quantity: basket.quantity,
    madeAtPrint: true,
    createdAt: tools.now,
    updatedAt: tools.now,
    createdById,
  }))
  // owr-ov-b1 (BLOCKS B27): written in blocks, so a large print stays one command of modest statements.
  for (let start = 0; start < rows.length; start += MAX_BASKET_BLOCK) await tx.bundle.createMany({ data: rows.slice(start, start + MAX_BASKET_BLOCK) })
  return rows.map((row) => ({ id: row.id, workOrderId: row.workOrderId, workOrderSizeId: row.workOrderSizeId, quantity: row.quantity }))
}
