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
 *     Italian B2B fattura format. Lazy-assigns the invoice number
 *     via fiscal-invoice.service when one isn't already issued.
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

import prisma from '../db.js'
import { assignInvoiceNumber, getInvoiceForOrder } from './fiscal-invoice.service.js'
import { logger } from '../utils/logger.js'
import { shipToOf } from './orders/ship-to.js'
import { bolloOf, DEFAULT_VAT, drawPaper, drawUnkeptPaper, paperOf } from './fiscal-paper.js'
import { invoiceVat } from './fiscal-place.js'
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

function moneyIn(currency: string): (n: number) => string {
  const format = new Intl.NumberFormat('it-IT', { style: 'currency', currency })
  return (n) => format.format(n)
}

function fmtItDate(d: Date | string | null): string {
  if (!d) return ''
  const date = d instanceof Date ? d : new Date(d)
  return date.toLocaleDateString('it-IT', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
  })
}

const PRINT_CSS = `
  body { font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
         color: #1f2937; margin: 24px; font-size: 12px; }
  h1 { font-size: 18px; margin: 0 0 4px; }
  h2 { font-size: 13px; text-transform: uppercase; letter-spacing: 0.05em;
       color: #6b7280; margin: 16px 0 4px; }
  table { width: 100%; border-collapse: collapse; margin-top: 8px; }
  th, td { padding: 6px 8px; text-align: left; border-bottom: 1px solid #e5e7eb;
           vertical-align: top; }
  th { background: #f9fafb; font-size: 11px; text-transform: uppercase;
       letter-spacing: 0.05em; color: #4b5563; }
  .num { text-align: right; font-variant-numeric: tabular-nums; }
  .totals { margin-top: 12px; }
  .totals td { border: none; padding: 2px 8px; }
  .totals .grand { font-size: 14px; font-weight: 600; border-top: 2px solid #1f2937;
                   padding-top: 6px; }
  .meta { display: grid; grid-template-columns: 1fr 1fr; gap: 24px; margin-top: 12px; }
  .badge { display: inline-block; padding: 1px 6px; border-radius: 3px;
           background: #fef3c7; color: #92400e; font-size: 10px; }
  @media print { body { margin: 16px; } }
`

/**
 * Render the Italian fattura HTML for an order. Lazy-assigns the
 * fiscal invoice number when none has been issued yet (idempotent
 * via fiscal-invoice.service).
 */
