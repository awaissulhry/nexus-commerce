/**
 * MCP full control 07 O11 — the one door for writing to a buyer: `prepareBuyerMessage` (what would be sent, or why
 * not) and `sendBuyerMessage` (one BuyerMessage row per send, then the send, then the outcome on the row and a
 * `customer.message.sent` event with ids, channel, route and outcome only).
 *
 *   - Route per channel (decision O-2): Amazon and eBay buyers are written to only through Amazon's and eBay's own
 *     messaging (O15, marketplace-messaging.service: through the gateway, each behind its own switch) — Amazon only in
 *     its own message kinds (a template), no links; Shopify, Etsy, WooCommerce and own-shop orders get an e-mail.
 *   - The business's own identity (O3, business-identity.service): its name, contact and sender; an e-mail is refused without
 *     one. Amazon and eBay carry the message themselves: there the name of the business is enough.
 *   - Language of the buyer's market, else of the country the parcel goes to (Italian, German, French, Spanish, English),
 *     a template or a free text.
 *   - Suppression of e-mails (an opted-out buyer is refused), and one text check for every route, the one the Messages page
 *     uses (@nexus/shared/message-check): what a channel forbids is refused, the rest is a warning in the preview.
 *   - Every message stands in a chat of the Messages area (services/messages/thread-store.ts); how a send ends is written
 *     in one place (services/messages/send.service.ts, `finishSend`).
 *   - Each route is a dry run until its switch is on ("Answers from Nexus go out", Messages › Settings; where nobody pressed it, the
 *     server's lines as before: messages/message-ways.ts, `claudeMayWrite`); the preview says which.
 *
 * Everything runs in the caller's business. The preview (prepare) never names the buyer beyond a first name and a
 * masked e-mail (decision O-1).
 */

import prisma from '../../db.js'
import { mailsHeldWords, sendEmail, sendsAs } from '../email/transport.js'
import { isEmailSuppressed } from '../reviews/email-suppression.service.js'
import { resolveBusinessIdentity, resolveMarketplaceIdentity, type BusinessIdentity } from '../business-identity.service.js'
import { maskBuyer } from '../orders/buyer-mask.js'
import { shipToCountryOf } from '../orders/ship-to.js'
import type { LintIssue } from './message-lint.js'
import { AMAZON_QUESTION_KIND, amazonKindFor, amazonMessagingMode, ebayMessagingMode, sendAmazonMessage, sendEbayMemberMessage } from './marketplace-messaging.service.js'
import { amazonMarketplaceIdFor } from '../reviews/amazon-solicitations.service.js'
import { checkMessage } from '@nexus/shared/message-check'
import { readNumberForBuyer } from '../orders/number-for-buyer.js'
import { languageOfPlace, MESSAGE_LANGUAGES, type MessageLanguage } from '@nexus/shared/message-language'
import { withoutPerson } from '@nexus/shared/message-privacy'
import { firstNameOf } from '../messages/automation/rule-text.js'
import { claudeMayWrite, isStopped, readSwitches } from '../messages/message-ways.js'
import { ensureThreadForOrder, recount } from '../messages/thread-store.js'
import { finishSend } from '../messages/send-outcome.js'
import { saidAlready, SAID_ALREADY } from '../messages/send.service.js'
import { REFUSAL_WORDS } from '@nexus/shared/messages'
import { threadChanged } from '../message-events.service.js'

export { MESSAGE_LANGUAGES, type MessageLanguage }
export type MessageRoute = 'EMAIL' | 'AMAZON' | 'EBAY'

/** The suppression list's channel for these messages (unchanged since ACP.3b). */
export const BUYER_MESSAGE_SUPPRESSION_CHANNEL = 'agent-customer-message'

/**
 * Ready-made messages in the five languages: {orderNumber} and {brand} are filled in, and {this} says where the buyer
 * reads it ("this e-mail" by mail, "this message" on a marketplace); a free `message` is added below the template.
 */
