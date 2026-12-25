import { marketLanguages } from '../pim/market-languages.js'
/**
 * Compliant Amazon review-insert cards (PDF).
 *
 * One printable A6 card per product: brand + product name + an HONEST-review
 * request + a QR code that opens the Amazon "write a review" page for that ASIN
 * on the buyer's marketplace. The customer scans, lands logged-in on Amazon's
 * review form, and submits.
 *
 * Amazon ToS guardrails baked into the copy: we ask for an *honest* review only
 * — never "positive", never an incentive, and never "contact us instead of a bad
 * review" (review gating is prohibited). A QR to Amazon's own review page is
 * allowed. Customer-facing copy localises per marketplace (it/de/fr/es/en); the
 * operator-facing app stays English.
 *
 * Reuses pdfkit + qrcode (see development-pack-pdf.service.ts).
 */

import PDFDocument from 'pdfkit'
import QRCode from 'qrcode'
import { logger } from '../../utils/logger.js'
import { fitWords } from '../pdf-table.js'

export interface InsertProduct {
  name: string
  asin: string
  marketplace?: string | null
}

export interface ReviewInsertInput {
  brand: string
  marketplace: string
  products: InsertProduct[]
}

// marketplace short-code → Amazon TLD (mirrors MARKETPLACE_TZ in review-timing.service)
const MARKETPLACE_TLD: Record<string, string> = {
  IT: 'it', DE: 'de', FR: 'fr', ES: 'es', NL: 'nl', BE: 'com.be',
  PL: 'pl', SE: 'se', UK: 'co.uk', GB: 'co.uk', IE: 'ie', TR: 'com.tr',
}

function tldFor(code: string): string {
  return MARKETPLACE_TLD[(code || '').toUpperCase()] || 'it'
}

/** Amazon "write a review" deep link for an ASIN on the buyer's marketplace. */
function reviewUrl(asin: string, marketplace: string): string {
  return `https://www.amazon.${tldFor(marketplace)}/review/create-review?asin=${encodeURIComponent(asin)}`
}

type Lang = 'it' | 'de' | 'fr' | 'es' | 'en'

// All copy is honest-review only: no incentive, no "positive", no diversion.
const COPY: Record<Lang, { headline: string; body: (brand: string) => string; cta: string }> = {
  it: {
    headline: 'La sua opinione conta',
    body: (b) =>
      `Grazie per aver scelto ${b}. Se ha un momento, lasci una recensione sincera sul suo acquisto: ci aiuta a migliorare e aiuta altri motociclisti a scegliere bene.`,
    cta: 'Inquadri il codice QR per recensire su Amazon',
  },
  de: {
    headline: 'Ihre Meinung zählt',
    body: (b) =>
      `Vielen Dank, dass Sie sich für ${b} entschieden haben. Wenn Sie einen Moment Zeit haben, schreiben Sie eine ehrliche Bewertung zu Ihrem Kauf: Sie helfen uns, besser zu werden, und anderen Motorradfahrern bei der Wahl.`,
    cta: 'QR-Code scannen und auf Amazon bewerten',
  },
  fr: {
    headline: 'Votre avis compte',
    body: (b) =>
      `Merci d'avoir choisi ${b}. Si vous avez un instant, laissez un avis honnête sur votre achat : vous nous aidez à nous améliorer et aidez d'autres motards à bien choisir.`,
    cta: 'Scannez le code QR pour laisser un avis sur Amazon',
  },
  es: {
    headline: 'Su opinión cuenta',
    body: (b) =>
      `Gracias por elegir ${b}. Si tiene un momento, deje una reseña sincera sobre su compra: nos ayuda a mejorar y ayuda a otros motoristas a elegir bien.`,
    cta: 'Escanee el código QR para dejar una reseña en Amazon',
  },
  en: {
    headline: 'Your opinion counts',
    body: (b) =>
      `Thanks for choosing ${b}. If you have a moment, please leave an honest review of your purchase — you help us improve and help other riders choose well.`,
    cta: 'Scan the QR to leave a review on Amazon',
  },
}

const INK = '#111111'
const ACCENT = '#dc2626'
const MUTED = '#555555'
const FAINT = '#999999'

