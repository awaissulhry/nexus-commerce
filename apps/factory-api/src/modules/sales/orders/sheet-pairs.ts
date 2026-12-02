import type { FactoryClient, Prisma } from '@nexus/factory-db'
import { FILES_READ } from '@nexus/factory-domain/auth/permissions/catalogue'
import { holds, scopeWhere, type Actor } from '@nexus/factory-domain/core/permissions'
import { isPictureType } from '@nexus/factory-domain/product/images/rules'
import type { CommandCaller } from '../../../core/command'
import { smallAddresses, type PresignFile } from '../../product/images/small-pictures'
// owr-s2-pairs (the lead 12-02, after owr-s4-32): a pair shows the line's own revision's pictures, else the newest released one's — never a draft's.
import { pairPictureRows, pairRevisionSet, pairRevisionsOf } from '../../product/images/pair-revision'

/**
 * owr-s2-40 (plan.md § 3 D3 a "a line shows its front + back pair in its colour"; prototype ui.js:17-19 pagePic / orderPage, sheet.js:127
 * the order's page, :128 each piece's page): the FRONT and BACK pictures of the office orders sheet's lines (GET /sales/orders/sheet,
 * ./sheet.ts), by the portal's ONE rule of a pair (portal-orders/line-pictures.ts linePairsFor) with the office's walls:
 *
 *   which pictures  for each side the line's colourway's own picture marked so (BASE's StyleImage.view, owr-b-1 — its main one first,
 *                   then by its place in the gallery), else one marked so with no colourway (the style's, any colour) — never another
 *                   colourway's (a wrong colour). A line naming no style, or with neither side marked, has none.
 *   the revision    owr-s2-pairs (the portal sheet's rule, owr-s4-20c; product/images/pair-revision.ts): only the style's pictures of no
 *                   revision and those of the line's own revision, else of the style's newest RELEASED one — never a DRAFT revision's.
 *   the brand wall  only a style of the row's OWN customer's label or of our own collection (Style.brandPartyId null or the row's party):
 *                   a line holding another customer's own-label style (never written by the sales line checks; held here too) draws
 *                   nothing — the picture of customer A's design never reaches a row of customer B, whoever reads it.
 *   the files       only with files.read over the file's company (the row's own picture rule, ./sheet.ts picturesOf), AVAILABLE, a
 *                   picture a browser shows (JPEG, PNG, WebP), never a priced file (the money wall: the sheet has no price for anybody).
 *   the address     only the SMALL preview (~320 px, the stripped copy), presigned AFTER the database read (never inside it), one presign
 *                   per distinct file; `small` null while no preview exists. A store that does not answer never fails the sheet: no
 *                   address at all (each row then draws its one picture as before).
 */

/** A line of the sheet that may have a pair: its own customer (the row's party), its style and colourway. */
export interface PairLine {
  readonly id: string
  readonly partyId: string
  readonly styleId: string | null
  readonly colourwayId: string | null
}

/** The two files of a line (read inside the sheet's read; no address yet). */
export interface PairFiles {
  readonly front: PresignFile | null
  readonly back: PresignFile | null
}

/** One side as the sheet answers it (the portal's `linePair` shape): only the small preview's address; null until it exists. */
export type PairSide = { readonly small: { readonly url: string; readonly expiresAt: string } | null }
export type SheetPair = { readonly front: PairSide | null; readonly back: PairSide | null }

const unique = <T>(values: readonly T[]): T[] => [...new Set(values)]

