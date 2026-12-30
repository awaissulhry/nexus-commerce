import { linesWordedFor, everyNameOf } from '../../../platform/portal/product-name'
import type { Prisma } from '@nexus/factory-db'
import type { FastifyInstance, FastifyRequest } from 'fastify'
import { inWords, ForbiddenError, InvalidStateError, NotFoundError, ValidationError } from '@nexus/factory-domain/core/errors'
import { isUuid } from '@nexus/factory-domain/core/ids'
import { businessDate, toUtcIso } from '@nexus/factory-domain/core/time'
import { asMoney } from '@nexus/factory-domain/money/marked'
import type { ComplaintStatus } from '@nexus/factory-domain/quality/complaints/rules'
import { customerNumberOf, customerRefOrDash } from '@nexus/factory-domain/sales/customer-numbers'
import { amountHeld, cancelHeld, complaintTakesPhotos, inChip, isOpenReturn, putBackHeld, returnNextStep, RETURN_STATE_WORDS, returnStateOf, returnTakesPhotos, rowHeld, sentBackWords, type Words } from '@nexus/factory-domain/sales/portal-returns/rules'
import { RETURN_REASON_LIST, type ReturnStatus } from '@nexus/factory-domain/sales/returns/rules'
import { systemCallerOf } from '../../../platform/files/files'
import { orderPhotosInCommand, type PhotoRecord } from '../../../platform/files/order'
import { reasonWords } from '../../../platform/reasons/service'
import { appClock } from '../../../platform/portal/tasks/clock'
import { linePictureKey, PICTURES_MAX, portalLinePictureFiles, smallAddresses, type LinePictureFile, type PresignFile } from '../../product/images/small-pictures'
import { NOT_A_PRICE_HOLDER } from '../brand-prices/store'
import { amountCellsOf, amountCellView, amountSumsOf, type AmountCell } from '../returns/amounts-store'
import { caseWishWords, rowStateWords, rowWishOf } from '../returns/grid'
import { lineKeyOf, soldFactsOf, w2aDispositionOf } from '../returns/store'
import { assertMayUpload, portalReader, type PortalReader } from './access'
import { barKeeps, complaintBarCase, portalReturnsAsks, returnBarCase } from './bar'
import { answerByFor } from './create'
import { asPerson, heldComplaint, heldReturn } from './portal'
import { COMPLAINT_RECORD, creditedOf, dayOrNull, LINE_RECORD, openTasksOn, readComplaints, readReturns, repairsOfLines, RETURN_RECORD, readStatusOf, saidSentKey, sentBackOf, sharedFilesOf, type CaseRma, type Reader } from './store'
import { complaintItem, stylesOf } from './views'
import { portalTimeZone } from '../../../platform/portal/clock'

/**
 * s4 (session 4 of the Owner round 2026-12-17, N28-N30; plan S5, S8): the customer's returns and claims as ONE grid in its portal —
 * a CASE row (the return) with its ROWS (the lines) under it, the orders grid's look — and its side reads and the photo order:
 *
 *   GET  /portal/returns/grid?tab=&q=&removed=&f=  the party's returns in the portal's company (readReturns: an id of another
 *                                                  customer is never read), one row per line, newest first; the complaints as
 *                                                  read-only one-row groups (the cases list's own item). Tabs ALL · OPEN ·
 *                                                  WAITING (your move) · NOT_EQUAL (a live, undecided row whose two amounts
 *                                                  differ: the price grain, else 403 on the tab and no count) · CLOSED. The
 *                                                  next step from the status only, never from the amounts (review #14). Money
 *                                                  (each row's two amounts, the case's sums) only with the price grain. Taken-out
 *                                                  rows only with `removed=1`, and their reason only when a person of the
 *                                                  customer wrote it (`byYou`, review #7).
 *   POST /portal/returns/pictures {returnIds}      the small pictures of the photos the customer sees (sharedFilesOf: shared
 *                                                  with the party, past the content wall) and of the rows' products
 *                                                  (portalLinePictureFiles: walled); an id not of the party is left out, no word
 *   PUT  /portal/returns/:returnId/photos/order {lineId|null, ids}   the request's or a row's photos in a new order (the first is the
 *                                                  main one): only photos the customer sees; the office's own keep their place
 *                                                  after them (platform/files/order.ts). While the return takes photos.
 *   PUT  /portal/complaints/:complaintId/photos/order {ids}          the complaint's photos, likewise.
 *
 * The reads run in the tenant's office scope as the person (store.ts); the orders are ONE command each as the person (asPerson),
 * audited `byPartner`. A photo's place (`seq`) never leaves the API: photos are answered in order, by id.
 */

