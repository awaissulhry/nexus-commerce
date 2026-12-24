import type { FactoryClient } from '@nexus/factory-db'
import { NotFoundError } from '@nexus/factory-domain/core/errors'
import { isUuid } from '@nexus/factory-domain/core/ids'
import { can } from '@nexus/factory-domain/core/permissions'
import { isSmallPartsType } from '@nexus/factory-domain/production/baskets/at-print'
import { pageCodesOf } from '@nexus/factory-domain/production/print-start/page-code'
import { PRODUCTION_PRINT_START } from '@nexus/factory-domain/production/print-start/permissions'
import { openSizes } from '@nexus/factory-domain/production/work-orders/cells'
import { TO_MEASURE_SIZE } from '@nexus/factory-domain/product/styles/to-measure'
import type { CommandCaller, CommandTx } from '../../../core/command'
import { actorOf, type OfficeContext } from '../../../core/context'
import { designFileOk, designImageOf, type DesignImageRow } from '../baskets/design-sheet'
import { lineDesigns } from '../../sales/configurator/line-designs'
import { basketNameOfCode } from '../baskets/name'
import { officeContextOf } from '../work-orders/access'
import { readOrderLines } from '../work-orders/store'
// owr-s2-ov2b (BLOCKS A11, A13): a line whose sizes are still to follow prints its known sizes, the rest said as a warning.
import { certificateLaterWords, noMeasuresWords, PRICE_YES_WORDS, severalSheetsWords, severalToMeasureWords, sheetsOnOrderWords, type ExtraProblem, type ProblemParams } from '@nexus/factory-domain/production/print-start/checks'
import type { Words } from '@nexus/factory-domain/sales/change-requests/rules'
import { askStopsPrint, askWords, type OpenAsk } from '@nexus/factory-domain/production/print-start/customer-asks'
import { standingPrints } from '@nexus/factory-domain/production/print-start/take-back'
import { piecesToFollow, SIZES_TO_FOLLOW_WORDS } from '@nexus/factory-domain/sales/orders/sizes-to-follow'
import { priceYesOpen } from '../../sales/orders-depth/approval'
import { carriedRequestsOf, carriedWhere } from '../../sales/orders/design-records' // owr-s1-r5-2
import { openAboutBefore, yesesForBefore } from '../../../platform/approvals-out/picture-before'
import { countryOf } from '../../compliance/gates/facts'
import { certificatesMissing } from '../../sales/confirm/ahead'

export { STANDING_PRINT } from './standing'

/**
 * The reads of "Print and start the work", "Print again" and the print sheet (owb- order workflow, S3 ss2; settles L1, L6, L7, L8):
 * the order the person may print, its goods lines and their design pages, its work orders, the groups of lines still to make, and
 * its prints. Every read names its columns; a reader takes the command's transaction or a scoped client.
 */

type Reader = FactoryClient | CommandTx

const ORDER_COLUMNS = { id: true, number: true, status: true, companyId: true, partyId: true, version: true, promiseDate: true, requestedDate: true } as const

export interface PrintOrder {
  readonly id: string
  readonly number: string
  readonly status: string
  readonly companyId: string
  readonly partyId: string
  readonly version: number
  readonly promiseDate: Date | null
  readonly requestedDate: Date | null
}

/** The order the caller may print and start (production.print.start over its company and customer), else 404 in the words of an unknown id. */
export async function printOrder(caller: CommandCaller, orderId: string): Promise<{ order: PrintOrder; context: OfficeContext }> {
  const context = officeContextOf(caller)
  const order = isUuid(orderId) ? await caller.withClient((client) => client.salesOrder.findUnique({ where: { id: orderId }, select: ORDER_COLUMNS })) : null
  if (!order || !can(actorOf(context), PRODUCTION_PRINT_START, { companyId: order.companyId, partyId: order.partyId })) throw new NotFoundError('Sales order not found.')
  return { order, context }
}

