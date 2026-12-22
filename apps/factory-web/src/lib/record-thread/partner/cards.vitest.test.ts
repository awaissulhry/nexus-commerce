import { readFileSync } from 'node:fs'
import { createElement } from 'react'
import { describe, expect, it } from 'vitest'
import { ReaderProvider } from '../../i18n/provider'
import { render, textOf } from '../parts/testing'
import { openCards, partnerCardOf, type PartnerCards as Model } from './cards'
import { PartnerCards } from './view/PartnerCards'
import { PartnerColumn } from './view/PartnerColumn'

/**
 * The cards of the customer's chat: a question stands in the chat with its buttons. A person who sees no prices reads that there is a new price and who
 * answers it — no sum and no button, whatever the page is given.
 */
const read = (over: Partial<Parameters<typeof partnerCardOf>[0]> = {}) => ({ id: 'q1', kind: 'DESIGN' as const, requests: [{ id: 'q1' }], about: { en: '#14 · line 1', it: '#14 · riga 1' }, question: 'Is the design right?', facts: [], pictures: [{ id: 'f1', originalName: 'front.png' }], files: 1, priced: false, answers: 'YOU' as const, who: [], oneTap: true, ...over })
const draw = (model: Model, locale: 'en' | 'it' = 'en') => render(createElement(ReaderProvider, { reader: 'outside' }, createElement(PartnerCards, { model, actions: { onYes: () => undefined, onAnswer: () => undefined, onUndo: () => undefined } })), locale)
const one = (over: Parameters<typeof read>[0] = {}, locale: 'en' | 'it' = 'en') => draw({ cards: [partnerCardOf(read(over), locale)], said: [] }, locale)

describe('the cards of the customer’s chat', () => {
  it('a design: its pictures, one yes, or ask a change; several are one card with one yes', () => {
    const text = textOf(one())
    expect(text).toContain('Your design: is it right?')
    expect(text).toContain('The work starts after your yes.')
    expect(text).toContain('Yes, it is right')
    expect(text).toContain('Ask a change…')
    const many = one({ requests: [{ id: 'q1' }, { id: 'q2' }, { id: 'q3' }], files: 6, question: null })
    expect(textOf(many)).toContain('Your 3 designs: are they right?')
    expect(textOf(many)).toContain('5 more')
    expect(textOf(one({}, 'it'))).toContain('Il vostro design: va bene?')
  })
  it('a price, for who sees prices: its sum, and what it was before', () => {
    const text = textOf(one({ kind: 'PRICE', priced: true, oneTap: false, money: { currency: 'EUR', now: 6_200, before: 5_800, extra: false } }))
    expect(text).toContain('€ 62')
    expect(text).toContain('before € 58')
    expect(text).toContain('Look and answer…')
    expect(textOf(one({ kind: 'CHANGE', priced: true, money: { currency: 'EUR', now: 48_000, before: null, extra: true } }))).toContain('+ € 480')
  })
  it('for who sees none: "A new price. Bianca Buyer answers it." — no sum, no button, no word of the question', () => {
    const hidden = { kind: 'PRICE' as const, priced: true, about: null, question: null, pictures: [], files: 0, answers: 'COLLEAGUE' as const, who: ['Bianca Buyer'], oneTap: false }
    const html = one(hidden)
    expect(textOf(html).trim()).toBe('A new price Bianca Buyer answers it.')
    expect(html).not.toContain('<button')
    expect(textOf(one({ ...hidden, who: ['Bianca Buyer', 'Ugo Admin'] }))).toContain('Bianca Buyer or Ugo Admin answers it.')
    expect(textOf(one({ ...hidden, who: [] }))).toContain('Somebody of your company who sees prices answers it.')
    expect(textOf(one({ ...hidden, who: ['Bianca Buyer'] }, 'it'))).toContain('Un prezzo nuovo Risponde Bianca Buyer.')
    // Without the right the API leaves the money out: a card never invents one.
    expect(partnerCardOf(read({ kind: 'PRICE', priced: true, about: null }), 'en')).toMatchObject({ sum: null, hidden: true })
  })
  it('answered here just now: its card is one small line with Undo; an answer that could not go says why', () => {
    const cards = [{ requests: [{ id: 'q1' }, { id: 'q2' }] }, { requests: [{ id: 'q3' }] }]
    expect(openCards(cards, new Set(['q1', 'q2']))).toEqual([cards[1]])
    expect(openCards(cards, new Set(['q1']))).toHaveLength(2)
    expect(textOf(draw({ cards: [], said: [{ id: 'wait:w', count: 3, unsent: { state: 'waiting', until: Date.now() + 6_900 } }] }))).toContain('You said yes to 3 designs Goes in 7 s Undo')
    expect(textOf(draw({ cards: [], said: [{ id: 'wait:w', count: 1, unsent: { state: 'failed', reason: 'reason.noRight' } }] }))).toContain('Not sent · you may not write here any more.')
    expect(draw({ cards: [], said: [] })).toBe('')
  })
  it('stands at the end of the chat, also in one without a message yet', () => {
    const html = render(createElement(PartnerColumn, { model: { kind: 'record', state: 'ready', title: 'Messages', recordName: 'Your order 14', companyName: 'Seed Factory A', messages: [], composer: null, cards: { cards: [partnerCardOf(read(), 'en')], said: [] } } }))
    expect(html).toContain('fw-rtp-card is-design')
    expect(html).toContain('aria-label="Waits for your answer"')
  })
  it('the page: read with the chat, one tap, and the question’s own window for the rest', () => {
    const thread = readFileSync(new URL('../../../portal/shell/thread/PortalThread.tsx', import.meta.url), 'utf8')
    expect(thread).toContain('fetchChatCards(frame.api, type, id, signal).then(setCards)')
    expect(thread).toContain("change.type.startsWith('approval_request.')")
    expect(thread).toContain('/waiting?decide=${encodeURIComponent(cardId)}`)')
  })
})
