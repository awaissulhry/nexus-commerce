import { describe, expect, it } from 'vitest'
import { modernAddress, ruleShowOf, showOf, sourceShowOf, sourceTabOf, termTabOf, viewOf } from './address'

describe('the address of Keyword harvest', () => {
  it('an address of the page before opens the same thing in the words of now', () => {
    expect(modernAddress('view=terms&list=skipped&market=IT')).toBe('market=IT&show=skipped')
    expect(modernAddress('term=IT%7Cp%7Cx&tab=results')).toBe('term=IT%7Cp%7Cx&tab=help')
    expect(modernAddress('view=rules&show=harvested&rq=winter')).toBe('view=rules&show=did&q=winter')
    expect(modernAddress('view=rules&show=asks')).toBe('view=rules&asks=1')
    expect(modernAddress('view=rules&archived=1')).toBe('view=rules&show=arch')
    expect(modernAddress('view=sources&show=converting&sq=auto')).toBe('view=sources&show=sold&q=auto')
  })
  it('an address of now stays as it is', () => {
    for (const a of ['', 'show=waiting&market=IT', 'view=rules&show=held&rule=r1&tab=waiting', 'view=sources&show=off&source=g1', 'view=rules&show=ASK']) expect(modernAddress(a)).toBeNull()
  })
  it('a word it does not know opens the first list', () => {
    expect([showOf('nonsense'), ruleShowOf('nonsense'), sourceShowOf('nonsense'), termTabOf('x'), viewOf('x')]).toEqual(['todo', '', '', 'overview', 'searches'])
    expect([showOf(null), ruleShowOf(null), sourceShowOf(null), termTabOf(null), sourceTabOf(null)]).toEqual(['todo', '', '', 'overview', 'searches'])
    expect([ruleShowOf('ask'), ruleShowOf('held'), sourceShowOf('norule')]).toEqual(['ASK', 'held', 'without'])
  })
})
