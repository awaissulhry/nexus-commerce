/**
 * RV.6.3 / RV.9.3 — "How was it?" sentiment check email.
 *
 * Two big buttons. Happy → a thank-you page; unhappy → "What went wrong?", which
 * becomes a chat in Messages. BOTH pages carry the same link to a public review
 * (the Owner, 24 December 2026): never only the happy buyers are asked.
 *
 * Localized per Amazon marketplace — IT/DE/FR/ES (Xavia's active EU
 * markets) — with English secondary block for buyers in mixed-locale
 * regions. Locale is resolved from the marketplace code at the caller.
 *
 * Gated by NEXUS_ENABLE_OUTBOUND_EMAILS + RESEND_API_KEY.
 */

import { scopePublicToken } from '../../lib/workspace-public-links.js'
import { sendEmail } from '../email/transport.js'
import { requireBusinessIdentity, resolveBusinessIdentity, type BusinessIdentity } from '../business-identity.service.js'
import { firstNameOf } from '../messages/automation/rule-text.js'
import { isEmailSuppressed, unsubscribeTokenFor } from './email-suppression.service.js'

export type SentimentEmailLocale = 'it' | 'de' | 'fr' | 'es' | 'en'

export interface SentimentEmailContext {
  to: string
  customerName: string | null
  productName: string | null
  /** Token-based URL — both /r/{token}/positive and /r/{token}/negative. */
  baseUrl: string
  /** As the buyer knows it (orders/number-for-buyer.ts). */
  channelOrderId: string | null
  /** Resolved customer locale; defaults to 'it' (Xavia primary). */
  locale?: SentimentEmailLocale
  /** The same key for each try of one check: the mail service sends it once, also when its answer was lost. */
  onceKey?: string
}

/** The language a REPLY to a review is written in, by market (review-reply.service.ts); a mail takes the order's (outside/buyer-language.ts). */
export function resolveLocaleForMarketplace(
  marketplace: string | null | undefined,
): SentimentEmailLocale {
  const m = (marketplace ?? '').toUpperCase()
  if (m === 'IT') return 'it'
  if (m === 'DE' || m === 'AT') return 'de'
  if (m === 'FR' || m === 'BE') return 'fr'
  if (m === 'ES') return 'es'
  if (m === 'UK' || m === 'GB' || m === 'IE') return 'en'
  return 'it'
}

interface LocaleCopy {
  htmlLang: string
  subject: string
  greeting: (firstName: string | null) => string
  /** Body sentence after greeting, with {product} placeholder. */
  body: string
  productFallback: string
  ctaPositive: string
  ctaNegative: string
  orderLabel: string
  // Short bullet line under the EN secondary block.
  enHint: { positive: string; negative: string }
  // Footer disclaimer.
  footer: string
  // Text-only "How was it?" line.
  textPrompt: string
}