/** The order read again inside a command (its row locked). */
export const orderNow = (db: Reader, orderId: string): Promise<PrintOrder> => db.salesOrder.findUniqueOrThrow({ where: { id: orderId }, select: ORDER_COLUMNS })

/** A goods line of the order (a fee line is never made), in its order. */
export interface PrintLine {
  readonly id: string
  readonly seq: number
  readonly styleId: string
  /** owr-s3-25: the line's revision and colour version (its garment picture). */
  readonly styleRevisionId: string | null
  readonly colourwayId: string
  readonly styleCode: string
  readonly colourwayCode: string
  readonly quoteLineId: string | null
  /** "JKT-01 BLK" — the line for the eye. */
  readonly label: string
}

/** `toMake`: without the closed ones, of which the customer wants nothing more; else every line, for the papers of what was printed. */
export async function goodsLinesOf(db: Reader, orderId: string, toMake = false): Promise<PrintLine[]> {
  const rows = await db.salesOrderLine.findMany({
    where: { takenOut: false, orderId, kind: { not: 'FEE' }, ...(toMake ? { closedShortAt: null } : {}) },
    select: { id: true, seq: true, styleId: true, styleRevisionId: true, colourwayId: true, quoteLineId: true, style: { select: { code: true } }, colourway: { select: { code: true } } },
    orderBy: { seq: 'asc' },
  })
  return rows.flatMap((row) =>
    row.styleId && row.style ? [{ id: row.id, seq: row.seq, styleId: row.styleId, styleRevisionId: row.styleRevisionId, colourwayId: row.colourwayId, styleCode: row.style.code, colourwayCode: row.colourway?.code ?? '', quoteLineId: row.quoteLineId, label: `${row.style.code} ${row.colourway?.code ?? ''}`.trim() }] : [],
  )
}

/** Each line's design page: its newest AVAILABLE artwork file (a PDF or a picture), or none. */
export async function designFilesOf(db: Reader, lines: readonly PrintLine[]): Promise<Map<string, { fileId: string; contentType: string }>> {
  return new Map([...(await lineDesigns(db, lines))].map(([lineId, file]) => [lineId, { fileId: file.fileId, contentType: file.contentType }]))
}

/** What the print can put into the basket as a page of measures: the floor cuts to it (../baskets/to-measure). */
const isMeasurePage = (contentType: string): boolean => contentType === 'application/pdf' || contentType.startsWith('image/')

/**
 * owb-ss-f1d (S3 fix list 1; design plan round 6c: "the design page and, when there is one, the measurement page"): each line's measurement page —
 * its newest AVAILABLE measurement sheet (StoredFile category MEASUREMENTS on the order line, a PDF or a picture), or none. Body data:
 * the caller reads it only for a person who holds sales.measurements.view over the order (the files route checks and records each
 * opening again). A made-to-measure worksheet is a generated document of its own route, not a page here.
 */
export async function measurementFilesOf(db: Reader, lines: readonly Pick<PrintLine, 'id'>[]): Promise<Map<string, { fileId: string; contentType: string }>> {
  const out = new Map<string, { fileId: string; contentType: string }>()
  if (lines.length === 0) return out
  const rows = await db.storedFile.findMany({
    where: { recordType: 'SalesOrderLine', recordId: { in: lines.map((line) => line.id) }, category: 'MEASUREMENTS', status: 'AVAILABLE', supersededAt: null, OR: [{ contentType: 'application/pdf' }, { contentType: { startsWith: 'image/' } }] },
    select: { id: true, recordId: true, contentType: true },
    orderBy: [{ createdAt: 'desc' }, { id: 'asc' }],
  })
  for (const row of rows) if (!out.has(row.recordId)) out.set(row.recordId, { fileId: row.id, contentType: row.contentType })
  return out
}

/**
 * owr-s3-25 (25A, the Owner's yes of 2026-12-02 02:59; prototype ui.js:220 qrLayer `${officeNo(o)}-${i + 1}`): the number under a page's
 * scan code. The paper prints the line's WORK ORDER number (the page's code is that number, ../prints/sheet). Before the print it is
 * known for sure only when that work order is made already; else the design's form — the order's number and the
 * line's place among its goods lines ("SO-2026-0004-1") — which the print replaces with the page's own code. `codeWords`: codeWordsOf.
 */
