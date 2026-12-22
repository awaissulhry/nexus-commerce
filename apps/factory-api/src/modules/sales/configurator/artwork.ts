import { ConflictError, InvalidStateError, NotFoundError, ValidationError } from '@nexus/factory-domain/core/errors'
import { isUuid } from '@nexus/factory-domain/core/ids'
import { toUtcIso } from '@nexus/factory-domain/core/time'
import type { ArtworkBody } from '@nexus/factory-domain/sales/configurator/contracts'
import { artworkKindOf, artworkTypeProblem, CONFIGURATOR_LIMITS } from '@nexus/factory-domain/sales/configurator/rules'
import { ORDERS_MANAGE } from '@nexus/factory-domain/sales/orders/permissions'
import { QUOTES_MANAGE } from '@nexus/factory-domain/sales/quotes/permissions'
import type { CommandCaller } from '../../../core/command'
import { requestUpload } from '../../../platform/files/files'
import type { FilesRuntime } from '../../../platform/files/service'
import { officeOrder } from '../orders/moves'
import { officeQuote, readCurrentVersion, type Reader } from '../quotes/store'

/**
 * The customer's artwork on a line (B-W2b-340; SAL-140): files of the line (StoredFile recordType QuoteLine or
 * SalesOrderLine, category ARTWORK), a PDF or a picture, office only. Announced here (the category is the module's), sent to
 * the store with the presigned PUT, confirmed with W1's POST /files/:fileId/complete, opened with GET /files/:fileId/download
 * (files.read), removed with DELETE /files/:fileId (files.delete).
 *
 *   POST /sales/quotes/:quoteId/lines/:lineId/artwork    quotes.manage (+ files.upload)  a line of the DRAFT version
 *   POST /sales/orders/:orderId/lines/:lineId/artwork    orders.manage (+ files.upload)  a line of an order not closed
 *
 * A quote line's artwork travels without a copy of the bytes: a line shows its own files and those of the same line (seq and
 * style) on the quote's earlier versions; an order line also those of the quote line it was made from (and its earlier
 * versions). At most CONFIGURATOR_LIMITS.artwork files per line.
 */

const LIVE = ['PENDING_UPLOAD', 'AVAILABLE', 'QUARANTINED'] as const

type Target = { readonly kind: 'QUOTE'; readonly quoteId: string; readonly line: { readonly id: string; readonly seq: number; readonly styleId: string } } | { readonly kind: 'ORDER'; readonly line: { readonly id: string; readonly quoteLineId: string | null } }

/** The same line on the quote's earlier versions (seq and style), newest first. */
async function earlierQuoteLines(db: Reader, quoteId: string, line: { readonly id: string; readonly seq: number; readonly styleId: string }): Promise<string[]> {
  const rows = await db.quoteLine.findMany({ where: { quoteVersion: { quoteId }, seq: line.seq, styleId: line.styleId, id: { not: line.id } }, select: { id: true } })
  return rows.map((row) => row.id)
}

/** The artwork a line shows (its own, then what it came from), newest first. */
export async function artworkOf(db: Reader, target: Target) {
  const own = { recordType: target.kind === 'QUOTE' ? 'QuoteLine' : 'SalesOrderLine', ids: [target.line.id] }
  let upstream: string[] = []
  if (target.kind === 'QUOTE') upstream = await earlierQuoteLines(db, target.quoteId, target.line)
  else if (target.line.quoteLineId) {
    const quoteLine = await db.quoteLine.findUnique({ where: { id: target.line.quoteLineId }, select: { id: true, seq: true, styleId: true, quoteVersion: { select: { quoteId: true } } } })
    if (quoteLine) upstream = [quoteLine.id, ...(await earlierQuoteLines(db, quoteLine.quoteVersion.quoteId, quoteLine))]
  }
  const files = await db.storedFile.findMany({
    where: {
      category: 'ARTWORK',
      status: { in: [...LIVE] },
      OR: [{ recordType: own.recordType, recordId: { in: own.ids } }, ...(upstream.length > 0 ? [{ recordType: 'QuoteLine', recordId: { in: upstream } }] : [])],
    },
    select: { id: true, recordType: true, recordId: true, originalName: true, contentType: true, sizeBytes: true, status: true, createdAt: true, visibility: true },
    orderBy: [{ createdAt: 'desc' }, { id: 'asc' }],
    take: CONFIGURATOR_LIMITS.artwork * 3,
  })
  return files.map((file) => ({
    fileId: file.id,
    name: file.originalName,
    contentType: file.contentType,
    sizeBytes: file.sizeBytes,
    status: file.status,
    createdAt: toUtcIso(file.createdAt),
    from: file.recordType === own.recordType && own.ids.includes(file.recordId) ? ('LINE' as const) : ('QUOTE_LINE' as const),
    // B-W2b-374 (XF3:04): shown in the customer's portal.
    portal: file.visibility.includes('PARTNER'),
  }))
}