const COPY: Record<SentimentEmailLocale, LocaleCopy> = {
  it: {
    htmlLang: 'it',
    subject: 'È tutto a posto? — Xavia',
    greeting: (n) => (n ? `Buongiorno ${n},` : 'Buongiorno,'),
    body: 'speriamo che {product} sia come se lo aspettava. La sua opinione conta: ci aiuta a migliorare e aiuta altri motociclisti a scegliere bene.',
    productFallback: 'il suo acquisto',
    ctaPositive: '😊 Va tutto bene',
    ctaNegative: '😕 Qualcosa non va',
    orderLabel: 'Ordine',
    enHint: {
      positive: "we're happy to hear it",
      negative: "we'll reply as soon as we can",
    },
    footer: 'Xavia — abbigliamento moto.\nQuesta è un’e-mail automatica: non risponda, usi i pulsanti qui sopra.',
    textPrompt: 'Va tutto bene con {product}?',
  },
  de: {
    htmlLang: 'de',
    subject: 'Ist alles in Ordnung? — Xavia',
    greeting: (n) => (n ? `Guten Tag ${n},` : 'Guten Tag,'),
    body: 'wir hoffen, dass {product} Ihren Erwartungen entspricht. Ihre Meinung zählt: Sie hilft uns, besser zu werden, und anderen Motorradfahrern bei der Wahl.',
    productFallback: 'Ihre Bestellung',
    ctaPositive: '😊 Alles gut',
    ctaNegative: '😕 Etwas stimmt nicht',
    orderLabel: 'Bestellung',
    enHint: {
      positive: "we're happy to hear it",
      negative: "we'll reply as soon as we can",
    },
    footer: 'Xavia — Motorradbekleidung.\nDiese E-Mail wurde automatisch gesendet. Bitte antworten Sie nicht darauf, sondern nutzen Sie die Schaltflächen oben.',
    textPrompt: 'Ist mit {product} alles in Ordnung?',
  },
  fr: {
    htmlLang: 'fr',
    subject: 'Est-ce que tout va bien ? — Xavia',
    greeting: (n) => (n ? `Bonjour ${n},` : 'Bonjour,'),
    body: 'Nous espérons que {product} répond à vos attentes. Votre avis compte : il nous aide à nous améliorer et aide d’autres motards à bien choisir.',
    productFallback: 'votre commande',
    ctaPositive: '😊 Tout va bien',
    ctaNegative: '😕 Un souci',
    orderLabel: 'Commande',
    enHint: {
      positive: "we're happy to hear it",
      negative: "we'll reply as soon as we can",
    },
    footer: 'Xavia — équipement moto.\nCet e-mail est automatique : merci de ne pas y répondre et d’utiliser les boutons ci-dessus.',
    textPrompt: 'Est-ce que tout va bien avec {product} ?',
  },
  es: {
    htmlLang: 'es',
    subject: '¿Está todo bien? — Xavia',
    greeting: (n) => (n ? `Hola ${n}:` : 'Hola:'),
    body: 'Esperamos que {product} sea lo que usted esperaba. Su opinión cuenta: nos ayuda a mejorar y ayuda a otros motoristas a elegir bien.',
    productFallback: 'su pedido',
    ctaPositive: '😊 Todo bien',
    ctaNegative: '😕 Algo va mal',
    orderLabel: 'Pedido',
    enHint: {
      positive: "we're happy to hear it",
      negative: "we'll reply as soon as we can",
    },
    footer: 'Xavia — ropa de moto.\nEste correo es automático: no responda, use los botones de arriba.',
    textPrompt: '¿Está todo bien con {product}?',
  },
  en: {
    htmlLang: 'en',
    subject: 'How was it? — Xavia',
    greeting: (n) => (n ? `Hello ${n},` : 'Hello,'),
    body: 'We hope {product} is what you expected. Your opinion helps us improve and helps other riders choose well.',
    productFallback: 'your order',
    ctaPositive: '😊 All is well',
    ctaNegative: '😕 Something\'s wrong',
    orderLabel: 'Order',
    enHint: {
      positive: "we're happy to hear it",
      negative: "we'll reply as soon as we can",
    },
    footer: 'Xavia — motorcycle gear.\nThis is an automatic e-mail: please do not reply, use the buttons above.',
    textPrompt: 'How was {product}?',
  },
}

const UNSUBSCRIBE_LABEL: Record<SentimentEmailLocale, string> = {
  it: 'Annulli l’iscrizione',
  de: 'Abmelden',
  fr: 'Se désinscrire',
  es: 'Darse de baja',
  en: 'Unsubscribe',
}

/** O3 — the subject as `identity` (Xavia's copy names Xavia; another business's names it instead). */
function subjectFor(copy: LocaleCopy, identity: BusinessIdentity): string {
  return identity.xavia ? copy.subject : copy.subject.replace(' — Xavia', ` — ${identity.brandName}`)
}

/** O3 — the footer as `identity`: Xavia keeps its tagline; another business's name replaces it. */
function footerFor(copy: LocaleCopy, identity: BusinessIdentity): string {
  return identity.xavia ? copy.footer : [identity.brandName, ...copy.footer.split('\n').slice(1)].join('\n')
}

