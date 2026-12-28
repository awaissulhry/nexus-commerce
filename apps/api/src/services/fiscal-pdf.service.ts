/**
 * F.3 — Italian invoice + packing slip rendering.
 *
 * Returns printable HTML strings (not raw PDF) that the operator
 * opens in a new tab and prints to PDF via the browser's built-in
 * print dialog. Tradeoffs:
 *
 *   + Zero new deps. pdfkit / playwright / react-pdf all add
 *     500KB–80MB to the API bundle. Browser print is "free".
 *   + Operator can preview in browser before printing — fewer
 *     "wait that wasn't the right invoice" moments.
 *   + Italian fiscal authorities accept "PDF generated via print
 *     dialog from a structured HTML template" — what matters for
 *     compliance is the data, not the renderer.
 *   - No fully-automated batch export-to-PDF (operator has to
 *     print each one). For Xavia volumes (small) this is fine; if
 *     batch export becomes a real ask, swap to pdfkit in a
 *     follow-up commit — call-site shape unchanged.
 *
 * What renders today:
 *   invoiceHtml(orderId)
 *     Italian B2B fattura format. Looking never takes a number: an
 *     order without an invoice is drawn as a draft ("BOZZA"). The
 *     number is taken by a press only (fiscal-invoice.service).
 *     Sections: header (issuer + invoice #), bill-to (customer
 *     fiscal data: codice fiscale / partita IVA / address),
 *     line items with per-line VAT rate breakdown, VAT subtotal
 *     by rate, grand total. Italian copy.
 *   packingSlipHtml(orderId)
 *     Operator-facing pick/pack list. Simpler — no fiscal data,
 *     just SKU / qty / shipping address / order id. Both Italian
 *     and English copy (operators may bilingual; warehouse staff
 *     don't always read Italian).
 *
 * Italian invoice required fields per DPR 633/72:
 *   ✓ Issuer name + VAT number + registered address
 *   ✓ Invoice number + issue date
 *   ✓ Buyer name + codice fiscale OR partita IVA + address
 *   ✓ Per-line description + qty + unit price + VAT rate
 *   ✓ Subtotal + VAT total per rate + grand total
 *   - Codice destinatario (7-char SDI routing) — populated when
 *     present; B2C orders may omit
 */

import { channelLabel } from '@nexus/shared/channel-label'
import prisma from '../db.js'
import { getInvoiceForOrder } from './fiscal-invoice.service.js'
import { logger } from '../utils/logger.js'
import { businessPlace, dayOf } from './numbers/period.js'
import { keptWords, paperWords, streetOf } from './orders/paper-buyer.js'
import { pieceNames } from './orders/piece-names.js'
import { printedBuyer } from './orders/printed-buyer.js'
import { shipToOf } from './orders/ship-to.js'
import { bolloOf, DEFAULT_VAT, drawnInvoice, drawPaper, drawUnkeptPaper, paperOf, printedDay, reasonsOf, stampOf } from './fiscal-paper.js'
import { invoiceVat } from './fiscal-place.js'
import { paperCss } from './paper-css.js'
import { foreignVat } from './customers/tax-data.js'
import { ebayBuyerOf, shownName } from './messages/thread-rules.js'
import { paperRule } from './paper-rule.js'
import { requireCompanyIdentity, requireInvoiceIdentity } from './business-identity.service.js'

// O3 — the issuer is the business the order belongs to: its ONE company identity (business-identity.service:
// Settings › Company, then NEXUS_ISSUER_* for Xavia). A business whose identity lacks what a document prints is
// refused, before an invoice number is taken; nothing is ever printed with placeholder details.

function escapeHtml(s: unknown): string {
  if (s == null) return ''
  return String(s)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')
}

/** "1.249,50 €": with the point also in a sum of four digits, where Italian leaves it out by itself. */
function moneyIn(currency: string): (n: number) => string {
  const format = new Intl.NumberFormat('it-IT', { style: 'currency', currency, useGrouping: 'always' } as unknown as Intl.NumberFormatOptions)
  return (n) => format.format(n)
}

