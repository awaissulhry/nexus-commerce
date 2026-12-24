import { createElement, type ComponentType } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import type { ProductRow } from '../../_types'
import { PriceCell } from './PriceCell'
import { ProductIdentity } from './ProductIdentity'
import { TagsCell } from './TagsCell'

const row = (over: Partial<ProductRow> = {}): ProductRow => ({ id: 'p1', sku: 'JACKET-M', name: 'Jacket', parentId: null, childCount: 0, photoCount: 0, basePrice: 129.9, tags: [], ...over }) as ProductRow
const draw = (Cell: unknown, props: object) => renderToStaticMarkup(createElement(Cell as ComponentType<object>, props))
const tag = (name: string) => ({ id: name, name, color: '#123456', icon: null })
const words = (html: string) => html.replace(/<svg.*?<\/svg>/g, '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim()

describe('the cells of the products grid', () => {
  it('several tags: the first by its name and the others counted, never a row of coloured dots', () => {
    expect(words(draw(TagsCell, { row: row({ tags: [tag('Winter'), tag('Best seller'), tag('New')] }) }))).toBe('Winter +2')
    expect(words(draw(TagsCell, { row: row({ tags: [tag('Winter')] }) }))).toBe('Winter')
    expect(draw(TagsCell, { row: row({ tags: [tag('Winter'), tag('New')] }) })).toContain('Winter, New')
  })
  it('a product without a name can be read and pressed', () => {
    const html = draw(ProductIdentity, { row: row({ name: ' ' }), hrefs: { edit: '/e', found: null, family: '/f' } })
    expect(html).toMatch(/<a[^>]*href="\/e"[^>]*>No name yet<\/a>/)
  })
  it('a price opens the prices of that product; a product nobody gave a price says so', () => {
    const cell = (r: ProductRow) => draw(PriceCell, { data: r, value: r.basePrice })
    expect(cell(row({ sku: 'A&B 1' }))).toContain('/pricing?search=A%26B+1')
    expect(words(cell(row({ basePrice: 0 })))).toBe('No price')
  })
})
