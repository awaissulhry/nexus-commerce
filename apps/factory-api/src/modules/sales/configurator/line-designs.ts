import type { FactoryClient } from '@nexus/factory-db'
import { toUtcIso } from '@nexus/factory-domain/core/time'
import { CONFIGURATOR_LIMITS } from '@nexus/factory-domain/sales/configurator/rules'
import type { CommandTx } from '../../../core/command'
import { currentPictures } from '../orders/floor-picture'

/** The drawings of an order's lines, read only (./artwork.ts puts them there): a file with no other part of the app behind it, so that any read can ask. */

type Reader = FactoryClient | CommandTx

/** The states of a drawing that a line shows. */
export const LIVE = ['PENDING_UPLOAD', 'AVAILABLE', 'QUARANTINED'] as const

/** One drawing of a line, as ./artwork.ts `artworkOf` gives it. */
type Artwork = Awaited<ReturnType<typeof import('./artwork').artworkOf>>[number]
/** `current`: no newer version of it is there. */
type LineDrawing = Artwork & { readonly current: boolean }

/**
 * gh-s1-reads (glitch hunt 12-07, F13): `artworkOf` for every line of an order at once — the same files in the same order, in three
 * queries (the quote lines they were made from, those lines on every version of their quote, the files) instead of up to three per
 * line on every order read (a 30-line order cost ≈ 90 queries on each page load, write answer and 30 s poll).
 */
export async function orderLinesArtwork(db: Reader, lines: readonly { readonly id: string; readonly quoteLineId: string | null }[]): Promise<Map<string, LineDrawing[]>> {
  const out = new Map<string, LineDrawing[]>()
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
    select: { id: true, recordType: true, recordId: true, originalName: true, contentType: true, sizeBytes: true, status: true, createdAt: true, visibility: true, supersededAt: true },
    orderBy: [{ createdAt: 'desc' }, { id: 'asc' }],
  })
  // Where the newer version was deleted, the one before is the current one again.
  const newest = await currentPictures(db, files.flatMap((file) => (file.supersededAt === null ? [] : [file.id])))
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
        current: file.supersededAt === null || newest.get(file.id) === file.id,
      })),
    )
  }
  return out
}

/**
 * The design of a line: its newest drawing that is ready, a PDF or a picture. ONE rule for the page Print prints, the picture its baskets show
 * and the file the floor gets (sales/orders/floor-designs.ts), so paper, phone and office never show two different designs of one line.
 */
export const designOf = (artwork: readonly Artwork[]): Artwork | null => artwork.find((file) => file.status === 'AVAILABLE' && (/^application\/pdf\b/i.test(file.contentType) || file.contentType.startsWith('image/'))) ?? null

/** The design of each of these lines, by line id (a line without one is left out). */
export async function lineDesigns(db: Reader, lines: readonly { readonly id: string; readonly quoteLineId: string | null }[]): Promise<Map<string, Artwork>> {
  return new Map([...(await orderLinesArtwork(db, lines))].flatMap(([lineId, artwork]) => { const design = designOf(artwork); return design ? [[lineId, design] as const] : [] }))
}
