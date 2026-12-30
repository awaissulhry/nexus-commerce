import { readdirSync, readFileSync } from 'node:fs'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createUpdates, READS_AGAIN_MS } from './updates'

/** "3 updates · Show" of a list: what others did, and never what the page did and has read already. Made-up changes. */
describe('what a list counts as news', () => {
  let count = 0
  let list: ReturnType<typeof createUpdates>
  beforeEach(() => {
    vi.useFakeTimers({ now: Date.UTC(2031, 0, 1) })
    count = 0
    list = createUpdates((next) => (count = typeof next === 'function' ? next(count) : next), (run, ms) => void setTimeout(run, ms))
  })
  afterEach(() => vi.useRealTimers())
  const later = (ms: number) => vi.advanceTimersByTime(ms)

  it('counts what others did, at once; reading the list sets it back', () => {
    list.news({})
    list.news({}, 3)
    expect(count).toBe(4)
    list.set(0)
    expect(count).toBe(0)
  })

  it('its own act: the list was read again after the answer, so the hint is no news', () => {
    list.set(0)
    later(1_000)
    const ownSince = Date.now()
    later(200)
    list.set(0)
    later(600)
    list.news({ ownSince })
    later(60_000)
    expect(count).toBe(0)
  })

  it('the hint comes while the list is still read again: nothing is shown and taken back', () => {
    list.set(0)
    later(1_000)
    const ownSince = Date.now()
    list.news({ ownSince })
    later(700)
    expect(count).toBe(0)
    list.set(0)
    later(READS_AGAIN_MS)
    expect(count).toBe(0)
  })

  it('an act that did not make the list read again (an "Undo" at the foot) is counted, a moment later', () => {
    list.set(0)
    later(1_000)
    list.news({ ownSince: Date.now() })
    later(READS_AGAIN_MS - 1)
    expect(count).toBe(0)
    later(1)
    expect(count).toBe(1)
  })
})

describe('the lists', () => {
  /** Counts of changes that are never the page's own, or that the page tells from its own in another way. */
  const OTHERWISE = [
    'areas/people/efficiency/EfficiencyPage.tsx', // scans of the floor
    'areas/people/payroll/PayrollPage.tsx', // the page's own exports: by their time
    'areas/people/skills/SkillsPage.tsx', // the page's own changes: by their time
    'areas/planning/exceptions/ExceptionsPage.tsx', // a new exception found by the plan
    'areas/sales/orders/list/office-sheet/use-office-sheet.ts', // reads the one order again, and compares
  ]
  it('each counts through `news`, which knows the page’s own acts', () => {
    const src = new URL('../../', import.meta.url)
    const by = readdirSync(src, { recursive: true, encoding: 'utf8' }).filter(
      (file) => /\.tsx?$/.test(file) && !file.includes('.test.') && !file.endsWith('shell/live/use-updates.ts') && /\bset\w*Updates\(\((\w+)\) => \1 \+ 1\)/.test(readFileSync(new URL(file, src), 'utf8')),
    )
    const more = by.filter((file) => !['areas/plant/machines/dies/DiesSection.tsx', 'areas/warehouse/locations/list/LocationsPage.tsx', 'areas/warehouse/locations/record/LocationRecord.tsx'].includes(file))
    expect(more.sort(), 'use useUpdates() and news(change): shell/live/use-updates.ts').toEqual(OTHERWISE)
  })
})
