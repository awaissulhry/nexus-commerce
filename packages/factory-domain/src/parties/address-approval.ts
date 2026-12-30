/**
 * The office's check of a delivery address a customer added in the portal (B-W2b-F13b on the wave-23 schema; design
 * portal.customer.neworder "Add a new address (waits for our approval)", portal.customer.account › Delivery addresses),
 * pure. factory-db's PartyAddress.approvalStatus: null = an address of the office's own, never checked; WAITING → APPROVED
 * | REFUSED once, by an office person (a refusal with the reason the customer reads, the address archived for good). A
 * WAITING address is never a default; neither a WAITING nor a REFUSED one is used for an order: a quote's bill-to or
 * ship-to, a shipment's or a sales order's delivery address (the database refuses the first two; the API words all).
 * A customer's order request or change request may name a WAITING one: accepting it approves the address first.
 */
import { inWords, said } from '../core/errors'

export const ADDRESS_APPROVALS = ['WAITING', 'APPROVED', 'REFUSED'] as const
export type AddressApproval = (typeof ADDRESS_APPROVALS)[number]

export interface ApprovalWords {
  readonly it: string
  readonly en: string
}

/** The check in the customer's words (the portal's address list). */
export const ADDRESS_APPROVAL_WORDS: Readonly<Record<AddressApproval, ApprovalWords>> = Object.freeze({
  WAITING: { en: 'Waits for our check before the first delivery', it: 'In attesa della nostra verifica prima della prima consegna' },
  APPROVED: { en: 'Checked by us', it: 'Verificato da noi' },
  REFUSED: { en: 'Not accepted', it: 'Non accettato' },
})

/** The reason of a refusal: 3 to 500 characters (factory-db's guard). */
export const REFUSE_REASON_LIMITS = Object.freeze({ min: 3, max: 500 })

const isApproval = (value: string | null | undefined): value is AddressApproval => value === 'WAITING' || value === 'APPROVED' || value === 'REFUSED'

/** An address an order may use: the office's own (never checked) or one the office approved. */
export const usableForOrders = (approval: string | null | undefined): boolean => approval === null || approval === undefined || approval === 'APPROVED'

/** Why an order, a quote or a shipment cannot use this address (office words), or null when it can. */
export const addressUseProblem = (approval: string | null | undefined): string | null => addressUseSaid(approval)?.message ?? null
/** The same in both languages. */
export function addressUseSaid(approval: string | null | undefined): ReturnType<typeof inWords> | null {
  if (!isApproval(approval) || approval === 'APPROVED') return null
  return approval === 'WAITING'
    ? inWords('The customer added this delivery address in the portal and it waits for our check: approve it first (Sales › Delivery addresses to check), or choose another.', 'Il cliente ha aggiunto questo indirizzo dal portale e aspetta il nostro controllo: prima approvalo (Vendite › Indirizzi da controllare), o scegline un altro.')
    : inWords('This delivery address was refused after our check: it is not used for orders. Choose another.', 'Abbiamo controllato e rifiutato questo indirizzo: per gli ordini non si usa. Scegline un altro.')
}

/** Why a customer's address cannot be the default (portal words), or null when it can. */
export function defaultProblem(approval: string | null | undefined): string | null {
  return approval === 'WAITING' ? said('This address waits for our check: it can be your default once we approved it.', 'Questo indirizzo aspetta il nostro controllo: può essere il vostro predefinito quando l’abbiamo approvato.') : null
}

/** Why the office cannot decide this address now, or null when it can. */
export function checkProblem(row: { readonly approvalStatus: string | null; readonly status: string }): string | null {
  if (row.approvalStatus === null) return said('This address is one of ours: it is never checked.', 'Questo indirizzo è uno dei nostri: non si controlla.')
  if (row.approvalStatus === 'APPROVED') return said('This address was approved already.', 'Questo indirizzo è già approvato.')
  if (row.approvalStatus === 'REFUSED') return said('This address was refused already.', 'Questo indirizzo è già rifiutato.')
  if (row.status !== 'ACTIVE') return said('The customer took this address back: there is nothing to check.', 'Il cliente ha ritirato questo indirizzo: non c’è niente da controllare.')
  return null
}

