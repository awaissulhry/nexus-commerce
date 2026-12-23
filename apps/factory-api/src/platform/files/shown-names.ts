import type { FastifyInstance, FastifyRequest } from 'fastify'
import type { FactoryClient } from '@nexus/factory-db'
import { kindFits } from '@nexus/factory-domain/auth/partners/kinds'
import { isUuid } from '@nexus/factory-domain/core/ids'
import { reachesEveryParty } from '@nexus/factory-domain/core/permissions'
import { dispositionOf } from '@nexus/factory-domain/files/preview/rules'
import { looksLikeFileName, makerFileName, makerNounOf, shownFileName, shownNounOf, type ShownPlace } from '@nexus/factory-domain/files/shown-name'
import { ORDERS_VIEW } from '@nexus/factory-domain/sales/orders/permissions'
import { floorFileName } from '@nexus/factory-domain/threads/chat/floor-chat'
import { designsSomewhere } from '@nexus/factory-domain/threads/designer/contact'
import { fileNameWithoutContacts } from '@nexus/factory-domain/threads/designer/no-contacts'
import type { CommandCaller, CommandTx } from '../../core/command'
import { actorOf, type RequestContext } from '../../core/context'
import { portalSessionOf } from '../auth/portal/authenticator'
import { MAX_COPY_HOPS, tenantSystemOf } from './content-wall'
import { attachmentDisposition } from './rules'

/**
 * THE one rule of what a file is called outside the office (the brand wall: a name can hold another customer, a person or a price). A file WE put there
 * reads as "Photo 1 of your order 15.jpg" (factory-domain files/shown-name), never by the name it was uploaded with. The gates, so that no door is
 * forgotten, also one that is made later:
 *
 *   every answer      installShownNames: a portal's or a link's JSON answer that names one of our files says the shown name (core/app.ts, after the money)
 *   every download    dispositionShown: what the browser saves it as (./store.ts presignDownload, for every module's download)
 *   every mail        shownNamesIn, for who gets it: a file that is attached (email-out/outbound.ts), the names in a link's mail (links/files.ts, renew.ts)
 *   the rest          a zip's paths, a search by a file's name, a name without its file's id, bytes a page sends itself: they ask `shownNamesFor` themselves
 *
 *   ours      an office person uploaded it, or sent it in the chat (the first shared message that carries it is the office's); a floor person's photo.
 *             A copy is judged by the file it was copied from.
 *   not ours  the customer's own file (its portal, its link, its mail), and a paper the app made (born AVAILABLE: an invoice, a delivery note): the
 *             customer knows the first, and the second carries a name of the app's.
 *   which     the how-manieth of its kind among our files shared outside on that record, oldest first.
 *
 * That is for a customer (the party's role CUSTOMER or BRAND). A supplier, a workshop and an adviser read the names OUR people gave: they work with them;
 * a file a CUSTOMER sent us reads there by our product's code and a number ("BX-204, drawing 2.pdf"): a maker never learns from a file whose product it is.
 *
 * In the office one reader more: the factory's designer reads every file by its own name, and no way to a person of the customer in it.
 */

type Reader = FactoryClient | CommandTx

export interface OutsideReader {
  readonly partyId: string
  /** Their language; null: the party's own. */
  readonly locale: string | null
}

const FILE = {
  id: true,
  recordType: true,
  recordId: true,
  kind: true,
  category: true,
  contentType: true,
  originalName: true,
  visibility: true,
  partyId: true,
  createdById: true,
  createdAt: true,
  availableAt: true,
  sourceFileId: true,
  seriesId: true,
} as const
interface Row {
  readonly id: string
  readonly recordType: string
  readonly recordId: string
  readonly kind: string
  readonly category: string | null
  readonly contentType: string
  readonly originalName: string
  readonly visibility: readonly string[]
  readonly partyId: string | null
  readonly createdById: string | null
  readonly createdAt: Date
  readonly availableAt: Date | null
  readonly sourceFileId: string | null
  readonly seriesId: string | null
}
export interface ShownName {
  /** The name it was uploaded with (what an answer may still carry). */
  readonly own: string
  readonly shown: string
}

