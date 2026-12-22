import type { Permission } from '../core/permissions'
import { PORTAL_PRIVATE_DETAILS_VIEW } from './permissions'

/**
 * N22 (the Owner, 2026-12-17: "designers do not see private things"; owner round session 6) — the ONE rule of what a designer of a
 * brand's orders sees. Pure: the API reads the brand's shares and the records, and applies it at every read that holds one of the three.
 *
 *   designers     the brand's own (a portal person without `portal.privateDetails.view`) and the factory's (an office person who reads
 *                 the order only while on it: orders.view.own without orders.view)
 *   three things  PRICE the prices of an order · ADDRESS its delivery and billing addresses (the papers that print them too) ·
 *                 END_CUSTOMER the phone, e-mail and address of the brand's own customers (their names stay)
 *   hidden        from the start; the brand's Admin shares one of the three, always or on one order, and stops it at any time. ONE set
 *                 of shares for both designers (the Owner's answer 2 A). The factory cannot share: no right, no database grant.
 *   one order     a share on an order also opens the order request it came from, and a share on a request the order made from it
 *   prices        this rule never says that a person sees a price: the price grain of the role does, as everywhere. `priceShared` says
 *                 only that a share opens them to the brand's own designer, on that order's page (a factory designer: never, the office's
 *                 grain decides; a person who is no designer, such as a Viewer: never by a share)
 *   stays seen    the name and number printed on a garment (the Owner's answer 3 A: design work)
 *   people        an e-mail address or a phone number of a person of the customer is never the FACTORY designer's, whatever is shared (the
 *                 designer's wall, threads/designer/contact.ts): a shared address comes without who receives it and their phone
 *   not covered   words a person types into a chat, a note or an own column, and files without a mark: no rule can read them
 */

export const DESIGNER_SHARE_WHATS = ['PRICE', 'ADDRESS', 'END_CUSTOMER'] as const
export type DesignerShareWhat = (typeof DESIGNER_SHARE_WHATS)[number]
export const isDesignerShareWhat = (value: unknown): value is DesignerShareWhat => (DESIGNER_SHARE_WHATS as readonly unknown[]).includes(value)

/** The records a share may name (a CHECK of the guards). */
export const DESIGNER_SHARE_RECORDS = ['SalesOrder', 'PortalOrderRequest'] as const
export type DesignerShareRecord = (typeof DESIGNER_SHARE_RECORDS)[number]

export interface RecordRef {
  readonly recordType: DesignerShareRecord
  readonly recordId: string
}

/** A share as the rule reads it: always (no record) or on one record; ended: it opens nothing. */
export interface DesignerShareFact {
  readonly what: DesignerShareWhat
  readonly recordType: string | null
  readonly recordId: string | null
  readonly endedAt: Date | string | null
}

/** What the reader sees of one order (or of the brand as a whole). */
export interface DesignerSees {
  /** A share opens the prices of this order to a designer. False for everyone else: their price grain decides. */
  readonly priceShared: boolean
  readonly address: boolean
  readonly endCustomer: boolean
  /** False (the factory's designer only): never who receives at an address, nor any e-mail or phone, even where the address is shared. */
  readonly people?: false
}

/** Everyone who is no designer (a price needs the price grain, never this rule). */
export const SEES_ALL: DesignerSees = Object.freeze({ priceShared: false, address: true, endCustomer: true })
export const SEES_NOTHING: DesignerSees = Object.freeze({ priceShared: false, address: false, endCustomer: false })

/**
 * What this reader sees. `records`: the order and the order requests it came from (or the request and its order); empty: the brand as a
 * whole (its address book, its customers), where only an "always" share counts.
 */
export function designerSees(input: { readonly isDesigner: boolean; readonly shares: readonly DesignerShareFact[]; readonly records?: readonly RecordRef[] }): DesignerSees {
  if (!input.isDesigner) return SEES_ALL
  const records = input.records ?? []
  const open = (what: DesignerShareWhat): boolean =>
    input.shares.some(
      (share) =>
        share.what === what &&
        share.endedAt === null &&
        (share.recordId === null ? share.recordType === null : records.some((record) => record.recordType === share.recordType && record.recordId === share.recordId)),
    )
  return { priceShared: open('PRICE'), address: open('ADDRESS'), endCustomer: open('END_CUSTOMER') }
}

