/**
 * Buying — everything the order window shows, in one read: where it stands, its lines with sold / here / on the way, its
 * arrivals, costs and invoice, the mails and answers, the papers, the changes and the history. READ ONLY.
 */
import prisma from '../../db.js'
import { userNames } from '../supply/inbound-user-names.js'
import { ORDERED_POS } from '../supply/supplier-scorecard.js'
import { readApprover, readYesCheck } from './approval-limit.js'
import { BuyingError } from './buying-error.js'
import type { ChangeHead, ChangeLine } from './change-order.js'
import { hrefFor, invoiceFileHeld } from './order-files.js'
import { readOrderCosts } from './order-costs.js'
import { shownTotal } from './line-price.js'
import { familyRows, groupLines } from './order-lines.js'
import { allOrders, ratesFor, rowsOf } from './order-list.js'
import { countryWords, placeOf, taxOf } from './order-place.js'
import { invoiceOf } from './order-state.js'
import { LANGUAGE_NAMES, languageOf, noteForSupplier } from './order-words.js'
import { addressOf, linkOf, MAIL_REASONS, supplierMailOn } from './send-order.js'
import { sizeFacts } from './size-table.js'

interface Change { before?: ChangeLine[]; after?: ChangeLine[]; beforeTotalCents?: number; afterTotalCents?: number; headBefore?: ChangeHead; headAfter?: ChangeHead }
/** What changed in the lines, as data: "Jacket M, 45 → 50". */
export function lineChanges(c: Pick<Change, 'before' | 'after'>) {
  const sum = (rows: ChangeLine[] = []) => { const by = new Map<string, { quantity: number; unitCostCents: number }>(); for (const r of rows) by.set(r.sku, { quantity: (by.get(r.sku)?.quantity ?? 0) + r.quantityOrdered, unitCostCents: r.unitCostCents }); return by }
  const [a, b] = [sum(c.before), sum(c.after)]
  return [...new Set([...a.keys(), ...b.keys()])].flatMap((sku) => {
    const [was, now] = [a.get(sku), b.get(sku)]
    return was?.quantity === now?.quantity && was?.unitCostCents === now?.unitCostCents ? [] : [{ sku, piecesFrom: was?.quantity ?? 0, piecesTo: now?.quantity ?? 0, costFromCents: was?.unitCostCents ?? null, costToCents: now?.unitCostCents ?? null }]
  })
}