/**
 * gh-s1-reads (glitch hunt 12-07, F13): `artworkOf` for every line of an order at once — the same files in the same order, in three
 * queries (the quote lines they were made from, those lines on every version of their quote, the files) instead of up to three per
 * line on every order read (a 30-line order cost ≈ 90 queries on each page load, write answer and 30 s poll).
 */
export async function orderLinesArtwork(db: Reader, lines: readonly { readonly id: string; readonly quoteLineId: string | null }[]): Promise<Map<string, Awaited<ReturnType<typeof artworkOf>>>> {
  const out = new Map<string, Awaited<ReturnType<typeof artworkOf>>>()
  if (lines.length === 0) return out
  const quoteLineIds = [...new Set(lines.flatMap((line) => (line.quoteLineId ? [line.quoteLineId] : [])))]
  const quoteLines = quoteLineIds.length > 0 ? await db.quoteLine.findMany({ where: { id: { in: quoteLineIds } }, select: { id: true, seq: true, styleId: true, quoteVersion: { select: { quoteId: true } } } }) : []
  const keyOf = (quoteId: string, seq: number, styleId: string) => `${quoteId}:${seq}:${styleId}`
  const keys = new Map(quoteLines.map((line) => [keyOf(line.quoteVersion.quoteId, line.seq, line.styleId), { quoteId: line.quoteVersion.quoteId, seq: line.seq, styleId: line.styleId }]))
  // The same line (seq and style) on every version of its quote — the quote line itself among them, as artworkOf's [it, ...earlier].
  const sameLines = keys.size > 0 ? await db.quoteLine.findMany({ where: { OR: [...keys.values()].map((key) => ({ quoteVersion: { quoteId: key.quoteId }, seq: key.seq, styleId: key.styleId })) }, select: { id: true, seq: true, styleId: true, quoteVersion: { select: { quoteId: true } } } }) : []
  const upstreamOfKey = new Map<string, string[]>()
  for (const line of sameLines) {
    const key = keyOf(line.quoteVersion.quoteId, line.seq, line.styleId)
    upstreamOfKey.set(key, [...(upstreamOfKey.get(key) ?? []), line.id])
  }
  const keyOfQuoteLine = new Map(quoteLines.map((line) => [line.id, keyOf(line.quoteVersion.quoteId, line.seq, line.styleId)]))
  const upstreamOf = (line: { readonly quoteLineId: string | null }): readonly string[] => (line.quoteLineId ? (upstreamOfKey.get(keyOfQuoteLine.get(line.quoteLineId) ?? '') ?? []) : [])
  const allUpstream = [...new Set(lines.flatMap((line) => upstreamOf(line)))]
  const files = await db.storedFile.findMany({
    where: {
      category: 'ARTWORK',
      status: { in: [...LIVE] },
      OR: [{ recordType: 'SalesOrderLine', recordId: { in: lines.map((line) => line.id) } }, ...(allUpstream.length > 0 ? [{ recordType: 'QuoteLine', recordId: { in: allUpstream } }] : [])],
    },
    select: { id: true, recordType: true, recordId: true, originalName: true, contentType: true, sizeBytes: true, status: true, createdAt: true, visibility: true },
    orderBy: [{ createdAt: 'desc' }, { id: 'asc' }],
  })
  for (const line of lines) {
    const upstream = new Set(upstreamOf(line))
    const mine = files.filter((file) => (file.recordType === 'SalesOrderLine' && file.recordId === line.id) || (file.recordType === 'QuoteLine' && upstream.has(file.recordId))).slice(0, CONFIGURATOR_LIMITS.artwork * 3)
    out.set(
      line.id,
      mine.map((file) => ({
        fileId: file.id,
        name: file.originalName,
        contentType: file.contentType,
        sizeBytes: file.sizeBytes,
        status: file.status,
        createdAt: toUtcIso(file.createdAt),
        from: file.recordType === 'SalesOrderLine' && file.recordId === line.id ? ('LINE' as const) : ('QUOTE_LINE' as const),
        portal: file.visibility.includes('PARTNER'),
      })),
    )
  }
  return out
}