/** Why a refusal's reason is not good (the customer reads it), or null. */
export function refuseReasonProblem(reason: string): string | null {
  const text = reason.trim()
  if (text.length < REFUSE_REASON_LIMITS.min) return said('Say why the address is not accepted: the customer reads it.', 'Scrivi perché l’indirizzo non va bene: il cliente lo legge.')
  if (text.length > REFUSE_REASON_LIMITS.max) return said(`At most ${REFUSE_REASON_LIMITS.max} characters.`, `Al massimo ${REFUSE_REASON_LIMITS.max} caratteri.`)
  return null
}

/** The longest address in short (a notification's record label: Notification.recordLabel). */
export const ADDRESS_SHORT_MAX = 120

/**
 * The address in short, as the customer's news names it (B-W2b-F15): its name, the street and the place, e.g. "Seed
 * warehouse two, Via Esempio 12, 40100 Bologna"; at most ADDRESS_SHORT_MAX characters.
 */
export function addressInShort(fields: { readonly name: string | null; readonly line1: string; readonly postalCode: string; readonly city: string }): string {
  const parts = [fields.name, fields.line1, [fields.postalCode, fields.city].filter((part) => part.trim() !== '').join(' ')].map((part) => (part ?? '').trim()).filter((part) => part !== '')
  const text = parts.join(', ')
  return text.length <= ADDRESS_SHORT_MAX ? text : `${text.slice(0, ADDRESS_SHORT_MAX - 1).trimEnd()}…`
}

/** The check as the portal shows it on an address, or null for an address of the office's own. */
export function approvalView(row: { readonly approvalStatus: string | null; readonly refuseReason: string | null }): { status: AddressApproval; words: ApprovalWords; refuseReason: string | null } | null {
  if (!isApproval(row.approvalStatus)) return null
  return { status: row.approvalStatus, words: ADDRESS_APPROVAL_WORDS[row.approvalStatus], refuseReason: row.approvalStatus === 'REFUSED' ? row.refuseReason : null }
}

// ---- the yes to an address names what was read -------------------------------------------------------------------------------------

/** An address that waits, as a window shows it before the yes: its words in full, and the version they are of. */
export interface AddressShown extends AddressRead {
  readonly words: string
}
/** An address the person read before the press. */
export interface AddressRead {
  readonly id: string
  readonly version: number
}

/** The address in full, in one line: every word a delivery uses, also who opens and what the driver has to know. */
export function addressInFull(fields: {
  readonly name: string | null
  readonly line1: string
  readonly line2: string | null
  readonly postalCode: string
  readonly city: string
  readonly province: string | null
  readonly country: string
  readonly contactName: string | null
  readonly phone: string | null
  readonly deliveryNotes: string | null
}): string {
  const place = [fields.postalCode, fields.city, fields.province].map((part) => (part ?? '').trim()).filter((part) => part !== '').join(' ')
  const parts = [fields.name, fields.line1, fields.line2, place, fields.country, fields.contactName, fields.phone, fields.deliveryNotes]
  return parts.map((part) => (part ?? '').trim()).filter((part) => part !== '').join(', ')
}

/** Those that wait and were not read as they are now: never shown to this person, or changed since. Their yes is not given yet. */
export const addressesUnread = (waiting: readonly AddressShown[], read: readonly AddressRead[] | null | undefined): AddressShown[] =>
  waiting.filter((address) => !(read ?? []).some((seen) => seen.id === address.id && seen.version === address.version))

/** A refusal's `path` for an address nobody read: `address/<id>/<version>`, its message the address in full. */
export const ADDRESS_ISSUE = 'address/'
export const addressIssue = (address: AddressShown): { path: string; message: string } => ({ path: `${ADDRESS_ISSUE}${address.id}/${address.version}`, message: address.words })

/** The address a refusal asks to read, or null: another issue. */
export function addressOfIssue(issue: { readonly path: string; readonly message?: string | undefined }): AddressShown | null {
  if (!issue.path.startsWith(ADDRESS_ISSUE)) return null
  const [id, version] = issue.path.slice(ADDRESS_ISSUE.length).split('/')
  const read = Number(version)
  return id && Number.isInteger(read) && read > 0 && issue.message ? { id, version: read, words: issue.message } : null
}

/** What a window shows after a refusal: what it showed, and each address the refusal named; of two readings of one address the newer. */
export function addressesNow(shown: readonly AddressShown[], named: readonly AddressShown[]): AddressShown[] {
  const out = new Map(shown.map((address) => [address.id, address]))
  for (const address of named) if ((out.get(address.id)?.version ?? 0) < address.version) out.set(address.id, address)
  return [...out.values()]
}