type Tab = 'ALL' | 'OPEN' | 'WAITING' | 'NOT_EQUAL' | 'CLOSED'

export interface PortalGridQuery {
  readonly tab?: Tab | undefined
  readonly q?: string | undefined
  readonly removed?: '0' | '1' | undefined
  /** N33: the filter bar's term (./bar.ts). */
  readonly f?: string | undefined
}

const PORTAL_GRID_LINE = {
  id: true,
  returnId: true,
  seq: true,
  kind: true,
  salesOrderLineId: true,
  invoiceLineId: true,
  size: true,
  description: true,
  serial: true,
  quantity: true,
  reasonCode: true,
  reasonNote: true,
  receivedQuantity: true,
  disposition: true,
  exchangeSize: true,
  outcomeWanted: true,
  parentLineId: true,
  removedAt: true,
  // Read in the office scope, never sent as they are: who took a row out only as `byYou`, its reason only then (review #7).
  removedById: true,
  removeReason: true,
  version: true,
} as const satisfies Prisma.ReturnLineSelect
type PortalGridLine = Prisma.ReturnLineGetPayload<{ select: typeof PORTAL_GRID_LINE }>

const ASK_WORDS: Words = { en: 'Your access does not ask for returns.', it: 'Il vostro accesso non chiede resi.' }
const UPLOAD_HELD: Words = { en: 'Your access does not send files.', it: 'Il vostro accesso non invia file.' }
const PHOTOS_DONE: Words = { en: 'We decided already: write to us in the messages.', it: 'Abbiamo già deciso: scriveteci nei messaggi.' }
const PRICE_HELD: Words = { en: NOT_A_PRICE_HOLDER, it: 'Mostrato a chi vede i prezzi.' }
const held = (words: Words | null) => ({ allowed: words === null, held: words })

