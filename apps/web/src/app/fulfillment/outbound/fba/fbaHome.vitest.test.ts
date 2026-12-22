import { describe, expect, it } from 'vitest'

import { fbaLegacyRedirect } from '../_lib/fbaLegacyRedirect'
import { automationPill, isOldView, needsViewWritten, parseHomeParams, readAutomationHome, restockAge, withHomeParams, fbaSkusHeader, headerAges, pollsFor } from './fbaHome'

/** The FBA home (visual pass P2 §A1): the address, the old automation addresses, the header's words. */

const A = '/fulfillment/outbound/fba/automation'
const q = (s = '') => new URLSearchParams(s)

describe('the address', () => {
  it('defaults to Today (FBA v3, Owner pick FA 1); reads the lane, search, filters, plan, tab and a card\'s ask', () => {
    expect(parseHomeParams('')).toMatchObject({ view: 'today', lane: null, q: '', market: [], from: [], plan: null, tab: 'overview', ask: null })
    expect(parseHomeParams('lane=receiving&q=gale&market=de,it&from=IT-MAIN&plan=p1&tab=shipments&do=delete')).toMatchObject({
      lane: 'receiving', q: 'gale', market: ['DE', 'IT'], from: ['IT-MAIN'], plan: 'p1', tab: 'shipments', ask: 'delete',
    })
    expect(parseHomeParams('lane=nope&tab=nope&do=ship')).toMatchObject({ lane: null, tab: 'overview', ask: null })
  })

  it('every view is drawn in the home; an unknown one opens Today; board keys without a view open Shipments', () => {
    expect(['today', 'shipments', 'proposals', 'skus', 'rules', 'runs', 'nope'].map((v) => parseHomeParams(`view=${v}`).view))
      .toEqual(['today', 'shipments', 'proposals', 'skus', 'rules', 'runs', 'today'])
    expect(['lane=needs', 'q=gale', 'market=DE', 'from=IT-MAIN', 'plan=p1', 'exception=p1'].map((q) => parseHomeParams(q).view))
      .toEqual(['shipments', 'shipments', 'shipments', 'shipments', 'today', 'today'])
    // Today is the one view the address leaves out; the others are written.
    expect(withHomeParams('view=skus&sku=a', { view: 'today' })).toBe('')
    expect(withHomeParams('', { view: 'shipments' })).toBe('?view=shipments')
    expect(withHomeParams('exception=p1', { view: 'runs' })).toBe('?view=runs')
  })

  it('the exception window (FW-22) opens over any view and keeps it; All exceptions is Today\'s; another view drops both', () => {
    expect(parseHomeParams('exception=p1')).toMatchObject({ view: 'today', exception: 'p1', allExceptions: false })
    expect(parseHomeParams('view=skus&exception=p1')).toMatchObject({ view: 'skus', exception: 'p1' })
    expect(parseHomeParams('exceptions=all&code=EUR_PER_SEND')).toMatchObject({ view: 'today', exception: null, allExceptions: true })
    expect(withHomeParams('view=skus&exception=p1', { exception: null })).toBe('?view=skus')
    expect(withHomeParams('exceptions=all', { exception: 'p2' })).toBe('?exceptions=all&exception=p2')
    expect(withHomeParams('exceptions=all&code=HAZMAT&exception=p2', { view: 'rules' })).toBe('?view=rules')
    expect(withHomeParams('exceptions=all&code=HAZMAT', { allExceptions: false })).toBe('')
  })

  it('another view drops the views\' own keys', () => {
    expect(withHomeParams('view=proposals&proposal=p1&order=x', { view: 'skus' })).toBe('?view=skus&order=x')
  })

  it('the old tabs ?view=drafts|active|done open their lane', () => {
    expect(parseHomeParams('view=drafts').lane).toBe('needs')
    expect(parseHomeParams('view=active').lane).toBe('working')
    expect(parseHomeParams('view=done').lane).toBe('done')
    expect(withHomeParams('view=done&page=2', { q: 'x' })).toBe('?view=shipments&lane=done&q=x')
    // On load the old address is written as its lane, plan and tab kept.
    expect([isOldView('active'), isOldView('rules'), isOldView('toString'), isOldView(null)]).toEqual([true, false, false, false])
    expect(withHomeParams('view=active&plan=p1&tab=shipments', {})).toBe('?view=shipments&plan=p1&tab=shipments&lane=working')
  })

  it('a link that names only a SKU (Supply desk, Stock) opens it on SKUs, and closing it stays there', () => {
    expect(parseHomeParams('sku=GALE-M').view).toBe('skus')
    expect(withHomeParams('sku=GALE-M', {})).toBe('?view=skus&sku=GALE-M')
    expect(['sku=GALE-M', 'view=done', 'view=skus&sku=a', 'plan=p1', ''].map(needsViewWritten)).toEqual([true, true, false, false, false])
  })

  it('changes: a lane or search keep the rest; another view drops the board\'s state; closing a plan drops its tab and ask', () => {
    expect(withHomeParams('view=shipments', { lane: 'needs' })).toBe('?view=shipments&lane=needs')
    expect(withHomeParams('view=shipments&lane=needs&q=a', { lane: null })).toBe('?view=shipments&q=a')
    // An older saved Shipments address (board keys, no view) is written with its view.
    expect(withHomeParams('lane=needs&q=a', { lane: null })).toBe('?view=shipments&q=a')
    expect(withHomeParams('lane=needs&q=a&order=o1', { view: 'shipments' })).toBe('?view=shipments&order=o1')
    expect(withHomeParams('view=shipments&lane=needs', { plan: 'p1', tab: 'shipments', ask: 'delete' })).toBe('?view=shipments&lane=needs&plan=p1&tab=shipments&do=delete')
    expect(withHomeParams('plan=p1&tab=skus&do=send', { plan: null })).toBe('')
    expect(withHomeParams('view=shipments', { market: ['DE', 'IT'] })).toBe('?view=shipments&market=DE%2CIT')
  })
})