/** The records a customer never puts a file on: what stands there is ours, whoever of us took it. */
const OUR_RECORDS: ReadonlySet<string> = new Set(['WorkOrder', 'WorkOrderHold', 'Bundle', 'Inspection', 'InspectionDefect', 'InspectionCheck', 'Ncr', 'NcrConcession', 'Shipment', 'Parcel', 'StyleRevision', 'Style', 'SampleRound', 'ApprovalRequest'])
const SENT_IN_CHAT: ReadonlySet<string> = new Set(['PHOTO', 'AUDIO', 'ATTACHMENT'])
const MAX_FILES = 2_000

/** Oldest first, also a file that is only now going outside: a mail and the page it leads to count the same. */
const inOrder = (files: readonly Row[]): Row[] => [...files].sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime() || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))

/** Made by the app: the row was born with its bytes (an upload is confirmed later, by its own command). */
const bornWhole = (file: Row): boolean => file.availableAt !== null && file.availableAt.getTime() === file.createdAt.getTime()

/** The shown names of those of these files that need one: for a customer ours, for a maker a customer's. `client`: the tenant's scope (it reads who uploaded a file; a portal's own role cannot). */
export async function shownNamesIn(client: Reader, fileIds: Iterable<string>, reader: OutsideReader): Promise<Map<string, ShownName>> {
  const out = new Map<string, ShownName>()
  const ids = [...new Set([...fileIds].filter((id) => isUuid(id)))]
  if (ids.length === 0) return out
  const asked = (await client.storedFile.findMany({ where: { id: { in: ids } }, select: FILE })) as Row[]
  if (asked.length === 0) return out
  const party = await client.party.findUnique({ where: { id: reader.partyId }, select: { roles: true, language: true } })
  if (!party) return out
  if (!kindFits('CUSTOMER', party.roles)) return makerNamesIn(client, asked, reader.partyId, reader.locale ?? party.language)

  // Every file of ours on those records that goes outside: which one of them it is.
  const records = [...new Map(asked.map((file) => [`${file.recordType}:${file.recordId}`, { recordType: file.recordType, recordId: file.recordId }] as const)).values()]
  const beside = (await client.storedFile.findMany({ where: { OR: records, visibility: { hasSome: ['PARTNER', 'LINK'] }, status: 'AVAILABLE' }, orderBy: [{ createdAt: 'asc' }, { id: 'asc' }], take: MAX_FILES, select: FILE })) as Row[]
  const all = new Map([...beside, ...asked].map((file) => [file.id, file] as const))
  const origins = await originsOf(client, [...all.values()])
  const senders = await sendersOf(client, records, [...all.values()])
  const oursOf = (file: Row): boolean => {
    const origin = origins.get(file.id) ?? file
    const sender = senders.get(file.id) ?? (file.seriesId ? senders.get(file.seriesId) : undefined)
    if (sender === 'CUSTOMER') return false
    if (sender === 'OFFICE' && SENT_IN_CHAT.has(file.kind)) return true
    if (origin.kind === 'FISCAL_ARCHIVE' || bornWhole(origin)) return false
    return origin.createdById !== null || origin.visibility.includes('FLOOR') || OUR_RECORDS.has(origin.recordType)
  }
  const places = await placesOf(client, records)
  const nth = new Map<string, number>()
  const counted = new Map<string, number>()
  const nounOf = (file: Row) => shownNounOf(file, file.category === 'ARTWORK' || file.category === 'PROOF' || places.get(`${file.recordType}:${file.recordId}`)?.design === true)
  for (const file of inOrder([...beside, ...asked])) {
    if (nth.has(file.id) || !oursOf(file)) continue
    // A later version has the number of its first one.
    const known = file.seriesId ? nth.get(file.seriesId) : undefined
    const key = `${file.recordType}:${file.recordId}|${nounOf(file)}`
    const next = known ?? (counted.get(key) ?? 0) + 1
    if (known === undefined) counted.set(key, next)
    nth.set(file.id, next)
  }
  for (const file of asked) {
    const number = nth.get(file.id)
    if (number === undefined) continue
    out.set(file.id, { own: file.originalName, shown: shownFileName(file, nounOf(file), number, places.get(`${file.recordType}:${file.recordId}`)?.place ?? null, reader.locale ?? party.language) })
  }
  return out
}

