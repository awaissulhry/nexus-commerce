import { describe, expect, it } from 'vitest'
import type { DraftToKeep } from './api'
import { keptLate, leftNow, letGo, lostLate } from './leftDrafts'

const draft = (over: Partial<DraftToKeep> = {}): DraftToKeep => ({ maker: 'single', title: 'Winter', market: 'IT', step: 'Words', body: { a: 1 }, ...over })
const titles = () => leftNow().lost.map((x) => x.draft.title)

describe('drafts that were left while they were being kept', () => {
  it('🔴 one that was not kept stays, and the newest of the same draft stands for the ones before', () => {
    lostLate(draft({ id: 'd1', title: 'Winter' })); lostLate(draft({ id: 'd1', title: 'Winter coats' })); lostLate(draft({ id: 'd2', title: 'Hats' }))
    expect(titles()).toEqual(['Winter coats', 'Hats'])
  })
  it('two that never had a number are two drafts; each can be let go alone', () => {
    lostLate(draft({ title: 'One' })); lostLate(draft({ title: 'Two' }))
    expect(titles()).toEqual(['Winter coats', 'Hats', 'One', 'Two'])
    for (const x of leftNow().lost) if (x.draft.title !== 'Two') letGo(x.key)
    expect(titles()).toEqual(['Two'])
  })
  it('one that was kept late makes the list read again', () => { const was = leftNow().kept; keptLate(); expect(leftNow().kept).toBe(was + 1) })
})