export const codeNumberOf = (orderNumber: string, place: number, codeWords: string | null): string => codeWords ?? `${orderNumber}-${place}`

/**
 * What stands under each line's page code (factory-domain print-start/page-code), as far as it is known: once its baskets are made at the
 * print, theirs; a work order still a DRAFT where the site makes its baskets at the print names nothing yet (its baskets' codes come then).
 */
export async function codeWordsOf(db: Reader, lines: readonly PrintLine[], workOrders: readonly OrderWorkOrder[]): Promise<Map<string, string>> {
  if (workOrders.length === 0) return new Map()
  const baskets = await db.bundle.findMany({ where: { workOrderId: { in: workOrders.map((workOrder) => workOrder.id) }, madeAtPrint: true }, select: { code: true, workOrderSizeId: true }, orderBy: [{ createdAt: 'asc' }, { id: 'asc' }] })
  const atPrint = await basketsAtPrintBySite(db, workOrders.map((workOrder) => workOrder.siteId))
  const known = workOrders.filter((workOrder) => workOrder.status !== 'DRAFT' || !atPrint.get(workOrder.siteId))
  return new Map([...pageCodesOf({ lines, workOrders: known, baskets, nameOf: basketNameOfCode })].map(([lineId, code]) => [lineId, code.words]))
}

/** A garment whose picture is asked: its style, revision and colour version, and the company and tenant it is made for. */
export interface GarmentAsk {
  readonly key: string
  readonly styleId: string
  readonly styleRevisionId: string | null
  readonly colourwayId: string
  readonly tenantId: string
  readonly companyId: string
}

/**
 * owr-s3-25 (26A, the Owner's yes of 2026-12-02 02:59; prototype ui.js:289 basketCardPrint `basketPic`, office.js:163 `itemPic`): the
 * GARMENT picture of a basket card and of a piece in "Print and start the work" — the style's picture marked FRONT of that revision (or
 * the style's) and of that colour version (or none), by the floor's own rule of the Owner's "1" (LF2/OWNER-YES.md, addendum 2026-11-30
 * 22:30; ../baskets/design-sheet designFileOk + designImageOf, S5's design sheet reads the same): the card is printed for the floor, so
 * only a file of the tenant, of no company or of the work order's company (never another company's), AVAILABLE, the current version,
 * never priced, never body data or a sound — and a picture (an image). The window draws the same picture the card prints. None: the
 * caller keeps the line's design page; `side` null asks for the last picture before the empty shirt: the main one of those whose side nobody marked, as
 * the office's lists show it (a back or a detail never stands for the product).
 */
export async function garmentPicturesOf(db: Reader, asks: readonly GarmentAsk[], side: 'FRONT' | null = 'FRONT'): Promise<Map<string, { fileId: string; contentType: string }>> {
  const out = new Map<string, { fileId: string; contentType: string }>()
  if (asks.length === 0) return out
  const images = await db.styleImage.findMany({
    where: { styleId: { in: [...new Set(asks.map((ask) => ask.styleId))] }, ...(side ? { view: side } : { view: null, OR: [{ isMain: true }, { kind: { not: 'PAGE' } }] }) },
    select: { styleId: true, fileId: true, view: true, revisionId: true, colourwayId: true, isMain: true, seq: true, createdAt: true },
  })
  if (images.length === 0) return out
  const files = await db.storedFile.findMany({
    where: { id: { in: [...new Set(images.map((image) => image.fileId))] }, status: 'AVAILABLE', supersededAt: null, priced: false, contentType: { startsWith: 'image/' } },
    select: { id: true, tenantId: true, companyId: true, status: true, supersededAt: true, priced: true, kind: true, category: true, contentType: true },
  })
  const fileOf = new Map(files.map((file) => [file.id, file]))
  for (const ask of asks) {
    const shown = new Set(files.filter((file) => designFileOk(file, { tenantId: ask.tenantId, companyId: ask.companyId }) && file.contentType.startsWith('image/')).map((file) => file.id))
    const own: DesignImageRow[] = images.filter((image) => image.styleId === ask.styleId)
    const fileId = designImageOf(own, side, { revisionId: ask.styleRevisionId, colourwayId: ask.colourwayId }, shown)
    const file = fileId ? fileOf.get(fileId) : undefined
    if (file) out.set(ask.key, { fileId: file.id, contentType: file.contentType })
  }
  return out
}

