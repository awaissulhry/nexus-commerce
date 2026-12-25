import { NotFoundError } from '@nexus/factory-domain/core/errors'
import { isUuid } from '@nexus/factory-domain/core/ids'
import { can } from '@nexus/factory-domain/core/permissions'
import { toUtcIso } from '@nexus/factory-domain/core/time'
import { floorCustomer } from '@nexus/factory-domain/production/floor-customer'
import { pageCodesOf } from '@nexus/factory-domain/production/print-start/page-code'
import { cardPrintNo, cardShipped, keepsKinds, pageKindOf, pagePrintNo } from '@nexus/factory-domain/production/print-start/prints'
import { basketRoute } from '@nexus/factory-domain/production/baskets/route'
import { secondNameOf } from '@nexus/factory-domain/production/departments/card-names'
import { routeOfLine } from '@nexus/factory-domain/product/routing/route-of-line'
import { SALES_MEASUREMENTS_VIEW } from '@nexus/factory-domain/sales/measure-link/permissions'
import type { CommandCaller, CommandTx } from '../../../core/command'
import { actorOf } from '../../../core/context'
import { cardPicturesOf } from '../baskets/pictures'
import { readEdits } from '../baskets/store'
import { toMeasureOf } from '../baskets/to-measure'
import { designFilesOf, goodsLinesOf, measurementFilesOf, printOrder, printsOf, workOrdersOf } from '../print-start/store'
import { printBasketsOf } from './again'
import { measurementPlacementsOf, placeKey, placementsOf } from './placements' // owb-ss2b; owr-s3-6: a measurement page's place

/**
 * GET /production/orders/:orderId/print-sheet?printId= (production.print.start; owb- order workflow, S3 ss2 step 2.3; settles L7,
 * L8; the Shape of build/briefs/owb-ss2.md + S3 lead settle 09:13). What the browser draws and prints (an HTML sheet: the browser
 * shapes Urdu, pdfjs draws the design page, qrcode the code):
 *
 *   printId given     that print: FIRST — every design page and every basket made at it; AGAIN — the pages and cards it names
 *   printId left out  the order's CURRENT sheet for "Print again": every design page and every ACTIVE basket card of its FIRST print
 *   pages             a goods line's design page: its newest design file, the page, its QR — the code of the line's
 *                     own basket, else its work order's number (factory-domain print-start/page-code) —, the place of the code saved by Place the scan code
 *                     (owb-ss2b; null: the usual place, top right, 20 mm), the print number ("Print N · date" from 2) — and
 *                     (owb-ss-f1d, fix list 1) right after it the line's MEASUREMENT page (`kind` MEASUREMENTS: its newest measurement
 *                     sheet, page 1, the same QR) on a FIRST print and the current sheet, only for a reader of measurements over the
 *                     order (body data); owr-s3-6: "Print again" may name it too (its kind kept), and its code sits where Place the
 *                     scan code put it (MeasurementPagePlacement), else at the usual place
 *   cards             a basket: its BN code, its number for the eye, its pieces, the picture — the design of its own line, as on the
 *                     phone, else its product's picture (the front in its colour first), never the order's picture (../baskets/pictures.ts
 *                     cardPicturesOf) — with its content type (a PDF is drawn from its first page), the
 *                     customer's CODE (never the name, never a price), the due date, the
 *                     route's steps with their department's number, names (Urdu too) and look, the print number, and `shipped`
 *                     (its garments left, or its work order is closed: the window does not offer it again); owb-ss-lm2b: the order
 *                     line it makes and `pageLost` (an open PAPER help call: "Page lost or damaged")
 * 404 in words before the FIRST print, and for a print of another order.
 */
