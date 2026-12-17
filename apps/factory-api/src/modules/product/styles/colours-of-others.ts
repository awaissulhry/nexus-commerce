import type { FactoryClient, Prisma } from '@nexus/factory-db'
import type { CommandTx } from '../../../core/command'

/** The colours a customer may have, as a read's condition: everyone's, and those made for it (the rule of `coloursOfOthers`, the other way round). */
export const coloursFor = (partyId: string) => ({ OR: [{ brandPartyId: null }, { brandPartyId: partyId }] }) satisfies Prisma.ColourwayWhereInput

/**
 * s2-lines-tabs (the brand wall, D7): a colour made for one customer on a product of our range (Colourway.brandPartyId) is that customer's
 * only — its code, its name and its pictures are on nothing another customer, or a person nobody knows (a public page), may read.
 *
 * The colours of `where` made for a customer other than `partyId`; null: the reader names no customer, so every one made for a customer.
 * A customer's own private-label product is walled as a whole (Style.brandPartyId), not colour by colour.
 */
export async function coloursOfOthers(db: FactoryClient | CommandTx, where: Prisma.ColourwayWhereInput, partyId: string | null): Promise<Set<string>> {
  const made = await db.colourway.findMany({ where: { ...where, brandPartyId: { not: null }, style: { brandPartyId: null } }, select: { id: true, brandPartyId: true } })
  return new Set(made.filter((row) => row.brandPartyId !== partyId).map((row) => row.id))
}

/** The same for pictures (StyleImage.colourwayId): those of another customer's colour left out. A picture of no colour is the style's. */
export async function withoutOthersPictures<Picture extends { readonly colourwayId: string | null }>(db: FactoryClient | CommandTx, pictures: readonly Picture[], partyId: string | null): Promise<Picture[]> {
  const ids = [...new Set(pictures.flatMap((picture) => (picture.colourwayId ? [picture.colourwayId] : [])))]
  const others = ids.length === 0 ? new Set<string>() : await coloursOfOthers(db, { id: { in: ids } }, partyId)
  return pictures.filter((picture) => !picture.colourwayId || !others.has(picture.colourwayId))
}