/** GET /portal/returns/grid (see the module's head). */
export async function portalGrid(app: FastifyInstance, request: FastifyRequest, query: PortalGridQuery) {
  const reader = portalReader(app, request)
  const tab = query.tab ?? 'OPEN'
  if (tab === 'NOT_EQUAL' && !reader.seesPrices) throw new ForbiddenError(NOT_A_PRICE_HOLDER)
  const asks = portalReturnsAsks(reader.actor, query.f)
  const withRemoved = query.removed === '1'
  const now = appClock(app).now()
  const { place } = reader
  const read = await reader.inTenant(async (db) => {
    const rmas = await readReturns(db, place)
    const ids = rmas.map((row) => row.id)
    const lines = ids.length ? await linesWordedFor(db, await db.returnLine.findMany({ where: { returnId: { in: ids } }, select: PORTAL_GRID_LINE, orderBy: [{ returnId: 'asc' }, { seq: 'asc' }] }), reader.locale) : []
    const live = lines.filter((line) => line.removedAt === null)
    const complaints = await readComplaints(db, place)
    const tasks = await openTasksOn(db, place.partyId, [...rmas.map((row) => ({ type: RETURN_RECORD, id: row.id })), ...complaints.map((row) => ({ type: COMPLAINT_RECORD, id: row.id }))])
    const answerBy = rmas.some((row) => row.status === 'REQUESTED') || complaints.some((row) => row.status === 'NEW') ? await answerByFor(db, place.companyId, now) : null
    const photos = (await sharedFilesOf(db, place.partyId, [...rmas.map((row) => ({ type: RETURN_RECORD, id: row.id })), ...lines.map((line) => ({ type: LINE_RECORD, id: line.id }))])).filter((file) => file.kind === 'PHOTO')
    const sold = await soldFactsOf(db, lines, reader.locale)
    const orderIds = [...new Set([...sold.values()].flatMap((facts) => (facts.orderLine ? [facts.orderLine.orderId] : [])))]
    const orders = orderIds.length ? await db.salesOrder.findMany({ where: { id: { in: orderIds }, companyId: place.companyId, partyId: place.partyId }, select: { id: true, customerSeq: true, customerRef: true } }) : []
    const reasons = await reasonWords(db, RETURN_REASON_LIST)
    const cells = reader.seesPrices ? await amountCellsOf(db, rmas, live, sold) : new Map<string, AmountCell>()
    const credited = reader.seesPrices ? await creditedOf(db, place.partyId, live.map((line) => line.id)) : new Map<string, never>()
    for (const [lineId, given] of credited) if (cells.has(lineId)) cells.set(lineId, { ...cells.get(lineId)!, ...given })
    const removers = withRemoved ? [...new Set(lines.flatMap((line) => (line.removedAt && line.removedById ? [line.removedById] : [])))] : []
    const yours = removers.length ? new Set((await db.user.findMany({ where: { id: { in: removers }, partyId: place.partyId }, select: { id: true } })).map((row) => row.id)) : new Set<string>()
    const styles = await stylesOf(db, complaints.map((row) => row.styleId), place.partyId, reader.locale)
    const repairs = await repairsOfLines(db, place.partyId, live.map((line) => line.id))
    return { rmas, lines, complaints, tasks, repairs, answerBy, photos, sold, orders, reasons, cells, yours, styles }
  })
  const orderOf = new Map(read.orders.map((row) => [row.id, row]))
  const reasonOf = (code: string): Words => {
    const fact = read.reasons.get(code)
    return fact ? { en: fact.labelEn, it: fact.labelIt } : { en: code, it: code }
  }
  const photosOf = (recordType: string, recordId: string) => read.photos.filter((file) => file.recordType === recordType && file.recordId === recordId).map((file) => ({ id: file.id }))

  const cases = read.rmas.map((rma) => caseOf(rma))
  function caseOf(rma: CaseRma) {
    const status = readStatusOf(rma, read.tasks)
    const own = read.lines.filter((line) => line.returnId === rma.id)
    const live = own.filter((line) => line.removedAt === null)
    const next = returnNextStep({ status, goodsDueBy: dayOrNull(rma.goodsDueBy), answerBy: status === 'REQUESTED' ? read.answerBy : null, rejectReason: status === 'REJECTED' ? rma.statusReason : null, openTask: read.tasks.has(`${RETURN_RECORD}:${rma.id}`), saidSent: read.tasks.has(saidSentKey(rma.id)), exchangeSizes: live.map((line) => line.exchangeSize), sentBack: sentBackOf(read.repairs, live), dispositions: live.flatMap((line) => (line.disposition ? [w2aDispositionOf(line.disposition)!] : [])) })
    const open = isOpenReturn(status)
    const casePhotos = photosOf(RETURN_RECORD, rma.id)
    const cells = live.flatMap((line) => (read.cells.has(line.id) ? [read.cells.get(line.id)!] : []))
    const differs = live.some((line) => line.disposition === null && read.cells.get(line.id)?.amountMatch === 'NOT_EQUAL')
    const takesPhotos = returnTakesPhotos(status)
    const rows = (withRemoved ? own : live).map((line) => rowOf(status, line))
    return {
      type: 'RETURN' as const,
      id: rma.id,
      number: customerRefOrDash('RETURN', rma.customerSeq),
      yourRef: rma.customerRef,
      opened: toUtcIso(rma.requestedAt),
      status,
      state: returnStateOf(status),
      words: RETURN_STATE_WORDS[returnStateOf(status)],
      next,
      open,
      lastUpdate: toUtcIso(rma.updatedAt),
      version: rma.version,
      wish: caseWishWords(rma.outcomeWanted),
      note: rma.customerNote,
      mainPhotoId: casePhotos[0]?.id ?? live.map((line) => photosOf(LINE_RECORD, line.id)[0]).find((photo) => photo !== undefined)?.id ?? null,
      photos: casePhotos,
      rows,
      rowsTakenOut: own.length - live.length,
      sums: reader.seesPrices ? amountSumsOf(cells, cells.find((cell) => cell.currency !== null)?.currency ?? null) : asMoney('price', null),
      may: {
        addRows: held(reader.mayRequest ? rowHeld(status) : ASK_WORDS),
        addPhotos: held(takesPhotos ? (reader.mayUpload ? null : UPLOAD_HELD) : PHOTOS_DONE),
        cancel: held(reader.mayRequest ? cancelHeld(status) : ASK_WORDS),
      },
      /** Not sent: the tab of the case (NOT_EQUAL is the price grain's). */
      differs,
    }
  }
  function rowOf(status: ReturnStatus, line: PortalGridLine) {
    const facts = read.sold.get(lineKeyOf(line))
    const order = facts?.orderLine ? orderOf.get(facts.orderLine.orderId) : undefined
    const removed = line.removedAt !== null
    const byYou = removed && line.removedById !== null && read.yours.has(line.removedById)
    const decided = line.disposition !== null
    return {
      id: line.id,
      seq: line.seq,
      kind: line.kind,
      item: {
        description: line.description,
        order: order ? { id: order.id, yourNumber: customerNumberOf('ORDER', order.customerSeq), yourRef: order.customerRef } : null,
        style: facts?.style ? { code: facts.style.code, name: facts.style.name } : null,
        colourway: facts?.colourway ? { code: facts.colourway.code, name: facts.colourway.name } : null,
        size: line.size,
      },
      pieces: line.quantity,
      reason: { code: line.reasonCode, words: reasonOf(line.reasonCode) },
      reasonNote: line.reasonNote,
      serial: line.serial,
      wish: rowWishOf(line.outcomeWanted),
      state: sentBackWords(sentBackOf(read.repairs, [line])) ?? rowStateWords(status, line),
      photos: photosOf(LINE_RECORD, line.id),
      removed: removed ? { at: toUtcIso(line.removedAt!), byYou, reason: byYou ? line.removeReason : null } : null,
      money: amountCellView(removed ? null : read.cells.get(line.id)),
      may: {
        change: held(reader.mayRequest ? rowHeld(status) : ASK_WORDS),
        putBack: removed ? held(reader.mayRequest ? (rowHeld(status) ?? putBackHeld(byYou)) : ASK_WORDS) : null,
        amount: held(!reader.seesPrices ? PRICE_HELD : !reader.mayRequest ? ASK_WORDS : amountHeld(status, decided, removed)),
      },
      version: line.version,
    }
  }

  const complaints = read.complaints.map((row) => complaintItem(row, read.tasks, read.styles, reader.readsComplaints, row.status === 'NEW' ? read.answerBy : null))
  // N33: the bar keeps its cases first (./bar.ts); the search, the tabs and their counts read only those.
  const zone = await portalTimeZone(request)
  const keeps = barKeeps(asks, businessDate(now, zone))
  const ownOrders = new Set(read.orders.map((row) => row.id))
  const kept = new Set([
    ...read.rmas.filter((rma) => keeps(returnBarCase(rma, read.lines.filter((line) => line.returnId === rma.id && line.removedAt === null), read.sold, ownOrders, zone))).map((rma) => rma.id),
    ...read.complaints.filter((row) => keeps(complaintBarCase(row, zone))).map((row) => row.id),
  ])
  const words = (query.q ?? '').trim().toLowerCase()
  // Found by any name the product has: the factory's stands on the papers.
  const styleOf = new Map(read.lines.flatMap((line) => ((id) => (id ? [[line.id, id] as const] : []))(read.sold.get(lineKeyOf(line))?.style?.id)))
  const everyName = words === '' ? null : await reader.inTenant((db) => everyNameOf(db, [...styleOf.values()]))
  const namesOf = (lineId: string): readonly string[] => everyName?.get(styleOf.get(lineId) ?? '') ?? []
  const matches = (texts: readonly (string | null | undefined)[]) => words === '' || texts.some((text) => (text ?? '').toLowerCase().includes(words))
  const foundCases = cases.filter((entry) => kept.has(entry.id)).filter((entry) => matches([entry.number, entry.yourRef, entry.note, ...entry.rows.flatMap((row) => [...namesOf(row.id), row.item.description, row.serial, row.item.style?.code, row.item.style?.name, row.item.order?.yourRef])]))
  const foundComplaints = complaints.filter((item) => kept.has(item.id)).filter((item) => matches([item.number, item.yourRef, ...item.items.flatMap((entry) => [entry.description, entry.serial])]))
  const chip = (entry: { open: boolean; next: { forYou: boolean } }) => ({ open: entry.open, forYou: entry.next.forYou })
  const count = (entry: Exclude<Tab, 'NOT_EQUAL'>) => foundCases.filter((item) => inChip(entry, chip(item))).length + foundComplaints.filter((item) => inChip(entry, chip(item))).length
  const differing = foundCases.filter((item) => item.differs)
  const shownCases = tab === 'NOT_EQUAL' ? differing : foundCases.filter((item) => inChip(tab, chip(item)))
  return {
    tab,
    tabs: (['ALL', 'OPEN', 'WAITING', 'CLOSED'] as const).map((entry) => ({ tab: entry, count: count(entry) })),
    notEqualCount: asMoney('price', reader.seesPrices ? differing.length : 0),
    cases: shownCases.map(({ differs: _differs, ...entry }) => entry),
    complaints: tab === 'NOT_EQUAL' ? [] : foundComplaints.filter((item) => inChip(tab, chip(item))),
    seesPrices: reader.seesPrices,
    mayRequest: reader.mayRequest,
    mayUpload: reader.mayUpload,
    asOf: toUtcIso(now),
  }
}

