import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { clearText, readBound, readRange } from './typed-range'

describe('a range typed into a filter', () => {
  it('reads every step of a price as it is typed: a comma or a point at the end is not "no number"', () => {
    expect(['1', '12', '129', '129,', '129,9', '129,90'].map(readBound)).toEqual([1, 12, 129, 129, 129.9, 129.9])
    expect(['129.', '129.9', '129.90', '0,', '0,5'].map(readBound)).toEqual([129, 129.9, 129.9, 0, 0.5])
    expect(['', ' ', 'abc', ','].map(readBound)).toEqual([null, null, null, null])
  })
  it('a filter reads "1.200" as money is written, and says so', () => {
    expect([readBound('1.200'), readBound('1,200'), readBound('1.234,56')]).toEqual([1200, 1200, 1234.56])
    expect(['1.200', '1,200', '129,90', '1.200,5', '0.500'].map(clearText)).toEqual(['1200', '1200', '129,90', '1.200,5', '0.500'])
  })
  it('the wrong way round is the same range', () => {
    expect(readRange('200', '100')).toEqual({ min: 100, max: 200 })
    expect(readRange('200', '')).toEqual({ min: 200, max: null })
  })
  // Each of these wrote the number of every key straight back into the box: "129.90" became "1990".
  it.each(['app/products/next/ProductsNextClient.tsx', 'app/fulfillment/replenishment/_orders/OrdersClient.tsx'])('%s keeps what is typed', (file) => {
    const code = readFileSync(new URL(`../${file}`, import.meta.url), 'utf8')
    for (const at of code.matchAll(/kind: 'range',[^\n]*/g)) expect(at[0]).toMatch(/\.\.\.\w+Range\b/)
    expect(code).toMatch(/useTypedRange\(/)
  })
})
