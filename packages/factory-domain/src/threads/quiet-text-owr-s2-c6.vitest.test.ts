import { describe, expect, it } from 'vitest'
import { QUIET_TEXT_MAX, quietArgsFit, quietText } from './quiet-lines'

/** owr-s2-c6 (S2's writers of S1's args): a text value of a quiet line — one line, trimmed, at most 100 characters with "…". */
describe('quietText', () => {
  it('keeps a short value as it is (trimmed, one line)', () => {
    expect(quietText('  Sizes-2027.xlsx ')).toBe('Sizes-2027.xlsx')
    expect(quietText('The logo\nis cut off\t on the left')).toBe('The logo is cut off on the left')
  })

  it('cuts a long value to 100 characters, the last one "…", and the args then fit', () => {
    const long = `${'a'.repeat(60)} ${'b'.repeat(60)}`
    const cut = quietText(long)
    expect(cut).toHaveLength(QUIET_TEXT_MAX)
    expect(cut.endsWith('…')).toBe(true)
    expect(cut.startsWith('a'.repeat(60))).toBe(true)
    expect(quietArgsFit({ what: cut, why: quietText('x'.repeat(500)) })).toBe(true)
    expect(quietText('y'.repeat(100))).toBe('y'.repeat(100))
  })
})
