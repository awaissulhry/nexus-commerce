import { z } from 'zod'
import { id, output } from '../../core/contracts'
import { UOMS } from '../units/units'
import { ITEM_KINDS, type ItemKind } from './rules'

/**
 * What a person who may pick a material and may not read the library (the factory designer) sees of one: its name, its code, the units its amount is
 * typed in and its colours. Never a price, a cost, a supplier, his article code, the days to wait or a quantity in stock — and never a material that
 * belongs to another brand than the product's (`isOfAnotherBrand`): the search does not find it, and naming its id is "No such material", as an
 * unknown one. The app keeps no picture of a material: its colour is shown.
 */
export const materialChoice = output({
  id: id(),
  code: z.string(),
  name: z.string(),
  kind: z.enum(ITEM_KINDS),
  baseUom: z.enum(UOMS),
  consumptionUom: z.enum(UOMS),
  colours: z.array(output({ id: id(), code: z.string(), name: z.string(), hex: z.string().nullable() })),
})
export type MaterialChoice = z.output<typeof materialChoice>
export const MATERIAL_CHOICES_MAX = 20

/** How a material is tied to brands. */
export interface MaterialTies {
  readonly kind: ItemKind
  readonly name: string
  readonly code: string
  /** The brands that send it themselves: a line of a product they supply, a lot they own, a material expected from them. */
  readonly sentBy: readonly string[]
  /** The factory has a lot of it that is nobody else's. */
  readonly ownLot: boolean
  /** The brand of each product whose list names it without a word that a brand sends it; null: a product of no brand. */
  readonly boughtFor: readonly (string | null)[]
  /** The brand of each product that is made with it, and of each label set that names it; null: a product of no brand. */
  readonly usedFor: readonly (string | null)[]
}
/** A customer, as its name may stand in the name of a material. */
export interface BrandName {
  readonly id: string
  readonly names: readonly string[]
  /** Its short code: looked for in a material's code only ("BLK" of a brand is no word against a black leather's name). */
  readonly code?: string
}

/** What carries a brand's own mark by its nature. */
const MARKED: ReadonlySet<ItemKind> = new Set(['LABEL', 'PACKAGING'])
const plain = (text: string): string => ` ${text.normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim()} `
/** "Falcon Racing S.r.l." is called "Falcon Racing". */
const LEGAL = / (?:s r l|srl|s p a|spa|s n c|snc|s a s|sas|gmbh|ag|kg|ltd|limited|inc|llc|b v|bv|n v|nv|s a|sa|sarl|pvt) $/u
export function calledIn(text: string, brand: BrandName): boolean {
  const where = plain(text)
  return brand.names.some((name) => {
    let said = plain(name)
    while (LEGAL.test(said)) said = said.replace(LEGAL, ' ')
    return said.trim().length >= 3 && where.includes(said)
  })
}

/**
 * It belongs to another brand than `brand` (the product's; null: a product of nobody): that brand sends it itself and the factory has none of its own;
 * or it is a label or a packaging of the products, or the label sets, of other brands only; or its name says another customer's name.
 */
export function isOfAnotherBrand(ties: MaterialTies, brand: string | null, customers: readonly BrandName[]): boolean {
  const mine = (id: string | null): boolean => brand !== null && id === brand
  // A line on the sender's OWN product without the mark "sent by the customer" is a mark somebody forgot: it makes the material nobody else's.
  const ours = ties.ownLot || ties.boughtFor.some((id) => id === null || !ties.sentBy.includes(id))
  if (ties.sentBy.length > 0 && !ours && !ties.sentBy.some(mine)) return true
  if (MARKED.has(ties.kind) && ties.usedFor.length > 0 && ties.usedFor.every((id) => id !== null && !mine(id))) return true
  return customers.some((customer) => !mine(customer.id) && (calledIn(ties.name, customer) || calledIn(ties.code, { ...customer, names: [...customer.names, ...(customer.code ? [customer.code] : [])] })))
}