function buildHtml(ctx: SentimentEmailContext, identity: BusinessIdentity): string {
  const locale = ctx.locale ?? 'it'
  const copy = COPY[locale]
  // The page behind the button speaks the language of this mail.
  const positiveUrl = `${ctx.baseUrl}/positive?lang=${locale}`
  const negativeUrl = `${ctx.baseUrl}/negative?lang=${locale}`
  const webBase = (process.env.NEXUS_WEB_URL ?? 'https://nexus-commerce-web.up.railway.app').replace(/\/$/, '')
  const unsubUrl = `${webBase}/api/email/unsubscribe?token=${unsubscribeTokenFor(ctx.to)}&channel=review-sentiment-check&lang=${locale}`
  const productStrong = ctx.productName
    ? `<strong>${escapeHtml(ctx.productName)}</strong>`
    : copy.productFallback
  const productEn = ctx.productName ? `<strong>${escapeHtml(ctx.productName)}</strong>` : 'your order'
  const greeting = copy.greeting(firstNameOf(ctx.customerName))
  const greetingEn = COPY.en.greeting(firstNameOf(ctx.customerName))
  const orderRef = ctx.channelOrderId
    ? `<span style="color:#888">${copy.orderLabel} ${ctx.channelOrderId.startsWith('#') ? '' : '#'}${escapeHtml(ctx.channelOrderId)}</span>`
    : ''
  const bodyHtml = copy.body.replace('{product}', productStrong)
  const showEnSecondary = locale !== 'en'

  return `<!doctype html>
<html lang="${copy.htmlLang}">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width,initial-scale=1">
  <title>${escapeHtml(subjectFor(copy, identity))}</title>
</head>
<body style="margin:0;padding:0;background:#f5f5f5;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;color:#1a1a1a;">
  <table role="presentation" cellpadding="0" cellspacing="0" border="0" width="100%" style="background:#f5f5f5;">
    <tr><td align="center" style="padding:24px 12px;">
      <table role="presentation" cellpadding="0" cellspacing="0" border="0" width="560" style="width:100%;max-width:560px;overflow-wrap:anywhere;word-break:break-word;background:#fff;border-radius:8px;overflow:hidden;box-shadow:0 2px 8px rgba(0,0,0,0.05);">

        <tr><td style="padding:32px 32px 8px;text-align:center;border-bottom:3px solid #c62828;">
          <h1 style="margin:0;font-size:22px;font-weight:800;letter-spacing:0.05em;color:#c62828;">${escapeHtml(identity.brandMark)}</h1>
        </td></tr>

        <tr><td style="padding:32px 32px 8px;text-align:center;">
          <div style="font-size:48px;line-height:1;margin-bottom:8px;">🏍️</div>
          <h2 style="margin:0 0 8px;font-size:22px;font-weight:700;">${escapeHtml(copy.subject.replace(' — Xavia', ''))}</h2>
        </td></tr>

        <tr><td style="padding:8px 32px;font-size:15px;line-height:1.5;color:#333;">
          <p style="margin:16px 0 8px;">${escapeHtml(greeting)}</p>
          <p style="margin:0 0 16px;">${bodyHtml}</p>
        </td></tr>

        <tr><td style="padding:16px 32px 8px;" align="center">
          <table role="presentation" cellpadding="0" cellspacing="0" border="0">
            <tr>
              <td style="padding:8px;">
                <a href="${positiveUrl}" style="display:block;padding:18px 32px;font-size:17px;font-weight:600;color:#fff;background:#2e7d32;border-radius:8px;text-decoration:none;min-width:160px;text-align:center;">
                  ${escapeHtml(copy.ctaPositive)}
                </a>
              </td>
            </tr>
            <tr>
              <td style="padding:8px;">
                <a href="${negativeUrl}" style="display:block;padding:18px 32px;font-size:17px;font-weight:600;color:#fff;background:#888;border-radius:8px;text-decoration:none;min-width:160px;text-align:center;">
                  ${escapeHtml(copy.ctaNegative)}
                </a>
              </td>
            </tr>
          </table>
        </td></tr>

        ${
          showEnSecondary
            ? `<tr><td style="padding:16px 32px 8px;font-size:13px;line-height:1.5;color:#666;border-top:1px solid #eee;margin-top:16px;">
          <p style="margin:8px 0 4px;">${escapeHtml(greetingEn)}</p>
          <p style="margin:0 0 8px;">${COPY.en.body.replace('{product}', productEn)}</p>
          <ul style="font-size:12px;color:#888;padding-left:18px;margin:8px 0;">
            <li><strong>${escapeHtml(copy.ctaPositive)} / ${escapeHtml(COPY.en.ctaPositive)}</strong> — ${escapeHtml(copy.enHint.positive)}.</li>
            <li><strong>${escapeHtml(copy.ctaNegative)} / ${escapeHtml(COPY.en.ctaNegative)}</strong> — ${escapeHtml(copy.enHint.negative)}.</li>
          </ul>
        </td></tr>`
            : ''
        }

        <tr><td style="padding:24px 32px;background:#fafafa;text-align:center;border-top:1px solid #eee;">
          ${orderRef ? `<div style="font-size:12px;color:#aaa;margin-bottom:4px;">${orderRef}</div>` : ''}
          <p style="margin:0;font-size:11px;color:#999;white-space:pre-line;">${escapeHtml(footerFor(copy, identity))}</p>
          <p style="margin:8px 0 0;font-size:11px;color:#aaa;">
            <a href="${unsubUrl}" style="color:#888;text-decoration:underline;">${escapeHtml(UNSUBSCRIBE_LABEL[locale])}</a>
          </p>
        </td></tr>

      </table>
    </td></tr>
  </table>
</body>
</html>`
}