/**
 * The picture of a product where no design of its own is asked or there: its front, else the one whose side nobody marked. ONE rule for a basket, the
 * office's lists and an order's look; a back or a detail never stands for the product.
 */
export async function productLooksOf(db: Reader, asks: readonly GarmentAsk[]): Promise<Map<string, { fileId: string; contentType: string }>> {
  const fronts = await garmentPicturesOf(db, asks)
  return new Map([...(await garmentPicturesOf(db, asks.filter((ask) => !fronts.has(ask.key)), null)), ...fronts])
}

/** A work order that makes the order's lines (not cancelled, not a repair), with its cells of those lines. */
export interface OrderWorkOrder {
  readonly id: string
  readonly number: string
  readonly status: string
  readonly kind: string
  readonly siteId: string
  readonly companyId: string
  readonly partyId: string | null
  readonly styleId: string
  /** owr-s3-25: the revision it makes (its garment picture). */
  readonly styleRevisionId: string | null
  readonly styleCode: string
  readonly smallParts: boolean
  readonly cells: readonly { readonly id: string; readonly salesOrderLineId: string | null; readonly size: string; readonly colourwayId: string; readonly colourwayCode: string; readonly quantity: number }[]
}

export async function workOrdersOf(db: Reader, lineIds: readonly string[]): Promise<OrderWorkOrder[]> {
  if (lineIds.length === 0) return []
  const rows = await db.workOrder.findMany({
    where: { kind: { not: 'REPAIR' }, status: { not: 'CANCELLED' }, sizes: { some: { salesOrderLineId: { in: [...lineIds] } } } },
    select: {
      id: true,
      number: true,
      status: true,
      kind: true,
      siteId: true,
      companyId: true,
      partyId: true,
      styleId: true,
      styleRevisionId: true,
      style: { select: { code: true, productType: true, productTypeProfile: { select: { smallParts: true } } } },
      sizes: { select: { id: true, salesOrderLineId: true, size: true, quantity: true, colourwayId: true, colourway: { select: { code: true } } }, orderBy: [{ size: 'asc' }, { id: 'asc' }] },
    },
    orderBy: [{ number: 'asc' }, { id: 'asc' }],
  })
  return rows.map((row) => ({
    id: row.id,
    number: row.number,
    status: row.status,
    kind: row.kind,
    siteId: row.siteId,
    companyId: row.companyId,
    partyId: row.partyId,
    styleId: row.styleId,
    styleRevisionId: row.styleRevisionId,
    styleCode: row.style.code,
    smallParts: isSmallPartsType(row.style.productType, row.style.productTypeProfile?.smallParts),
    cells: row.sizes.filter((cell) => cell.salesOrderLineId !== null && lineIds.includes(cell.salesOrderLineId)).map((cell) => ({ id: cell.id, salesOrderLineId: cell.salesOrderLineId, size: cell.size, colourwayId: cell.colourwayId, colourwayCode: cell.colourway.code, quantity: cell.quantity })),
  }))
}

