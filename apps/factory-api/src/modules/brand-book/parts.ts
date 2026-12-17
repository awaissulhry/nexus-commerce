import type { FastifyInstance, FastifyRequest } from 'fastify'
import { BOOK_WORDS, CHANGE_KEYS, addressLineOf, cellKey, textOrNull, type ChangeKey } from '@nexus/factory-domain/brand-book/rules'
import { NotFoundError } from '@nexus/factory-domain/core/errors'
import { isUuid, newId } from '@nexus/factory-domain/core/ids'
import { assertChangeable, assertSeesEndCustomers, bookWrite, customerOf, openBook, type BookTx } from './access'
import { customerAnswer } from './customers'

/**
 * A customer's People & addresses (owr-s3-1, step 1; plan/S3-book-contract.md § 4; prototype rec.js ccBody "People", "Addresses",
 * "Other links"; crm.js ccAdd, ccSet): contacts (name, role, phone, e-mail), addresses (label, street, postcode, city, country; exactly
 * ONE "Delivery") and other links (a label and an address, opened in the brand's own browser — nothing is sent). Each typed cell saves
 * itself, each with its line in the brand's own history ("Contact · phone" = `contact.phone`). Every answer is `{ customer }`.
 *
 *   POST  /portal/brand-book/customers/:id/contacts      a new contact at the end (maybe with its first cells)
 *   PATCH /portal/brand-book/contacts/:contactId         its typed cells ('' or null empties one)
 *   DELETE /portal/brand-book/contacts/:contactId?version
 *   POST  /portal/brand-book/customers/:id/addresses     the first is "Main" and the delivery address; another is "Delivery"
 *   PATCH /portal/brand-book/addresses/:addressId        its cells; `isDelivery: true` moves the ONE delivery mark here
 *   DELETE /portal/brand-book/addresses/:addressId?version   the delivery address removed: the next one takes the mark
 *   POST  /portal/brand-book/customers/:id/links · PATCH /portal/brand-book/links/:linkId · DELETE …/links/:linkId?version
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
const KEYS: Readonly<Record<PartKind, { readonly added: ChangeKey; readonly removed: ChangeKey }>> = Object.freeze({
  contact: { added: CHANGE_KEYS.contactAdded, removed: CHANGE_KEYS.contactRemoved },
  address: { added: CHANGE_KEYS.addressAdded, removed: CHANGE_KEYS.addressRemoved },
  link: { added: CHANGE_KEYS.linkAdded, removed: CHANGE_KEYS.linkRemoved },
})
/** The labels a new address takes (crm.js ccAdd): the first "Main", the others "Delivery" (the brand's words; it may type another). */
const ADDRESS_LABELS = Object.freeze({ first: 'Main', other: 'Delivery' })

type PartRow = { id: string; version: number; seq: number; customerId: string } & Record<string, unknown>

interface PartDelegate {
  findMany(args: { where: { customerId: string }; select: Record<string, true> }): Promise<PartRow[]>
  findUnique(args: { where: { id: string }; select: Record<string, true> }): Promise<PartRow | null>
  create(args: { data: Record<string, unknown>; select: { id: true } }): Promise<{ id: string }>
  deleteMany(args: { where: { id: string; version: number } }): Promise<{ count: number }>
}

const delegateOf = (book: BookTx, kind: PartKind): PartDelegate => {
  const name = MODEL[kind]
  return (book.tx as unknown as Record<string, PartDelegate>)[name.charAt(0).toLowerCase() + name.slice(1)]!
}

const selectOf = (kind: PartKind): Record<string, true> => Object.fromEntries([...FIELDS[kind], 'id', 'version', 'seq', 'customerId', ...(kind === 'address' ? ['isDelivery'] : [])].map((field) => [field, true]))

/** The typed cells of a body: trimmed, '' as null, only the fields of the part. */
const cellsOf = (kind: PartKind, body: Cells): Record<string, string | null> =>
  Object.fromEntries(FIELDS[kind].filter((field) => body[field] !== undefined).map((field) => [field, textOrNull(typeof body[field] === 'string' ? (body[field] as string) : null)]))

/** What a part reads as in a history line (an address as one line). */
const shownOf = (kind: PartKind, row: Record<string, unknown>): string | null => {
  if (kind === 'address') return addressLineOf(row as { lines: string | null; postcode: string | null; city: string | null; country: string | null }) || (row.label as string | null) || null
  return FIELDS[kind].map((field) => row[field]).filter((value): value is string => typeof value === 'string' && value !== '').join(' · ') || null
}

/** One part of a customer of the brand (the partner scope: another brand's, or an unknown id, is not found), with its customer. */
async function partOf(book: BookTx, kind: PartKind, partId: string): Promise<PartRow> {
  const part = isUuid(partId) ? await delegateOf(book, kind).findUnique({ where: { id: partId }, select: selectOf(kind) }) : null
  if (!part) throw new NotFoundError(book.reader.say(BOOK_WORDS.partNotFound))
  return part
}

/** Takes the Delivery mark from every other address of the customer (the partial unique allows ONE). */
async function clearDelivery(book: BookTx, customerId: string, except: string | null): Promise<void> {
  const others = await book.tx.brandCustomerAddress.findMany({ where: { customerId, isDelivery: true }, select: { id: true, version: true } })
  for (const other of others) if (other.id !== except) await book.bump('BrandCustomerAddress', other.id, other.version, { isDelivery: false })
}

