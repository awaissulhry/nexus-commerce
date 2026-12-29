import { describe, expect, it } from 'vitest'
import type { ComposerState, SizeStockView, TemplateView, ThreadDetail } from '@nexus/shared/messages'
import { answerThere, checkLine, dropOldEnglish, fillText, goesTo, pasteFillsBox, placePaste, putAt, refusedWords, secondsLeft, sendButton, sizeHelp, slashAt, templateBox, templatesFor } from './composerModel'

const composer = (over: Partial<ComposerState> = {}): ComposerState => ({
  route: 'AMAZON_MAIL', way: '', rule: 'no links, no phone, no e-mail', max: 2000, files: { max: 0, words: '', held: null }, language: 'it', languageName: 'Italian', english: false, live: true, held: null, heldCode: null, copyOnly: false,
  open: { words: 'Open on Amazon', url: 'https://example.test' }, draft: null, seenMessageId: null, ...over,
})
const IT = 'Buongiorno, la taglia L è disponibile. La spediamo oggi, grazie.'
const line = (text: string, over: Partial<ComposerState> = {}, textEn = '') => checkLine({ text, textEn }, composer(over), false, false)

describe('the check line', () => {
  it('says OK with the language, the length and the rule', () => {
    expect(line(IT)).toEqual({ tone: 'ok', words: `Italian · ${IT.length} of 2,000 · no links, no phone, no e-mail`, short: `Italian · ${IT.length} of 2,000 · rules OK`, block: null })
  })
  it('says the rule of this moment: after 24 hours Meta takes only a person’s own words', () => {
    expect(line(IT, { route: 'INSTAGRAM', max: 999, rule: 'more than 24 h: only your own words about their question, no offers' }).words).toBe(`Italian · ${IT.length} of 999 · more than 24 h: only your own words about their question, no offers`)
  })
  it('stops what the channel refuses, and warns for the wrong language', () => {
    expect(line(`${IT} www.example.test`)).toMatchObject({ tone: 'bad', block: 'Amazon refuses links. Take the link out.' })
    expect(line('Buongiorno [name], la taglia è giusta.')).toMatchObject({ tone: 'bad', block: 'Fill in [name] first.' })
    expect(line('Hello, the size is right and we ship it today.')).toMatchObject({ tone: 'warn', block: null })
  })
  it('an empty box says what to do; English alone is not an answer', () => {
    expect([line('').tone, line('/si').tone]).toEqual(['empty', 'empty'])
    expect(line('', {}, 'Hello').words).toBe('Now the Italian words, at the right.')
  })
})

describe('Send', () => {
  it('is grey with the reason before the press', () => {
    const ok = line(IT)
    expect(sendButton(composer(), ok, null, true)).toEqual({ words: 'Send', held: null, reason: null, copies: false })
    expect(sendButton(composer({ held: 'Sending is off.', heldCode: 'SENDING_OFF' }), ok, null, true)).toMatchObject({ held: 'Sending is off.', reason: 'Sending is off.' })
    expect(sendButton(composer(), ok, null, false).reason).toMatch(/^You can read/)
    expect(sendButton(composer(), ok, { send: 'Send and release' }, true).words).toBe('Send and release')
  })
  it('on Etsy it copies and opens Etsy', () => {
    expect(sendButton(composer({ route: 'ETSY', copyOnly: true }), line(IT, { route: 'ETSY' }), null, true)).toMatchObject({ words: 'Copy and open Etsy', held: null, copies: true })
    expect(sendButton(composer({ route: 'WHATSAPP', copyOnly: true }), line(IT, { route: 'WHATSAPP' }), null, true)).toMatchObject({ words: 'Copy and open WhatsApp', copies: true })
    expect([answerThere('AMAZON'), answerThere('SHOPIFY')]).toEqual(['Copy and answer on Amazon', 'Copy and open the order'])
  })
  it('counts the seconds by the server’s clock', () => {
    const until = '2026-12-24T09:00:10.000Z'
    const here = Date.parse('2026-12-24T08:59:00.000Z') // this computer is one minute behind
    expect(secondsLeft(until, here, 60_000)).toBe(10)
    expect(secondsLeft(until, here + 10_500, 60_000)).toBe(0)
    expect([goesTo('Test B.', 8), goesTo('Buyer', 0)]).toEqual(['Goes to Test in 8 s.', 'On its way to the buyer.'])
    expect(refusedWords('NEW_MESSAGE', 'x', 'Test B.')).toBe('Test wrote again. Read it, then send.')
  })
})

