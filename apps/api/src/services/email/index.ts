/**
 * O.30 — Customer-facing email notifications.
 *
 * Sends transactional emails (shipped / delivered / exception) for
 * direct-channel orders (Shopify, Woo). Marketplace channels (Amazon,
 * eBay) keep using the marketplace's own emails — sending duplicates
 * would degrade the customer experience.
 *
 * Templates live here. Provider HTTP + dryRun gate live in
 * `transport.ts` (TECH_DEBT #51 consolidation, 2026-05-08).
 *
 * Env knobs (read in transport.ts):
 *   NEXUS_ENABLE_OUTBOUND_EMAILS=true|false   default 'false'
 *   RESEND_API_KEY                             when sending real
 *   NEXUS_EMAIL_FROM=Xavia <ship@xavia.it>    sender address
 *   NEXUS_BRANDED_TRACKING_BASE_URL            link template
 */

import type { MessageLanguage } from '@nexus/shared/message-language'
import { resolveTrackingUrl } from '../carriers.service.js'
import { firstNameOf } from '../messages/automation/rule-text.js'
import { sendEmail, __test as transportTest, type SendResult } from './transport.js'
import { resolveBusinessIdentity, xaviaIdentity, type BusinessIdentity } from '../business-identity.service.js'

export type EmailKind = 'shipped' | 'delivered' | 'exception'

export interface ShipmentEmailContext {
  to: string
  customerName: string
  orderId: string
  orderChannelId: string
  trackingNumber: string | null
  trackingUrl: string | null
  carrier: string
  estimatedDelivery: string | null
  destinationCity: string | null
  /** App-side branded tracking URL (with /track/[number] route). */
  brandedTrackingUrl: string | null
  /** The language of the buyer (`buyerLanguageOf`). */
  locale?: MessageLanguage
}

export type { SendResult } from './transport.js'

export class EmailError extends Error {
  constructor(
    message: string,
    public readonly status: number,
    public readonly response?: unknown,
  ) {
    super(message)
    this.name = 'EmailError'
  }
}

const escapeHtml = (value: string) =>
  value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')

