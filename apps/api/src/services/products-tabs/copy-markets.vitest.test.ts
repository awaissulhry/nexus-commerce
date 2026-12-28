/** What may go from one place to another, and what never does. Every name is invented. */
import { describe, expect, it, vi } from 'vitest'
const ai = vi.hoisted(() => ({ prompt: '', answer: {} as Record<string, unknown> }))
vi.mock('../../db.js', () => ({ default: {} }))
vi.mock('./places.js', () => ({ readSpots: async () => [{ key: 'AMAZON:DE', channel: 'AMAZON', market: 'DE', languages: ['de'] }] }))
vi.mock('../content/content-ai.js', async (original) => ({ ...(await original<object>()), ask: async (_f: string, _e: unknown, prompt: string, _n: number, read: (a: Record<string, unknown>) => unknown) => { ai.prompt = prompt; return read(ai.answer) } }))
import { allowedWord, canCopy, proposeWords, sameColumn, shown } from './copy-markets.js'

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
  it('🔴 the AI sees every line; a word that is not in the list, or is too long, is not taken', async () => {
    ai.answer = { answers: { 1: 'Baumwolle', 2: 'Reißverschluss', 3: 'Seide', 4: 'viel zu lang', 5: null } }
    const line = (key: string, value: string, more = {}) => ({ key, label: 'Stoff', value, spot: 'AMAZON:DE', options: null, max: null, ...more }), list = [{ value: 'cotton', label: 'Baumwolle' }]
    const words = await proposeWords('p', [line('a', 'Cotone', { options: list }), line('b', 'Cerniera lampo'), line('c', 'Seta', { options: list }), line('d', 'x', { max: 5 }), line('e', 'y')])
    expect(words).toEqual({ a: 'cotton', b: 'Reißverschluss' })
    expect(['Cotone', 'Cerniera lampo', 'the same in German', 'at most 5 letters'].filter((w) => !ai.prompt.includes(w))).toEqual([])
  })
})
