/**
 * SR.4 — our review e-mail after a purchase, in the five languages of our texts for buyers. Polite in each.
 *
 * Only for orders of our own shop. Amazon asks its buyers itself (Solicitations API, D.7): an e-mail of ours to them breaks its rules.
 * eBay buyers get none from Nexus (Owner, 2026-10-27): eBay asks them for feedback itself.
 *
 * Neutral by rule (Owner, 2026-10-27; CHANNEL-FACTS 5a, 5b, 6): every buyer is asked the same way for an honest review. The text never
 * asks for a positive one and never sends an unhappy buyer to us "before" a review; the support address in the footer is about the order.
 *
 * The words are the rule's own subject and text for that language, when it has one that passes the check; else the standard text
 * (@nexus/shared/review-request-text). Both stand in the same frame: the mark of the business, the review button only when there is a
 * review page (never a dead `#` link), the link that stops these mails, and why the buyer got it.
 *
 * renderReviewRequestEmail() is the same e-mail for the Preview (no send). On a server that does not send e-mail the transport answers
 * a dry run.
 */
import { checkRequestText, fillRequestText, requestTextSegments, STANDARD_REQUEST_TEXT, type RequestText, type RequestTextLanguage } from '@nexus/shared/review-request-text'
import { sendEmail } from '../email/transport.js'
import { resolveBusinessIdentity, type BusinessIdentity } from '../business-identity.service.js'
import { firstNameOf } from '../messages/automation/rule-text.js'

export interface ReviewEmailContext {
  to: string
  customerName: string | null
  /** As the buyer knows it (orders/number-for-buyer.ts). */
  channelOrderId: string | null
  channel: string
  marketplace: string | null
  /** The product bought (the first of the order), already in the buyer's language when the shop has its name there. */
  productName: string | null
  productType: string | null
  /** Where the buyer leaves the review (review-links.service.ts): the business's own shop; null = no button. */
  reviewUrl: string | null
  locale?: RequestTextLanguage
  /** N3 — the asking rule's own subject and text for this language (null/absent = the standard text); the sender reads it with `ruleTextFor`. */
  ruleText?: RequestText | null
  /** Where the link that stops these mails leads; none in a preview. */
  unsubscribeUrl?: string | null
  /** The same key for each try of one request: the mail service sends it once, also when its answer was lost. */
  onceKey?: string
}

// ── What a buyer can judge ────────────────────────────────────────────────

type ByLanguage = Record<RequestTextLanguage, string>
/** The type of a product as our catalogue writes it, Italian or English. "Outerwear" is no jacket: it says nothing. */
const ASPECTS: ReadonlyArray<{ of: RegExp | null; words: ByLanguage }> = [
  { of: /casco|helmet/, words: { it: 'la protezione e la comodità del casco', de: 'den Schutz und den Komfort des Helms', fr: 'la protection et le confort du casque', es: 'la protección y la comodidad del casco', en: 'the protection and comfort of the helmet' } },
  { of: /giacca|giubbotto|jacket/, words: { it: 'la vestibilità e la protezione della giacca', de: 'die Passform und den Schutz der Jacke', fr: 'la coupe et la protection du blouson', es: 'el ajuste y la protección de la chaqueta', en: 'the fit and protection of the jacket' } },
  { of: /guant|glove/, words: { it: 'la sensibilità al manubrio e la protezione dei guanti', de: 'das Gefühl am Lenker und den Schutz der Handschuhe', fr: 'le toucher au guidon et la protection des gants', es: 'el tacto en el manillar y la protección de los guantes', en: 'the grip feel and protection of the gloves' } },
  { of: /stival|scarpe|boot/, words: { it: 'la comodità e la protezione degli stivali', de: 'den Komfort und den Schutz der Stiefel', fr: 'le confort et la protection des bottes', es: 'la comodidad y la protección de las botas', en: 'the comfort and protection of the boots' } },
  { of: /pantalon|trouser|pants/, words: { it: 'la vestibilità e la protezione dei pantaloni', de: 'die Passform und den Schutz der Hose', fr: 'la coupe et la protection du pantalon', es: 'el ajuste y la protección del pantalón', en: 'the fit and protection of the trousers' } },
  { of: /combinat|\bsuit/, words: { it: 'la comodità e la protezione della tuta', de: 'den Komfort und den Schutz der Kombi', fr: 'le confort et la protection de la combinaison', es: 'la comodidad y la protección del mono', en: 'the comfort and protection of the suit' } },
  { of: null, words: { it: 'la qualità e la comodità del prodotto', de: 'die Qualität und den Komfort des Artikels', fr: 'la qualité et le confort de l’article', es: 'la calidad y la comodidad del producto', en: 'the quality and comfort of the product' } },
]
const aspectsOf = (productType: string | null, language: RequestTextLanguage): string => {
  const type = (productType ?? '').toLowerCase()
  return ASPECTS.find((a) => !a.of || a.of.test(type))!.words[language]
}