export async function readOrderWindow(id: string, options: { mayApprove: boolean; /** May make orders AND see what we pay: only they get the supplier's link. */ mayLink?: boolean; /** May see what we pay: only they get the address of the supplier's invoice. */ mayMoney: boolean; now?: Date }) {
  const now = options.now ?? new Date()
  const [[entry], po] = await Promise.all([
    allOrders(now, { id }),
    prisma.purchaseOrder.findUnique({
      where: { id }, omit: { approverAckToken: true },
      include: {
        supplier: { include: { contacts: { orderBy: [{ isPrimary: 'desc' }, { createdAt: 'asc' }] } } }, warehouse: true, items: { orderBy: [{ lineOrder: 'asc' }, { id: 'asc' }] },
        attachments: { orderBy: { uploadedAt: 'desc' } }, revisions: { orderBy: { version: 'desc' } }, comments: { orderBy: { createdAt: 'asc' } }, mails: { orderBy: { createdAt: 'asc' } },
      },
    }),
  ])
  if (!entry || !po) throw new BuyingError('NOT_FOUND', 'This order is not there any more.', 404)
  const { facts } = entry
  const ids = po.items.flatMap((i) => (i.productId ? [i.productId] : []))
  const editable = ['to-send', 'with-supplier'].includes(facts.group) && facts.state !== 'declined' && !po.deletedAt
  const [groups, families, rates, yes, costs, names, brand, approver, received, past] = await Promise.all([
    groupLines(po.items), editable ? familyRows(ids, { whole: true }) : [], ratesFor([po.currencyCode]), readYesCheck(prisma as never, { totalCents: shownTotal(po.totalCents, po.items), currencyCode: po.currencyCode }), readOrderCosts(id),
    userNames([po.createdBy, po.reviewedByUserId, po.approvedByUserId, po.submittedByUserId, po.invoiceCheckedBy, ...po.mails.map((m) => m.byUserId), ...po.attachments.map((a) => a.uploadedBy), ...po.revisions.map((r) => r.createdBy), ...po.comments.map((c) => c.userId)]),
    prisma.brandSettings.findFirst({ select: { piva: true } }), readApprover(),
    prisma.poEventLog.findMany({ where: { poId: id, type: 'po.received' }, orderBy: { createdAt: 'asc' }, take: 200, select: { createdAt: true } }),
    po.supplierId && ids.length ? prisma.purchaseOrderItem.findMany({ where: { productId: { in: ids }, purchaseOrderId: { not: id }, purchaseOrder: { ...ORDERED_POS, supplierId: po.supplierId, currencyCode: po.currencyCode, createdAt: { lt: po.createdAt } } }, orderBy: { purchaseOrder: { createdAt: 'desc' } }, take: 500, select: { productId: true, unitCostCents: true, purchaseOrder: { select: { createdAt: true } } } }) : [],
  ])
  const sized = [...new Map([...groups.flatMap((g) => g.cells), ...families.flatMap((f) => f.sizes)].flatMap((s) => (s.productId ? [[s.productId, { productId: s.productId, sku: s.sku }] as const] : []))).values()]
  const numbers = await sizeFacts(sized, { without: id, now })
  const [row] = await rowsOf([entry], rates)
  const who = (userId: string | null) => (userId ? names.get(userId) ?? null : null)
  const linkWorks = !!po.supplierAckToken && !!po.supplierAckExpiresAt && po.supplierAckExpiresAt > now && !['DRAFT', 'REVIEW', 'CANCELLED', 'RECEIVED'].includes(po.status)
  const invoiceFile = po.attachments.find((a) => a.id === po.invoiceFileId)
  return {
    ...row, editable,
    // ── Lines
    rows: groups.map((g) => {
      const family = families.find((f) => f.key === g.key)
      const last = past.find((p) => g.cells.some((c) => c.productId === p.productId))
      // The sizes of this colour that are not in the order yet stand there with 0, so they can be typed.
      const others = (family?.sizes ?? []).filter((s) => !g.cells.some((c) => c.productId === s.productId)).map((s) => ({ itemId: null, productId: s.productId, sku: s.sku, size: s.size, label: s.label, theirNumber: null, quantity: 0, received: 0, closedShort: 0, unitCostCents: g.unitCostCents || null, freeOfCharge: false, noPrice: false, note: null }))
      const place = new Map<string, number>((family?.sizes ?? []).map((s, at): [string, number] => [s.productId, at]))
      const at = (c: { productId: string | null }) => place.get(c.productId ?? '') ?? 99
      return {
        ...g, costPerSize: g.unitCostCents === null, lastCostCents: last?.unitCostCents ?? null, lastCostAt: last?.purchaseOrder.createdAt ?? null,
        cells: [...g.cells, ...others].sort((a, b) => at(a) - at(b)).map((c) => ({ ...c, ...(c.productId ? numbers.get(c.productId) ?? {} : {}) })),
      }
    }),
    details: {
      warehouseId: po.warehouseId, date: po.expectedDeliveryDate?.toISOString().slice(0, 10) ?? null, language: languageOf(po, po.supplier), languages: LANGUAGE_NAMES, /** '': a person chose "no mail" for this order; null: no address is known. */ emailTo: po.emailTo === '' ? '' : addressOf(po), paymentTerms: po.paymentTerms ?? po.supplier?.paymentTerms ?? null,
      notes: noteForSupplier(po.notes), theirNumber: po.supplierReference, shipToAddress: po.shipToAddress, deliverTo: placeOf(po.shipToAddress, po.warehouse), minOrderCents: po.supplier?.defaultCurrency?.toUpperCase() === po.currencyCode ? po.supplier.minOrderCents : null,
      tax: brand?.piva && !entry.pieces.unpricedLines ? taxOf(po.totalCents, po.supplier?.country) : null,
    },
    supplierCard: po.supplier ? { id: po.supplier.id, name: po.supplier.name, country: countryWords(po.supplier.country), contact: po.supplier.contactName, phone: po.supplier.phone ?? po.supplier.contacts.find((c) => c.phone)?.phone ?? null, whatsapp: po.supplier.contacts.find((c) => c.whatsapp)?.whatsapp ?? null, active: po.supplier.isActive } : null,
    yes: { needed: yes.needsYes, reason: yes.reason, limitCents: yes.limitCents, euroCents: yes.euroCents, mayApprove: options.mayApprove, askedPerson: approver?.name ?? null, sendsAfter: po.sendWhenApproved === true,
      /** Who gives the second yes sees the total of this one order, also without the money right (the lead, 25 December 2026). */
      ...(options.mayApprove && po.status === 'REVIEW' ? { approveCents: shownTotal(po.totalCents, po.items) } : {}) },
    /** The link itself reads every price and answers in the supplier's name: only for people who may do both. Others see until when it works. */
    link: linkWorks && options.mayLink ? { href: linkOf(po.supplierAckToken!), until: po.supplierAckExpiresAt } : null, linkUntil: linkWorks ? po.supplierAckExpiresAt : null, newLinkAsked: po.supplierLinkAskedAt, mailOn: await supplierMailOn(),
    pdfHref: `/api/fulfillment/purchase-orders/${id}/factory.pdf`,
    // ── Arrivals and costs
    costs,
    invoiceForm: {
      ...invoiceOf({ ...po, unpricedLines: entry.pieces.unpricedLines, closedShortCents: entry.pieces.closedShortCents, supplierCountry: po.supplier?.country ?? null }), number: po.invoiceNumber, cents: po.invoiceCents, date: po.invoiceDate?.toISOString().slice(0, 10) ?? null, dueAt: po.invoiceDueAt?.toISOString().slice(0, 10) ?? null, note: po.invoiceNote, savedAt: po.invoiceSavedAt, checkedAt: po.invoiceCheckedAt, checkedBy: who(po.invoiceCheckedBy),
      file: invoiceFile ? { id: invoiceFile.id, name: invoiceFile.filename, bytes: invoiceFile.sizeBytes, at: invoiceFile.uploadedAt, by: who(invoiceFile.uploadedBy), href: hrefFor(invoiceFile, po, options.mayMoney) } : null, fileHeld: invoiceFileHeld(),
    },
    // ── Messages and files
    messages: po.mails.filter((m) => m.channel !== 'LINK').map((m) => ({ id: m.id, from: m.direction === 'IN' ? ('supplier' as const) : ('us' as const), channel: m.channel, kind: m.kind, subject: m.subject, body: m.body, amountCents: m.amountCents, currency: m.currencyCode, language: m.language, to: m.emailTo, at: m.sentAt ?? m.createdAt, by: who(m.byUserId), state: m.mailState ?? (m.emailOk == null ? null : m.emailOk ? 'SENT' : 'FAILED'), reason: m.mailError ? MAIL_REASONS[m.mailError] ?? null : null })),
    comments: po.comments.map((c) => ({ id: c.id, body: c.body, at: c.createdAt, by: who(c.userId) })),
    files: po.attachments.filter((a) => a.id !== po.invoiceFileId).map((a) => ({ id: a.id, name: a.filename, kind: a.kind, bytes: a.sizeBytes, at: a.uploadedAt, by: who(a.uploadedBy), href: hrefFor(a, po, options.mayMoney) })),
    // ── Changes
    changes: po.revisions.map((r) => {
      const c = r.snapshotJson as unknown as Change
      return { id: r.id, version: r.version, at: r.appliedAt ?? r.createdAt, by: who(r.createdBy), reason: r.reason, fromCents: c.beforeTotalCents ?? null, toCents: c.afterTotalCents ?? null, lines: lineChanges(c), head: { from: c.headBefore ?? {}, to: c.headAfter ?? {} }, supplier: { state: changeState(r), at: r.supplierAckedAt ?? r.supplierNotifiedAt } }
    }),
    // ── History
    history: [
      { key: 'made', at: po.createdAt, by: who(po.createdBy), detail: row.made.source },
      ...(po.reviewedAt ? [{ key: 'asked', at: po.reviewedAt, by: who(po.reviewedByUserId), detail: null }] : []),
      ...(po.approvedAt ? [{ key: 'approved', at: po.approvedAt, by: po.approvedByUserId === 'approver-email' ? approver?.name ?? null : who(po.approvedByUserId), detail: null }] : []),
      ...(po.submittedAt ? [{ key: 'sent', at: po.submittedAt, by: who(po.submittedByUserId), detail: facts.mail.to }] : []),
      ...(po.supplierOpenedAt ? [{ key: 'opened', at: po.supplierOpenedAt, by: po.supplier?.contactName ?? null, detail: null }] : []),
      ...po.mails.filter((m) => m.channel === 'PORTAL').map((m) => ({ key: 'answered', at: m.createdAt, by: po.supplierAnsweredBy ?? po.supplier?.contactName ?? null, detail: m.body })),
      ...received.map((e) => ({ key: 'received', at: e.createdAt, by: null, detail: null })),
      ...(po.costUsedAt ? [{ key: 'cost_used', at: po.costUsedAt, by: null, detail: null }] : []),
      ...(po.cancelledAt && !po.supplierDeclinedAt ? [{ key: 'cancelled', at: po.cancelledAt, by: null, detail: po.cancelledReason }] : []),
    ].sort((a, b) => a.at.getTime() - b.at.getTime()),
  }
}
/** What the supplier knows of a change. A row from before 2026-12-24 that says "said yes" was never asked. */
function changeState(r: { status: string; appliedAt: Date | null }): 'open' | 'not_told' | 'waits' | 'yes' | 'no' | 'cancelled' | 'replaced' | 'never_asked' {
  switch (r.status) {
    case 'PENDING': return 'open'
    case 'CANCELLED': return 'cancelled'
    case 'SUPERSEDED': return 'replaced'
    case 'SUPPLIER_DECLINED': return 'no'
    case 'SUPPLIER_NOTIFIED': return 'waits'
    case 'SUPPLIER_ACKED': return r.appliedAt ? 'yes' : 'never_asked'
    default: return 'not_told'
  }
}
