import type { FactoryClient } from '@nexus/factory-db'
import type { CommandCaller } from '../../../core/command'
import { linePictureKey, portalLinePictureFiles, smallAddresses } from '../../product/images/small-pictures'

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