/** A group of the order's lines still to make: ONE draft per style × site × revision × customer (a made-to-measure unit alone). */
export interface DraftGroup {
  readonly styleId: string
  readonly styleCode: string
  /** null: the lines name no site and the company has several plants (the print refuses: choose it in Make work orders…). */
  readonly siteId: string | null
  readonly styleRevisionId: string | null
  /** As its work order will be: small parts share a basket, a piece made to measure never does. */
  readonly smallParts: boolean
  readonly kind: string
  readonly lines: readonly { readonly salesOrderLineId: string; readonly sizes: readonly { readonly size: string; readonly quantity: number }[] }[]
  readonly pieces: number
}

/**
 * The lines with sizes not yet on a work order, grouped as today's "Make work orders…" makes them (createWorkOrder's site: the
 * line's own, else the company's only active plant). owr-s2-ov2b (BLOCKS A11, A13): a line whose sizes are still to follow gives its
 * KNOWN sizes (its size rows: openSizes); the rest take a later work order of the same line when their sizes come (sizesToFollowProblems).
 */
export async function draftGroupsOf(db: Reader, order: Pick<PrintOrder, 'companyId'>, lines: readonly PrintLine[]): Promise<DraftGroup[]> {
  if (lines.length === 0) return []
  const facts = await readOrderLines(db, lines.map((line) => line.id))
  const plants = await db.site.findMany({ where: { companyId: order.companyId, kind: 'PLANT', status: 'ACTIVE' }, select: { id: true } })
  const onlyPlant = plants.length === 1 ? plants[0]!.id : null
  // One garment for one person: its own work order, so its own basket. Also in a size of the product, when a sheet of measures lies on its line.
  const sheets = await measurementFilesOf(db, lines)
  const groups = new Map<string, { styleId: string; styleCode: string; siteId: string | null; styleRevisionId: string | null; smallParts: boolean; kind: string; lines: { salesOrderLineId: string; sizes: { size: string; quantity: number }[] }[]; pieces: number }>()
  const small = new Map((await db.style.findMany({ where: { id: { in: [...new Set(lines.map((line) => line.styleId))] } }, select: { id: true, productType: true, productTypeProfile: { select: { smallParts: true } } } })).map((style) => [style.id, isSmallPartsType(style.productType, style.productTypeProfile?.smallParts)]))
  for (const line of lines) {
    const fact = facts.get(line.id)
    if (!fact) continue
    const open = openSizes(fact).filter((size) => size.open > 0).map((size) => ({ size: size.size, quantity: size.open }))
    if (open.length === 0) continue
    const siteId = fact.siteId ?? onlyPlant
    const key = [fact.styleId, siteId ?? 'none', fact.styleRevisionId ?? '', fact.kind === 'MADE_TO_MEASURE' || sheets.has(line.id) || open.some((size) => size.size === TO_MEASURE_SIZE) ? fact.id : ''].join('|')
    const group = groups.get(key) ?? { styleId: fact.styleId, styleCode: line.styleCode, siteId, styleRevisionId: fact.styleRevisionId, smallParts: small.get(fact.styleId) ?? false, kind: fact.kind, lines: [], pieces: 0 }
    group.lines.push({ salesOrderLineId: line.id, sizes: open })
    group.pieces += open.reduce((sum, size) => sum + size.quantity, 0)
    groups.set(key, group)
  }
  return [...groups.values()]
}

/**
 * owr-s2-ov2b (BLOCKS A11, A13; P office.js:149; the Owner via the S2 lead 2026-12-04: print anyway): each goods line whose sizes are
 * still to follow as Print and start's warning — "Line N: N pieces still follow" (class WARN, no reason asked). Its known sizes print
 * (draftGroupsOf); the rest come with the amendment, which proposes them to the work orders (MAKE_MORE), or Make work orders later: one
 * order line may be on several work orders (production/work-orders/cells cellProblems: "already on other work orders").
 */
export async function sizesToFollowProblems(db: Reader, lines: readonly PrintLine[]): Promise<ExtraProblem[]> {
  const facts = await readOrderLines(db, lines.map((line) => line.id))
  return lines.flatMap((line) => {
    const fact = facts.get(line.id)
    const rest = fact ? piecesToFollow(fact) : 0
    return rest > 0 ? [{ code: 'SIZES_TO_FOLLOW' as const, workOrderNumber: null, words: SIZES_TO_FOLLOW_WORDS.print(line.seq, rest), params: { line: line.seq, count: rest } }] : []
  })
}

