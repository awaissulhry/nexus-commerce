/**
 * Outbound › FBA automation — the pure part (board F01FbaAutoHome, F08FbaStates): the address, the reads' answers, the
 * bands (the shared R-14 `fbaBand`), the tiles, the Status card, the rows of Drafts waiting and SKUs to send, the states'
 * banners and the held reasons.
 */
import { existsSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'

import type { FbaPlanView } from '@nexus/shared/fba-send'
import { FBA_SEND_DEFAULTS, fbaBand, fbaSendQty, type FbaSendQtyInput } from '@nexus/shared/fba-send-qty'

import {
  AUTO_TABS, HELD, LINKS, READS, bandCounts, countText, heldCount, marketOptions, readFailure, type HeldCount, bandHint, draftRow, draftsHint, heldBanner, keyHints, parseAutoParams, readRestockStatus,
  readSkuAnswer, restockBanner, restockText, rowBand, skipBanners, skuRefusalState, skuRows, skusCount, statusItems, tabForKey,
  withAutoParams, type FbaSkuAnswer, type FbaSkuRow, type RestockStatus,
} from './fbaAutoModel'

const NOW = Date.parse('2026-12-11T09:00:00Z')
const settings = { ...FBA_SEND_DEFAULTS }

/** A row as the server makes it: the shared maths on these numbers. */
function row(sku: string, over: Partial<FbaSendQtyInput> = {}, extra: Partial<FbaSkuRow> = {}): FbaSkuRow {
  const input: FbaSendQtyInput = {
    fbaAvailable: 10, amazonInTransit: 0, amazonInTransitStale: false, markedShipped: 0, inOpenPlans: 0, inDrafts: 0, speed: 2,
    ownChannelsPerDay: 0, fromAvailable: 500, inOpenDraftsFromHere: 0, freeSealed: [], soldFbaAndFbm: false, settings, ...over,
  }
  const result = fbaSendQty(input)
  return { ...result, productId: `p-${sku}`, sku, name: `${sku} name`, amazonSays: null, sendQty: result.ours?.units ?? null, ...extra }
}

const answer = (rows: FbaSkuRow[]): FbaSkuAnswer => ({
  from: { id: 'w1', code: 'IT-MAIN' }, market: 'IT', pool: { locationId: 'l1', code: 'AMAZON-EU-FBA', markets: ['IT', 'DE', 'FR'] },
  settings, settingsSource: 'DEFAULTS', speedWindowDays: 30, generatedAt: '2026-12-11T08:45:00Z', truncated: false, rows,
})

describe('the address', () => {
  it('defaults to Rules; a band always opens SKUs to send; unknown values fall back', () => {
    expect(parseAutoParams('')).toEqual({ tab: 'rules', band: null, market: null })
    expect(parseAutoParams('tab=drafts')).toEqual({ tab: 'drafts', band: null, market: null })
    expect(parseAutoParams('band=high')).toEqual({ tab: 'skus', band: 'high', market: null })
    expect(parseAutoParams('tab=rules&band=critical&market=de')).toEqual({ tab: 'skus', band: 'critical', market: 'DE' })
    expect(parseAutoParams('tab=planned&band=ok&market=Germany')).toEqual({ tab: 'rules', band: null, market: null })
  })

  it('another tab drops the band; a band opens SKUs; other keys stay', () => {
    expect(withAutoParams('tab=skus&band=high&order=o1', { tab: 'drafts' })).toBe('?tab=drafts&order=o1')
    expect(withAutoParams('', { band: 'reorder' })).toBe('?band=reorder&tab=skus')
    expect(withAutoParams('tab=skus&band=high', { band: null })).toBe('?tab=skus')
    expect(withAutoParams('tab=drafts', { tab: 'rules' })).toBe('')
    expect(withAutoParams('tab=skus', { market: 'DE' })).toBe('?tab=skus&market=DE')
  })

  it('keys 1–3 pick the tabs in the board\'s order', () => {
    expect(AUTO_TABS.map((t) => t.label)).toEqual(['Rules', 'Drafts waiting', 'SKUs to send'])
    expect(['1', '2', '3', '4', 'j'].map(tabForKey)).toEqual(['rules', 'drafts', 'skus', null, null])
    expect(keyHints('drafts').map((k) => k.keyLabel)).toEqual(['j', 'k', 'Enter', '1–3'])
    expect(keyHints('skus').map((k) => k.keyLabel)).toEqual(['j', 'k', 'Enter', '1–3'])
  })
})

describe('the reads (all GET, nothing written)', () => {
  it('reads the R-14 numbers and the Restock status', () => {
    expect(READS.skus(null)).toBe('/api/fulfillment/replenishment/fba')
    expect(READS.skus('DE')).toBe('/api/fulfillment/replenishment/fba?market=DE')
    expect(READS.restock()).toBe('/api/fulfillment/replenishment/fba-restock/status')
  })

  it('an answer keeps the rows that look right', () => {
    const body = { ...answer([row('A')]), rows: [row('A'), { sku: 'broken' }] }
    const read = readSkuAnswer(200, body)
    expect(read.ok && read.answer.rows.map((r) => r.sku)).toEqual(['A'])
  })

  it('the server\'s refusals become their own states, never a raw error', () => {
    expect(readSkuAnswer(403, { error: 'Forbidden' })).toMatchObject({ ok: false, refusal: 'forbidden' })
    expect(readSkuAnswer(404, { error: 'this business has no Amazon FBA stock location', code: 'NO_FBA_POOL' })).toMatchObject({ ok: false, refusal: 'noPool' })
    expect(readSkuAnswer(400, { error: 'no default warehouse', code: 'NO_FROM' })).toMatchObject({ ok: false, refusal: 'noFrom' })
    expect(readSkuAnswer(500, null)).toEqual({ ok: false, refusal: 'failed', message: 'Nexus answered 500.' })
    expect(skuRefusalState('forbidden', 'x').description).toBe('You need the View replenishment permission to see FBA cover and what to send.')
    expect(skuRefusalState('noPool', 'x').retry).toBe(false)
    expect(skuRefusalState('failed', 'Timed out.')).toEqual({ title: 'FBA cover could not be read', description: 'Timed out. Nothing was changed.', retry: true })
  })

  it('the Restock status: per market, its last read and whether it is fresh', () => {
    expect(readRestockStatus(200, { staleDays: 7, items: [{ marketplaceCode: 'IT', lastIngestedAt: '2026-12-09T06:00:00Z', hasFreshData: true }, { marketplaceCode: 'FR', lastIngestedAt: null, hasFreshData: false }, 'x'] }))
      .toEqual({ staleDays: 7, markets: [{ market: 'IT', lastReadAt: '2026-12-09T06:00:00Z', fresh: true }, { market: 'FR', lastReadAt: null, fresh: false }] })
    expect(() => readRestockStatus(403, { error: 'Forbidden' })).toThrow('Forbidden')
    expect(() => readRestockStatus(200, { nope: 1 })).toThrow()
  })
})

describe('bands and tiles (R-14, the shared fbaBand)', () => {
  // speed 2/day, L 9, SD 7: Critical ≤ 4.5 d, High ≤ 9 d, Reorder ≤ 16 d.
  const rows = [row('CRIT', { fbaAvailable: 8 }), row('HIGH', { fbaAvailable: 16 }), row('ROP', { fbaAvailable: 30 }), row('OK', { fbaAvailable: 100 }), row('NOSALE', { speed: 0 })]

  it('the band is the shared function on the server\'s cover', () => {
    for (const r of rows) expect(rowBand(r, settings)).toBe(fbaBand(r.fbaCover, settings))
    expect(rows.map((r) => rowBand(r, settings))).toEqual(['CRITICAL', 'HIGH', 'REORDER', 'OK', null])
  })

  it('counts per band, and the hints from the server\'s settings', () => {
    expect(bandCounts(answer(rows))).toEqual({ critical: 1, high: 1, reorder: 1 })
    expect(bandHint('critical', settings)).toBe('cover ≤ 4.5 d')
    expect(bandHint('high', settings)).toBe('cover ≤ 9 d, days to Amazon')
    expect(bandHint('reorder', settings)).toBe('cover ≤ 16 d')
  })

  it('Drafts waiting: the units only when every draft was read', () => {
    expect(draftsHint([{ units: 7 }, { units: 5 }], 2)).toBe('12 units, not sent')
    expect(draftsHint([{ units: 7 }], 60)).toBe('not sent to Amazon')
    expect(draftsHint([], null)).toBe('not sent to Amazon')
  })
})

describe('SKUs to send', () => {
  const rows = [
    row('ROP', { fbaAvailable: 30 }), row('CRIT', { fbaAvailable: 8, inOpenPlans: 12, inDrafts: 6 }), row('OK', { fbaAvailable: 100 }),
    row('STALE', { fbaAvailable: 6, amazonInTransitStale: true }),
  ]

  it('every SKU at or under the reorder point, lowest cover first; a band shows only its own', () => {
    expect(skuRows(answer(rows), null).map((r) => r.sku)).toEqual(['STALE', 'CRIT', 'ROP'])
    expect(skuRows(answer(rows), 'reorder').map((r) => r.sku)).toEqual(['ROP'])
    expect(skuRows(answer(rows), 'high')).toEqual([])
  })

  it('a row in the board\'s columns: cover, plans + drafts, Ours; no rule covers it yet', () => {
    const crit = skuRows(answer(rows), 'critical').find((r) => r.sku === 'CRIT')!
    expect(crit).toMatchObject({ cover: '4 d', bandWord: 'Critical', tone: 'danger', available: '8', open: '18', openSub: 'plan 12 + draft 6', speed: '2.0', result: 'No rule', resultSub: 'Rules come later' })
    expect(Number(crit.ours)).toBeGreaterThan(0)
  })

  it('a skipped SKU says why, and shows no send quantity', () => {
    const stale = skuRows(answer(rows), null).find((r) => r.sku === 'STALE')!
    expect(stale.ours).toBe('—')
    expect(stale.result).toBe('Skipped: data stale')
    expect(stale.why).toMatch(/older than 48 h/)
  })

  it('the toolbar count names the band\'s rule', () => {
    expect(skusCount(3, null, settings)).toBe('3 SKUs at or under the reorder point')
    expect(skusCount(1, 'critical', settings)).toBe('1 SKU · Critical: cover ≤ 4.5 d')
    expect(skusCount(2000, null, settings, true)).toBe('2,000+ SKUs at or under the reorder point')
    expect(countText(12, true)).toBe('12+')
  })

  it('the market select never lies: the answer\'s market is an option even when the pool does not serve it', () => {
    expect(marketOptions({ market: 'IT', pool: { locationId: 'l', code: 'P', markets: ['IT', 'DE'] } })).toEqual(['IT', 'DE'])
    expect(marketOptions({ market: 'US', pool: { locationId: 'l', code: 'P', markets: ['IT'] } })).toEqual(['IT', 'US'])
  })
})

describe('Drafts waiting', () => {
  const plan = (over: Partial<FbaPlanView> = {}): FbaPlanView => ({
    id: 'pl1', name: 'DE restock GALE', status: 'DRAFT', step: null, source: 'matrix', amazonPlanId: null, market: 'DE', marketplaceId: 'A1PA6795UKMFR9',
    from: { locationId: 'loc-1', code: 'IT-MAIN', name: 'Main' }, readyToShipOn: null, mixedBox: null, skus: 2, units: 7, shippedUnits: 0, lines: [], steps: [],
    options: null, choice: null, shipments: [], problems: [], message: null, nextCheckAt: null, createdAt: '2026-12-11T06:00:00Z', createdBy: 'someone@example.it',
    confirmedAt: null, confirmedBy: null, cancelledAt: null, can: { edit: true, send: true, discard: true, choose: false, newOptions: false, retry: false, cancel: false },
    ...over,
  })

  it('a draft: made by a person (never their e-mail), its route, and links that exist today', () => {
    const r = draftRow(plan(), { now: NOW, timeZone: 'UTC' })
    expect(r).toMatchObject({ name: 'DE restock GALE', madeBy: 'Made by a person', route: 'IT-MAIN → Amazon DE', skus: 2, units: 7, made: '06:00', sizeText: '2 SKUs · 7 units' })
    expect(JSON.stringify(r)).not.toContain('example.it')
    expect(r.reviewHref).toBe('/fulfillment/outbound/fba/automation/drafts/pl1')
    expect(r.fnskuHref).toBe('/fulfillment/outbound/fba/labels?plan=pl1')
    expect(draftRow(plan({ source: 'claude' })).madeBy).toBe('Made by Claude, for a person to send')
  })
})

describe('the Status card', () => {
  const restock: RestockStatus = { staleDays: 7, markets: [
    { market: 'IT', lastReadAt: '2026-12-09T06:00:00Z', fresh: true }, { market: 'DE', lastReadAt: '2026-12-09T06:00:00Z', fresh: true },
    { market: 'FR', lastReadAt: '2026-12-02T06:00:00Z', fresh: false }, { market: 'ES', lastReadAt: null, fresh: false },
  ] }

  it('Automation OFF; the server\'s settings, From and pool; the plans held; the Restock ages', () => {
    const items = statusItems({ answer: answer([]), restock, heldPlans: { count: 1, partial: false }, opts: { now: NOW, timeZone: 'UTC' } })
    const by = Object.fromEntries(items.map((i) => [i.label, i]))
    expect(by.Automation).toMatchObject({ value: 'OFF', hint: 'No rule exists yet' })
    expect(by['FBA settings']).toMatchObject({ value: '9 d to Amazon · 7 d safety · 35 d target', hint: 'The defaults: none saved yet' })
    expect(by['From → FBA pool']).toMatchObject({ value: 'IT-MAIN → AMAZON-EU-FBA', hint: 'Pool markets: IT, DE, FR' })
    expect(by['Sending to Amazon']).toMatchObject({ value: '1 plan held', tone: 'warning' })
    expect(by['Restock report'].value).toBe('IT 2 d · DE 2 d · FR 9 d')
    expect(by['FBA numbers read'].value).toBe('08:45')
  })

  it('"—" while a read has not answered, never a made-up number', () => {
    const items = statusItems({ answer: null, restock: null, heldPlans: null })
    expect(items.filter((i) => i.label !== 'Automation').map((i) => i.value)).toEqual(['—', '—', '—', '—', '—'])
    expect(restockText(null, [])).toBe('—')
  })
})

describe('the states (F08)', () => {
  it('SKUs skipped: data stale; no sealed case', () => {
    const stale = row('XAVIA-HLM-WHT-S', { amazonInTransitStale: true })
    const noCase = row('MOSS-BOOT-BRN-44', { fbaAvailable: 0, settings: { ...settings, packMode: 'CASE_ONLY' } })
    expect(skipBanners([stale, noCase]).map((b) => b.title)).toEqual(['XAVIA-HLM-WHT-S skipped: data stale', 'MOSS-BOOT-BRN-44 has no sealed case free'])
    expect(skipBanners([row('A')])).toEqual([])
    const many = skipBanners(['A', 'B', 'C', 'D', 'E'].map((sku) => row(sku, { amazonInTransitStale: true })))
    expect(many[0].title).toBe('5 SKUs skipped: data stale')
    expect(many[0].text).toContain('A, B, C and 2 more')
  })

  it('Restock report old: only the pool\'s markets, with the fresh ones named', () => {
    const status: RestockStatus = { staleDays: 7, markets: [
      { market: 'IT', lastReadAt: '2026-12-09T06:00:00Z', fresh: true }, { market: 'FR', lastReadAt: '2026-12-02T06:00:00Z', fresh: false },
      { market: 'PL', lastReadAt: null, fresh: false },
    ] }
    const b = restockBanner(status, ['IT', 'FR'], NOW)!
    expect(b.title).toBe('Amazon says for FR is 9 days old')
    expect(b.text).toContain('IT 2 d is fresh')
    expect(b.text).toContain('for FR is 9 days old, so its number is not shown (a report older than 7 days is stale)')
    expect(b.text).not.toContain('PL')
    expect(restockBanner({ staleDays: 7, markets: [{ market: 'IT', lastReadAt: '2026-12-09T06:00:00Z', fresh: true }] }, ['IT'], NOW)).toBeNull()
  })

  it('Held plans: the title names no cause; each plan says its own (a sign-in to renew is one of them)', () => {
    const signIn = 'The Amazon sign-in expired: a person signs in again in Channels.'
    const b = heldBanner([
      { id: 'p1', name: 'DE restock', status: 'HELD', message: signIn },
      { id: 'p2', name: 'IT restock', status: 'WORKING' as FbaPlanView['status'], message: null },
    ])!
    expect(b.title).toBe('Held: 1 plan waits')
    expect(b.text).toBe(`DE restock: ${signIn}`)
    expect(`${b.title} ${b.text}`).not.toMatch(/writes are off/)
    expect(heldBanner([{ id: 'p3', name: 'X', status: 'READY_TO_SHIP', message: null }])).toBeNull()
    expect(heldBanner([{ id: 'p1', name: 'DE restock', status: 'HELD', message: null }], true)?.title).toBe('Held: at least 1 plan waits')
  })

  it('a list read in part says "at least", never "No plan held"', () => {
    expect(heldCount([{ status: 'HELD' }, { status: 'DRAFT' }], true)).toEqual({ count: 1, partial: true })
    const by = (held: HeldCount) => statusItems({ answer: null, restock: null, heldPlans: held }).find((i) => i.label === 'Sending to Amazon')!
    expect(by({ count: 2, partial: true })).toMatchObject({ value: 'At least 2 plans held', hint: 'Only the first 50 plans under way were read' })
    expect(by({ count: 0, partial: true }).value).toBe('None held in the plans read')
    expect(by({ count: 0, partial: false }).value).toBe('No plan held')
  })

  it('never NaN: a fresh market with no read time is left out', () => {
    const b = restockBanner({ staleDays: 7, markets: [{ market: 'IT', lastReadAt: null, fresh: true }, { market: 'FR', lastReadAt: 'garbage', fresh: false }] }, [], NOW)!
    expect(`${b.title} ${b.text}`).not.toContain('NaN')
    expect(b.title).toBe('Amazon says for FR was never read')
  })

  it('a read that failed: a refusal names the permission and offers no retry; the rest can be read again', () => {
    expect(readFailure('restock', 403, 'Forbidden', false)).toEqual({ title: 'The Restock report status cannot be shown', text: 'You need the View replenishment permission to see the Restock report.', retry: false })
    expect(readFailure('active', 403, 'Forbidden', false).text).toBe('You need the Manage inbound permission to see FBA drafts and plans.')
    expect(readFailure('skus', 500, 'Timed out.', true)).toEqual({ title: 'FBA cover could not be read again', text: 'Timed out. What shows is from the last read. Nothing was changed.', retry: true })
  })
})

describe('held controls and links', () => {
  it('every Planned control is held with its reason', () => {
    for (const reason of Object.values(HELD)) expect(reason).toMatch(/^Coming later: .+\.$/)
    expect(HELD.level).toContain('AUTO stays locked')
  })

  it('links go to live pages only', () => {
    expect(LINKS).toEqual({
      fbaShipments: '/fulfillment/outbound/fba',
      activePlans: '/fulfillment/outbound/fba?view=active',
      allDrafts: '/fulfillment/outbound/fba?view=drafts',
      stockFba: '/fulfillment/stock/fba-pan-eu',
      restock: '/fulfillment/replenishment',
      home: '/fulfillment/outbound/fba/automation',
      settings: '/fulfillment/outbound/fba/automation/settings',
      runs: '/fulfillment/outbound/fba/automation/runs',
      newRule: '/fulfillment/outbound/fba/automation/rules/new',
    })
    const dir = path.dirname(new URL(import.meta.url).pathname)
    for (const sub of ['settings', 'runs', 'rules/new']) expect(existsSync(path.join(dir, sub, 'page.tsx')), sub).toBe(true)
  })
})
