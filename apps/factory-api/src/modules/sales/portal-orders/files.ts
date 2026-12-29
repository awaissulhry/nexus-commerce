import { z } from 'zod'
import type { FastifyInstance, FastifyRequest } from 'fastify'
import { defineContract, id, input, instant, output } from '@nexus/factory-domain/core/contracts'
import { notMoney } from '@nexus/factory-domain/money/marked'
import { toUtcIso } from '@nexus/factory-domain/core/time'
import { customerNumberOf, customerRefOf } from '@nexus/factory-domain/sales/customer-numbers'
import { KIND_RULES, type PortalDocumentKind } from '@nexus/factory-domain/sales/portal-documents/library'
import { shownNamesFor } from '../../../platform/files/shown-names'
import { filesOfWaitingMails, unsentPortalFiles } from '../../../platform/threads/chat/unsent-files'
import { contentWalledFor } from '../../../platform/files/content-wall'
import { ORDER_FILE_GROUP_WORDS } from '../orders/order-files'
import { readLibrary, visibleEntries, type LibraryEntry } from '../portal-documents/library'
import { partnerOrder, portalReader } from './access'
import { approvedDesignsOf } from './approved-designs'
// owb-po-lms1 (LOOK MATCH, the Files tab): what the factory asks of the customer on the order, and what the person may do.
import { PORTAL_APPROVALS_VIEW } from '@nexus/factory-domain/approvals-out/permissions'
import { PORTAL_UPLOAD } from '@nexus/factory-domain/auth/partners/permissions'
import { can } from '@nexus/factory-domain/core/permissions'
import { businessDate } from '@nexus/factory-domain/core/time'
import { lateDaysOf } from '@nexus/factory-domain/files/asks'
import { taskWords } from '@nexus/factory-domain/portal/tasks/kinds'
import { partnerLabelsOf } from '../../../platform/portal/tasks/partner-label'
// owr-s2-2 P10: the customer's own asks to the factory (its partner read), in the ONE portal face of an ask.
import { askWordsOf } from '../customer-file-asks/contract'
import { portalViewsOf } from '../customer-file-asks/portal'
import { LISTED_WHERE, PORTAL_ASK_COLUMNS } from '../customer-file-asks/views'
// s3-files (N11, N31): the sender, the acts and the remove of each file (modules/sales/file-acts).
import { NO_CHANGE, portalCanChange, portalSendersOf, removedFactsOf, THE_FACTORY, type ListedFile, type RemovedFacts } from '../file-acts/acts'
import { portalPutBackRefusal } from '../file-acts/rules'
import { companyZone } from '../../../core/zones'

/**
 * B-SA-037 (Sales page plan N9, P14, R6, R7; 13-backend B11 "Portal face"; 13 §9.9): GET /portal/sales-orders/:orderId/files — the
 * customer's face of the order's files, drawn by the same Files component as the office's (F-SA-238), in the same groups — only the
 * groups a customer may hold:
 *
 *   ORDER      Order & thread         the order's files shared with the customer (the partner's own read: row-level security by party)
 *   LINES      Lines & artwork        its lines' files shared with it, and the library's artwork of the quote line a line was made from
 *   REQUESTS   Requests               the files of its own change requests on the order shared with it
 *   SHIPMENTS  Shipments              the order's entries of the customer-documents library: its shipments' documents, DDTs
 *                                     (portal-documents/library readLibrary, by the person's own document rights)
 *   INVOICES   Invoices & credit notes  owr-s2-28 (look round 3, M-40 Files; P/files.js FILE_GROUPS 'money'): the library's FINANCE
 *                                     entries of the order — its invoices, deposit invoices, credit notes (PDF and XML) — by the
 *                                     person's own finance right (readLibrary). Was filed under SHIPMENTS ("a deposit invoice under
 *                                     Shipments"): an invoice of the order names the ORDER as what it is for, so the web's split by
 *                                     `from.type === 'Invoice'` never moved it. The read now says the group itself.
 *   RETURNS    Returns & complaints   the library's entries of its returns and complaints on the order
 *
 * The brand wall (Owner rule 2026-11-16): the order is the party's own, read in the partner scope first (another customer's order is
 * "Order not found.", the words of an unknown id); every file is one shared with this party, and its CONTENT too — a copy whose
 * source chain names another customer (platform/files/content-wall contentWalledFor, the one rule of every portal read of files;
 * the library applies the same rule) is left out, uncounted. Never a work-order, hold or NCR file (never shared); never "also on"
 * (the office's record links); never "n hidden". No office number: the order and the lines by the customer's own numbers. A file
 * opens through the portal's own file routes (the content wall again). A read: no command, no event.
 */

