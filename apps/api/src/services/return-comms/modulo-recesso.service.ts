/**
 * R6.3 — Modulo di Recesso PDF generator.
 *
 * Italian consumer law (D.Lgs. 21/2014, recepito Direttiva
 * 2011/83/UE) requires the seller to make a withdrawal-form
 * template available to the buyer. The standardized text is in
 * Allegato I parte B. We render that text with the buyer's order
 * details pre-filled (date, item list, channel order id) so the
 * customer doesn't have to retype.
 *
 * The form is a single A4 page in Italian; we add an English
 * translation line under each Italian section because Xavia's
 * Shopify DTC funnel takes orders worldwide.
 *
 * Output: PDF Buffer. The route at /returns/:id/modulo-recesso.pdf
 * streams it with Content-Type: application/pdf so the browser
 * download flow works without an intermediate file write.
 *
 * The pdfkit dependency was already in the API package (used by
 * label-generation flows). No new dep.
 */

import PDFDocument from 'pdfkit'
import { requireCompanyIdentity } from '../business-identity.service.js'

export interface ModuloRecessoInput {
  rmaNumber: string | null
  channelOrderId: string | null
  customerName: string | null
  customerEmail: string | null
  shippingAddress: Record<string, unknown> | null
  items: Array<{ sku: string; quantity: number; productName?: string | null }>
  orderDate: Date | null
  /** When the customer received the goods (drives the 14-day window). */
  deliveredAt: Date | null
}

/** The places on the page: left and right edge, the first line of a new page, and the end of the last line. */
const LEFT = 56, RIGHT = 540, WIDTH = RIGHT - LEFT, TOP = 56, BOTTOM = 785

const FOOTER_TEXT_IT =
  'Modulo di recesso ai sensi dell’art. 49 del D.Lgs. 21/2014. ' +
  'Il diritto di recesso può essere esercitato entro 14 giorni dalla ' +
  'consegna senza fornire alcuna motivazione.'

const FOOTER_TEXT_EN =
  'Withdrawal form per Art. 49 D.Lgs. 21/2014 (EU Directive 2011/83/EU). ' +
  'The right of withdrawal may be exercised within 14 days of receipt of the goods, ' +
  'without giving any reason.'

function formatAddress(addr: Record<string, unknown> | null): string {
  if (!addr) return '—'
  const a = addr as any
  const parts = [
    a.AddressLine1 ?? a.addressLine1 ?? a.street,
    a.AddressLine2 ?? a.addressLine2,
    [a.PostalCode ?? a.postalCode, a.City ?? a.city].filter(Boolean).join(' '),
    a.StateOrRegion ?? a.stateOrProvince ?? a.state,
    a.CountryCode ?? a.countryCode ?? a.country,
  ].filter(Boolean)
  return parts.join(', ')
}

/**
 * Generate the Modulo as a PDF buffer. Returns once the document
 * is fully serialized — pdfkit's `end()` triggers the 'end' event
 * after streams finalize.
 */