export const MESSAGE_TEMPLATES: Record<string, { label: string } & Record<MessageLanguage, string>> = {
  'shipping-update': {
    label: 'Your order is on its way soon',
    it: 'Il suo ordine {orderNumber} è in preparazione e partirà a breve. Le scriveremo appena lo affidiamo al corriere.',
    en: 'Your order {orderNumber} is being prepared and will leave shortly. We will write as soon as it is with the carrier.',
    de: 'Ihre Bestellung {orderNumber} wird vorbereitet und in Kürze versendet. Wir schreiben Ihnen, sobald das Paket beim Paketdienst ist.',
    fr: 'Votre commande {orderNumber} est en préparation et partira bientôt. Nous vous écrirons dès que le colis sera chez le transporteur.',
    es: 'Su pedido {orderNumber} se está preparando y saldrá en breve. Le escribiremos en cuanto lo tenga el transportista.',
  },
  'delay-apology': {
    label: 'Sorry, a short delay',
    it: 'Ci scusiamo: il suo ordine {orderNumber} partirà con qualche giorno di ritardo. Grazie per la pazienza.',
    en: 'We are sorry: your order {orderNumber} will leave a few days later than planned. Thank you for your patience.',
    de: 'Es tut uns leid: Ihre Bestellung {orderNumber} wird einige Tage später versendet als geplant. Vielen Dank für Ihre Geduld.',
    fr: 'Nous sommes désolés : votre commande {orderNumber} partira avec quelques jours de retard. Merci de votre patience.',
    es: 'Lo sentimos: su pedido {orderNumber} saldrá unos días más tarde de lo previsto. Gracias por su paciencia.',
  },
  'address-check': {
    label: 'Please confirm your address',
    it: 'Per spedire il suo ordine {orderNumber} ci serve una conferma dell’indirizzo di consegna. Può rispondere a {this}?',
    en: 'To ship your order {orderNumber} we need you to confirm the delivery address. Could you reply to {this}?',
    de: 'Um Ihre Bestellung {orderNumber} zu versenden, brauchen wir eine Bestätigung der Lieferadresse. Können Sie auf {this} antworten?',
    fr: 'Pour expédier votre commande {orderNumber}, nous avons besoin que vous confirmiez l’adresse de livraison. Pouvez-vous répondre à {this} ?',
    es: 'Para enviar su pedido {orderNumber} necesitamos que confirme la dirección de entrega. ¿Puede responder a {this}?',
  },
}
/** Where the buyer reads the message: by e-mail, or in the marketplace's own messages. */
const THIS: Record<MessageLanguage, [mail: string, message: string]> = {
  it: ['questa email', 'questo messaggio'], en: ['this e-mail', 'this message'], de: ['diese E-Mail', 'diese Nachricht'], fr: ['cet e-mail', 'ce message'], es: ['este correo', 'este mensaje'],
}
const SUBJECT: Record<MessageLanguage, (brand: string) => string> = {
  it: (brand) => `Un messaggio sul suo ordine ${brand}`, en: (brand) => `A message about your ${brand} order`, de: (brand) => `Eine Nachricht zu Ihrer Bestellung bei ${brand}`,
  fr: (brand) => `Un message sur votre commande ${brand}`, es: (brand) => `Un mensaje sobre su pedido en ${brand}`,
}
export const MESSAGE_TEMPLATE_IDS = Object.keys(MESSAGE_TEMPLATES) as [string, ...string[]]

/** How a channel's buyers are written to (O-2). */
export function routeFor(channel: string): MessageRoute {
  if (channel === 'AMAZON') return 'AMAZON'
  if (channel === 'EBAY') return 'EBAY'
  return 'EMAIL'
}

/** The language a buyer is written to: the market's, else the country the parcel goes to, else English. */
export function languageFor(marketplace: string | null | undefined, country?: string | null): MessageLanguage {
  return languageOfPlace(marketplace, country)
}

export async function emailMode(): Promise<string> {
  const held = await mailsHeldWords() ?? (await claudeMayWrite('EMAIL') ? null : 'Answers from Nexus are off for your own shop (Messages › Settings).')
  return held ? `dry run: no e-mail is sent. ${held}` : 'live: the e-mail is sent'
}

const escapeHtml = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')

export interface MessageRequest {
  orderId: string
  template?: string
  message?: string
  language?: MessageLanguage
}

