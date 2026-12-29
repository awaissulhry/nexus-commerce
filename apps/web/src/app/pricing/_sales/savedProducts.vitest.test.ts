import { describe, expect, it } from 'vitest'
import type { PriceRow } from '../_lib/answers'
import { waitWords } from '../_prices/usePriceRows'
import { lostWords, savedProducts, savedSkus } from './savedProducts'

const row = (key: string, familyId: string, sizes: string[]) => ({ key, familyId, name: key, colour: null, sku: key.toUpperCase(), photo: null, type: null, brand: null, sold: 0, sizes: sizes.map((size) => ({ productId: `${key}-${size}`, sku: `${key.toUpperCase()} ${size}`, size, cells: {} })) }) as unknown as PriceRow
const rows = [row('boots', 'boots-family', ['42', '43']), row('jacket~black', 'jacket', ['M']), row('jacket~white', 'jacket', ['M', 'L'])]
const ids = (saved: ReturnType<typeof savedProducts>) => [saved.products.map((p) => p.id), saved.lost]

describe('saved products in the list of Prices', () => {
  it('🔴 what the list does not hold is never dropped: it is lost, and it is named', () => {
    // The first 500 rows are there, the product of the rule stands behind them: nothing is found, and nothing may be "all products".
    expect(ids(savedProducts(['gone', 'boots', 'gone', 'gone-too'], rows))).toEqual([['boots'], ['gone', 'gone-too']])
    expect(ids(savedProducts(['boots'], []))).toEqual([[], ['boots']])
    expect([lostWords(1), lostWords(2)]).toEqual(['1 product is not in this list any more', '2 products are not in this list any more'])
  })
  it('🔴 a window waits until the list is whole, and says why', () => {
    const data = {} as never, none = { data: null, error: null, noRight: false }
    expect([waitWords(none, true, false), waitWords({ ...none, error: 'No answer.' }, true, false)]).toEqual(['The products are read…', 'The products could not be read: No answer.'])
    expect([waitWords({ ...none, data }, false, false), waitWords({ ...none, data }, false, true), waitWords({ ...none, data }, true, false)]).toEqual(['The products are read…', expect.stringContaining('tries again'), null])
  })
  it('finds a colour, a product with all its colours, and sizes', () => {
    expect(ids(savedProducts(['jacket'], rows)), 'the id of the family: every colour').toEqual([['jacket~black', 'jacket~white'], []])
    expect(ids(savedProducts(['jacket~white-L'], rows))).toEqual([['jacket~white-L'], []])
    expect(ids(savedProducts(['boots-42', 'boots-43'], rows)), 'a sale: all sizes are the product').toEqual([['boots'], []])
    expect(ids(savedProducts(['boots-42', 'boots-43'], rows, false)), 'a rule: a size that comes later is not in it').toEqual([['boots-42', 'boots-43'], []])
  })
  it('🔴 "Buy more" keeps SKUs letter for letter, also one with a space in it', () => {
    expect(ids(savedSkus(['BOOTS 42', 'JACKET~BLACK M', 'EBAY-OWN', 'JACKET~WHITE'], rows))).toEqual([['boots-42', 'jacket~black'], ['EBAY-OWN', 'JACKET~WHITE']])
  })
})