/** For a supplier, a workshop, an adviser: only what a customer of ours sent, by our product and which one it is. */
async function makerNamesIn(client: Reader, asked: readonly Row[], partyId: string, locale: string): Promise<Map<string, ShownName>> {
  const out = new Map<string, ShownName>()
  const records = [...new Map(asked.map((file) => [`${file.recordType}:${file.recordId}`, { recordType: file.recordType, recordId: file.recordId }] as const)).values()]
  const beside = (await client.storedFile.findMany({ where: { OR: records, partyId, visibility: { hasSome: ['PARTNER', 'LINK'] }, status: 'AVAILABLE' }, orderBy: [{ createdAt: 'asc' }, { id: 'asc' }], take: MAX_FILES, select: FILE })) as Row[]
  const all = inOrder([...new Map([...beside, ...asked].map((file) => [file.id, file] as const)).values()])
  const origins = await originsOf(client, all)
  // Whose it was first: no office person put it there, and it stood under another party — a customer's.
  const owners = [...new Set([...origins.values()].flatMap((origin) => (origin.createdById === null && origin.partyId !== null && origin.partyId !== partyId ? [origin.partyId] : [])))]
  if (owners.length === 0) return out
  const customers = new Set((await client.party.findMany({ where: { id: { in: owners } }, select: { id: true, roles: true } })).filter((owner) => kindFits('CUSTOMER', owner.roles)).map((owner) => owner.id))
  const theirs = (file: Row): boolean => {
    const origin = origins.get(file.id) ?? file
    return origin.createdById === null && origin.partyId !== null && customers.has(origin.partyId)
  }
  const products = await productsOf(client, records)
  const counted = new Map<string, number>()
  for (const file of all) {
    if (!theirs(file)) continue
    const noun = makerNounOf(file)
    const key = `${file.recordType}:${file.recordId}|${noun}`
    counted.set(key, (counted.get(key) ?? 0) + 1)
    if (asked.some((one) => one.id === file.id)) out.set(file.id, { own: file.originalName, shown: makerFileName(file, noun, counted.get(key)!, products.get(`${file.recordType}:${file.recordId}`) ?? null, locale) })
  }
  return out
}

/** Our code of the product a maker's record is about; none: the name says only what it is. */
async function productsOf(client: Reader, records: readonly { readonly recordType: string; readonly recordId: string }[]): Promise<Map<string, string>> {
  const idsOf = (type: string) => records.filter((record) => record.recordType === type).map((record) => record.recordId)
  const works = new Map<string, string>(idsOf('WorkOrder').map((id) => [`WorkOrder:${id}`, id]))
  const styles = new Map<string, string>(idsOf('Style').map((id) => [`Style:${id}`, id]))
  const jobs = idsOf('SubcontractOrder')
  if (jobs.length > 0) for (const row of await client.subcontractOrder.findMany({ where: { id: { in: jobs } }, select: { id: true, workOrderId: true } })) works.set(`SubcontractOrder:${row.id}`, row.workOrderId)
  const back = idsOf('SubcontractReceipt')
  if (back.length > 0) for (const row of await client.subcontractReceipt.findMany({ where: { id: { in: back } }, select: { id: true, workOrderId: true } })) works.set(`SubcontractReceipt:${row.id}`, row.workOrderId)
  const revisions = idsOf('StyleRevision')
  if (revisions.length > 0) for (const row of await client.styleRevision.findMany({ where: { id: { in: revisions } }, select: { id: true, styleId: true } })) styles.set(`StyleRevision:${row.id}`, row.styleId)
  if (works.size > 0) {
    const styleOf = new Map((await client.workOrder.findMany({ where: { id: { in: [...new Set(works.values())] } }, select: { id: true, styleId: true } })).map((row) => [row.id, row.styleId] as const))
    for (const [key, id] of works) if (styleOf.has(id)) styles.set(key, styleOf.get(id)!)
  }
  if (styles.size === 0) return new Map()
  const codes = new Map((await client.style.findMany({ where: { id: { in: [...new Set(styles.values())] } }, select: { id: true, code: true } })).map((row) => [row.id, row.code] as const))
  return new Map([...styles].flatMap(([key, id]) => (codes.has(id) ? [[key, codes.get(id)!] as const] : [])))
}

