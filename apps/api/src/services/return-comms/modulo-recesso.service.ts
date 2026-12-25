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
  /** Who bought (orders/paper-buyer.ts). What nobody knows is a line to fill in by hand. */
  buyer: { name: string | null; address: string[]; email: string | null }
  items: Array<{ sku: string; quantity: number; productName?: string | null }>
  orderDate: Date | null
  /** The day of the dates below is the day of the business. */
  timeZone?: string
  /** When the customer received the goods (drives the 14-day window). */
  deliveredAt: Date | null
}

/** The words of the model form: Annex I, part B, of Directive 2011/83/EU, and of the Italian consumer code. */
const FOOTER_TEXT_IT = '(*) Cancellare la dicitura inutile. Modulo di recesso tipo ai sensi dell’art. 49, comma 1, lett. h), del D.Lgs. 206/2005 (Codice del consumo).'
const FOOTER_TEXT_EN = '(*) Delete as appropriate.'

/** The page: A4 with these edges. The two lines of the law stand on the last 40 points above the lower edge. */
const LEFT = 56, WIDTH = 484, RIGHT = LEFT + WIDTH, FOOT = 742
const BY_HAND = '_'.repeat(34)
/** What stands under the last piece: the buyer, the signature. */
const LAST = 200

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
        margins: { top: 48, left: LEFT, right: LEFT, bottom: 48 },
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
        .text('Modulo di recesso tipo', { align: 'center' })
        .moveDown(0.2)
        .fontSize(11)
        .fillColor('#475569')
        .text('Model withdrawal form', { align: 'center' })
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
        ? input.orderDate.toLocaleDateString('it-IT', { year: 'numeric', month: 'long', day: 'numeric', timeZone: input.timeZone })
        : '—'
      const deliveredStr = input.deliveredAt
        ? input.deliveredAt.toLocaleDateString('it-IT', { year: 'numeric', month: 'long', day: 'numeric', timeZone: input.timeZone })
        : '—'
      doc
        .fontSize(10)
        .fillColor('#0f172a')
        .text('Riferimenti ordine / Order references:', { continued: false })
        .moveDown(0.2)
        .fontSize(11)
        .text(`Numero RMA: ${input.rmaNumber ?? '—'}`)
        .text(`Numero dell’ordine / Order number: ${input.channelOrderId ?? '—'}`)
        .text(`Ordinato il (*) / Ordered on (*): ${orderDateStr}`)
        .text(`Ricevuto il (*) / Received on (*): ${deliveredStr}`)
        .moveDown(0.8)

      // Withdrawal statement (legal text)
      doc
        .fontSize(11)
        .fillColor('#0f172a')
        .text(
          'Con la presente io/noi (*) notifico/notifichiamo (*) il recesso dal mio/nostro (*) contratto di vendita dei seguenti beni (*):',
          { align: 'left' },
        )
        .moveDown(0.2)
        .fontSize(10)
        .fillColor('#64748b')
        .text(
          'I/We (*) hereby give notice that I/We (*) withdraw from my/our (*) contract of sale of the following goods (*):',
          { align: 'left' },
        )
        .moveDown(0.6)

      // Item table; its heads stand on every page.
      const heads = (top: number): number => {
        doc.fontSize(11).fillColor('#0f172a').font('Helvetica-Bold')
        doc.text('SKU', LEFT, top, { width: 130 })
        doc.text('Articolo / Item', 200, top, { width: 250 })
        doc.text('Qtà / Qty', 460, top, { width: 80, align: 'right' })
        doc.font('Helvetica').moveTo(LEFT, top + 18).lineTo(RIGHT, top + 18).strokeColor('#e2e8f0').stroke()
        return top + 24
      }
      let y = heads(doc.y)
      input.items.forEach((it, i) => {
        const name = it.productName ?? it.sku
        doc.fontSize(10).fillColor('#0f172a')
        // A long title takes the lines it needs; the next piece starts under it. The last one leaves room for the buyer and the signature.
        const height = Math.max(doc.heightOfString(it.sku, { width: 130 }), doc.heightOfString(name, { width: 250 }))
        if (y + height > (i === input.items.length - 1 ? FOOT - LAST : FOOT)) { doc.addPage(); y = heads(48); doc.fontSize(10).fillColor('#0f172a') }
        doc.text(it.sku, LEFT, y, { width: 130 })
        doc.text(name, 200, y, { width: 250 })
        doc.text(String(it.quantity), 460, y, { width: 80, align: 'right', lineBreak: false })
        y += height + 5
      })

      // Customer block: over the whole width, one line for each part of the address.
      doc
        .fontSize(10)
        .fillColor('#0f172a')
        .text('Consumatore / Consumer:', LEFT, y + 14, { width: WIDTH })
        .moveDown(0.2)
        .fontSize(11)
        .text(`Nome del/dei consumatore/i / Name of consumer(s): ${input.buyer.name ?? BY_HAND}`, { width: WIDTH })
      const [first, ...others] = input.buyer.address
      doc.text(`Indirizzo / Address of consumer(s): ${first ?? BY_HAND}`, { width: WIDTH })
      for (const line of others) doc.text(line, { width: WIDTH })
      if (input.buyer.email) doc.text(`Email: ${input.buyer.email}`, { width: WIDTH })

      // Signature line
      const sigY = Math.max(doc.y + 14, y + 90)
      doc.moveTo(LEFT, sigY + 24).lineTo(290, sigY + 24).strokeColor('#94a3b8').stroke()
      doc.moveTo(310, sigY + 24).lineTo(RIGHT, sigY + 24).strokeColor('#94a3b8').stroke()
      doc.fontSize(9).fillColor('#64748b')
      doc.text('Firma del/dei consumatore/i (solo se il presente modulo è notificato in versione cartacea) / Signature of consumer(s) (only if this form is notified on paper)', LEFT, sigY + 28, { width: 234 })
      doc.text('Data / Date', 310, sigY + 28, { width: 230 })

      // Footer (legal disclaimer)
      doc
        .fontSize(8)
        .fillColor('#94a3b8')
        .text(FOOTER_TEXT_IT, LEFT, FOOT, { width: WIDTH, align: 'center' })
        .moveDown(0.2)
        .text(FOOTER_TEXT_EN, LEFT, undefined, { width: WIDTH, align: 'center' })

      doc.end()
    } catch (err) {
      reject(err instanceof Error ? err : new Error(String(err)))
    }
  })
}