describe('the old FBA automation addresses', () => {
  it('a draft review opens the plan window now', () => {
    expect(fbaLegacyRedirect(`${A}/drafts/pl%201`, q())).toBe('/fulfillment/outbound/fba?view=shipments&plan=pl+1')
  })

  it('every old automation page goes to its view now (all views are built)', () => {
    expect(fbaLegacyRedirect(A, q())).toBe('/fulfillment/outbound/fba?view=proposals')
    expect(fbaLegacyRedirect(`${A}/skus`, q())).toBe('/fulfillment/outbound/fba?view=skus')
  })

  it('once built: home → Proposals, tab=skus&band → SKUs with the band, runs, settings and a new rule → Rules', () => {
    const live = ['today', 'shipments', 'proposals', 'skus', 'rules', 'runs'] as const
    expect(fbaLegacyRedirect(A, q(), live)).toBe('/fulfillment/outbound/fba?view=proposals')
    expect(fbaLegacyRedirect(A, q('tab=skus&band=high'), live)).toBe('/fulfillment/outbound/fba?view=skus&band=high')
    expect(fbaLegacyRedirect(A, q('tab=rules'), live)).toBe('/fulfillment/outbound/fba?view=rules')
    expect(fbaLegacyRedirect(`${A}/runs`, q(), live)).toBe('/fulfillment/outbound/fba?view=runs')
    expect(fbaLegacyRedirect(`${A}/settings`, q(), live)).toBe('/fulfillment/outbound/fba?view=rules&rule=settings')
    expect(fbaLegacyRedirect(`${A}/rules/new`, q(), live)).toBe('/fulfillment/outbound/fba?view=rules&rule=new')
  })

  it('other addresses stay', () => {
    expect(fbaLegacyRedirect('/fulfillment/outbound/fba', q())).toBeNull()
    expect(fbaLegacyRedirect('/fulfillment/outbound/fba/labels', q())).toBeNull()
    expect(fbaLegacyRedirect('/fulfillment/outbound/fba/automationx', q())).toBeNull()
  })
})

