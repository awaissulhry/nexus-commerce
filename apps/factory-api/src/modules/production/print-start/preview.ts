import { toUtcIso } from '@nexus/factory-domain/core/time'
import { printProblems, type ExtraProblem, type WorkOrderChecks } from '@nexus/factory-domain/production/print-start/checks'
import { printStartState } from '@nexus/factory-domain/production/print-start/prints'
import { beforeRelease } from '@nexus/factory-domain/production/work-orders/bulk'
import type { CommandCaller, CommandTx } from '../../../core/command'
import { serverClock } from '../../../core/time'
import { planCredit } from '../../sales/credit/check'
import { checklistOf, readBasics, readReleaseFacts } from '../work-orders/facts'
import { readWorkOrder } from '../work-orders/store'
import { todayNow } from '../work-orders/work-orders'
import { basketsAtPrintBySite, basketsOfCell, codeNumberOf, designFilesOf, draftGroupsOf, garmentPicturesOf, goodsLinesOf, measurementFilesOf, printOrder, printsOf, workOrdersOf } from './store'
// owb-ss2b: the saved places of the scan code.
import { placedCount } from '@nexus/factory-domain/production/print-start/placement'
import { namesOf, placeKey, placementsOf } from '../prints/placements'
// owb-ss-lm2a (look match): the measurement page is body data (as the print sheet reads it); the card's customer CODE.
import { can } from '@nexus/factory-domain/core/permissions'
import { floorCustomer } from '@nexus/factory-domain/production/floor-customer'
import { SALES_MEASUREMENTS_VIEW } from '@nexus/factory-domain/sales/measure-link/permissions'
import { actorOf } from '../../../core/context'

/**
 * GET /production/orders/:orderId/print-start (production.print.start; owb- order workflow, S3 ss2 step 2.2; settles L1, L6; the
 * Shape of build/briefs/owb-ss2.md). What "Print and start the work" would do now, read without a command: the work orders (the
 * ones there are, and one per group of lines still to make — `workOrderId` null), today's release checks of every DRAFT work order
 * and the customer's credit, each problem classed (law, money, structure, hold refuse; a material shortage or a credit warning
 * warn), the baskets it would make where the site makes them at print, the design pages. A work order still to make is checked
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
 * number, else the design's form, the order's number and the line's place) · each page's `picture` — the line's GARMENT picture (store garmentPicturesOf: the
 * style's FRONT picture of the line's revision and colour version, by the floor's rule, as the basket card prints it); null: none.
 */