export interface MessagePlan {
  order: { id: string; channel: string; marketplace: string | null; channelOrderId: string }
  to: { firstName: string | null; city: string | null; country: string | null; email: string | null }
  route: MessageRoute
  language: MessageLanguage
  template: string | null
  subject: string
  body: string
  lint: LintIssue[]
  mode: string
  sendsAs: { name: string; from: string }
  /** Not in the preview: where it goes (the e-mail address, or the marketplace's ids) and the identity it is sent as. */
  internal: {
    email: string | null
    customerName: string
    identity: BusinessIdentity
    amazon?: { amazonOrderId: string; marketplaceId: string; kind: string }
    ebay?: { itemId: string; buyerUserId: string; siteId: string }
  }
}

export type Prepared = { ok: true; plan: MessagePlan } | { ok: false; error: string }

/** What would be sent, or why not. Reads only; changes nothing. */
export async function prepareBuyerMessage(request: MessageRequest): Promise<Prepared> {
  const order = await prisma.order.findFirst({
    where: { id: request.orderId, deletedAt: null },
    select: {
      id: true, channel: true, marketplace: true, channelOrderId: true, customerName: true, customerEmail: true, shippingAddress: true, ebayMetadata: true,
      items: { select: { ebayMetadata: true } },
    },
  })
  if (!order) return { ok: false, error: 'Order not found' }
  const which = `Order ${order.channelOrderId}`
  const route = routeFor(order.channel)
  if (!request.template && !request.message?.trim()) return { ok: false, error: `${which}: name a template or write a message. Nothing was queued.` }
  if (request.template && !MESSAGE_TEMPLATES[request.template]) return { ok: false, error: `${which}: no such template: ${request.template}. Nothing was queued.` }

  // O15 — where the message goes: the marketplace's own messaging for Amazon and eBay buyers, else an e-mail.
  let amazon: MessagePlan['internal']['amazon']
  let ebay: MessagePlan['internal']['ebay']
  if (route === 'AMAZON') {
    const allowed = amazonKindFor(request.template, order.marketplace)
    if ('refusal' in allowed) return { ok: false, error: `${which} is an Amazon order: ${allowed.refusal} Nothing was queued.` }
    const kind = allowed.kind
    const marketplaceId = amazonMarketplaceIdFor(order.marketplace)
    if (!marketplaceId) return { ok: false, error: `${which}: Nexus does not know the Amazon marketplace of market "${order.marketplace ?? 'none'}"; write from Seller Central. Nothing was queued.` }
    amazon = { amazonOrderId: order.channelOrderId, marketplaceId, kind }
  } else if (route === 'EBAY') {
    const buyerUserId = String(((order.ebayMetadata ?? {}) as { buyer?: { username?: unknown } }).buyer?.username ?? '').trim()
    const itemId = order.items.map((item) => String(((item.ebayMetadata ?? {}) as { legacyItemId?: unknown }).legacyItemId ?? '').trim()).find(Boolean) ?? ''
    if (!buyerUserId || !itemId) return { ok: false, error: `${which}: Nexus does not have the eBay buyer or item of this order; write from eBay Messages. Nothing was queued.` }
    let siteId: string
    try {
      siteId = await ebaySiteOf(order)
    } catch {
      return { ok: false, error: `${which}: Nexus does not know the eBay site of market "${order.marketplace ?? 'none'}"; write from eBay Messages. Nothing was queued.` }
    }
    ebay = { itemId, buyerUserId, siteId }
  } else if (!order.customerEmail) {
    return { ok: false, error: `${which} has no buyer e-mail on file. Nothing was queued.` }
  }

  const found = await (route === 'EMAIL' ? resolveBusinessIdentity() : resolveMarketplaceIdentity())
  if (found.ok === false) return { ok: false, error: found.reason }
  const identity = found.identity
  if (route === 'EMAIL') {
    const suppressed = await isEmailSuppressed(order.customerEmail!, BUYER_MESSAGE_SUPPRESSION_CHANNEL)
    if (suppressed.suppressed) return { ok: false, error: `${which}: the buyer has opted out of e-mails (${suppressed.source ?? 'opt-out'}). Nothing was queued.` }
  }
  const language = request.language ?? languageFor(order.marketplace, shipToCountryOf(order))
  // Only a ready text names the order.
  const number = request.template ? await readNumberForBuyer(order) : order.channelOrderId
  const templated = request.template ? MESSAGE_TEMPLATES[request.template][language].replace('{orderNumber}', () => number).replace('{brand}', identity.brandName).replace('{this}', THIS[language][route === 'EMAIL' ? 0 : 1]) : ''
  const body = [templated, request.message?.trim() ?? ''].filter(Boolean).join('\n\n')
  const subject = SUBJECT[language](identity.brandName)
  // One check for every route (what the channel forbids is refused, the rest is a warning). The order's number and the
  // template's own words are fine by it (buyer-message.vitest.test.ts).
  // Only Amazon's question kind needs a question; its other kinds follow the rules of an answer.
  const issues = checkMessage({ text: body, route: amazon && amazon.kind !== AMAZON_QUESTION_KIND ? 'AMAZON_MAIL' : route, language, keep: [number, order.channelOrderId] })
  const blocked = issues.filter((issue) => issue.level === 'block')
  if (blocked.length) return { ok: false, error: `${which}: this cannot go to the buyer. ${blocked.map((issue) => `${issue.words}${issue.match ? ` ("${issue.match}")` : ''}`).join(' ')} Nothing was queued.` }
  const lint: LintIssue[] = issues.map((issue) => ({ severity: 'warn', message: issue.words, ...(issue.match ? { match: issue.match } : {}) }))
  return {
    ok: true,
    plan: {
      order: { id: order.id, channel: order.channel, marketplace: order.marketplace, channelOrderId: order.channelOrderId },
      to: maskBuyer({ name: order.customerName, email: order.customerEmail, address: order.shippingAddress }),
      route,
      language,
      template: request.template ?? null,
      subject,
      body,
      lint,
      mode: await (route === 'AMAZON' ? amazonMessagingMode() : route === 'EBAY' ? ebayMessagingMode() : emailMode()),
      sendsAs: {
        name: identity.brandName,
        from: route === 'AMAZON' ? `Amazon Buyer-Seller Messaging (as "${amazon!.kind}")` : route === 'EBAY' ? 'eBay Messages' : (await sendsAs(identity.emailFrom)).from,
      },
      internal: { email: order.customerEmail, customerName: order.customerName, identity, ...(amazon ? { amazon } : {}), ...(ebay ? { ebay } : {}) },
    },
  }
}