interface MailWords {
  /** How a day is written. */
  dates: string
  /** `name` comes with its space, or is empty. */
  greet: (name: string) => string
  subject: Record<EmailKind, (brand: string, order: string) => string>
  /** `place` = the town, or empty. */
  body: Record<EmailKind, (place: string, carrier: string) => string>
  follow: string
  day: string
  about: (order: string) => string
  ask: string
}
/** Polite in every language (lei, Sie, vous, usted), like all our texts for a buyer. No promise about a day that nobody knows. */
const WORDS: Record<MessageLanguage, MailWords> = {
  it: {
    dates: 'it-IT', greet: (n) => `Buongiorno${n},`,
    subject: { shipped: (b, o) => `Il suo ordine ${b} è in viaggio · ${o}`, delivered: (b, o) => `Il suo ordine ${b} è stato consegnato · ${o}`, exception: (_b, o) => `Aggiornamento sulla consegna del suo ordine · ${o}` },
    body: { shipped: (p, c) => `Buone notizie: il suo ordine è stato spedito${p && ` a ${p}`} con ${c}.`, delivered: (p) => `Il suo ordine è stato consegnato${p && ` a ${p}`}. Speriamo che le piaccia!`, exception: () => 'C’è un problema con la consegna del suo ordine. Stiamo verificando e la informiamo appena ne sappiamo di più.' },
    follow: 'Segua il pacco', day: 'Consegna prevista', about: (o) => `Questa e-mail riguarda il suo ordine ${o}.`, ask: 'Domande? Scriva a',
  },
  de: {
    dates: 'de-DE', greet: (n) => `Guten Tag${n},`,
    subject: { shipped: (b, o) => `Ihre Bestellung bei ${b} ist unterwegs · ${o}`, delivered: (b, o) => `Ihre Bestellung bei ${b} wurde zugestellt · ${o}`, exception: (_b, o) => `Neues zur Lieferung Ihrer Bestellung · ${o}` },
    body: { shipped: (p, c) => `gute Nachricht: Ihre Bestellung ist mit ${c} unterwegs${p && ` nach ${p}`}.`, delivered: (p) => `Ihre Bestellung wurde${p && ` in ${p}`} zugestellt. Wir hoffen, dass sie Ihnen gefällt!`, exception: () => 'bei der Lieferung Ihrer Bestellung gibt es ein Problem. Wir prüfen es und melden uns, sobald wir mehr wissen.' },
    follow: 'Paket verfolgen', day: 'Voraussichtliche Lieferung', about: (o) => `Diese E-Mail gehört zu Ihrer Bestellung ${o}.`, ask: 'Fragen? Schreiben Sie an',
  },
  fr: {
    dates: 'fr-FR', greet: (n) => `Bonjour${n},`,
    subject: { shipped: (b, o) => `Votre commande ${b} est en route · ${o}`, delivered: (b, o) => `Votre commande ${b} a été livrée · ${o}`, exception: (_b, o) => `Des nouvelles de la livraison de votre commande · ${o}` },
    body: { shipped: (p, c) => `Bonne nouvelle : votre commande est en route${p && ` vers ${p}`} avec ${c}.`, delivered: (p) => `Votre commande a été livrée${p && ` à ${p}`}. Nous espérons qu’elle vous plaira !`, exception: () => 'Il y a un problème avec la livraison de votre commande. Nous vérifions et nous vous informons dès que nous en savons plus.' },
    follow: 'Suivre le colis', day: 'Livraison prévue', about: (o) => `Cet e-mail concerne votre commande ${o}.`, ask: 'Une question ? Écrivez à',
  },
  es: {
    dates: 'es-ES', greet: (n) => `Hola${n}:`,
    subject: { shipped: (b, o) => `Su pedido de ${b} está en camino · ${o}`, delivered: (b, o) => `Su pedido de ${b} se ha entregado · ${o}`, exception: (_b, o) => `Novedades sobre la entrega de su pedido · ${o}` },
    body: { shipped: (p, c) => `Buenas noticias: su pedido está en camino${p && ` a ${p}`} con ${c}.`, delivered: (p) => `Su pedido se ha entregado${p && ` en ${p}`}. ¡Esperamos que le guste!`, exception: () => 'Hay un problema con la entrega de su pedido. Lo estamos comprobando y le informaremos en cuanto sepamos más.' },
    follow: 'Seguir el paquete', day: 'Entrega prevista', about: (o) => `Este correo es sobre su pedido ${o}.`, ask: '¿Alguna pregunta? Escriba a',
  },
  en: {
    dates: 'en-GB', greet: (n) => `Hello${n},`,
    subject: { shipped: (b, o) => `Your ${b} order is on its way · ${o}`, delivered: (b, o) => `Your ${b} order has been delivered · ${o}`, exception: (b, o) => `Update on your ${b} order delivery · ${o}` },
    body: { shipped: (p, c) => `Good news: your order is on its way${p && ` to ${p}`} with ${c}.`, delivered: (p) => `Your order has been delivered${p && ` in ${p}`}. We hope you like it!`, exception: () => 'There is a problem with the delivery of your order. We are looking into it and will tell you as soon as we know more.' },
    follow: 'Track your parcel', day: 'Expected delivery', about: (o) => `This e-mail is about your order ${o}.`, ask: 'Questions? Write to',
  },
}

