import { describe, expect, it } from 'vitest'
import { commitRouteOf, pickedProductOf, pickedStyleOf, productPickOf, STYLE_PICK } from './map'
import { readLine, readRow } from './fixtures'

/**
 * owr-s1-f4a (F4 row 10; prototype sheet.js:97, :118 + core.js:696 sheetSetLine): on the office sheet a text order's line picks its
 * product from a list — "As in the message — pick the product" + the customer's products — and the pick is the custom line's own change
 * (`styleId`, a Sent line too). A catalogue line, an order, a line the office may not type in: no list.
 */

const sent = readRow({ kind: 'REQUEST', id: 'req-1', version: 7, number: 'RQ-0042', life: 'SENT', may: { confirm: true, deleteDraft: false, editLines: 'DRAFT' }, lines: [] })
const text = readLine(1, { kind: 'DESCRIBED', product: null, text: 'Team jackets, black, with our logo', material: null })
const STYLES = [
  { id: 'style-a', code: 'JKT-01', name: 'Race jacket' },
  { id: 'style-b', code: 'JKT-02', name: '  ' },
]
const PLACEHOLDER = 'As in the message — pick the product'

describe('owr-s1-f4a: the product cell of a text order\'s line', () => {
  it('a picked product is the line\'s own change with its style (a Sent request: the office types as on a draft)', () => {
    expect(commitRouteOf(sent, text, 'what', `${STYLE_PICK}style-a`)).toEqual({ kind: 'customLine', requestId: 'req-1', lineId: 'line-1', body: { styleId: 'style-a' } })
    // Typed words still write the words (a door whose list is not read yet types as before).
    expect(commitRouteOf(sent, text, 'what', 'Team jackets, red')).toEqual({ kind: 'customLine', requestId: 'req-1', lineId: 'line-1', body: { description: 'Team jackets, red' } })
    // A catalogue line's product is not changed in the sheet.
    expect(commitRouteOf(sent, readLine(2), 'what', `${STYLE_PICK}style-a`)).toEqual({ kind: 'refused', why: 'catalogueProduct' })
  })

  it('pickedStyleOf: only `style:<id>` picks; words and an empty pick do not', () => {
    expect(pickedStyleOf('style:abc')).toBe('abc')
    expect(pickedStyleOf('style:')).toBeNull()
    expect(pickedStyleOf('Team jackets')).toBeNull()
    expect(pickedStyleOf('')).toBeNull()
  })

  it('the list: the customer\'s products (code · name; a blank name: the code), with the line-as-written placeholder', () => {
    expect(productPickOf(sent, text, STYLES, PLACEHOLDER)).toEqual({
      options: [
        { value: 'style:style-a', label: 'JKT-01 · Race jacket' },
        { value: 'style:style-b', label: 'JKT-02' },
      ],
      placeholder: PLACEHOLDER,
    })
    // A line given its product before still picks (another product).
    expect(productPickOf(sent, { ...text, product: { styleId: 'style-a', code: 'JKT-01', name: 'Race jacket' } }, STYLES, PLACEHOLDER)?.options).toHaveLength(2)
  })

  it('no list: a catalogue line, an order, a request the office may not type in, or the products not read yet', () => {
    expect(productPickOf(sent, readLine(2), STYLES, PLACEHOLDER)).toBeNull()
    expect(productPickOf(readRow(), text, STYLES, PLACEHOLDER)).toBeNull()
    expect(productPickOf({ ...sent, may: { ...sent.may, editLines: null } }, text, STYLES, PLACEHOLDER)).toBeNull()
    expect(productPickOf(sent, text, null, PLACEHOLDER)).toBeNull()
    expect(productPickOf(null, text, STYLES, PLACEHOLDER)).toBeNull()
  })

  it('after the save the line names the product the saved request names', () => {
    const record = { request: { customLines: [{ id: 'line-1', style: { id: 'style-a', code: 'JKT-01', name: 'Race jacket' } }, { id: 'line-9', style: null }] } }
    expect(pickedProductOf(record, 'line-1')).toEqual({ styleId: 'style-a', code: 'JKT-01', name: 'Race jacket' })
    expect(pickedProductOf(record, 'line-9')).toBeNull()
    expect(pickedProductOf({ request: {} }, 'line-1')).toBeNull()
  })
})
