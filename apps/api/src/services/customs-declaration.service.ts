/**
 * F1.8 — UPU CN22 / CN23 customs declaration.
 *
 * Required for postal shipments outside the EU customs union. UPU
 * (Universal Postal Union) format threshold:
 *   • CN22 — value < SDR 300 (~€350) AND total weight ≤ 2 kg
 *   • CN23 — value ≥ SDR 300 OR weight > 2 kg
 *
 * Sendcloud auto-generates customs documents from the parcel_items
 * payload (hs_code + origin_country + value already captured in the
 * outbound print-label call). This service exists for two operator
 * scenarios:
 *   1. Non-Sendcloud carriers (manual handover at Italian Post) where
 *      the operator must physically attach a printed CN22/CN23 form.
 *   2. Sendcloud audit trail / customs broker request — re-print the
 *      declaration that was submitted with the parcel.
 *
 * Returns printable HTML (browser print dialog → PDF) — same pattern
 * as fiscal-pdf.service.ts to avoid pulling in pdfkit / playwright.
 *
 * Form is bilingual (English / French) per UPU rules — postal
 * authorities reject single-language forms in destination countries
 * that don't speak the sender's language.
 */

import { channelLabel } from '@nexus/shared/channel-label'
import prisma from '../db.js'
import { paperCss } from './paper-css.js'
import { parcelLines } from './fulfillment/parcel-lines.js'
import { MissingBusinessIdentityError, requireCompanyIdentity } from './business-identity.service.js'
import { logger } from '../utils/logger.js'
import { shipToOf } from './orders/ship-to.js'
import { ebayBuyerOf, ownEmail, shownName } from './messages/thread-rules.js'
import { worthOfPieces } from './orders/line-money.js'
import { pieceNames } from './orders/piece-names.js'

// EU customs union — duplicates the inline set in
// fulfillment.routes.ts /shipments/:id/customs-preflight. Kept local
// to avoid an export cycle; if a third caller needs it, lift to a
// shared module.
const EU_COUNTRIES = new Set([
  'AT', 'BE', 'BG', 'HR', 'CY', 'CZ', 'DK', 'EE', 'FI', 'FR', 'DE',
  'GR', 'HU', 'IE', 'IT', 'LV', 'LT', 'LU', 'MT', 'NL', 'PL', 'PT',
  'RO', 'SK', 'SI', 'ES', 'SE',
])

/**
 * The sender on the form: the business the shipment belongs to, its company identity (business-identity.service:
 * Settings › Company, then NEXUS_ISSUER_* for Xavia); refused without a name, a full address or a P.IVA.
 */
interface CustomsSender {
  name: string
  /** The address, line by line, after the name. */
  lines: string[]
  phone: string
  vatNumber: string
}

// SDR threshold from UPU; €350 is the practical Italian Post
// floor that flips CN22 → CN23 (rounded up from SDR 300).
const CN22_VALUE_LIMIT_EUR = 350
const CN22_WEIGHT_LIMIT_GRAMS = 2000

type CustomsCategory =
  | 'GIFT'
  | 'SAMPLE'
  | 'COMMERCIAL'
  | 'DOCUMENT'
  | 'RETURNED_GOODS'
  | 'OTHER'

const UNIT_TO_GRAMS: Record<string, number> = {
  g: 1,
  kg: 1000,
  oz: 28.3495,
  lb: 453.592,
}

function escapeHtml(s: unknown): string {
  if (s == null) return ''
  return String(s)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')
}

export interface CustomsDeclarationResult {
  html: string
  formType: 'CN22' | 'CN23'
  totalValueEur: number
  /** null = nobody knows it. */
  totalWeightGrams: number | null
  destinationCountry: string
}

/** A reason a person can do something about: it stands on the page in words. */
export class CustomsFormError extends Error {
  constructor(message: string, readonly status = 400) { super(message); this.name = 'CustomsFormError' }
}
/** The page in the place of a form that cannot be printed. Anything we did not expect says so, without the technical words. */
export function customsFormProblem(error: unknown): { status: number; html: string } {
  const known = error instanceof CustomsFormError || error instanceof MissingBusinessIdentityError
  const status = error instanceof CustomsFormError ? error.status : known ? 409 : 500
  const words = known ? (error as Error).message : 'Something went wrong in Nexus. Try again in a minute.'
  return { status, html: `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>No customs form</title></head><body style="font-family:sans-serif;padding:24px;max-width:60ch"><h1>The customs form could not be made</h1><p>${escapeHtml(words)}</p><p>Then close this page and press “Print customs form” again.</p></body></html>` }
}

