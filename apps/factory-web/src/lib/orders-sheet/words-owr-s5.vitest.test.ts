import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { createTranslator, messagesFor } from '../i18n/messages'
import { productsOf } from './rows'

/**
 * owr-s5-words (S5's last look walk, look/S5.md § look-sheet; the lead 2026-12-05) — the "not decided" words of the orders sheet, per
 * place as the prototype says them: the piece cell and the leather select's first option "Not decided yet" (sheet.js:98, :117).
 * Session 2 PR 2 (N13; design 5 "Orders sheet — the product cell"): the ORDER row's leather summary ("Not decided · Cowhide leather") is
 * gone — the column names the products ("Race suit No. 27 +2 more"), and a line shows picture + name + kind with its leather under it.
 */
const read = (path: string) => readFileSync(new URL(path, import.meta.url), 'utf8')
const words = (locale: 'en' | 'it') => createTranslator(locale, messagesFor(locale, ['orders-sheet'])['orders-sheet']!)

describe('owr-s5-words: the sheet says "not decided" as the prototype, per place', () => {
  it('the order row names its products (the product cell); the piece cell and the select keep the piece words', () => {
    const cells = read('./view/SheetCells.tsx')
    expect(cells).not.toContain('notDecidedOrder')
    expect(cells).toContain('<ProductsSummaryCell names={products.names} pictures={products.pictures} />')
    expect(cells).toContain('<ProductCell')
    expect(cells).toContain("{t('part.notDecided')}")
    expect(read('./view/OrdersSheet.tsx')).toContain("t('part.notDecided'))")
  })

  it('the words: "Not decided yet" on the piece; the column is "Products", in en and it', () => {
    expect(words('en')('part.notDecided')).toBe('Not decided yet')
    expect(words('it')('part.notDecided')).toBe('Non ancora deciso')
    expect(words('en')('part.col.material')).toBe('Products')
    expect(words('it')('part.col.material')).toBe('Prodotti')
  })

  it('the order row: its products, first seen first, each once (three sizes of one suit: one picture)', () => {
    const order = { lines: [{ product: { styleId: 's', code: 'SR-27', name: 'Race suit No. 27', productType: 'SUIT' as const }, text: null, picture: { url: '/p/1' } }, { product: { styleId: 's', code: 'SR-27', name: 'Race suit No. 27', productType: 'SUIT' as const }, text: null, picture: { url: '/p/1' } }, { product: null, text: 'Cardboard tags', pair: { front: '/p/2', back: null } }, { product: null, text: '  ' }] } as unknown as Parameters<typeof productsOf>[0]
    expect(productsOf(order)).toEqual({ names: ['Race suit No. 27', 'Cardboard tags'], pictures: [{ url: '/p/1', type: 'SUIT' }, { url: '/p/2', type: null }] })
  })
})
