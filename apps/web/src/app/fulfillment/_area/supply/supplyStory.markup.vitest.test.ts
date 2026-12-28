/**
 * FBA v3 FW-2 — the Supply story tab's markup (boards X02 desktop, X03 states, X04 phone), drawn from the view's data
 * alone, and source checks: the tab writes nothing (GET only) and draws a day that is not known as a gap.
 * Server markup only (Node, no clicks).
 */
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'

vi.mock('@/lib/workspaces/Link', () => ({
  default: ({ href, children, ...rest }: { href: string; children?: unknown }) => createElement('a', { href, ...rest }, children as never),
}))

const { SupplyStoryView } = await import('./SupplyStory')
type ViewProps = Parameters<typeof SupplyStoryView>[0]
type Answer = NonNullable<ViewProps['story']['answer']>
type Event = Answer['events'][number]

const decode = (s: string) => s.replace(/&#x27;/g, '\'').replace(/&quot;/g, '"').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>')
const text = (m: string) => decode(m.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim())
const noop = () => {}
const NOW = Date.parse('2026-12-14T16:30:00Z')

const EVENTS: Event[] = [
  { id: 'alerts:1', at: '2026-12-14T16:05:00Z', kind: 'alert.SUPPLY', page: 'alerts', who: 'system', sentence: 'Alert sent: Out · Both', numbers: {}, href: null },
  { id: 'buying:1', at: '2026-12-14T10:44:00Z', kind: 'po.created', page: 'replenishment', who: 'Marta', sentence: 'Draft PO-2662 made · 168 units', numbers: { units: 168 }, amountCents: 579_600, href: '/fulfillment/purchase-orders/po1' },
  { id: 'stockouts:1:open', at: '2026-12-14T09:02:00Z', kind: 'stockout.opened', page: 'stock', who: null, sentence: 'Out of stock at IT-MAIN', numbers: {}, href: '/fulfillment/stock?product=p1' },
  { id: 'inbound:r1', at: '2026-11-20T14:22:00Z', kind: 'inbound.received', page: 'inbound', who: null, sentence: 'PO-2590 received: 120', numbers: { units: 120 }, href: '/fulfillment/inbound?shipment=s0' },
]

const answer = (o: Partial<Answer> = {}): Answer => ({
  productId: 'p1', sku: 'GALE-JKT-BLK-M', rangeDays: 90, events: EVENTS, nextCursor: 'c1', total: 61,
  countsByPage: { replenishment: 5, inbound: 4, stock: 4, outbound: 7, alerts: 1 },
  ahead: [{ at: '2026-12-18T09:00:00Z', kind: 'inbound.eta', page: 'inbound', sentence: 'IB-2662-A lands: 60 units', numbers: { units: 60 }, etaSource: 'SUPPLIER_CONFIRMED', href: '/fulfillment/inbound?shipment=s1' }],
  forecast: 'on', warnings: [], generatedAt: '2026-12-14T16:30:00Z', ...o,
})

const story = (o: Partial<ViewProps['story']> = {}): ViewProps['story'] => ({
  answer: answer(), shown: EVENTS, incoming: [], newIds: new Set(), incomingAt: null, hasOlder: true, range: 90, setRange: noop,
  loading: false, error: null, errorAt: null, reading: false, updatedAt: Date.parse('2026-12-14T16:20:00Z'), refresh: noop,
  showIncoming: noop, loadOlder: noop, olderLoading: false, olderError: null, ...o,
})

const draw = (o: Partial<ViewProps> = {}) => renderToStaticMarkup(createElement(SupplyStoryView, {
  productId: 'p1', sku: 'GALE-JKT-BLK-M', story: story(), chip: 'all', onChip: noop, now: NOW, timeZone: 'UTC', ...o,
}))

describe('X02 desktop', () => {
  const out = draw({ here: 'stock' })
  const t = text(out)

  it('the header, Export CSV, the chips with counts, the range', () => {
    expect(t).toContain('Supply story · GALE-JKT-BLK-M every event that moved this SKU\'s supply, from all pages')
    expect(t).toContain('Export CSV')
    expect(t).toMatch(/All 61 Buying 5 Inbound 4 Stock 4 Outbound › FBA 7 Alerts 1/)
    expect(out).toContain('aria-label="Range"')
    expect(t).toContain('Last 90 days')
  })

  it('the timeline: ahead hollow first, today on its tint, the page tags, the clock, one link', () => {
    expect(out).toContain('nds-supply-tl')
    expect(t).toContain('Ahead · forecast and dates, not yet happened IB-2662-A lands: 60 units Fri 18 Dec Inbound Open the inbound Supplier ETA (confirmed)')
    expect(out).toMatch(/nds-supply-tl-day is-today[^>]*><span>Today · Mon 14 Dec/)
    expect(t).toContain('Alert sent: Out · Both 16:05 Alerts Nexus')
    expect(t).toContain('Draft PO-2662 made · 168 units 10:44 Replenishment Open PO-2662 Marta · €5,796')
    expect((out.match(/is-pending/g) ?? []).length).toBe(1)
    expect(out).toContain('tone-danger')
  })

  it('no link back to the window it is drawn in (Stock)', () => {
    expect(t).not.toContain('Open in Stock')
  })

  it('paging: "Show 50 older events" and "4 of 61 shown · range 90 days"', () => {
    expect(t).toContain('Show 50 older events')
    expect(t).toContain('4 of 61 shown · range 90 days')
  })

  it('🔴 the chart: a bar for each known day, a red mark for a day at 0, nothing for a day that is not known; nothing is held any more', () => {
    const day = (d: string, own: number | null, amazon: number | null) => ({ day: `2026-12-${d}`, own, amazon })
    const chart = draw({ days: { productId: 'p1', rangeDays: 90, sure: true, days: [day('11', null, null), day('12', 0, 0), day('13', 40, 12), day('14', 38, 12)] } })
    expect(chart).toContain('aria-label="Fri 11 Dec: not known"')
    expect(chart).toContain('aria-label="Sat 12 Dec: out of stock"')
    expect(chart).toContain('aria-label="Sun 13 Dec: 40 pieces in our warehouses, 12 at Amazon"')
    expect(chart).toContain('aria-label="Today: 38 pieces in our warehouses, 12 at Amazon"')
    expect((chart.match(/data-tone="bad"/g) ?? []).length).toBe(2) // the key, and the one day at 0
    expect(text(chart)).toContain('Our warehouses At Amazon Out of stock')
    expect(text(chart)).toContain('A day without a mark is not known')
    expect(out).toContain('aria-busy="true"')
    expect(text(draw({ daysError: 'HTTP 500' }))).toContain('The pieces of each day could not be read: HTTP 500')
    expect(chart).not.toMatch(/Coming later|aria-disabled="true"/)
  })
})

describe('X04 phone', () => {
  const out = draw({ layout: 'phone', status: { status: null, loading: true, notJudged: false, fbaUnread: false, error: null } })
  const t = text(out)
  it('the M card on top, no header, no range, chips in one scrolling row, links at 44 px', () => {
    expect(out).toContain('nds-supply-m')
    expect(t).not.toContain('Export CSV')
    expect(out).not.toContain('aria-label="Range"')
    expect(out).toContain('nds-supply-story-chips')
    expect(out).toMatch(/nds-btn link sm touch/)
    expect(t).toContain('Show 50 older events')
    expect(t).not.toContain('of 61 shown')
  })
})

describe('X03 states', () => {
  it('loading: a skeleton, busy', () => {
    const out = draw({ story: story({ answer: null, shown: [], loading: true }) })
    expect(out).toContain('aria-busy="true"')
    expect(out).toContain('nds-skeleton')
  })

  it('read failed: one empty state, the code and time, primary Try again', () => {
    const t = text(draw({ story: story({ answer: null, shown: [], error: 'HTTP 503', errorAt: Date.parse('2026-12-14T16:20:00Z') }) }))
    expect(t).toContain('The supply story could not be read Nexus answered 503 at 16:20. Nothing was changed. Try again')
  })

  it('empty: a new SKU', () => {
    const t = text(draw({ story: story({ answer: answer({ events: [], ahead: [], total: 0 }), shown: [], hasOlder: false }) }))
    expect(t).toContain('No supply events yet The story starts with the first sale, PO, receipt or count of this SKU. New SKUs are judged after 14 days of sales.')
  })

  it('filtered empty: Show all events + Last 365 days', () => {
    const t = text(draw({ chip: 'outbound', story: story({ hasOlder: false }) }))
    expect(t).toContain('No Outbound › FBA events in the last 90 days')
    expect(t).toContain('Show all events Last 365 days')
  })

  it('partly read: a warning banner, the rest shown', () => {
    const out = draw({ story: story({ answer: answer({ warnings: [{ source: 'alerts', message: 'boom' }] }) }) })
    expect(out).toContain('nds-banner warning')
    expect(text(out)).toContain('Alerts events could not be read The other 61 events are shown. Alerts failed at 16:20. Try again')
    expect(text(out)).toContain('Draft PO-2662 made')
  })

  it('forecast off: the honest info banner with Open Rules', () => {
    const out = draw({ story: story({ answer: answer({ forecast: 'off' }) }) })
    expect(out).toContain('nds-banner info')
    expect(text(out)).toContain('No forecast stored for this SKU "Ahead" shows the dates we know (ETAs, the next send) but no stockout date.')
    expect(out).toContain('href="/fulfillment/replenishment/rules"')
  })

  it('live: "1 new event · show" with when it arrived; a shown new event says New', () => {
    const fresh: Event = { id: 'inbound:9', at: '2026-12-14T16:24:00Z', kind: 'inbound.created', page: 'inbound', who: null, sentence: 'IB-2662-A expected: 60 units', numbers: {}, href: null }
    const t = text(draw({ story: story({ incoming: [fresh], incomingAt: Date.parse('2026-12-14T16:24:00Z') }) }))
    expect(t).toContain('1 new event · show arrived 16:24 by live refresh; the list does not jump')
    const shown = draw({ story: story({ shown: [fresh, ...EVENTS], newIds: new Set(['inbound:9']) }) })
    expect(shown).toContain('nds-supply-tl-new')
  })

  it('no cost right: "€ hidden"', () => {
    const { amountCents: _gone, ...hidden } = EVENTS[1]
    const t = text(draw({ story: story({ shown: [EVENTS[0], hidden] }) }))
    expect(t).toContain('Marta · € hidden')
  })
})

describe('source checks', () => {
  const dir = path.dirname(new URL(import.meta.url).pathname)
  const files = ['SupplyStory.tsx', 'useSupplyStory.ts', 'useSupplyStatus.ts', 'useSupplyLive.ts', 'supplyStoryModel.ts']
  it('read only: no write method anywhere in the tab', () => {
    for (const f of files) expect(readFileSync(path.join(dir, f), 'utf8')).not.toMatch(/method:\s*['"](POST|PUT|PATCH|DELETE)/)
  })
})
