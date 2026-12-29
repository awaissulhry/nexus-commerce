import { expect, it } from 'vitest'
import { markedAt } from './marked'

it('what was repaired or is quiet is told of the chosen shop only', () => {
  const list = [{ trouble: 'too_expensive' as const }, { trouble: 'ebay_ended' as const }, { trouble: 'changed_there' as const }, { trouble: 'not_compared' as const }], at = (amazon: boolean, ebay: boolean) => markedAt(list, { amazon, ebay }).map((x) => x.trouble)
  expect([at(false, true), at(true, false), at(true, true).length, at(false, false).length]).toEqual([['ebay_ended', 'changed_there'], ['too_expensive', 'not_compared'], 4, 4])
})
