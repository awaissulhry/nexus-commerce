import { describe, expect, it, vi } from 'vitest'

vi.mock('../db.js', () => ({ default: {} }))

import { digestDays, digestRange, digestWaits, renderDigest } from './dashboard-digest.service.js'

const data = {
  windowLabel: 'Yesterday', rangeFrom: new Date('2026-12-23T23:00:00Z'), rangeTo: new Date('2026-12-24T23:00:00Z'), primaryCurrency: 'EUR',
  revenue: 1234.4, orders: 12, aov: 102.8, units: 15, pendingShipments: 3, lateShipments: 1, outOfStock: 0, failedListings: 0,
  byChannel: [{ channel: 'EBAY', revenue: 1234.4, orders: 12 }], topSkus: [{ sku: 'A-<LONG>-SKU', units: 15, revenue: 1234.4 }],
}

describe('the numbers by e-mail', () => {
  it('speaks one language, the one of the page it is ordered on', () => {
    const mail = renderDigest(data)
    expect(mail.subject).toBe('Nexus · Yesterday — €1,234 · 12 orders')
    expect(mail.text).toContain('Sales: €1,234\nOrders: 12\nAverage order: €103\nPieces: 15')
    for (const words of [mail.html, mail.text]) expect(words).not.toMatch(/Fatturato|Ordini|ordini|Unità|Avvis|canale|\bun\./)
    expect(mail.html).toContain('<html lang="en">')
    expect(mail.html).toContain('A-&lt;LONG&gt;-SKU')
  })

  it('🔴 names the days of the shop, not of the server: the night before is another day in Rome', () => {
    expect(digestDays(data)).toBe('24 Dec 2026')
    expect(digestDays({ rangeFrom: new Date('2026-12-17T23:00:00Z'), rangeTo: data.rangeTo })).toBe('18 Dec 2026 to 24 Dec 2026')
  })

  it('a day of the shop is a whole day, also on the two days when the clock changes and over the end of a year', () => {
    const days = (frequency: 'daily' | 'weekly' | 'monthly', now: string) => { const { from, to } = digestRange(frequency, new Date(now)); return [from.toISOString(), to.toISOString(), digestDays({ rangeFrom: from, rangeTo: to })] }
    // 28 March 2027 has 23 hours in Rome, 31 October 25.
    expect(days('daily', '2027-03-28T06:00:00Z')).toEqual(['2027-03-26T23:00:00.000Z', '2027-03-27T23:00:00.000Z', '27 Mar 2027'])
    expect(days('daily', '2027-03-29T06:00:00Z')).toEqual(['2027-03-27T23:00:00.000Z', '2027-03-28T22:00:00.000Z', '28 Mar 2027'])
    expect(days('daily', '2027-11-01T07:00:00Z')).toEqual(['2027-10-30T22:00:00.000Z', '2027-10-31T23:00:00.000Z', '31 Oct 2027'])
    expect(days('weekly', '2027-03-30T06:00:00Z')[2]).toBe('23 Mar 2027 to 29 Mar 2027')
    expect(days('monthly', '2027-01-01T07:00:00Z')).toEqual(['2026-12-01T23:00:00.000Z', '2026-12-31T23:00:00.000Z', '2 Dec 2026 to 31 Dec 2026'])
  })

  it('says only what waits, and says it when nothing waits', () => {
    expect(digestWaits(data).map((one) => `${one.label}: ${one.count}`)).toEqual(['Orders that are late to send: 1', 'Orders to send: 3'])
    expect(renderDigest({ ...data, pendingShipments: 0, lateShipments: 0 }).text).toContain('Nothing waits.')
  })

  it('fits a phone: a long SKU breaks, a sum never does', () => {
    const { html } = renderDigest(data)
    expect(html).toContain('max-width:600px;margin:0 auto;overflow-wrap:anywhere')
    for (const cell of html.match(/<td [^>]*text-align:right[^>]*>/g) ?? []) expect(cell).toContain('white-space:nowrap')
  })
})