// ── The frame ─────────────────────────────────────────────────────────────

const FRAME: Record<RequestTextLanguage, { tagline: string; product: string; button: string; stop: string; why: (brand: string, order: string | null) => string; ask: string }> = {
  it: { tagline: 'Abbigliamento da moto', product: 'il suo acquisto', button: 'Lasci una recensione', stop: 'Annulli l’iscrizione', why: (b, o) => `Ha ricevuto questa e-mail perché ha acquistato da ${b}${o ? ` (ordine ${o})` : ''}.`, ask: 'Per domande sul suo ordine scriva a' },
  de: { tagline: 'Motorradbekleidung', product: 'Ihre Bestellung', button: 'Bewertung schreiben', stop: 'Abmelden', why: (b, o) => `Sie erhalten diese E-Mail, weil Sie bei ${b} eingekauft haben${o ? ` (Bestellung ${o})` : ''}.`, ask: 'Fragen zu Ihrer Bestellung? Schreiben Sie an' },
  fr: { tagline: 'Équipement moto', product: 'votre commande', button: 'Laisser un avis', stop: 'Se désinscrire', why: (b, o) => `Vous recevez cet e-mail parce que vous avez acheté chez ${b}${o ? ` (commande ${o})` : ''}.`, ask: 'Une question sur votre commande ? Écrivez à' },
  es: { tagline: 'Ropa de moto', product: 'su pedido', button: 'Escribir una reseña', stop: 'Darse de baja', why: (b, o) => `Recibe este correo porque ha comprado en ${b}${o ? ` (pedido ${o})` : ''}.`, ask: '¿Alguna pregunta sobre su pedido? Escriba a' },
  // The English lines already say "your".
  en: { tagline: 'Motorcycle gear', product: 'purchase', button: 'Leave a review', stop: 'Unsubscribe', why: (b, o) => `You received this e-mail because you bought from ${b}${o ? ` (order ${o})` : ''}.`, ask: 'Questions about your order? Write to' },
}

const escapeHtml = (value: string) =>
  value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')

