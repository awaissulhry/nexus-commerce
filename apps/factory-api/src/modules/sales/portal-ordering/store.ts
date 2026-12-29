import type { FactoryClient, Prisma } from '@nexus/factory-db'
import type { LineShipTo } from '@nexus/factory-domain/sales/portal-ordering/grid' // s2-grid
import { ConflictError, NotFoundError } from '@nexus/factory-domain/core/errors'
import { isUuid } from '@nexus/factory-domain/core/ids'
import { toUtcIso } from '@nexus/factory-domain/core/time'
import type { CommandTx } from '../../../core/command'
import { LIVE_FILE_STATUS } from '../../../platform/files/live' // s3-files (N11)

/**
 * The rows of portal order requests (B-W2b-190; factory-db portal-sales.prisma, B-W2b-157), as the partner role reads
 * them (decidedById is hidden from it: never selected here) and as the office reads them (+ decidedById).
 */

export const REQUEST_COLUMNS = {
  id: true,
  companyId: true,
  partyId: true,
  number: true,
  source: true,
  customerRef: true,
  shipToAddressId: true,
  requestedDate: true,
  note: true,
  currency: true,
  status: true,
  sentAt: true,
  sentById: true,
  decidedAt: true,
  refuseReason: true,
  salesOrderId: true,
  quoteId: true,
  withdrawnAt: true,
  version: true,
  createdAt: true,
  updatedAt: true,
  createdById: true,
  // B-CP-075: the parts sent later, and who of the customer saved it last (partner-readable; never an office person).
  laterParts: true,
  lastEditedById: true,
  lastEditedAt: true,
  // od-s s.3 (addendum R2): the draft's subject (its title), partner-readable. NEVER `styleIds` here: the partner role cannot read it
  // (every portal read would fail); the office reads it on its own (./office.ts, ./style-draft.ts), the portal only as a yes/no.
  subject: true,
  // owb- po1.5 (order workflow): the order's chosen picture and when (partner-readable; who set it is not read here).
  pictureFileId: true,
  pictureSetAt: true,
  // owr-s2-22: the customer's own number ("Your order 7"), given by the database at the first Send (partner-readable; null on a draft
  // never sent). The portal shows it only once sent (./your-number.ts `requestYourNumber`, D7).
  customerSeq: true,
  // s2-grid (session 2 PR 1): the lines grid's layout — hidden columns, their order, labels of built-in and own columns (partner-readable).
  lineLayout: true,
  // A draft deleted in the portal, until it is really gone (./discard-held.ts).
  discardAt: true,
} as const satisfies Prisma.PortalOrderRequestSelect

export const LINE_COLUMNS = {
  id: true,
  requestId: true,
  seq: true,
  styleId: true,
  colourwayId: true,
  sourceOrderLineId: true,
  unitPriceShown: true,
  note: true,
  version: true,
  sizes: { select: { id: true, size: true, quantity: true }, orderBy: { size: 'asc' } },
  // B-CP-005: the line's kind and its own words (a described or made-to-measure line names no catalogue style and colourway).
  kind: true,
  description: true,
  garmentType: true,
  // end B-CP-005
  // B-CP-075: a described or made-to-measure line's colours in words, its total, whether its pieces are its people.
  colourText: true,
  quantity: true,
  byPerson: true,
  // B-CP-076: "Your price", the customer's own net unit price (the price grain: the contracts mark it, the grain filter drops it).
  brandUnitPrice: true,
  // od-s s.4 (addendum R3, the products table): the row's sizing (null: not decided yet) and its open choices (names only).
  sizing: true,
  choices: true,
  // owr-s4-1 (S4's price swap, S2's yes): the leather picked — the agreed price's key (A/modules/pricing requestLinePricesOf).
  materialValueId: true,
  // owb-of-wf4: OUR price typed by hand by the office (the price grain; null: the line follows the one price function). The ONE
  // price of the line (A/modules/pricing requestLinePricesOf) takes it first; the accept carries it onto the order line.
  handUnitPrice: true,
  // s2-grid (session 2 PR 1): the grid's own row key (the batch write's idempotency per row) and the line's own delivery address (a
  // copy, the order's shipTo shape; its address-book entry when picked from there).
  clientKey: true,
  shipTo: true,
  shipToAddressId: true,
} as const satisfies Prisma.PortalOrderRequestLineSelect

export type RequestRow = Prisma.PortalOrderRequestGetPayload<{ select: typeof REQUEST_COLUMNS }>

