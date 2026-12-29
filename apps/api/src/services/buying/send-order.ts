/**
 * Buying — an order goes to its supplier: the mail with the PDF and the link, and what became of it.
 *
 *   mailOrder       writes the mail down first (WAITING), then hands it to the mail service, then writes the answer
 *   approveAndSend  the one press: ask for the yes when the limit says so, approve, mail, and mark the order as sent
 *   markAsSent      the order counts as sent, nothing is mailed
 *   toldByHand      "I sent it myself" (phone, WhatsApp): the first time markAsSent; after a change: they know the change now
 *
 * No order leaves with a line nobody knows the price of (line-price.ts): not by mail, not by link, not "sent by hand".
 * And none leaves for the first time with a day that is over (wish-day.ts). "I sent it myself" writes down what happened: it may.
 *
 * SWITCH: on by itself, as it was before (NEXUS_ENABLE_SUPPLIER_ORDER_MAIL=0 stops these mails alone), and the general one for all mail
 * (NEXUS_ENABLE_OUTBOUND_EMAILS=true). With either off nothing is handed to the mail service: the order is approved, the
 * answer says "Not mailed: sending is off", and the link and the PDF are there to send by hand.
 *
 * An order counts as SENT (its pieces are expected in Inbound) only when the mail service took the mail, when a person says
 * that they sent it, or when the supplier answers. A mail that failed leaves the order approved: "Not sent", with the reason.
 *
 * Never two mails by one press: the order row is locked while the mail is written down, and a mail that waits or that left
 * a moment ago is the answer to the second press, when it says the same to the same address. Other numbers, another language or
 * another address are another mail. (Until 2026-12-25 only the time counted: a second change within a minute was not mailed, and
 * the page said that the supplier knew it.) The mail service gets the id of that row as its own key.
 */
import { createHash, randomBytes } from 'node:crypto'
import type { Prisma } from '@prisma/client'
import prisma from '../../db.js'
import { envEnabled } from '../../utils/env-flag.js'
import { scopePublicToken } from '../../lib/workspace-public-links.js'
import { logger } from '../../utils/logger.js'
import { resolveBusinessIdentity } from '../business-identity.service.js'
import { mailsLeave, sendEmail, type EmailAttachment } from '../email/transport.js'
import { publishInboundEvent } from '../inbound-events.service.js'
import { publishPoEvent } from '../po-events.service.js'
import { transitionPo } from '../po-workflow.service.js'
import { notifyApprover } from '../po-approver-email.service.js'
import { buildFactoryPoPdf } from '../supply/factory-po-document.service.js'
import { ensureExpectedShipment } from '../supply/inbound-shipment.service.js'
import { readApprover, readYesCheck } from './approval-limit.js'
import { BuyingError } from './buying-error.js'
import { assertPriced, shownTotal } from './line-price.js'
import { placeOf } from './order-place.js'
import { assertDayAhead } from './wish-day.js'
import { languageOf, mailText, noteForSupplier, orderMail, pdfLanguage, type MailKind, type OrderLanguage } from './order-words.js'

export const SUPPLIER_MAIL_SWITCH = 'NEXUS_ENABLE_SUPPLIER_ORDER_MAIL'
export const supplierMailOn = async () => envEnabled(SUPPLIER_MAIL_SWITCH, true) && (await mailsLeave())

export type MailState = 'WAITING' | 'SENT' | 'FAILED' | 'OFF' | 'NO_ADDRESS'
/** Why, in words a person reads. The mail service's own words are kept in the log and on the mail, not shown as the reason. */
export const MAIL_REASONS: Record<string, string> = {
  OFF: 'Not mailed: no mail can leave yet. Copy the link, or send the PDF yourself. An owner sets mails up in Settings › Mail.',
  NO_ADDRESS: 'This supplier has no e-mail address. Copy the link and send it by phone or WhatsApp, or add an address.',
  NO_ANSWER: 'The mail service gave no answer. The mail may have arrived: ask the supplier before you send it again.',
  REFUSED: 'The mail service did not take the mail. Check the address, then send it again.',
  NO_SENDER: 'Settings › Company needs a company name, an address and an e-mail first: the supplier must see who writes.',
  WAITING: 'The mail is going out now.',
}

