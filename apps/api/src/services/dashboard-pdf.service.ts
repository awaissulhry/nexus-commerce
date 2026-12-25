/**
 * DO.41 — On-demand PDF export of the Command Center digest.
 *
 * Re-uses the digest data builder from dashboard-digest.service.ts
 * (DO.40) so the PDF and the email show the same numbers. PDFKit
 * doesn't render HTML — it's draw-primitive based — so the layout
 * is hand-laid using text + filled rects + spacing math. A4
 * page; left/right margins; one section per concept (KPI tiles,
 * alerts, per-channel, top SKUs).
 *
 * Returned as a Buffer so the route handler can stream it back
 * with Content-Type application/pdf.
 *
 * The words are the ones of the email digest: simple English, as on
 * the Today page. The standard PDF fonts know no arrow and no tick.
 */

import PDFDocument from 'pdfkit'
import {
  buildDigestData,
  digestDays,
  digestWaits,
  type DigestFrequency,
} from './dashboard-digest.service.js'

const CHANNEL_LABEL: Record<string, string> = {
  AMAZON: 'Amazon',
  EBAY: 'eBay',
  SHOPIFY: 'Shopify',
  WOOCOMMERCE: 'WooCommerce',
  ETSY: 'Etsy',
}

function fmtCurrency(value: number, code: string): string {
  return new Intl.NumberFormat('en-GB', {
    style: 'currency',
    currency: code,
    maximumFractionDigits: 0,
  }).format(Math.round(value))
}

function fmtNumber(value: number): string {
  return new Intl.NumberFormat('en-GB').format(Math.round(value))
}

export async function buildDashboardPdf(opts: {
  frequency: DigestFrequency
  now?: Date
}): Promise<Buffer> {
  const data = await buildDigestData(opts.frequency, opts.now ?? new Date())
  const doc = new PDFDocument({
    size: 'A4',
    margins: { top: 50, bottom: 50, left: 54, right: 54 },
    info: {
      Title: `Nexus · ${data.windowLabel}`,
      Author: 'Nexus Commerce',
      Subject: digestDays(data),
      CreationDate: new Date(),
    },
  })

  const chunks: Buffer[] = []
  doc.on('data', (b: Buffer) => chunks.push(b))
  const done = new Promise<Buffer>((resolve) => {
    doc.on('end', () => resolve(Buffer.concat(chunks)))
  })

  // ── Header ────────────────────────────────────────────────────
  doc
    .fillColor('#64748b')
    .fontSize(9)
    .font('Helvetica-Bold')
    .text('NEXUS COMMERCE', { characterSpacing: 0.8 })
  doc
    .moveDown(0.2)
    .fillColor('#0f172a')
    .fontSize(20)
    .font('Helvetica-Bold')
    .text(`Nexus · ${data.windowLabel}`)
  doc
    .moveDown(0.2)
    .fillColor('#64748b')
    .fontSize(10)
    .font('Helvetica')
    .text(
      `${digestDays(data)}  ·  Sales are without VAT`,
    )

  drawDivider(doc)

  // ── KPI tiles row ────────────────────────────────────────────
  drawSectionHeader(doc, 'The numbers')
  drawKpiRow(doc, [
    { label: 'Sales', value: fmtCurrency(data.revenue, data.primaryCurrency) },
    { label: 'Orders', value: fmtNumber(data.orders) },
    { label: 'Average order', value: fmtCurrency(data.aov, data.primaryCurrency) },
    { label: 'Pieces', value: fmtNumber(data.units) },
  ])

  doc.moveDown(0.8)

  // ── Operational alerts ───────────────────────────────────────
  drawSectionHeader(doc, 'What waits')
  const alerts = digestWaits(data)

  if (alerts.length === 0) {
    doc
      .fillColor('#10b981')
      .fontSize(11)
      .font('Helvetica-Bold')
      .text('Nothing waits.')
  } else {
    drawTable(doc, {
      columns: [
        { header: 'What', width: 360 },
        { header: 'How many', width: 96, align: 'right' },
      ],
      rows: alerts.map((a) => [
        { text: a.label, color: a.tone === 'rose' ? '#b91c1c' : '#b45309', bold: true },
        { text: fmtNumber(a.count), align: 'right', bold: true },
      ]),
    })
  }

  doc.moveDown(0.8)

  // ── Per-channel ──────────────────────────────────────────────
  if (data.byChannel.length > 0) {
    drawSectionHeader(doc, 'By channel')
    drawTable(doc, {
      columns: [
        { header: 'Channel', width: 220 },
        { header: 'Sales', width: 130, align: 'right' },
        { header: 'Orders', width: 110, align: 'right' },
      ],
      rows: data.byChannel.map((c) => [
        { text: CHANNEL_LABEL[c.channel] ?? c.channel },
        {
          text: fmtCurrency(c.revenue, data.primaryCurrency),
          align: 'right',
          bold: true,
        },
        { text: fmtNumber(c.orders), align: 'right', color: '#64748b' },
      ]),
    })
    doc.moveDown(0.8)
  }

  // ── Top SKUs ─────────────────────────────────────────────────
  if (data.topSkus.length > 0) {
    drawSectionHeader(doc, 'Best sellers')
    drawTable(doc, {
      columns: [
        { header: 'SKU', width: 220, font: 'Courier' },
        { header: 'Pieces', width: 110, align: 'right' },
        { header: 'Sales', width: 130, align: 'right' },
      ],
      rows: data.topSkus.map((s) => [
        { text: s.sku },
        { text: fmtNumber(s.units), align: 'right', color: '#64748b' },
        {
          text: fmtCurrency(s.revenue, data.primaryCurrency),
          align: 'right',
          bold: true,
        },
      ]),
    })
  }

  // Footer
  doc.moveDown(2)
  doc
    .fillColor('#94a3b8')
    .fontSize(8)
    .font('Helvetica')
    .text(
      `Made on ${new Date().toLocaleString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit', timeZone: 'Europe/Rome' })} · Nexus Commerce`,
      { align: 'center' },
    )

  doc.end()
  return done
}