export async function invoiceHtml(orderId: string): Promise<string> {
  const order = await prisma.order.findUnique({
    where: { id: orderId },
    include: {
      items: true,
    },
  })
  if (!order) throw new Error(`Order ${orderId} not found`)
  // O3 — the seller's legal identity first: a business without one is refused before a number is taken.
  const issuer = await requireInvoiceIdentity()

  // Fetch-or-assign the invoice number. Only IT-marketplace orders and marked buyers
  // get a fiscal invoice here; other orders use a "Pro forma" header (fiscal-place.ts).
  const { kind, why } = await invoiceVat(order)
  let invoiceLabel = 'PRO FORMA'
  let invoiceNumber = ''
  let inv: Awaited<ReturnType<typeof getInvoiceForOrder>> = null
  let issuedAtItalian = fmtItDate(new Date())
  if (kind === 'FISCAL') inv = (await getInvoiceForOrder(orderId)) ?? (await assignInvoiceNumber(orderId))
  // An eBay order of a buyer nobody marked: looking at it takes no number; one that a person made stands on it.
  if (kind === 'EBAY') inv = await getInvoiceForOrder(orderId)
  // Nobody knows the VAT of this order, and no sums were kept: the draft says so and shows no VAT.
  if (why && !inv?.sums) inv = null
  const vatKnown = !why || !!inv
  if (inv) {
    invoiceNumber = inv.invoiceNumber
    invoiceLabel = `Fattura n. ${inv.invoiceNumber}`
    issuedAtItalian = fmtItDate(inv.issuedAt)
  }

  // The amounts: kept with the number; a number without kept sums is drawn by the rule of its moment; a pro forma from the
  // order of now, by the way the business counts now (paper-rule.ts).
  // VAT 22 % on Italian orders when a line has no rate (legacy); prices hold the VAT.
  const usualVat = kind === 'DRAFT' ? 0 : DEFAULT_VAT
  const sums = inv ? inv.sums : (await paperRule()).on ? paperOf(order, usualVat) : null
  const paper = sums ? drawPaper(sums) : drawUnkeptPaper(order, inv?.issuedAt ?? new Date(), { usualVat })
  // In the money the buyer paid. A paper that says the goods only always said €.
  const money = moneyIn(sums?.currency ?? 'EUR')
  const lines = paper.lines
  const vatByRate = paper.byRate

  // FU.4 — bollo virtuale (€2 stamp duty). Italian law: when the
  // VAT-exempt portion of an invoice exceeds €77.47, the issuer
  // owes a €2 stamp duty paid via virtual bollo. Common for
  // cross-border B2B (non-EU exports), intra-EU reverse charge,
  // and Article-10 exempt sales.
  const bolloAmount = vatKnown ? bolloOf(paper) : 0
  const bolloApplies = bolloAmount > 0
  const grandTotal = paper.gross + bolloAmount

  const ship = (order.shippingAddress ?? {}) as any
  const shipLine1 = ship.line1 ?? ship.AddressLine1 ?? ship.address1 ?? ship.street ?? ''
  const shipCity = ship.city ?? ship.City ?? ''
  const shipPostal = ship.postalCode ?? ship.PostalCode ?? ship.postal_code ?? ''
  const shipCountry = ship.countryCode ?? ship.CountryCode ?? ship.country_code ?? ship.country ?? ''

  return `<!doctype html><html lang="it"><head><meta charset="utf-8">
<title>${escapeHtml(invoiceLabel)} — ${escapeHtml(order.channelOrderId)}</title>
<style>${PRINT_CSS}</style></head><body>
<h1>${escapeHtml(invoiceLabel)}</h1>
<div class="meta">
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
    <div><strong>${escapeHtml(order.customerName)}</strong></div>
    <div>${escapeHtml(shipLine1)}</div>
    <div>${escapeHtml(shipPostal)} ${escapeHtml(shipCity)} (${escapeHtml(shipCountry)})</div>
    ${order.codiceFiscale ? `<div>C.F.: ${escapeHtml(order.codiceFiscale)}</div>` : ''}
    ${order.partitaIva ? `<div>P. IVA: ${escapeHtml(order.partitaIva)}</div>` : ''}
    ${order.codiceDestinatario ? `<div>Codice destinatario: ${escapeHtml(order.codiceDestinatario)}</div>` : ''}
    ${order.pecEmail ? `<div>PEC: ${escapeHtml(order.pecEmail)}</div>` : ''}
    <div>${escapeHtml(order.customerEmail)}</div>
  </div>
</div>

<h2>Dettaglio</h2>
<table>
  <thead>
    <tr>
      <th>SKU</th>
      <th>Descrizione</th>
      <th class="num">Qtà</th>
      <th class="num">Prezzo unit.</th>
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
        <td>${escapeHtml(l.name)}</td>
        <td>${escapeHtml(l.name)}${l.discount > 0 ? `<br><small>Sconto: −${money(l.discount)}</small>` : ''}</td>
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
<table>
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
</table>` : `<p>IVA non calcolata: il Paese o l'aliquota di questo ordine non sono noti. Questo documento non è una fattura.</p>`}

