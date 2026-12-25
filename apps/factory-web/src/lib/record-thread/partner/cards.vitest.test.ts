import { readFileSync } from 'node:fs'
import { createElement } from 'react'
import { describe, expect, it } from 'vitest'
import { ReaderProvider } from '../../i18n/provider'
import { render, textOf } from '../parts/testing'
import { answerWayOf, partnerCardOf, type PartnerCards as Model } from './cards'
import { PartnerCards } from './view/PartnerCards'
import { PartnerColumn } from './view/PartnerColumn'

/**
 * The cards of the customer's chat: a question stands in the chat with its buttons. A person who sees no prices reads that there is a new price and who
 * answers it — no sum and no button, whatever the page is given.
 */
const read = (over: Partial<Parameters<typeof partnerCardOf>[0]> = {}) => ({ id: 'q1', kind: 'DESIGN' as const, requests: [{ id: 'q1' }], about: { en: '#14 · line 1', it: '#14 · riga 1' }, question: 'Is the design right?', facts: [], pictures: [{ id: 'f1', originalName: 'front.png' }], files: 1, priced: false, answers: 'YOU' as const, who: [], oneTap: true, ...over })
/** Every picture is on the screen. */
const seen = (id: string) => ({ src: `blob:${id}`, failed: false })
const draw = (model: Model, locale: 'en' | 'it' = 'en') => render(createElement(ReaderProvider, { reader: 'outside' }, createElement(PartnerCards, { model, actions: { onYes: () => undefined, onAnswer: () => undefined, onUndoAnswer: () => undefined, onLook: () => undefined } })), locale)
const one = (over: Parameters<typeof read>[0] = {}, locale: 'en' | 'it' = 'en') => draw({ cards: [partnerCardOf(read(over), locale, seen)], said: null }, locale)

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
  it('no yes for a design nobody saw: a picture that loads holds the press and says so; one that does not open, or one that is not here: its window', () => {
    const with_ = (pictureOf: (id: string) => { src: string | null; failed: boolean }, over: Parameters<typeof read>[0] = {}) => partnerCardOf(read(over), 'en', pictureOf)
    const drawn = (card: ReturnType<typeof with_>) => draw({ cards: [card], said: null })
    const loads = with_(() => ({ src: null, failed: false }))
    expect(answerWayOf(loads)).toBe('LOADS')
    expect(drawn(loads)).toContain('The picture is loading. You can say yes when you see it.')
    const failed = with_(() => ({ src: null, failed: true }))
    expect(answerWayOf(failed)).toBe('LOOK')
    expect(textOf(drawn(failed))).toContain('Look and answer…')
    expect(textOf(drawn(failed))).not.toContain('Yes, it is right')
    expect(drawn(failed)).toContain('this picture does not open here')
    // The browser could not draw what came.
    expect(answerWayOf(with_(seen))).toBe('YES')
    expect(answerWayOf(with_(seen), new Set(['f1']))).toBe('LOOK')
    // A PDF, or more than the card shows: the server offers no one tap.
    expect(answerWayOf(with_(seen, { oneTap: false, pictures: [], files: 1 }))).toBe('LOOK')
  })
  it('a picture opens large, in the same window, for who answers it', () => {
    expect(one()).toMatch(/<button type="button" class="fw-rtpcard-card-pic" aria-label="Look at [^"]+ large"/)
    expect(one({ answers: 'COLLEAGUE', who: ['Bianca Buyer'] })).not.toContain('fw-rtpcard-card-pic"')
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
  it('answered here just now: one small line with Undo; its time over: on its way; Undo too late: why', () => {
    expect(textOf(draw({ cards: [], said: { id: 'h', words: 'You said yes to 3', until: Date.now() + 6_900 } }))).toContain('You said yes to 3 Goes in 7 s Undo')
    expect(textOf(draw({ cards: [], said: { id: 'h', words: 'You said yes', until: null } }))).toBe('You said yes Sending…')
    expect(draw({ cards: [], said: { id: 'h', words: 'You said yes', until: Date.now() + 6_900, busy: true } })).not.toContain('<button')
    const late = draw({ cards: [], said: { id: 'h', words: 'You said yes', until: null, problem: 'The factory has your answer already.' } })
    expect(textOf(late)).toContain('The factory has your answer already.')
    expect(late).not.toContain('<button')
    expect(draw({ cards: [], said: null })).toBe('')
  })
  it('stands at the end of the chat, also in one without a message yet', () => {
    const html = render(createElement(PartnerColumn, { model: { kind: 'record', state: 'ready', title: 'Messages', recordName: 'Your order 14', companyName: 'Seed Factory A', messages: [], composer: null, cards: { cards: [partnerCardOf(read(), 'en')], said: null } } }))
    expect(html).toContain('fw-rtpcard-card is-design')
    expect(html).toContain('aria-label="Waits for your answer"')
  })
  it('the page: read with the chat, one tap, and the question’s own window for the rest', () => {
    const thread = readFileSync(new URL('../../../portal/shell/thread/PortalThread.tsx', import.meta.url), 'utf8')
    expect(thread).toContain('fetchChatCards(frame.api, type, id, signal).then(')
    // The portal's one way to answer: the same window, the same Undo on the server; a typed name keeps its own page.
    expect(thread).toContain("sendAnswers(frame.api, card.requests.map((request) => ({ requestId: request.id, version: request.version, decision: 'APPROVED' as const, answer: null, files: request.files }))")
    expect(thread).toContain('return windows.open(asks, asks.find((ask) => ask.files.some((file) => file.id === pictureId))?.id ?? null)')
    // The pictures as that window reads them, never the chat's small previews (a design's file has none).
    expect(thread).toContain('for (const card of cards) for (const file of card.pictures) askFiles.want(file)')
    expect(thread).toContain("change.type.startsWith('approval_request.')")
    expect(thread).toContain('/waiting?decide=${encodeURIComponent(cardId)}`)')
  })
})