export async function printStartPreview(caller: CommandCaller, orderId: string) {
  const { order, context } = await printOrder(caller, orderId)
  return caller.withClient(async (client) => {
    const db = client as unknown as CommandTx
    const prints = await printsOf(db, order.id)
    const first = prints.find((row) => row.kind === 'FIRST') ?? null
    const lines = await goodsLinesOf(db, order.id)
    const lineOf = new Map(lines.map((line) => [line.id, line]))
    const workOrders = await workOrdersOf(db, lines.map((line) => line.id))
    const groups = await draftGroupsOf(db, order, lines)

    // Today's release checks of every DRAFT work order (no override: a shortage shows as a warning).
    const checks: WorkOrderChecks[] = []
    for (const workOrder of workOrders) {
      const header = (await readWorkOrder(db, workOrder.id))!
      if (!beforeRelease(header)) continue
      const facts = await readReleaseFacts(db, await readBasics(db, header), todayNow())
      checks.push({ workOrderNumber: workOrder.number, checklist: checklistOf(facts, null) })
    }
    // The customer's credit at the release step (a HOLD refuses, a WARN warns), as the release's own credit gate reads it.
    const extras: ExtraProblem[] = []
    const credit = await planCredit(db, { step: 'RELEASE', partyId: order.partyId, companyId: order.companyId, now: serverClock.now(), askers: [context.actorId] })
    if (credit?.result === 'HOLD') extras.push({ code: 'CREDIT_HOLD', workOrderNumber: null, words: credit.words })
    else if (credit?.result === 'WARN') extras.push({ code: 'CREDIT_WARN', workOrderNumber: null, words: credit.words })
    const answer = printProblems(checks, extras)

    // The baskets, where the making site makes them at print (a work order still to make: its group's site).
    const switches = await basketsAtPrintBySite(db, [...workOrders.map((workOrder) => workOrder.siteId), ...groups.flatMap((group) => (group.siteId ? [group.siteId] : []))])
    const basketsByLine = new Map<string, number>()
    for (const workOrder of workOrders) {
      // Only the DRAFTs this print releases get baskets (one released before keeps what it has).
      if (!switches.get(workOrder.siteId) || workOrder.status !== 'DRAFT') continue
      for (const cell of workOrder.cells) if (cell.salesOrderLineId) basketsByLine.set(cell.salesOrderLineId, (basketsByLine.get(cell.salesOrderLineId) ?? 0) + basketsOfCell(workOrder, cell.quantity))
    }
    for (const group of groups) {
      if (!group.siteId || !switches.get(group.siteId)) continue
      for (const line of group.lines) basketsByLine.set(line.salesOrderLineId, (basketsByLine.get(line.salesOrderLineId) ?? 0) + line.sizes.reduce((sum, size) => sum + size.quantity, 0))
    }
    const files = await designFilesOf(db, lines)
    // owb-ss-lm2a: the measurement page only for a reader of measurements over the order (as the print sheet).
    const seesSheets = can(actorOf(context), SALES_MEASUREMENTS_VIEW, { companyId: order.companyId, partyId: order.partyId })
    const measures = seesSheets ? await measurementFilesOf(db, lines) : new Map<string, { fileId: string; contentType: string }>()
    // owb-ss2b: page 1 of each line's design file is placed when a place is saved for it.
    const places = await placementsOf(db, order.id)
    // owr-s3-25: the work order whose number a line's page carries — the first by number, as the print sheet takes it.
    const workOrderOfLine = new Map<string, string>()
    for (const workOrder of workOrders) for (const cell of workOrder.cells) if (cell.salesOrderLineId && !workOrderOfLine.has(cell.salesOrderLineId)) workOrderOfLine.set(cell.salesOrderLineId, workOrder.number)
    const garments = await garmentPicturesOf(db, lines.map((line) => ({ key: line.id, styleId: line.styleId, styleRevisionId: line.styleRevisionId, colourwayId: line.colourwayId, tenantId: context.tenantId, companyId: order.companyId })))
    const pages = lines.map((line, index) => {
      const file = files.get(line.id)
      const measure = measures.get(line.id) ?? null
      return {
        salesOrderLineId: line.id,
        label: lineOf.get(line.id)!.label,
        fileId: file?.fileId ?? null,
        pageCount: null,
        placed: file ? places.has(placeKey(line.id, file.fileId, 1)) : false,
        contentType: file?.contentType ?? null,
        measurement: measure ? { fileId: measure.fileId, contentType: measure.contentType } : null,
        workOrderNumber: workOrderOfLine.get(line.id) ?? null,
        codeNumber: codeNumberOf(order.number, index + 1, workOrderOfLine.get(line.id) ?? null),
        picture: garments.get(line.id) ?? null,
      }
    })
    const designWaits = await designWaitsOf(db, order.id, lines.map((line) => line.id))
    // owb-ss-lm2b: "Printed again before" — the last three prints again, newest first (who, when, why, how many pages and cards).
    const agains = prints.filter((row) => row.kind === 'AGAIN').slice(-3).reverse()
    const printers = await namesOf(db, agains.map((row) => row.createdById))
    const party = await db.party.findUnique({ where: { id: order.partyId }, select: { code: true } })
    const due = order.promiseDate ?? order.requestedDate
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
      problems: answer.problems.map((problem) => ({ ...problem })),
      refused: answer.refused,
      needsMaterialReason: answer.needsMaterialReason,
      baskets: { count: basketLines.reduce((sum, line) => sum + line.baskets, 0), lines: basketLines },
      pages,
      // owb-ss2b: the design pages that carry a saved place (ScanCodePlacement) — "0 of 3 placed" never stops the print.
      placed: placedCount(pages.filter((page) => page.fileId !== null)),
      designWaits,
      printedAgain: agains.map((row) => ({ at: toUtcIso(row.createdAt), by: row.createdById ? (printers.get(row.createdById) ?? null) : null, reason: row.reason ?? 'ONE_MORE_COPY', note: row.note, pages: row.pages.length, cards: row.cards.length })),
      card: { customerCode: floorCustomer(party ? [party] : []) ?? '', dueDate: due ? due.toISOString().slice(0, 10) : null },
    }
  })
}

/** The design waits for the customer: its newest PROOF or ARTWORK approval (order or line; withdrawn ones aside) is OPEN. */
async function designWaitsOf(db: CommandTx, orderId: string, lineIds: readonly string[]): Promise<boolean> {
  const newest = await db.approvalRequest.findFirst({
    where: { kind: { in: ['PROOF', 'ARTWORK'] }, status: { not: 'WITHDRAWN' }, OR: [{ recordType: 'SalesOrder', recordId: orderId }, ...(lineIds.length > 0 ? [{ recordType: 'SalesOrderLine', recordId: { in: [...lineIds] } }] : [])] },
    select: { status: true },
    orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
  })
  return newest?.status === 'OPEN'
}