/** POST /portal/returns/pictures (see the module's head). */
export async function portalPictures(app: FastifyInstance, request: FastifyRequest, returnIds: readonly string[]) {
  if (new Set(returnIds).size !== returnIds.length) throw new ValidationError('Each id once: the same return was asked twice.', [{ path: 'body/returnIds', ...inWords('Each id once.', 'Ogni voce una volta sola.') }], 'Lo stesso reso è stato chiesto due volte.')
  if (returnIds.length === 0 || returnIds.length > PICTURES_MAX) throw new ValidationError(`Ask for 1 to ${PICTURES_MAX} returns at once.`, [{ path: 'body/returnIds', ...inWords(`1 to ${PICTURES_MAX} ids.`, `Da 1 a ${PICTURES_MAX}.`) }], `Si chiedono da 1 a ${PICTURES_MAX} resi alla volta.`)
  const reader = portalReader(app, request)
  const { place } = reader
  const wanted = new Set(returnIds)
  const read = await reader.inTenant(async (db) => {
    // The party's own returns among the ids (an id of another customer, or unknown, is simply absent).
    const rmas = (await readReturns(db, place)).filter((row) => wanted.has(row.id))
    if (rmas.length === 0) return { photos: [] as PresignFile[], products: [] as { lineId: string; file: LinePictureFile }[] }
    const lines = await db.returnLine.findMany({ where: { returnId: { in: rmas.map((row) => row.id) }, removedAt: null }, select: { id: true, returnId: true, salesOrderLineId: true, invoiceLineId: true }, orderBy: [{ returnId: 'asc' }, { seq: 'asc' }] })
    const shared = (await sharedFilesOf(db, place.partyId, [...rmas.map((row) => ({ type: RETURN_RECORD, id: row.id })), ...lines.map((line) => ({ type: LINE_RECORD, id: line.id }))])).filter((file) => file.kind === 'PHOTO')
    const photos = shared.length ? await db.storedFile.findMany({ where: { id: { in: shared.map((file) => file.id) } }, select: { id: true, contentType: true, originalName: true, storeAccountId: true, thumbnailKey: true } }) : []
    const sold = await soldFactsOf(db, lines, reader.locale)
    const goods = lines.flatMap((line) => {
      const orderLine = sold.get(lineKeyOf(line))?.orderLine
      return orderLine ? [{ lineId: line.id, styleId: orderLine.styleId, colourwayId: orderLine.colourwayId }] : []
    })
    const pictures = await portalLinePictureFiles(db, place.partyId, goods)
    return {
      photos,
      products: goods.flatMap((line) => {
        const file = pictures.get(linePictureKey(line))
        return file ? [{ lineId: line.lineId, file }] : []
      }),
    }
  })
  // The store is called after the reads, as the tenant's system (the partner role holds no store account): the small copy only.
  const presign = [...read.photos, ...read.products.map((entry) => entry.file)]
  const addresses = presign.length ? await smallAddresses(systemCallerOf(request)(reader.session.tenantId), presign) : new Map<string, { url: string; expiresAt: string }>()
  return {
    photos: read.photos.map((file) => ({ fileId: file.id, small: addresses.get(file.id) ?? null })),
    products: read.products.map((entry) => ({ lineId: entry.lineId, small: addresses.get(entry.file.id) ?? null })),
    asOf: toUtcIso(appClock(app).now()),
  }
}