// ── helpers ──────────────────────────────────────────────────────

function drawDivider(doc: InstanceType<typeof PDFDocument>): void {
  const y = doc.y + 8
  doc
    .moveTo(54, y)
    .lineTo(doc.page.width - 54, y)
    .lineWidth(0.5)
    .strokeColor('#e2e8f0')
    .stroke()
  doc.y = y + 12
}

function drawSectionHeader(
  doc: InstanceType<typeof PDFDocument>,
  text: string,
): void {
  doc
    .fillColor('#64748b')
    .fontSize(9)
    .font('Helvetica-Bold')
    .text(text.toUpperCase(), { characterSpacing: 0.6 })
  doc.moveDown(0.4)
}

function drawKpiRow(
  doc: InstanceType<typeof PDFDocument>,
  tiles: Array<{ label: string; value: string }>,
): void {
  // 4 tiles equally spaced between the margins.
  const pageWidth = doc.page.width - 108
  const gap = 8
  const tileWidth = (pageWidth - gap * (tiles.length - 1)) / tiles.length
  const startX = 54
  const startY = doc.y
  const tileHeight = 56

  tiles.forEach((tile, i) => {
    const x = startX + i * (tileWidth + gap)
    doc
      .roundedRect(x, startY, tileWidth, tileHeight, 4)
      .fillColor('#f8fafc')
      .fill()
      .lineWidth(0.5)
      .strokeColor('#e2e8f0')
      .roundedRect(x, startY, tileWidth, tileHeight, 4)
      .stroke()
    doc
      .fillColor('#64748b')
      .fontSize(8)
      .font('Helvetica-Bold')
      .text(tile.label.toUpperCase(), x + 10, startY + 8, {
        characterSpacing: 0.6,
        width: tileWidth - 20,
      })
    doc
      .fillColor('#0f172a')
      .fontSize(16)
      .font('Helvetica-Bold')
      .text(tile.value, x + 10, startY + 24, {
        width: tileWidth - 20,
      })
  })

  doc.x = startX
  doc.y = startY + tileHeight + 4
}

interface TableColumn {
  header: string
  width: number
  align?: 'left' | 'right'
  font?: 'Helvetica' | 'Courier'
}
interface TableCell {
  text: string
  align?: 'left' | 'right'
  color?: string
  bold?: boolean
}

function drawTable(
  doc: InstanceType<typeof PDFDocument>,
  spec: { columns: TableColumn[]; rows: TableCell[][] },
): void {
  const startX = 54
  let y = doc.y

  // Header row
  doc.font('Helvetica-Bold').fontSize(8).fillColor('#64748b')
  let x = startX
  for (const col of spec.columns) {
    doc.text(col.header.toUpperCase(), x + 4, y + 2, {
      width: col.width - 8,
      align: col.align ?? 'left',
      characterSpacing: 0.5,
    })
    x += col.width
  }
  y += 16
  doc
    .moveTo(startX, y - 2)
    .lineTo(startX + spec.columns.reduce((s, c) => s + c.width, 0), y - 2)
    .lineWidth(0.5)
    .strokeColor('#e2e8f0')
    .stroke()

  // Rows
  for (const row of spec.rows) {
    x = startX
    // As high as its longest cell: a long SKU breaks inside its own row.
    const rowHeight = Math.max(18, ...spec.columns.map((col, i) =>
      doc.font(row[i].bold ? 'Helvetica-Bold' : col.font ?? 'Helvetica').fontSize(10).heightOfString(row[i].text, { width: col.width - 8 }) + 7))
    if (y + rowHeight > doc.page.height - 60) { doc.addPage(); y = doc.y }
    for (let i = 0; i < spec.columns.length; i++) {
      const col = spec.columns[i]
      const cell = row[i]
      doc
        .font(cell.bold ? 'Helvetica-Bold' : col.font ?? 'Helvetica')
        .fontSize(10)
        .fillColor(cell.color ?? '#0f172a')
        .text(cell.text, x + 4, y + 4, {
          width: col.width - 8,
          align: cell.align ?? col.align ?? 'left',
        })
      x += col.width
    }
    y += rowHeight
    doc
      .moveTo(startX, y - 1)
      .lineTo(startX + spec.columns.reduce((s, c) => s + c.width, 0), y - 1)
      .lineWidth(0.3)
      .strokeColor('#f1f5f9')
      .stroke()
  }
  doc.x = startX
  doc.y = y + 4
}