describe('the header', () => {
  const answer = { level: 'PROPOSE', kill: false, runAt: '02:00', nextRunAt: '2026-12-15T01:00:00Z', pendingProposals: 2, rules: [{}, {}, {}] }

  it('the automation pill: level and next run in Rome; off; stopped by the kill switch', () => {
    const a = readAutomationHome(200, answer)
    // FBA v3 (audit ruling 5): one level pill — Off and Watch neutral, Propose info, Auto within limits success.
    expect(automationPill(a, { timeZone: 'Europe/Rome' })).toEqual({ words: 'Automation: Propose', next: 'next run 15 Dec 02:00', tone: 'info' })
    expect(automationPill(readAutomationHome(200, { ...answer, level: 'AUTO' }))).toMatchObject({ words: 'Automation: Auto within limits', tone: 'success' })
    expect(automationPill(readAutomationHome(200, { ...answer, level: 'WATCH' }))).toMatchObject({ words: 'Automation: Watch', tone: 'neutral' })
    // No run time from the server: the 02:00 default (FB-10), never 06:30.
    expect(readAutomationHome(200, { ...answer, runAt: undefined })?.runAt).toBe('02:00')
    expect(automationPill(readAutomationHome(200, { ...answer, level: 'OFF' }))).toMatchObject({ words: 'Automation: Off', tone: 'neutral' })
    expect(automationPill(readAutomationHome(200, { ...answer, kill: true }))).toMatchObject({ words: 'Automation: stopped', tone: 'danger' })
    expect(automationPill(null).words).toBe('Automation: …')
    // A failed read never shows a level it did not read (R-V1).
    expect(automationPill(null, { failed: true })).toEqual({ words: 'Automation: —', next: 'could not be read', tone: 'neutral' })
    expect(readAutomationHome(403, answer)).toBeNull()
    expect(a?.rules).toHaveLength(3)
  })

  it('the Restock read age: the newest market\'s report', () => {
    const now = Date.parse('2026-12-14T09:00:00Z')
    const body = { items: [{ marketplaceCode: 'IT', lastIngestedAt: '2026-12-14T07:00:00Z' }, { marketplaceCode: 'DE', lastIngestedAt: null }], staleDays: 7 }
    expect(restockAge(200, body, now)).toBe('Restock IT read 2 h ago')
    expect(restockAge(200, { items: [] }, now)).toBeNull()
    expect(restockAge(500, null, now)).toBeNull()
  })
})

describe('header reads (audit V / lead): SKUs count, FBA stock age, HELD not polled', () => {
  const NOW = Date.parse('2026-12-14T09:00:00Z')
  it('the SKUs read gives the tab count and "FBA stock read …"', () => {
    expect(fbaSkusHeader(200, { rows: [{}, {}, {}], fbaSync: { lastRunAt: '2026-12-14T08:48:00Z', failed: false } }, NOW)).toEqual({ count: 3, stockAge: 'FBA stock read 12 min ago', stock: { at: '2026-12-14T08:48:00Z', failed: false, missed: '' } })
    expect(fbaSkusHeader(200, { rows: [], fbaSync: { lastRunAt: null, failed: true } }, NOW).stockAge).toBe('FBA stock read failed')
    const partial = (notWritten: number) => fbaSkusHeader(200, { rows: [], fbaSync: { lastRunAt: '2026-12-14T08:48:00Z', failed: false, notWritten } }, NOW).stockAge
    expect([partial(18), partial(1), partial(0)]).toEqual(['FBA stock read 12 min ago, 18 SKUs not read', 'FBA stock read 12 min ago, 1 SKU not read', 'FBA stock read 12 min ago'])
    // Two refused Amazon rows of one product are one SKU here, as on the SKUs view.
    const named = (unknownErrors: number) => fbaSkusHeader(200, { rows: [], fbaSync: { lastRunAt: '2026-12-14T08:48:00Z', failed: false, notWritten: 2, unknownErrors, notRead: { p1: 'TWO_SKUS' } } }, NOW).stockAge
    expect([named(0), named(1)]).toEqual(['FBA stock read 12 min ago, 1 SKU not read', 'FBA stock read 12 min ago, 2 SKUs not read'])
    expect(fbaSkusHeader(500, { error: 'x' }, NOW)).toEqual({ count: null, stockAge: null, stock: null })
    expect(headerAges('Restock IT read 2 h ago', 'FBA stock read 12 min ago')).toBe('Restock IT read 2 h ago · FBA stock read 12 min ago')
    expect(headerAges(null, null)).toBeNull()
  })
  it('a job status is polled; HELD (waits for a setting) and person statuses are not', () => {
    expect(pollsFor('QUOTING')).toBe(true)
    expect(pollsFor('HELD')).toBe(false)
    expect(pollsFor('DRAFT')).toBe(false)
  })
})
