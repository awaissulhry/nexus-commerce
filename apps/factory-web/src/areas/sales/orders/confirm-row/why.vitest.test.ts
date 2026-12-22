import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { OTHER_PRODUCT_WORDS } from '@nexus/factory-domain/sales/other-products/rules'
import { ApiError } from '../../../../lib/api/errors'
import { LOCALES } from '../../../../lib/i18n/locales'
import { CATALOGUE } from '../../../../lib/i18n/messages'
import { confirmWhyOf } from './why'

/** Session 2 PR 4 (list point 11): a refusal of a Confirm says what was not accepted, at its line, in our own words. */
const KIND = { 400: 'invalid', 403: 'forbidden', 409: 'conflict' } as const
const refusal = (status: 400 | 403 | 409, ...issues: [path: string, message: string][]) => new ApiError(KIND[status], status, 'x', issues[0]?.[1] ?? 'x', null, issues.map(([path, message]) => ({ path, message })))
const lines = [{ id: 'l-1', seq: 1, code: 'JKT-100' }, { id: 'l-2', seq: 2, code: null }]
const why = (error: unknown) => confirmWhyOf(error, { lines: ['l-2', 'l-1'], prices: ['l-1'], newProducts: ['l-2'] }, lines)
const at = (lineId: string | null, key: string, params?: Record<string, string>) => ({ lineId, why: { key: `cr.why.${key}`, ...(params ? { params } : {}) } })

describe('why a Confirm was refused', () => {
  it('a draft: what a line still lacks by its number, its colour, its size, a product nobody may use now', () => {
    expect(why(refusal(409, ['refusal/CONFIRM_HELD', 'x'], ['stillOpen/lines/2/COLOUR', 'x'], ['stillOpen/lines/1/PIECES', 'x'], ['stillOpen/lines/1/SIZING', 'x'], ['stillOpen/SHIP_TO', 'x']))).toEqual([at('l-2', 'colour'), at('l-1', 'pieces'), at(null, 'address')])
    expect(why(refusal(400, ['body/map/0/into/0/colourwayId', OTHER_PRODUCT_WORDS.NO_COLOUR.en]))).toEqual([at('l-2', 'colour')])
    expect(why(refusal(400, ['body/map/1/into/0/sizes', 'Size 54 is not offered for JKT-100 in this colourway.']))).toEqual([at('l-1', 'size', { size: '54', style: 'JKT-100' })])
    expect(why(refusal(409, ['check/STYLE_ARCHIVED', 'JKT-100 is archived: a person who manages the products restores it first.'], ['check/COLOURWAY_NOT_ACTIVE', 'Colourway BLK of TEE-9 is not active: a person who manages the products makes it active first.']))).toEqual([at('l-1', 'archived', { style: 'JKT-100' }), at(null, 'colourOff', { colour: 'BLK', style: 'TEE-9' })])
  })
  it('new lines: what the line lacks, a product that is not theirs (naming nobody), one answered meanwhile', () => {
    expect(why(refusal(400, ['body/asks/0/size', 'Lanyards: Say its size.'], ['body/asks/0/pieces', 'Lanyards: Say how many pieces.'], ['body/asks/1/colourwayId', `Tent: ${OTHER_PRODUCT_WORDS.NO_COLOUR.en}`]))).toEqual([at('l-2', 'sizeOne'), at('l-2', 'piecesOne'), at('l-1', 'colour')])
    expect(why(refusal(400, ['body/asks/0/styleId', OTHER_PRODUCT_WORDS.OTHER_CUSTOMER.en], ['body/asks/1/styleId', 'Tent: JKT-1 has no size yet: add one on its page.']))).toEqual([at('l-2', 'otherCustomer'), at('l-1', 'noSizeYet', { style: 'JKT-1' })])
    expect(why(refusal(409, ['body/asks/1/WITHDRAWN', 'Taken back.']))).toEqual([at('l-1', 'answered')])
  })
  it('a new product: its kind at the first line made with it; the right to make one; no price, number or name of our own invented', () => {
    expect(why(refusal(400, ['body/newProducts/0/productTypeId', OTHER_PRODUCT_WORDS.KIND_NOT_FOUND.en]))).toEqual([at('l-2', 'kind')])
    expect(why(refusal(403, ['', OTHER_PRODUCT_WORDS.NO_RIGHT.en]))).toEqual([at(null, 'noRight')])
    expect(why(refusal(403, ['', 'No.']))).toEqual([])
    expect(why(refusal(400, ['body/lines/0/unitPrice', 'A price.']))).toEqual([at('l-1', 'price')])
  })
  it('the server’s own words for the rest, each once, at their line; the order’s version is no reason; none for a lost connection', () => {
    expect(why(refusal(400, ['check/NEW_CODE', 'Something new.'], ['check/STYLE_ARCHIVED', 'Other words.'], ['check/NEW_CODE', 'Something new.'], ['request/lines/2', 'Map it.']))).toEqual([{ lineId: null, why: { words: 'Something new.' } }, { lineId: null, why: { words: 'Other words.' } }, { lineId: 'l-2', why: { words: 'Map it.' } }])
    expect(why(refusal(409, ['version', 'The current version is 4.']))).toEqual([])
    expect(why(new Error('x'))).toEqual([])
  })
  it('every reason it knows has its words in both languages, and no word is left that nobody says', () => {
    const source = readFileSync(new URL('./why.ts', import.meta.url), 'utf8')
    const maps = [...source.matchAll(/WHY_OF_(?:KIND|FIELD)[^=]*= Object\.freeze\((\{[^}]*\})\)/g)].map((found) => found[1]!).join()
    const known = new Set([...source.matchAll(/key: '(\w+)'|said\('(\w+)'|'cr\.why\.(\w+)'/g), ...maps.matchAll(/: '(\w+)'/g)].map((found) => found[1] ?? found[2] ?? found[3]))
    for (const locale of LOCALES) expect(Object.keys(CATALOGUE[locale]['order-record-flow'] ?? {}).filter((key) => key.startsWith('cr.why.')).map((key) => key.slice(7)).sort(), locale).toEqual([...known].sort())
  })
})