/** eBay stores one market for every order ("EBAY-GLOBAL"): the site is the market's, else the country's, else Italy's. */
async function ebaySiteOf(order: { marketplace: string | null; shippingAddress: unknown }): Promise<string> {
  const { siteIdForMarket } = await import('../ebay-trading-api.service.js')
  for (const market of [order.marketplace, /GLOBAL/i.test(order.marketplace ?? 'GLOBAL') ? shipToCountryOf(order) : null]) {
    try { if (market) return siteIdForMarket(market) } catch { /* Not a site of its own: the next one. */ }
  }
  if (order.marketplace && !/GLOBAL/i.test(order.marketplace)) throw new Error('unknown eBay site')
  return siteIdForMarket('IT')
}

/** `name` comes with its space in front, or empty: nobody is greeted as "customer". */
const MAIL_WORDS: Record<MessageLanguage, { greet: (name: string) => string; footer: string }> = {
  it: { greet: (name) => `Buongiorno${name},`, footer: 'Per domande scriva a' },
  en: { greet: (name) => `Hello${name},`, footer: 'Questions? Write to' },
  de: { greet: (name) => `Guten Tag${name},`, footer: 'Fragen? Schreiben Sie an' },
  fr: { greet: (name) => `Bonjour${name},`, footer: 'Des questions ? Écrivez à' },
  es: { greet: (name) => `Hola${name}:`, footer: '¿Dudas? Escriba a' },
}
/** The e-mail itself, as the business. */
function renderEmail(plan: MessagePlan): { html: string; text: string } {
  const words = MAIL_WORDS[plan.language]
  const first = firstNameOf(plan.internal.customerName)
  const brand = escapeHtml(plan.internal.identity.brandName)
  const support = escapeHtml(plan.internal.identity.supportEmail)
  const greet = words.greet(first && ` ${first}`)
  const footer = `${words.footer} <a href="mailto:${support}" style="color:#2563eb;">${support}</a>.`
  const html = `<!doctype html><html lang="${plan.language}"><body style="margin:0;padding:0;background:#f8fafc;">
<table cellpadding="0" cellspacing="0" border="0" width="100%" style="background:#f8fafc;padding:32px 16px;"><tr><td align="center">
<table cellpadding="0" cellspacing="0" border="0" width="560" style="width:100%;max-width:560px;overflow-wrap:anywhere;word-break:break-word;background:#fff;border-radius:8px;border:1px solid #e2e8f0;padding:32px;font-family:Inter,-apple-system,sans-serif;color:#0f172a;"><tr><td>
<div style="font-size:22px;font-weight:700;margin-bottom:24px;">${brand}</div>
<p style="font-size:16px;margin:0 0 12px 0;">${escapeHtml(greet)}</p>
<p style="font-size:16px;margin:0 0 20px 0;white-space:pre-wrap;">${escapeHtml(plan.body)}</p>
<p style="font-size:11px;color:#94a3b8;margin-top:24px;">${footer}</p>
</td></tr></table></td></tr></table></body></html>`
  const text = `${greet}\n\n${plan.body}\n\n— ${plan.internal.identity.brandName}`
  return { html, text }
}

