import { isToMeasureOnly } from '@nexus/factory-domain/product/styles/to-measure'
import { FIRST_YES_WAITS } from '@nexus/factory-domain/production/one-first/rules'
import { DomainError, ForbiddenError, NotFoundError } from '@nexus/factory-domain/core/errors'
import { toUtcIso } from '@nexus/factory-domain/core/time'
import { isCertificateCoverage } from '@nexus/factory-domain/compliance/requirements/rules'
import { printProblems, type ExtraProblem, type WorkOrderChecks } from '@nexus/factory-domain/production/print-start/checks'
// owr-ov-b1 (BLOCKS B27; the override kit): the basket limit said before the press; the release's stops this person may pass.
import { MAX_BASKETS_AT_PRINT, tooManyBasketsWords } from '@nexus/factory-domain/production/baskets/at-print'
import { draftRevisionOfChecks, productStopsInCommand, releaseRightsOf } from '../work-orders/release'
import { printStartState, PRINT_START_ORDER_STATUSES } from '@nexus/factory-domain/production/print-start/prints'
import { command, type CommandCaller } from '../../../core/command'
import type { FactoryClient } from '@nexus/factory-db'
import { rememberReads } from '../../../core/remember-reads'
import { serverClock } from '../../../core/time'
import { workOrderGate } from '../../compliance/gates/at-steps'
import { planCredit } from '../../sales/credit/check'
import { FILES_READ } from '@nexus/factory-domain/auth/permissions/catalogue'
import { floorFilesAtPrint } from '../../sales/orders/floor-designs'
import { cameWithOf, NOTHING_CAME } from './came-with'
import { readDesigns } from './design-facts'
import { lookAtDesigns } from './page-counts'
import { drawingOf, drawingProblems, drawingSeen, pagesToSay, standsOf } from './drawing'
import { sheetsKeptBack } from './kept-back'
import { basketsAtPrintBySite, basketsOfCell, codeNumberOf, codeWordsOf, customerAsksProblems, designFilesOf, draftGroupsOf, productLooksOf, goodsLinesOf, measurementFilesOf, orderNow, priceYesProblems, designAnswerOf, printOrder, printsOf, certificatesLater, sizesToFollowProblems, workOrdersOf } from './store'
import { printChecksInCommand, waysAtPrint } from './start'
import { onlyTeamAt } from '../order-teams/no-team'
// owb-ss2b: the saved places of the scan code.
import { placedCount } from '@nexus/factory-domain/production/print-start/placement'
import { namesOf, placeKey, placementsOf } from '../prints/placements'
// owb-ss-lm2a (look match): the measurement page is body data (as the print sheet reads it); the card's customer CODE.
import { can } from '@nexus/factory-domain/core/permissions'
import { seesPrices } from '@nexus/factory-domain/files/priced'
import { floorCustomer } from '@nexus/factory-domain/production/floor-customer'
import { SALES_MEASUREMENTS_VIEW } from '@nexus/factory-domain/sales/measure-link/permissions'
import { actorOf } from '../../../core/context'
import { linesAtStart, startProblems } from '../one-first/yes'
import { namesFor } from './whose'

/** What is asked about a line that is cut to one person's measures. */
const MEASURE_CODES: ReadonlySet<string> = new Set(['MEASUREMENTS', 'SEVERAL_TO_MEASURE', 'SEVERAL_SHEETS'])
/**
 * GET /production/orders/:orderId/print-start (production.print.start; owb- order workflow, S3 ss2 step 2.2; settles L1, L6; the
 * Shape of build/briefs/owb-ss2.md). What "Print and start the work" would do now, read without a command: the work orders (the
 * ones there are, and one per group of lines still to make — `workOrderId` null), today's release checks of every DRAFT work order
 * and the customer's credit, each problem classed (law, money, structure, hold refuse; a material shortage, a credit warning or —
 * owr-print-override — a made-to-measure piece without its measurements warn), the baskets it would make where the site makes them at print, the design pages. A work order still to make is checked
 * when the print makes it (the command lists its problems in the same words).
 *
 * owb-ss-lm2a (the look match of the window, prototype office.js modal 'cards'): `designWaits` — the newest PROOF or ARTWORK approval of
 * the order or a line (withdrawn ones aside) still waits for the customer (the window warns "You can print now"; the orders sheet's own
 * rule) · `card` — what the sample basket card prints: the customer's CODE (never the name) and the due day · each page's
 * `contentType`, and the line's `measurement` page (its newest measurement sheet) for a reader of measurements only (body data, as the
 * print sheet sends it).
 * owb-ss-lm2b: `printedAgain` — Print again's "Printed again before": the order's last three prints again, newest first.
 * owr-s3-25 (25A, 26A; the Owner's yes of 2026-12-02 02:59): each page's `workOrderNumber` — the number its code WILL carry when the
 * line's work order is already made (the print sheet prints that work order's number as the page's code and under it); null: the
 * print makes it, so its number is not known yet · `codeNumber` — what the window writes under the code (store codeNumberOf: that
 * number, else the design's form, the order's number and the line's place) · each page's `picture` — of a line without a design
 * page: its product's picture (store productLooksOf), as its basket cards print it; null: it has a design page (the window draws that page in its
 * place, as the card does), or there is none (never the order's picture).
 */
