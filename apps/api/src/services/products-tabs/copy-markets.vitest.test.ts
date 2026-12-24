/** What may go from one place to another, and what never does. Every name is invented. */
import { describe, expect, it, vi } from 'vitest'
vi.mock('../../db.js', () => ({ default: {} }))
import { allowedWord, canCopy, sameColumn, shown } from './copy-markets.js'

const column = (key: string, label = key, channelLabel: string | null = null) => ({ key, label, channelLabel })
describe('Copy to other markets', () => {
  it('🔴 a price, stock, an offer, a SKU, a bar code, a category, a photo, a colour and a size never go over', () => {
    const never = ['price', 'purchasable_offer__our_price', 'list_price', 'stock_qty', 'fulfillment_availability__quantity', 'business_price', 'sku', 'gtin', 'externally_assigned_product_identifier', 'categoryId', 'productType', 'recommended_browse_nodes', 'imageUrls', 'variation_theme', 'color', 'size', 'bestOfferFloor', 'returnPolicyId', 'handlingTime', 'vatRate', 'itemLocation', 'packageWeight', 'conditionId']
    expect(never.filter((key) => canCopy({ key, group: 'Product Details' }))).toEqual([])
    expect(['material_1', 'fabric_type', 'style', 'closure_1', 'brand', 'description', 'bulletPoints_1', 'name', 'country_of_origin'].filter((key) => !canCopy({ key, group: 'Product Details' }))).toEqual([])
  })
  it('finds the field that means the same: its key, its name, then a word that means one thing', () => {
    const there = [column('brand', 'Brand', 'Marca'), column('material', 'Material', 'Materiale'), column('paese_di_origine', 'Country of origin', 'Paese di origine'), column('season', 'Season', 'Stagione')]
    expect([sameColumn(column('brand'), there), sameColumn(column('country_of_origin', 'Country of origin'), there), sameColumn(column('fabric_type', 'Fabric type', 'Tipo di tessuto'), there), sameColumn(column('water_resistance_level', 'Water resistance level'), there)]).toEqual([0, 2, 1, -1])
  })
  it('🔴 a word of another list is taken only when it is the same word', () => {
    const options = ['polyester', 'cotton', 'wool']
    expect([allowedWord('Polyester', options, undefined), allowedWord('Poliestere', options, undefined), allowedWord('Baumwolle', options, { cotton: 'Baumwolle' })]).toEqual(['polyester', null, 'cotton'])
    expect([shown(['a', 'b']), shown(null), shown({ a: 1 }), shown(2)]).toEqual(['a, b', '', '', '2'])
  })
})
