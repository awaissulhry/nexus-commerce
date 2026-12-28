/**
 * Settings › Data and privacy: every place in Nexus that holds something of one buyer, and what stands there.
 *
 * One list, used three times: the page counts it, the file for the buyer writes it out, and the delete says which of it goes. A place
 * that is not read here stands in `NOT_READ`, and the file says so. `buyer-places.vitest.test.ts` holds every table of the database
 * with a person's column against both lists: a new table cannot be forgotten silently.
 *
 * Never in it: names of our own team, our costs, secrets.
 */
import type { Prisma } from '@prisma/client'
import { channelLabel } from '@nexus/shared/channel-label'
import prisma from '../../db.js'
import { emailSha256 } from '../../lib/customer-email-hash.js'
import { workspaceIdForQuery } from '../../lib/workspace-context.js'
import { shipToOf } from '../orders/ship-to.js'
import type { Person } from './buyer-person.js'

export type PlaceId = 'card' | 'addresses' | 'notes' | 'orders' | 'orderNotes' | 'parcels' | 'returns' | 'refunds' | 'papers' | 'chats' | 'reviews' | 'reviewMails' | 'mailStops' | 'consent' | 'amazonParcels' | 'requests' | 'history'
/** What a person reads of one row: the key of its word (buyer-file-words.ts) and the value. The row itself goes into the file for a computer. */
export type Line = readonly [key: string, value: unknown]
export interface Place { id: PlaceId; tables: readonly string[]; count: (p: Person) => Promise<number>; rows: (p: Person) => Promise<Array<{ row: unknown; lines: Line[] }>> }

const place = <T>(id: PlaceId, tables: readonly string[], count: Place['count'], read: (p: Person) => Promise<T[]>, lines: (row: T) => Line[]): Place =>
  ({ id, tables, count, rows: async (p) => (await read(p)).map((row) => ({ row, lines: lines(row) })) })
const ofOrders = (p: Person) => ({ orderId: { in: p.orderIds } })
const ofReturns = (p: Person): Prisma.ReturnWhereInput => ofOrders(p)
/** Letter for letter (see `chatsOfBuyer`). */
const mailStops = async (emails: readonly string[]): Promise<string[]> =>
  emails.length === 0 ? [] : (await prisma.$queryRaw<Array<{ id: string }>>`SELECT id FROM "EmailSuppression" WHERE "workspaceId" = ${workspaceIdForQuery()} AND lower(email) = ANY(${[...emails]})`).map((row) => row.id)
const hashes = (p: Person) => p.emails.flatMap((email) => emailSha256(email) ?? [])
/** A review belongs to a buyer by its order, or by their eBay name. */
const reviewsOf = (p: Person): Prisma.ReviewWhereInput => ({ OR: [{ orderId: { in: p.orderIds } }, ...(p.ebayNames.length ? [{ channel: 'EBAY', authorName: { in: p.ebayNames } }] : [])] })
const ourWords = (p: Person): Prisma.EbayBuyerFeedbackWhereInput => ({ orderId: { in: p.orderIds }, leftAt: { not: null } })
const historyOf = (p: Person): Prisma.AuditLogWhereInput => ({ OR: [{ entityType: 'Order', entityId: { in: p.orderIds } }, { entityType: 'Customer', entityId: { in: p.customerIds } }, { entityType: 'BuyerThread', entityId: { in: p.chatIds } }] })

const PERSON_KEY = /name|mail|address|street|^line[12]$|city|postal|zip|phone|recipient|company|fiscale|partitaIva|vat|note|comment/i
/** Of a "before" and "after" of our history only what is about the person: the rest is about our work. */
export function aboutPerson(value: unknown): Record<string, unknown> | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null
  const kept: Record<string, unknown> = {}
  for (const [key, one] of Object.entries(value)) {
    if (PERSON_KEY.test(key)) kept[key] = one
    else { const inside = aboutPerson(one); if (inside) kept[key] = inside }
  }
  return Object.keys(kept).length ? kept : null
}