export interface SendContext {
  sentByUserId: string | null
  via: string
  approvalId?: string | null
}

/** Do the switches keep this mail here? While no mail can leave at all, the mail service says so itself (its own dry run). */
async function mailShut(): Promise<boolean> {
  const switches = await readSwitches()
  return isStopped('EMAIL', switches) || (switches.mails && !(await claudeMayWrite('EMAIL', switches)))
}

/**
 * Sends a prepared message: first its row in the order's chat (SENDING: this call is the only one that may use the wire),
 * then the send (an e-mail is refused again if the buyer opted out meanwhile), then the outcome on the row, the chat and
 * the event (`finishSend`). A crash in between leaves SENDING, which the minute tick turns into "Not sure it went out":
 * never a second send. Returns the row's outcome.
 *
 * NOT_AGAIN: the same words went to this buyer in the last 24 hours (or perhaps went), or another message to them is on its way at this moment.
 * Asked with the chat locked, so of two runs at once one sends: a request that was asked for twice, or approved again after "not sure", writes once.
 */
export async function sendBuyerMessage(plan: MessagePlan, context: SendContext) {
  const row = await prisma.$transaction(async (tx) => {
    const threadId = await ensureThreadForOrder(plan.order.id, tx)
    if (threadId) {
      await tx.$queryRaw`SELECT id FROM "BuyerThread" WHERE id = ${threadId} FOR UPDATE`
      if (await saidAlready(threadId, plan.body, tx)) return { again: SAID_ALREADY }
      if (await tx.buyerMessage.count({ where: { threadId, direction: 'OUT', status: { in: ['QUEUED', 'SENDING'] } } })) return { again: REFUSAL_WORDS.SENDING_ALREADY }
    }
    return tx.buyerMessage.create({
      data: {
        orderId: plan.order.id,
        threadId,
        channel: plan.order.channel,
        route: plan.route,
        template: plan.template,
        channelKind: plan.internal.amazon?.kind ?? null,
        language: plan.language,
        subject: plan.subject,
        body: plan.body,
        status: 'SENDING',
        sendingAt: new Date(),
        attempt: 1,
        sentByUserId: context.sentByUserId,
        via: context.via,
        approvalId: context.approvalId ?? null,
      },
      select: { id: true },
    })
  })
  if ('again' in row) return { messageId: null, outcome: 'NOT_AGAIN' as const, providerRef: null, error: row.again }
  let outcome: 'SENT' | 'DRY_RUN' | 'SUPPRESSED' | 'FAILED' | 'UNKNOWN'
  let providerRef: string | null = null
  let error: string | null = null
  const suppressed = plan.route === 'EMAIL' ? await isEmailSuppressed(plan.internal.email!, BUYER_MESSAGE_SUPPRESSION_CHANNEL) : { suppressed: false, source: null }
  if (plan.internal.amazon) {
    // O15 — Amazon's own messaging, through the gateway.
    const sent = await sendAmazonMessage({ orderId: plan.order.id, ...plan.internal.amazon, text: plan.body })
    ;({ outcome, providerRef, error } = sent)
  } else if (plan.internal.ebay) {
    // O15 — eBay member messages, through the gateway.
    const sent = await sendEbayMemberMessage({ orderId: plan.order.id, ...plan.internal.ebay, subject: plan.subject, body: plan.body })
    ;({ outcome, providerRef, error } = sent)
  } else if (suppressed.suppressed) {
    outcome = 'SUPPRESSED'
    error = `recipient is suppressed (${suppressed.source ?? 'opt-out'})`
  } else if (await mailShut()) {
    outcome = 'DRY_RUN'
  } else {
    const { html, text } = renderEmail(plan)
    const sent = await sendEmail({
      to: plan.internal.email!,
      subject: plan.subject,
      html,
      text,
      tag: BUYER_MESSAGE_SUPPRESSION_CHANNEL,
      ...(plan.internal.identity.emailFrom ? { from: plan.internal.identity.emailFrom } : {}),
    })
    outcome = !sent.ok ? (sent.noAnswer ? 'UNKNOWN' : 'FAILED') : sent.dryRun ? 'DRY_RUN' : 'SENT'
    providerRef = sent.messageId ?? null
    error = sent.ok ? null : sent.error ?? 'email send failed'
  }
  // The words of a mail service or a channel can name the buyer ("Mailbox … does not exist"): no row, approval or log gets them like that.
  const words = error && withoutPerson(error)
  await finishSend(row.id, { outcome, providerRef, words })
  return { messageId: row.id, outcome, providerRef, error: words }
}

