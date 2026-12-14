import { describe, expect, it } from 'vitest'

import { fbaLegacyRedirect } from '../_lib/fbaLegacyRedirect'
import { automationPill, isOldView, parseHomeParams, readAutomationHome, restockAge, withHomeParams, fbaSkusHeader, headerAges, pollsFor } from './fbaHome'

/** The FBA home (visual pass P2 §A1): the address, the old automation addresses, the header's words. */

const A = '/fulfillment/outbound/fba/automation'
const q = (s = '') => new URLSearchParams(s)

describe('the address', () => {
  it('defaults to Shipments; reads the lane, search, filters, plan, tab and a card\'s ask', () => {
    expect(parseHomeParams('')).toMatchObject({ view: 'shipments', lane: null, q: '', market: [], from: [], plan: null, tab: 'overview', ask: null })
    expect(parseHomeParams('lane=receiving&q=gale&market=de,it&from=IT-MAIN&plan=p1&tab=shipments&do=ship')).toMatchObject({
      lane: 'receiving', q: 'gale', market: ['DE', 'IT'], from: ['IT-MAIN'], plan: 'p1', tab: 'shipments', ask: 'ship',
    })
    expect(parseHomeParams('lane=nope&tab=nope&do=nope')).toMatchObject({ lane: null, tab: 'overview', ask: null })
  })

  it('every view is drawn in the home; an unknown one opens Shipments', () => {
    expect(['proposals', 'skus', 'rules', 'runs', 'nope'].map((v) => parseHomeParams(`view=${v}`).view)).toEqual(['proposals', 'skus', 'rules', 'runs', 'shipments'])
  })

  it('another view drops the views\' own keys', () => {
    expect(withHomeParams('view=proposals&proposal=p1&order=x', { view: 'skus' })).toBe('?view=skus&order=x')
  })

  it('the old tabs ?view=drafts|active|done open their lane', () => {
    expect(parseHomeParams('view=drafts').lane).toBe('needs')
    expect(parseHomeParams('view=active').lane).toBe('working')
    expect(parseHomeParams('view=done').lane).toBe('done')
    expect(withHomeParams('view=done&page=2', { q: 'x' })).toBe('?lane=done&q=x')
    // On load the old address is written as its lane, plan and tab kept.
    expect([isOldView('active'), isOldView('rules'), isOldView('toString'), isOldView(null)]).toEqual([true, false, false, false])
    expect(withHomeParams('view=active&plan=p1&tab=shipments', {})).toBe('?plan=p1&tab=shipments&lane=working')
  })

  it('changes: a lane or search keep the rest; another view drops the board\'s state; closing a plan drops its tab and ask', () => {
    expect(withHomeParams('', { lane: 'needs' })).toBe('?lane=needs')
    expect(withHomeParams('lane=needs&q=a', { lane: null })).toBe('?q=a')
    expect(withHomeParams('lane=needs&q=a&order=o1', { view: 'shipments' })).toBe('?order=o1')
    expect(withHomeParams('lane=needs', { plan: 'p1', tab: 'shipments', ask: 'ship' })).toBe('?lane=needs&plan=p1&tab=shipments&do=ship')
    expect(withHomeParams('plan=p1&tab=skus&do=send', { plan: null })).toBe('')
    expect(withHomeParams('', { market: ['DE', 'IT'] })).toBe('?market=DE%2CIT')
  })
})

describe('the old FBA automation addresses', () => {
  it('a draft review opens the plan window now', () => {
    expect(fbaLegacyRedirect(`${A}/drafts/pl%201`, q())).toBe('/fulfillment/outbound/fba?plan=pl+1')
  })

  it('every old automation page goes to its view now (all views are built)', () => {
    expect(fbaLegacyRedirect(A, q())).toBe('/fulfillment/outbound/fba?view=proposals')
    expect(fbaLegacyRedirect(`${A}/skus`, q())).toBe('/fulfillment/outbound/fba?view=skus')
  })

  it('once built: home → Proposals, tab=skus&band → SKUs with the band, runs, settings and a new rule → Rules', () => {
    const live = ['shipments', 'proposals', 'skus', 'rules', 'runs'] as const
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
  const answer = { level: 'PROPOSE', kill: false, runAt: '06:30', nextRunAt: '2026-12-15T05:30:00Z', pendingProposals: 2, rules: [{}, {}, {}] }

  it('the automation pill: level and next run in Rome; off; stopped by the kill switch', () => {
    const a = readAutomationHome(200, answer)
    expect(automationPill(a, { timeZone: 'Europe/Rome' })).toEqual({ words: 'Automation: Propose', next: 'next run 15 Dec 06:30', tone: 'success' })
    expect(automationPill(readAutomationHome(200, { ...answer, level: 'OFF' }))).toMatchObject({ words: 'Automation: Off', tone: 'warning' })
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
    expect(fbaSkusHeader(200, { rows: [{}, {}, {}], fbaSync: { lastRunAt: '2026-12-14T08:48:00Z', failed: false } }, NOW)).toEqual({ count: 3, stockAge: 'FBA stock read 12 min ago' })
    expect(fbaSkusHeader(200, { rows: [], fbaSync: { lastRunAt: null, failed: true } }, NOW).stockAge).toBe('FBA stock read failed')
    expect(fbaSkusHeader(500, { error: 'x' }, NOW)).toEqual({ count: null, stockAge: null })
    expect(headerAges('Restock IT read 2 h ago', 'FBA stock read 12 min ago')).toBe('Restock IT read 2 h ago · FBA stock read 12 min ago')
    expect(headerAges(null, null)).toBeNull()
  })
  it('a job status is polled; HELD (waits for a setting) and person statuses are not', () => {
    expect(pollsFor('QUOTING')).toBe(true)
    expect(pollsFor('HELD')).toBe(false)
    expect(pollsFor('DRAFT')).toBe(false)
  })
})