export const printStartPreview = (caller: CommandCaller, orderId: string) => previewWith(caller, orderId, rememberReads)

/**
 * `reads`: how the client answers inside a transaction. The rules of a print are many and each reads the line, the product and the revision for itself:
 * the same question gets the same answer until something is written (core/remember-reads). preview-reads.pg.vitest.test.ts holds the answer against the one
 * of a client that asks every time.
 */
export async function previewWith(asker: CommandCaller, orderId: string, reads: (client: FactoryClient) => FactoryClient) {
  const caller: CommandCaller = { factoryContext: asker.factoryContext, withClient: (work) => asker.withClient((client) => work(reads(client))) }
  const { order, context } = await printOrder(caller, orderId)
  await lookAtDesigns(caller, [order.id])
  // owr-s3-27: the press's own steps 3 and 4, run and rolled back — every problem the press will answer, before the press.
  const dry = PRINT_START_ORDER_STATUSES.includes(order.status) ? await dryRunChecks(caller, context, order.id) : null
  // One transaction for all its reads: each alone would begin and end one of its own, three trips to the database around every question. Its limits are
  // short: the dry run before it has its own (core/command), and the web waits 30 s for the two.
  return caller.withClient((client) => client.$transaction(async (db) => {
    const prints = await printsOf(db, order.id)
    const first = prints.find((row) => row.kind === 'FIRST') ?? null
    const lines = await goodsLinesOf(db, order.id, first === null)
    const lineOf = new Map(lines.map((line) => [line.id, line]))
    const workOrders = await workOrdersOf(db, lines.map((line) => line.id))
    const groups = await draftGroupsOf(db, order, lines)

    // owr-s3-27: today's release checks of every DRAFT — the ones there are AND the ones the print makes — and the compliance gate of
    // each, from the dry run (no override: a shortage shows as a warning). A printed order is not checked (the press refuses it so).
    const checks: WorkOrderChecks[] = first ? [] : [...(dry?.checks ?? [])]
    // The customer's credit at the release step (a HOLD refuses, a WARN warns), as the release's own credit gate reads it.
    const extras: ExtraProblem[] = first ? [] : [...(dry?.extras ?? [])]
    const credit = await planCredit(db, { step: 'RELEASE', partyId: order.partyId, companyId: order.companyId, now: serverClock.now(), askers: [context.actorId] })
    if (credit?.result === 'HOLD') extras.push({ code: 'CREDIT_HOLD', workOrderNumber: null, words: credit.words })
    else if (credit?.result === 'WARN') extras.push({ code: 'CREDIT_WARN', workOrderNumber: null, words: credit.words })
    // owr-s2-ov2b (BLOCKS A11, A13): a line whose sizes are still to follow prints its known sizes — the rest, a warning.
    const designs = await readDesigns(db, order.id)
    const aboutDrawing = first ? [] : await drawingProblems(db, order.id, lines, designs)
    if (!first) extras.push(...(await customerAsksProblems(db, order.id)), ...(await sizesToFollowProblems(db, lines)), ...(await certificatesLater(db, order, lines, serverClock.now())), ...(await priceYesProblems(db, order.id)), ...aboutDrawing)

    if (!first) extras.push(...(await sheetsKeptBack(db, context, order, lines)))
    const scope = { companyId: order.companyId, partyId: order.partyId }
    const seesSheets = can(actorOf(context), SALES_MEASUREMENTS_VIEW, scope)

    // The baskets, where the making site makes them at print (a work order still to make: its group's site).
    const switches = await basketsAtPrintBySite(db, [...workOrders.map((workOrder) => workOrder.siteId), ...groups.flatMap((group) => (group.siteId ? [group.siteId] : []))])
    const basketsByLine = new Map<string, number>()
    // A line that waits for the yes to its own first piece starts later: no basket of it now.
    const waits = new Set(extras.flatMap((problem) => (problem.code === FIRST_YES_WAITS ? [problem.params?.line] : [])))
    const stays = (lineId: string | null): boolean => lineId !== null && waits.has(lineOf.get(lineId)?.seq)
    for (const workOrder of workOrders) {
      // Only the DRAFTs this print releases get baskets (one released before keeps what it has).
      if (!switches.get(workOrder.siteId) || workOrder.status !== 'DRAFT') continue
      for (const cell of workOrder.cells) if (cell.salesOrderLineId && !stays(cell.salesOrderLineId)) basketsByLine.set(cell.salesOrderLineId, (basketsByLine.get(cell.salesOrderLineId) ?? 0) + basketsOfCell(workOrder, cell.quantity))
    }
    for (const group of groups) {
      if (!group.siteId || !switches.get(group.siteId)) continue
      for (const line of group.lines) if (!stays(line.salesOrderLineId)) basketsByLine.set(line.salesOrderLineId, (basketsByLine.get(line.salesOrderLineId) ?? 0) + line.sizes.reduce((sum, size) => sum + basketsOfCell(group, size.quantity), 0))
    }
    // owr-ov-b1 (BLOCKS B27): more baskets than one print makes — the press refuses it; the window says it now, before the press.
    const basketCount = [...basketsByLine.values()].reduce((sum, count) => sum + count, 0)
    if (!first && basketCount > MAX_BASKETS_AT_PRINT) extras.push({ code: 'BASKETS', workOrderNumber: null, words: tooManyBasketsWords(basketCount), params: { count: basketCount, max: MAX_BASKETS_AT_PRINT } })
    const answer = printProblems(checks, extras, releaseRightsOf(context, order.companyId))
    const styleIds = [...new Set(answer.problems.flatMap((problem) => (problem.product ? [problem.product.id] : [])))]
    const called = new Map((styleIds.length === 0 ? [] : await db.style.findMany({ where: { id: { in: styleIds } }, select: { id: true, name: true } })).map((style) => [style.id, style.name]))
    const productNames = new Map((await db.style.findMany({ where: { id: { in: [...new Set(lines.map((line) => line.styleId))] } }, select: { id: true, name: true } })).map((style) => [style.id, style.name]))
    const files = await designFilesOf(db, lines)
    // owb-ss-lm2a: the measurement page only for a reader of measurements over the order (as the print sheet).
    const measures = seesSheets ? await measurementFilesOf(db, lines) : new Map<string, { fileId: string; contentType: string }>()
    // "Line 20 has no measures": whose they are is what the office asks next. A name, for the same reader alone.
    const aboutMeasures = new Set(answer.problems.flatMap((problem) => (MEASURE_CODES.has(problem.code) && problem.params?.line !== undefined ? [problem.params.line] : [])))
    // Two lines of one product are told apart by their number, and by whose they are.
    const showsPages = pagesToSay(designs) || [...designs.shows.values()].some((shown) => shown.page !== null)
    const whoOf = await namesFor(db, context, order, lines.filter((line) => showsPages || aboutMeasures.has(line.seq)))
    // owb-ss2b: page 1 of each line's design file is placed when a place is saved for it.
    const places = await placementsOf(db, order.id)
    // owr-s3-25: the work order whose number a line's page carries — the first by number, as the print sheet takes it.
    const workOrderOfLine = new Map<string, string>()
    for (const workOrder of workOrders) for (const cell of workOrder.cells) if (cell.salesOrderLineId && !workOrderOfLine.has(cell.salesOrderLineId)) workOrderOfLine.set(cell.salesOrderLineId, workOrder.number)
    const codeWords = await codeWordsOf(db, lines, workOrders)
    // What the floor will be able to open: the office reads it before the press (a drawing can hold a price or a name).
    const opensFiles = can(actorOf(context), FILES_READ, { companyId: order.companyId, partyId: order.partyId })
    const floorFiles = await floorFilesAtPrint(db, order, lines)
    const drawing = await drawingOf(db, order.id, lines, designs)
    // The picture each basket card will carry, before a basket exists (../baskets/pictures.ts cardPicturesOf, the same order): the design of its
    // line, which stands beside it as the page; a line without one, its product's.
    const garmentAsk = (line: (typeof lines)[number]) => ({ key: line.id, styleId: line.styleId, styleRevisionId: line.styleRevisionId, colourwayId: line.colourwayId, tenantId: context.tenantId, companyId: order.companyId })
    const looks = await productLooksOf(db, lines.filter((line) => !files.has(line.id)).map(garmentAsk))
    const pages = lines.map((line, index) => {
      const file = files.get(line.id)
      const measure = measures.get(line.id) ?? null
      return {
        salesOrderLineId: line.id,
        seq: line.seq,
        label: lineOf.get(line.id)!.label,
        fileId: file?.fileId ?? null,
        pageCount: null,
        placed: file ? places.has(placeKey(line.id, file.fileId, 1)) : false,
        contentType: file?.contentType ?? null,
        measurement: measure ? { fileId: measure.fileId, contentType: measure.contentType } : null,
        workOrderNumber: workOrderOfLine.get(line.id) ?? null,
        codeNumber: codeNumberOf(order.number, index + 1, codeWords.get(line.id) ?? null),
        picture: looks.get(line.id) ?? null,
        name: productNames.get(line.styleId) ?? line.styleCode,
        at: standsOf(designs, line.id),
        who: showsPages ? (whoOf.get(line.seq) ?? null) : null,
      }
    })
    // Who gets the work: the teams this order was given to, the one in charge first. None: each team of the site can take it.
    const teams = await db.orderTeam.findMany({ where: { salesOrderId: order.id, endedAt: null }, select: { inCharge: true, team: { select: { name: true } } }, orderBy: [{ inCharge: 'desc' }, { createdAt: 'asc' }, { id: 'asc' }] })
    const design = await designAnswerOf(db, order.id, lines.map((line) => line.id))
    // owb-ss-lm2b: "Printed again before" — the last three prints again, newest first (who, when, why, how many pages and cards).
    const agains = prints.filter((row) => row.kind === 'AGAIN').slice(-3).reverse()
    const printers = await namesOf(db, agains.map((row) => row.createdById))
    const party = await db.party.findUnique({ where: { id: order.partyId }, select: { code: true } })
    const due = order.promiseDate ?? order.requestedDate
    // The team the press gives the order to (the sites the print starts work on: its DRAFTs and the work orders it makes).
    const startsAt = [...workOrders.filter((workOrder) => workOrder.status === 'DRAFT').map((workOrder) => workOrder.siteId), ...groups.flatMap((group) => (group.siteId ? [group.siteId] : []))]
    const onlyTeam = first ? null : await onlyTeamAt(db, order, startsAt)
    const sews = startsAt[0] ?? workOrders[0]?.siteId ?? null
    const floorLanguages = sews === null ? [] : [...((await db.site.findUnique({ where: { id: sews }, select: { floorLocales: true } }))?.floorLocales ?? [])]
    const basketLines = lines.filter((line) => (basketsByLine.get(line.id) ?? 0) > 0).map((line) => ({ salesOrderLineId: line.id, label: line.label, baskets: basketsByLine.get(line.id)! }))
    return {
      orderId: order.id,
      version: order.version,
      state: printStartState(order, first?.createdAt ?? null),
      printedAt: first ? toUtcIso(first.createdAt) : null,
      basketsAtPrint: [...switches.values()].some(Boolean),
      workOrders: [
        ...workOrders.map((workOrder) => ({ workOrderId: workOrder.id, number: workOrder.number, styleCode: workOrder.styleCode, pieces: workOrder.cells.reduce((sum, cell) => sum + cell.quantity, 0), status: workOrder.status })),
        ...groups.map((group) => ({ workOrderId: null, number: null, styleCode: group.styleCode, pieces: group.pieces, status: null })),
      ],
      problems: answer.problems.map((problem) => ({ ...problem, ...(problem.product ? { product: { ...problem.product, name: called.get(problem.product.id) } } : {}), ...(MEASURE_CODES.has(problem.code) && whoOf.has(Number(problem.params?.line)) ? { who: whoOf.get(Number(problem.params?.line))! } : {}) })),
      refused: answer.refused,
      needsMaterialReason: answer.needsMaterialReason,
      overrideCodes: [...answer.overrideCodes], // owr-print-override, owr-ov-b1
      baskets: { count: basketLines.reduce((sum, line) => sum + line.baskets, 0), lines: basketLines },
      pages,
      // owb-ss2b: the design pages that carry a saved place (ScanCodePlacement) — "0 of 3 placed" never stops the print.
      placed: placedCount(pages.filter((page) => page.fileId !== null)),
      floorFiles: floorFiles.map((file) => ({ ...file, lineIds: [...file.lineIds], name: opensFiles ? file.name : null })),
      drawing: drawing ? { ...drawing, files: drawing.files.map((file) => ({ ...file, name: opensFiles ? file.name : null })) } : null,
      drawingPages: pagesToSay(designs),
      cameWith: opensFiles && !first ? await cameWithOf(db, order.id, designs, lines.filter((line) => !designs.shows.has(line.id)), seesPrices(actorOf(context))) : NOTHING_CAME,
      drawingSeen: drawingSeen(aboutDrawing),
      designWaits: design.waits,
      designBefore: design.before,
      teams: teams.map((row) => ({ name: row.team.name, inCharge: row.inCharge })),
      printedAgain: agains.map((row) => ({ at: toUtcIso(row.createdAt), by: row.createdById ? (printers.get(row.createdById) ?? null) : null, reason: row.reason ?? 'ONE_MORE_COPY', note: row.note, pages: row.pages.length, cards: row.cards.length })),
      card: { customerCode: floorCustomer(party ? [party] : []) ?? '', dueDate: due ? due.toISOString().slice(0, 10) : null, floorLanguages },
      onlyTeam: onlyTeam ? { id: onlyTeam.id, name: onlyTeam.name } : null,
      dividedFrom: first ? [] : (dry?.divided ?? []),
    }
  }, { maxWait: 5_000, timeout: 10_000 }))
}

