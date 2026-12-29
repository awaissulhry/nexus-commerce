/** Insights › Forecast, "Counted in": only what moved the forecast (18, 25 December 2026). */
import { describe, expect, it, vi } from 'vitest'

vi.mock('../../db.js', () => ({ default: {} }))

describe('what is counted in', () => {
  it('names a factor only when it is not 1, and never the sum or the notes', async () => {
    const { activeSignals } = await import('./insights-forecast.service.js')
    expect(activeSignals({ holiday: 1, weather: 1, retail: 1, combined: 1, notes: [], season: 1 })).toEqual([])
    expect(activeSignals({ holiday: 1.2, weather: 0.9, retail: 1, combined: 1.08, notes: ['x'], season: 1.001 })).toEqual(['holiday', 'weather'])
    expect([activeSignals(null), activeSignals('x'), activeSignals({ season: '2' })]).toEqual([[], [], []])
  })
})