const LINK_DAYS = 30
const linkDays = () => { const n = Number(process.env.NEXUS_PO_ACK_TTL_DAYS); return Number.isFinite(n) && n > 0 ? n : LINK_DAYS }
const webBase = () => process.env.NEXUS_PUBLIC_WEB_URL?.trim().replace(/\/+$/, '') || 'http://localhost:3000'
export const linkOf = (token: string) => `${webBase()}/po/ack/${token}`
export const linkHash = (token: string) => createHash('sha256').update(token).digest('hex')
/** 25 MB once encoded for the mail: what most mailboxes take. A refused mail would reach nobody. */
const MAX_PDF_BYTES = 18 * 1024 * 1024
/** The PDF waits for its photos; the press waits for the PDF, but not for ever. */
const PDF_WAIT_MS = 20_000
/** Longer than the PDF and the mail service together may take: after that a waiting mail is a stopped one. */
const WAITING_MS = 3 * 60_000
/** A second press within this time gets the answer of the first. */
const JUST_SENT_MS = 60_000

const FOR_MAIL = {
  supplier: { include: { contacts: { where: { email: { not: null } }, orderBy: [{ isPrimary: 'desc' }, { createdAt: 'asc' }], take: 1 } } },
  warehouse: true, items: { select: { sku: true, quantityOrdered: true, unitCostCents: true, freeOfCharge: true } },
} satisfies Prisma.PurchaseOrderInclude
type OrderForMail = Prisma.PurchaseOrderGetPayload<{ include: typeof FOR_MAIL }>

/** Where the mail goes: the order's own address, else the supplier's, else their main person's. '' on the order: a person chose "no mail". */
export const addressOf = (order: { emailTo?: string | null; supplier?: { email: string | null; contacts?: Array<{ email: string | null }> } | null }): string | null =>
  order.emailTo === '' ? null : order.emailTo?.trim() || order.supplier?.email?.trim() || order.supplier?.contacts?.[0]?.email?.trim() || null

export interface MailResult {
  state: MailState
  /** A code of MAIL_REASONS; null when it was sent. */
  reason: keyof typeof MAIL_REASONS | null
  reasonWords: string | null
  /** This press sent nothing: the mail of a moment ago is the answer. */
  already: boolean
  to: string | null
  language: OrderLanguage
  /** What the supplier reads, without the link and without the total; `english` for the other languages. */
  text: string
  english: string | null
  /** The same with the total: only for people who may see money (buying-money.ts). */
  fullText: string
  fullEnglish: string | null
  link: string
  linkUntil: string
  at: string | null
  withPdf: boolean
}

async function orderPdf(id: string, language: OrderLanguage): Promise<EmailAttachment | null> {
  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    const tooLate = new Promise<never>((_, reject) => { timer = setTimeout(() => reject(new Error(`not ready after ${PDF_WAIT_MS / 1000} s`)), PDF_WAIT_MS) })
    const pdf = await Promise.race([buildFactoryPoPdf(id, { locale: pdfLanguage(language) }), tooLate])
    if (!pdf) throw new Error('the order was not found')
    if (pdf.buffer.length > MAX_PDF_BYTES) throw new Error(`${pdf.buffer.length} bytes is too big for a mail`)
    return { filename: pdf.filename, content: pdf.buffer, contentType: 'application/pdf' }
  } catch (error) {
    logger.warn('supplier order mail: it goes without the PDF', { poId: id, error: error instanceof Error ? error.message : String(error) })
    return null
  } finally { clearTimeout(timer) }
}

const canMail = (kind: MailKind, status: string) => kind === 'CANCEL' ? status === 'CANCELLED' : ['APPROVED', 'SUBMITTED', 'ACKNOWLEDGED', 'CONFIRMED', 'PARTIAL'].includes(status)

/**
 * Mails one order. `newLink`: the old link stops (after a change); else a link that still works goes out again, so a
 * supplier who opens the first mail sees the same order.
 */
