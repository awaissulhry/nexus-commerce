import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { typedAmount, typedCents } from './typed-money'

describe('money a person types', () => {
  it('reads a decimal comma as a decimal point, never as nothing', () => {
    expect(typedCents('25,90')).toBe(2590)
    expect(typedCents('25.90')).toBe(2590)
    expect(typedCents('€ 1.250,50')).toBe(125050)
    expect(typedCents('0,1')).toBe(10)
  })
  it('tells an empty field from one that is no amount', () => {
    expect(typedAmount('  ')).toBeNull()
    for (const text of ['abc', '-5', '12,', '1.050', '1,2,3']) expect(typedAmount(text)).toBeUndefined()
  })
  // A browser's number field gives "2590" for a typed "25,90" (Chromium, en-GB, en-US and it-IT).
  it.each([
    'app/fulfillment/returns/ReturnsWorkspace.tsx',
    'app/fulfillment/suppliers/development/[id]/ProjectDetailClient.tsx',
    'app/listings/ebay/markdowns/EbayMarkdownsClient.tsx',
  ])('%s has no number field with cents', (file) => {
    expect(readFileSync(new URL(`../${file}`, import.meta.url), 'utf8')).not.toMatch(/type="number"[^>]*0\.01/)
  })
})