/** The products of the lines that this print leaves out whole (no size is known yet) that lack the certificate the law asks for: no reason to stop, and nobody else would say it. */
export async function certificatesLater(db: Parameters<typeof certificatesMissing>[0], order: Pick<PrintOrder, 'id' | 'companyId'>, lines: readonly PrintLine[], now: Date): Promise<ExtraProblem[]> {
  const facts = await readOrderLines(db, lines.map((line) => line.id))
  const left = lines.filter((line) => { const fact = facts.get(line.id); return fact !== undefined && piecesToFollow(fact) > 0 && fact.sizes.length === 0 })
  if (left.length === 0) return []
  const { shipTo } = await db.salesOrder.findUniqueOrThrow({ where: { id: order.id }, select: { shipTo: true } })
  const missing = await certificatesMissing(db, { id: order.id, companyId: order.companyId, destination: countryOf(shipTo as Parameters<typeof countryOf>[0]) }, left.map((line) => ({ styleId: line.styleId, colourwayId: line.colourwayId, sizes: [] })), now)
  // Nobody said yet if it protects its rider: asked when its sizes are there and its pieces print.
  return missing.filter((row) => !row.notSaid).map(({ style }) => { const said = certificateLaterWords(style.name); return { code: 'CERTIFICATE_LATER' as const, workOrderNumber: null, product: { id: style.id, code: style.code }, words: said.en, said } })
}

/**
 * THE NET under every other door: a sheet of measures on a line cuts ALL its garments to that one body, whatever size stands there and whoever laid it
 * there. So several pieces, or several sheets, on such a line STOP the print until somebody looked whose it is. A garment made to measure with no sheet
 * yet, and sheets that lie on the order and on no line, are a tick: it starts all the same, and whoever prints knows. (../baskets/to-measure reads the
 * same sheets for the floor.) `lines`: those whose pages are printed, whatever became of their work orders before (so never asked by what is open).
 * `orderId` null: one piece made first, or a page printed again: asked the stops alone.
 */
export async function measuresToCome(db: Reader, orderId: string | null, lines: readonly PrintLine[]): Promise<ExtraProblem[]> {
  const facts = await readOrderLines(db, lines.map((line) => line.id))
  const starting = lines.flatMap((line) => { const fact = facts.get(line.id); return fact !== undefined ? [{ line, fact }] : [] })
  const files = await db.storedFile.findMany({
    where: { category: 'MEASUREMENTS', status: 'AVAILABLE', supersededAt: null, OR: [{ recordType: 'SalesOrderLine', recordId: { in: starting.map(({ line }) => line.id) } }, ...(orderId === null ? [] : [{ recordType: 'SalesOrder', recordId: orderId }])] },
    select: { recordType: true, recordId: true, contentType: true },
  })
  const problem = (code: 'MEASUREMENTS' | 'SEVERAL_TO_MEASURE' | 'SEVERAL_SHEETS', said: Words, params: ProblemParams): ExtraProblem => ({ code, ...(code === 'MEASUREMENTS' ? { override: code } : {}), workOrderNumber: null, words: said.en, said, params })
  const out = starting.flatMap(({ line, fact }): ExtraProblem[] => {
    const own = files.filter((file) => file.recordType === 'SalesOrderLine' && file.recordId === line.id)
    const cutTo = own.filter((file) => isMeasurePage(file.contentType)).length
    const measured = fact.sizes.find((size) => size.size === TO_MEASURE_SIZE)?.quantity ?? 0
    const several = cutTo > 0 ? fact.quantity : measured
    return [
      ...(several > 1 ? [problem('SEVERAL_TO_MEASURE', severalToMeasureWords(line.seq, several, cutTo > 0), { line: line.seq, count: several })] : []),
      ...(cutTo > 1 ? [problem('SEVERAL_SHEETS', severalSheetsWords(line.seq, cutTo), { line: line.seq, count: cutTo })] : []),
      ...(orderId !== null && own.length === 0 && measured > 0 && fact.kind !== 'MADE_TO_MEASURE' ? [problem('MEASUREMENTS', noMeasuresWords(line.seq), { line: line.seq })] : []),
    ]
  })
  const onOrder = files.filter((file) => file.recordType === 'SalesOrder').length
  return onOrder === 0 ? out : [...out, problem('MEASUREMENTS', sheetsOnOrderWords(onOrder), { sheets: onOrder })]
}