export async function mailOrder(id: string, options: { kind?: MailKind; actor: string | null; newLink?: boolean; reason?: string | null }): Promise<MailResult> {
  const kind = options.kind ?? 'ORDER'
  const identity = await resolveBusinessIdentity()
  const settings = await prisma.brandSettings.findFirst({ select: { companyName: true, contactEmail: true, factoryEmailFrom: true } })
  const mailOn = await supplierMailOn()
  const now = new Date()
  const claimed = await prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM "PurchaseOrder" WHERE id = ${id} FOR UPDATE`
    const po = await tx.purchaseOrder.findUnique({ where: { id }, include: FOR_MAIL })
    if (!po) throw new BuyingError('NOT_FOUND', 'This order is not there any more.', 404)
    if (po.deletedAt) throw new BuyingError('IN_BIN', `${po.poNumber} is in the bin. Restore it first.`)
    if (!po.supplier) throw new BuyingError('NO_SUPPLIER', `${po.poNumber} has no supplier yet. Pick one first.`)
    if (!canMail(kind, po.status)) throw new BuyingError('NOT_READY', `${po.poNumber} cannot be sent now: it is ${po.status.toLowerCase()}.`)
    if (kind !== 'CANCEL') assertPriced(po.poNumber, po.items)
    if (kind !== 'CANCEL' && po.status === 'APPROVED') assertDayAhead(po.poNumber, po.expectedDeliveryDate, now)

    const last = await tx.supplierComm.findFirst({ where: { purchaseOrderId: id, channel: 'EMAIL', direction: 'OUT', kind: { not: null } }, orderBy: { createdAt: 'desc' } })
    const age = last ? now.getTime() - last.createdAt.getTime() : Infinity
    const linkStands = !!po.supplierAckToken && !!po.supplierAckExpiresAt && po.supplierAckExpiresAt > now
    const language = languageOf(po, po.supplier)
    const to = addressOf(po)
    if (last && last.kind === kind && linkStands && !options.newLink && ((last.mailState === 'WAITING' && age < WAITING_MS) || (last.mailState === 'SENT' && age < JUST_SENT_MS))) {
      const same = factsOf(po, { kind, company: companyName(settings, identity), token: po.supplierAckToken!, reason: options.reason ?? null, withPdf: true })
      // The same press, or the same wish a moment later: the same words, sum, link and address. (A mail that waits is asked by its link: a cancel or a change has another.)
      if (last.emailTo === to && last.language === language && last.linkHash === linkHash(po.supplierAckToken!) && last.body === mailText(same, language, false) && (kind === 'CANCEL' || last.amountCents === po.totalCents)) return { po, last, token: po.supplierAckToken!, until: po.supplierAckExpiresAt! }
    }

    const { token, until } = await giveLink(tx, po, now, options.newLink)
    const state: MailState = !to ? 'NO_ADDRESS' : !mailOn ? 'OFF' : identity.ok ? 'WAITING' : 'FAILED'
    const facts = factsOf(po, { kind, company: companyName(settings, identity), token, reason: options.reason ?? null, withPdf: true })
    const written = orderMail(facts, language)
    const data = {
      supplierId: po.supplier.id, purchaseOrderId: id, channel: 'EMAIL', direction: 'OUT', kind, language, subject: written.subject, body: mailText(facts, language, false), ...(kind === 'CANCEL' ? {} : { amountCents: po.totalCents, currencyCode: po.currencyCode }),
      emailTo: to, emailOk: null, byUserId: options.actor, mailState: state, mailError: state === 'FAILED' ? 'NO_SENDER' : state === 'WAITING' ? null : state, linkHash: linkHash(token),
    }
    // A mail that stopped half way (the server ended) keeps its row: the mail service knows its key and never sends it twice.
    const stopped = last?.mailState === 'WAITING' && last.kind === kind && last.linkHash === data.linkHash && last.emailTo === to && state === 'WAITING'
    const mail = stopped ? await tx.supplierComm.update({ where: { id: last.id }, data: { ...data, createdAt: now } }) : await tx.supplierComm.create({ data })
    return { po, last: null, mail, token, until, language, to }
  })

  const { po, token, until } = claimed
  const company = companyName(settings, identity)
  const answer = (row: { mailState: string | null; mailError: string | null; language: string | null; emailTo: string | null; sentAt: Date | null }, already: boolean, withPdf: boolean): MailResult => {
    const language = (row.language ?? 'en') as OrderLanguage
    const facts = factsOf(po, { kind, company, token, reason: options.reason ?? null, withPdf })
    const words = orderMail(facts, language)
    const state = (row.mailState ?? 'OFF') as MailState
    const reason = state === 'SENT' ? null : state === 'WAITING' ? 'WAITING' : row.mailError && row.mailError in MAIL_REASONS ? row.mailError : state === 'FAILED' ? 'REFUSED' : state
    return { state, reason, reasonWords: reason ? MAIL_REASONS[reason] : null, already, to: row.emailTo, language, text: mailText(facts, language, false), english: language === 'en' ? null : mailText(facts, 'en', false), fullText: words.body, fullEnglish: words.english, link: linkOf(token), linkUntil: until.toISOString(), at: row.sentAt?.toISOString() ?? null, withPdf }
  }
  if (!('mail' in claimed) || !claimed.mail) return answer(claimed.last!, true, true)
  const { mail, language, to } = claimed
  if (mail.mailState !== 'WAITING') return answer(mail, false, true)

  const pdf = kind === 'CANCEL' ? null : await orderPdf(id, language!)
  const words = orderMail(factsOf(po, { kind, company, token, reason: options.reason ?? null, withPdf: pdf !== null }), language!)
  const from = settings?.factoryEmailFrom?.trim() || (identity.ok ? identity.identity.emailFrom : undefined)
  const sent = await sendEmail({
    to: to!, subject: words.subject, html: words.html, text: words.text, tag: `po-send:${po.poNumber}`, idempotencyKey: `po-mail-${mail.id}`,
    ...(from ? { from } : {}), ...(settings?.contactEmail?.trim() ? { replyTo: settings.contactEmail.trim() } : {}), ...(pdf ? { attachments: [pdf] } : {}),
  }).catch((error: unknown) => ({ ok: false as const, dryRun: false, error: error instanceof Error ? error.message : String(error), noAnswer: true, messageId: undefined }))

  // A dry run handed nothing over: "sent" would be a lie.
  const state: MailState = sent.dryRun ? 'OFF' : sent.ok ? 'SENT' : 'FAILED'
  if (state === 'FAILED') logger.warn('supplier order mail failed', { poId: id, poNumber: po.poNumber, error: sent.error })
  const row = await prisma.supplierComm.update({
    where: { id: mail.id },
    data: { mailState: state, emailOk: state === 'SENT', sentAt: state === 'SENT' ? new Date() : null, messageId: sent.messageId ?? null, mailError: state === 'SENT' ? null : state === 'OFF' ? 'OFF' : 'noAnswer' in sent && sent.noAnswer ? 'NO_ANSWER' : 'REFUSED' },
  })
  publishPoEvent({ type: 'po.updated', poId: id, reason: `mail-${state.toLowerCase()}`, ts: Date.now() })
  return answer(row, false, pdf !== null)
}

/** The order's link: the one that works, with new days on it, or a new one. */
async function giveLink(tx: Prisma.TransactionClient, po: { id: string; supplierAckToken: string | null; supplierAckExpiresAt: Date | null }, now: Date, newLink = false) {
  const stands = !!po.supplierAckToken && !!po.supplierAckExpiresAt && po.supplierAckExpiresAt > now
  const token = stands && !newLink ? po.supplierAckToken! : scopePublicToken(randomBytes(32).toString('base64url'))
  const until = new Date(now.getTime() + linkDays() * 86_400_000)
  await tx.purchaseOrder.update({ where: { id: po.id }, data: { supplierAckToken: token, supplierAckExpiresAt: until, supplierLinkAskedAt: null, ...(token === po.supplierAckToken ? {} : { supplierOpenedAt: null }) } })
  return { token, until }
}

const companyName = (settings: { companyName: string | null } | null, identity: Awaited<ReturnType<typeof resolveBusinessIdentity>>) =>
  settings?.companyName?.trim() || (identity.ok ? identity.identity.brandName : 'Our company')
function factsOf(po: OrderForMail, more: { kind: MailKind; company: string; token: string; reason: string | null; withPdf: boolean }) {
  return {
    kind: more.kind, company: more.company, contact: po.supplier?.contactName?.trim() || null, number: po.poNumber,
    pieces: po.items.reduce((sum, i) => sum + i.quantityOrdered, 0), totalCents: po.totalCents, currency: po.currencyCode,
    city: placeOf(po.shipToAddress, po.warehouse)?.city ?? null, by: po.expectedDeliveryDate, note: noteForSupplier(po.notes), reason: more.reason,
    link: linkOf(more.token), linkDays: linkDays(), withPdf: more.withPdf,
  }
}

/** APPROVED → SUBMITTED, and its pieces are expected in Inbound. The answer is false when the order moved on meanwhile. */
export async function markAsSent(id: string, actor: string | null): Promise<boolean> {
  const done = await prisma.$transaction(async (tx) => {
    const lines = await tx.purchaseOrder.findUnique({ where: { id }, select: { poNumber: true, status: true, items: { select: { sku: true, quantityOrdered: true, unitCostCents: true, freeOfCharge: true } } } })
    if (lines?.status === 'APPROVED') assertPriced(lines.poNumber, lines.items)
    const moved = await tx.purchaseOrder.updateMany({ where: { id, status: 'APPROVED', deletedAt: null }, data: { status: 'SUBMITTED', submittedAt: new Date(), submittedByUserId: actor, sendWhenApproved: null, version: { increment: 1 } } })
    return moved.count ? { expected: await ensureExpectedShipment(tx, id), po: await tx.purchaseOrder.findUniqueOrThrow({ where: { id }, select: { poNumber: true } }) } : null
  })
  if (!done) return false
  if (done.expected.shipmentId) {
    publishInboundEvent(done.expected.created ? { type: 'inbound.created', shipmentId: done.expected.shipmentId, ts: Date.now() }
      : { type: 'inbound.updated', shipmentId: done.expected.shipmentId, reason: 'po-sent', ts: Date.now() })
  }
  publishPoEvent({ type: 'po.transitioned', poId: id, poNumber: done.po.poNumber, fromStatus: 'APPROVED', toStatus: 'SUBMITTED', ts: Date.now() })
  return true
}

/**
 * "I sent it myself." An order that never left counts as sent now. An order they have already, with a change they do not know: the
 * person told them (the copied link, the phone), so the change waits for their yes. False: there is nothing to mark.
 */
export async function toldByHand(id: string, actor: string | null): Promise<boolean> {
  if (await markAsSent(id, actor)) return true
  const told = await prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM "PurchaseOrder" WHERE id = ${id} FOR UPDATE`
    const po = await tx.purchaseOrder.findUnique({ where: { id }, select: { supplierId: true, deletedAt: true, status: true } })
    if (!po?.supplierId || po.deletedAt || !HAS_IT.includes(po.status)) return false
    const { count } = await tx.purchaseOrderRevision.updateMany({ where: { purchaseOrderId: id, status: 'APPLIED' }, data: { status: 'SUPPLIER_NOTIFIED', supplierNotifiedAt: new Date() } })
    if (count) await tx.supplierComm.create({ data: { supplierId: po.supplierId, purchaseOrderId: id, channel: 'NOTE', direction: 'OUT', kind: 'CHANGE', body: 'The change was told by hand (phone, WhatsApp or our own mail).', byUserId: actor } })
    return count > 0
  })
  if (told) publishPoEvent({ type: 'po.updated', poId: id, reason: 'change-told', ts: Date.now() })
  return told
}
const HAS_IT = ['SUBMITTED', 'ACKNOWLEDGED', 'CONFIRMED', 'PARTIAL']

