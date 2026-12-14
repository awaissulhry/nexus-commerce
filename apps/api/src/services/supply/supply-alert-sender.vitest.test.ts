/**
 * FBA v3 FB-7 — the alert sender's rules without a database: quiet hours (crossing midnight, in the business's zone,
 * across a DST change), when the digest is due, the dedupe day, who a level's rule names, the brand and "where"
 * filters, the words of a bell entry, X16's webhook body and digest e-mail, and the cron's env gate (default OFF →
 * nothing scheduled). The database side (claims, dedupe, quiet-hours release, digest once a day, brand wall) is in
 * supply-alert-sender-postgres.vitest.test.ts.
 */
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { SupplyStatus } from '@nexus/shared/supply-status'

vi.mock('../../db.js', () => ({ default: {} }))

import {
  alertTitle, brandPasses, changeWords, dayKeyIn, digestDue, inQuietHours, laneWords, levelChangeBody, peopleFor,
  renderDigest, wherePasses,
} from './supply-alert-sender.service.js'
import { SUPPLY_ALERT_DEFAULTS } from './supply-alert-settings.service.js'

const D = SUPPLY_ALERT_DEFAULTS
const at = (iso: string) => new Date(iso)

const status = (sku: string, level: SupplyStatus['level'], page: SupplyStatus['next']['page'], over: { own?: number; fba?: number | null } = {}): SupplyStatus => ({
  productId: `id-${sku}`, sku, name: `${sku} name`, level, rule: 'r',
  where: {
    which: over.fba != null ? 'BOTH' : 'OWN',
    own: { lane: 'OWN', level, rule: 'r', basis: 'COVER', units: over.own ?? 5, coverDays: over.own === 0 ? 0 : 5, leadTimeDays: 10, speed: 1 },
    fba: over.fba != null ? { lane: 'FBA', level: 'CRITICAL', rule: 'r', basis: 'COVER', units: 11, coverDays: over.fba, leadTimeDays: 10, speed: 1 } : null,
  },
  coverDays: { own: 5, fba: over.fba ?? null },
  next: { words: `Step for ${sku}`, page, href: page ? `/fulfillment/${page}?sku=${sku}` : null, waits: false, late: false },
  pipeline: { po: { onOrderUnits: 168, draftUnits: 0, first: { poId: 'po1', poNumber: 'PO-2662', status: 'SENT', eta: '2026-12-18', etaSource: 'PO_DATE', draft: false } }, inbound: { units: 60, first: { shipmentId: 's1', reference: 'IN-1', eta: '2026-12-18', late: false, lateDays: 0 } }, fba: { inPlans: 0, inDrafts: 0, inTransit: 0, sendQty: 0, capReason: 'OWN_STOCK' } },
  ads: null,
})

describe('quiet hours (20:00–07:30 Europe/Rome by default)', () => {
  it('crosses midnight: 22:00 and 03:00 Rome are quiet, 07:30 and 19:59 are not', () => {
    expect(inQuietHours(at('2026-12-14T21:00:00Z'), D)).toBe(true) // 22:00 Rome
    expect(inQuietHours(at('2026-12-15T02:00:00Z'), D)).toBe(true) // 03:00
    expect(inQuietHours(at('2026-12-15T06:30:00Z'), D)).toBe(false) // 07:30 (To is exclusive)
    expect(inQuietHours(at('2026-12-14T18:59:00Z'), D)).toBe(false) // 19:59
    expect(inQuietHours(at('2026-12-14T19:00:00Z'), D)).toBe(true) // 20:00 (From is inclusive)
  })
  it('in the business\'s zone across a DST change (summer Rome = UTC+2), a same-day window, and off', () => {
    expect(inQuietHours(at('2026-07-01T18:30:00Z'), D)).toBe(true) // 20:30 Rome in summer
    expect(inQuietHours(at('2026-07-01T17:30:00Z'), D)).toBe(false) // 19:30
    const day = { ...D, quietFrom: '12:00', quietTo: '14:00' }
    expect(inQuietHours(at('2026-12-14T12:00:00Z'), day)).toBe(true) // 13:00 Rome
    expect(inQuietHours(at('2026-12-14T21:00:00Z'), day)).toBe(false)
    expect(inQuietHours(at('2026-12-14T21:00:00Z'), { ...D, quietHoursOn: false })).toBe(false)
    expect(inQuietHours(at('2026-12-14T21:00:00Z'), { ...D, timeZone: 'America/New_York' })).toBe(false) // 16:00 there
  })
})

