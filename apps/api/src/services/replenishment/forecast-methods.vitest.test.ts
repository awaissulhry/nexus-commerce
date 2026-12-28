/** The forecast method of each kind of SKU: Nexus's own choice stays what it was, a pin changes ONE kind, a test saves nothing. */
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { formulaDatabase } from '../../test-support/formula-database.js'
import { LEGACY_WORKSPACE_ID, withWorkspace } from '../../lib/workspace-context.js'

const state = vi.hoisted(() => ({ db: null as any }))
vi.mock('../../db.js', () => ({ default: new Proxy({}, { get: (_t, k) => Reflect.get(state.db.client, k) }) }))
import { forecastDailyDemand, kindOf } from '../holt-winters.service.js'
import { generateForecastForSeries } from '../forecast.service.js'
import { pinMethod, readForecastMethods, testMethod } from './forecast-methods.service.js'

const YEAR = 365
const line = (of: (i: number) => number) => Array.from({ length: YEAR }, (_, i) => of(i))
const STEADY = line((i) => 3 + (i % 2)), NOW_AND_THEN = line((i) => (i % 10 === 0 ? 4 : 0)), UNEVEN = line((i) => (i % 10 === 0 ? (i % 40 === 0 ? 40 : 1) : 0))
const regime = (h: number[], pins = {}) => forecastDailyDemand(h, 30, {}, pins).regime

describe('the choice', () => {
  it('🔴 without a pin nothing changes: steady → Holt linear, now and then → Croston, uneven → SBA; short histories as before', () => {
    expect([STEADY, NOW_AND_THEN, UNEVEN].map(kindOf)).toEqual(['STEADY', 'NOW_AND_THEN', 'UNEVEN'])
    expect([STEADY, NOW_AND_THEN, UNEVEN].map((h) => regime(h))).toEqual(['HOLT_LINEAR', 'CROSTON', 'SBA'])
    expect([regime([1, 0, 2]), regime(STEADY.slice(0, 20)), regime([...STEADY, ...STEADY])]).toEqual(['COLD_START', 'TRAILING_MEAN', 'HOLT_WINTERS'])
    expect(forecastDailyDemand([1, 0, 2], 5).kind).toBeUndefined()
    // Never sold, or once: nothing to measure.
    expect([kindOf(line(() => 0)), kindOf(line((i) => (i === 300 ? 9 : 0)))]).toEqual(['STEADY', 'STEADY'])
  })
  it('🔴 a pin counts for its kind only', () => {
    const pins = { NOW_AND_THEN: 'SBA' as const, STEADY: 'TRAILING_MEAN' as const }
    expect([STEADY, NOW_AND_THEN, UNEVEN].map((h) => regime(h, pins))).toEqual(['TRAILING_MEAN', 'SBA', 'SBA'])
    expect(regime(STEADY.slice(0, 20), pins)).toBe('TRAILING_MEAN')
    expect(regime([...NOW_AND_THEN, ...NOW_AND_THEN], pins)).toBe('SBA')
  })
})

