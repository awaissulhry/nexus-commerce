import { createElement } from 'react'
import { renderToString } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { messagesFor } from '../../../lib/i18n/messages'
import { I18nProvider } from '../../../lib/i18n/provider'
import { basketSchema, boardSchema } from './api'
import { board, card } from './fixtures'
import { cardWhatOf, windowNumberOf } from './model'
import { BasketCard } from './view/BasketCard'

/**
 * owb-fl-lm8 (S5 LM round 2; LF look/S5.md G6, row 29) — the office board card says what the basket is under its number (P/ui.js
 * basketCard `.bt`), and the basket window's facts start with the ORDER's office number (SEED-SO-…), not the work order's. Both new
 * fields are optional: an older answer reads as before.
 */

const pieces = (count: number) => `${count} pieces`

describe('the office card says what the basket is (look G6)', () => {
  it('"label · n pieces", each only when named', () => {
    expect(cardWhatOf({ label: 'Race suit No. 19', pieces: null }, pieces)).toBe('Race suit No. 19')
    expect(cardWhatOf({ label: 'Knee slider, molded', pieces: 20 }, pieces)).toBe('Knee slider, molded · 20 pieces')
    expect(cardWhatOf({}, pieces)).toBe('')
  })

  it('the board answer parses with and without them; the card draws the line between the number and the customer', () => {
    const answer = boardSchema.parse({ ...board, columns: [{ department: board.columns[1]!.department, baskets: [{ ...card(), label: 'Knee slider, molded', pieces: 40 }] }] })
    const one = answer.columns[0]!.baskets[0]!
    expect(one).toMatchObject({ label: 'Knee slider, molded', pieces: 40 })
    expect(boardSchema.parse(board).columns[1]!.baskets[0]!.label).toBeUndefined()
    const html = renderToString(createElement(I18nProvider, { locale: 'en', messages: messagesFor('en', ['production-baskets']) }, createElement(BasketCard, { card: one, ready: false, onOpen: () => undefined })))
    const order = ['B-0431', 'Knee slider, molded · 40 pieces', 'Seed Racing Example'].map((word) => html.indexOf(word))
    expect(order.every((at) => at > 0)).toBe(true)
    expect([...order].sort((a, b) => a - b)).toEqual(order)
    const it = renderToString(createElement(I18nProvider, { locale: 'it', messages: messagesFor('it', ['production-baskets']) }, createElement(BasketCard, { card: one, ready: false, onOpen: () => undefined })))
    expect(it).toContain('Knee slider, molded · 40 pezzi')
  })
})

describe('the basket window\'s number (look row 29)', () => {
  it('the order\'s office number first; the work order\'s only where the basket has no order (or an older answer names none)', () => {
    const read = (basket: Record<string, unknown>) => basketSchema.parse({ basket: { id: 'bundle-0431', code: 'B-0431', workOrderId: 'wo-1', workOrderNumber: 'SEED-WO-0001', ...basket }, route: { steps: [] } })
    expect(windowNumberOf(read({ salesOrderNumber: 'SEED-SO-0104' }))).toBe('SEED-SO-0104')
    expect(windowNumberOf(read({ salesOrderNumber: null }))).toBe('SEED-WO-0001')
    expect(windowNumberOf(read({}))).toBe('SEED-WO-0001')
    expect(windowNumberOf(null)).toBeNull()
  })
})