/** The FRONT and BACK files of each line that has at least one (see the file's head); read with the sheet's own client. */
export async function sheetPairFiles(client: FactoryClient, actor: Actor, lines: readonly PairLine[]): Promise<Map<string, PairFiles>> {
  const out = new Map<string, PairFiles>()
  if (!holds(actor, FILES_READ)) return out
  const named = lines.filter((line): line is PairLine & { readonly styleId: string } => line.styleId !== null)
  if (named.length === 0) return out
  // The brand wall: the line's own customer's label or our own collection only.
  const brands = new Map((await client.style.findMany({ where: { id: { in: unique(named.map((line) => line.styleId)) } }, select: { id: true, brandPartyId: true } })).map((style) => [style.id, style.brandPartyId]))
  const own = named.filter((line) => brands.has(line.styleId) && (brands.get(line.styleId) === null || brands.get(line.styleId) === line.partyId))
  if (own.length === 0) return out
  const revisions = await pairRevisionsOf(client, own)
  const readable = pairRevisionSet(revisions)
  const marked = (
    await client.styleImage.findMany({
      where: { styleId: { in: unique(own.map((line) => line.styleId)) }, view: { in: ['FRONT', 'BACK'] } },
      select: { styleId: true, colourwayId: true, fileId: true, view: true, revisionId: true },
      orderBy: [{ isMain: 'desc' }, { seq: 'asc' }, { createdAt: 'asc' }, { id: 'asc' }],
    })
  ).filter((row) => (row.revisionId ?? null) === null || readable.has(row.revisionId!))
  const fileIds = unique(marked.map((row) => row.fileId))
  if (fileIds.length === 0) return out
  // The files the reader may open: files.read over the file's company (a style's file of no company: every reader of files).
  const files = await client.storedFile.findMany({
    where: { AND: [scopeWhere(actor, FILES_READ, { company: { field: 'companyId', nullable: true } }) as Prisma.StoredFileWhereInput, { id: { in: fileIds }, status: 'AVAILABLE', priced: false }] },
    select: { id: true, contentType: true, originalName: true, storeAccountId: true, thumbnailKey: true },
  })
  const byId = new Map(files.filter((file) => isPictureType(file.contentType)).map((file) => [file.id, file]))
  const side = (line: (typeof own)[number], view: 'FRONT' | 'BACK'): PresignFile | null => {
    const shown = pairPictureRows(marked.filter((row) => row.styleId === line.styleId && row.view === view && byId.has(row.fileId)), revisions.get(line.id) ?? null)
    const row = (line.colourwayId ? shown.find((entry) => entry.colourwayId === line.colourwayId) : undefined) ?? shown.find((entry) => entry.colourwayId === null)
    return row ? byId.get(row.fileId)! : null
  }
  for (const line of own) {
    const front = side(line, 'FRONT')
    const back = side(line, 'BACK')
    if (front || back) out.set(line.id, { front, back })
  }
  return out
}

/**
 * The pairs as the sheet answers them: each side's small address, presigned after the read as the reader (the office's batch pictures'
 * rule, product/images/small-pictures smallAddresses: one presign per distinct file). A store that does not answer: no address at all.
 */
export async function sheetPairs(caller: CommandCaller, files: ReadonlyMap<string, PairFiles>): Promise<Map<string, SheetPair>> {
  const out = new Map<string, SheetPair>()
  if (files.size === 0) return out
  const all = [...files.values()].flatMap((pair) => [pair.front, pair.back].filter((file): file is PresignFile => file !== null))
  let addresses = new Map<string, { url: string; expiresAt: string }>()
  try {
    addresses = await smallAddresses(caller, all)
  } catch {
    // The store did not answer (or its rate limit was reached): the sheet still answers, its rows draw their one picture as before.
    addresses = new Map()
  }
  const sideOf = (file: PresignFile | null): PairSide | null => (file ? { small: addresses.get(file.id) ?? null } : null)
  for (const [lineId, pair] of files) out.set(lineId, { front: sideOf(pair.front), back: sideOf(pair.back) })
  return out
}

/** The row's pair (prototype ui.js:19 orderPage): its first line that names a product, while no picture of its own is chosen. */
export function rowPairOf(chosen: boolean, lines: readonly { readonly id: string; readonly product: unknown }[], pairs: ReadonlyMap<string, SheetPair>): SheetPair | null {
  if (chosen) return null
  const head = lines.find((line) => line.product !== null)
  return head ? (pairs.get(head.id) ?? null) : null
}
