import { describe, expect, it } from 'vitest'
import { changesOf, ebayNote, kindWords, namePath, nameState, nameWords, saveBody, saveStop, savedWords, valuesOf, type NamedPreset, type SavePlan } from './saveModel'

const plan: SavePlan = {
  product: { id: 'p', name: 'Boots', sku: 'B' }, place: { key: 'AMAZON:DE', name: 'Amazon Germany', account: 'Shop' }, listing: 'DRAFT', left: [], token: 't',
  defaults: { variations: { commonTheme: 'SIZE/COLOR' }, skuStrategy: { parentSku: 'shared', childSku: 'per-marketplace' } }, examples: { parentSku: { of: 'B', here: 'B' }, childSku: { of: 'B-M', here: 'B-M-DE' } },
  places: [{ key: 'AMAZON:IT', name: 'Amazon Italy' }, { key: 'AMAZON:DE', name: 'Amazon Germany' }, { key: 'EBAY:IT', name: 'eBay Italy' }],
}
const old: NamedPreset = { id: 'o', name: 'Boots', builtIn: false, updatedAt: 'u', channels: [{ platform: 'AMAZON', marketplace: 'DE' }, { platform: 'AMAZON', marketplace: 'FR' }], defaults: { variations: { commonTheme: 'COLOR_SIZE' }, skuStrategy: { parentSku: 'shared', fbaFbm: 'suffixed' } } }

describe('Save as preset', () => {
  it('🔴 each value reads in words, with the SKU of this listing beside it', () => {
    expect(valuesOf(plan.defaults, plan.examples).map((l) => [l.what, l.value, l.small])).toEqual([
      ['The kind of variants', 'Size, then colour', 'SIZE/COLOR'], ['SKU of the product', 'The same as the product', 'B'], ['SKU of a size', 'The product’s, with the market behind it', 'B-M is B-M-DE here'],
    ])
    expect(['SIZE_NAME/COLOR_NAME', 'SIZE_COLOR', 'SIZE', 'ITEM_PACKAGE_QUANTITY', 'TEAM_NAME/SIZE', 'STYLE_NAME'].map(kindWords)).toEqual(['Size, then colour', 'Size, then colour', 'Size', 'Item package quantity', 'Team, then size', 'Style'])
  })
  it('🔴 replacing one shows old → new, also what goes out of it', () => {
    expect(changesOf(old, plan, ['EBAY:IT', 'AMAZON:DE'])).toEqual([
      { key: 'places', what: 'Counts for', was: 'Amazon Germany, Amazon FR', value: 'Amazon Germany, eBay Italy' },
      { key: 'kind', what: 'The kind of variants', was: 'Colour, then size', value: 'Size, then colour' },
      { key: 'fbaFbm', what: 'SKU for FBA and FBM', was: 'With an ending for each', value: null },
      { key: 'childSku', what: 'SKU of a size', was: null, value: 'The product’s, with the market behind it' },
    ])
    expect(changesOf({ ...old, channels: [{ platform: 'AMAZON', marketplace: 'DE' }], defaults: plan.defaults }, plan, ['AMAZON:DE'])).toEqual([])
  })
  it('🔴 a name that is taken holds the button until a person replaces it or takes another one', () => {
    const at = ['AMAZON:DE'], taken = nameState([old]), stop = (state: Parameters<typeof saveStop>[2], replace = false, name = 'Boots', places = at) => saveStop(plan, name, state, replace, places)
    expect([stop({ kind: 'empty' }, false, '  '), stop({ kind: 'free' }, false, 'Boots', []), stop({ kind: 'asking' }), stop({ kind: 'free' }), stop({ kind: 'unknown' })]).toEqual(['Give the preset a name.', 'Tick at least one place.', 'Nexus looks if this name is free…', null, null])
    expect([stop(taken), stop(taken, true), stop(nameState([{ ...old, builtIn: true }]), true), stop(nameState([old, { ...old, id: 'o2' }]), true)]).toEqual(['Take another name, or tick “Replace it”.', null, 'Take another name.', 'Take another name.'])
    expect(nameWords(nameState([old, { ...old, id: 'o2' }]))).toBe('2 presets have this name. Take another one.')
    expect([saveStop(null, 'x', { kind: 'free' }, false, at), saveStop({ ...plan, defaults: {} }, 'x', { kind: 'free' }, false, at)]).toEqual(['One moment…', 'There is nothing here that a preset can hold.'])
  })
  it('🔴 sends the name, the places in the order of the page, and the old preset only when it is replaced', () => {
    const target = { productId: 'p', channel: 'AMAZON', market: 'DE', accountId: 'a', place: 'Amazon DE' }, ask = { productId: 'p', channel: 'AMAZON', market: 'DE', accountId: 'a', token: 't', name: 'My boots', places: ['AMAZON:DE', 'EBAY:IT'] }
    expect(saveBody(target, plan, ' My  boots ', nameState([old]), true, ['EBAY:IT', 'AMAZON:DE'])).toEqual({ ...ask, replace: { id: 'o', updatedAt: 'u' } })
    expect(saveBody(target, plan, 'My boots', nameState([old]), false, ['EBAY:IT', 'AMAZON:DE'])).toEqual({ ...ask, replace: null })
    expect(namePath(' My & boots ')).toBe('/wizard-templates?name=My+%26+boots&limit=10')
  })
  it('says what eBay does with SKUs, and what was saved', () => {
    expect([ebayNote(plan, ['AMAZON:DE', 'EBAY:IT']), ebayNote(plan, ['AMAZON:DE']), ebayNote({ ...plan, defaults: { skuStrategy: { parentSku: 'shared' } } }, ['EBAY:IT'])]).toEqual(['On eBay a preset leaves the SKUs as they are.', null, null])
    expect([savedWords('A', false), savedWords('A', true)]).toEqual(['“A” is saved as a preset. No listing changed.', 'The preset “A” is replaced. No listing changed.'])
  })
})