export async function buildModuloRecessoPdf(input: ModuloRecessoInput): Promise<Buffer> {
  // O3 — addressed to the business the return belongs to: its company identity (Settings › Company; for Xavia
  // NEXUS_ISSUER_* fills a gap); refused when it lacks a name or a full address — never a placeholder address.
  const company = await requireCompanyIdentity(['name', 'address'], 'the withdrawal form')
  const recipient = [company.name, ...company.postalLines, ...(company.email ? [`Email: ${company.email}`] : [])]
  return new Promise((resolve, reject) => {
    try {
      const doc = new PDFDocument({
        size: 'A4',
        margin: 56,
        info: {
          Title: `Modulo di Recesso ${input.rmaNumber ?? input.channelOrderId ?? ''}`.trim(),
          Author: company.name,
          Subject: 'Modulo di Recesso / Withdrawal Form',
          Keywords: 'recesso withdrawal return EU consumer rights',
        },
      })
      const chunks: Buffer[] = []
      doc.on('data', (c) => chunks.push(c))
      doc.on('end', () => resolve(Buffer.concat(chunks)))
      doc.on('error', reject)

      // Header
      doc
        .fontSize(20)
        .fillColor('#0f172a')
        .text('Modulo di Recesso', { align: 'center' })
        .moveDown(0.2)
        .fontSize(11)
        .fillColor('#475569')
        .text('Withdrawal Form', { align: 'center' })
        .moveDown(0.5)

      // Recipient block: the business the return belongs to (O3, business-identity.service).
      doc
        .fontSize(10)
        .fillColor('#0f172a')
        .text('Destinatario / Recipient:', { continued: false })
        .moveDown(0.2)
        .fontSize(11)
      for (const line of recipient) doc.text(line)
      doc.moveDown(0.8)

      // Order context
      const orderDateStr = input.orderDate
        ? input.orderDate.toLocaleDateString('it-IT', { year: 'numeric', month: 'long', day: 'numeric' })
        : '—'
      const deliveredStr = input.deliveredAt
        ? input.deliveredAt.toLocaleDateString('it-IT', { year: 'numeric', month: 'long', day: 'numeric' })
        : '—'
      doc
        .fontSize(10)
        .fillColor('#0f172a')
        .text('Riferimenti ordine / Order references:', { continued: false })
        .moveDown(0.2)
        .fontSize(11)
        .text(`Numero RMA: ${input.rmaNumber ?? '—'}`)
        .text(`ID ordine canale / Channel order id: ${input.channelOrderId ?? '—'}`)
        .text(`Data ordine / Order date: ${orderDateStr}`)
        .text(`Data ricezione / Date received: ${deliveredStr}`)
        .moveDown(0.8)

      // Withdrawal statement (legal text)
      doc
        .fontSize(11)
        .fillColor('#0f172a')
        .text(
          'Con la presente io / noi sottoscritti notifichiamo il recesso dal nostro contratto di vendita dei seguenti beni:',
          { align: 'left' },
        )
        .moveDown(0.2)
        .fontSize(10)
        .fillColor('#64748b')
        .text(
          'I hereby give notice that I/we withdraw from my/our contract of sale of the following goods:',
          { align: 'left' },
        )
        .moveDown(0.6)

      // Everything under the table, counted before it is drawn: the last piece, the buyer, the signature and the law stand on one page.
      const high = (words: string, size: number) => doc.fontSize(size).heightOfString(words, { width: WIDTH })
      const buyer = [
        `Nome / Name: ${input.customerName ?? '—'}`,
        `Email: ${input.customerEmail ?? '—'}`,
        `Indirizzo / Address: ${formatAddress(input.shippingAddress)}`,
      ]
      const law = high(FOOTER_TEXT_IT, 8) + 2 + high(FOOTER_TEXT_EN, 8)
      const end = 30 + buyer.reduce((sum, line) => sum + high(line, 11), 0) + 60 + law + 12

      // Item table; its heads stand on every page.
      const heads = (top: number): number => {
        doc.fontSize(11).fillColor('#0f172a').font('Helvetica-Bold')
        doc.text('SKU', LEFT, top, { width: 130 })
        doc.text('Articolo / Item', 200, top, { width: 240 })
        doc.text('Qtà / Qty', 460, top, { width: 60, align: 'right' })
        doc.font('Helvetica').moveTo(LEFT, top + 18).lineTo(RIGHT, top + 18).strokeColor('#e2e8f0').stroke()
        return top + 24
      }
      let y = heads(doc.y)
      input.items.forEach((it, i) => {
        const name = it.productName ?? it.sku
        doc.fontSize(10)
        // A long name takes the lines it needs; the next piece starts under it.
        const height = Math.max(18, doc.heightOfString(it.sku, { width: 130 }) + 5, doc.heightOfString(name, { width: 240 }) + 5)
        if (y + height + (i === input.items.length - 1 ? end : 0) > BOTTOM) { doc.addPage(); y = heads(TOP) }
        doc.fontSize(10).fillColor('#0f172a')
        doc.text(it.sku, LEFT, y, { width: 130 })
        doc.text(name, 200, y, { width: 240 })
        doc.text(String(it.quantity), 460, y, { width: 60, align: 'right' })
        y += height
      })

      // Customer block, over the whole width
      doc
        .fontSize(10)
        .fillColor('#0f172a')
        .text('Consumatore / Consumer:', LEFT, y + 16, { width: WIDTH })
        .moveDown(0.2)
        .fontSize(11)
      for (const line of buyer) doc.text(line, { width: WIDTH })

      // Signature line
      const sigY = Math.min(doc.y + 15, BOTTOM - law - 52)
      doc.moveTo(LEFT, sigY + 24).lineTo(290, sigY + 24).strokeColor('#94a3b8').stroke()
      doc.moveTo(310, sigY + 24).lineTo(RIGHT, sigY + 24).strokeColor('#94a3b8').stroke()
      doc.fontSize(9).fillColor('#64748b')
      doc.text('Firma del consumatore / Consumer signature', LEFT, sigY + 28, { width: 234 })
      doc.text('Data / Date', 310, sigY + 28, { width: 230 })

      // Footer (legal disclaimer): both languages at the foot of the same page
      doc
        .fontSize(8)
        .fillColor('#94a3b8')
        .text(FOOTER_TEXT_IT, LEFT, BOTTOM - law, { width: WIDTH, align: 'center' })
        .moveDown(0.2)
        .text(FOOTER_TEXT_EN, LEFT, undefined, { width: WIDTH, align: 'center' })

      doc.end()
    } catch (err) {
      reject(err instanceof Error ? err : new Error(String(err)))
    }
  })
}