describe('paste of an AI answer', () => {
  it('is cleaned and stands on the side of its language', () => {
    expect(placePaste(`Here is the answer:\n"${IT}"`, { text: '', textEn: 'old' }, composer())).toEqual({ box: { text: IT, textEn: '' }, side: 'local', words: 'Pasted. Nexus sees Italian' })
    expect(placePaste('Hello, the size is right and we ship it today.', { text: 'x', textEn: '' }, composer())).toMatchObject({ side: 'en', box: { text: 'x' } })
    expect(placePaste('Hello, the size is right and we ship it today.', { text: '', textEn: '' }, composer({ english: true, language: 'en' }))).toMatchObject({ side: 'local' })
    expect(placePaste('   ', { text: '', textEn: '' }, composer())).toBeNull()
  })
  it('takes over only a paste that fills the whole box', () => {
    expect([pasteFillsBox('', 0, 0), pasteFillsBox('abc', 0, 3), pasteFillsBox('abc', 1, 1)]).toEqual([true, true, false])
  })
})

describe('saved answers', () => {
  const sizes = { measures: [{ key: 'chest', label: 'Chest cm', values: [[92, 96], null] }], cells: [{ size: 'S' }, { size: 'M' }] } as unknown as SizeStockView
  const detail = (buyer: string) => ({ thread: { buyer, productName: 'Test jacket' }, panel: { order: { number: '1', lines: [{ name: 'Test jacket', colour: 'Black', size: 'S', quantity: 1 }], tracking: null }, sizes }, composer: composer() }) as unknown as ThreadDetail
  const template = (over: Partial<TemplateView>): TemplateView => ({ id: 't', name: 'Today', topic: 'DELIVERY', shortcut: 'today', texts: { it: { text: 'Buongiorno {first name}, parte oggi.' }, en: { text: 'Hello {first name}, it leaves today.' } }, channels: [], usedCount: 1, used30: 0, lastUsedAt: null, refusedBy: [], version: 1, ...over })
  it('fills the facts; without a name the space goes, an unknown fact stays open', () => {
    expect(templateBox(template({}), detail('Test B.'))).toEqual({ text: 'Buongiorno Test, parte oggi.', textEn: 'Hello Test, it leaves today.' })
    expect(templateBox(template({}), detail('curva_prova'))?.text).toBe('Buongiorno, parte oggi.')
    expect(fillText('{first name}, la {product} {size}: {tracking}', detail('Buyer'), 'it')).toBe('La Test jacket S: {tracking}')
    expect(sizeHelp(sizes, 'it')).toBe('S: petto 92–96 cm')
  })
  it('only the English side when the buyer’s language is missing; null when there is nothing', () => {
    expect(templateBox(template({ texts: { en: { text: 'Hello.' } } }), detail('Test B.'))).toEqual({ text: '', textEn: 'Hello.' })
    expect(templateBox(template({ texts: { de: { text: 'Hallo.' } } }), detail('Test B.'))).toBeNull()
  })
  it('the topic of the chat first; one this channel refuses is not offered', () => {
    const list = [template({ id: 'a', topic: 'SIZE', shortcut: 'size', name: 'Which size', usedCount: 90 }), template({ id: 'b' }), template({ id: 'c', refusedBy: [{ channel: 'AMAZON', words: '' }] })]
    expect(templatesFor(list, 'DELIVERY', 'AMAZON').map((t) => t.id)).toEqual(['b', 'a'])
    expect(templatesFor(list, null, 'EBAY', 'si').map((t) => t.id)).toEqual(['a'])
  })
  it('the English stays beside a corrected word, and goes when another text stands there', () => {
    const filled = { text: 'Buongiorno Test, il suo ordine parte oggi.', textEn: 'Hello Test, your order leaves today.' }
    expect(dropOldEnglish({ ...filled, text: 'Buongiorno Test, il suo ordine parte domani.' }, filled).textEn).toBe(filled.textEn)
    expect(dropOldEnglish({ ...filled, text: 'La taglia M non è disponibile, mi dispiace.' }, filled).textEn).toBe('')
    expect(dropOldEnglish({ text: 'La taglia M non c’è.', textEn: 'My own words' }, filled).textEn).toBe('My own words')
    expect(dropOldEnglish({ ...filled, text: 'Altro testo qui' }, null).textEn).toBe(filled.textEn)
  })
  it('"/" opens them at the start of a word only', () => {
    expect(slashAt('/si', 3)).toEqual({ from: 0, q: 'si' })
    expect(slashAt('Ciao /', 6)).toEqual({ from: 5, q: '' })
    expect([slashAt('24/12', 5), slashAt('/size ok', 8)]).toEqual([null, null])
    expect(putAt('Ciao /si, grazie', 5, 8, 'taglia L')).toBe('Ciao taglia L, grazie')
  })
})
