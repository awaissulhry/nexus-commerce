import { expect, it } from 'vitest'
import { withoutTimes } from './without-times.js'

it('a moment goes, whatever number it holds; an amount stays, also right beside one', () => {
  expect(withoutTimes('{"lastAt":"2026-12-28T18:27:13.713Z","at":"2026-12-28T10:00:17.512+01:00"}')).toBe('{"lastAt":"(time)","at":"(time)"}')
  expect(withoutTimes('2026-12-28T18:27:13.713Z,713,7.5,2026-12-28')).toBe('(time),713,7.5,2026-12-28')
})
