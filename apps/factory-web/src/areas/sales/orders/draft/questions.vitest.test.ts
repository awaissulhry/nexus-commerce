import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { CONFIRM_TICK_CODES } from '@nexus/factory-domain/core/overrides'
import { LOCALES } from '../../../../lib/i18n/locales'
import { CATALOGUE, createTranslator } from '../../../../lib/i18n/messages'
import { ORDER_FLOW_NS } from '../record/flow-words'
import type { ChoiceAsked, ConfirmLook, Question, SizeAsked } from './look-api'
import { answered, answersBody, choiceKey, choiceMade, choicesShown, linesElsewhereOf, NO_ANSWERS, offerAnswers, openCount, PO_NUMBER, pressedChoice, priceSaidOf, questionSaid, questionsShown, saidOnly, sizeKey, sizesShown, whoSaid, withLate } from './questions'

const size: SizeAsked = { lineId: 'line-1', seq: 1, words: 'large boy', sizes: ['48', '50'] }
const ask = (code: string, answer: Question['answer'], words = 'Line 1: made-up words.'): Question => ({ code, answer, words })
const look = (over: Partial<ConfirmLook> = {}): ConfirmLook => ({ usualDay: null, sizes: [], questions: [], notes: [], newAddresses: [], lineAddresses: [], held: null, ahead: [], ...over })