/** The photos of one record the customer sees (shared with the party, past the content wall), as a set of ids. */
async function visiblePhotos(db: Reader, reader: PortalReader, record: PhotoRecord): Promise<Set<string>> {
  return new Set((await sharedFilesOf(db, reader.place.partyId, [{ type: record.type, id: record.id }])).filter((file) => file.kind === 'PHOTO').map((file) => file.id))
}

/** PUT /portal/returns/:returnId/photos/order (see the module's head; review #23: the row of THIS return only). */
export async function portalOrderReturnPhotos(app: FastifyInstance, request: FastifyRequest, returnId: string, body: { readonly lineId: string | null; readonly ids: readonly string[] }, idempotencyKey?: string) {
  const reader = portalReader(app, request)
  assertMayUpload(reader)
  const rma = await heldReturn(reader, returnId)
  if (!returnTakesPhotos(rma.status as ReturnStatus)) throw new InvalidStateError(`Return ${customerRefOrDash('RETURN', rma.customerSeq)} is decided or closed: write to us in the messages instead.`, `Il reso ${customerRefOrDash('RETURN', rma.customerSeq)} è già deciso o chiuso: scriveteci nei messaggi.`)
  if (body.lineId !== null && !isUuid(body.lineId)) throw new NotFoundError('Return line not found.', 'La riga del reso non si trova.')
  const { result } = await asPerson(app, request, reader, { name: 'portalReturns.orderPhotos', idempotencyKey, input: { returnId, ...body, sessionId: reader.session.id } }, async (tools) => {
    let record: PhotoRecord = { type: RETURN_RECORD, id: rma.id, companyId: rma.companyId, siteId: rma.siteId }
    if (body.lineId !== null) {
      const line = await tools.tx.returnLine.findFirst({ where: { id: body.lineId, returnId: rma.id }, select: { id: true } })
      if (!line) throw new NotFoundError('Return line not found.', 'La riga del reso non si trova.')
      record = { type: LINE_RECORD, id: line.id, companyId: rma.companyId, siteId: rma.siteId }
    }
    return orderPhotosInCommand(tools, record, body.ids, { visible: await visiblePhotos(tools.tx, reader, record), byPartner: true })
  })
  return { photos: result.photos.map((id) => ({ id })), unchanged: result.unchanged }
}