/**
 * Generate a CN22/CN23 declaration HTML for a shipment. Throws when
 * the destination is intra-EU (no declaration needed).
 */
export async function customsDeclarationHtml(
  shipmentId: string,
  opts: { category?: CustomsCategory } = {},
): Promise<CustomsDeclarationResult> {
  const shipment = await prisma.shipment.findUnique({
    where: { id: shipmentId },
    include: {
      order: {
        include: {
          items: {
            include: {
              product: {
                select: {
                  sku: true,
                  hsCode: true,
                  countryOfOrigin: true,
                  weightValue: true,
                  weightUnit: true,
                  productType: true,
                  parent: { select: { productType: true, hsCode: true, countryOfOrigin: true } },
                },
              },
            },
          },
        },
      },
      warehouse: { select: { code: true, name: true } },
      items: { select: { orderItemId: true, quantity: true } },
    },
  })
  if (!shipment) throw new CustomsFormError('This parcel is not there any more.', 404)
  if (!shipment.order) throw new CustomsFormError('This parcel has no order, so nobody knows its goods.')
  // Part shipments — the declaration is for THIS parcel's lines (the whole order for a whole parcel).
  const parcelItems = parcelLines(shipment.order.items, shipment.items).lines
  const legal = await requireCompanyIdentity(['name', 'address', 'vat'], 'the customs declaration')
  const sender: CustomsSender = { name: legal.name, lines: legal.postalLines, phone: legal.phone, vatNumber: legal.vatNumber ?? '' }

  const shipTo = shipToOf(shipment.order)
  const destCountry = shipTo.countryCode ?? ''
  if (!destCountry) {
    throw new CustomsFormError('The address has no country. Open the order, press “Change address”, and choose one.')
  }
  if (EU_COUNTRIES.has(destCountry)) {
    throw new CustomsFormError(`This parcel goes to ${destCountry} and stays inside the EU: it needs no customs form.`)
  }

  // The weight somebody knows: of the parcel (typed or weighed), else of its pieces when every one has a weight. Never a guess:
  // the paper then says "not known", with a line to write it by hand.
  const pieceGrams = parcelItems.map((it) => {
    const grams = Number(it.product?.weightValue ?? 0) * (UNIT_TO_GRAMS[(it.product?.weightUnit ?? '').toLowerCase()] ?? 0) * it.quantity
    return grams > 0 ? Math.round(grams) : null
  })
  const weightGrams = shipment.weightGrams || (pieceGrams.length && pieceGrams.every((g) => g !== null) ? pieceGrams.reduce<number>((sum, g) => sum + g!, 0) : null)

  // What the buyer paid for the pieces in this parcel (orders/line-money.ts): the value the customs office asks for.
  const worth = worthOfPieces(shipment.order, parcelItems)
  const totalValueEur = worth.reduce((sum, w) => sum + w.all, 0)

  // The limit is in euros, and an order can be in pounds or francs. Nobody knows the rate: the long form, which is always right.
  const { euroCentsOf } = await import('./buying/approval-limit.js')
  const euros = await euroCentsOf(prisma, Math.round(totalValueEur * 100), shipment.order.currencyCode)
  const isLargeForm =
    euros === null || euros >= CN22_VALUE_LIMIT_EUR * 100 ||
    (weightGrams ?? 0) > CN22_WEIGHT_LIMIT_GRAMS
  const formType: 'CN22' | 'CN23' = isLargeForm ? 'CN23' : 'CN22'

  // Default to COMMERCIAL — Xavia sells gear, not gifts. Operator
  // can pass category=RETURNED_GOODS for a returns-related shipment.
  const category: CustomsCategory = opts.category ?? 'COMMERCIAL'

  // The customs office reads English and French: the kind of goods, and the product's English title when somebody wrote one.
  const names = await pieceNames(prisma, parcelItems.map((it) => it.productId), 'en', { plain: true })
  const lines = parcelItems.map((it, i) => ({
    sku: it.product?.sku ?? it.sku,
    kind: goodsWords(it.product?.productType ?? it.product?.parent?.productType),
    title: names.get(it.productId ?? '')?.name ?? null,
    own: names.get(it.productId ?? '')?.any ?? null,
    quantity: it.quantity,
    hsCode: it.product?.hsCode ?? it.product?.parent?.hsCode ?? null,
    originCountry: it.product?.countryOfOrigin ?? it.product?.parent?.countryOfOrigin ?? null,
    unitValueEur: worth[i].each,
    lineValueEur: worth[i].all,
    lineWeightGrams: pieceGrams[i],
  }))

  // The person the parcel goes to: a nickname or a stand-in of the channel is no name, and a made-up mail address is none.
  const order = shipment.order
  const name = shipToOf({ ...order, customerName: order.channel === 'EBAY' ? null : shownName(order.customerName) }).name
  if (!name || name === ebayBuyerOf(order)) throw new CustomsFormError('The name of the buyer is missing. Open the order, press “Change address”, and type who gets the parcel.')

  const recipient = {
    name,
    address1: shipTo.line1 ?? '',
    address2: shipTo.line2 ?? '',
    city: shipTo.city ?? '',
    state: shipTo.state ?? '',
    postalCode: shipTo.postalCode ?? '',
    country: destCountry,
    phone: shipTo.phone ?? '',
    email: ownEmail(order.customerEmail) ?? '',
  }

  const html = renderHtml({
    formType,
    category,
    issuer: sender,
    recipient,
    lines,
    totalValueEur,
    weightGrams,
    currency: shipment.order.currencyCode ?? 'EUR',
    order: [channelLabel(order.channel), order.channelOrderId].filter(Boolean).join(' '),
    trackingNumber: shipment.trackingNumber,
    issuedAt: new Date(),
  })

  logger.info('customs-declaration: rendered', {
    shipmentId,
    formType,
    destCountry,
    totalValueEur,
    weightGrams,
  })

  return {
    html,
    formType,
    totalValueEur,
    totalWeightGrams: weightGrams,
    destinationCountry: destCountry,
  }
}