describe('the questions of the Confirm window', () => {
  it('rows that go to one other place are said once, with their numbers', () => {
    const place = (seq: number, words: string) => ({ seq, words })
    expect(linesElsewhereOf(look({ lineAddresses: [place(1, 'Made-up pier 4'), place(2, 'Made-up road 9'), place(3, 'Made-up pier 4')] }))).toEqual([{ seqs: [1, 3], words: 'Made-up pier 4' }, { seqs: [2], words: 'Made-up road 9' }])
    expect(linesElsewhereOf(null)).toEqual([])
  })
  it('a size in words stays open until somebody picks one; the pick goes with the order, never a guess', () => {
    const sizes = sizesShown([], look({ sizes: [size] }))
    expect(openCount(sizes, [], NO_ANSWERS)).toBe(1)
    expect(answersBody(look({ sizes: [size] }), sizes, NO_ANSWERS)).toEqual({})
    const picked = { ...NO_ANSWERS, picks: { [sizeKey(size)]: { size: '50' } } }
    expect(openCount(sizes, [], picked)).toBe(0)
    expect(answersBody(look(), sizes, picked)).toEqual({ sizePicks: [{ lineId: 'line-1', words: 'large boy', pick: { size: '50' } }] })
    // The answered question stays drawn, with its pick, also when the server no longer asks it.
    expect(sizesShown(sizes, look())).toEqual([size])
  })
  it('a product that wants a choice first asks it at its line; the pick goes with the order, and with no offer', () => {
    const lining: ChoiceAsked = { lineId: 'line-1', seq: 1, groupId: 'group-1', group: { en: 'Lining', it: 'Fodera' }, atLeast: 1, values: [{ id: 'mesh', name: { en: 'Mesh', it: 'Rete' } }, { id: 'warm', name: { en: 'Warm', it: 'Calda' } }] }
    const shown = choicesShown([], look({ choices: [lining] }), NO_ANSWERS)
    expect(openCount([], [], NO_ANSWERS, shown)).toBe(1)
    expect(answersBody(look(), [], NO_ANSWERS, shown)).toEqual({})
    const picked = { ...NO_ANSWERS, chosen: pressedChoice(lining, NO_ANSWERS, 'warm', shown) }
    expect(openCount([], [], picked, shown)).toBe(0)
    expect(answersBody(look(), [], picked, shown)).toEqual({ optionPicks: [{ lineId: 'line-1', groupId: 'group-1', valueIds: ['warm'] }] })
    expect(offerAnswers(answersBody(look(), [], picked, shown))).toEqual({})
    // One is wanted: another press takes its place. The answered question stays drawn.
    expect(pressedChoice(lining, picked, 'mesh', shown)).toEqual({ [choiceKey(lining)]: ['mesh'] })
    expect(choicesShown(shown, look(), picked)).toEqual([lining])
    // Two are wanted: a press puts one in, the next takes it out.
    const two = { ...lining, atLeast: 2 }
    expect(choiceMade(two, picked)).toBe(false)
    expect(pressedChoice(two, picked, 'mesh', shown)).toEqual({ [choiceKey(lining)]: ['warm', 'mesh'] })
    expect(pressedChoice(two, picked, 'warm', shown)).toEqual({ [choiceKey(lining)]: [] })
  })
  it('a choice that only another one wanted goes away with it, asked or picked; one of its own stays', () => {
    const value = (id: string) => ({ id, name: { en: id, it: id } })
    const lining: ChoiceAsked = { lineId: 'line-1', seq: 1, groupId: 'lining', group: { en: 'Lining', it: 'Fodera' }, atLeast: 1, values: [value('mesh'), value('warm')] }
    const zip: ChoiceAsked = { ...lining, groupId: 'zip', values: [value('long')] }
    const membrane: ChoiceAsked = { ...lining, groupId: 'membrane', values: [value('dry')] }
    const first = choicesShown([], look({ choices: [lining, zip] }), NO_ANSWERS)
    const long = { ...NO_ANSWERS, chosen: pressedChoice(zip, NO_ANSWERS, 'long', first) }
    const warm = { ...long, chosen: pressedChoice(lining, long, 'warm', first) }
    const asked = choicesShown(first, look({ choices: [membrane] }), warm)
    expect(openCount([], [], warm, asked)).toBe(1)
    // Another lining, before the membrane was picked: the server asks it no more, and so does the window.
    const mesh = { ...warm, chosen: pressedChoice(lining, warm, 'mesh', asked) }
    expect(openCount([], [], mesh, choicesShown(asked, look(), mesh))).toBe(0)
    // After it was picked: it does not go into the order with the other lining. The zip stays.
    const dry = { ...warm, chosen: pressedChoice(membrane, warm, 'dry', asked) }
    const back = { ...dry, chosen: pressedChoice(lining, dry, 'mesh', asked) }
    expect(answersBody(look(), [], back, choicesShown(asked, look(), back)).optionPicks).toEqual([{ lineId: 'line-1', groupId: 'lining', valueIds: ['mesh'] }, { lineId: 'line-1', groupId: 'zip', valueIds: ['long'] }])
  })
  it('"Comes later" also says that the sizes follow, and that is not asked twice', () => {
    const later = { ...NO_ANSWERS, picks: { [sizeKey(size)]: 'LATER' as const } }
    expect(questionsShown(look({ sizes: [size], questions: [ask('SIZES_TO_FOLLOW', 'TICK')] }), later, [size])).toEqual([])
    expect(answersBody(look(), [size], later).override).toEqual({ reason: '', codes: ['SIZES_TO_FOLLOW'], ticked: ['SIZES_TO_FOLLOW'] })
  })
  it('an offer goes with what the window only said, and with the sizes picked; an order number and "the price comes later" are the order\'s', () => {
    const shown = look({ questions: [ask('STYLE_NOT_SOLD', 'TICK'), ask(PO_NUMBER, 'TICK')], notes: [{ code: 'PRICE_LATER', who: [] }] as never })
    const typed = { ...NO_ANSWERS, number: 'PO-7', picks: { [sizeKey(size)]: { size: '50' } } }
    expect(answersBody(shown, [size], typed)).toMatchObject({ priceLater: true, customerRef: 'PO-7' })
    expect(offerAnswers(answersBody(shown, [size], typed))).toEqual({ sizePicks: [{ lineId: 'line-1', words: 'large boy', pick: { size: '50' } }], override: { reason: '', codes: ['STYLE_NOT_SOLD'], ticked: ['STYLE_NOT_SOLD'] } })
    expect(readFileSync(new URL('./use-confirm-order.ts', import.meta.url), 'utf8')).toContain("...(as === 'QUOTE' ? offerAnswers(answers) : answers),")
  })
  it('a normal stop needs its tick and no words; a decision needs words; what this person may not pass stays open', () => {
    const tick = ask('ADDRESS_LATER', 'TICK')
    const words = ask('PARTY_BLOCKED', 'WORDS')
    expect(answered(tick, NO_ANSWERS)).toBe(false)
    const said = { ...NO_ANSWERS, ticks: { ADDRESS_LATER: true }, words: 'Agreed with the seed customer.' }
    expect([answered(tick, said), answered(words, said), answered(ask('CREDIT_STOP', 'STOP'), said)]).toEqual([true, true, false])
    expect(answersBody(look({ questions: [tick, words] }), [], said).override).toEqual({ reason: 'Agreed with the seed customer.', codes: ['PARTY_BLOCKED', 'ADDRESS_LATER'], ticked: ['ADDRESS_LATER'] })
  })
  it('the customer’s number: typed it is sent as the number and passes nothing; ticked it is passed', () => {
    const number = look({ questions: [ask(PO_NUMBER, 'TICK')] })
    expect(answersBody(number, [], { ...NO_ANSWERS, number: ' PO-19 ' })).toEqual({ customerRef: 'PO-19' })
    expect(answersBody(number, [], { ...NO_ANSWERS, ticks: { [PO_NUMBER]: true } }).override?.ticked).toEqual([PO_NUMBER])
  })
  it('a missing price is never asked: the body says that it comes later', () => {
    const price = look({ notes: [{ code: 'PRICE_LATER', who: ['Seed Owner'] }] })
    expect(openCount([], questionsShown(price, NO_ANSWERS, []), NO_ANSWERS)).toBe(0)
    expect(answersBody(price, [], NO_ANSWERS)).toEqual({ priceLater: true })
  })
  it('a product that is not in this customer’s catalogue is said, never asked; the press passes it by itself', () => {
    const now = look({ questions: [ask('STYLE_NOT_SOLD', 'TICK')] })
    expect(questionsShown(now, NO_ANSWERS, [])).toEqual([])
    expect(saidOnly(now).map((question) => question.code)).toEqual(['STYLE_NOT_SOLD'])
    expect(answersBody(now, [], NO_ANSWERS).override).toEqual({ reason: '', codes: ['STYLE_NOT_SOLD'], ticked: ['STYLE_NOT_SOLD'] })
    // Who may not pass it, or passes it in words, is asked as ever.
    expect(questionsShown(look({ questions: [ask('STYLE_NOT_SOLD', 'WORDS')] }), NO_ANSWERS, [])).toHaveLength(1)
  })
  it('the price is said before the press with where it comes from: equal lines once, what the customer has not read, the deposit', () => {
    const line = (seq: number, price: string | null, from: 'LIST' | 'AGREED' | 'HAND' | 'NONE', seen = true) => ({ seq, from, pieces: 2, seen, ...(price === null ? {} : { price }) })
    const now = look({ prices: { currency: 'EUR', lines: [line(1, '420', 'LIST', false), line(2, '420', 'LIST', false), line(3, '400', 'AGREED'), line(4, null, 'NONE')], depositAmount: 30744 } })
    expect(priceSaidOf(now)).toEqual({ currency: 'EUR', unread: true, deposit: 30744, rows: [{ seqs: [1, 2], from: 'LIST', price: '420' }, { seqs: [3], from: 'AGREED', price: '400' }] })
    // Who sees no prices reads where they come from; an order whose prices all come later says nothing here.
    expect(priceSaidOf(look({ prices: { currency: 'EUR', lines: [line(1, null, 'LIST')] } }))).toMatchObject({ rows: [{ seqs: [1], from: 'LIST', price: null }], deposit: null })
    expect(priceSaidOf(look({ prices: { currency: 'EUR', lines: [line(1, null, 'NONE')] } }))).toBeNull()
    expect(priceSaidOf(look())).toBeNull()
  })
  it('a stop that comes with the press joins the others once', () => {
    const now = look({ questions: [ask('ADDRESS_LATER', 'TICK')] })
    expect(withLate(now, [ask('ADDRESS_LATER', 'TICK'), ask('STYLE_NOT_SOLD', 'TICK')])?.questions.map((question) => question.code)).toEqual(['ADDRESS_LATER', 'STYLE_NOT_SOLD'])
  })
  it('every stop that takes a tick has its words in English and Italian; none shows a key', () => {
    for (const locale of LOCALES) {
      const f = createTranslator(locale, CATALOGUE[locale][ORDER_FLOW_NS] ?? {})
      for (const code of [...CONFIRM_TICK_CODES, PO_NUMBER]) {
        const said = questionSaid(ask(code, 'TICK'), NO_ANSWERS, f, locale, 'Seed Racing')
        expect(`${said.title ?? ''} ${said.words}`, `${locale} ${code}`).not.toMatch(/cf\.|[{}]/)
      }
      expect(whoSaid(['Seed Owner', 'Seed Admin', 'Third'], f)).toMatch(/^Seed Owner \S+ Seed Admin$/)
    }
  })
  it('one window: no second one over it, and the way back is said at its foot', () => {
    const view = readFileSync(new URL('./view/ConfirmOrderWindowView.tsx', import.meta.url), 'utf8')
    expect(view).not.toContain('DoItAnywayWindow')
    expect(view).toContain("{f(quote ? 'cf.quoteStays' : 'cf.backLater')}")
  })
})