// owr-s2-28: + INVOICES (the design's "Invoices & credit notes", after Shipments) — the customer's own group, not one of the office read's.
export const CUSTOMER_FILE_GROUPS = ['ORDER', 'LINES', 'REQUESTS', 'SHIPMENTS', 'INVOICES', 'RETURNS'] as const
export type CustomerFileGroup = (typeof CUSTOMER_FILE_GROUPS)[number]

/** The customer's group words: the office read's for the groups both hold; Shipments alone (its invoices have their own group). */
export const CUSTOMER_FILE_GROUP_WORDS: Readonly<Record<CustomerFileGroup, { readonly it: string; readonly en: string }>> = Object.freeze({
  ORDER: ORDER_FILE_GROUP_WORDS.ORDER,
  LINES: ORDER_FILE_GROUP_WORDS.LINES,
  REQUESTS: ORDER_FILE_GROUP_WORDS.REQUESTS,
  SHIPMENTS: { it: 'Spedizioni', en: 'Shipments' },
  INVOICES: { it: 'Fatture e note di credito', en: 'Invoices & credit notes' },
  RETURNS: ORDER_FILE_GROUP_WORDS.RETURNS,
})

/** At most this many own files of one order are read (an order has far fewer). */
const FILES_MAX = 500

// s3-files: + seriesId, sha256, updatedAt (who sent it, what the person may change, when a removed file went).
const PORTAL_FILE_SELECT = { id: true, recordType: true, recordId: true, kind: true, category: true, originalName: true, contentType: true, sizeBytes: true, versionNo: true, availableAt: true, createdAt: true, seriesId: true, sha256: true, updatedAt: true } as const

export interface PortalOrderFile {
  readonly id: string
  readonly group: CustomerFileGroup
  readonly name: string
  readonly kind: string
  readonly category: string | null
  /** The library's kind of document (a DDT, an invoice …); null: a plain file of the order. */
  readonly documentKind: PortalDocumentKind | null
  /** What a file of the order is, when it is more than its name (the design they said yes to). */
  readonly said?: { readonly it: string; readonly en: string }
  readonly contentType: string
  readonly sizeBytes: number
  readonly versionNo: number
  readonly at: Date
  readonly from: { readonly type: string; readonly id: string; readonly label: string | null }
  readonly line: { readonly id: string; readonly seq: number } | null
  /**
   * owr-s2-c6 (CHAT row 11, S1's "Show in the chat"; P dl.js:80): the message of the order's chat this file came with — one the
   * customer reads (shared with it, not held); null: none (a file added outside the chat, a line's file, a library document).
   */
  readonly inThread: { readonly messageId: string } | null
}

/** s3-files (N11; contract § 4): the extra facts of one of the order's own files (not a library document). */
type OwnFileRow = ListedFile & { readonly updatedAt: Date }

/**
 * The group of a library entry: delivery documents with the shipments, finance documents (invoices, deposit invoices, credit notes)
 * in Invoices & credit notes (owr-s2-28: the design's place), the rest by what they are for.
 */
export function groupOfEntry(entry: Pick<LibraryEntry, 'group' | 'for'>): CustomerFileGroup {
  if (entry.group === 'FINANCE') return 'INVOICES'
  if (entry.group === 'DELIVERY') return 'SHIPMENTS'
  switch (entry.for?.type) {
    case 'SalesOrderLine':
    case 'QuoteLine':
    case 'Style':
      return 'LINES'
    case 'Shipment':
    case 'Ddt':
      return 'SHIPMENTS'
    case 'Invoice':
      return 'INVOICES'
    case 'ReturnAuthorisation':
    case 'ReturnLine':
    case 'Complaint':
      return 'RETURNS'
    case 'OrderChangeRequest':
      return 'REQUESTS'
    default:
      return 'ORDER'
  }
}

/**
 * s3-files (N11, N31; contract § 4): + each file's sender (`from.side` YOU-or-the-factory, `from.name`), what the person may change on it
 * (`canChange`: its own files only), and `?removed=true` — the order's REMOVED files shared with the customer instead (the same walls;
 * `status`, `removedAt`, `removedBy`: its own person by name or "The factory", `canPutBack`), no library documents.
 */