export type SendOutcome = 'SENT' | 'WAITS_FOR_YES' | 'NOT_SENT' | 'DRAFT' | 'REFUSED'
export interface SendResult {
  orderId: string | null
  number: string | null
  supplier: { id: string; name: string } | null
  pieces: number
  /** null: a price is not known yet. */
  totalCents: number | null
  currency: string
  outcome: SendOutcome
  /** One line for the page: "Sent to …", "Waits for approval", "Not sent: …". */
  title: string
  words: string
  /** Why it waits or was refused: LIMIT, ALWAYS, NO_RATE, or the code of the refusal. */
  code: string | null
  limitCents: number | null
  asked: { to: string | null; name: string | null; mailed: boolean } | null
  mail: MailResult | null
}

const summary = async (id: string) => {
  const po = await prisma.purchaseOrder.findUniqueOrThrow({ where: { id }, select: { id: true, poNumber: true, status: true, version: true, totalCents: true, currencyCode: true, deletedAt: true, emailTo: true, expectedDeliveryDate: true, supplier: { select: { id: true, name: true } }, items: { select: { sku: true, quantityOrdered: true, unitCostCents: true, freeOfCharge: true } } } })
  return { po, base: { orderId: po.id, number: po.poNumber, supplier: po.supplier, pieces: po.items.reduce((n, i) => n + i.quantityOrdered, 0), totalCents: shownTotal(po.totalCents, po.items), currency: po.currencyCode } }
}
const YES_WORDS = { ALWAYS: 'Every order needs a yes first.', LIMIT: 'It is over the limit.', NO_RATE: 'No exchange rate is stored for its currency, so nobody can say that it is under the limit.', NO_PRICE: 'A price is not known, so nobody can say that it is under the limit.' } as const
const announce = (id: string, number: string, from: string, to: string) => publishPoEvent({ type: 'po.transitioned', poId: id, poNumber: number, fromStatus: from, toStatus: to, ts: Date.now() })