/**
 * Does the buyer of this order wait for an answer in a chat? Then a new message about the order talks past them: `answer-buyer` is the way.
 * Ids and the time only, no word of the buyer.
 */
export async function openQuestionOf(orderId: string): Promise<{ chatId: string; since: string } | null> {
  const chat = await prisma.buyerThread.findFirst({ where: { orderId, kind: 'BUYER', deletedAt: null, state: 'TO_ANSWER', answerSince: { not: null } }, orderBy: [{ answerSince: 'asc' }, { id: 'asc' }], select: { id: true, answerSince: true } })
  return chat ? { chatId: chat.id, since: chat.answerSince!.toISOString() } : null
}

/** The preview a person reads (no address, no full name). */
export function publicPlan(plan: MessagePlan) {
  const { internal: _internal, ...visible } = plan
  return visible
}

/**
 * Outbound v2 (ov2/api-buyer-draft) — "Contact buyer" on the Outbound screens SAVES a draft; a person sends it later.
 * The same preparation as a send (route, language, template, suppression, marketplace copy rules: a refusal is the
 * same sentence), then one BuyerMessage row with status DRAFT in the order's chat (no sentByUserId: nobody sent it;
 * `threadId` in the answer opens it: Messages › Drafts) and one AuditLog row
 * 'buyer-message.draft' naming the person who saved it. Never sends: no e-mail, no marketplace call, no event.
 */
export async function saveBuyerMessageDraft(plan: MessagePlan, userId: string) {
  const row = await prisma.$transaction(async (tx) => {
    const threadId = await ensureThreadForOrder(plan.order.id, tx)
    const draft = await tx.buyerMessage.create({
      data: {
        orderId: plan.order.id,
        threadId,
        savedByUserId: userId,
        channelKind: plan.internal.amazon?.kind ?? null,
        channel: plan.order.channel,
        route: plan.route,
        template: plan.template,
        language: plan.language,
        subject: plan.subject,
        body: plan.body,
        status: 'DRAFT',
        sentByUserId: null,
        via: 'app',
      },
      select: { id: true, threadId: true },
    })
    if (threadId) await recount(tx, threadId)
    await tx.auditLog.create({
      data: {
        userId,
        entityType: 'BuyerMessage',
        entityId: draft.id,
        action: 'buyer-message.draft',
        after: { orderId: plan.order.id, channel: plan.order.channel, route: plan.route, template: plan.template, language: plan.language },
      },
    })
    return draft
  })
  if (row.threadId) threadChanged(row.threadId)
  return { id: row.id, threadId: row.threadId, status: 'DRAFT' as const, ...publicPlan(plan) }
}

/** One order's buyer messages (drafts and sends), newest first; null when the order is not in this business. */
export async function listBuyerMessages(orderId: string) {
  const order = await prisma.order.findFirst({ where: { id: orderId, deletedAt: null }, select: { id: true } })
  if (!order) return null
  return prisma.buyerMessage.findMany({
    where: { orderId },
    orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    select: {
      id: true, channel: true, route: true, template: true, language: true, subject: true, body: true, status: true,
      error: true, sentByUserId: true, via: true, createdAt: true, sentAt: true,
    },
  })
}