/** The second person's yes to a price that came after the Confirm, while it is not there: whoever starts the work writes why. */
export async function priceYesProblems(db: Reader, orderId: string): Promise<ExtraProblem[]> {
  const open = await priceYesOpen(db, orderId)
  return open === null ? [] : [{ ...PRICE_YES_WORDS[open], workOrderNumber: null, override: PRICE_YES_WORDS[open].code }]
}

/** The wishes of the customer that would change what these orders make and that nobody settled: asked, or answered with another offer. */
export async function openAsksOf(db: Reader, orderIds: readonly string[]): Promise<Map<string, (OpenAsk & { readonly id: string })[]>> {
  const found = new Map<string, (OpenAsk & { readonly id: string })[]>()
  if (orderIds.length === 0) return found
  const asked = await db.orderChangeRequest.findMany({ where: { orderId: { in: [...orderIds] }, status: { in: ['OPEN', 'COUNTERED'] } }, orderBy: [{ createdAt: 'asc' }, { id: 'asc' }], select: { id: true, orderId: true, kind: true, status: true } })
  const cells = asked.length === 0 ? [] : await db.orderChangeRequestLine.findMany({ where: { requestId: { in: asked.map((row) => row.id) } }, select: { requestId: true, orderLineId: true, size: true } })
  for (const row of asked) {
    const own = cells.filter((cell) => cell.requestId === row.id)
    const ask = { id: row.id, kind: row.kind, sizes: own.filter((cell) => cell.size !== null).length, lines: new Set(own.map((cell) => cell.orderLineId)).size, countered: row.status === 'COUNTERED' }
    if (askStopsPrint(ask)) found.set(row.orderId, [...(found.get(row.orderId) ?? []), ask])
  }
  return found
}

/** What the customer asked and nobody settled: the print waits for the answer; whoever goes on all the same writes why. */
export async function customerAsksProblems(db: Reader, orderId: string): Promise<ExtraProblem[]> {
  return ((await openAsksOf(db, [orderId])).get(orderId) ?? []).map((ask) => {
    const said = askWords(ask)
    return { code: 'CUSTOMER_ASKS', override: 'CUSTOMER_ASKS', workOrderNumber: null, words: said.en, said, params: { orderId, requestId: ask.id } }
  })
}

/** The order lines a print has pages of. */
export const linesOfPages = (pages: unknown): string[] => [...new Set((Array.isArray(pages) ? (pages as { salesOrderLineId?: string }[]) : []).flatMap((page) => (page.salesOrderLineId ? [page.salesOrderLineId] : [])))]

/** The order's prints that stand, oldest first: a print taken back and what was printed again of it are left out (their pages say "not valid"). */
export async function printsOf(db: Reader, orderId: string) {
  const rows = await db.orderPrint.findMany({ where: { salesOrderId: orderId }, select: { id: true, kind: true, reason: true, note: true, pages: true, cards: true, takesBackId: true, createdAt: true, createdById: true }, orderBy: [{ createdAt: 'asc' }, { id: 'asc' }] })
  return standingPrints(rows.map((row) => ({ ...row, lineIds: linesOfPages(row.pages) }))).map(({ takesBackId: _, lineIds: __, ...row }) => ({
    ...row,
    kind: row.kind as 'FIRST' | 'AGAIN',
    // owr-s3-6: a page may name its kind (MEASUREMENTS); none: a design page.
    pages: (Array.isArray(row.pages) ? row.pages : []) as { salesOrderLineId: string; page: number; kind?: 'DESIGN' | 'MEASUREMENTS' }[],
    cards: (Array.isArray(row.cards) ? row.cards : []) as { bundleId: string }[],
  }))
}