export async function portalOrderFiles(app: FastifyInstance, request: FastifyRequest, orderId: string, now: Date, query: { readonly removed?: 'true' | 'false' | undefined } = {}) {
  const removed = query.removed === 'true'
  const reader = portalReader(app, request)
  // The partner read first: another customer's order is as unknown as a wrong id.
  const order = await partnerOrder(request, reader, orderId)
  // What the customer said yes to belongs to its question; it is a file of the order too, for who reads the questions.
  const readsApprovals = can(reader.actor, PORTAL_APPROVALS_VIEW, { companyId: order.companyId, partyId: reader.session.partyId })
  const designs = removed || !readsApprovals ? [] : await reader.inTenant((client) => approvedDesignsOf(client, reader.session.partyId, order.id))
  const designOf = new Map(designs.map((design) => [design.requestId, design]))
  const own = await request.withClient(async (client) => {
    const lines = await client.salesOrderLine.findMany({ where: { orderId: order.id }, select: { id: true, seq: true }, orderBy: { seq: 'asc' } })
    const requests = await client.orderChangeRequest.findMany({ where: { orderId: order.id }, select: { id: true } })
    const files = await client.storedFile.findMany({
      where: {
        status: removed ? 'REMOVED' : 'AVAILABLE', // s3-files (N11)
        supersededAt: null,
        visibility: { has: 'PARTNER' },
        // B-OF-005 (order files tab; P2-B1): a customer person who does not see prices is not told a priced file exists (left out,
        // uncounted: the Documents tab's prices note says it once) — opening it was refused already.
        ...(reader.seesPrices ? {} : { priced: false }),
        OR: [
          { recordType: 'SalesOrder', recordId: order.id },
          ...(lines.length > 0 ? [{ recordType: 'SalesOrderLine', recordId: { in: lines.map((line) => line.id) } }] : []),
          ...(requests.length > 0 ? [{ recordType: 'OrderChangeRequest', recordId: { in: requests.map((row) => row.id) } }] : []),
          ...(designs.length > 0 ? [{ recordType: 'ApprovalRequest', recordId: { in: designs.map((design) => design.requestId) } }] : []),
        ],
      },
      select: PORTAL_FILE_SELECT,
      orderBy: [{ availableAt: 'desc' }, { createdAt: 'desc' }, { id: 'desc' }],
      take: FILES_MAX,
    })
    return { lines, files }
  })
  // The content wall: a copy whose content is another customer's is left out, uncounted (read as the tenant, for exactly these).
  const ownIds = own.files.map((file) => file.id)
  // … and what a colleague wrote and that has not gone: its files are theirs alone until then.
  const walled = own.files.length === 0 ? new Set<string>() : await reader.inTenant(async (client) => new Set([...(await contentWalledFor(client, reader.session.partyId, ownIds)), ...(await unsentPortalFiles(client, ownIds)), ...(await filesOfWaitingMails(client, ownIds))]))
  // By their shown names: the list, and the zip made of it.
  const shown = await shownNamesFor(request, own.files.map((file) => file.id))
  const lineOf = new Map(own.lines.map((line) => [line.id, line]))
  const orderLabel = customerRefOf('ORDER', order.customerSeq) ?? order.customerRef
  const byId = new Map<string, PortalOrderFile>()
  const ownRowsShown: OwnFileRow[] = [] // s3-files
  // The very same picture on the order or a line of it is listed once, where it is.
  const listed = new Set(own.files.filter((file) => file.recordType !== 'ApprovalRequest' && !walled.has(file.id)).map((file) => file.sha256))
  for (const file of own.files) {
    if (walled.has(file.id) || (file.recordType === 'ApprovalRequest' && listed.has(file.sha256))) continue
    ownRowsShown.push(file) // s3-files
    const lineId = file.recordType === 'SalesOrderLine' ? file.recordId : (designOf.get(file.recordId)?.lineId ?? null)
    const line = lineId === null ? null : (lineOf.get(lineId) ?? null)
    const group: CustomerFileGroup = line ? 'LINES' : file.recordType === 'OrderChangeRequest' ? 'REQUESTS' : 'ORDER'
    byId.set(file.id, {
      id: file.id,
      group,
      name: shown.get(file.id)?.shown ?? file.originalName,
      kind: file.kind,
      category: file.category,
      documentKind: null,
      ...(file.recordType === 'ApprovalRequest' ? { said: designOf.get(file.recordId)?.withChanges ? SAID_YES_BUT : SAID_YES } : {}),
      contentType: file.contentType,
      sizeBytes: file.sizeBytes,
      versionNo: file.versionNo,
      at: designOf.get(file.recordId)?.saidAt ?? file.availableAt ?? file.createdAt,
      from: { type: file.recordType, id: file.recordId, label: line ? (orderLabel ? `${orderLabel} · ${line.seq}` : String(line.seq)) : orderLabel },
      line: line ? { id: line.id, seq: line.seq } : null,
      inThread: null,
    })
  }
  // owr-s2-c6: a file of the order that came with a message of its chat — the customer's own read (row-level security: the party's
  // shared messages only; a held mail never), the first message that carries it.
  const orderFileIds = [...byId.values()].filter((file) => file.from.type === 'SalesOrder').map((file) => file.id)
  if (orderFileIds.length > 0) {
    const carried = await request.withClient(async (client) => {
      const thread = await client.thread.findFirst({ where: { recordType: 'SalesOrder', recordId: order.id, partyId: reader.session.partyId }, select: { id: true } })
      return thread ? client.message.findMany({ where: { threadId: thread.id, audience: 'PARTNER', partyId: reader.session.partyId, held: false, attachmentFileIds: { hasSome: orderFileIds } }, select: { id: true, attachmentFileIds: true }, orderBy: [{ at: 'asc' }, { id: 'asc' }] }) : []
    })
    const messageOf = new Map<string, string>()
    for (const message of carried) for (const fileId of message.attachmentFileIds) if (!messageOf.has(fileId)) messageOf.set(fileId, message.id)
    for (const [fileId, file] of byId) {
      const messageId = messageOf.get(fileId)
      if (messageId) byId.set(fileId, { ...file, inThread: { messageId } })
    }
  }
  // The order's entries of the customer-documents library (by the person's own document rights; walled there too).
  // s3-files: never on ?removed=true (a library document is never removed).
  const locale = reader.session.person.locale.toLowerCase().startsWith('en') ? 'en' : 'it'
  const library = removed ? null : await readLibrary(app, request, now)
  for (const entry of library ? visibleEntries(library) : []) {
    if (!entry.orderIds.includes(order.id) || entry.replacedById !== null) continue
    const group = groupOfEntry(entry)
    for (const ref of entry.files) {
      if (byId.has(ref.fileId)) continue
      byId.set(ref.fileId, {
        id: ref.fileId,
        group,
        name: ref.name,
        // A document of the library (its own format is in the content type).
        kind: 'DOCUMENT',
        category: null,
        documentKind: entry.kind,
        contentType: ref.contentType,
        sizeBytes: ref.sizeBytes,
        versionNo: entry.version,
        at: entry.date,
        from: { type: entry.for?.type ?? 'SalesOrder', id: entry.for?.id ?? order.id, label: entry.for?.words?.[locale] ?? entry.for?.label ?? orderLabel },
        line: null,
        inThread: null,
      })
    }
  }
  const files = [...byId.values()].sort((a, b) => b.at.getTime() - a.at.getTime() || (a.id < b.id ? -1 : 1))
  // ---- owb-po-lms1: the factory's open asks to this customer for a document on the order (its UPLOAD_DOCUMENT tasks), named by
  // the customer's own reference (partnerLabelsOf: never the office's series); read in the tenant's scope, this party's only.
  const asks = await reader.inTenant(async (client) => {
    const tasks = await client.partnerTask.findMany({ where: { partyId: reader.session.partyId, recordType: 'SalesOrder', recordId: order.id, kind: 'UPLOAD_DOCUMENT', status: 'OPEN' }, select: { id: true, partyId: true, recordType: true, recordId: true, recordLabel: true, dueAt: true }, orderBy: [{ dueAt: 'asc' }, { id: 'asc' }] })
    const labels = await partnerLabelsOf(client, reader.session.partyId, tasks)
    const zone = await companyZone(client, order.companyId)
    const today = businessDate(now, zone)
    return tasks.map((task) => {
      const label = labels.get(task.id) ?? orderLabel ?? ''
      const dueOn = task.dueAt ? businessDate(task.dueAt, zone) : null
      return { id: task.id, from: 'FACTORY' as const, words: { it: taskWords('UPLOAD_DOCUMENT', label, 'it'), en: taskWords('UPLOAD_DOCUMENT', label, 'en') }, dueOn, lateDays: dueOn ? lateDaysOf(dueOn, today) : 0, state: 'OPEN' as const }
    })
  })
  const place = { companyId: order.companyId, partyId: reader.session.partyId }
  // owr-s2-2 P10: + the customer's own asks to the factory on this order (YOU): OPEN and ARRIVED, oldest first, withdrawn ones left out.
  const ownRows = await request.withClient((client) => client.customerFileAsk.findMany({ where: LISTED_WHERE({ recordType: 'SalesOrder', recordId: order.id }), select: PORTAL_ASK_COLUMNS, orderBy: [{ createdAt: 'asc' }, { id: 'asc' }] }))
  const ownAsks = (await portalViewsOf(request, reader, ownRows, place, now)).map((view) => ({
    id: view.id,
    from: 'YOU' as const,
    words: askWordsOf(view.what),
    dueOn: view.dueOn,
    lateDays: view.lateDays,
    state: view.state === 'ARRIVED' ? ('ARRIVED' as const) : ('OPEN' as const),
    version: view.version,
    askedBy: view.askedBy,
    file: view.answered?.file ?? null,
    mayWithdraw: view.may.withdraw,
  }))
  // add: the upload capability on an order still going; ask (owr-s2-2 P10): "Ask the factory for a file", the same capability; zip: a file to download.
  const mayAdd = !reader.session.preview && can(reader.actor, PORTAL_UPLOAD, place) && !CLOSED_ORDER.has(order.status)
  const may = { add: mayAdd, ask: mayAdd, zip: files.length > 0 }
  // ---- end owb-po-lms1
  // ---- s3-files (N11, N31; contract § 4): who sent each of the order's own files, what the person may change, who removed it (read as
  // the tenant: the partner role reads no creator; this party's files only, already walled above).
  const acts = await reader.inTenant(async (client) => ({
    senders: await portalSendersOf(client, reader.session.partyId, ownRowsShown),
    // What it may change (a listed file), or put back (a removed one): never on a closed order (file-acts/rules.ts, as the routes).
    change: await portalCanChange(client, { preview: reader.session.preview, actor: reader.actor }, place, ownRowsShown, order.status),
    removedFacts: removed ? await removedFactsOf(client, 'portal', reader.session.partyId, ownRowsShown) : new Map<string, RemovedFacts>(),
  }))
  const actsOf = (file: Pick<PortalOrderFile, 'id' | 'from'>) => {
    const sender = acts.senders.get(file.id)
    const facts = acts.removedFacts.get(file.id)
    const change = acts.change.get(file.id) ?? NO_CHANGE
    return {
      from: { ...file.from, ...(sender ? { side: sender.side, name: sender.name } : { side: 'FACTORY' as const, name: THE_FACTORY }) },
      ...(removed
        ? { status: 'REMOVED' as const, ...(facts ? { removedAt: toUtcIso(facts.removedAt), removedBy: facts.removedBy } : {}), canPutBack: change.remove && portalPutBackRefusal(facts?.removedBy) === null /* the factory puts back what it removed */ }
        : { canChange: { rename: change.rename, replace: change.replace, remove: change.remove } }),
    }
  }
  // ---- end s3-files
  const groups = CUSTOMER_FILE_GROUPS.map((key) => ({
    key,
    words: CUSTOMER_FILE_GROUP_WORDS[key],
    files: files.filter((file) => file.group === key).map(({ group: _group, at, documentKind, ...file }) => ({ ...file, ...actsOf(file) /* s3-files */, documentKind, documentWords: documentKind ? KIND_RULES[documentKind].words : null, at: toUtcIso(at) })),
  }))
  return {
    asOf: toUtcIso(now),
    order: { id: order.id, customerRef: order.customerRef, yourNumber: customerNumberOf('ORDER', order.customerSeq) },
    groups,
    total: files.length,
    asks: [...asks, ...ownAsks], // owb-po-lms1; owr-s2-2 P10: + the customer's own asks (YOU)
    may, // owb-po-lms1
  }
}

