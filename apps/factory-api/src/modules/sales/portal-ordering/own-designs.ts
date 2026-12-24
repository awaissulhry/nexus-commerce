import type { FactoryClient } from '@nexus/factory-db'
import type { CommandTx } from '../../../core/command'
import { coloursFor } from '../../product/styles/colours-of-others'

/**
 * owr-s4-f8 (PRODUCTS row 3 / PORTAL L32, PORTAL H10; prototype prod.js:43 `prodSees`, :64, :147-151): the customer's OWN designs that its
 * catalogue does not offer (a draft — "A new design" makes one — or one not priced yet), not archived: in "Your designs" with "The factory
 * works on it", no Order button; their page opens. WALL: only Style.brandPartyId = the session's own party, of this portal's company or
 * every company (the catalogue's own rule, mayOffer), never our range's drafts, never another customer's.
 *
 * Session 2 PR 2 (N5): the ONE place this wall is written (moved here from ./browse). A row of an order may name one too, as a described or
 * made-to-measure line (./catalogue `own`, ./people checkCustomLine); `styleIds`: only these (the styles a write or a draft names).
 * Its colours are everyone's or made for this customer, never one made for another (s2-lines-tabs, the brand wall, D7).
 */
const OWN_DESIGN_SELECT = {
  id: true, code: true, name: true, nameI18n: true, productType: true, season: true, ppeCategory: true, protectionSaid: true, ppeStandard: true, ppeClass: true, description: true, baseSize: true, sizes: true, status: true,
} as const
export async function ownDesignsOf(db: FactoryClient | CommandTx, input: { readonly companyId: string; readonly partyId: string; readonly offered: readonly string[]; readonly styleId?: string; readonly styleIds?: readonly string[] }) {
  const asked = input.styleId ? { equals: input.styleId } : input.styleIds ? { in: [...input.styleIds] } : {}
  return db.style.findMany({
    where: { brandPartyId: input.partyId, status: { not: 'ARCHIVED' }, OR: [{ companyId: null }, { companyId: input.companyId }], id: { ...asked, notIn: [...input.offered] } },
    select: { ...OWN_DESIGN_SELECT, colourways: { where: coloursFor(input.partyId), select: { id: true, code: true, name: true, status: true }, orderBy: { code: 'asc' } } },
    orderBy: [{ code: 'asc' }, { id: 'asc' }],
  })
}
export type OwnDesign = Awaited<ReturnType<typeof ownDesignsOf>>[number]