/** The file each one was copied from, at the end of its chain (itself: no copy). */
async function originsOf(client: Reader, files: readonly Row[]): Promise<Map<string, Row>> {
  const known = new Map(files.map((file) => [file.id, file] as const))
  let missing = [...new Set(files.flatMap((file) => (file.sourceFileId && !known.has(file.sourceFileId) ? [file.sourceFileId] : [])))]
  for (let hop = 0; hop < MAX_COPY_HOPS && missing.length > 0; hop += 1) {
    const rows = (await client.storedFile.findMany({ where: { id: { in: missing } }, select: FILE })) as Row[]
    for (const row of rows) known.set(row.id, row)
    missing = [...new Set(rows.flatMap((row) => (row.sourceFileId && !known.has(row.sourceFileId) ? [row.sourceFileId] : [])))]
  }
  return new Map(
    files.map((file) => {
      let at = file
      for (let hop = 0; hop < MAX_COPY_HOPS && at.sourceFileId && known.has(at.sourceFileId); hop += 1) at = known.get(at.sourceFileId)!
      return [file.id, at] as const
    }),
  )
}

/** Who sent a file in the chat of its record: the first shared message that carries it says it. */
async function sendersOf(client: Reader, records: readonly { readonly recordType: string; readonly recordId: string }[], files: readonly Row[]): Promise<Map<string, 'OFFICE' | 'CUSTOMER'>> {
  const out = new Map<string, 'OFFICE' | 'CUSTOMER'>()
  const ids = files.filter((file) => SENT_IN_CHAT.has(file.kind)).map((file) => file.seriesId ?? file.id)
  if (ids.length === 0) return out
  const rows = await client.message.findMany({
    where: { audience: 'PARTNER', attachmentFileIds: { hasSome: [...new Set(ids)] }, thread: { is: { OR: [...records] } } },
    select: { direction: true, authorKind: true, attachmentFileIds: true },
    orderBy: [{ at: 'asc' }, { id: 'asc' }],
    take: MAX_FILES,
  })
  for (const row of rows) for (const id of row.attachmentFileIds) if (!out.has(id)) out.set(id, row.direction === 'OUTBOUND' && row.authorKind === 'USER' ? 'OFFICE' : 'CUSTOMER')
  return out
}