export const PLACES: readonly Place[] = [
  place('card', ['Customer'], async (p) => p.customerIds.length,
    (p) => prisma.customer.findMany({ where: { id: { in: p.customerIds } }, select: { email: true, name: true, codiceFiscale: true, partitaIva: true, pecEmail: true, codiceDestinatario: true, fiscalKind: true, tags: true, totalOrders: true, firstOrderAt: true, lastOrderAt: true, riskFlag: true, manualReviewState: true, createdAt: true } }),
    (c) => [['name', c.name], ['email', c.email], ['taxCode', c.codiceFiscale], ['vatNumber', c.partitaIva], ['pec', c.pecEmail], ['marks', c.tags], ['check', c.manualReviewState ?? c.riskFlag], ['since', c.createdAt]]),
  place('addresses', ['CustomerAddress'], (p) => prisma.customerAddress.count({ where: { customerId: { in: p.customerIds } } }),
    (p) => prisma.customerAddress.findMany({ where: { customerId: { in: p.customerIds } }, select: { type: true, recipient: true, line1: true, line2: true, postalCode: true, city: true, state: true, country: true, phone: true, createdAt: true } }),
    (a) => [['name', a.recipient], ['address', [a.line1, a.line2, a.postalCode, a.city, a.state, a.country]], ['phone', a.phone]]),
  place('notes', ['CustomerNote'], (p) => prisma.customerNote.count({ where: { customerId: { in: p.customerIds } } }),
    (p) => prisma.customerNote.findMany({ where: { customerId: { in: p.customerIds } }, select: { body: true, createdAt: true }, orderBy: { createdAt: 'asc' } }), (n) => [['date', n.createdAt], ['text', n.body]]),
  place('orders', ['Order', 'OrderItem', 'OrderRiskScore', 'ChannelCancel', 'OrderLineChange'], async (p) => p.orderIds.length,
    (p) => prisma.order.findMany({ where: { id: { in: p.orderIds } }, orderBy: { createdAt: 'asc' }, select: {
      channel: true, marketplace: true, channelOrderId: true, status: true, totalPrice: true, currencyCode: true, customerName: true, customerEmail: true, shippingAddress: true, shippingAddressOverride: true, codiceFiscale: true, partitaIva: true, fiscalKind: true, pecEmail: true, codiceDestinatario: true, invoiceBuyer: true,
      purchaseDate: true, paidAt: true, shippedAt: true, deliveredAt: true, cancelledAt: true, createdAt: true, amazonMetadata: true, ebayMetadata: true, shopifyMetadata: true, woocommerceMetadata: true, etsyMetadata: true,
      items: { select: { sku: true, quantity: true, price: true, product: { select: { name: true } } } }, riskScore: { select: { score: true, flag: true, reasons: true } }, channelCancels: { select: { reason: true, channelWords: true, askedAt: true } }, lineChanges: { select: { fromSku: true, toSku: true, reason: true, askedAt: true } },
    } }),
    (o) => { const to = shipToOf(o); return [['number', o.channelOrderId], ['channel', channelLabel(o.channel)], ['date', o.purchaseDate ?? o.createdAt], ['items', o.items.map((i) => `${i.quantity} × ${i.product?.name ?? i.sku}`)], ['amount', `${o.totalPrice} ${o.currencyCode ?? ''}`.trim()], ['name', o.customerName], ['email', o.customerEmail],
      ['address', [to.name, to.company, to.line1, to.line2, to.postalCode, to.city, to.state, to.countryCode]], ['phone', to.phone], ['taxCode', o.codiceFiscale], ['vatNumber', o.partitaIva], ['pec', o.pecEmail], ['check', o.riskScore && `${o.riskScore.flag}${o.riskScore.reasons.length ? `: ${o.riskScore.reasons.join('; ')}` : ''}`]] }),
  place('orderNotes', ['OrderNote'], (p) => prisma.orderNote.count({ where: ofOrders(p) }),
    (p) => prisma.orderNote.findMany({ where: ofOrders(p), select: { body: true, createdAt: true, order: { select: { channelOrderId: true } } }, orderBy: { createdAt: 'asc' } }), (n) => [['number', n.order.channelOrderId], ['date', n.createdAt], ['text', n.body]]),
  place('parcels', ['Shipment', 'TrackingEvent', 'TrackingMessageLog'], (p) => prisma.shipment.count({ where: ofOrders(p) }),
    (p) => prisma.shipment.findMany({ where: ofOrders(p), orderBy: { createdAt: 'asc' }, select: { carrierCode: true, serviceName: true, trackingNumber: true, trackingUrl: true, labelUrl: true, status: true, shippedAt: true, deliveredAt: true, notes: true, createdAt: true, order: { select: { channelOrderId: true } }, trackingEvents: { select: { occurredAt: true, description: true, location: true } }, trackingMessageLogs: { select: { channel: true, status: true, requestPayload: true, createdAt: true } } } }),
    (s) => [['number', s.order?.channelOrderId], ['carrier', s.serviceName ?? s.carrierCode], ['tracking', s.trackingNumber], ['sent', s.shippedAt], ['arrived', s.deliveredAt], ['text', s.notes]]),
  place('amazonParcels', ['MCFShipment'], (p) => prisma.mCFShipment.count({ where: ofOrders(p) }),
    (p) => prisma.mCFShipment.findMany({ where: ofOrders(p), select: { status: true, trackingNumber: true, carrier: true, shippedAt: true, deliveredAt: true, rawResponse: true, order: { select: { channelOrderId: true } } } }),
    (s) => [['number', s.order.channelOrderId], ['carrier', s.carrier], ['tracking', s.trackingNumber], ['sent', s.shippedAt], ['arrived', s.deliveredAt]]),
  place('returns', ['Return', 'ReturnItem', 'ReturnNote', 'ReturnSwap', 'ReturnClaim', 'ReturnChannelStep'], (p) => prisma.return.count({ where: ofReturns(p) }),
    (p) => prisma.return.findMany({ where: ofReturns(p), orderBy: { createdAt: 'asc' }, select: { rmaNumber: true, channelReturnId: true, status: true, reason: true, buyerComment: true, buyerCommentEn: true, arrivalFrom: true, returnTrackingNumber: true, returnLabelUrl: true, channelData: true, notes: true, requestedAt: true, receivedAt: true, refundedAt: true, createdAt: true, order: { select: { channelOrderId: true } }, items: { select: { sku: true, quantity: true, notes: true, photoUrls: true } }, teamNotes: { where: { deletedAt: null }, select: { body: true, createdAt: true } }, swaps: { select: { fromSku: true, toSku: true, quantity: true, createdAt: true } } } }),
    (r) => [['number', r.order?.channelOrderId], ['date', r.requestedAt ?? r.createdAt], ['reason', r.reason], ['text', r.buyerComment], ['items', r.items.map((i) => `${i.quantity} × ${i.sku}`)], ['tracking', r.returnTrackingNumber], ['notes', [r.notes, ...r.teamNotes.map((n) => n.body)]], ['files', r.items.flatMap((i) => i.photoUrls)]]),
  place('refunds', ['Refund'], (p) => prisma.refund.count({ where: { return: ofReturns(p) } }),
    (p) => prisma.refund.findMany({ where: { return: ofReturns(p) }, orderBy: { createdAt: 'asc' }, select: { amountCents: true, currencyCode: true, kind: true, reason: true, notes: true, createdAt: true, return: { select: { order: { select: { channelOrderId: true } } } } } }),
    (r) => [['number', r.return.order?.channelOrderId], ['date', r.createdAt], ['amount', `${(r.amountCents / 100).toFixed(2)} ${r.currencyCode}`], ['reason', r.reason], ['notes', r.notes]]),
  place('papers', ['FiscalInvoice', 'CreditNote'], async (p) => (await prisma.fiscalInvoice.count({ where: ofOrders(p) })) + (await prisma.creditNote.count({ where: { refund: { return: ofReturns(p) } } })),
    async (p) => [
      ...(await prisma.fiscalInvoice.findMany({ where: ofOrders(p), orderBy: { issuedAt: 'asc' }, select: { invoiceNumber: true, issuedAt: true, sums: true, words: true, order: { select: { channelOrderId: true } } } })).map((i) => ({ kind: 'invoice' as const, paper: i.invoiceNumber, order: i.order.channelOrderId, issuedAt: i.issuedAt, sums: i.sums, words: i.words })),
      ...(await prisma.creditNote.findMany({ where: { refund: { return: ofReturns(p) } }, orderBy: { issuedAt: 'asc' }, select: { creditNoteNumber: true, issuedAt: true, amountCents: true, currencyCode: true, sums: true, words: true, refund: { select: { return: { select: { order: { select: { channelOrderId: true } } } } } } } })).map((n) => ({ kind: 'credit note' as const, paper: n.creditNoteNumber, order: n.refund.return.order?.channelOrderId ?? null, issuedAt: n.issuedAt, sums: n.sums, words: n.words, amountCents: n.amountCents, currencyCode: n.currencyCode })),
    ], (x) => [['paper', x.paper], ['number', x.order], ['date', x.issuedAt]]),
  place('chats', ['BuyerThread', 'BuyerMessage', 'BuyerMessageFile'], async (p) => p.chatIds.length,
    (p) => prisma.buyerThread.findMany({ where: { id: { in: p.chatIds } }, orderBy: { lastAt: 'asc' }, select: { channel: true, buyerName: true, replyTo: true, subject: true, purgedAt: true, order: { select: { channelOrderId: true } }, messages: { orderBy: { createdAt: 'asc' }, select: { direction: true, authorName: true, subject: true, body: true, channelAt: true, sentAt: true, createdAt: true, files: { select: { name: true } } } } } }),
    (t) => [['channel', channelLabel(t.channel)], ['number', t.order?.channelOrderId], ['name', t.buyerName], ['email', t.replyTo], ['chat', t.messages.map((m) => ({ mine: m.direction === 'IN', at: m.channelAt ?? m.sentAt ?? m.createdAt, text: m.body, files: m.files.map((f) => f.name) }))]]),
  place('reviews', ['Review', 'SellerFeedback', 'EbayBuyerFeedback'], async (p) => (await prisma.review.count({ where: reviewsOf(p) })) + (await prisma.sellerFeedback.count({ where: ofOrders(p) })) + (await prisma.ebayBuyerFeedback.count({ where: ourWords(p) })),
    async (p) => [
      ...(await prisma.review.findMany({ where: reviewsOf(p), select: { channel: true, rating: true, title: true, body: true, authorName: true, postedAt: true, triageNote: true, responses: { where: { sentAt: { not: null } }, select: { body: true, sentAt: true } } } })),
      ...(await prisma.sellerFeedback.findMany({ where: ofOrders(p), select: { rating: true, comment: true, buyerName: true, createdAt: true } })).map((f) => ({ channel: null, rating: f.rating, title: null, body: f.comment ?? '', authorName: f.buyerName, postedAt: f.createdAt })),
      // What the shop wrote about the buyer on eBay.
      ...(await prisma.ebayBuyerFeedback.findMany({ where: ourWords(p), select: { commentText: true, leftAt: true } })).map((f) => ({ channel: 'EBAY', rating: null, title: null, body: f.commentText ?? '', authorName: null, postedAt: f.leftAt })),
    ], (r) => [['channel', r.channel && channelLabel(r.channel)], ['date', r.postedAt], ['stars', r.rating], ['name', r.authorName], ['title', r.title], ['text', r.body]]),
  place('reviewMails', ['ReviewRequest', 'ReviewSentimentCheck'], async (p) => (await prisma.reviewRequest.count({ where: ofOrders(p) })) + (await prisma.reviewSentimentCheck.count({ where: ofOrders(p) })),
    async (p) => [
      ...(await prisma.reviewRequest.findMany({ where: ofOrders(p), select: { sentAt: true, status: true, createdAt: true, order: { select: { channelOrderId: true } } } })).map((r) => ({ order: r.order.channelOrderId, at: r.sentAt ?? r.createdAt, state: String(r.status), answer: null as string | null, ip: null as string | null, device: null as string | null })),
      ...(await prisma.reviewSentimentCheck.findMany({ where: ofOrders(p), select: { sentimentEmailSentAt: true, response: true, feedback: true, respondedFromIp: true, respondedFromUserAgent: true, createdAt: true, order: { select: { channelOrderId: true } } } })).map((c) => ({ order: c.order.channelOrderId, at: c.sentimentEmailSentAt ?? c.createdAt, state: String(c.response), answer: c.feedback, ip: c.respondedFromIp, device: c.respondedFromUserAgent })),
    ], (r) => [['number', r.order], ['date', r.at], ['status', r.state], ['text', r.answer], ['device', [r.ip, r.device]]]),
  place('mailStops', ['EmailSuppression'], async (p) => (await mailStops(p.emails)).length,
    async (p) => prisma.emailSuppression.findMany({ where: { id: { in: await mailStops(p.emails) } }, select: { email: true, source: true, reason: true, ipAddress: true, userAgent: true, createdAt: true } }),
    (s) => [['email', s.email], ['date', s.createdAt], ['reason', s.reason ?? s.source], ['device', [s.ipAddress, s.userAgent]]]),
  place('consent', ['ShopifyMarketingConsent'], (p) => prisma.shopifyMarketingConsent.count({ where: { emailSha256: { in: hashes(p) } } }),
    (p) => prisma.shopifyMarketingConsent.findMany({ where: { emailSha256: { in: hashes(p) } }, select: { shopifyCustomerId: true, emailState: true, emailConsentAt: true, source: true, createdAt: true } }), (c) => [['status', c.emailState], ['date', c.emailConsentAt ?? c.createdAt]]),
  place('requests', ['ErasureRequest'], (p) => prisma.erasureRequest.count({ where: { evidenceOrderId: { in: p.orderIds } } }),
    (p) => prisma.erasureRequest.findMany({ where: { evidenceOrderId: { in: p.orderIds } }, select: { channel: true, status: true, createdAt: true, decidedAt: true } }), (r) => [['channel', channelLabel(r.channel)], ['date', r.createdAt], ['status', r.status]]),
  place('history', ['AuditLog'], (p) => prisma.auditLog.count({ where: historyOf(p) }),
    (p) => prisma.auditLog.findMany({ where: historyOf(p), orderBy: { createdAt: 'asc' }, take: 5_000, select: { entityType: true, action: true, before: true, after: true, createdAt: true } })
      .then((lines) => lines.map(({ before, after, ...line }) => ({ ...line, before: aboutPerson(before), after: aboutPerson(after) }))),
    (h) => [['date', h.createdAt], ['title', h.action], ['before', h.before && Object.values(h.before)]]),
]

/** What this search does not read, in words for the team and (first) for the buyer's file. */
export const NOT_READ: ReadonlyArray<{ id: string; tables: readonly string[] }> = [
  { id: 'arrivals', tables: ['WebhookEvent', 'EbayNoticeQuarantine', 'OutboundApiCallLog', 'RefundAttempt', 'SettlementReport', 'OutboundSyncQueue', 'EventOutbox', 'AgentObservation'] },
  { id: 'channels', tables: [] },
  { id: 'carriers', tables: [] },
  { id: 'ads', tables: [] },
  { id: 'copies', tables: ['DataExportRequest'] },
]
