/** Settings › Catalog set-up › Families in their new build (25 December 2026). */
import { describe, expect, it } from 'vitest'
import { addable, channelChoices, createBody, deletionWords, familiesShown, needWords, newFamily, possibleAbove, treeOf, whyHeld, type FamilyRow, type OwnLink } from './familiesModel'

const fam = (id: string, label: string, parentFamilyId: string | null = null): FamilyRow => ({ id, code: label.toLowerCase(), label, description: null, parentFamilyId })
const ROWS = [fam('j', 'Jackets'), fam('g', 'Gloves'), fam('w', 'Winter jackets', 'j'), fam('h', 'Heated jackets', 'w'), fam('x', 'Lost', 'nobody')]

describe('the tree', () => {
  it('stands under the family above, by name, and loses nothing', () => {
    expect(treeOf(ROWS).map((one) => [one.id, one.depth])).toEqual([['g', 0], ['j', 0], ['w', 1], ['h', 2], ['x', 0]])
    expect(treeOf([fam('a', 'A', 'b'), fam('b', 'B', 'a')]).map((one) => one.id).sort()).toEqual(['a', 'b'])
  })
  it('a search shows only what it finds', () => {
    expect(familiesShown(ROWS, 'jackets').map((one) => [one.id, one.depth])).toEqual([['j', 0], ['w', 0], ['h', 0]])
  })
  it('a family never goes under itself or under its own', () => {
    expect(possibleAbove(ROWS, 'j').map((one) => one.id)).toEqual(['g', 'x'])
    expect(possibleAbove(ROWS, 'h').map((one) => one.id)).toEqual(['g', 'j', 'w', 'x'])
    expect(possibleAbove(ROWS, null)).toHaveLength(5)
  })
})
describe('making and deleting', () => {
  it('needs only a name', () => {
    expect(createBody({ ...newFamily('j'), label: 'Rain jackets' })).toEqual({ label: 'Rain jackets', description: null, parentFamilyId: 'j', code: 'rain_jackets' })
    expect([whyHeld(newFamily()), whyHeld({ ...newFamily(), label: 'Rain' })]).toEqual(['Give it a name first.', null])
  })
  it('says before what a deletion does', () => {
    expect(deletionWords(ROWS[0], { products: 1, attributes: 12, under: 2 })).toEqual(['1 product has no family any more. Their values stay.', '2 families under it stand at the top then.', 'Its list of 12 attributes goes away. The attributes themselves stay.'])
    expect(deletionWords(ROWS[0], { products: 0, attributes: 0, under: 0 })).toEqual(['No product is in it.'])
  })
})
describe('the attributes of a family', () => {
  const own: OwnLink = { id: 'l1', attributeId: 'a1', required: true, channels: ['WOOCOMMERCE'], sortOrder: 0, attribute: { id: 'a1', code: 'a', label: 'A', type: 'text', groupId: 'g' } }
  it('needed where, in words', () => {
    expect([needWords({ required: false, channels: ['EBAY'] }), needWords({ required: true, channels: [] }), needWords({ required: true, channels: ['AMAZON', 'EBAY'] })]).toEqual(['Can stay empty', 'Needed everywhere', 'Needed on Amazon, eBay'])
    expect(channelChoices(own.channels).map((one) => one.value)).toEqual(['AMAZON', 'EBAY', 'SHOPIFY', 'ETSY', 'WOOCOMMERCE'])
  })
  it('offers only what is not here yet, also not from above, and nothing archived', () => {
    const pool = ['a1', 'a2', 'a3', 'a4'].map((id) => ({ id, code: id, label: id.toUpperCase(), type: 'text', archivedAt: id === 'a4' ? '2026-01-01' : null }))
    expect(addable(pool, [own], [{ attributeId: 'a2', required: false, channels: [], sortOrder: 0, source: 'j' }]).map((one) => one.value)).toEqual(['a3'])
  })
})