/**
 * "Approve and send" for one order. `mayApprove`: this person may give the yes an order over the limit needs. A new order
 * over the limit still waits for it (a second look); an order that waits already goes out with their press.
 * `seen`: the version the person looks at. A yes counts for those numbers: when somebody changed the order since, nothing leaves.
 */
export async function approveAndSend(id: string, options: { actor: string | null; mayApprove: boolean; seen?: number }): Promise<SendResult> {
  let { po, base } = await summary(id)
  if (options.seen !== undefined && options.seen !== po.version && ['DRAFT', 'REVIEW', 'APPROVED'].includes(po.status)) throw new BuyingError('VERSION', `Somebody changed ${po.poNumber} after you opened it. Nothing was sent. Look at its lines again, then press once more.`)
  if (po.deletedAt) throw new BuyingError('IN_BIN', `${po.poNumber} is in the bin. Restore it first.`)
  if (!po.supplier) throw new BuyingError('NO_SUPPLIER', `${po.poNumber} has no supplier yet. Pick one first.`)
  if (!po.items.some((i) => i.quantityOrdered > 0)) throw new BuyingError('NO_LINES', `${po.poNumber} has no pieces yet.`)
  // Before the yes is asked: nobody can say yes to a sum that is not known.
  assertPriced(po.poNumber, po.items)
  if (['DRAFT', 'REVIEW', 'APPROVED'].includes(po.status)) assertDayAhead(po.poNumber, po.expectedDeliveryDate)
  if (['SUBMITTED', 'ACKNOWLEDGED', 'CONFIRMED', 'PARTIAL', 'RECEIVED'].includes(po.status)) {
    // The second press of a moment ago gets the first mail as its answer; later it is a question of "Send again".
    const recent = await prisma.supplierComm.findFirst({ where: { purchaseOrderId: id, kind: 'ORDER', mailState: { in: ['SENT', 'WAITING'] }, createdAt: { gt: new Date(Date.now() - JUST_SENT_MS) } }, select: { id: true } })
    if (!recent) throw new BuyingError('ALREADY_SENT', `${po.poNumber} was sent already. Press "Send again" to mail it once more.`)
  }
  let asked: SendResult['asked'] = null
  if (po.status === 'DRAFT') {
    const moved = await transitionPo({ poId: id, transition: 'submit-for-review', userId: options.actor })
    if (moved.fromStatus !== moved.toStatus) announce(id, po.poNumber, moved.fromStatus, moved.toStatus)
    if (moved.toStatus === 'REVIEW') {
      await prisma.purchaseOrder.update({ where: { id }, data: { sendWhenApproved: true } })
      const approver = await readApprover()
      asked = { to: approver?.email ?? null, name: approver?.name ?? null, mailed: moved.approverEmail?.emailDelivery.sent ?? false }
      return waits(id, base, asked, options.mayApprove)
    }
    ;({ po, base } = await summary(id))
  }
  if (po.status === 'REVIEW') {
    if (!options.mayApprove) return waits(id, base, null)
    const moved = await transitionPo({ poId: id, transition: 'approve', userId: options.actor })
    if (moved.fromStatus !== moved.toStatus) announce(id, po.poNumber, moved.fromStatus, moved.toStatus)
    ;({ po, base } = await summary(id))
  }
  if (!canMail('ORDER', po.status)) throw new BuyingError('NOT_READY', `${po.poNumber} cannot be sent now: it is ${po.status.toLowerCase()}.`)
  const mail = await mailOrder(id, { actor: options.actor })
  if (mail.state === 'SENT') await markAsSent(id, options.actor)
  return { ...base, code: mail.reason, limitCents: null, asked: null, mail, ...outcomeWords(mail, po.emailTo === '') }
}

