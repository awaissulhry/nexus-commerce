/** Products of a campaign: Amazon's word, what a press adds, what is said about the rest. Made-up names. */
import { describe, expect, it } from 'vitest'
import { addProducts, meant, productOf, refused, saidOf, typedLines, typedSays, variationName, type WireSaid } from './products'

const p = (id: string, more: object = {}) => productOf({ id, name: `Alfa ${id}`, sku: `SKU-${id}`, asin: `B0${id}`, ...more })
const wire = (status: WireSaid['status'], name?: string): WireSaid => ({ asin: '', status, reasons: name ? [{ name, message: null }] : [] })

describe('Amazon’s word', () => {
  it('no answer is never a yes', () => {
    expect(saidOf(p('1'), {})!.word).toBe('ask'); expect(saidOf(p('1'), {}, 'asking')).toBeNull(); expect(saidOf(p('1'), {}, 'failed')!.word).toBe('ask')
    expect(saidOf(p('1'), { B01: wire('UNKNOWN') })!.word).toBe('ask'); expect(saidOf(p('1', { asin: null }), {})!.words).toBe('Not checked: it has no ASIN in Nexus')
  })
  it('its reasons in plain words, unknown ones readable', () => {
    expect(saidOf(p('1'), { B01: wire('INELIGIBLE', 'NOT_IN_BUYBOX') })).toEqual({ word: 'no', words: 'Not the main offer now' }); expect(saidOf(p('1'), { B01: wire('ELIGIBLE_WITH_WARNING', 'SOME_NEW_THING') })).toEqual({ word: 'warn', words: 'some new thing' })
    expect(saidOf(p('1'), { B01: wire('ELIGIBLE') })!.word).toBe('yes')
  })
})
describe('adding', () => {
  const said = (x: { asin: string }) => saidOf(x, { B02: wire('INELIGIBLE', 'MISSING_IMAGE'), B03: wire('UNKNOWN') })
  it('leaves out what Amazon refuses and names it; what is there already is not added again; not checked goes in', () => {
    const a = addProducts([p('1')], [p('1'), p('2'), p('3')], said)
    expect(a.list.map((x) => x.id)).toEqual(['1', '3']); expect(a.says).toBe('1 of 3 added. Amazon refuses 1 now: Alfa 2.')
    expect(addProducts([], [p('3')], said).says).toBeNull(); expect(refused(null)).toBe(false)
  })
  it('a pasted line means a SKU or a number before a name', () => {
    const found = [p('1', { name: 'Has SKU-2 in its name' }), p('2')]
    expect(meant('sku-2', found)!.id).toBe('2'); expect(meant('b01', found)!.id).toBe('1'); expect(meant('alfa', found)!.id).toBe('2'); expect(meant('zzz', found)).toBeNull()
  })
  it('says what was not found and what was too much', () => {
    expect(typedLines('a, b\n a ;c')).toEqual(['a', 'b', 'c']); expect(typedSays(2, [], 0, 'Italy')).toBe('2 added. All found.')
    expect(typedSays(1, ['x', 'y'], 3, 'Italy')).toBe('1 added. Not found in Italy: x, y. 3 more were left out: 50 in one press.'); expect(typedSays(0, [], 0, 'Italy')).toBe('0 added.')
  })
  it('a variation is told by what its family does not say', () => {
    expect(variationName({ name: 'Alfa gloves, Black, M', sku: 'x' }, { name: 'Alfa gloves' })).toBe('Black, M'); expect(variationName({ name: 'Alfa gloves', sku: 'ALF-M' }, { name: 'Alfa gloves' })).toBe('ALF-M'); expect(variationName({ name: 'Other', sku: 'x' }, { name: 'Alfa' })).toBe('Other')
  })
})