/** O3 — rendered as `identity`, the business the order belongs to. What a buyer or a carrier wrote is escaped. */
function render(
  kind: EmailKind,
  ctx: ShipmentEmailContext,
  identity: BusinessIdentity,
): { subject: string; html: string; text: string } {
  const language = ctx.locale ?? 'it', w = WORDS[language]
  const brandName = identity.brandName
  const brand = escapeHtml(identity.brandName)
  const support = escapeHtml(identity.supportEmail)
  const trackUrl =
    ctx.brandedTrackingUrl
    ?? ctx.trackingUrl
    ?? (ctx.trackingNumber ? resolveTrackingUrl(ctx.carrier, ctx.trackingNumber) : null)
  const first = firstNameOf(ctx.customerName)
  const greet = w.greet(first && ` ${first}`)
  const subject = w.subject[kind](brandName, ctx.orderChannelId)
  const body = w.body[kind](ctx.destinationCity?.trim() ?? '', ctx.carrier)

  const cta = trackUrl
    ? `<a href="${escapeHtml(trackUrl)}" style="display:inline-block;background:#2563eb;color:#fff;padding:10px 18px;border-radius:6px;text-decoration:none;font-family:Inter,-apple-system,sans-serif;">${w.follow}</a>`
    : ''

  const eta =
    ctx.estimatedDelivery && kind === 'shipped'
      ? `<p style="font-size:14px;color:#475569;">${w.day}: ${new Date(ctx.estimatedDelivery).toLocaleDateString(w.dates, { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'Europe/Rome' })}</p>`
      : ''

  const tracking = ctx.trackingNumber
    ? `<p style="font-size:13px;color:#64748b;font-family:monospace;">${escapeHtml(ctx.carrier)} · ${escapeHtml(ctx.trackingNumber)}</p>`
    : ''

  const unsubFooter = `<p style="font-size:11px;color:#94a3b8;margin-top:24px;">${escapeHtml(w.about(ctx.orderChannelId))} ${w.ask} <a href="mailto:${support}" style="color:#2563eb;">${support}</a>.</p>`

  const html = `<!doctype html>
<html lang="${language}"><body style="margin:0;padding:0;background:#f8fafc;">
<table cellpadding="0" cellspacing="0" border="0" width="100%" style="background:#f8fafc;padding:32px 16px;">
  <tr><td align="center">
    <table cellpadding="0" cellspacing="0" border="0" width="560" style="width:100%;max-width:560px;overflow-wrap:anywhere;word-break:break-word;background:#fff;border-radius:8px;border:1px solid #e2e8f0;padding:32px;font-family:Inter,-apple-system,sans-serif;color:#0f172a;">
      <tr><td>
        <div style="font-size:22px;font-weight:700;color:#0f172a;margin-bottom:24px;">${brand}</div>
        <p style="font-size:16px;margin:0 0 12px 0;">${escapeHtml(greet)}</p>
        <p style="font-size:16px;margin:0 0 20px 0;">${escapeHtml(body)}</p>
        ${eta}
        ${tracking}
        <div style="margin:24px 0;">${cta}</div>
        ${unsubFooter}
      </td></tr>
    </table>
  </td></tr>
</table>
</body></html>`

  const text = `${greet}\n\n${body}\n\n${ctx.trackingNumber ? `${ctx.carrier} · ${ctx.trackingNumber}\n` : ''}${trackUrl ? `${trackUrl}\n\n` : ''}— ${brandName}`

  return { subject, html, text }
}

/**
 * Send a shipment-related email. dryRun (default) returns success
 * without HTTP; real mode delegates to the shared `sendEmail()`
 * transport.
 */
export async function sendShipmentEmail(
  kind: EmailKind,
  ctx: ShipmentEmailContext,
): Promise<SendResult> {
  // O3 — sent as the business the order belongs to; refused (nothing sent) when it has no identity for buyers.
  const found = await resolveBusinessIdentity()
  if (found.ok === false) return { ok: false, provider: 'mock', dryRun: false, error: found.reason }
  const { subject, html, text } = render(kind, ctx, found.identity)
  return sendEmail({
    to: ctx.to,
    subject,
    html,
    text,
    tag: `shipment-${kind}`,
    ...(found.identity.emailFrom ? { from: found.identity.emailFrom } : {}),
  })
}

export const __test = {
  isReal: transportTest.isReal,
  /** The legacy runner renders as Xavia. */
  render: (kind: EmailKind, ctx: ShipmentEmailContext, identity: BusinessIdentity = xaviaIdentity()) => render(kind, ctx, identity),
}