interface RenderInput {
  formType: 'CN22' | 'CN23'
  category: CustomsCategory
  issuer: CustomsSender
  recipient: {
    name: string
    address1: string
    address2: string
    city: string
    state: string
    postalCode: string
    country: string
    phone: string
    email: string
  }
  lines: Array<{
    sku: string
    /** What it is, in English and French; null = the type of the product does not say it. */
    kind: string | null
    /** The English title, and the name the piece has in Nexus. */
    title: string | null
    own: string | null
    quantity: number
    hsCode: string | null
    originCountry: string | null
    unitValueEur: number
    lineValueEur: number
    lineWeightGrams: number | null
  }>
  totalValueEur: number
  weightGrams: number | null
  currency: string
  /** "eBay 12-34567-89012": what a customs officer can ask the sender about; our own id says nothing to them. */
  order: string
  trackingNumber: string | null
  issuedAt: Date
}

/** The kind of goods by the type of the product, in the two languages of the form. A wide type gets wide words, never a guess. */
const GOODS: ReadonlyArray<[RegExp, string]> = [
  [/\b(jacket|coat|giacca)/, 'Motorcycle jacket / Blouson de moto'], [/\b(pants?|trousers|pantalon)/, 'Motorcycle trousers / Pantalon de moto'], [/\b(gloves?|guant)/, 'Motorcycle gloves / Gants de moto'],
  [/\b(boots?|stival)/, 'Motorcycle boots / Bottes de moto'], [/\brain ?(wear|suit)/, 'Rain suit for motorcyclists / Combinaison de pluie pour motocycliste'], [/\bsuits?\b/, 'Motorcycle suit / Combinaison de moto'],
  [/\b(protect|body armou?r)/, 'Body protector for motorcyclists / Protection pour motocycliste'], [/\bhelmets?\b/, 'Motorcycle helmet / Casque de moto'], [/\bouterwear/, 'Motorcycle clothing / Vêtement de moto'],
]
export const goodsWords = (type: string | null | undefined): string | null => { const key = (type ?? '').replace(/_/g, ' ').toLowerCase(); return GOODS.find(([is]) => is.test(key))?.[1] ?? null }

