import { describe, expect, it } from 'vitest'
import { leftOutCount, leftOutLines, retryButton, retryDone, retryKinds, retryTitle, type QueueRetryPlan } from './queueRetryModel'

const plan = (over: Partial<QueueRetryPlan> = {}): QueueRetryPlan => ({ count: 12, kinds: { stock: 8, price: 4, other: 0 }, leftOut: {}, more: false, askedAt: '2026-12-24T09:00:00Z', ...over })

describe('the question before failed changes go again', () => {
  it('says the exact number, on the title and on the button', () => {
    expect(retryTitle(plan())).toBe('Send 12 changes again?')
    expect(retryButton(plan())).toBe('Send 12 again')
    expect(retryTitle(plan({ count: 1 }))).toBe('Send 1 change again?')
    expect(retryTitle(plan({ count: 0 }))).toBe('Nothing to send again')
  })
  it('lists the kinds there are', () => {
    expect(retryKinds(plan())).toEqual([{ label: 'Stock', value: '8 changes' }, { label: 'Prices', value: '4 changes' }])
    expect(retryKinds(plan({ kinds: { stock: 0, price: 0, other: 1 } }))).toEqual([{ label: 'Other', value: '1 change' }])
  })
  it('says how many stay behind and why', () => {
    const p = plan({ leftOut: { old: 3, newer: 1, removal: 2 } })
    expect(leftOutCount(p)).toBe(6)
    expect(leftOutLines(p)).toEqual([
      '1 has a newer value. The newer one counts.',
      '3 are older than 7 days. To send one, press it in its own row.',
      '2 end or delete listings. To send one, press it in its own row.',
    ])
  })
  it('after the press', () => {
    expect(retryDone(plan({ leftOut: { old: 3 } }))).toBe('12 changes on their way again. 3 left out.')
    expect(retryDone(plan({ count: 0, leftOut: { newer: 1 } }))).toBe('Nothing was sent again. 1 left out.')
    expect(retryDone(plan({ count: 2000, more: true }))).toBe('2,000 changes on their way again. There are more: press it again for the next ones.')
  })
})