/** owr-s3-27: the rollback of the preview's dry run, carrying what the steps read. */
class DryRunAnswer extends Error {
  constructor(
    readonly checks: WorkOrderChecks[],
    readonly extras: ExtraProblem[],
    /** The prepared work orders that make another order too. */
    readonly divided: string[] = [],
  ) {
    super('The print preview\'s dry run, rolled back.')
  }
}

/**
 * owr-s3-27 (honest UI: the window names every refusal the press will give, BEFORE the press): the print's steps 3 and 4 — the SAME
 * printChecksInCommand the command runs: the missing DRAFTs made as the print makes them, then today's release checks of every DRAFT —
 * and, for each DRAFT, the release's own compliance gate (workOrderGate, the one the release's releaseGate refuses with), all in one
 * transaction that is ALWAYS rolled back: no work order, no number, no audit row, no event is kept (the work order number series is a
 * row of that transaction). A work order the print would make has no number yet: its problems name none. A refusal of the work orders
 * themselves is printChecksInCommand's `refusals` (vid PR-17: each cause its own code and words — MAKING_SITE, WORK_ORDER_SERIES,
 * SAME_SIZE_TWICE, else WORK_ORDERS with the create's own words; before, ONE WORK_ORDERS problem the window said as "a making site or a
 * number series is missing" whatever the cause). Anything else the steps refuse in words is WORK_ORDERS in those words.
 */