describe('the pins and the test, in the database', () => {
  const OTHER = 'forecast-methods-other'
  const flagBefore = process.env.NEXUS_WORKSPACES_ENABLED
  const inside = <T>(ws: string, work: () => Promise<T>) => withWorkspace({ workspaceId: ws, actorUserId: null, membershipId: null, roleKeys: [] }, work)
  const db = () => state.db.client
  const NOW = new Date()
  const day = (before: number) => { const d = new Date(NOW); d.setUTCHours(0, 0, 0, 0); return new Date(d.getTime() - before * 86_400_000) }
  beforeAll(async () => {
    process.env.NEXUS_WORKSPACES_ENABLED = '1'
    state.db = await formulaDatabase()
    await state.db.db.query(`INSERT INTO "Workspace" (id, name, status, "createdByUserId", "creationKey", "updatedAt") VALUES ('${OTHER}', 'Second', 'active', 'test', '${OTHER}', CURRENT_TIMESTAMP)`)
    const sells = (sku: string, of: (before: number) => number, days = 394) => db().dailySalesAggregate.createMany({ data: Array.from({ length: days }, (_, i) => ({ sku, channel: 'AMAZON', marketplace: 'IT', day: day(i + 1), unitsSold: of(i + 1) })).filter((r) => r.unitsSold > 0) })
    await inside(LEGACY_WORKSPACE_ID, async () => { await sells('TEST-THEN', (b) => (b % 10 === 0 ? 4 : 0)); await sells('TEST-STEADY', () => 3) })
    await inside(OTHER, () => sells('TEST-OTHER', () => 50))
  }, 180_000)
  afterAll(async () => {
    if (flagBefore === undefined) delete process.env.NEXUS_WORKSPACES_ENABLED
    else process.env.NEXUS_WORKSPACES_ENABLED = flagBefore
    await state.db?.close()
  }, 30_000)
  // One fake signal, so that no calendar or weather service is asked.
  const forecast = (ws: string, sku: string) => inside(ws, () => generateForecastForSeries({ sku, channel: 'AMAZON', marketplace: 'IT' }, new Map([['none', {} as never]])))

  it('🔴 a pin is used by the next forecast of this business only, and the row says the kind; taking it away gives Nexus\'s choice back', async () => {
    expect((await forecast(LEGACY_WORKSPACE_ID, 'TEST-THEN')).regime).toBe('CROSTON')
    const kinds = await inside(LEGACY_WORKSPACE_ID, () => pinMethod('NOW_AND_THEN', { to: 'TRAILING_MEAN', from: null }, null))
    expect(kinds.kinds.map((k) => [k.kind, k.skus, k.method, !!k.pin])).toEqual([['STEADY', 0, 'HOLT_LINEAR', false], ['NOW_AND_THEN', 1, 'TRAILING_MEAN', true], ['UNEVEN', 0, 'SBA', false]])
    expect((await forecast(LEGACY_WORKSPACE_ID, 'TEST-THEN')).regime).toBe('TRAILING_MEAN')
    // The kind stays what it is, whatever method forecasts it.
    expect((await inside(LEGACY_WORKSPACE_ID, readForecastMethods)).kinds[1]).toMatchObject({ skus: 1, automatic: 'CROSTON' })
    expect((await inside(OTHER, readForecastMethods)).kinds.every((k) => !k.pin)).toBe(true)
    await inside(LEGACY_WORKSPACE_ID, () => pinMethod('NOW_AND_THEN', { to: null, from: 'TRAILING_MEAN' }, null))
    expect((await forecast(LEGACY_WORKSPACE_ID, 'TEST-THEN')).regime).toBe('CROSTON')
  })
  it('🔴 an old page, a kind or a method that does not exist: nothing is pinned', async () => {
    await inside(LEGACY_WORKSPACE_ID, () => pinMethod('STEADY', { to: 'SBA', from: null }, null))
    await expect(inside(LEGACY_WORKSPACE_ID, () => pinMethod('STEADY', { to: 'CROSTON', from: null }, null))).rejects.toMatchObject({ statusCode: 409 })
    await expect(inside(LEGACY_WORKSPACE_ID, () => pinMethod('STEADY', { to: 'PROPHET_V1', from: 'SBA' }, null))).rejects.toMatchObject({ statusCode: 400 })
    await expect(inside(LEGACY_WORKSPACE_ID, () => pinMethod('TOYS', { to: 'SBA', from: null }, null))).rejects.toMatchObject({ statusCode: 400 })
    await inside(LEGACY_WORKSPACE_ID, () => pinMethod('STEADY', { to: null, from: 'SBA' }, null))
  })
  it('🔴 a test compares on days that both methods did not see, and saves nothing', async () => {
    const rows = await inside(LEGACY_WORKSPACE_ID, () => db().replenishmentForecast.count())
    const t = await inside(LEGACY_WORKSPACE_ID, () => testMethod('STEADY', 'TRAILING_MEAN'))
    expect(t).toMatchObject({ kind: 'STEADY', method: 'TRAILING_MEAN', now: 'HOLT_LINEAR', series: 1, sold: 90, more: false })
    expect(t.errorNow).not.toBeNull()
    expect((Date.parse(t.to!) - Date.parse(t.from!)) / 86_400_000).toBe(29)
    expect(await inside(LEGACY_WORKSPACE_ID, () => testMethod('UNEVEN', 'SBA'))).toMatchObject({ series: 0, errorNow: null })
    expect((await inside(OTHER, () => testMethod('STEADY', 'SBA'))).sold).toBe(1500)
    expect(await inside(LEGACY_WORKSPACE_ID, () => db().replenishmentForecast.count())).toBe(rows)
    await expect(inside(LEGACY_WORKSPACE_ID, () => testMethod('STEADY', 'PROPHET_V1'))).rejects.toMatchObject({ statusCode: 400 })
  })
})
