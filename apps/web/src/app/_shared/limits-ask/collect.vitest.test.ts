import { expect, it, vi } from 'vitest'
import { asksInWords, collectAsks } from './collect'

const one = '£40.00 is under your floor of €50.00, that is £42.10 today. Write it all the same?', two = '£41.00 is under your floor of €50.00, that is £42.10 today. Write it all the same?'

it('asks once for all the prices of one press; one that comes later is asked after the answer', async () => {
  vi.useFakeTimers()
  const open: Array<(yes: boolean) => void> = [], shown: string[][] = []
  const ask = collectAsks((asks) => { shown.push(asks); return new Promise((r) => open.push(r)) })
  const first = [ask(one), ask(two)]
  await vi.advanceTimersByTimeAsync(100)
  const late = ask(one)
  await vi.advanceTimersByTimeAsync(100)
  expect(shown).toEqual([[one, two]])
  open[0](true)
  expect(await Promise.all(first)).toEqual([true, true])
  expect(shown).toEqual([[one, two], [one]])
  open[1](false)
  expect(await late).toBe(false)
  // And again from the start.
  const again = ask(two)
  await vi.advanceTimersByTimeAsync(100)
  open[2](true)
  expect(await again).toBe(true)
  vi.useRealTimers()
})
it('a window that breaks is a no: the old price stays', async () => {
  expect(await collectAsks(() => Promise.reject(new Error('x')), 0)(one)).toBe(false)
})
it('says one price with its own question, and counts many', () => {
  expect(asksInWords([one])).toEqual({ title: 'Write it all the same?', lines: ['£40.00 is under your floor of €50.00, that is £42.10 today.'], more: 0, yes: 'Write it' })
  expect(asksInWords([one, one, two])).toMatchObject({ title: 'Write these 3 prices all the same?', more: 0, yes: 'Write 3 prices' })
  expect(asksInWords(Array.from({ length: 9 }, (_, i) => `£${i}. Write it all the same?`))).toMatchObject({ more: 4 })
})
