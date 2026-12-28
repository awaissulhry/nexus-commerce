/**
 * "What to fix": the readiness entries of every place, one line per cause in plain words, with the way to the row.
 */
import { describe, expect, it } from 'vitest'

import type { ReadinessMatrixEntry } from '../types'
import { fieldWords, groupProblems, isNotListed, placeWords, problemsSummary } from './problems'

type Missing = ReadinessMatrixEntry['missing'][number]
const miss = (productId: string, field: string, reason: string, more: Partial<Missing> = {}): Missing => ({ productId, field, label: field, reason, ...more })
const entry = (channel: string | null, market: string | null, language: string, missing: Missing[], more: Partial<ReadinessMatrixEntry> = {}): ReadinessMatrixEntry => ({
  coordinateKey: JSON.stringify([channel, market]), channel, market, accountId: channel ? 'acc' : null, aliasId: null, language,
  label: channel ? `${channel === 'EBAY' ? 'eBay' : 'Amazon'} · ${market}` : 'Shared product', pct: 90, state: 'blocked', missing, computedAt: null, ...more,
})

describe('groupProblems', () => {
  it('one cause in three places is ONE line, with each place and its products', () => {
    const problems = groupProblems([
      entry('AMAZON', 'IT', 'it', [miss('a', 'brand', 'Brand is required by Amazon · IT', { label: 'Brand', requiredEmpty: true, blocks: true }), miss('b', 'brand', 'Brand is required by Amazon · IT', { label: 'Brand', requiredEmpty: true, blocks: true })]),
      entry('AMAZON', 'DE', 'de', [miss('a', 'brand', 'Brand is required by Amazon · DE', { label: 'Brand', requiredEmpty: true, blocks: true })]),
      entry('EBAY', 'IT', 'it', [miss('a', 'brand', 'Brand is required by eBay · IT', { label: 'Brand', requiredEmpty: true, blocks: true })]),
    ], 'root')
    expect(problems).toHaveLength(1)
    expect(problems[0]).toMatchObject({ title: 'Brand is empty', blocks: true, products: 2, fix: 'sheet', fields: [] })
    expect(problems[0].places.map(p => [p.label, p.products])).toEqual([['Amazon · IT', 2], ['Amazon · DE', 1], ['eBay · IT', 1]])
  })

  it('the way in is the exact row and field of that place, in its language and account', () => {
    const [p] = groupProblems([entry('AMAZON', 'DE', 'de', [miss('child', 'size', 'Size is required by Amazon · DE', { label: 'Size', requiredEmpty: true })])], 'root')
    expect(p.places[0].href).toBe('/products/root/edit/studio?scope=AMAZON&market=DE&account=acc&locale=de&rec=primary%3Achild&cell=size')
    const [shared] = groupProblems([entry(null, null, 'it', [miss('child', 'brand', 'Required and empty', { label: 'Brand', requiredEmpty: true })])], 'root')
    expect(shared.places[0].href).toBe('/products/root/edit/studio?locale=it&rec=child&cell=brand')
  })

  it('missing texts are ONE line: every field and every language of it, each language with its own way in', () => {
    const problems = groupProblems([entry(null, null, 'nl', [
      miss('a', 'name', 'Title is required by Master — nl content is missing; showing it fallback.', { label: 'Title', kind: 'language-fallback', requiredEmpty: true }),
      miss('a', 'bulletPoints', 'nl content is missing; showing it fallback.', { label: 'bulletPoints', kind: 'language-fallback' }),
    ])], 'root')
    expect(problems).toHaveLength(1)
    expect(problems[0]).toMatchObject({ title: 'No Dutch text yet', fields: ['Bullet points', 'Title'], blocks: false })

    const fallback = (language: string) => entry(null, null, language, [miss('a', 'name', `${language} content is missing; showing it fallback.`, { kind: 'language-fallback' })])
    const [many] = groupProblems([fallback('nl'), fallback('pl')], 'root')
    expect(many.title).toBe('Texts are missing in 2 languages')
    expect(many.places.map(p => p.label)).toEqual(['Shared product · Dutch', 'Shared product · Polish'])
  })

  it('what Amazon keeps on a live listing is a fact, last, with nothing to repair', () => {
    const problems = groupProblems([entry('AMAZON', 'IT', 'it', [
      miss('a', 'brand', 'brand cannot be edited on an existing Amazon listing. You can save a draft here, but cannot publish this change.', { label: 'Brand' }),
      miss('a', 'name', '"Title" is 315 characters — exceeds the 200-character limit', { label: 'Title', rule: 'length', blocks: true } as Partial<Missing>),
    ])], 'root')
    expect(problems.map(p => [p.title, p.fix])).toEqual([['Title is too long', 'sheet'], ['Amazon keeps some fields of a live listing', 'none']])
  })

  it('a variation problem leads to Variants, not to the sheet', () => {
    const [p] = groupProblems([entry('AMAZON', 'DE', 'de', [miss('a', 'variation_theme', "No variation theme on Amazon · DE — the family's axes match none of this product type's themes.", { kind: 'theme-unset' })])], 'root')
    expect(p.fix).toBe('variants')
    expect(p.places[0].href).toContain('tab=variants')
  })

  it('a title that is too long in three places, each with its own length, is one line with the limits', () => {
    const long = (n: number, max: number) => miss('a', 'name', `"Title" is ${n} characters — exceeds the ${max}-character limit`, { label: 'Title', blocks: true, rule: 'length' } as Partial<Missing>)
    const problems = groupProblems([entry('AMAZON', 'IT', 'it', [long(291, 200)]), entry('AMAZON', 'DE', 'de', [long(315, 200)]), entry('EBAY', 'DE', 'de', [long(315, 80)])], 'root')
    expect(problems).toHaveLength(1)
    expect(problems[0]).toMatchObject({ title: 'Title is too long', text: 'The most is 200 characters on Amazon and 80 on eBay.' })
    expect(problems[0].places).toHaveLength(3)
  })

  it('"category is required" and "no category is chosen" are one fault', () => {
    const problems = groupProblems([entry('EBAY', 'DE', 'de', [
      miss('a', 'categoryId', 'Category is required by eBay · DE', { label: 'Category', requiredEmpty: true }),
      miss('a', 'categoryId', 'No eBay category is chosen for eBay · DE. Choose one in Categories.', { kind: 'category-unset' }),
    ])], 'root')
    expect(problems.map(p => p.title)).toEqual(['No category is chosen'])
  })

  it('axes without a field are one line with their names', () => {
    const [p] = groupProblems([entry('EBAY', 'DE', 'de', [miss('a', 'variation_theme', 'Color on eBay · DE binds to no attribute of this product type.', { kind: 'attribute-unbound' })]),
      entry('ETSY', 'GLOBAL', 'en', [miss('a', 'variation_theme', 'Size: choose an Etsy variation property for it in Variations.', { kind: 'attribute-unbound' })])], 'root')
    expect(p).toMatchObject({ title: 'Color and Size have no field on the channel yet', fix: 'variants', fields: [] })
  })

  it('many empty fields are one line with their names, not thirty lines', () => {
    const empty = (n: number) => entry('AMAZON', 'IT', 'it', Array.from({ length: n }, (_, i) => miss('a', `f${i}`, 'x is required by Amazon · IT', { label: `Field ${i}`, requiredEmpty: true })))
    expect(groupProblems([empty(5)], 'root')).toHaveLength(5)
    const [one, ...rest] = groupProblems([empty(6)], 'root')
    expect(rest).toEqual([])
    expect(one).toMatchObject({ title: '6 fields are empty' })
    expect(one.fields).toHaveLength(6)
  })

  it('an empty field of the shared product is one way in, not one per language', () => {
    const brand = (language: string) => entry(null, null, language, [miss('a', 'brand', 'Required and empty', { label: 'Brand', requiredEmpty: true })])
    const [p] = groupProblems([brand('it'), brand('de'), brand('fr')], 'root')
    expect(p.places.map(x => x.label)).toEqual(['Shared product'])
    expect(p.places[0].href).toContain('locale=it')
  })

  it('what is about the place on the screen comes first', () => {
    const entries = [entry('AMAZON', 'DE', 'de', [miss('a', 'x', 'X is required by Amazon · DE', { label: 'X', requiredEmpty: true }), miss('b', 'x', 'X is required by Amazon · DE', { label: 'X', requiredEmpty: true })]),
      entry('AMAZON', 'IT', 'it', [miss('a', 'y', 'Y is required by Amazon · IT', { label: 'Y', requiredEmpty: true })])]
    expect(groupProblems(entries, 'root').map(p => p.title)).toEqual(['X is empty', 'Y is empty'])
    expect(groupProblems(entries, 'root', e => e.market === 'IT').map(p => p.title)).toEqual(['Y is empty', 'X is empty'])
  })

  it('a place where nothing is listed has no problem', () => {
    const none = entry('EBAY', 'DE', 'de', [miss('a', 'brand', 'Brand is required by eBay · DE')], { state: 'absent' })
    expect(isNotListed(none)).toBe(true)
    expect(groupProblems([none], 'root')).toEqual([])
  })
})

describe('the words', () => {
  it('no code is shown', () => {
    expect(fieldWords('externally_assigned_product_identifier')).toBe('Externally assigned product identifier')
    expect(fieldWords('bulletPoints')).toBe('Bullet points')
    expect(fieldWords('Bullet point')).toBe('Bullet point')
    expect(placeWords({ label: 'Shopify · GLOBAL', channel: 'SHOPIFY' })).toBe('Shopify')
    expect(placeWords({ label: 'Shared product', channel: null })).toBe('Shared product')
  })
  it('one line says how bad it is', () => {
    const stop = { blocks: true } as never, look = { blocks: false } as never
    expect(problemsSummary([])).toBe('Nothing needs your attention: every place where this product is listed is ready.')
    expect(problemsSummary([stop])).toBe('1 problem stops a publish.')
    expect(problemsSummary([stop, stop, look])).toBe('2 problems stop a publish · 1 more to look at')
    expect(problemsSummary([look])).toBe('Nothing stops a publish · 1 to look at')
  })
})
