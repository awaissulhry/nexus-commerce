/**
 * The paper of a label: GET /fulfillment/shipments/labels.pdf?ids=a,b (06-9, 06-17). One parcel or many, always one PDF.
 *
 *   Amazon Buy Shipping   the file stands in our own table as a "data:" address. A browser refuses to open such an address in a
 *                         tab, so the label was paid and could not be printed. Amazon packs it with gzip: it is unpacked here.
 *   Sendcloud             the file stands at Sendcloud and asks for the keys of the account that bought it: we fetch it.
 *                         While Sendcloud is only a stand-in (NEXUS_ENABLE_SENDCLOUD_REAL is not on), a page says "test label".
 *   anywhere else         one parcel: the browser goes to the address. Many: a page says where to open it.
 *
 * A label that cannot be read never disappears in silence: a page in its place says which order, and why. Nothing is bought, nothing
 * is written.
 */
import { gunzipSync } from 'node:zlib'
import { PDFDocument, StandardFonts } from 'pdf-lib'
import prisma from '../../db.js'
import { logger } from '../../utils/logger.js'
import { waitRefusal, WAIT_SELECT } from './order-wait.js'

export const LABELS_MAX = 200
const PAGE: [number, number] = [288, 432] // 4 × 6 inches, the size of a label
type Paper = { pdf: Uint8Array } | { png: Uint8Array } | { href: string } | { why: string }
/** `pdf`: the file. `href`: the browser goes there. Neither: `status` and `words` say why. */
export interface LabelPaper { ok: boolean; pdf?: Buffer; href?: string; status?: number; words?: string }

const isPdf = (bytes: Uint8Array) => Buffer.from(bytes.subarray(0, 5)).toString('latin1') === '%PDF-'
const isPng = (bytes: Uint8Array) => bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47

/** The bytes of a "data:" address, unpacked when they are packed. */
export function fileOfData(address: string): Paper {
  const text = /^data:[^,]*;base64,(.*)$/s.exec(address)?.[1]
  if (!text) return { why: 'The stored file cannot be read' }
  let bytes: Buffer = Buffer.from(text, 'base64')
  try { if (bytes[0] === 0x1f && bytes[1] === 0x8b) bytes = gunzipSync(bytes) } catch { return { why: 'The stored file cannot be read' } }
  return isPdf(bytes) ? { pdf: bytes } : isPng(bytes) ? { png: bytes } : { why: 'The stored file is no PDF' }
}

const isSendcloud = (address: string) => { try { const url = new URL(address); return url.protocol === 'https:' && /(^|\.)sendcloud\.(sc|com|dev)$/.test(url.hostname) } catch { return false } }

type Parcel = { id: string; status: string; labelUrl: string | null; warehouseId: string | null; trackingNumber: string | null; order: ({ channelOrderId: string } & Record<string, unknown>) | null }

async function paperOf(parcel: Parcel): Promise<Paper> {
  if (!parcel.labelUrl) return { why: 'No label is stored for it' }
  // A second paper label ships as well as the first: not while the parcel waits.
  const waits = parcel.status === 'LABEL_PRINTED' && parcel.order ? waitRefusal(parcel.order as never, undefined, { printed: true }) : null
  if (waits) return { why: waits.body.error }
  if (parcel.status === 'CANCELLED') return { why: 'The order is cancelled. Do not send this parcel' }
  if (parcel.labelUrl.startsWith('data:')) return fileOfData(parcel.labelUrl)
  if (!isSendcloud(parcel.labelUrl)) return /^https:\/\//.test(parcel.labelUrl) ? { href: parcel.labelUrl } : { why: 'The stored address cannot be opened' }
  const sendcloud = await import('../sendcloud/index.js')
  if (sendcloud.getSendcloudMode().dryRun) return { why: 'TEST LABEL. Sendcloud is not switched on, so nothing was bought' }
  try {
    const bytes = await sendcloud.fetchLabelPdf(await sendcloud.resolveCredentials(parcel.warehouseId), parcel.labelUrl)
    return isPdf(bytes) ? { pdf: bytes } : isPng(bytes) ? { png: bytes } : { why: 'Sendcloud sent no PDF' }
  } catch (error) {
    logger.warn('[label-file] Sendcloud did not give the label', { shipmentId: parcel.id, error: error instanceof Error ? error.message : String(error) })
    return { why: 'Sendcloud did not give the label. Try again in a minute' }
  }
}