/** A portal person reads as a designer does: no role of theirs gives `portal.privateDetails.view`. */
export const readsAsDesigner = (permissions: Iterable<Permission | string>): boolean => ![...permissions].includes(PORTAL_PRIVATE_DETAILS_VIEW)

// ---- the marker of a hidden address -----------------------------------------------------------------------------------------------

/**
 * What stands in an address's place for a reader who may not see it: the answer keeps its shape, the page says "Hidden by …", and an
 * address that is not there (null: "To follow") still reads as that. It is never stored: a write that holds it is refused.
 */
export interface HiddenAddress {
  readonly hidden: true
}
export const HIDDEN_ADDRESS: HiddenAddress = Object.freeze({ hidden: true })

export const isHiddenAddress = (value: unknown): value is HiddenAddress =>
  value !== null && typeof value === 'object' && !Array.isArray(value) && (value as { hidden?: unknown }).hidden === true && Object.keys(value).length === 1

/** What of an address names or reaches a person: who receives there, their phone and e-mail, the words for the driver. */
const ADDRESS_PERSON = ['contactName', 'phone', 'email', 'contactPhone', 'contactEmail', 'deliveryNotes'] as const

/** An address without its person (a field it does not have stays out). */
export function withoutPerson<T>(address: T): T {
  if (address === null || typeof address !== 'object' || Array.isArray(address)) return address
  const out: Record<string, unknown> = { ...(address as Record<string, unknown>) }
  for (const field of ADDRESS_PERSON) if (field in out) out[field] = null
  return out as T
}

/** The address for a reader who sees addresses (without its person, where they may not know it), the marker for one who does not; none stays none. */
export function addressFor<T>(address: T, sees: Pick<DesignerSees, 'address' | 'people'>): T | HiddenAddress {
  if (address === null || address === undefined) return address
  if (!sees.address) return HIDDEN_ADDRESS
  return sees.people === false ? withoutPerson(address) : address
}

// ---- a shipment's papers ------------------------------------------------------------------------------------------------------

/** The sources of a DDT without a shipment whose goods go to the customer (shipping/ddt/sources DDT_SOURCE_TYPES). */
export const CUSTOMER_DDT_SOURCES: readonly string[] = Object.freeze(['RepairOrder', 'ReturnAuthorisation', 'ShipmentWarehousePart'])

/**
 * A file of the brand's papers (it prints where the goods go): a shipment's, a parcel's, a package's (the customer's own label), and a DDT of a shipment or of a repair or a
 * return. A DDT to a workshop or a supplier (a subcontract order, a supplier claim) is none; a DDT not found is none either.
 */
export function isBrandPaper(recordType: string, ddt?: { readonly shipmentId: string | null; readonly sourceType: string | null } | null): boolean {
  if (recordType === 'Shipment' || recordType === 'Parcel' || recordType === 'Package') return true
  if (recordType !== 'Ddt' || !ddt) return false
  return ddt.shipmentId !== null || CUSTOMER_DDT_SOURCES.includes(ddt.sourceType ?? '')
}

// ---- the words ------------------------------------------------------------------------------------------------------------------

export interface PrivacyWords {
  readonly it: string
  readonly en: string
}

/** The API's refusals (the pages' own words: factory-web messages). */
export const PRIVACY_WORDS = Object.freeze({
  onlyAdmin: { it: 'Solo il vostro Admin può decidere che cosa vedono i designer.', en: 'Only your Admin can decide what the designers see.' },
  preview: { it: 'Da un’anteprima non si cambia che cosa vedono i designer: lo decide il cliente.', en: 'A preview cannot change what the designers see: the customer decides it.' },
  notFound: { it: 'Questa condivisione non esiste.', en: 'This share does not exist.' },
  orderNotFound: { it: 'Questo ordine non esiste.', en: 'This order does not exist.' },
  alreadyEnded: { it: 'Questa condivisione è già terminata.', en: 'This share has ended already.' },
  addressHidden: { it: 'Gli indirizzi sono nascosti dal vostro Admin: chiedete di condividerli con i designer.', en: 'Addresses are hidden by your Admin: ask them to share addresses with the designers.' },
  endCustomerHidden: { it: 'I contatti dei vostri clienti sono nascosti dal vostro Admin: chiedete di condividerli con i designer.', en: "Your customers' contact details are hidden by your Admin: ask them to share these details with the designers." },
} satisfies Record<string, PrivacyWords>)