type Artwork = Awaited<ReturnType<typeof artworkOf>>[number]

/**
 * The design of a line: its newest drawing that is ready, a PDF or a picture. ONE rule for the page Print prints, the picture its baskets show
 * and the file the floor gets (sales/orders/floor-designs.ts), so paper, phone and office never show two different designs of one line.
 */
export const designOf = (artwork: readonly Artwork[]): Artwork | null => artwork.find((file) => file.status === 'AVAILABLE' && (/^application\/pdf\b/i.test(file.contentType) || file.contentType.startsWith('image/'))) ?? null

/** The design of each of these lines, by line id (a line without one is left out). */
export async function lineDesigns(db: Reader, lines: readonly { readonly id: string; readonly quoteLineId: string | null }[]): Promise<Map<string, Artwork>> {
  return new Map([...(await orderLinesArtwork(db, lines))].flatMap(([lineId, artwork]) => { const design = designOf(artwork); return design ? [[lineId, design] as const] : [] }))
}

function bodyProblems(body: ArtworkBody): void {
  const problem = artworkTypeProblem(body.contentType)
  if (problem) throw new ValidationError(problem, [{ path: 'body/contentType', message: problem }])
}

async function assertRoom(db: Reader, recordType: string, recordId: string): Promise<void> {
  const count = await db.storedFile.count({ where: { recordType, recordId, category: 'ARTWORK', status: { in: [...LIVE] } } })
  if (count >= CONFIGURATOR_LIMITS.artwork) throw new ConflictError(`A line holds at most ${CONFIGURATOR_LIMITS.artwork} artwork files: remove one first.`)
}

/** POST /sales/quotes/:quoteId/lines/:lineId/artwork (quotes.manage): a file announced; its presigned PUT. */
export async function announceQuoteArtwork(files: FilesRuntime, caller: CommandCaller, quoteId: string, lineId: string, body: ArtworkBody, idempotencyKey?: string) {
  bodyProblems(body)
  const quote = await officeQuote(caller, quoteId, QUOTES_MANAGE)
  await caller.withClient(async (db) => {
    const version = await readCurrentVersion(db, quote)
    const line = isUuid(lineId) ? await db.quoteLine.findFirst({ where: { id: lineId, versionId: version.id }, select: { id: true, kind: true } }) : null
    if (!line) throw new NotFoundError('Quote line not found.')
    if (version.status !== 'DRAFT') throw new InvalidStateError('The quote is not a draft: its lines take artwork only while it is a draft (make a new version).')
    if (line.kind === 'FEE') throw new InvalidStateError('A fee takes no artwork.')
    await assertRoom(db, 'QuoteLine', line.id)
  })
  return requestUpload(files, caller, { companyId: quote.companyId, recordType: 'QuoteLine', recordId: lineId, kind: artworkKindOf(body.contentType), category: 'ARTWORK', originalName: body.originalName, contentType: body.contentType, sizeBytes: body.sizeBytes, sha256: body.sha256 }, idempotencyKey)
}

/** POST /sales/orders/:orderId/lines/:lineId/artwork (orders.manage): a file announced; its presigned PUT. */
export async function announceOrderArtwork(files: FilesRuntime, caller: CommandCaller, orderId: string, lineId: string, body: ArtworkBody, idempotencyKey?: string) {
  bodyProblems(body)
  const order = await officeOrder(caller, orderId, ORDERS_MANAGE)
  if (order.status === 'CANCELLED' || order.status === 'CLOSED') throw new InvalidStateError(`The order is ${order.status}: its lines take no more artwork.`)
  await caller.withClient(async (db) => {
    const line = isUuid(lineId) ? await db.salesOrderLine.findFirst({ where: { id: lineId, orderId: order.id }, select: { id: true, kind: true } }) : null
    if (!line) throw new NotFoundError('Order line not found.')
    if (line.kind === 'FEE') throw new InvalidStateError('A fee takes no artwork.')
    await assertRoom(db, 'SalesOrderLine', line.id)
  })
  return requestUpload(files, caller, { companyId: order.companyId, recordType: 'SalesOrderLine', recordId: lineId, kind: artworkKindOf(body.contentType), category: 'ARTWORK', originalName: body.originalName, contentType: body.contentType, sizeBytes: body.sizeBytes, sha256: body.sha256 }, idempotencyKey)
}