export async function printSheet(caller: CommandCaller, orderId: string, query: { readonly printId?: string | undefined; /** "Make one first": the page and the card of that one piece (../one-first). */ readonly firstPieceId?: string | undefined }) {
  const { order, context } = await printOrder(caller, orderId)
  // A measurement sheet is body data: its page only for a reader of measurements over the order's company and customer.
  const seesSheets = can(actorOf(context), SALES_MEASUREMENTS_VIEW, { companyId: order.companyId, partyId: order.partyId })
  return caller.withClient(async (client) => {
    const db = client as unknown as CommandTx
    const prints = await printsOf(db, order.id)
    // One piece made first has its own work order and papers; they are no print of the order (it is not started).
    const pieces = await db.firstPiece.findMany({ where: { salesOrderId: order.id, state: { not: 'TAKEN_BACK' } }, select: { id: true, salesOrderLineId: true, workOrderId: true, createdAt: true } })
    const piece = query.firstPieceId === undefined ? null : (pieces.find((row) => row.id === query.firstPieceId) ?? null)
    if (query.firstPieceId !== undefined && !piece) throw new NotFoundError('Print not found.')
    const first = prints.find((row) => row.kind === 'FIRST') ?? (piece ? { id: piece.id, kind: 'FIRST' as const, reason: null, note: null, pages: [], cards: [], createdAt: piece.createdAt, createdById: null } : undefined)
    if (!first) throw new NotFoundError('Nothing was printed yet: Print and start the work first.')
    const asked = query.printId !== undefined ? (isUuid(query.printId) ? prints.find((row) => row.id === query.printId) : undefined) : null
    if (asked === undefined) throw new NotFoundError('Print not found.')
    const shown = asked ?? first
    // The print numbers count the prints up to the one shown (the current sheet: all of them).
    const upTo = asked ? prints.slice(0, prints.indexOf(asked) + 1) : prints

    // An order that started in parts (../one-first): each of its first prints is the paper of the lines it started.
    const part = asked?.kind === 'FIRST' && prints.filter((row) => row.kind === 'FIRST').length > 1 ? new Set(asked.pages.map((page) => page.salesOrderLineId)) : null
    const lines = (await goodsLinesOf(db, order.id)).filter((line) => (piece ? line.id === piece.salesOrderLineId : part === null || part.has(line.id)))
    const lineOf = new Map(lines.map((line) => [line.id, line]))
    const files = await designFilesOf(db, lines)
    // A first print shows the sheets of measures it printed: one that stayed out then (who pressed may not read measures) prints with "Print again",
    // which keeps it, so the floor hears of it. Of a print from before the kinds were kept nobody can say: every sheet.
    const printedThen = asked?.kind === 'FIRST' && keepsKinds(asked) ? new Set(asked.pages.flatMap((page) => (pageKindOf(page) === 'MEASUREMENTS' ? [page.salesOrderLineId] : []))) : null
    const measures = seesSheets ? await measurementFilesOf(db, printedThen === null ? lines : lines.filter((line) => printedThen.has(line.id))) : new Map<string, { fileId: string; contentType: string }>()
    // The order's own papers name the work of the rest; the one piece has its own.
    const ofPieces = new Set(pieces.map((row) => row.workOrderId))
    const workOrders = (await workOrdersOf(db, lines.map((line) => line.id))).filter((workOrder) => (piece ? workOrder.id === piece.workOrderId : asked?.kind !== 'FIRST' || !ofPieces.has(workOrder.id)))
    const workOrderOfLine = new Map<string, (typeof workOrders)[number]>()
    for (const workOrder of [...workOrders].sort((a, b) => Number(ofPieces.has(a.id)) - Number(ofPieces.has(b.id)))) for (const cell of workOrder.cells) if (cell.salesOrderLineId && !workOrderOfLine.has(cell.salesOrderLineId)) workOrderOfLine.set(cell.salesOrderLineId, workOrder)
    const party = await db.party.findUnique({ where: { id: order.partyId }, select: { code: true } })
    const customerCode = floorCustomer(party ? [party] : []) ?? ''
    const due = order.promiseDate ?? order.requestedDate
    const dueDate = due ? due.toISOString().slice(0, 10) : null

    // Pages: FIRST / the current sheet — every design page (page 1 of each line with a design file), each followed by the line's
    // measurement page when there is one (owb-ss-f1d); AGAIN — its own (design pages).
    const places = await placementsOf(db, order.id) // owb-ss2b
    // Each page carries the code of its own basket (factory-domain print-start/page-code).
    const baskets = await printBasketsOf(db, workOrders.map((workOrder) => workOrder.id))
    const codes = pageCodesOf({ lines, workOrders, baskets, nameOf: basketNoOf })
    // owr-s3-6 (COVERAGE O2): a measurement page's place, saved by Place the scan code's Measurement-page switch (its own table: the
    // design pages' table keeps a scan code off body data). Read only for a reader of measurements.
    const measurePlaces = seesSheets ? await measurementPlacementsOf(db, order.id) : new Map<string, { xMm: number; yMm: number; sizeMm: number }>()
    type PageAsk = { readonly salesOrderLineId: string; readonly page: number; readonly kind: 'DESIGN' | 'MEASUREMENTS' }
    const pageAsks: PageAsk[] =
      shown.kind === 'AGAIN'
        ? shown.pages.map((page) => ({ salesOrderLineId: page.salesOrderLineId, page: page.page, kind: pageKindOf(page) })) // owr-s3-6: its kind kept
        : lines.flatMap((line) => [
            ...(files.has(line.id) ? [{ salesOrderLineId: line.id, page: 1, kind: 'DESIGN' as const }] : []),
            ...(measures.has(line.id) ? [{ salesOrderLineId: line.id, page: 1, kind: 'MEASUREMENTS' as const }] : []),
          ])
    const pages = pageAsks.flatMap((page) => {
      const line = lineOf.get(page.salesOrderLineId)
      const file = (page.kind === 'MEASUREMENTS' ? measures : files).get(page.salesOrderLineId)
      const workOrder = workOrderOfLine.get(page.salesOrderLineId)
      if (!line || !file || !workOrder) return []
      return [
        {
          kind: page.kind,
          salesOrderLineId: line.id,
          label: line.label,
          styleCode: line.styleCode,
          fileId: file.fileId,
          page: page.page,
          contentType: file.contentType,
          qr: codes.get(line.id)?.code ?? workOrder.number,
          codeWords: codes.get(line.id)?.words ?? workOrder.number,
          workOrderNumber: workOrder.number,
          // owb-ss2b: the place saved for this line, file and page (ScanCodePlacement; owr-s3-6: a measurement page's own table); none:
          // the usual place, top right, 20 mm.
          placement: (page.kind === 'MEASUREMENTS' ? measurePlaces : places).get(placeKey(line.id, file.fileId, page.page)) ?? null,
          // owr-s3-6: Print again prints a measurement page too; each kind counts its own prints.
          printNo: pagePrintNo(upTo, page),
        },
      ]
    })

    // Cards: FIRST — every basket made at print; the current sheet — every ACTIVE one; AGAIN — the ones it names.
    const named = shown.kind === 'AGAIN' && asked ? new Set(shown.cards.map((card) => card.bundleId)) : null
    const chosen = baskets.filter((basket) => (named ? named.has(basket.id) : asked ? true : basket.status === 'ACTIVE'))
    const steps = await stepsOfBaskets(db, order.companyId, chosen, await floorLanguagesOf(db, workOrders))
    const cellOf = new Map(workOrders.flatMap((workOrder) => workOrder.cells.map((cell) => [cell.id, { ...cell, workOrder }] as const)))
    // owr-s3-25 (26A): each card's picture — the product's front first, else the design of its line (not the order of the phone).
    const pictures = await cardPicturesOf(db, chosen.map((basket) => basket.workOrderSizeId))
    const toMeasure = await toMeasureOf(db, chosen.map((basket) => basket.workOrderSizeId))
    // owb-ss-lm2b: the baskets whose page the floor said lost (an open PAPER help call), as Print again solves them.
    const lost = chosen.length > 0 ? await db.helpCall.findMany({ where: { bundleId: { in: chosen.map((basket) => basket.id) }, status: { in: ['SENT', 'SEEN', 'ON_THE_WAY'] }, type: { code: 'PAPER' } }, select: { bundleId: true } }) : []
    const pageLost = new Set(lost.flatMap((call) => (call.bundleId ? [call.bundleId] : [])))
    const cards = chosen.flatMap((basket) => {
      const cell = cellOf.get(basket.workOrderSizeId)
      if (!cell) return []
      const picture = pictures.get(basket.workOrderSizeId)
      return [
        {
          bundleId: basket.id,
          code: basket.code,
          basketNo: basketNoOf(basket.code),
          pieces: basket.quantity,
          styleCode: cell.workOrder.styleCode,
          label: [cell.workOrder.styleCode, cell.colourwayCode, ...(toMeasure.has(cell.id) ? [] : [cell.size])].join(' '),
          toMeasure: toMeasure.has(cell.id),
          pictureFileId: picture?.fileId ?? null,
          pictureContentType: picture?.contentType ?? null,
          customerCode,
          dueDate,
          printNo: cardPrintNo(upTo, basket.id),
          steps: steps.get(basket.id) ?? [],
          shipped: cardShipped(basket.workOrderStatus, basket.shipped),
          salesOrderLineId: cell.salesOrderLineId ?? null,
          pageLost: pageLost.has(basket.id),
        },
      ]
    })
    return {
      printId: shown.id,
      kind: shown.kind,
      printedAt: toUtcIso(shown.createdAt),
      order: { number: order.number, customerCode, dueDate },
      pages,
      cards,
    }
  })
}

