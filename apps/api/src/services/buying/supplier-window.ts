/**
 * Buying — one supplier: details and people, what was said, follow-ups, and how fast they answer. Products and costs have
 * their own read (supplier-board.ts); the orders are the list of Purchase orders with this supplier.
 */
import type { Prisma } from '@prisma/client'
import prisma from '../../db.js'
import { getShippingProfile } from '../container-pack.service.js'
import { userNames } from '../supply/inbound-user-names.js'
import { BuyingError } from './buying-error.js'
import { allOrders } from './order-list.js'
import { countryWords } from './order-place.js'
import { languageOf } from './order-words.js'
import { MAIL_REASONS } from './send-order.js'
import { ENOUGH_ORDERS } from './supplier-board.js'

const gone = () => new BuyingError('NOT_FOUND', 'This supplier is not there any more.', 404)
const DAY = 86_400_000

export async function readSupplierWindow(id: string) {
  const [s, comms, follows, shipping, entries] = await Promise.all([
    prisma.supplier.findUnique({ where: { id }, include: { contacts: { orderBy: [{ isPrimary: 'desc' }, { createdAt: 'asc' }] } } }),
    prisma.supplierComm.findMany({ where: { supplierId: id, channel: { not: 'LINK' } }, orderBy: { createdAt: 'desc' }, take: 200, include: { purchaseOrder: { select: { id: true, poNumber: true } } } }),
    prisma.supplierFollowUp.findMany({ where: { supplierId: id }, orderBy: [{ dueDate: 'asc' }], take: 200 }),
    getShippingProfile(id),
    allOrders(new Date(), { supplierId: id }),
  ])
  if (!s) throw gone()
  const names = await userNames([...comms.map((c) => c.byUserId), ...follows.map((f) => f.byUserId)])
  const who = (userId: string | null) => (userId ? names.get(userId) ?? null : null)
  // From our mail to their answer, on the page or told to us.
  const answers = entries.flatMap((e) => (e.facts.sentAt && e.facts.answer.at && e.facts.answer.at >= e.facts.sentAt ? [(e.facts.answer.at.getTime() - e.facts.sentAt.getTime()) / DAY] : []))
  return {
    supplier: {
      id: s.id, name: s.name, contactName: s.contactName, email: s.email, phone: s.phone, addressLine1: s.addressLine1, city: s.city, postalCode: s.postalCode, countryCode: s.country, country: countryWords(s.country), taxId: s.taxId,
      currency: (s.defaultCurrency ?? 'EUR').toUpperCase(), language: languageOf(null, s), ownLanguage: s.language, isActive: s.isActive, notes: s.notes, since: s.createdAt, paymentTerms: s.paymentTerms, minOrderCents: s.minOrderCents,
      leadTimeDays: s.leadTimeDays, productionTimeDays: s.productionTimeDays, productionUnitsPerDay: s.productionUnitsPerDay, shippingTimeDays: s.shippingTimeDays,
      leadStats: { samples: s.leadTimeSampleCount, spreadDays: s.leadTimeStdDevDays == null ? null : Number(s.leadTimeStdDevDays), at: s.leadTimeStatsUpdatedAt },
    },
    shipping: shipping && { mode: shipping.mode, costPerCbmCents: shipping.costPerCbmCents, costPerKgCents: shipping.costPerKgCents, fixedCostCents: shipping.fixedCostCents, currencyCode: shipping.currencyCode, containerCapacityCbm: shipping.containerCapacityCbm == null ? null : Number(shipping.containerCapacityCbm), containerMaxWeightKg: shipping.containerMaxWeightKg == null ? null : Number(shipping.containerMaxWeightKg), notes: shipping.notes },
    contacts: s.contacts.map((c) => ({ id: c.id, name: c.name, role: c.role, email: c.email, phone: c.phone, whatsapp: c.whatsapp, wechat: c.wechat, notes: c.notes, isPrimary: c.isPrimary })),
    messages: comms.reverse().map((c) => ({
      id: c.id, from: c.direction === 'IN' ? ('supplier' as const) : ('us' as const), channel: c.channel, kind: c.kind, subject: c.subject, body: c.body, to: c.emailTo, at: c.sentAt ?? c.createdAt, by: who(c.byUserId),
      state: c.mailState ?? (c.emailOk == null ? null : c.emailOk ? 'SENT' : 'FAILED'), reason: c.mailError ? MAIL_REASONS[c.mailError] ?? null : null, order: c.purchaseOrder ? { id: c.purchaseOrder.id, number: c.purchaseOrder.poNumber } : null,
    })),
    followUps: follows.map((f) => ({ id: f.id, words: f.title, next: f.nextAction, dueDate: f.dueDate, status: f.status, completedAt: f.completedAt, by: who(f.byUserId) })),
    orderCount: entries.filter((e) => !e.po.deletedAt).length,
    /** Days from our mail to their answer; null under 3 answers. */
    answerDays: answers.length >= ENOUGH_ORDERS ? Math.round((answers.reduce((a, b) => a + b, 0) / answers.length) * 10) / 10 : null,
  }
}

/** "Send orders to them": this person gets the mails from now on. */
export async function makeMainContact(supplierId: string, contactId: string): Promise<{ ok: true; email: string | null }> {
  return prisma.$transaction(async (tx) => {
    const c = await tx.supplierContact.findFirst({ where: { id: contactId, supplierId } })
    if (!c) throw new BuyingError('NOT_FOUND', 'This person is not there any more.', 404)
    if (!c.email) throw new BuyingError('NO_ADDRESS', `${c.name} has no e-mail address yet. Add it first.`)
    const s = await tx.supplier.findUniqueOrThrow({ where: { id: supplierId }, select: { contactName: true, email: true, contacts: { select: { email: true } } } })
    // The address that stood only on the supplier stays, as a person: nothing gets lost.
    if (s.email && s.email.toLowerCase() !== c.email.toLowerCase() && !s.contacts.some((x) => x.email?.toLowerCase() === s.email!.toLowerCase())) await tx.supplierContact.create({ data: { supplierId, name: s.contactName ?? s.email, email: s.email } satisfies Prisma.SupplierContactUncheckedCreateInput })
    await tx.supplierContact.updateMany({ where: { supplierId, id: { not: contactId }, isPrimary: true }, data: { isPrimary: false } })
    await tx.supplierContact.update({ where: { id: contactId }, data: { isPrimary: true } })
    await tx.supplier.update({ where: { id: supplierId }, data: { contactName: c.name, email: c.email, ...(c.phone ? { phone: c.phone } : {}) } })
    return { ok: true as const, email: c.email }
  })
}