/**
 * s2-grid (session 2 PR 1): a line's grid fields as read — its row key, its own delivery address (the order's shipTo shape) and its
 * address-book entry. Session 6 adds its designer mask at the line views that spread these (requests.ts lineView, people.ts
 * customLineView); nothing is hidden here.
 */
export function gridFieldsOf(line: Pick<Prisma.PortalOrderRequestLineGetPayload<{ select: typeof LINE_COLUMNS }>, 'clientKey' | 'shipTo' | 'shipToAddressId'>) {
  return { key: line.clientKey, shipTo: (line.shipTo ?? null) as LineShipTo | null, shipToAddressId: line.shipToAddressId }
}
export type LineRow = Prisma.PortalOrderRequestLineGetPayload<{ select: typeof LINE_COLUMNS }>
export type Reader = FactoryClient | CommandTx

// ---- B-CP-005 (schema wave "customer page 1/1"): a request line is of one of three kinds. A CATALOGUE line names a style of
// the catalogue and one of its colourways (the …_customer_page_guards trigger holds it); a DESCRIBED or MADE_TO_MEASURE
// line names neither, or only the customer's own style. Whatever reads lines as catalogue lines (the grid, the sizes and
// colours offered, the list price, merging an upload or a reorder, the order or quote made from them) takes the catalogue
// lines only; the other kinds are shown and accepted by their own steps (B-CP-075, B-CP-077).
export type CatalogueLineRow = LineRow & { readonly kind: 'CATALOGUE'; readonly styleId: string; readonly colourwayId: string }
export const isCatalogueLine = (line: LineRow): line is CatalogueLineRow => line.kind === 'CATALOGUE' && line.styleId !== null && line.colourwayId !== null
export const catalogueLines = (lines: readonly LineRow[]): CatalogueLineRow[] => lines.filter(isCatalogueLine)
/** A line in the customer's own words (a described or made-to-measure one): its description, else its garment type. */
export const ownWordsOf = (line: LineRow): string | null => line.description ?? line.garmentType
// ---- end B-CP-005

/** An instant as the contracts send it (UTC, milliseconds), or null. */
export const iso = (value: Date | null): string | null => (value === null ? null : toUtcIso(value))
export const dayText = (value: Date | null): string | null => (value === null ? null : value.toISOString().slice(0, 10))
export const dayValue = (value: string): Date => new Date(`${value}T00:00:00.000Z`)
export const priceOrNull = (value: Prisma.Decimal | null): string | null => (value === null ? null : value.toString())

export async function readRequest(db: Reader, requestId: string): Promise<RequestRow | null> {
  if (!isUuid(requestId)) return null
  return db.portalOrderRequest.findUnique({ where: { id: requestId }, select: REQUEST_COLUMNS })
}

/**
 * The requests' lines in their order. owb- po1.3 (order workflow, "Take out" / "Put it back"): the LIVE lines only — a line taken out
 * (`removedAt`) counts nowhere: not in the record's lines, the Send's checks, Still open, the totals, the sheet, Incoming or the
 * accept. It keeps its sizes, choices, people, files and own values until it is put back (`readRemovedLines`) or its draft is
 * discarded (`readAllLines`).
 */
/** owr-s4-29 (F1; S2's yes): a line still in its request (not taken out) — the ONE rule of readLines and of the catalogue card's count. */
export const LIVE_LINE = { removedAt: null } as const

export async function readLines(db: Reader, requestIds: readonly string[]): Promise<LineRow[]> {
  if (requestIds.length === 0) return []
  return db.portalOrderRequestLine.findMany({ where: { requestId: { in: [...requestIds] }, ...LIVE_LINE }, select: LINE_COLUMNS, orderBy: [{ requestId: 'asc' }, { seq: 'asc' }] })
}

// ---- owb- po1.3 (order workflow): lines taken out -----------------------------------------------------------------------------------
/** Every line of the requests, taken out too (a discarded draft takes them all, with their sizes and files). */
export async function readAllLines(db: Reader, requestIds: readonly string[]): Promise<LineRow[]> {
  if (requestIds.length === 0) return []
  return db.portalOrderRequestLine.findMany({ where: { requestId: { in: [...requestIds] } }, select: LINE_COLUMNS, orderBy: [{ requestId: 'asc' }, { seq: 'asc' }] })
}

/** What a line taken out shows ("Put it back"): its place, what it was, when it went (partner-readable columns only). */
export const REMOVED_LINE_COLUMNS = { id: true, requestId: true, seq: true, kind: true, styleId: true, colourwayId: true, description: true, garmentType: true, removedAt: true } as const satisfies Prisma.PortalOrderRequestLineSelect
export type RemovedLineRow = Prisma.PortalOrderRequestLineGetPayload<{ select: typeof REMOVED_LINE_COLUMNS }>