describe('the digest clock and the dedupe day', () => {
  it('due at or past 07:30 Rome on Mon–Sat; not on Sunday; not when off', () => {
    expect(digestDue(at('2026-12-14T06:29:00Z'), D)).toBe(false) // Mon 07:29
    expect(digestDue(at('2026-12-14T06:30:00Z'), D)).toBe(true) // Mon 07:30
    expect(digestDue(at('2026-12-14T15:00:00Z'), D)).toBe(true) // later the same day (the day key makes it once)
    expect(digestDue(at('2026-12-20T07:00:00Z'), D)).toBe(false) // Sunday
    expect(digestDue(at('2026-12-14T07:00:00Z'), { ...D, digestOn: false })).toBe(false)
  })
  it('the day is the business\'s: 23:30 UTC on the 14th is the 15th in Rome', () => {
    expect(dayKeyIn(at('2026-12-14T23:30:00Z'), 'Europe/Rome')).toBe('2026-12-15')
    expect(dayKeyIn(at('2026-12-14T22:30:00Z'), 'Europe/Rome')).toBe('2026-12-14')
  })
})

describe('who and which SKUs', () => {
  const members = [
    { userId: 'u-owner', email: 'o@x.test', name: 'O', roles: ['OWNER'] },
    { userId: 'u-buyer', email: 'b@x.test', name: 'B', roles: ['OPS_MANAGER'] },
    { userId: 'u-fin', email: 'f@x.test', name: 'F', roles: ['FINANCE'] },
  ]
  it('a rule names its roles\' members plus its people', () => {
    expect(peopleFor(D.levels.OUT, members).map((m) => m.userId)).toEqual(['u-owner', 'u-buyer'])
    expect(peopleFor(D.levels.CRITICAL, members).map((m) => m.userId)).toEqual(['u-buyer'])
    expect(peopleFor({ roles: [], userIds: ['u-fin'] }, members).map((m) => m.userId)).toEqual(['u-fin'])
  })
  it('brands: empty = all; case and spaces ignored; a SKU without a brand is out once brands are picked', () => {
    expect(brandPasses([], null)).toBe(true)
    expect(brandPasses(['GALE'], ' gale ')).toBe(true)
    expect(brandPasses(['GALE'], 'AIREON')).toBe(false)
    expect(brandPasses(['GALE'], null)).toBe(false)
  })
  it('where: OWN needs the own lane, AMAZON the FBA lane, EITHER anything; an unread status passes', () => {
    const own = status('A', 'LOW', 'replenishment')
    const both = status('B', 'CRITICAL', 'outbound', { fba: 3 })
    expect(wherePasses('OWN', own)).toBe(true)
    expect(wherePasses('AMAZON', own)).toBe(false)
    expect(wherePasses('AMAZON', both)).toBe(true)
    expect(wherePasses('EITHER', own)).toBe(true)
    expect(wherePasses('AMAZON', null)).toBe(true)
  })
})

describe('words (X14 bell, X16 webhook)', () => {
  it('titles and the change', () => {
    expect(alertTitle('OUT', 'GALE jacket black M')).toBe('GALE jacket black M is out')
    expect(alertTitle('BACK_TO_OK', 'X')).toBe('X is back to OK')
    expect(changeWords('CRITICAL', 'OUT', 'OUT')).toBe('Critical → Out')
    expect(changeWords('OUT', 'BACK_TO_OK', 'OK')).toBe('Out → OK')
    expect(changeWords(null, 'LOW', 'LOW')).toBe('Low')
    expect(laneWords(status('A', 'OUT', 'inbound', { own: 0, fba: 4 }))).toBe('Own 0 sellable · Amazon 4 d (Critical)')
    expect(laneWords(null)).toBeNull()
  })
  it('the level-change body carries own + Amazon + pipeline + next step', () => {
    const body = levelChangeBody({
      deliveryId: 'd1', business: 'Xavia Racing', level: 'OUT', name: 'GALE Touring Jacket', url: 'https://app/x',
      status: status('GALE-JKT-BLK-M', 'OUT', 'inbound', { own: 0, fba: 4 }),
      payload: { productId: 'p', sku: 'GALE-JKT-BLK-M', from: { level: 'CRITICAL', nextPage: 'inbound' }, to: { level: 'OUT', nextPage: 'inbound', nextWords: 'Wait · 60 land Fri 18 Dec' }, cause: 'movement', at: '2026-12-14T09:41:07.000Z' },
    })
    expect(body).toMatchObject({
      event: 'supply.status_changed', business: 'Xavia Racing', sku: 'GALE-JKT-BLK-M', title: 'GALE Touring Jacket', from: 'CRITICAL', to: 'OUT',
      where: 'BOTH', own: { sellable: 0 }, amazon: { units: 11, coverDays: 4 },
      next: { words: 'Wait · 60 land Fri 18 Dec', page: 'INBOUND', url: 'https://app/x' },
    })
    expect(body.pipeline).toEqual([
      { kind: 'PO', ref: 'PO-2662', units: 168, status: 'SENT' },
      { kind: 'INBOUND', ref: 'IN-1', units: 60, eta: '2026-12-18' },
      { kind: 'FBA_PROPOSAL', units: 0, capReason: 'OWN_STOCK' },
    ])
  })
})

