import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { inSight, rollFor, waitsForAnswer } from './in-sight'

const room = { top: 100, bottom: 500 }

describe('the words of a refusal in a window', () => {
  it('that are seen whole do not move the window', () => {
    expect(inSight({ top: 100, bottom: 160 }, room)).toBe(true)
    expect(rollFor({ top: 440, bottom: 500 }, room)).toBe(0)
  })

  it('come up from below, and down from above, the shortest way', () => {
    expect(rollFor({ top: 480, bottom: 560 }, room)).toBe(60)
    expect(rollFor({ top: 900, bottom: 960 }, room)).toBe(460)
    expect(rollFor({ top: -300, bottom: -240 }, room)).toBe(-400)
    expect(rollFor({ top: 60, bottom: 130 }, room)).toBe(-40)
  })

  it('that are higher than the window show their beginning', () => {
    expect(rollFor({ top: 300, bottom: 900 }, room)).toBe(200)
    expect(rollFor({ top: 100, bottom: 900 }, room)).toBe(0)
  })

  it('come after a press only: while somebody types nothing moves', () => {
    expect([null, 'typed', 'pressed'].map((did) => waitsForAnswer(did as never))).toEqual([false, false, true])
  })

  it('for every page: the root layout holds the one part', () => {
    expect(readFileSync(new URL('../../app/layout.tsx', import.meta.url), 'utf8').match(/<RefusalInSight \/>/g)).toHaveLength(1)
  })
})