/** POST /portal/brand-book/customers/:id/<parts>: a new contact, address or link at the end (crm.js ccAdd), maybe with its first cells. */
export async function addPart(app: FastifyInstance, request: FastifyRequest, kind: PartKind, customerId: string, body: Cells & { readonly isDelivery?: true | undefined }) {
  const reader = await openBook(app, request)
  if (kind !== 'link') assertSeesEndCustomers(reader) // N22
  return bookWrite(reader, async (book) => {
    const customer = await customerOf(reader, book.tx, customerId)
    assertChangeable(reader, customer)
    const existing = await delegateOf(book, kind).findMany({ where: { customerId: customer.id }, select: selectOf(kind) })
    const cells = cellsOf(kind, body)
    const data: Record<string, unknown> = { id: newId(), partyId: reader.partyId, customerId: customer.id, seq: existing.reduce((max, row) => Math.max(max, row.seq + 1), 0), ...cells }
    if (kind === 'address') {
      // The first address is "Main" and the delivery address (crm.js ccAdd); a new one marked Delivery takes the mark.
      const delivery = existing.length === 0 || body.isDelivery === true
      if (delivery) await clearDelivery(book, customer.id, null)
      data.isDelivery = delivery
      if (cells.label === undefined || cells.label === null) data.label = existing.length === 0 ? ADDRESS_LABELS.first : ADDRESS_LABELS.other
    }
    await delegateOf(book, kind).create({ data, select: { id: true } })
    await book.change({ customerId: customer.id, what: KEYS[kind].added, before: null, after: shownOf(kind, cells) })
    if (kind === 'address' && data.isDelivery === true && existing.length > 0) await book.change({ customerId: customer.id, what: CHANGE_KEYS.delivery, before: null, after: shownOf(kind, cells) })
    return customerAnswer(reader, book.tx, customer.id)
  })
}

/** PATCH /portal/brand-book/<parts>/:partId: typed cells of one contact, address or link; `isDelivery: true` moves the mark here. */
export async function patchPart(app: FastifyInstance, request: FastifyRequest, kind: PartKind, partId: string, body: Cells & { readonly version: number; readonly isDelivery?: true | undefined }) {
  const reader = await openBook(app, request)
  if (kind !== 'link') assertSeesEndCustomers(reader) // N22
  return bookWrite(reader, async (book) => {
    const part = await partOf(book, kind, partId)
    const customer = await customerOf(reader, book.tx, part.customerId)
    assertChangeable(reader, customer)
    const cells = cellsOf(kind, body)
    const changed = Object.keys(cells).filter((field) => cells[field] !== ((part[field] as string | null | undefined) ?? null))
    const moveDelivery = kind === 'address' && body.isDelivery === true && part.isDelivery !== true
    if (changed.length === 0 && !moveDelivery) return customerAnswer(reader, book.tx, customer.id)
    if (moveDelivery) await clearDelivery(book, customer.id, part.id)
    const data: Record<string, unknown> = Object.fromEntries(changed.map((field) => [field, cells[field]]))
    if (moveDelivery) data.isDelivery = true
    await book.bump(MODEL[kind], part.id, body.version, data)
    for (const field of changed) await book.change({ customerId: customer.id, what: cellKey(kind, field), before: (part[field] as string | null | undefined) ?? null, after: cells[field] ?? null })
    if (moveDelivery) await book.change({ customerId: customer.id, what: CHANGE_KEYS.delivery, before: null, after: shownOf(kind, { ...part, ...cells }) })
    return customerAnswer(reader, book.tx, customer.id)
  })
}

/** DELETE /portal/brand-book/<parts>/:partId?version: the row goes; the delivery address removed hands the mark to the next one. */
export async function removePart(app: FastifyInstance, request: FastifyRequest, kind: PartKind, partId: string, version: number) {
  const reader = await openBook(app, request)
  if (kind !== 'link') assertSeesEndCustomers(reader) // N22
  return bookWrite(reader, async (book) => {
    const part = await partOf(book, kind, partId)
    const customer = await customerOf(reader, book.tx, part.customerId)
    assertChangeable(reader, customer)
    const { count } = await delegateOf(book, kind).deleteMany({ where: { id: part.id, version } })
    if (count !== 1) await book.bump(MODEL[kind], part.id, version, {}) // 409 with the version now
    await book.change({ customerId: customer.id, what: KEYS[kind].removed, before: shownOf(kind, part), after: null })
    if (kind === 'address' && part.isDelivery === true) {
      const rest = await delegateOf(book, kind).findMany({ where: { customerId: customer.id }, select: selectOf(kind) })
      const next = rest.sort((a, b) => a.seq - b.seq)[0]
      if (next) {
        await book.bump('BrandCustomerAddress', next.id, next.version, { isDelivery: true })
        await book.change({ customerId: customer.id, what: CHANGE_KEYS.delivery, before: null, after: shownOf(kind, next) })
      }
    }
    return customerAnswer(reader, book.tx, customer.id)
  })
}