/** The lines taken out of these requests, the last taken out first. */
export async function readRemovedLines(db: Reader, requestIds: readonly string[]): Promise<RemovedLineRow[]> {
  if (requestIds.length === 0) return []
  return db.portalOrderRequestLine.findMany({ where: { requestId: { in: [...requestIds] }, removedAt: { not: null } }, select: REMOVED_LINE_COLUMNS, orderBy: [{ removedAt: 'desc' }, { seq: 'asc' }] })
}

/** The next free place on a request: every line counts, a line taken out too (the place is unique per request, for ever). */
export async function nextLineSeq(db: Reader, requestId: string): Promise<number> {
  const top = await db.portalOrderRequestLine.aggregate({ where: { requestId }, _max: { seq: true } })
  return (top._max.seq ?? 0) + 1
}
// ---- end owb- po1.3

/** The request row locked for the command (FOR UPDATE), checked against the version the caller read. */
export async function lockRequest(tx: CommandTx, requestId: string, expected: number): Promise<RequestRow> {
  await tx.$queryRaw`SELECT "id" FROM "PortalOrderRequest" WHERE "id" = ${requestId}::uuid FOR UPDATE`
  const row = await readRequest(tx, requestId)
  if (!row) throw new NotFoundError('Order request not found.', 'La richiesta d’ordine non si trova.')
  if (row.version !== expected) throw new ConflictError(`This order request changed since you read it (now version ${row.version}). Read it again.`, 'Questa richiesta d’ordine è cambiata nel frattempo: va riletta.')
  return row
}

// ---- B-CP-072 (customer page plan C5): a draft's files — on the draft or one of its lines, not deleted ---------------------------

/** What a draft's file shows (partner-readable columns: never who uploaded it, never a hold or a scan finding). */
// s3-files (N11): + seriesId, sha256 (who sent it, what the reader may change: file-acts requestFileActsOf).
// s2-request-files: + priced, visibility (who is told of it: shown-files.ts), versionNo (its small picture).
export const DRAFT_FILE_COLUMNS = { id: true, recordType: true, recordId: true, category: true, kind: true, originalName: true, contentType: true, sizeBytes: true, status: true, version: true, createdAt: true, seriesId: true, sha256: true, priced: true, visibility: true, versionNo: true } as const satisfies Prisma.StoredFileSelect
export type DraftFileRow = Prisma.StoredFileGetPayload<{ select: typeof DRAFT_FILE_COLUMNS }>

/**
 * The where of the files of these drafts and of their lines (read in the caller's scope: a portal session sees its party's only).
 * s3-files (N11): each document ONCE, by the version in force — a renamed or replaced file's earlier version is superseded, and its new
 * version counts only when it is there (until then, or while its virus scan holds it, the one before it is still in force).
 */
export const draftFilesWhere = (requestIds: readonly string[], lineIds: readonly string[]): Prisma.StoredFileWhereInput => ({
  ...everyDraftFileWhere(requestIds, lineIds),
  supersededAt: null,
  NOT: { versionNo: { gt: 1 }, status: { not: 'AVAILABLE' } },
})

/** Every version of them, the replaced ones too (a discarded draft takes them all with it: draft-files.ts filesToDrop). */
export const everyDraftFileWhere = (requestIds: readonly string[], lineIds: readonly string[]): Prisma.StoredFileWhereInput => ({
  status: LIVE_FILE_STATUS, // s3-files (N11): a removed file is out of the draft's files (its ?removed read shows it)
  OR: [{ recordType: 'PortalOrderRequest', recordId: { in: [...requestIds] } }, ...(lineIds.length > 0 ? [{ recordType: 'PortalOrderRequestLine', recordId: { in: [...lineIds] } }] : [])],
})

/**
 * s3-files (N11): the request's REMOVED files (its own and its live lines'), each document once — the read's `removedFiles`. Never a
 * measurement sheet (it goes with its people: file-acts/rules.ts), only what is shared with the customer on the portal, and a priced
 * one only for a reader who sees prices.
 */
export const removedDraftFilesWhere = (requestId: string, lineIds: readonly string[], reader: { readonly door: 'portal' | 'office'; readonly seesPrices: boolean }): Prisma.StoredFileWhereInput => ({
  ...everyDraftFileWhere([requestId], lineIds),
  status: 'REMOVED',
  supersededAt: null,
  ...(reader.door === 'portal' ? { visibility: { has: 'PARTNER' as const } } : {}),
  ...(reader.seesPrices ? {} : { priced: false }),
  AND: [{ OR: [{ category: null }, { category: { not: 'MEASUREMENTS' } }] }],
})

