/**
 * DO.40 — Command Center digest email.
 *
 * Renders a compact HTML summary of the dashboard's headline
 * numbers + alerts + top SKUs and dispatches it via the shared
 * email transport. Pure HTML + inline CSS — no recharts SVG, no
 * external assets — because email clients (Gmail, Outlook,
 * Apple Mail) are notoriously inconsistent about external
 * resources and we want the digest to render the same in every
 * inbox.
 *
 * Italian-first localisation (Xavia is IT-first per the project
 * memory). English fallback for stakeholders who prefer it.
 *
 * Computation: re-uses the same window arithmetic as
 * /api/dashboard/overview so the digest matches what the
 * operator would see if they opened the dashboard. Window for
 * the digest is hardcoded:
 *
 *   daily   → yesterday (UTC midnight - 1d, zoned Europe/Rome)
 *   weekly  → last 7 days
 *   monthly → last 30 days
 */

import prisma from '../db.js'
import { readBook, tally, total } from './numbers/numbers.js'
import { dayOf } from './numbers/period.js'
import { readingContext } from './numbers/sales.js'
import { sendEmail, type SendResult } from './email/transport.js'

const OPERATOR_TIMEZONE = 'Europe/Rome'

export type DigestFrequency = 'daily' | 'weekly' | 'monthly'

interface DigestData {
  windowLabel: string
  rangeFrom: Date
  rangeTo: Date
  primaryCurrency: string
  revenue: number
  orders: number
  aov: number
  units: number
  pendingShipments: number
  lateShipments: number
  outOfStock: number
  failedListings: number
  byChannel: Array<{ channel: string; revenue: number; orders: number }>
  topSkus: Array<{ sku: string; units: number; revenue: number }>
}

function zonedMidnight(y: number, m: number, d: number, tz: string): Date {
  const probe = new Date(Date.UTC(y, m, d, 12, 0, 0))
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: tz,
    hour12: false,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  }).formatToParts(probe)
  const get = (t: string) =>
    Number(parts.find((p) => p.type === t)?.value ?? '0')
  const observedLocal = Date.UTC(
    get('year'),
    get('month') - 1,
    get('day'),
    get('hour') === 24 ? 0 : get('hour'),
    get('minute'),
  )
  const offsetMs = observedLocal - probe.getTime()
  return new Date(Date.UTC(y, m, d, 0, 0, 0) - offsetMs)
}

function digestRange(
  frequency: DigestFrequency,
  now: Date,
): { from: Date; to: Date; label: string } {
  const ymd = new Intl.DateTimeFormat('en-CA', {
    timeZone: OPERATOR_TIMEZONE,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(now)
  const [y, m, d] = ymd.split('-').map(Number)
  const todayStart = zonedMidnight(y, m - 1, d, OPERATOR_TIMEZONE)
  if (frequency === 'daily') {
    const yesterdayStart = new Date(
      todayStart.getTime() - 24 * 60 * 60 * 1000,
    )
    return { from: yesterdayStart, to: todayStart, label: 'Yesterday' }
  }
  if (frequency === 'weekly') {
    const from = new Date(todayStart.getTime() - 7 * 24 * 60 * 60 * 1000)
    return { from, to: todayStart, label: 'Last 7 days' }
  }
  // monthly
  const from = new Date(todayStart.getTime() - 30 * 24 * 60 * 60 * 1000)
  return { from, to: todayStart, label: 'Last 30 days' }
}

export async function buildDigestData(
  frequency: DigestFrequency,
  now = new Date(),
): Promise<DigestData> {
  const { from, to, label } = digestRange(frequency, now)

  // The one sum of services/numbers: without VAT, no cancelled orders, every currency in euro, by the day of the order.
  const ctx = await readingContext()
  const zone = ctx.place.timeZone
  const book = await readBook({ from, to, firstDay: dayOf(from, zone), lastDay: dayOf(new Date(to.getTime() - 1), zone) }, { channels: [], markets: [] }, { ctx, costs: false })
  const all = total(book)
  const euro = (cents: number) => Math.round(cents) / 100
  const priced = all.orders - all.apart.noPrice - all.apart.noRate.reduce((sum, x) => sum + x.orders, 0)
  const byChannel = [...tally(book, (f) => (f.kind === 'SALE' ? f.channel : null))]
    .map(([channel, t]) => ({ channel, revenue: euro(t.sales), orders: t.orders }))
    .sort((a, b) => b.revenue - a.revenue)
  const topSkus = [...tally(book, (f) => (f.kind === 'SALE' ? f.sku : null))]
    .map(([sku, t]) => ({ sku, units: t.pieces, revenue: euro(t.sales) }))
    .sort((a, b) => b.revenue - a.revenue)
    .slice(0, 5)

  const [
    pendingShipments,
    lateShipments,
    outOfStock,
    failedListings,
  ] = await Promise.all([
    prisma.order
      .count({ where: { status: { in: ['PENDING', 'PROCESSING'] } } })
      .catch(() => 0),
    prisma.order
      .count({
        where: {
          status: { in: ['PENDING', 'PROCESSING'] },
          shipByDate: { lt: to, not: null },
        },
      })
      .catch(() => 0),
    prisma.product.count({ where: { totalStock: { lte: 0 } } }).catch(() => 0),
    prisma.channelListing
      .count({ where: { listingStatus: 'ERROR' } })
      .catch(() => 0),
  ])

  return {
    windowLabel: label,
    rangeFrom: from,
    rangeTo: to,
    primaryCurrency: 'EUR',
    revenue: euro(all.sales),
    orders: all.orders,
    aov: priced > 0 ? euro(all.sales / priced) : 0,
    units: all.pieces,
    pendingShipments,
    lateShipments,
    outOfStock,
    failedListings,
    byChannel,
    topSkus,
  }
}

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

/** "24 Dec 2026", or "18 Dec 2026 to 24 Dec 2026": the days in the numbers, the last one included. */
export function digestDays(data: Pick<DigestData, 'rangeFrom' | 'rangeTo'>): string {
  const day = (at: Date) => at.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: OPERATOR_TIMEZONE })
  const [first, last] = [day(data.rangeFrom), day(new Date(data.rangeTo.getTime() - 1))]
  return first === last ? first : `${first} to ${last}`
}