interface Place {
  readonly place: ShownPlace | null
  readonly design?: boolean
}
/** The customer's own number of the records these files stand on (never the office's), and whether a record is a question about a design. */
async function placesOf(client: Reader, records: readonly { readonly recordType: string; readonly recordId: string }[]): Promise<Map<string, Place>> {
  const out = new Map<string, Place>()
  const idsOf = (type: string) => records.filter((record) => record.recordType === type).map((record) => record.recordId)
  const requests = idsOf('ApprovalRequest')
  const asks = requests.length === 0 ? [] : await client.approvalRequest.findMany({ where: { id: { in: requests } }, select: { id: true, kind: true, recordType: true, recordId: true } })
  const askedOn = (type: string) => asks.filter((ask) => ask.recordType === type).map((ask) => ask.recordId)
  const put = (type: string, id: string, place: ShownPlace) => out.set(`${type}:${id}`, { place })
  const lines = [...idsOf('SalesOrderLine'), ...askedOn('SalesOrderLine')]
  if (lines.length > 0) for (const row of await client.salesOrderLine.findMany({ where: { id: { in: lines } }, select: { id: true, seq: true, order: { select: { customerSeq: true } } } })) put('SalesOrderLine', row.id, { kind: 'ORDER', seq: row.order.customerSeq, line: row.seq })
  const orders = [...idsOf('SalesOrder'), ...askedOn('SalesOrder')]
  if (orders.length > 0) for (const row of await client.salesOrder.findMany({ where: { id: { in: orders } }, select: { id: true, customerSeq: true } })) put('SalesOrder', row.id, { kind: 'ORDER', seq: row.customerSeq })
  const changes = idsOf('OrderChangeRequest')
  if (changes.length > 0) for (const row of await client.orderChangeRequest.findMany({ where: { id: { in: changes } }, select: { id: true, order: { select: { customerSeq: true } } } })) put('OrderChangeRequest', row.id, { kind: 'ORDER', seq: row.order.customerSeq })
  const drafts = idsOf('PortalOrderRequest')
  if (drafts.length > 0) for (const row of await client.portalOrderRequest.findMany({ where: { id: { in: drafts } }, select: { id: true, customerSeq: true } })) put('PortalOrderRequest', row.id, { kind: 'ORDER', seq: row.customerSeq })
  const quotes = idsOf('Quote')
  if (quotes.length > 0) for (const row of await client.quote.findMany({ where: { id: { in: quotes } }, select: { id: true, customerSeq: true } })) put('Quote', row.id, { kind: 'QUOTE', seq: row.customerSeq })
  const versions = idsOf('QuoteVersion')
  if (versions.length > 0) for (const row of await client.quoteVersion.findMany({ where: { id: { in: versions } }, select: { id: true, quote: { select: { customerSeq: true } } } })) put('QuoteVersion', row.id, { kind: 'QUOTE', seq: row.quote.customerSeq })
  const inquiries = idsOf('Inquiry')
  if (inquiries.length > 0) for (const row of await client.inquiry.findMany({ where: { id: { in: inquiries } }, select: { id: true, customerSeq: true } })) put('Inquiry', row.id, { kind: 'REQUEST', seq: row.customerSeq })
  const returns = idsOf('ReturnAuthorisation')
  if (returns.length > 0) for (const row of await client.returnAuthorisation.findMany({ where: { id: { in: returns } }, select: { id: true, customerSeq: true } })) put('ReturnAuthorisation', row.id, { kind: 'RETURN', seq: row.customerSeq })
  const complaints = idsOf('Complaint')
  if (complaints.length > 0) for (const row of await client.complaint.findMany({ where: { id: { in: complaints } }, select: { id: true, customerSeq: true } })) put('Complaint', row.id, { kind: 'COMPLAINT', seq: row.customerSeq })
  for (const ask of asks) out.set(`ApprovalRequest:${ask.id}`, { place: out.get(`${ask.recordType}:${ask.recordId}`)?.place ?? null, design: ask.kind === 'PROOF' || ask.kind === 'ARTWORK' })
  return out
}

// ---- who asks -------------------------------------------------------------------------------------------------------------------------------

/** The portal's or the link's own request behind a caller (a view of it as the tenant's system included); null: nobody from outside. */
function outsideOf(caller: unknown): { readonly request: CommandCaller; readonly tenantId: string; readonly reader: OutsideReader } | null {
  for (let at = caller as object | null; at && at !== Object.prototype; at = Object.getPrototypeOf(at) as object | null) {
    const context = Object.hasOwn(at, 'factoryContext') ? (at as { factoryContext: RequestContext | null }).factoryContext : null
    if (context && (context.audience === 'partner' || context.audience === 'link') && context.partyId) return { request: at as CommandCaller, tenantId: context.tenantId, reader: { partyId: context.partyId, locale: localeOf(at) } }
  }
  return null
}

/** The portal person's language; null (a link, a call without a session): the party's own. */
function localeOf(request: object): string | null {
  try {
    return portalSessionOf(request as FastifyRequest).person.locale
  } catch {
    return null
  }
}

/** The shown names of those of these files that are ours, for who asks from outside; none for the office, the floor and the system. */
export async function shownNamesFor(caller: unknown, fileIds: Iterable<string>): Promise<Map<string, ShownName>> {
  const outside = outsideOf(caller)
  const system = outside ? tenantSystemOf(outside.request, outside.tenantId) : null
  const ids = [...fileIds]
  if (!outside || !system || ids.length === 0) return new Map()
  return system.withClient((client) => shownNamesIn(client, ids, outside.reader))
}

// ---- every answer --------------------------------------------------------------------------------------------------------------------------

const isPlain = (value: unknown): value is Record<string, unknown> => value !== null && typeof value === 'object' && [Object.prototype, null].includes(Object.getPrototypeOf(value) as never)
const isIdKey = (key: string): boolean => key === 'id' || /fileId$/i.test(key)
const idsIn = (value: Record<string, unknown>): string[] => Object.entries(value).flatMap(([key, one]) => (isIdKey(key) && typeof one === 'string' && isUuid(one) ? [one] : []))

