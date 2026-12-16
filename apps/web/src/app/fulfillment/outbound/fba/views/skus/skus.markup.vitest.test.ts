/**
 * FBA home › SKUs view — the markup (boards F03FbaSkuSettings, F04FbaCalculator): the SKU window's body (runway, the why
 * waterfall, the stored steps, Amazon says vs ours, the numbers, the rule, the last runs) and source checks: the view
 * writes nothing (GET only), holds nothing silently, and uses the DS parts the boards name.
 * Server markup only (Node, no clicks).
 */
import { readdirSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'

import { FBA_SEND_DEFAULTS, fbaSendQty } from '@nexus/shared/fba-send-qty'

vi.mock('next/navigation', () => ({ usePathname: () => '/fulfillment/outbound/fba', useSearchParams: () => new URLSearchParams('view=skus') }))
vi.mock('@/lib/workspaces/navigation', () => ({ useRouter: () => ({ push: () => {}, replace: () => {} }) }))
vi.mock('@/lib/workspaces/Link', () => ({
  default: ({ href, children, ...rest }: { href: string; children?: unknown }) => createElement('a', { href, ...rest }, children as never),
}))

const { WindowBody } = await import('./SkuWindow')
const { lastRuns, windowView } = await import('./skusModel')

const decode = (s: string) => s.replace(/&#x27;/g, '\'').replace(/&quot;/g, '"').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>')

const settings = { ...FBA_SEND_DEFAULTS, daysToAmazon: 9, safetyDays: 7, targetCoverDays: 35, packMode: 'CASE_ONLY' as const, rounding: 'UP' as const }
const result = fbaSendQty({
  fbaAvailable: 8, amazonInTransit: 0, amazonInTransitStale: false, markedShipped: 0, inOpenPlans: 30, inDrafts: 0, speed: 2.6,
  ownChannelsPerDay: 3.1, fromAvailable: 260, inOpenDraftsFromHere: 48, freeSealed: [{ unitsPerCase: 24, cases: 10 }], soldFbaAndFbm: false, settings,
})
const row = {
  ...result, productId: 'p1', sku: 'GALE-JKT-BLK-M', name: 'GALE jacket black M', amazonSays: { qty: 80, market: 'IT', daysOfSupply: 12, asOf: '2026-12-14T04:00:00Z' },
  sendQty: result.ours?.units ?? null, amazonInTransit: 0, markedShipped: 0, fromAvailable: 260, fromFreeSealed: [{ unitsPerCase: 24, cases: 10 }], inOpenDraftsFromHere: 48, ownChannelsPerDay: 3.1,
}
const answer = {
  from: { id: 'w1', code: 'IT-MAIN' }, market: 'IT', pool: { locationId: 'l1', code: 'OV2-FBA-IT', markets: ['IT'] },
  settings, settingsSource: 'BUSINESS' as const, speedWindowDays: 30, generatedAt: '2026-12-14T09:00:00Z',
}
const rule = { id: 'r1', name: 'Everything IT', level: 'PROPOSE', scope: 'BUSINESS', market: 'IT', brands: [], productIds: [], overrides: {}, maxUnitsPerSku: 240, createdAt: 'x', lastRunId: null }
const view = windowView(row, answer, { rules: [rule], lines: [] }, 'UTC')
const runs = lastRuns([{ id: 's1', productId: 'p1', runId: 'run1', ruleId: 'r1', runDay: '2026-12-14', band: 'CRITICAL', cover: 3, need: 95, ours: 96, decision: 'PROPOSE', reason: null }], [{ id: 'pr1', runId: 'run1', productIds: ['p1'] }])

describe('the SKU window body', () => {
  const out = decode(renderToStaticMarkup(createElement(WindowBody, { view, runs, runsError: null, today: new Date('2026-12-14T00:00:00Z') })))

  it('the runway (bands, target, the send) and its line', () => {
    for (const words of ['Runway · days of stock at Amazon IT', 'Critical', 'Low', 'OK', 'Target 51 d', 'Send 96', 'Day 9, 23 Dec: 0 left now · 96 + 30 land · cover after the send 48 d']) expect(out).toContain(words)
  })

  it('why N units: the waterfall, the forecast facts, the steps behind "Show the maths", Amazon advice vs ours', () => {
    for (const words of ['Why 96 units · forecast send line', 'Waterfall', 'Speed 2.6 a day × 51 d', '− At Amazon now', '= Need', '= Ours · 4 × 24', 'Show the maths', 'Amazon restock advice vs ours', 'Ours 96 · Amazon says 80', 'Advice only; never used in our maths.', 'Target', '51 d = 9 + 7 + 35']) {
      expect(out).toContain(words)
    }
    for (const step of row.steps) expect(out).toContain(step)
    // The window's page links from before v3 stay.
    for (const href of ['/fulfillment/stock/amazon-fba', '/fulfillment/replenishment']) expect(out).toContain(`href="${href}"`)
  })

  it('the case pack card, the numbers, this SKU’s rule with Edit the rule, the last runs', () => {
    for (const words of ['Case pack', 'Edit on the product', 'Units a case', 'Sealed cases at IT-MAIN', '10 (240 u)', 'Speed', 'At Amazon', 'On the way', 'In open plans and drafts', 'IT-MAIN free', 'Amazon says', 'This SKU’s rule · Everything IT', 'Edit the rule', 'Case only, round up · target 51 d (default) · max 240 a SKU', 'Last runs (stored numbers)', 'Proposed 96 · pending']) {
      expect(out).toContain(words)
    }
    expect(out).toContain('href="/fulfillment/outbound/fba?view=rules&rule=r1"')
  })

  it('a failed history read says so; no runs says so', () => {
    expect(decode(renderToStaticMarkup(createElement(WindowBody, { view, runs: null, runsError: 'The last runs could not be read.', today: new Date() })))).toContain('The last runs could not be read.')
    expect(decode(renderToStaticMarkup(createElement(WindowBody, { view, runs: [], runsError: null, today: new Date() })))).toContain('No run has looked at this SKU in the last 60 days.')
  })
})

describe('source checks', () => {
  const dir = path.dirname(new URL(import.meta.url).pathname)
  const files = [...readdirSync(dir).filter((f) => /\.tsx?$/.test(f) && !f.includes('.vitest.')).map((f) => path.join(dir, f)), path.join(dir, '..', 'SkusView.tsx')]

  it('GET only: no method, no keyed command, nothing written', () => {
    for (const file of files) {
      const text = readFileSync(file, 'utf8')
      expect(text, file).not.toMatch(/method:\s*['"`]/)
      expect(text, file).not.toMatch(/\bsendCommand\b|\bcommandKeyFor\b/)
    }
  })

  it('never a plain disabled; DS parts the boards name (supply ladder, send line meter, runway, waterfall, pager)', () => {
    for (const file of files) expect(readFileSync(file, 'utf8'), file).not.toMatch(/\sdisabled(=|\s|>)/)
    const all = files.map((f) => readFileSync(f, 'utf8')).join('\n')
    for (const part of ['<SupplyLadderBar', '<StageBar', '<RunwayChart', '<Waterfall', 'variant="meter"', '<DetailModal', '<NexusGrid<SkuRowView>', '<GridCardList<SkuRowView>', '<GridSheetFooter', '<AreaToolbarEnd', '<LiveNote']) expect(all).toContain(part)
  })
})

describe('FW-14 (board X13): the M card first, and the Supply story tab', async () => {
  const { SupplyStatusBlock, WINDOW_TABS } = await import('./SkuWindow')
  const { SUPPLY_SAMPLES } = await import('@/design-system/viz/supply/supplySamples')
  const href = '/fulfillment/outbound/fba?view=skus&sku=GALE-JKT-BLK-M&tab=supply'
  const draw = (read: { status: typeof SUPPLY_SAMPLES.outBoth | null; loading: boolean; notJudged: boolean; fbaUnread: boolean; error: string | null }) =>
    decode(renderToStaticMarkup(createElement(SupplyStatusBlock, { read, lanes: view.supplyLanes, storyHref: href })))

  it('the card: Supply status, the Amazon lane named after the pool the status judged, the Supply story link, one button to the page that acts', () => {
    const both = SUPPLY_SAMPLES.outBoth
    const pooled = (market: string) => ({ ...both, where: { ...both.where, fba: { ...both.where.fba!, pool: { code: `AMAZON-${market}-FBA`, market } } } })
    // A window of another market never lends its name to Italy's number.
    expect(draw({ status: pooled('DE'), loading: false, notJudged: false, fbaUnread: false, error: null })).toContain('Amazon · DE')
    expect(draw({ status: pooled('DE'), loading: false, notJudged: false, fbaUnread: false, error: null })).not.toContain('Amazon · IT')
    const out = draw({ status: pooled('IT'), loading: false, notJudged: false, fbaUnread: false, error: null })
    for (const words of ['Supply status', 'Own · IT-MAIN', 'Amazon · IT', 'Supply story', 'Out']) expect(out).toContain(words)
    expect(out).toContain(`href="${href}"`)
    expect(out).toContain(`href="${SUPPLY_SAMPLES.outBoth.next.href}"`)
  })

  it('reading, not judged, not read: a skeleton, then plain words — never an empty box', () => {
    expect(draw({ status: null, loading: true, notJudged: false, fbaUnread: false, error: null })).toContain('aria-busy')
    expect(draw({ status: null, loading: false, notJudged: true, fbaUnread: false, error: null })).toContain('not judged yet')
    expect(draw({ status: null, loading: false, notJudged: false, fbaUnread: false, error: 'HTTP 503' })).toContain('could not be read (HTTP 503)')
  })

  it('the v3 tabs (F40): Overview · Forecast · Case pack · Supply story · Runs; the window mounts the shared SupplyStory on the Outbound stream', () => {
    expect(WINDOW_TABS.map((t) => t.label)).toEqual(['Overview', 'Forecast', 'Case pack', 'Supply story', 'Runs'])
    expect(WINDOW_TABS[3].id).toBe('supply')
    const src = readFileSync(path.join(__dirname, 'SkuWindow.tsx'), 'utf8')
    expect(src).toContain('<SupplyStory productId={view.productId} sku={view.sku} here="outbound" stream="outbound"')
    expect(src).toMatch(/useSupplyStatus\([^)]*stream: 'outbound'/)
  })
})
