import { describe, expect, it } from 'vitest'
import type { ClaimDetail, ReturnRow } from '@nexus/shared/returns'
import { claimHtml } from '../_claims/claimPaper'
import { fillText, languageOf } from './readyText'
import { paperHtml } from './returnPaper'
import { cash, dayIn, eur, moment, pieceName, quoted, rowHas, saysOf, shortDay, sizeWords } from './words'

const now = new Date('2027-01-07T08:11:00Z')
const row = { id: 'r', number: 'RMA-26-0001', channelName: 'eBay', buyer: 'Test Buyer', city: 'Graz', order: { id: 'o', number: '#1446' }, reason: { id: 'small', words: 'Too small' }, says: { own: 'Troppo stretta.', en: 'Too tight.' }, pieces: [{ id: 'i', name: 'Test Jacket, waterproof <b>', colour: 'Black', size: 'L', sku: 'TEST-L', ean: '4000000000017', quantity: 2, photos: [] }], back: null, toPay: { cents: 1990, currency: 'EUR' }, paid: { cents: 3980, currency: 'EUR' }, wants: null } as unknown as ReturnRow

it('a sum that nobody knows is "Not known", never 0', () => {
  expect([cash(null), eur(null), cash({ cents: 0, currency: 'EUR' }), cash({ cents: 6490, currency: 'GBP' })]).toEqual(['Not known', 'Not known', '€0.00', '£64.90'])
})
it('days and hours are those of the shop, wherever the browser stands', () => {
  // 23:30 in London on the 6th is 00:30 on the 7th in the shop.
  expect(dayIn('2027-01-06T23:30:00Z', now)).toBe('today')
  expect([moment('2027-01-04T09:41:00Z', now), dayIn('2026-12-31T10:00:00Z', now), shortDay('2027-01-02T10:00:00Z', now)]).toEqual(['Mon 4 Jan 10:41', '31 Dec 2026', '2 Jan'])
})
it('writes a piece and the words of a buyer once', () => {
  expect([pieceName(row.pieces[0]), sizeWords(row.pieces[0]), quoted('Zu eng.')]).toEqual(['Test Jacket', 'L × 2', '“Zu eng”'])
  expect(saysOf(row)).toEqual({ en: 'Too tight.', own: 'Troppo stretta.' })
  expect(saysOf({ says: { own: 'Too small.', en: 'too small' } })).toEqual({ en: null, own: 'Too small.' })
  expect(saysOf({ says: null })).toEqual({ en: null, own: null })
})
it('finds a row by its order, buyer, product, size, bar code and the words in English', () => {
  for (const typed of ['1446', '#1446', 'graz', 'jacket black l', '4000000000017', 'tight', '']) expect([typed, rowHas(row, typed)]).toEqual([typed, true])
  expect(rowHas(row, 'boots')).toBe(false)
})
describe('what goes on paper or to a buyer', () => {
  it('the return paper has the number as a bar code, and no word of a shop can break it', () => {
    const html = paperHtml([row])
    expect(html).toContain('<path d="M')
    expect(html).toContain('aria-label="RMA-26-0001"')
    expect(paperHtml([{ ...row, number: 'R<1>' }])).not.toContain('R<1>')
  })
  it('🔴 a ready text never carries a field that is not known', () => {
    expect(fillText('Hello {name}, order {order}: {label}{amount} for {size}.', row, null)).toBe('Hello Test, order #1446: €19.90 for.')
    expect(fillText('{nothing} {name}', { ...row, buyer: null }, null)).toBe('')
    expect([languageOf('AT'), languageOf('IT'), languageOf('SE'), languageOf(null)]).toEqual(['de', 'it', 'en', 'en'])
  })
  it('the paper of a claim holds only the proof that is there', () => {
    const claim = { row: { title: 'Lost <on the way>', who: 'BRT', order: { id: null, number: '1' }, amount: { cents: 100, currency: 'EUR' }, product: null }, proof: [{ words: 'Photo', sub: 'x', ok: false, photo: null }, { words: 'Sent', sub: 'Mon', ok: true, photo: null }], text: { own: 'Ciao', en: 'Hello', language: 'Italian' } } as unknown as ClaimDetail
    const html = claimHtml(claim)
    expect(html).toContain('Sent')
    expect(html).not.toContain('Photo')
    expect(html).not.toContain('<on the way>')
  })
})
