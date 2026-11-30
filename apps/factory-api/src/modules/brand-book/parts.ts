import type { FastifyInstance, FastifyRequest } from 'fastify'
import { BOOK_WORDS, CHANGE_KEYS, addressLineOf, changedKey, textOrNull, type ChangeKey } from '@nexus/factory-domain/brand-book/rules'
import { NotFoundError } from '@nexus/factory-domain/core/errors'
import { isUuid, newId } from '@nexus/factory-domain/core/ids'
import { assertChangeable, bookWrite, customerOf, openBook, type BookTx } from './access'
import { customerAnswer } from './customers'

/**
 * A customer's People & addresses (owr-s3-1, step 1; prototype rec.js ccBody "People", "Addresses", "Other links"; crm.js ccAdd,
 * ccSet): contacts (name, role, phone, e-mail), addresses (label, street, postcode, city, country; exactly ONE "Delivery") and
 * other links (a label and an address, opened in the brand's own browser — nothing is sent). Each typed cell saves itself, each
 * with its line in the brand's own history ("Contact · phone"). Every answer is the customer as its page reads it.
 *
 *   POST/PATCH/DELETE /portal/brand-customers/:customerId/contacts[/:contactId]
 *   POST/PATCH/DELETE /portal/brand-customers/:customerId/addresses[/:addressId]   the first address is the delivery address by
 *                                                                                   itself; `isDelivery: true` moves the mark; the
 *                                                                                   delivery address removed: the next one takes it
 *   POST/PATCH/DELETE /portal/brand-customers/:customerId/links[/:linkId]
 */

type PartKind = 'contact' | 'address' | 'link'
/** A body's typed cells (strings; '' or null empties a cell) beside its other keys (version, isDelivery). */
type Cells = { readonly [field: string]: unknown }

const FIELDS: Readonly<Record<PartKind, readonly string[]>> = Object.freeze({
  contact: ['name', 'role', 'phone', 'email'],
  address: ['label', 'lines', 'postcode', 'city', 'country'],
  link: ['label', 'url'],
})
const MODEL = { contact: 'BrandCustomerContact', address: 'BrandCustomerAddress', link: 'BrandCustomerLink' } as const
const KEYS: Readonly<Record<PartKind, { readonly added: ChangeKey; readonly changed: ChangeKey; readonly removed: ChangeKey }>> = Object.freeze({
  contact: { added: CHANGE_KEYS.contactAdded, changed: CHANGE_KEYS.contactChanged, removed: CHANGE_KEYS.contactRemoved },
  address: { added: CHANGE_KEYS.addressAdded, changed: CHANGE_KEYS.addressChanged, removed: CHANGE_KEYS.addressRemoved },
  link: { added: CHANGE_KEYS.linkAdded, changed: CHANGE_KEYS.linkChanged, removed: CHANGE_KEYS.linkRemoved },
})

type PartRow = { id: string; version: number; seq: number } & Record<string, unknown>

interface PartDelegate {
  findMany(args: { where: { customerId: string }; select: Record<string, true> }): Promise<PartRow[]>
  create(args: { data: Record<string, unknown>; select: { id: true } }): Promise<{ id: string }>
  deleteMany(args: { where: { id: string; version: number } }): Promise<{ count: number }>
}

const delegateOf = (book: BookTx, kind: PartKind): PartDelegate => {
  const name = MODEL[kind]
  return (book.tx as unknown as Record<string, PartDelegate>)[name.charAt(0).toLowerCase() + name.slice(1)]!
}

const selectOf = (kind: PartKind): Record<string, true> => Object.fromEntries([...FIELDS[kind], 'id', 'version', 'seq', ...(kind === 'address' ? ['isDelivery'] : [])].map((field) => [field, true]))

/** The typed cells of a body: trimmed, '' as null, only the fields of the part. */
const cellsOf = (kind: PartKind, body: Cells): Record<string, string | null> =>
  Object.fromEntries(FIELDS[kind].filter((field) => body[field] !== undefined).map((field) => [field, textOrNull(typeof body[field] === 'string' ? (body[field] as string) : null)]))

/** What a part reads as in a history line (an address as one line). */
const shownOf = (kind: PartKind, row: Record<string, unknown>): string | null => {
  if (kind === 'address') return addressLineOf(row as { lines: string | null; postcode: string | null; city: string | null; country: string | null }) || (row.label as string | null) || null
  return FIELDS[kind].map((field) => row[field]).filter((value): value is string => typeof value === 'string' && value !== '').join(' · ') || null
}

async function partsOf(book: BookTx, kind: PartKind, customerId: string): Promise<PartRow[]> {
  return delegateOf(book, kind).findMany({ where: { customerId }, select: selectOf(kind) })
}