function drawCard(doc: PDFKit.PDFDocument, brand: string, p: InsertProduct, qr: Buffer, marketplace: string, lang: Lang) {
  const W = doc.page.width
  const M = doc.page.margins.left
  const cx = W / 2
  const innerW = W - 2 * M
  const copy = COPY[lang]
  const name = p.name.length > 64 ? `${p.name.slice(0, 61)}…` : p.name

  // The parts stand under each other. The card is small and the QR code keeps its size and its white edge, so the words above it
  // get smaller until all of them fit: the name in at most two lines, then the text. Nothing reaches the bottom margin, where
  // pdfkit would add an empty back.
  const qrSize = 132
  const footerY = doc.page.height - 56
  const qrLowest = footerY - 32 - qrSize
  const middle = { width: innerW, align: 'center' as const }

  // brand wordmark
  const title = brand.toUpperCase(), spaced = { ...middle, characterSpacing: 2 }
  doc.fillColor(INK).font('Helvetica-Bold')
  const tooBig = (size: number) => { doc.fontSize(size); return title.split(/\s+/).some((word) => doc.widthOfString(word, { characterSpacing: 2 }) > innerW) || doc.heightOfString(title, spaced) > doc.currentLineHeight(true) * 2.1 }
  let size = 22
  while (size > 8 && tooBig(size)) size -= 0.5
  // Still too long at the smallest size: "…" says that there is more.
  doc.fontSize(size).text(title, M, 32, { ...spaced, height: doc.currentLineHeight(true) * 2.1, ellipsis: '…' })
  let y = 32 + Math.min(doc.heightOfString(title, spaced), doc.currentLineHeight(true) * 2.1) + 7

  // accent rule
  doc.moveTo(cx - 26, y).lineTo(cx + 26, y).lineWidth(2).strokeColor(ACCENT).stroke()
  y += 14

  // headline
  doc.fillColor(INK).font('Helvetica-Bold').fontSize(13)
  doc.text(copy.headline, M, y, { ...middle, lineBreak: false })
  y += 22

  // body
  const body = copy.body(brand), lines = { ...middle, lineGap: 1.5 }
  doc.fillColor(MUTED).font('Helvetica')
  let small = 9.5
  while (small > 6 && y + doc.fontSize(small).heightOfString(body, lines) + 8 > qrLowest) small -= 0.25
  doc.fontSize(small).text(body, M, y, { ...lines, height: qrLowest - y - 6, ellipsis: '…' })
  y += Math.min(doc.heightOfString(body, lines), qrLowest - y - 6) + 8

  // QR centred
  const qrY = Math.min(qrLowest, Math.max(154, y))
  doc.image(qr, cx - qrSize / 2, qrY, { width: qrSize, height: qrSize })

  // CTA under the QR
  doc.fillColor(INK).font('Helvetica-Bold')
  doc.fontSize(fitWords(doc, copy.cta.replace(/ /g, '\u00a0'), innerW, 9)).text(copy.cta, M, qrY + qrSize + 8, { ...middle, lineBreak: false })

  // footer: product name + the marketplace site (kept above the bottom margin)
  doc.fillColor(MUTED).font('Helvetica').fontSize(7.5)
  doc.text(name, M, footerY, { ...middle, height: doc.currentLineHeight(true), ellipsis: '…' })
  doc.fillColor(FAINT).fontSize(7)
  doc.text(`amazon.${tldFor(marketplace)}`, M, footerY + 14, { ...middle, lineBreak: false })
}

export async function buildReviewInsertPdf(input: ReviewInsertInput): Promise<Buffer> {
  // The business's own name (review-inserts.service.ts reads it from its identity); never another business's.
  const brand = input.brand.trim()
  const products = input.products.filter((p) => p.asin && p.asin.trim())
  // Resolve before opening a PDF stream: missing reviewed copy must not leave it open.
  const languages = new Map<string, Lang>()
  for (const p of products) {
    const mk = (p.marketplace || input.marketplace || 'IT').toString()
    if (languages.has(mk)) continue
    const language = (await marketLanguages('AMAZON', mk))[0]
    if (!(language in COPY)) throw new Error(`No reviewed review-insert copy is available for ${language} (${mk}).`)
    languages.set(mk, language as Lang)
  }

  const doc = new PDFDocument({ size: 'A6', margin: 28, autoFirstPage: false })
  const chunks: Buffer[] = []
  doc.on('data', (c: Buffer) => chunks.push(c))
  const done = new Promise<Buffer>((resolve, reject) => {
    doc.on('end', () => resolve(Buffer.concat(chunks)))
    doc.on('error', reject)
  })

  if (products.length === 0) {
    doc.addPage()
    doc.fillColor(INK).font('Helvetica').fontSize(11)
    doc.text('No products with an Amazon ASIN to print.', 28, 120, {
      width: doc.page.width - 56,
      align: 'center',
    })
    doc.end()
    return done
  }

  for (const p of products) {
    const mk = (p.marketplace || input.marketplace || 'IT').toString()
    const language = languages.get(mk)!
    const url = reviewUrl(p.asin, mk)
    const qr = await QRCode.toBuffer(url, { margin: 1, width: 360, errorCorrectionLevel: 'M' })
    doc.addPage()
    try {
      drawCard(doc, brand, p, qr, mk, language)
    } catch (err: any) {
      logger.warn('review-insert card draw failed', { asin: p.asin, error: err?.message })
    }
  }

  doc.end()
  return done
}