/** PUT /portal/complaints/:complaintId/photos/order (see the module's head). */
export async function portalOrderComplaintPhotos(app: FastifyInstance, request: FastifyRequest, complaintId: string, body: { readonly ids: readonly string[] }, idempotencyKey?: string) {
  const reader = portalReader(app, request)
  assertMayUpload(reader)
  const complaint = await heldComplaint(reader, complaintId)
  if (!complaintTakesPhotos(complaint.status as ComplaintStatus)) throw new InvalidStateError(`Complaint ${customerRefOrDash('COMPLAINT', complaint.customerSeq)} is answered: write to us in the messages instead.`, `Il reclamo ${customerRefOrDash('COMPLAINT', complaint.customerSeq)} ha già una risposta: scriveteci nei messaggi.`)
  const record: PhotoRecord = { type: COMPLAINT_RECORD, id: complaint.id, companyId: complaint.companyId }
  const { result } = await asPerson(app, request, reader, { name: 'portalComplaints.orderPhotos', idempotencyKey, input: { complaintId, ...body, sessionId: reader.session.id } }, async (tools) =>
    orderPhotosInCommand(tools, record, body.ids, { visible: await visiblePhotos(tools.tx, reader, record), byPartner: true }),
  )
  return { photos: result.photos.map((id) => ({ id })), unchanged: result.unchanged }
}