/** Whether each site makes its baskets at print (ProductionSettings.basketsAtPrint; no row: off). */
export async function basketsAtPrintBySite(db: Reader, siteIds: readonly string[]): Promise<Map<string, boolean>> {
  const ids = [...new Set(siteIds)]
  if (ids.length === 0) return new Map()
  const rows = await db.productionSettings.findMany({ where: { id: { in: ids } }, select: { id: true, basketsAtPrint: true } })
  const on = new Map(rows.map((row) => [row.id, row.basketsAtPrint]))
  return new Map(ids.map((id) => [id, on.get(id) ?? false]))
}

/** The baskets one cell makes at print (one garment a basket; a small-parts line one basket a cell; made-to-measure always one a garment). */
export const basketsOfCell = (workOrder: { readonly smallParts: boolean; readonly kind: string }, quantity: number): number =>
  quantity < 1 ? 0 : workOrder.smallParts && workOrder.kind !== 'MADE_TO_MEASURE' ? 1 : quantity

/**
 * The design waits for the customer: its newest PROOF or ARTWORK approval (order or line; withdrawn ones aside) is OPEN. gh-s1-desk (E12): the
 * preview says it, and the print's audit row names it when the print went on past it. `before`: it said yes, and the order got another picture since:
 * the yes was for the picture before (approvals-out/picture-before).
 */
export async function designAnswerOf(db: Reader, orderId: string, lineIds: readonly string[]): Promise<{ readonly waits: boolean; readonly before: boolean; /** They said no, or yes with a change, or their answer was taken back (approvals-out/override-acts), and nobody asked again. */ readonly no: 'REFUSED' | 'CHANGE' | 'BACK' | null }> {
  // owr-s1-r5-2: + the Draft / Sent order it was confirmed from (sales/orders/design-records.ts, read through).
  const fromRequest = carriedWhere(await carriedRequestsOf(db, [orderId]))
  const asks = await db.approvalRequest.findMany({
    where: { kind: { in: ['PROOF', 'ARTWORK'] }, status: { not: 'WITHDRAWN' }, OR: [{ recordType: 'SalesOrder', recordId: orderId }, ...(lineIds.length > 0 ? [{ recordType: 'SalesOrderLine', recordId: { in: [...lineIds] } }] : []), ...(fromRequest ? [fromRequest] : [])] },
    select: { id: true, kind: true, recordType: true, recordId: true, status: true, createdAt: true, reversedAt: true },
    orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
  })
  const newest = asks[0] ?? null
  // The last word about each product: about its own design, or about the whole order, whichever came last. A yes to one line says nothing about the others.
  const lastWords = lineIds.length === 0 ? asks.slice(0, 1) : lineIds.flatMap((lineId) => asks.find((ask) => ask.recordType !== 'SalesOrderLine' || ask.recordId === lineId) ?? [])
  const no = lastWords.map(noOf).find((one) => one !== null) ?? null
  if (newest && newest.reversedAt !== null) return { waits: false, before: false, no }
  // Asked about a picture that is not the order's any more: it waits for the office's new question, not for the customer.
  const held = newest !== null && (await openAboutBefore(db, [newest])).size > 0
  const before = held || (newest !== null && (await yesesForBefore(db, [newest])).size > 0)
  return { waits: newest?.status === 'OPEN' && !held, before, no }
}
const noOf = (ask: { readonly status: string; readonly reversedAt: Date | null }): 'REFUSED' | 'CHANGE' | 'BACK' | null =>
  ask.reversedAt !== null ? 'BACK' : ask.status === 'REFUSED' ? 'REFUSED' : ask.status === 'APPROVED_WITH_CHANGES' ? 'CHANGE' : null
