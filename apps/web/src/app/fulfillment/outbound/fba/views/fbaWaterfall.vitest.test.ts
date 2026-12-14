import { describe, expect, it } from 'vitest'
import { needWaterfall } from './fbaWaterfall'

const base = { speed: 2.6, targetDays: 51, available: 8, inTransit: 0, plans: 30, need: 95, ours: 96, pack: '4 × 24', rounding: 'UP', limitedBy: null, fromCode: 'IT-MAIN' } as const

describe('needWaterfall tones (boards F01 / F04)', () => {
  it('Speed and = Need are blue, = Ours green, the steps keep their sign tone', () => {
    const tones = Object.fromEntries((needWaterfall(base) ?? []).map((s) => [s.id, s.tone]))
    expect(tones).toEqual({ speed: 'info', fba: undefined, transit: undefined, plans: undefined, need: 'info', pack: undefined, ours: 'good' })
  })

  it('= You after an edit is green too', () => {
    const steps = needWaterfall({ ...base, edited: 72 }) ?? []
    expect(steps.find((s) => s.id === 'youTotal')?.tone).toBe('good')
    expect(steps.find((s) => s.id === 'you')?.tone).toBeUndefined()
  })
})