/** Only letters that the standard font has. */
const printable = (text: string) => text.normalize('NFKD').replace(/[^\x20-\x7e]/g, '')
async function notePage(doc: PDFDocument, title: string, why: string): Promise<void> {
  const [bold, font] = [await doc.embedFont(StandardFonts.HelveticaBold), await doc.embedFont(StandardFonts.Helvetica)]
  const page = doc.addPage(PAGE)
  page.drawText(printable(title), { x: 24, y: 380, size: 13, font: bold, maxWidth: 240, lineHeight: 17 })
  page.drawText(printable(`${why.replace(/[.\s]+$/, '')}.`), { x: 24, y: 330, size: 11, font, maxWidth: 240, lineHeight: 15 })
}

export async function labelPaper(rawIds: readonly string[]): Promise<LabelPaper> {
  const ids = [...new Set(rawIds.map((id) => id.trim()).filter(Boolean))]
  if (ids.length === 0) return { ok: false, status: 400, words: 'Say which parcels.' }
  if (ids.length > LABELS_MAX) return { ok: false, status: 400, words: `At most ${LABELS_MAX} labels at a time.` }
  const rows = await prisma.shipment.findMany({ where: { id: { in: ids }, deletedAt: null }, select: { id: true, status: true, labelUrl: true, warehouseId: true, trackingNumber: true, order: { select: { channelOrderId: true, ...WAIT_SELECT } } } }) as unknown as Parcel[]
  const parcels = ids.flatMap((id) => rows.find((row) => row.id === id) ?? [])
  if (parcels.length === 0) return { ok: false, status: 404, words: 'This parcel is not there any more.' }
  // One after the other: a carrier does not like fifty questions at once, and the order of the papers is the order of the list.
  const papers: Array<{ parcel: Parcel; paper: Paper }> = []
  for (const parcel of parcels) papers.push({ parcel, paper: await paperOf(parcel) })
  if (papers.length === 1) {
    const [{ paper }] = papers
    if ('href' in paper) return { ok: true, href: paper.href }
    if ('pdf' in paper) return { ok: true, pdf: Buffer.from(paper.pdf) }
  }
  const doc = await PDFDocument.create()
  for (const { parcel, paper } of papers) {
    const title = `Order ${parcel.order?.channelOrderId ?? '-'}${parcel.trackingNumber ? `, ${parcel.trackingNumber}` : ''}`
    if ('why' in paper) { await notePage(doc, title, paper.why); continue }
    if ('href' in paper) { await notePage(doc, title, 'This label cannot be put into one file. Open it alone, from its order'); continue }
    try {
      if ('png' in paper) {
        const image = await doc.embedPng(paper.png), page = doc.addPage(PAGE), size = image.scaleToFit(...PAGE)
        page.drawImage(image, { x: (PAGE[0] - size.width) / 2, y: (PAGE[1] - size.height) / 2, ...size })
      } else {
        const source = await PDFDocument.load(paper.pdf, { ignoreEncryption: true })
        for (const page of await doc.copyPages(source, source.getPageIndices())) doc.addPage(page)
      }
    } catch (error) {
      logger.warn('[label-file] a label could not be put into the file', { shipmentId: parcel.id, error: error instanceof Error ? error.message : String(error) })
      await notePage(doc, title, 'This label cannot be put into one file. Open it alone, from its order')
    }
  }
  return { ok: true, pdf: Buffer.from(await doc.save()) }
}