/** "B-0431": the basket's number for the eye, from its BN code's running part (the code itself is what scans). */
function basketNoOf(code: string): string {
  const parts = code.split('-')
  return parts.length >= 3 ? `B-${parts[2]}` : code
}

interface CardStep {
  readonly departmentNumber: number
  readonly shortName: string
  readonly name: string
  readonly nameUr: string | null
  readonly nameIt: string | null
  readonly tone: string
  readonly icon: string
}

/**
 * The languages of the floor that sews each work order (its site's): a card goes to that floor, and prints no language nobody there reads.
 */
async function floorLanguagesOf(db: CommandTx, workOrders: readonly { readonly id: string; readonly siteId: string }[]): Promise<Map<string, readonly string[]>> {
  const sites = new Map((await db.site.findMany({ where: { id: { in: [...new Set(workOrders.map((workOrder) => workOrder.siteId))] } }, select: { id: true, floorLocales: true } })).map((site) => [site.id, site.floorLocales]))
  return new Map(workOrders.map((workOrder) => [workOrder.id, sites.get(workOrder.siteId) ?? []]))
}

/**
 * Each basket's route steps as the card prints them: the department's number, short name, its name in the floor's second language and its look. The basket's OWN route: a step
 * it skips is not on its card, one it has more stands at its place (its order's own way, or a change on the floor before a print again).
 */