/** `noMail`: a person emptied the address: they send the link themselves. */
function outcomeWords(mail: MailResult, noMail = false): Pick<SendResult, 'outcome' | 'title' | 'words'> {
  if (noMail && mail.state === 'NO_ADDRESS') return { outcome: 'NOT_SENT', title: 'Approved. Now send the link', words: 'No mail went out: you left the e-mail field empty. Copy the link and send it by phone or WhatsApp.' }
  if (mail.state === 'SENT') return { outcome: 'SENT', title: `Sent to ${mail.to}`, words: mail.withPdf ? 'With the PDF. We tell you when they open it and when they say yes.' : 'Without the PDF: it could not be made. All lines stand on the page behind the link.' }
  if (mail.state === 'WAITING') return { outcome: 'SENT', title: `Going to ${mail.to}`, words: MAIL_REASONS.WAITING }
  const title = mail.state === 'OFF' ? 'Not mailed: sending is off' : mail.state === 'NO_ADDRESS' ? 'Not sent: no e-mail address' : 'Not sent: the mail failed'
  const words = mail.state === 'OFF' ? 'The order is approved. Copy the link and send it by phone or WhatsApp, or send the PDF.' : mail.state === 'NO_ADDRESS' ? 'The order is ready. Copy the link and send it by phone or WhatsApp.' : mail.reasonWords ?? MAIL_REASONS.REFUSED
  return { outcome: 'NOT_SENT', title, words }
}
async function waits(id: string, base: Awaited<ReturnType<typeof summary>>['base'], asked: SendResult['asked'], mayApprove = false): Promise<SendResult> {
  const check = await readYesCheck(prisma as never, { totalCents: base.totalCents, currencyCode: base.currency })
  // No amount in a sentence: `limitCents` holds it, and only for people who may see money.
  const limit = check.reason ? YES_WORDS[check.reason] : 'It waits for a yes.'
  const who = mayApprove ? 'Look at it once more: you may say yes too.' : asked?.mailed && asked.name ? `${asked.name} was asked.` : 'A person who may approve must open it.'
  return { ...base, outcome: 'WAITS_FOR_YES', title: 'Waits for approval', words: `${limit} ${who} It goes out after the yes.`, code: check.reason ?? 'ALWAYS', limitCents: check.limitCents, asked, mail: null }
}

