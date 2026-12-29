/**
 * The season of a month is worked out from whole months. A month that has just begun holds one or two days of sales, and counted as a
 * month of its own it halved the season of that month: in the first days of January Nexus expected too few sales for January.
 * An invented shop on PostgreSQL (PGlite) that sells the same every day.
 */
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { formulaDatabase } from '../test-support/formula-database.js'

vi.setConfig({ testTimeout: 60_000, hookTimeout: 120_000 })
let database: Awaited<ReturnType<typeof formulaDatabase>>
vi.mock('../db.js', async () => {
  const { contextualDatabase } = await import('../lib/database-context.js')
  let wrapped: object | null = null
  return { default: new Proxy({}, { get: (_t, key) => Reflect.get((wrapped ??= contextualDatabase(database.client as never)), key) }) }
})
import { inside } from '../test-support/paper-shop.js'
import { computeCategorySeasonalIndices } from './category-seasonality.service.js'

const DAY = 86_400_000
beforeAll(async () => {
  database = await formulaDatabase()
  await inside(async () => {
    const db = database.client as any
    await db.product.create({ data: { sku: 'TEST-GLOVE', name: 'Test glove', basePrice: '1.00', productType: 'GLOVES' } })
    const days = Array.from({ length: 733 }, (_, i) => new Date(Date.UTC(2025, 0, 1) + i * DAY)) // 1 January 2025 to 3 January 2027
    await db.dailySalesAggregate.createMany({ data: days.map((day) => ({ sku: 'TEST-GLOVE', channel: 'EBAY', marketplace: 'IT', day, unitsSold: 10 })) })
  })
})
afterAll(async () => { vi.useRealTimers(); await database?.close() })

describe('the season of a shop that sells the same every day', () => {
  it.each(['2026-12-31T22:59:00Z', '2026-12-31T23:30:00Z', '2027-01-01T12:00:00Z', '2027-01-03T03:30:00Z'])('is flat for every month at %s', async (now) => {
    vi.useFakeTimers({ toFake: ['Date'], now: new Date(now) })
    try {
      const { map, indices } = await inside(() => computeCategorySeasonalIndices())
      expect(indices[0].applied).toBe(true)
      // 28 to 31 days in a month: a tenth more or less, no more.
      for (const factor of map.get('GLOVES')!) expect(Math.abs(factor - 1)).toBeLessThan(0.1)
      for (const factor of indices[0].monthlyRaw) expect(Math.abs(factor - 1)).toBeLessThan(0.1)
    } finally { vi.useRealTimers() }
  })
})