function buildText(ctx: SentimentEmailContext, identity: BusinessIdentity): string {
  const locale = ctx.locale ?? 'it'
  const copy = COPY[locale]
  // The page behind the button speaks the language of this mail.
  const positiveUrl = `${ctx.baseUrl}/positive?lang=${locale}`
  const negativeUrl = `${ctx.baseUrl}/negative?lang=${locale}`
  const product = ctx.productName ?? copy.productFallback
  const webBase = (process.env.NEXUS_WEB_URL ?? 'https://nexus-commerce-web.up.railway.app').replace(/\/$/, '')
  const unsubUrl = `${webBase}/api/email/unsubscribe?token=${unsubscribeTokenFor(ctx.to)}&channel=review-sentiment-check&lang=${locale}`
  const lines = [
    copy.greeting(firstNameOf(ctx.customerName)),
    '',
    copy.textPrompt.replace('{product}', product),
    '',
    `${copy.ctaPositive}: ${positiveUrl}`,
    `${copy.ctaNegative}: ${negativeUrl}`,
    '',
    `— ${identity.brandName}`,
  ]
  if (locale !== 'en') {
    lines.push(
      '',
      '---',
      '',
      COPY.en.greeting(firstNameOf(ctx.customerName)),
      '',
      'How was it? Tap one of the links above.',
    )
  }
  lines.push('', `${UNSUBSCRIBE_LABEL[locale]}: ${unsubUrl}`)
  return lines.join('\n')
}

function escapeHtml(s: string): string {
  return s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')
}

/**
 * RV.9.6 — Test-mode HTML preview. Pure renderer; no DB, no send.
 * Lets the dashboard iframe show the operator what the email looks
 * like in each locale before exposing real customers.
 */
export async function renderSentimentCheckPreview(opts: {
  locale: SentimentEmailLocale
  productName?: string | null
  customerName?: string | null
}): Promise<string> {
  // O3 — previewed as the business it would be sent for; one with no identity for buyers is refused (409).
  const identity = await requireBusinessIdentity()
  return buildHtml({
    to: 'preview@example.com',
    customerName: opts.customerName ?? 'Test Operator',
    productName: opts.productName ?? (identity.xavia ? 'Casco Xavia Carbon' : 'Test product'),
    baseUrl: (process.env.NEXUS_WEB_URL ?? 'https://nexus-commerce-web.up.railway.app').replace(/\/$/, '') + `/r/${scopePublicToken('__test__')}`,
    channelOrderId: 'TEST-PREVIEW',
    locale: opts.locale,
  }, identity)
}

/**
 * Reviews area PR C — the "How was it?" e-mail exactly as `sendSentimentCheckEmail` sends it (subject, HTML, text),
 * for the Requests page's "Preview email". Pure: no send, no database.
 */
export function renderSentimentCheckEmail(ctx: SentimentEmailContext, identity: BusinessIdentity): { subject: string; html: string; text: string } {
  const copy = COPY[ctx.locale ?? 'it']
  return { subject: subjectFor(copy, identity), html: buildHtml(ctx, identity), text: buildText(ctx, identity) }
}

export async function sendSentimentCheckEmail(
  ctx: SentimentEmailContext,
): Promise<{ ok: boolean; dryRun: boolean; error?: string; suppressed?: boolean }> {
  // RV.9.5 — check the suppression list before sending. The mailer
  // treats `ok:false, suppressed:true` as SKIPPED, not FAILED.
  const sup = await isEmailSuppressed(ctx.to, 'review-sentiment-check')
  if (sup.suppressed) {
    return { ok: false, dryRun: false, suppressed: true, error: `suppressed (${sup.source})` }
  }
  // O3 — sent as the business the order belongs to; refused (nothing sent) when it has no identity for buyers.
  const found = await resolveBusinessIdentity()
  if (found.ok === false) return { ok: false, dryRun: false, error: found.reason }
  const identity = found.identity
  const locale = ctx.locale ?? 'it'
  const copy = COPY[locale]
  const result = await sendEmail({
    to: ctx.to,
    subject: subjectFor(copy, identity),
    html: buildHtml(ctx, identity),
    text: buildText(ctx, identity),
    tag: 'review-sentiment-check',
    ...(ctx.onceKey ? { idempotencyKey: ctx.onceKey } : {}),
    ...(identity.emailFrom ? { from: identity.emailFrom } : {}),
    headers: buildUnsubscribeHeaders(ctx.to, identity, locale),
  })
  return { ok: result.ok, dryRun: result.dryRun, error: result.error }
}

/**
 * RFC 8058 List-Unsubscribe + List-Unsubscribe-Post headers — these
 * unlock the one-click "Unsubscribe" button in Gmail / Apple Mail. Bare
 * `mailto:` is the legacy fallback for ancient clients.
 */
function buildUnsubscribeHeaders(to: string, identity: BusinessIdentity, locale: SentimentEmailLocale): Record<string, string> {
  const webBase = (process.env.NEXUS_WEB_URL ?? 'https://nexus-commerce-web.up.railway.app').replace(/\/$/, '')
  const token = unsubscribeTokenFor(to)
  const httpUrl = `${webBase}/api/email/unsubscribe?token=${token}&channel=review-sentiment-check&lang=${locale}`
  const mailto = `mailto:${identity.unsubscribeEmail}?subject=unsubscribe`
  return {
    'List-Unsubscribe': `<${httpUrl}>, <${mailto}>`,
    'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click',
  }
}