/** Takes the Delivery mark from every other address of the customer (the partial unique allows ONE). */
async function clearDelivery(book: BookTx, customerId: string, except: string | null): Promise<void> {
  const others = await book.tx.brandCustomerAddress.findMany({ where: { customerId, isDelivery: true }, select: { id: true, version: true } })
  for (const other of others) if (other.id !== except) await book.bump('BrandCustomerAddress', other.id, other.version, { isDelivery: false })
}

/** POST …/<parts>: a new contact, address or link (crm.js ccAdd), maybe with its first cells. */
export async function addPart(app: FastifyInstance, request: FastifyRequest, kind: PartKind, customerId: string, body: Cells & { readonly isDelivery?: true | undefined }) {
  const reader = await openBook(app, request)
  return bookWrite(reader, async (book) => {
    const customer = await customerOf(reader, book.tx, customerId)
    assertChangeable(reader, customer)
    const existing = await partsOf(book, kind, customerId)
    const cells = cellsOf(kind, body)
    const data: Record<string, unknown> = { id: newId(), partyId: reader.partyId, customerId, seq: existing.reduce((max, row) => Math.max(max, row.seq + 1), 0), ...cells }
    if (kind === 'address') {
      // The first address is the delivery address (crm.js ccAdd); a new one marked Delivery takes the mark.
      const delivery = existing.length === 0 || body.isDelivery === true
      if (delivery) await clearDelivery(book, customerId, null)
      data.isDelivery = delivery
    }
    await delegateOf(book, kind).create({ data, select: { id: true } })
    await book.change({ customerId, what: KEYS[kind].added, before: null, after: shownOf(kind, cells) })
    if (kind === 'address' && data.isDelivery === true && existing.length > 0) await book.change({ customerId, what: CHANGE_KEYS.delivery, before: null, after: shownOf(kind, cells) })
    return customerAnswer(reader, book.tx, customerId)
  })
}

/** PATCH …/<parts>/:partId: typed cells of one contact, address or link; `isDelivery: true` moves the Delivery mark here. */
export async function patchPart(app: FastifyInstance, request: FastifyRequest, kind: PartKind, customerId: string, partId: string, body: Cells & { readonly version: number; readonly isDelivery?: true | undefined }) {
  const reader = await openBook(app, request)
  return bookWrite(reader, async (book) => {
    const customer = await customerOf(reader, book.tx, customerId)
    assertChangeable(reader, customer)
    const part = isUuid(partId) ? (await partsOf(book, kind, customerId)).find((row) => row.id === partId) : undefined
    if (!part) throw new NotFoundError(reader.say(BOOK_WORDS.partNotFound))
    const cells = cellsOf(kind, body)
    const changed = Object.keys(cells).filter((field) => cells[field] !== ((part[field] as string | null | undefined) ?? null))
    const moveDelivery = kind === 'address' && body.isDelivery === true && part.isDelivery !== true
    if (changed.length === 0 && !moveDelivery) return customerAnswer(reader, book.tx, customerId)
    if (moveDelivery) await clearDelivery(book, customerId, part.id)
    const data: Record<string, unknown> = Object.fromEntries(changed.map((field) => [field, cells[field]]))
    if (moveDelivery) data.isDelivery = true
    await book.bump(MODEL[kind], part.id, body.version, data)
    for (const field of changed) await book.change({ customerId, what: changedKey(KEYS[kind].changed, field), before: (part[field] as string | null | undefined) ?? null, after: cells[field] ?? null })
    if (moveDelivery) await book.change({ customerId, what: CHANGE_KEYS.delivery, before: null, after: shownOf(kind, { ...part, ...cells }) })
    return customerAnswer(reader, book.tx, customerId)
  })
}

/** DELETE …/<parts>/:partId?version: the row goes; the delivery address removed hands the mark to the next address. */
export async function removePart(app: FastifyInstance, request: FastifyRequest, kind: PartKind, customerId: string, partId: string, version: number) {
  const reader = await openBook(app, request)
  return bookWrite(reader, async (book) => {
    const customer = await customerOf(reader, book.tx, customerId)
    assertChangeable(reader, customer)
    const rows = await partsOf(book, kind, customerId)
    const part = isUuid(partId) ? rows.find((row) => row.id === partId) : undefined
    if (!part) throw new NotFoundError(reader.say(BOOK_WORDS.partNotFound))
    const { count } = await delegateOf(book, kind).deleteMany({ where: { id: part.id, version } })
    if (count !== 1) await book.bump(MODEL[kind], part.id, version, {}) // 409 with the version now
    await book.change({ customerId, what: KEYS[kind].removed, before: shownOf(kind, part), after: null })
    if (kind === 'address' && part.isDelivery === true) {
      const next = rows.filter((row) => row.id !== part.id).sort((a, b) => a.seq - b.seq)[0]
      if (next) {
        await book.bump('BrandCustomerAddress', next.id, next.version, { isDelivery: true })
        await book.change({ customerId, what: CHANGE_KEYS.delivery, before: null, after: shownOf(kind, next) })
      }
    }
    return customerAnswer(reader, book.tx, customerId)
  })
}