const CATEGORY_LABEL: Record<CustomsCategory, { en: string; fr: string }> = {
  GIFT: { en: 'Gift', fr: 'Cadeau' },
  SAMPLE: { en: 'Commercial sample', fr: 'Échantillon commercial' },
  COMMERCIAL: { en: 'Sale of goods', fr: 'Vente de marchandises' },
  DOCUMENT: { en: 'Documents', fr: 'Documents' },
  RETURNED_GOODS: { en: 'Returned goods', fr: 'Retour de marchandises' },
  OTHER: { en: 'Other', fr: 'Autre' },
}

/** A line to write on. */
const BY_HAND = '<span style="display:inline-block;min-width:140px;border-bottom:1px solid #333">&nbsp;</span>'

function fmtDate(d: Date): string {
  return d.toISOString().slice(0, 10)
}

function renderHtml(args: RenderInput): string {
  const { formType, category, issuer, recipient, lines, totalValueEur, weightGrams, currency, order, trackingNumber, issuedAt } = args
  const amount = (n: number) => `${new Intl.NumberFormat('en-GB', { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(n)} ${escapeHtml(currency)}`
  const cat = CATEGORY_LABEL[category]
  const lineRows = lines
    .map(
      (l) => `
    <tr>
      <td class="any">${l.kind || l.title ? [l.kind, l.title].filter(Boolean).map(escapeHtml).join('<br>') : `${BY_HAND}<br><small>Nexus has no English name for it. Write what kind of goods it is, for example “Motorcycle jacket”.${l.own ? ` In Nexus: ${escapeHtml(l.own)}` : ''}</small>`}<br><small>${escapeHtml(l.sku)}</small></td>
      <td class="num">${l.quantity}</td>
      <td class="one">${escapeHtml(l.hsCode ?? '—')}</td>
      <td>${escapeHtml(l.originCountry ?? '—')}</td>
      <td class="num">${l.lineWeightGrams != null ? `${l.lineWeightGrams} g` : '—'}</td>
      <td class="num">${amount(l.lineValueEur)}</td>
    </tr>`,
    )
    .join('\n')

  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8" />
<title>${formType} customs declaration · ${escapeHtml(order)}</title>
<style>
  body { font-family: -apple-system, BlinkMacSystemFont, 'Helvetica', sans-serif; font-size: 11px; color: #111; margin: 18px; }
  h1 { font-size: 18px; margin: 0 0 4px; letter-spacing: 0.5px; }
  h1 .sub { font-size: 11px; color: #666; font-weight: normal; }
  .meta { color: #666; font-size: 10px; margin-bottom: 12px; }
  .panels { display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, 1fr); gap: 10px; margin-bottom: 10px; overflow-wrap: anywhere; }
  .panel { border: 1px solid #999; padding: 8px; }
  .panel h3 { font-size: 10px; text-transform: uppercase; letter-spacing: 1px; margin: 0 0 4px; color: #666; }
  .panel .line { line-height: 1.4; }
  .category { border: 1px solid #999; padding: 6px 8px; margin-bottom: 10px; }
  .category strong { display: inline-block; min-width: 90px; }
  table { margin-bottom: 10px; }
  th, td { border: 1px solid #999; padding: 4px 6px; text-align: left; vertical-align: top; }
  th { background: #f5f5f5; text-transform: uppercase; font-size: 9px; letter-spacing: 0.5px; }
  .totals { display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, 1fr); gap: 10px; }
  .totals .panel strong { font-size: 14px; display: block; margin-top: 2px; }
  .declaration { border: 1px solid #999; padding: 10px; margin-top: 12px; font-size: 10px; line-height: 1.5; }
  .signature { margin-top: 20px; display: grid; grid-template-columns: 1fr 1fr 1fr; gap: 10px; align-items: end; }
  .signature .field { border-top: 1px solid #333; padding-top: 4px; font-size: 9px; text-transform: uppercase; letter-spacing: 0.5px; color: #666; }
  .footnote { margin-top: 18px; font-size: 9px; color: #999; }
${paperCss(`${formType} · ${order}`)}</style>
</head>
<body>
  <h1>${formType} <span class="sub">— Customs declaration / Déclaration en douane</span></h1>
  <div class="meta">
    Order: ${escapeHtml(order)}${trackingNumber ? ` · Tracking: ${escapeHtml(trackingNumber)}` : ''} · Date: ${escapeHtml(fmtDate(issuedAt))}
  </div>

  <div class="panels">
    <div class="panel">
      <h3>From / Expéditeur</h3>
      ${[issuer.name, ...issuer.lines].map((line) => `<div class="line">${escapeHtml(line)}</div>`).join('\n      ')}
      ${issuer.phone ? `<div class="line">Tel: ${escapeHtml(issuer.phone)}</div>` : ''}
      <div class="line">VAT/IVA: ${escapeHtml(issuer.vatNumber)}</div>
    </div>
    <div class="panel">
      <h3>To / Destinataire</h3>
      <div class="line">${escapeHtml(recipient.name)}</div>
      <div class="line">${escapeHtml(recipient.address1)}</div>
      ${recipient.address2 ? `<div class="line">${escapeHtml(recipient.address2)}</div>` : ''}
      <div class="line">${escapeHtml(recipient.postalCode)} ${escapeHtml(recipient.city)}${recipient.state ? ', ' + escapeHtml(recipient.state) : ''}</div>
      <div class="line">${escapeHtml(recipient.country)}</div>
      ${recipient.phone ? `<div class="line">Tel: ${escapeHtml(recipient.phone)}</div>` : ''}
      ${recipient.email ? `<div class="line">${escapeHtml(recipient.email)}</div>` : ''}
    </div>
  </div>

  <div class="category">
    <strong>Category:</strong> ${escapeHtml(cat.en)} / ${escapeHtml(cat.fr)}
  </div>

  <table>
    <thead>
      <tr>
        <th>Description / Désignation</th>
        <th class="num">Qty / Qté</th>
        <th>HS code / Code SH</th>
        <th>Origin / Origine</th>
        <th class="num">Weight / Poids</th>
        <th class="num">Value / Valeur</th>
      </tr>
    </thead>
    <tbody>
${lineRows}
    </tbody>
  </table>

  <div class="totals keep">
    <div class="panel">
      <h3>Total weight / Poids total</h3>
      ${weightGrams === null ? `Not known / Inconnu. Weigh it: ${BY_HAND} g` : `<strong>${weightGrams} g (${(weightGrams / 1000).toFixed(2)} kg)</strong>`}
    </div>
    <div class="panel">
      <h3>Total value / Valeur totale</h3>
      <strong>${amount(totalValueEur)}</strong>
    </div>
  </div>

  <div class="declaration keep">
    <strong>Declaration / Déclaration:</strong>
    I, the undersigned, whose name and address are given on the item, certify that the particulars given in this declaration are correct and that this item does not contain any dangerous article or articles prohibited by legislation or by postal or customs regulations.<br />
    <br />
    Je, soussigné, dont le nom et l'adresse figurent sur l'envoi, certifie que les renseignements donnés dans cette déclaration sont exacts et que cet envoi ne contient aucun objet dangereux ou interdit par la législation ou par la réglementation postale ou douanière.
  </div>

  <div class="signature keep">
    <div class="field">Date</div>
    <div class="field">Signature</div>
    <div class="field">Place / Lieu</div>
  </div>

  <div class="footnote">
    ${formType === 'CN22'
      ? 'CN22 — for postal items with value &lt; SDR 300 (~€350) AND total weight ≤ 2 kg.'
      : 'CN23 — for postal items with value ≥ SDR 300 OR total weight &gt; 2 kg. Affix together with the address label.'}
  </div>

  <script>
    if (window.location.hash !== '#noprint') {
      window.addEventListener('load', () => setTimeout(() => window.print(), 250))
    }
  </script>
</body>
</html>`
}