/** O3 — as `identity`, the business the order belongs to (the first business keeps its tagline and its Italian support address). Pure: no send, no database. */
export function renderReviewRequestEmail(ctx: ReviewEmailContext, identity: BusinessIdentity): { subject: string; html: string; text: string } {
  const language = ctx.locale ?? 'it'
  const w = FRAME[language]
  // A stored text that does not pass the check is never sent.
  const own = ctx.ruleText && checkRequestText(ctx.ruleText).length === 0 ? ctx.ruleText : STANDARD_REQUEST_TEXT[language]
  const values = { firstName: firstNameOf(ctx.customerName), product: ctx.productName ?? w.product, aspects: aspectsOf(ctx.productType, language) }
  const subject = fillRequestText(own.subject, values).replace(/\s+/g, ' ').trim()
  const support = identity.supportEmail
  const why = w.why(identity.brandName, ctx.channelOrderId)
  const reviewHref = ctx.reviewUrl ? escapeHtml(ctx.reviewUrl) : null
  const stopHref = ctx.unsubscribeUrl ? escapeHtml(ctx.unsubscribeUrl) : null
  // Escaped, then the buyer's and the catalogue's words filled in escaped, line breaks kept.
  const words = (t: string) => escapeHtml(fillRequestText(t, values)).replace(/\n/g, '<br>')
  const segments = requestTextSegments(own.body)
  const body = segments.map((seg) => {
    if (seg.kind === 'button') {
      return reviewHref
        ? `
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0">
    <tr><td align="center" style="padding:8px 0 24px">
      <a href="${reviewHref}" style="display:inline-block;background:#e63946;color:#ffffff;font-size:15px;font-weight:bold;padding:14px 32px;border-radius:6px;text-decoration:none">
        ${w.button} →
      </a>
    </td></tr>
    </table>`
        : ''
    }
    const inner = seg.pieces.map((p) => (p.kind === 'text'
      ? words(p.text)
      : stopHref ? `<a href="${stopHref}" style="color:#666">${w.stop}</a>` : `<span style="text-decoration:underline">${w.stop}</span>`)).join('')
    return seg.footer
      ? `
    <p style="color:#666;font-size:12px;line-height:1.5;margin:0 0 8px">${inner}</p>`
      : `
    <p style="color:#333;font-size:16px;line-height:1.6;margin:0 0 16px">${inner}</p>`
  }).join('')
  const html = `<!DOCTYPE html>
<html lang="${language}">
<head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${escapeHtml(subject)}</title>
</head>
<body style="margin:0;padding:0;background:#f5f5f5;font-family:Arial,sans-serif">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0">
<tr><td align="center" style="padding:32px 16px">
<table role="presentation" width="600" style="width:100%;max-width:600px;overflow-wrap:anywhere;word-break:break-word;background:#ffffff;border-radius:8px;overflow:hidden">
  <tr><td style="background:#1a1a2e;padding:24px 32px;text-align:center">
    <span style="color:#ffffff;font-size:22px;font-weight:bold;letter-spacing:2px">${escapeHtml(identity.brandMark)}</span>
    ${identity.xavia ? `<span style="color:#9b8ea8;font-size:12px;display:block;margin-top:4px">${w.tagline}</span>` : ''}
  </td></tr>
  <tr><td style="padding:32px">${body}
    <p style="color:#666;font-size:12px;line-height:1.5;margin:24px 0 0;border-top:1px solid #eee;padding-top:16px">
      ${escapeHtml(why)}
      ${w.ask} <a href="mailto:${escapeHtml(support)}" style="color:#c62828">${escapeHtml(support)}</a>.
    </p>
  </td></tr>
</table>
</td></tr>
</table>
</body></html>`
  const text = segments.flatMap((seg) => {
    if (seg.kind === 'button') return ctx.reviewUrl ? [`${w.button}: ${ctx.reviewUrl}`] : []
    const line = seg.pieces.map((p) => (p.kind === 'text' ? fillRequestText(p.text, values) : ctx.unsubscribeUrl ? `${w.stop}: ${ctx.unsubscribeUrl}` : w.stop)).join('').trim()
    return line ? [line] : []
  }).join('\n\n')
  return { subject, html, text: `${text}\n\n${why} ${w.ask} ${support}.` }
}

export async function sendReviewRequestEmail(ctx: ReviewEmailContext): Promise<{
  ok: boolean
  dryRun: boolean
  error?: string
  suppressed?: boolean
}> {
  // RV.9.5 — Suppression check before sending.
  const { isEmailSuppressed, unsubscribeTokenFor } = await import('./email-suppression.service.js')
  const sup = await isEmailSuppressed(ctx.to, 'review-request')
  if (sup.suppressed) {
    return { ok: false, dryRun: false, suppressed: true, error: `suppressed (${sup.source})` }
  }
  // O3 — sent as the business the order belongs to; refused (nothing sent) when it has no identity for buyers.
  const found = await resolveBusinessIdentity()
  if (found.ok === false) return { ok: false, dryRun: false, error: found.reason }
  const identity = found.identity
  const webBase = (process.env.NEXUS_WEB_URL ?? 'https://nexus-commerce-web.up.railway.app').replace(/\/$/, '')
  const unsubUrl = `${webBase}/api/email/unsubscribe?token=${unsubscribeTokenFor(ctx.to)}&channel=review-request&lang=${ctx.locale ?? 'it'}`
  const rendered = renderReviewRequestEmail({ ...ctx, unsubscribeUrl: unsubUrl }, identity)
  const result = await sendEmail({
    to: ctx.to,
    subject: rendered.subject,
    html: rendered.html,
    text: rendered.text,
    tag: 'review-request',
    ...(ctx.onceKey ? { idempotencyKey: ctx.onceKey } : {}),
    ...(identity.emailFrom ? { from: identity.emailFrom } : {}),
    headers: {
      'List-Unsubscribe': `<${unsubUrl}>, <mailto:${identity.unsubscribeEmail}?subject=unsubscribe>`,
      'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click',
    },
  })
  return { ok: result.ok, dryRun: result.dryRun, error: result.error }
}