/** A day (YYYY-MM-DD) as an Italian paper says it: 31/12/2026. Which day it is, `printedDay` says (fiscal-paper.ts), as for the XML. */
const italianDay = (day: string): string => day.split('-').reverse().join('/')

/** The look of the invoice and of the packing slips; what keeps them whole on A4 is paper-css.ts, which stands behind it. */
export const PAPER_LOOK = `
  body { font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
         color: #1f2937; margin: 24px; font-size: 12px; }
  h1 { font-size: 18px; margin: 0 0 4px; }
  h2 { font-size: 13px; text-transform: uppercase; letter-spacing: 0.05em;
       color: #6b7280; margin: 16px 0 4px; }
  table { margin-top: 8px; }
  th, td { padding: 6px; text-align: left; border-bottom: 1px solid #e5e7eb;
           vertical-align: top; }
  .lines td { font-size: 11px; }
  th { background: #f9fafb; font-size: 11px; text-transform: uppercase;
       letter-spacing: 0.05em; color: #4b5563; }
  .totals { margin-top: 12px; }
  .totals td { border: none; padding: 2px 6px; }
  .totals .grand { font-size: 14px; font-weight: 600; border-top: 2px solid #1f2937;
                   padding-top: 6px; }
  .meta { display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, 1fr); gap: 24px; margin-top: 12px; overflow-wrap: anywhere; }
`

/**
 * Render the Italian fattura HTML for an order: the invoice when it
 * has one, else a draft that says so. READ ONLY: no number is taken.
 */