/** A refusal of one supplier is a line of the answer: the others still go out. */
export async function sendOne(id: string, options: { actor: string | null; mayApprove: boolean; seen?: number }): Promise<SendResult> {
  try {
    return await approveAndSend(id, options)
  } catch (error) {
    return refusedResult(error, await summary(id).then((s) => s.base).catch(() => null))
  }
}
export function refusedResult(error: unknown, base: Partial<SendResult> | null): SendResult {
  const known = error instanceof BuyingError
  const moved = !known && /not allowed|moved on/i.test(error instanceof Error ? error.message : '')
  if (!known && !moved) logger.error('approve and send failed', { orderId: base?.orderId, error: error instanceof Error ? error.message : String(error) })
  return {
    orderId: null, number: null, supplier: null, pieces: 0, totalCents: 0, currency: 'EUR', ...base, outcome: 'REFUSED', title: 'Not sent',
    words: known ? error.message : moved ? 'Somebody else changed or sent this order at the same moment. Open it to see.' : 'Something went wrong on our side. Nothing was sent. Try again.',
    code: known ? error.code : moved ? 'MOVED_ON' : 'FAILED', limitCents: null, asked: null, mail: null,
  }
}
/** "Approve and send · n": one after the other, one line per order. `seen`: the version of each order as the page shows it. */
export async function sendMany(ids: readonly string[], { seen, ...options }: { actor: string | null; mayApprove: boolean; seen?: Readonly<Record<string, unknown>> }): Promise<SendResult[]> {
  const out: SendResult[] = []
  for (const id of [...new Set(ids)]) { const version = seen?.[id]; out.push(await sendOne(id, { ...options, ...(typeof version === 'number' ? { seen: version } : {}) })) }
  return out
}

/** One reminder of one order in this time is enough: the next press hears when it went. */
const REMIND_AGAIN_MS = 10 * 60_000
/** A line in the log of the order (PoEventLog), written before the mail. */
const REMINDED = 'po.reminded'
const clock = (at: Date) => new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/Rome', hour: '2-digit', minute: '2-digit' }).format(at)

