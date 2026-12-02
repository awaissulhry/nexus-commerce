import type { FactoryClient } from '@nexus/factory-db'
import type { CommandCaller } from '../../../core/command'
import { linePictureKey, portalLinePictureFiles, smallAddresses } from '../../product/images/small-pictures'
// owr-s2-1 P11 c (D3 a): the front + back pair — the content wall and the picture types, as every portal read of pictures.
import { isPictureType } from '@nexus/factory-domain/product/images/rules'
import { contentWalledFor } from '../../../platform/files/content-wall'
// owr-s2-pairs (the lead 12-02, after owr-s4-32): a pair shows the line's own revision's pictures, else the newest released one's — never a draft's.
import { pairPictureRows, pairRevisionSet, pairRevisionsOf } from '../../product/images/pair-revision'

/** A line's small picture as every portal line answers it (B-SA-046d's shape): only the small preview's address; null: none. */
export type LinePicture = { readonly small: { readonly url: string; readonly expiresAt: string } | null } | null

/**
 * owb-po-lms4: the portal sheet's line pictures, by the SAME rule as the order record's `lines[i].picture` (lms1) and the draft
 * record's (lms2): the colourway's own picture, else the style's main, of a style of this customer's own label or of our own
 * collection only, through the content wall (product/images/small-pictures portalLinePictureFiles, read in the tenant's scope for
 * the party), and only the SMALL preview's address, presigned as the tenant's system (never the original, never a priced, size or
 * office-only file). A line naming no style has none; one naming its style without a colourway: the style's main (its own id stands in
 * for the colourway, which no picture names).
 */
export async function linePicturesFor(
  inTenant: <T>(work: (client: FactoryClient) => Promise<T>) => Promise<T>,
  system: CommandCaller,
  partyId: string,
  lines: readonly { readonly id: string; readonly styleId: string | null; readonly colourwayId: string | null }[],
): Promise<Map<string, LinePicture>> {
  const wanted = lines.flatMap((line) => (line.styleId ? [{ id: line.id, styleId: line.styleId, colourwayId: line.colourwayId ?? line.styleId }] : []))
  if (wanted.length === 0) return new Map()
  const files = await inTenant((client) => portalLinePictureFiles(client, partyId, wanted))
  const addresses = files.size > 0 ? await smallAddresses(system, [...files.values()]) : new Map<string, { url: string; expiresAt: string }>()
  return new Map(
    wanted.map((line) => {
      const file = files.get(linePictureKey(line))
      return [line.id, file ? { small: addresses.get(file.id) ?? null } : null] as const
    }),
  )
}

// ---- owr-s2-1 P11 c (plan.md § 3 D3 a; R5 P11; prototype sheet.js:128 "each piece in its colour, a front + back pair") ----------
/** A line's front and back pictures (each only the small preview's address); null: neither is marked. */
export type LinePair = { readonly front: LinePicture; readonly back: LinePicture } | null

/**
 * The FRONT and BACK pictures of each line (BASE's StyleImage.view, owr-b-1): for each side the line's colourway's own picture marked
 * so (its main one first, then by its place in the gallery), else one marked so with no colourway (the style's, any colour) — never
 * another colourway's (a wrong colour). The same walls as `linePicturesFor`: a style of this customer's own label or of our own
 * collection only, read in the tenant's scope for the party, the content wall, AVAILABLE picture files only, and only the SMALL
 * preview's address presigned as the tenant's system. A line naming no style, or with neither side marked, is null.
 * owr-s2-pairs (the portal sheet's rule, owr-s4-20c): only the style's pictures of no revision and those of the line's own revision,
 * else of the style's newest RELEASED one (product/images/pair-revision.ts) — a DRAFT revision's picture never reaches a customer.
 */
export async function linePairsFor(
  inTenant: <T>(work: (client: FactoryClient) => Promise<T>) => Promise<T>,
  system: CommandCaller,
  partyId: string,
  lines: readonly { readonly id: string; readonly styleId: string | null; readonly colourwayId: string | null }[],
): Promise<Map<string, LinePair>> {
  const wanted = lines.flatMap((line) => (line.styleId ? [{ id: line.id, styleId: line.styleId, colourwayId: line.colourwayId }] : []))
  if (wanted.length === 0) return new Map()
  const found = await inTenant(async (client) => {
    const styleIds = [...new Set(wanted.map((line) => line.styleId))]
    const allowed = new Set((await client.style.findMany({ where: { id: { in: styleIds }, OR: [{ brandPartyId: null }, { brandPartyId: partyId }] }, select: { id: true } })).map((row) => row.id))
    const revisions = allowed.size > 0 ? await pairRevisionsOf(client, wanted.filter((line) => allowed.has(line.styleId))) : new Map<string, string | null>()
    const readable = pairRevisionSet(revisions)
    const rows = allowed.size > 0
      ? (
          await client.styleImage.findMany({
            where: { styleId: { in: [...allowed] }, view: { in: ['FRONT', 'BACK'] } },
            select: { styleId: true, colourwayId: true, fileId: true, view: true, revisionId: true },
            orderBy: [{ isMain: 'desc' }, { seq: 'asc' }, { createdAt: 'asc' }, { id: 'asc' }],
          })
        ).filter((row) => (row.revisionId ?? null) === null || readable.has(row.revisionId!))
      : []
    const fileIds = [...new Set(rows.map((row) => row.fileId))]
    const files = fileIds.length > 0 ? await client.storedFile.findMany({ where: { id: { in: fileIds }, status: 'AVAILABLE' }, select: { id: true, contentType: true, originalName: true, storeAccountId: true, thumbnailKey: true } }) : []
    const walled = files.length > 0 ? await contentWalledFor(client, partyId, files.map((file) => file.id)) : new Set<string>()
    return { rows, revisions, files: files.filter((file) => !walled.has(file.id) && isPictureType(file.contentType)) }
  })
  const byId = new Map(found.files.map((file) => [file.id, file]))
  const addresses = byId.size > 0 ? await smallAddresses(system, [...byId.values()]) : new Map<string, { url: string; expiresAt: string }>()
  const side = (line: (typeof wanted)[number], view: 'FRONT' | 'BACK'): LinePicture => {
    const marked = pairPictureRows(found.rows.filter((row) => row.styleId === line.styleId && row.view === view && byId.has(row.fileId)), found.revisions.get(line.id) ?? null)
    const row = (line.colourwayId ? marked.find((entry) => entry.colourwayId === line.colourwayId) : undefined) ?? marked.find((entry) => entry.colourwayId === null)
    return row ? { small: addresses.get(row.fileId) ?? null } : null
  }
  return new Map(
    wanted.map((line) => {
      const front = side(line, 'FRONT')
      const back = side(line, 'BACK')
      return [line.id, front === null && back === null ? null : { front, back }] as const
    }),
  )
}
// ---- end owr-s2-1 P11 c