async function dryRunChecks(caller: CommandCaller, context: Parameters<typeof printChecksInCommand>[1], orderId: string): Promise<{ checks: WorkOrderChecks[]; extras: ExtraProblem[]; divided: string[] }> {
  try {
    await command(caller, { name: 'production.printStartPreview', input: { orderId } }, async (tools) => {
      const current = await orderNow(tools.tx, orderId)
      // A printed order: the press refuses it as PRINTED (the state says so); nothing to check.
      if ((await printsOf(tools.tx, current.id)).some((row) => row.kind === 'FIRST')) throw new DryRunAnswer([], [])
      const at = await linesAtStart(tools.tx, current, await goodsLinesOf(tools.tx, current.id, true), false)
      const { lines } = at
      let found: Awaited<ReturnType<typeof printChecksInCommand>>
      try {
        found = await printChecksInCommand(tools, context, current, lines)
      } catch (error) {
        // vid PR-17: the words of the refusal itself (its problems', when it lists them), never one cause for all.
        if (error instanceof DomainError && !(error instanceof ForbiddenError) && !(error instanceof NotFoundError)) {
          const words = error.issues && error.issues.length > 0 ? [...new Set(error.issues.map((issue) => issue.message))].join(' ') : error.message
          throw new DryRunAnswer([], [{ code: 'WORK_ORDERS', workOrderNumber: null, words }])
        }
        throw error
      }
      const numberOf = (index: number) => (found.drafts[index]!.made ? null : found.drafts[index]!.number)
      const checks = found.checks.map((entry, index) => ({ ...entry, workOrderNumber: numberOf(index) }))
      const extras: ExtraProblem[] = [...found.refusals, ...(await waysAtPrint(tools.tx, current.id, lines, found.drafts)).problems, ...startProblems(at)] // vid PR-17
      const notSaid = new Set(found.refusals.flatMap((refusal) => (refusal.code === 'PROTECTION_NOT_SAID' && refusal.product ? [refusal.product.id] : [])))
      for (const [index, draft] of found.drafts.entries()) {
        // Nobody said yet if it protects its rider: said once, above; the law asks when that is answered.
        if (notSaid.has(draft.styleId)) continue
        const gate = await workOrderGate(tools.tx, 'WORK_ORDER_RELEASE', { id: draft.id, number: draft.number, companyId: draft.companyId, siteId: draft.siteId, styleId: draft.styleId, labelTemplateId: draft.labelTemplateId }, tools.now)
        const refusal = gate.decision.refusal
        // The certificate is the release's own check too (the press names that one): said once.
        const saidAlready = refusal !== null && isCertificateCoverage(refusal.line.requirement) && found.checks[index]!.checklist.checks.some((check) => check.code === 'CERTIFICATE' && check.state === 'BLOCKED')
        if (refusal && saidAlready) {
          // …in the gate's words, which name the way out; a product without sizes of its own needs those first, so that is said too.
          const style = await tools.tx.style.findUnique({ where: { id: draft.styleId }, select: { sizes: true, mtmAllowed: true } })
          const entry = checks[index]!
          const path = `certificate/${draft.styleId}`
          checks[index] = {
            ...entry,
            checklist: { ...entry.checklist, checks: entry.checklist.checks.map((check) => (check.code === 'CERTIFICATE' && check.state === 'BLOCKED' ? { ...check, problems: [{ path, message: refusal.words }] } : check)) },
            // One that is only made to measure needs no sizes for its certificate.
            ...(style?.sizes.length === 0 && !isToMeasureOnly(style) ? { params: { ...entry.params, [path]: { noSizes: 1 } } } : {}),
          }
        }
        if (refusal && !saidAlready) extras.push({ code: 'COMPLIANCE_GATE', workOrderNumber: numberOf(index), product: { id: draft.styleId, code: draft.styleCode }, words: refusal.words })
      }
      // owr-ov-b3 (BLOCKS B9): a work order of a DRAFT revision this person may release first ("Release revision N and start"): the
      // product's own release tried here — this transaction is rolled back — so its stops are listed before the press, each it may pass
      // ("Release as is", product.release.override) under its own code, the others as stops. Once per revision.
      const rights = releaseRightsOf(context, current.companyId)
      const tried = new Set<string>()
      for (const [index, draft] of found.drafts.entries()) {
        const revisionId = draft.revisionId
        if (!revisionId || tried.has(revisionId) || !draftRevisionOfChecks(found.checks[index]!.checklist, rights)) continue
        tried.add(revisionId)
        for (const stop of (await productStopsInCommand(tools, { styleId: draft.styleId, revisionId, companyId: draft.companyId })).filter((entry) => entry.code !== 'PROTECTION_NOT_SAID')) extras.push({ code: 'PRODUCT_RELEASE', workOrderNumber: numberOf(index), product: { id: draft.styleId, code: draft.styleCode }, words: stop.words, ...(stop.overridable ? { override: stop.code } : {}) })
      }
      throw new DryRunAnswer(checks, extras, found.divided.map((entry) => entry.from))
    })
  } catch (error) {
    if (error instanceof DryRunAnswer) return { checks: error.checks, extras: error.extras, divided: error.divided }
    throw error
  }
  throw new Error('The print preview\'s dry run ended without its answer.')
}