/** The design they said yes to, with the day of their yes. */
const SAID_YES = { it: 'Il disegno a cui avete detto di sì', en: 'The design you said yes to' } as const
const SAID_YES_BUT = { it: 'Il disegno a cui avete detto di sì, con modifiche', en: 'The design you said yes to, with changes' } as const

/** owb-po-lms1: an order that takes no more files from the customer. */
const CLOSED_ORDER: ReadonlySet<string> = new Set(['CLOSED', 'CANCELLED'])

const words = output({ it: z.string(), en: z.string() })

export const portalOrderFilesContract = defineContract({
  params: input({ orderId: id() }),
  // s3-files (N11; contract § 4): ?removed=true — the order's removed files only.
  querystring: input({ removed: z.enum(['true', 'false']).optional() }),
  response: {
    200: output({
      asOf: instant(),
      /** The order by the customer's own numbers (never the office's series). */
      order: output({ id: id(), customerRef: z.string().nullable(), yourNumber: output({ seq: z.number().int(), words }).nullable() }),
      groups: z.array(
        output({
          // owr-s2-28: + INVOICES ("Invoices & credit notes": the order's invoices, deposit invoices and credit notes; no longer in SHIPMENTS).
          key: z.enum(CUSTOMER_FILE_GROUPS),
          words,
          files: z.array(
            output({
              id: id(),
              name: z.string(),
              kind: z.string(),
              category: z.string().nullable(),
              documentKind: z.string().nullable(),
              documentWords: words.nullable(),
              /** What a plain file is, when it is more than its name: the design they said yes to (`at`: the day of the yes). */
              said: words.optional(),
              contentType: z.string(),
              sizeBytes: z.number().int(),
              versionNo: z.number().int(),
              at: instant(),
              // s3-files (contract § 4, § 9): + who sent it — CUSTOMER: the customer's own file (its person by name), FACTORY: "The factory".
              from: output({ type: z.string(), id: id(), label: z.string().nullable(), side: z.enum(['CUSTOMER', 'FACTORY']).optional(), name: z.string().optional() }),
              line: output({ id: id(), seq: z.number().int() }).nullable(),
              /** owr-s2-c6: the chat message this file came with (the customer reads it); null: none. */
              inThread: output({ messageId: id() }).nullable(),
              // ---- s3-files (N11, N31; contract § 4): what the person may change (its own files of an order still going; portal.upload,
              // never a preview); on ?removed=true instead: the status, when and by whom it was removed, and whether it may be put back.
              canChange: output({ rename: z.boolean(), replace: z.boolean(), remove: z.boolean() }).optional(),
              status: z.enum(['REMOVED']).optional(),
              removedAt: instant().optional(),
              removedBy: output({ side: z.enum(['CUSTOMER', 'FACTORY']), name: z.string() }).optional(),
              canPutBack: z.boolean().optional(),
              // ---- end s3-files
            }),
          ),
        }),
      ),
      /** How many files are listed (a count, not money). */
      total: notMoney(z.number().int()),
      /**
       * owb-po-lms1: what is asked of a file on the order: FACTORY = the factory's open asks to this customer (its UPLOAD_DOCUMENT
       * tasks), named by the customer's own reference; `lateDays` 0 when not late.
       */
      // owr-s2-2 P10: + YOU = the customer's own asks to the factory (CustomerFileAsk: OPEN, or ARRIVED with its file; withdrawn ones
      // left out), `words` its own words in both languages; and for those rows only: `version`, who asked (`askedBy`: YOU or a
      // COLLEAGUE by name), the file that answered it (`file`; null while open, or when the content wall keeps it out) and `mayWithdraw`
      // ("Cancel this ask"). The full shape: GET …/file-asks (customer-file-asks/contract.ts).
      asks: z.array(output({ id: id(), from: z.enum(['FACTORY', 'YOU']), words, dueOn: z.string().nullable(), lateDays: notMoney(z.number().int()), state: z.enum(['OPEN', 'ARRIVED']), version: z.number().int().optional(), askedBy: output({ who: z.enum(['YOU', 'COLLEAGUE']), name: z.string().nullable() }).optional(), file: output({ id: id(), name: z.string() }).nullable().optional(), mayWithdraw: z.boolean().optional() })).optional(),
      /** owb-po-lms1: add a file (portal.upload), ask the factory for one (owr-s2-2 P10: built — portal.upload on an order still going), download all as one zip. */
      may: output({ add: z.boolean(), ask: z.boolean(), zip: z.boolean() }).optional(),
    }),
  },
})