export async function readDraftFiles(db: Reader, requestIds: readonly string[], lineIds: readonly string[]): Promise<DraftFileRow[]> {
  if (requestIds.length === 0) return []
  return db.storedFile.findMany({ where: draftFilesWhere(requestIds, lineIds), select: DRAFT_FILE_COLUMNS, orderBy: [{ createdAt: 'asc' }, { id: 'asc' }], take: 1000 })
}
// ---- end B-CP-072

// ---- B-CP-075 (customer page plan C5, 12 §2 part 4): the people of a draft's by-person lines, and who saved the draft last ------

export const PERSON_COLUMNS = { id: true, requestId: true, lineId: true, seq: true, name: true, number: true, measureBy: true, size: true, measurementFileId: true, note: true, version: true } as const satisfies Prisma.PortalOrderRequestPersonSelect
export type PersonRow = Prisma.PortalOrderRequestPersonGetPayload<{ select: typeof PERSON_COLUMNS }>

/** The people of these requests' lines, by line and place (read in the caller's scope: a portal session sees its party's only). */
export async function readPeople(db: Reader, requestIds: readonly string[]): Promise<PersonRow[]> {
  if (requestIds.length === 0) return []
  return db.portalOrderRequestPerson.findMany({ where: { requestId: { in: [...requestIds] } }, select: PERSON_COLUMNS, orderBy: [{ requestId: 'asc' }, { lineId: 'asc' }, { seq: 'asc' }] })
}

/** "Saved 10:42 by Marta Bianchi": every draft command of the customer names who saved it (a draft column, frozen at Send). */
export async function markEdited(tx: CommandTx, requestId: string, userId: string, now: Date): Promise<void> {
  await tx.portalOrderRequest.update({ where: { id: requestId }, data: { lastEditedById: userId, lastEditedAt: now }, select: { id: true } })
}
// ---- end B-CP-075

// ---- B-CP-076 (lead, 11-19: the take-over by the line map): the accept's ONE map as its audit row keeps it (B-CP-077) ----------
/** The accept's own audit row (`portalOrdering.accept`, or the office's `portalOrdering.confirm`, which writes the same); one taken back and made again: the newest. */
async function acceptedAs(db: Reader, requestId: string): Promise<{ readonly lineMap?: unknown; readonly madeFor?: unknown } | null> {
  const rows = await db.auditLog.findMany({ where: { recordType: 'PortalOrderRequest', recordId: requestId, action: { in: ['portalOrdering.accept', 'portalOrdering.confirm'] } }, select: { after: true }, orderBy: [{ at: 'desc' }, { id: 'desc' }] })
  return rows.map((row) => row.after as { readonly lineMap?: unknown; readonly madeFor?: unknown } | null).find((after) => Array.isArray(after?.lineMap)) ?? null
}

/** Whom each line of the order is made for, by the ids of the request's people; a line that is not in it: nobody can know. */
export async function readMadeFor(db: Reader, requestId: string): Promise<ReadonlyMap<string, readonly string[]>> {
  const after = await acceptedAs(db, requestId)
  const kept = (after?.madeFor ?? {}) as Record<string, unknown>
  return new Map(Object.entries(kept).flatMap(([lineId, ids]) => (Array.isArray(ids) ? [[lineId, ids.filter((id): id is string => typeof id === 'string')] as const] : [])))
}

/**
 * Each request line and the lines the accept made from it (the order's, accepted as an order; the quote's, accepted as a quote). null: no accept, or one
 * made before the map was kept (the take-over then pairs nothing: better empty than wrong).
 */
export async function readAcceptedLineMap(db: Reader, requestId: string): Promise<{ readonly requestLineId: string; readonly into: readonly string[] }[] | null> {
  const map = (await acceptedAs(db, requestId))?.lineMap
  if (!Array.isArray(map)) return null
  return map.flatMap((entry: unknown) => {
    const item = entry as { readonly requestLineId?: unknown; readonly into?: unknown } | null
    if (!item || typeof item.requestLineId !== 'string' || !Array.isArray(item.into)) return []
    return [{ requestLineId: item.requestLineId, into: item.into.filter((lineId: unknown): lineId is string => typeof lineId === 'string') }]
  })
}
// ---- end B-CP-076