async function stepsOfBaskets(db: CommandTx, companyId: string, baskets: readonly { readonly id: string; readonly workOrderId: string }[], languages: ReadonlyMap<string, readonly string[]>) {
  const out = new Map<string, CardStep[]>()
  if (baskets.length === 0) return out
  const departments = await db.department.findMany({ where: { OR: [{ companyId: null }, { companyId }] }, select: { id: true, number: true, name: true, shortName: true, nameI18n: true, tone: true, icon: true } })
  const byNumber = new Map(departments.map((department) => [department.number, department]))
  const operations = await db.workOrderOperation.findMany({
    where: { workOrderId: { in: [...new Set(baskets.map((basket) => basket.workOrderId))] } },
    select: { id: true, workOrderId: true, seq: true, code: true, name: true, operationId: true, parallelGroup: true, scanRequired: true, routingSeq: true, workCentre: { select: { kind: true } }, routingOperation: { select: { departmentId: true, operationId: true } }, libraryOperation: { select: { departmentId: true } } },
    orderBy: [{ workOrderId: 'asc' }, { seq: 'asc' }],
  })
  const edits = await readEdits(db, baskets.map((basket) => basket.id))
  for (const basket of baskets) {
    const own = basketRoute(operations.filter((operation) => operation.workOrderId === basket.workOrderId).map((operation) => ({ ...operation, unplanned: operation.routingSeq === null })), edits.get(basket.id) ?? [])
    const route = routeOfLine({
      // An extra step nobody of this basket takes, and a step it skips, are not on its way.
      steps: own
        .filter((operation) => !operation.skipped && (operation.scanRequired || !operation.unplanned))
        .map((operation) => ({ id: operation.id, seq: operation.seq, operationId: operation.routingOperation?.operationId ?? operation.operationId ?? '', code: operation.code, name: operation.name, workCentreKind: operation.workCentre.kind, departmentId: operation.routingOperation?.departmentId ?? operation.libraryOperation?.departmentId ?? null, parallelGroup: operation.parallelGroup })),
      departments: departments.map((department) => ({ id: department.id, number: department.number })),
    })
    const seen = new Set<number>()
    const steps: CardStep[] = []
    for (const step of route.steps) {
      if (step.departmentNo === null || seen.has(step.departmentNo)) continue
      seen.add(step.departmentNo)
      const department = byNumber.get(step.departmentNo)
      if (!department) continue
      steps.push({ departmentNumber: department.number, shortName: department.shortName, name: department.name, ...secondNameOf(department, languages.get(basket.workOrderId) ?? []), tone: department.tone, icon: department.icon })
    }
    out.set(basket.id, steps)
  }
  return out
}