/** What waits, in the words of the mail and of the PDF. */
export function digestWaits(data: Pick<DigestData, 'lateShipments' | 'failedListings' | 'pendingShipments' | 'outOfStock'>): Array<{ label: string; count: number; tone: 'rose' | 'amber' }> {
  const all = [
    { label: 'Orders that are late to send', count: data.lateShipments, tone: 'rose' as const },
    { label: 'Listings with an error', count: data.failedListings, tone: 'rose' as const },
    { label: 'Orders to send', count: data.pendingShipments, tone: 'amber' as const },
    { label: 'Products with no stock', count: data.outOfStock, tone: 'amber' as const },
  ]
  return all.filter((one) => one.count > 0)
}

function escapeHtml(s: string): string {
  return s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
}

interface RenderedDigest {
  subject: string
  html: string
  text: string
}

export function renderDigest(data: DigestData): RenderedDigest {
  const headline = `Nexus · ${data.windowLabel}`
  const subject = `${headline} — ${fmtCurrency(data.revenue, data.primaryCurrency)} · ${fmtNumber(data.orders)} orders`

  const tableStyle = `
    border-collapse:collapse;
    width:100%;
    font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',sans-serif;
    font-size:14px;
  `
  const thStyle = `
    padding:6px 10px;
    text-align:left;
    border-bottom:1px solid #e2e8f0;
    color:#64748b;
    font-weight:600;
    font-size:11px;
    text-transform:uppercase;
    letter-spacing:0.05em;
  `
  const tdStyle = `padding:8px 10px;border-bottom:1px solid #f1f5f9;`

  const channelRows = data.byChannel
    .map(
      (c) => `
    <tr>
      <td style="${tdStyle}">${escapeHtml(CHANNEL_LABEL[c.channel] ?? c.channel)}</td>
      <td style="${tdStyle}text-align:right;white-space:nowrap;font-variant-numeric:tabular-nums;">
        ${fmtCurrency(c.revenue, data.primaryCurrency)}
      </td>
      <td style="${tdStyle}text-align:right;white-space:nowrap;font-variant-numeric:tabular-nums;color:#64748b;">
        ${fmtNumber(c.orders)} orders
      </td>
    </tr>
  `,
    )
    .join('')

  const topSkuRows = data.topSkus
    .map(
      (s) => `
    <tr>
      <td style="${tdStyle}font-family:ui-monospace,'SF Mono',monospace;font-size:13px;">${escapeHtml(s.sku)}</td>
      <td style="${tdStyle}text-align:right;white-space:nowrap;font-variant-numeric:tabular-nums;color:#64748b;">${fmtNumber(s.units)} pieces</td>
      <td style="${tdStyle}text-align:right;white-space:nowrap;font-variant-numeric:tabular-nums;font-weight:600;">${fmtCurrency(s.revenue, data.primaryCurrency)}</td>
    </tr>
  `,
    )
    .join('')

  const alerts = digestWaits(data)

  const alertsBlock =
    alerts.length === 0
      ? `<p style="color:#10b981;font-weight:600;">Nothing waits.</p>`
      : `
        <table style="${tableStyle}">
          ${alerts
            .map(
              (a) => `
            <tr>
              <td style="${tdStyle}font-weight:600;color:${a.tone === 'rose' ? '#b91c1c' : '#b45309'};">
                ${escapeHtml(a.label)}
              </td>
              <td style="${tdStyle}text-align:right;white-space:nowrap;font-variant-numeric:tabular-nums;font-weight:700;">
                ${fmtNumber(a.count)}
              </td>
            </tr>
          `,
            )
            .join('')}
        </table>
      `

  const html = `
    <!DOCTYPE html>
    <html lang="en">
    <head>
      <meta charset="utf-8" />
      <title>${escapeHtml(subject)}</title>
    </head>
    <body style="margin:0;padding:24px;background:#f8fafc;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',sans-serif;color:#0f172a;">
      <div style="max-width:600px;margin:0 auto;overflow-wrap:anywhere;background:#ffffff;border:1px solid #e2e8f0;border-radius:8px;overflow:hidden;">
        <div style="padding:20px 24px;border-bottom:1px solid #e2e8f0;">
          <div style="font-size:11px;text-transform:uppercase;letter-spacing:0.08em;color:#64748b;font-weight:600;">
            Nexus Commerce
          </div>
          <h1 style="margin:4px 0 0 0;font-size:20px;font-weight:700;">${escapeHtml(headline)}</h1>
        </div>
        <div style="padding:20px 24px;">
          <div style="display:flex;flex-wrap:wrap;gap:12px;margin-bottom:16px;">
            <div style="flex:1 1 140px;">
              <div style="font-size:11px;color:#64748b;text-transform:uppercase;letter-spacing:0.05em;">Sales</div>
              <div style="font-size:22px;font-weight:700;font-variant-numeric:tabular-nums;">${fmtCurrency(data.revenue, data.primaryCurrency)}</div>
            </div>
            <div style="flex:1 1 140px;">
              <div style="font-size:11px;color:#64748b;text-transform:uppercase;letter-spacing:0.05em;">Orders</div>
              <div style="font-size:22px;font-weight:700;font-variant-numeric:tabular-nums;">${fmtNumber(data.orders)}</div>
            </div>
            <div style="flex:1 1 140px;">
              <div style="font-size:11px;color:#64748b;text-transform:uppercase;letter-spacing:0.05em;">Average order</div>
              <div style="font-size:22px;font-weight:700;font-variant-numeric:tabular-nums;">${fmtCurrency(data.aov, data.primaryCurrency)}</div>
            </div>
            <div style="flex:1 1 140px;">
              <div style="font-size:11px;color:#64748b;text-transform:uppercase;letter-spacing:0.05em;">Pieces</div>
              <div style="font-size:22px;font-weight:700;font-variant-numeric:tabular-nums;">${fmtNumber(data.units)}</div>
            </div>
          </div>

          <h2 style="margin:24px 0 8px 0;font-size:13px;text-transform:uppercase;letter-spacing:0.05em;color:#64748b;">What waits</h2>
          ${alertsBlock}

          ${data.byChannel.length > 0 ? `
          <h2 style="margin:24px 0 8px 0;font-size:13px;text-transform:uppercase;letter-spacing:0.05em;color:#64748b;">By channel</h2>
          <table style="${tableStyle}">${channelRows}</table>
          ` : ''}

          ${data.topSkus.length > 0 ? `
          <h2 style="margin:24px 0 8px 0;font-size:13px;text-transform:uppercase;letter-spacing:0.05em;color:#64748b;">Best sellers</h2>
          <table style="${tableStyle}">${topSkuRows}</table>
          ` : ''}
        </div>
        <div style="padding:16px 24px;background:#f8fafc;border-top:1px solid #e2e8f0;font-size:12px;color:#64748b;">
          ${digestDays(data)}. Sales are without VAT. Change who gets this mail in Nexus: Today, then By e-mail or PDF.
        </div>
      </div>
    </body>
    </html>
  `

  // Plain-text alternative (for clients that strip HTML).
  const text = [
    headline,
    '',
    `Sales: ${fmtCurrency(data.revenue, data.primaryCurrency)}`,
    `Orders: ${fmtNumber(data.orders)}`,
    `Average order: ${fmtCurrency(data.aov, data.primaryCurrency)}`,
    `Pieces: ${fmtNumber(data.units)}`,
    '',
    'What waits:',
    ...(alerts.length === 0
      ? ['  Nothing waits.']
      : alerts.map((a) => `  ${a.label}: ${fmtNumber(a.count)}`)),
    '',
    'By channel:',
    ...data.byChannel.map(
      (c) =>
        `  ${CHANNEL_LABEL[c.channel] ?? c.channel}: ${fmtCurrency(c.revenue, data.primaryCurrency)} (${fmtNumber(c.orders)} orders)`,
    ),
    '',
    'Best sellers:',
    ...data.topSkus.map(
      (s) =>
        `  ${s.sku}: ${fmtCurrency(s.revenue, data.primaryCurrency)} (${fmtNumber(s.units)} pieces)`,
    ),
  ].join('\n')

  return { subject, html, text }
}

/**
 * Build the digest payload for the given frequency and dispatch
 * an email to `recipients`. Returns the transport SendResult so
 * the cron can log + record lastSentAt only on success.
 */
export async function sendDigest(opts: {
  recipients: string | string[]
  frequency: DigestFrequency
  now?: Date
}): Promise<SendResult> {
  const data = await buildDigestData(opts.frequency, opts.now)
  const rendered = renderDigest(data)
  return sendEmail({
    to: opts.recipients,
    subject: rendered.subject,
    html: rendered.html,
    text: rendered.text,
    tag: `dashboard-digest-${opts.frequency}`,
  })
}

export const __test = { buildDigestData, renderDigest, digestRange }