/** The ids that stand beside a text that reads like a file's name (in the same object, else in the one around it). */
function namedFileIds(payload: unknown): Set<string> {
  const ids = new Set<string>()
  const walk = (value: unknown, around: readonly string[]): void => {
    if (Array.isArray(value)) return value.forEach((one) => walk(one, around))
    if (!isPlain(value)) return
    const own = idsIn(value)
    if (Object.entries(value).some(([key, one]) => typeof one === 'string' && one !== '' && (key === 'originalName' || key === 'fileName' || looksLikeFileName(one)))) for (const id of own.length > 0 ? own : around) ids.add(id)
    for (const one of Object.values(value)) walk(one, own.length > 0 ? own : around)
  }
  walk(payload, [])
  return ids
}

/** What is no text for a reader: an address (one letter less and its signature is wrong) and the app's own codes. */
const NOT_WORDS = /(?:url|href)$|^(?:contentType|mediaType|kind|type|recordType|status|state|code|key|storageKey)$/i
const isAddress = (text: string): boolean => /^(?:[a-z][a-z0-9+.-]*:)?\/\/\S*$/i.test(text) || /^\/\S*$/.test(text) || text.startsWith('data:')
/**
 * The keys a file's own name stands under. For who builds the next page: an object that has the id of ANOTHER record and the name of our file under one
 * of these counts as a file of theirs, and its name stays: put the file's own id beside its name (`fileId`).
 */
const NAME_KEY = /^(?:originalName|fileName|name)$/
/** A name found inside a longer text: one word without an ending ("scan") is a word like any other there. */
const isFindable = (name: string): boolean => name.length >= 4 && (looksLikeFileName(name) || /\s/.test(name))
/** A long name as a line of the chat keeps it: one line, its end cut off (threads/quiet-lines quietText). */
const isCutOf = (text: string, name: string): boolean => text.length >= 40 && text.endsWith('…') && name.replace(/\s+/g, ' ').trim().startsWith(text.slice(0, -1))
const literal = (text: string): string => text.replace(/[\\^$.*+?()[\]{}|/]/g, '\\$&')
/** An address in a sentence (passed over whole), or a whole name: "1.jpg" is no part of "IMG_2021.jpg", of "front-1.jpg" or of "1.jpg2". */
const wholeNames = (names: readonly string[]): RegExp => new RegExp(`(?<![a-z0-9+.\\-])[a-z][a-z0-9+.\\-]*://\\S+|(?<![\\p{L}\\p{N}_.\\-])(?:${[...new Set(names)].sort((a, b) => b.length - a.length).map(literal).join('|')})(?![\\p{L}\\p{N}_\\-])`, 'gu')

/**
 * The answer with the shown names in it: beside its own file, and wherever else that name stands (a title made of it, the words of a message).
 *
 *   once        every text is read once, from its start: what was put in is never looked at again
 *   whole       only a whole name; the longest that starts there
 *   not ours    a name that stands beside another file (the customer's own), and a name already shown, are passed over whole
 *   never       in an address, a type, a kind or a state
 */