export async function invoiceHtml(orderId: string): Promise<string> {
  const order = await prisma.order.findUnique({
    where: { id: orderId },
    omit: { invoiceBuyer: false },
    include: {
      items: true,
      fiscalInvoice: { select: { words: true } },
    },
  })
  if (!order) throw new Error(`Order ${orderId} not found`)
  // O3 — the seller's legal identity first: a business without one is refused before a number is taken.
  const issuer = await requireInvoiceIdentity()

  // Which orders get an invoice, and whether anybody knows their VAT: fiscal-place.ts.
  const { kind, why } = await invoiceVat(order)
  const made = await getInvoiceForOrder(orderId)
  // A foreign market prints "PRO FORMA" as before, also with a number; so does an order of a buyer nobody marked, whose VAT nobody
  // knows and whose number kept no sums. One of a marked buyer (FISCAL) was printed as an invoice, and stays one.
  const inv = made && kind !== 'DRAFT' && (kind === 'FISCAL' || !why || made.sums) ? made : null
  const draft = !made
  const vatKnown = !why || !!inv
  const invoiceNumber = inv?.invoiceNumber ?? ''
  const invoiceLabel = inv ? `Fattura n. ${inv.invoiceNumber}` : draft ? 'BOZZA' : 'PRO FORMA'
  const { timeZone } = await businessPlace()
  const issuedAtItalian = italianDay(inv ? printedDay(inv, timeZone) : dayOf(new Date(), timeZone))

  // The amounts: kept with the number; a number without kept sums is drawn by the rule of its moment; a pro forma from the
  // order of now, by the way the business counts now (paper-rule.ts).
  // VAT 22 % on Italian orders when a line has no rate (legacy); prices hold the VAT.
  const usualVat = kind === 'DRAFT' ? 0 : DEFAULT_VAT
  const sums = inv ? inv.sums : (await paperRule()).on ? paperOf(order, usualVat) : null
  const paper = inv ? drawnInvoice(inv, order, usualVat) : sums ? drawPaper(sums) : drawUnkeptPaper(order, new Date(), { usualVat })
  // In the money the buyer paid. A paper that says the goods only always said €.
  const money = moneyIn(sums?.currency ?? 'EUR')
  const lines = paper.lines
  const vatByRate = paper.byRate

  // Who buys and what each line is called: kept with the number; a number from before says it as it always did.
  const words = made ? keptWords(order.fiscalInvoice?.words) : await paperWords(prisma, order)
  const was = words ? null : printedBuyer(order, made!.issuedAt)

  // Stamp duty (bollo) and why a line has no VAT (fiscal-paper.ts). A number from before had the 2 € on top of every sum without
  // VAT, and no reason: it stays so. The buyer never paid it, so on a new one it is named and the total is what they paid.
  const bolloAmount = was && vatKnown ? bolloOf(paper) : 0
  const bolloApplies = bolloAmount > 0
  const grandTotal = paper.gross + bolloAmount
  const why0: ReturnType<typeof reasonsOf> = was || kind === 'DRAFT' ? { reasons: [], open: false } : reasonsOf(order.items)
  const notes = [
    ...why0.reasons.map((reason) => `IVA 0%: ${reason.paper}.`), ...(why0.open ? ['IVA 0%: nessuno ha ancora scelto il motivo.'] : []),
    ...(!was && vatKnown && stampOf(paper, order.items) ? [`Imposta di bollo di ${moneyIn('EUR')(stampOf(paper, order.items))} assolta in modo virtuale (DPR 642/72). Non è addebitata al cliente.`] : []),
  ]
  // A new paper says that the price of a piece holds the VAT; one from before keeps its words.
  const withVat = !was && (!vatKnown || lines.some((l) => l.vatPercent > 0))
  const buyer = was ?? words!.buyer
  const town = was
    ? `${escapeHtml(was.postalCode)} ${escapeHtml(was.city)} (${escapeHtml(was.country)})`
    : [buyer.postalCode, buyer.city, buyer.country && `(${buyer.country})`].filter(Boolean).map(escapeHtml).join(' ')

  return `<!doctype html><html lang="it"><head><meta charset="utf-8">
<title>${escapeHtml(invoiceLabel)} — ${escapeHtml(order.channelOrderId)}</title>
<style>${PAPER_LOOK}${paperCss(`${invoiceLabel} · ${order.channelOrderId}`)}</style></head><body>
<h1>${escapeHtml(invoiceLabel)}</h1>
${draft ? '<p><strong>Questa è una bozza, non è una fattura. Non ha ancora un numero.</strong></p>\n' : ''}<div class="meta">
  <div>
    <h2>Emittente</h2>
    <div><strong>${escapeHtml(issuer.name)}</strong></div>
    <div>${escapeHtml(issuer.addressLine)}</div>
    <div>P. IVA: ${escapeHtml(issuer.vatNumber)} · C.F.: ${escapeHtml(issuer.fiscalCode)}</div>
    ${issuer.pec ? `<div>PEC: ${escapeHtml(issuer.pec)}</div>` : ''}
    <div>${escapeHtml(issuer.email)}</div>
  </div>
  <div>
    <h2>Cliente</h2>
    <div><strong>${escapeHtml(buyer.name ?? 'Nome del cliente non noto')}</strong></div>
    <div>${escapeHtml(was ? was.street : streetOf(words!.buyer))}</div>
    <div>${town}</div>
    ${order.codiceFiscale ? `<div>C.F.: ${escapeHtml(order.codiceFiscale)}</div>` : ''}
    ${order.partitaIva ? `<div>${!was && foreignVat(order.partitaIva) ? 'Partita IVA / VAT' : 'P. IVA'}: ${escapeHtml(order.partitaIva)}</div>` : ''}
    ${order.codiceDestinatario ? `<div>Codice destinatario: ${escapeHtml(order.codiceDestinatario)}</div>` : ''}
    ${order.pecEmail ? `<div>PEC: ${escapeHtml(order.pecEmail)}</div>` : ''}
    <div>${escapeHtml(buyer.email)}</div>
  </div>
</div>

<h2>Dettaglio</h2>
<table class="lines">
  <thead>
    <tr>
      <th style="width: 15%">SKU</th>
      <th>Descrizione</th>
      <th class="num">Qtà</th>
      <th class="num">Prezzo unit.${withVat ? ' IVA inclusa' : ''}</th>
      <th class="num">IVA %</th>
      <th class="num">Imponibile</th>
      <th class="num">IVA</th>
      <th class="num">Totale</th>
    </tr>
  </thead>
  <tbody>
    ${lines
      .map(
        (l) => `
      <tr>
        <td class="any">${escapeHtml(l.name)}</td>
        <td class="any words">${escapeHtml(words?.titles[l.name] ?? l.name)}${l.discount > 0 ? `<br><small class="one">Sconto: −${money(l.discount)}</small>` : ''}</td>
        <td class="num">${l.pieces}</td>
        <td class="num">${money(l.eachGross)}</td>
        <td class="num">${vatKnown ? `${l.vatPercent}%` : '—'}</td>
        <td class="num">${vatKnown ? money(l.net) : '—'}</td>
        <td class="num">${vatKnown ? money(l.vat) : '—'}</td>
        <td class="num">${money(l.gross)}</td>
      </tr>`,
      )
      .join('')}
  </tbody>
</table>

${vatKnown ? `<h2>Riepilogo IVA</h2>
<table class="keep">
  <thead>
    <tr>
      <th class="num">Aliquota</th>
      <th class="num">Imponibile</th>
      <th class="num">IVA</th>
    </tr>
  </thead>
  <tbody>
    ${[...vatByRate.entries()]
      .sort((a, b) => b[0] - a[0])
      .map(
        ([rate, v]) => `
      <tr>
        <td class="num">${rate}%</td>
        <td class="num">${money(v.net)}</td>
        <td class="num">${money(v.vat)}</td>
      </tr>`,
      )
      .join('')}
  </tbody>
</table>` : `<p>IVA non calcolata: il Paese o l'aliquota di questo ordine non sono noti.</p>`}
${notes.map((note) => `<p>${escapeHtml(note)}</p>`).join('\n')}

<table class="totals keep" style="width: auto; min-width: 320px; margin-left: auto;">
  ${paper.discount > 0 ? `<tr><td>Sconto già detratto</td><td class="num">${money(paper.discount)}</td></tr>\n  ` : ''}${vatKnown ? `<tr><td>Imponibile</td><td class="num">${money(paper.net)}</td></tr>
  <tr><td>IVA totale</td><td class="num">${money(paper.vat)}</td></tr>` : ''}
  ${bolloApplies ? `<tr><td>Imposta di bollo<br><span style="font-size:10px;color:#6b7280">Esente IVA &gt; €77,47 — DPR 642/72</span></td><td class="num">${money(bolloAmount)}</td></tr>` : ''}
  <tr class="grand"><td>${vatKnown && !draft ? 'Totale fattura' : 'Totale'}</td><td class="num">${money(grandTotal)}</td></tr>
</table>

<p style="margin-top: 24px; font-size: 10px; color: #6b7280;">
  Documento generato il ${escapeHtml(issuedAtItalian)} ·
  Ordine ${escapeHtml(was ? order.channel : channelLabel(order.channel))} ${escapeHtml(order.channelOrderId)}
  ${invoiceNumber ? `· Fattura ${escapeHtml(invoiceNumber)}` : ''}
</p>

</body></html>`
}

/**
 * Render the operator-facing packing slip HTML. Bilingual
 * (Italian + English) since warehouse staff aren't always
 * fluent in Italian.
 */
/** `parcelId`: the slip of one parcel holds only what is in that parcel. */
export async function packingSlipHtml(orderId: string, parcelId?: string): Promise<string> {
  const order = await prisma.order.findUnique({
    where: { id: orderId },
    include: { items: true },
  })
  if (!order) throw new Error(`Order ${orderId} not found`)
  // O3 — the sender is the business the order belongs to; refused when it has no identity.
  const sender = await requireCompanyIdentity(['name', 'address'], 'the packing slip')

  // The address the parcel goes to (the Nexus override, else the channel address). The invoice above keeps the channel's
  // address: fiscal values are "as of the order". A nickname or a stand-in of the channel is no name.
  const shipTo = shipToOf({ ...order, customerName: order.channel === 'EBAY' ? null : order.customerName })
  const shipName = shipTo.name === ebayBuyerOf(order) ? null : shownName(shipTo.name)
  const town = [shipTo.postalCode, shipTo.city, shipTo.countryCode && `(${shipTo.countryCode})`].filter(Boolean).join(' ')
  const to = [shipName ? shipTo.company : null, shipTo.line1, shipTo.line2, town].filter((line): line is string => !!line)
  const inside = parcelId ? await prisma.shipmentItem.findMany({ where: { shipmentId: parcelId }, orderBy: { id: 'asc' }, select: { sku: true, quantity: true, productId: true, orderItemId: true } }) : null
  const lines = inside ? inside.map((it) => ({ ...it, orderedSku: order.items.find((line) => line.id === it.orderItemId)?.orderedSku ?? null })) : order.items
  const pieces = await pieceNames(prisma, lines.map((it) => it.productId), 'it')
  const today = italianDay(dayOf(new Date(), (await businessPlace()).timeZone))

  return `<!doctype html><html lang="it"><head><meta charset="utf-8">
<title>Distinta di spedizione — ${escapeHtml(order.channelOrderId)}</title>
<style>${PAPER_LOOK}${paperCss(`Distinta di spedizione · ${order.channelOrderId}`)}</style></head><body>
<h1>Distinta di spedizione / Packing slip</h1>
<div class="meta">
  <div>
    <h2>Mittente · From</h2>
    <div><strong>${escapeHtml(sender.name)}</strong></div>
    <div>${escapeHtml(sender.addressLine)}</div>
  </div>
  <div>
    <h2>Destinatario · Ship to</h2>
    <div><strong>${escapeHtml(shipName ?? shipTo.company ?? '')}</strong></div>
    ${to.map((line) => `<div>${escapeHtml(line)}</div>`).join('\n    ')}
  </div>
</div>

<h2>Contenuto · Contents</h2>
<table>
  <thead>
    <tr>
      <th>SKU</th>
      <th>Articolo · Item</th>
      <th class="num">Pezzi · Pieces</th>
    </tr>
  </thead>
  <tbody>
    ${lines
      .map(
        (it) => `
      <tr>
        <td class="any">${escapeHtml(it.sku)}</td>
        <td class="any words">${escapeHtml(pieces.get(it.productId ?? '')?.any ?? it.sku)}${it.orderedSku ? `<br><small>Ordinato · Ordered: ${escapeHtml(it.orderedSku)}</small>` : ''}</td>
        <td class="num">${it.quantity}</td>
      </tr>`,
      )
      .join('')}
  </tbody>
</table>

<p style="margin-top: 24px; font-size: 10px; color: #6b7280;">
  Ordine · Order ${escapeHtml(channelLabel(order.channel))} ${escapeHtml(order.channelOrderId)} ·
  Data · Date ${escapeHtml(today)}
</p>

</body></html>`
}

/**
 * Try-catch wrapper that logs errors at warn level. Used by
 * routes so a renderer failure doesn't 500 the operator's
 * print button — they get a small HTML error page instead.
 */
export async function safeRender(
  fn: () => Promise<string>,
  label: string,
): Promise<string> {
  try {
    return await fn()
  } catch (err) {
    logger.warn(`fiscal-pdf ${label} render failed`, {
      error: err instanceof Error ? err.message : String(err),
    })
    return `<!doctype html><html><body style="font-family:sans-serif;padding:24px">
      <h1>This paper could not be made</h1>
      <p>${escapeHtml(err instanceof Error ? err.message : String(err))}</p>
    </body></html>`
  }
}