describe('the digest e-mail (X16)', () => {
  const atRisk = [
    status('R-1', 'CRITICAL', 'replenishment'), status('R-2', 'OUT', 'replenishment'), status('R-3', 'LOW', 'replenishment'), status('R-4', 'LOW', 'replenishment'),
    status('I-1', 'OUT', 'inbound'),
    status('O-1', 'LOW', 'outbound', { fba: 12 }),
  ]
  const d = renderDigest({ business: 'Xavia Racing', atRisk, backToOk: 3, at: at('2026-12-14T06:30:00Z'), timeZone: 'Europe/Rome', digestAt: '07:30', link: (p) => `https://app${p}` })
  it('subject: the business, the counts and the day', () => {
    expect(d.subject).toBe('Xavia Racing · 2 out, 1 critical, 3 low — Mon 14 Dec')
    expect(d.counts).toEqual({ OUT: 2, CRITICAL: 1, LOW: 3, BACK_TO_OK: 3 })
    expect(d.byPage).toEqual({ REPLENISHMENT: 4, INBOUND: 1, OUTBOUND_FBA: 1, STOCK: 0 })
  })
  it('body: the counts, SKUs grouped by the page that acts, worst first, top 3 each, one link each, then the desk', () => {
    expect(d.text).toContain('Good morning. 6 SKUs need a step today.')
    expect(d.text).toContain('2 Out · 1 Critical · 3 Low · 3 Back to OK since yesterday')
    expect(d.html).toContain('Replenishment · 4 to order')
    expect(d.html).toContain('Inbound · 1 on the way')
    expect(d.html).toContain('Outbound › FBA · 1 send')
    expect(d.html).not.toContain('Stock · ')
    const rep = d.text.slice(d.text.indexOf('Replenishment ·'), d.text.indexOf('Inbound ·'))
    expect(rep.indexOf('R-2')).toBeLessThan(rep.indexOf('R-1')) // Out before Critical
    expect(rep).not.toContain('R-4') // top 3 only
    expect(d.html).toContain('href="https://app/fulfillment/inbound?sku=I-1"')
    expect(d.text).toContain('+ the rest — all 6 in the Supply desk: https://app/fulfillment/replenishment/supply-desk')
    expect(d.text).toContain('Sent at 07:30 because 6 SKUs are at risk. Change who gets this in Nexus › Settings › Notifications (Xavia Racing). Numbers as of 07:30.')
  })
  it('names are escaped in the HTML', () => {
    const x = renderDigest({ business: 'A<b>', atRisk: [{ ...status('Z', 'OUT', 'stock'), name: '<script>' }], backToOk: 0, at: at('2026-12-14T06:30:00Z'), timeZone: 'Europe/Rome', digestAt: '07:30', link: () => null })
    expect(x.html).not.toContain('<script>')
    expect(x.html).toContain('&lt;script&gt;')
  })
})

describe('the cron (NEXUS_ENABLE_SUPPLY_DIGEST_CRON, default OFF)', () => {
  afterEach(async () => {
    vi.unstubAllEnvs()
    ;(await import('../../jobs/supply-alert-digest.job.js')).stopSupplyDigestCron()
    await (await import('../../lib/cron/clustered.js')).stopScheduledTasks()
  })
  it('off (unset or anything but 1) → nothing is scheduled; 1 → registered through lib/cron/clustered.ts', async () => {
    const job = await import('../../jobs/supply-alert-digest.job.js')
    const { registeredCronModules } = await import('../../lib/cron/clustered.js')
    vi.stubEnv('NEXUS_ENABLE_SUPPLY_DIGEST_CRON', '')
    expect(job.startSupplyDigestCron()).toBe(false)
    vi.stubEnv('NEXUS_ENABLE_SUPPLY_DIGEST_CRON', 'true')
    expect(job.startSupplyDigestCron()).toBe(false)
    expect(registeredCronModules()).toEqual([])
    vi.stubEnv('NEXUS_ENABLE_SUPPLY_DIGEST_CRON', '1')
    expect(job.startSupplyDigestCron()).toBe(true)
    expect(registeredCronModules()).toEqual(['jobs/supply-alert-digest.job'])
  })
})