export function withShownNames(payload: unknown, names: ReadonlyMap<string, ShownName>): unknown {
  const ours = [...names.values()].filter((name) => name.own !== name.shown)
  if (ours.length === 0) return payload
  const shownOf = new Map<string, string>()
  for (const name of ours) if (!shownOf.has(name.own)) shownOf.set(name.own, name.shown)
  const kept = new Set(ours.map((name) => name.shown))
  const others = (value: unknown): void => {
    if (Array.isArray(value)) return value.forEach(others)
    if (!isPlain(value)) return
    const ids = idsIn(value)
    if (ids.length > 0 && !ids.some((id) => names.has(id))) for (const [key, one] of Object.entries(value)) if (NAME_KEY.test(key) && typeof one === 'string' && looksLikeFileName(one) && !shownOf.has(one)) kept.add(one)
    for (const one of Object.values(value)) others(one)
  }
  others(payload)
  const found = wholeNames([...[...shownOf.keys()].filter(isFindable), ...kept])

  const said = (text: string, beside: readonly ShownName[]): string => {
    const own = beside.find((name) => name.own === text || isCutOf(text, name.own))
    if (own) return own.shown
    return text.replace(found, (name) => (kept.has(name) ? name : (beside.find((one) => one.own === name)?.shown ?? shownOf.get(name) ?? name)))
  }
  const walk = (value: unknown, around: readonly ShownName[]): unknown => {
    if (typeof value === 'string') return value === '' || isAddress(value) ? value : said(value, around)
    if (Array.isArray(value)) return value.map((one) => walk(one, around))
    if (!isPlain(value)) return value
    const ids = idsIn(value)
    const own = ids.flatMap((id) => (names.has(id) ? [names.get(id)!] : []))
    const beside = own.length > 0 ? own : around
    // A file of theirs with the same name as one of ours keeps it.
    const theirs = ids.length > 0 && own.length === 0
    return Object.fromEntries(Object.entries(value).map(([key, one]) => [key, typeof one === 'string' && (isIdKey(key) || NOT_WORDS.test(key) || (theirs && NAME_KEY.test(key) && looksLikeFileName(one) && shownOf.has(one))) ? one : walk(one, beside)]))
  }
  return walk(payload, [])
}

/** Whether the factory's designer asks (the grants alone say it: no read). Who reads every customer's orders is none, whatever else they hold. */
function designerAsks(caller: unknown): boolean {
  const context = (caller as { readonly factoryContext?: RequestContext | null } | null)?.factoryContext
  return context?.audience === 'office' && designsSomewhere(actorOf(context)) && !reachesEveryParty(actorOf(context), ORDERS_VIEW)
}

/** An answer for the factory's designer: the names of files in it hold no way to a person. */
export function withDesignerNames(payload: unknown): unknown {
  if (Array.isArray(payload)) return payload.map(withDesignerNames)
  if (!isPlain(payload)) return payload
  return Object.fromEntries(Object.entries(payload).map(([key, one]) => [key, typeof one !== 'string' ? withDesignerNames(one) : NAME_KEY.test(key) && (key !== 'name' || looksLikeFileName(one)) ? fileNameWithoutContacts(one) : one]))
}

export function installShownNames(app: FastifyInstance): void {
  app.addHook('preSerialization', async (request, _reply, payload) => {
    if (payload === null || typeof payload !== 'object') return payload
    if (designerAsks(request)) return withDesignerNames(payload)
    if (!outsideOf(request)) return payload
    const ids = namedFileIds(payload)
    return ids.size === 0 ? payload : withShownNames(payload, await shownNamesFor(request, ids))
  })
}

// ---- every download -----------------------------------------------------------------------------------------------------------------------

/**
 * What the browser saves a file as, for who asks from outside and for the factory's designer. A picture drawn in the page needs no name of its own: it gets the plain word of its type.
 * Everything else is found by where it lies in the store.
 */
export async function dispositionShown(caller: unknown, target: { readonly key: string; readonly contentType: string; readonly disposition: string }): Promise<string> {
  const inline = target.disposition.startsWith('inline')
  if (designerAsks(caller)) {
    const file = await (caller as CommandCaller).withClient((client) => client.storedFile.findFirst({ where: { OR: [{ storageKey: target.key }, { thumbnailKey: target.key }] }, select: { originalName: true } }))
    const read = file ? fileNameWithoutContacts(file.originalName) : null
    return file === null || read === null || read === file.originalName ? target.disposition : inline ? dispositionOf('inline', read) : attachmentDisposition(read)
  }
  const outside = outsideOf(caller)
  const system = outside ? tenantSystemOf(outside.request, outside.tenantId) : null
  if (!outside || !system) return target.disposition
  if (inline && /^image\//i.test(target.contentType)) return dispositionOf('inline', floorFileName(target.contentType))
  const name = await system.withClient(async (client) => {
    const file = await client.storedFile.findFirst({ where: { OR: [{ storageKey: target.key }, { thumbnailKey: target.key }] }, select: { id: true } })
    return file ? ((await shownNamesIn(client, [file.id], outside.reader)).get(file.id)?.shown ?? null) : null
  })
  if (name === null) return target.disposition
  return inline ? dispositionOf('inline', name) : attachmentDisposition(name)
}
