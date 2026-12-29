import { describe, expect, it } from 'vitest'
import { picksOf } from './columnsBefore'

describe('columns a person chose in the table before', () => {
  it('only what differs from how that table started is a choice', () => {
    expect([...picksOf(['spend'], ['spend', 'match'], ['word', 'spend', 'match', 'acos'])]).toEqual([['match', false]])
    expect([...picksOf(['spend', 'match', 'acos'], ['spend', 'match'], ['word', 'spend', 'match', 'acos'])]).toEqual([['acos', true]])
    expect(picksOf(null, ['spend'], ['spend']).size).toBe(0)
  })
})