<table class="totals" style="width: 320px; margin-left: auto;">
  ${paper.discount > 0 ? `<tr><td>Sconto già detratto</td><td class="num">${money(paper.discount)}</td></tr>\n  ` : ''}${vatKnown ? `<tr><td>Imponibile</td><td class="num">${money(paper.net)}</td></tr>
  <tr><td>IVA totale</td><td class="num">${money(paper.vat)}</td></tr>` : ''}
  ${bolloApplies ? `<tr><td>Imposta di bollo<br><span style="font-size:10px;color:#6b7280">Esente IVA &gt; €77,47 — DPR 642/72</span></td><td class="num">${money(bolloAmount)}</td></tr>` : ''}
  <tr class="grand"><td>${vatKnown ? 'Totale fattura' : 'Totale'}</td><td class="num">${money(grandTotal)}</td></tr>
</table>

<p style="margin-top: 24px; font-size: 10px; color: #6b7280;">
  Documento generato il ${escapeHtml(issuedAtItalian)} ·
  Ordine ${escapeHtml(order.channel)} ${escapeHtml(order.channelOrderId)}
  ${invoiceNumber ? `· Fattura ${escapeHtml(invoiceNumber)}` : ''}
</p>

</body></html>`
}

/**
 * Render the operator-facing packing slip HTML. Bilingual
 * (Italian + English) since warehouse staff aren't always
 * fluent in Italian.
 */
export async function packingSlipHtml(orderId: string): Promise<string> {
  const order = await prisma.order.findUnique({
    where: { id: orderId },
    include: { items: true },
  })
  if (!order) throw new Error(`Order ${orderId} not found`)
  // O3 — the sender is the business the order belongs to; refused when it has no identity.
  const sender = await requireCompanyIdentity(['name', 'address'], 'the packing slip')

  // The ship-to the parcel goes to (the Nexus override, else the channel address). The invoice above keeps the
  // channel address: fiscal values are "as of the order".
  const shipTo = shipToOf(order)
  const ship = (order.shippingAddress ?? {}) as any
  const shipName = (shipTo.edited ? shipTo.name : ship.name ?? ship.Name ?? shipTo.name) ?? ''
  const shipLine1 = shipTo.line1 ?? ''
  const shipCity = shipTo.city ?? ''
  const shipPostal = shipTo.postalCode ?? ''
  const shipCountry = shipTo.countryCode ?? ship.country ?? ''

  return `<!doctype html><html lang="it"><head><meta charset="utf-8">
<title>Packing slip — ${escapeHtml(order.channelOrderId)}</title>
<style>${PRINT_CSS}</style></head><body>
<h1>Documento di trasporto / Packing slip</h1>
<div class="meta">
  <div>
    <h2>Mittente · From</h2>
    <div><strong>${escapeHtml(sender.name)}</strong></div>
    <div>${escapeHtml(sender.addressLine)}</div>
  </div>
  <div>
    <h2>Destinatario · Ship to</h2>
    <div><strong>${escapeHtml(shipName)}</strong></div>
    <div>${escapeHtml(shipLine1)}</div>
    <div>${escapeHtml(shipPostal)} ${escapeHtml(shipCity)} (${escapeHtml(shipCountry)})</div>
  </div>
</div>

<h2>Articoli · Items</h2>
<table>
  <thead>
    <tr>
      <th>SKU</th>
      <th>Descrizione · Description</th>
      <th class="num">Qtà · Qty</th>
    </tr>
  </thead>
  <tbody>
    ${order.items
      .map(
        (it) => `
      <tr>
        <td>${escapeHtml(it.sku)}</td>
        <td>${escapeHtml(it.sku)}${it.orderedSku ? `<br><small>Ordinato · Ordered: ${escapeHtml(it.orderedSku)}</small>` : ''}</td>
        <td class="num">${it.quantity}</td>
      </tr>`,
      )
      .join('')}
  </tbody>
</table>

<p style="margin-top: 24px; font-size: 10px; color: #6b7280;">
  Ordine ${escapeHtml(order.channel)} ${escapeHtml(order.channelOrderId)} ·
  Generato il ${escapeHtml(fmtItDate(new Date()))}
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
      <h1>Errore di rendering</h1>
      <p>${escapeHtml(err instanceof Error ? err.message : String(err))}</p>
    </body></html>`
  }
}