/** "Remind": the approver gets the mail with a fresh link again. The old link ends. */
export async function remindApprover(id: string, now = new Date()): Promise<{ to: string; sent: boolean; words: string }> {
  const approver = await readApprover()
  // Under the lock of the order: of two presses at the same moment one mails, the other one reads its line.
  const line = await prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM "PurchaseOrder" WHERE id = ${id} FOR UPDATE`
    const po = await tx.purchaseOrder.findUnique({ where: { id }, select: { poNumber: true, status: true, deletedAt: true } })
    if (!po || po.deletedAt) throw new BuyingError('NOT_FOUND', 'This order is not there any more.', 404)
    if (po.status !== 'REVIEW') throw new BuyingError('NOT_WAITING', `${po.poNumber} waits for no yes any more.`)
    if (!approver) throw new BuyingError('NO_APPROVER', 'Settings › Company names no person who approves orders. Anybody with that right can open the order and send it.')
    const last = await tx.poEventLog.findFirst({ where: { poId: id, type: REMINDED, createdAt: { gt: new Date(now.getTime() - REMIND_AGAIN_MS) } }, orderBy: { createdAt: 'desc' }, select: { id: true, createdAt: true } })
    return last ? { ...last, went: true } : { ...await tx.poEventLog.create({ data: { poId: id, poNumber: po.poNumber, type: REMINDED, payload: {}, createdAt: now }, select: { id: true, createdAt: true } }), went: false }
  })
  const { email: to, name } = approver!
  if (line.went) return { to, sent: true, words: `${name} was asked again at ${clock(line.createdAt)}. One reminder in ten minutes is enough.` }
  // What did not go out is no reminder: the next press may try again.
  const forget = () => prisma.poEventLog.deleteMany({ where: { id: line.id } })
  const mail = await notifyApprover(id).catch(async (error: unknown) => { await forget(); throw error })
  if (!mail.emailDelivery.sent) await forget()
  return { to, sent: mail.emailDelivery.sent, words: mail.emailDelivery.sent ? `${name} was asked again.` : mail.emailDelivery.dryRun ? 'Not mailed: sending is off on this server.' : `The mail to ${name} did not go out. Ask them another way.` }
}

/** The mail again, to an order that was sent or whose first mail failed. */
export async function sendAgain(id: string, options: { actor: string | null; emailTo?: string | null }): Promise<MailResult> {
  if (options.emailTo !== undefined) await prisma.purchaseOrder.update({ where: { id }, data: { emailTo: options.emailTo } })
  // A change they do not know yet goes out as a change, not as a first order; then it waits for their yes.
  const open = await prisma.purchaseOrderRevision.findFirst({ where: { purchaseOrderId: id, status: 'APPLIED', purchaseOrder: { status: { in: ['SUBMITTED', 'ACKNOWLEDGED', 'CONFIRMED', 'PARTIAL'] } } }, orderBy: { version: 'desc' }, select: { id: true, reason: true } })
  const mail = await mailOrder(id, { actor: options.actor, ...(open ? { kind: 'CHANGE' as const, reason: open.reason } : {}) })
  if (mail.state === 'SENT' && open) await prisma.purchaseOrderRevision.updateMany({ where: { id: open.id, status: 'APPLIED' }, data: { status: 'SUPPLIER_NOTIFIED', supplierNotifiedAt: new Date() } })
  else if (mail.state === 'SENT') await markAsSent(id, options.actor)
  return mail
}

/** The link to copy. Makes one when there is none (an approved order that never left). Mails nothing. `toAnswer`: nothing leaves, an answer is written down. */
export async function orderLink(id: string, actor: string | null, options: { toAnswer?: boolean } = {}): Promise<{ link: string; until: string }> {
  return prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM "PurchaseOrder" WHERE id = ${id} FOR UPDATE`
    const po = await tx.purchaseOrder.findUnique({ where: { id }, select: { id: true, poNumber: true, status: true, deletedAt: true, supplierId: true, expectedDeliveryDate: true, supplierAckToken: true, supplierAckExpiresAt: true, items: { select: { sku: true, quantityOrdered: true, unitCostCents: true, freeOfCharge: true } } } })
    if (!po) throw new BuyingError('NOT_FOUND', 'This order is not there any more.', 404)
    if (po.deletedAt) throw new BuyingError('IN_BIN', `${po.poNumber} is in the bin. Restore it first.`)
    if (!po.supplierId) throw new BuyingError('NO_SUPPLIER', `${po.poNumber} has no supplier yet. Pick one first.`)
    if (!canMail('ORDER', po.status)) throw new BuyingError('NOT_READY', po.status === 'DRAFT' || po.status === 'REVIEW' ? `${po.poNumber} is not approved yet. Approve it first: the link shows it to the supplier.` : `${po.poNumber} has no link: it is ${po.status.toLowerCase()}.`)
    if (!options.toAnswer) assertPriced(po.poNumber, po.items)
    if (!options.toAnswer && po.status === 'APPROVED') assertDayAhead(po.poNumber, po.expectedDeliveryDate)
    const now = new Date()
    if (po.supplierAckToken && po.supplierAckExpiresAt && po.supplierAckExpiresAt > now) return { link: linkOf(po.supplierAckToken), until: po.supplierAckExpiresAt.toISOString() }
    const { token, until } = await giveLink(tx, po, now)
    await tx.supplierComm.create({ data: { supplierId: po.supplierId, purchaseOrderId: id, channel: 'LINK', direction: 'OUT', kind: 'ORDER', body: 'A link to the order was made, to send by hand.', byUserId: actor, linkHash: linkHash(token) } })
    return { link: linkOf(token), until: until.toISOString() }
  })
}
