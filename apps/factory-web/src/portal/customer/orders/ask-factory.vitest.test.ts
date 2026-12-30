import { createElement } from 'react'
import { describe, expect, it } from 'vitest'
import { CATALOGUE } from '../../../lib/i18n/messages'
import { render, textOf } from '../../../lib/record-thread/parts/testing'
import { scanText } from '../../../lib/testing/brand-scan'
import { BRAND_ALPHA, BRAND_BETA } from '../../../lib/testing/two-brands'
import { askDoorsOf, type AskDoor } from './ask-doors'
import type { AskChoice } from './ask-model'
import { recordHref } from './model'
import { AskChangeBody, type AskChangeWindowModel } from './view/AskChangeWindow'

/**
 * "Ask the factory": every ask of ONE order in one window. A door is there only when it can be used now; one that waits for the factory's
 * answer says so and is taken back from the same place. Made-up orders of two made-up brands.
 */
const open = (kind: AskChoice['kind']): AskChoice => ({ kind, possible: true, held: null, waiting: null })
const closed = (kind: AskChoice['kind']): AskChoice => ({ kind, possible: false, held: { words: { it: 'No.', en: 'No.' } }, waiting: null })
const waits = (kind: AskChoice['kind'], requestId: string, day: string | null = '2026-12-20'): AskChoice => ({ kind, possible: false, held: null, waiting: { requestId, day } as AskChoice['waiting'] })
const every = [open('CHANGE'), open('CANCEL'), open('DESIGN'), open('RUSH'), open('HOLD'), open('SPLIT_SHIPMENT'), open('SAMPLE_ROUND')]
const all = { choices: every, whole: { day: true, address: true }, mayAsk: true, mayReport: true, mayChat: true }
const idsOf = (doors: readonly AskDoor[]) => doors.map((door) => door.id)

describe('the doors of "Ask the factory"', () => {
  it('stand in one order: a line first, the chat last', () => {
    expect(idsOf(askDoorsOf(all))).toEqual(['LINE', 'DESIGN', 'DAY', 'ADDRESS', 'HOLD', 'SPLIT_SHIPMENT', 'SAMPLE_ROUND', 'WRONG', 'CANCEL', 'CHAT'])
  })
  it('an ask that cannot be used is not there, never grey: the customer cannot change it', () => {
    expect(idsOf(askDoorsOf({ ...all, whole: { day: false, address: false }, choices: [open('CHANGE'), closed('CANCEL'), closed('HOLD')] }))).toEqual(['LINE', 'WRONG', 'CHAT'])
  })
  it('one that waits stays, with its take-back; a line takes one more change while the first waits', () => {
    const doors = askDoorsOf({ ...all, choices: [waits('CHANGE', 'r-1'), waits('HOLD', 'r-2')] })
    expect(doors.find((door) => door.id === 'HOLD')?.waiting).toEqual({ requestId: 'r-2', day: '2026-12-20', suggested: false })
    expect(doors.find((door) => door.id === 'LINE')?.waiting).toBeNull()
  })
  it('where the factory suggests something else it is the customer’s turn', () => {
    const doors = askDoorsOf({ ...all, choices: [{ ...waits('RUSH', 'r-3'), waiting: { requestId: 'r-3', day: null, status: 'COUNTERED' } as AskChoice['waiting'] }] })
    expect(doors.find((door) => door.id === 'DAY')?.waiting).toEqual({ requestId: 'r-3', day: null, suggested: true })
  })
  it('a colleague who does not order says what is wrong and writes; one who only reads has the chat', () => {
    expect(idsOf(askDoorsOf({ ...all, mayAsk: false }))).toEqual(['WRONG', 'CHAT'])
    expect(idsOf(askDoorsOf({ ...all, mayAsk: false, mayReport: false }))).toEqual(['CHAT'])
    expect(askDoorsOf({ ...all, mayAsk: false, mayReport: false, mayChat: false })).toEqual([])
  })
})

describe('the window', () => {
  const model = (over: Partial<AskChangeWindowModel> = {}): AskChangeWindowModel => ({
    open: true,
    subtitle: 'Your order 14 · Race suits 2027',
    linesHref: recordHref('/p/BRAND-ALPHA', 'order-14', 'lines'),
    state: 'ready',
    doors: askDoorsOf(all),
    takingBack: null,
    ...over,
  })
  const draw = (over: Partial<AskChangeWindowModel> = {}, locale: 'en' | 'it' = 'en') => render(createElement(AskChangeBody, { model: model(over), actions: { onClose: () => undefined } }), locale)

  it('speaks of the factory’s yes only to who can ask a change', () => {
    const lead = 'The factory says yes or no.'
    expect(textOf(draw({ doors: askDoorsOf({ ...all, mayAsk: false }) }))).not.toContain(lead)
    expect(textOf(draw({ doors: askDoorsOf(all) }))).toContain(lead)
  })

  it('says once what an ask is, then one card for each door; "Change a line" is a link to the lines of THIS order', () => {
    const html = draw()
    expect(textOf(html)).toContain('The factory says yes or no. Nothing changes before that.')
    for (const words of ['Change a line', 'Another day', 'Another address', 'Wait with this order', 'Ship what is ready', 'Another sample first', 'Something is wrong', 'Cancel this order', 'Ask something else']) expect(textOf(html), words).toContain(words)
    expect(html).toContain('href="/p/BRAND-ALPHA/orders/order-14?tab=lines"')
    expect(html).not.toContain('aria-disabled="true"')
  })
  it('an ask that waits: the day it was asked and "Take it back" in its card, no arrow', () => {
    const html = draw({ doors: askDoorsOf({ ...all, whole: { day: true, address: false }, choices: [waits('RUSH', 'r-9')] }) })
    const card = html.slice(html.indexOf('data-choice="DAY"'), html.indexOf('data-choice="WRONG"'))
    expect(textOf(card)).toMatch(/You asked for it on .*20.*The factory answers\./)
    expect(textOf(card)).toContain('Take it back')
    expect(card).not.toContain('chevron-right')
  })
  it('the factory suggests something else: said, with one button to look at it; no take-back there', () => {
    const html = draw({ doors: [{ id: 'DAY', waiting: { requestId: 'r-3', day: null, suggested: true } }] })
    expect(textOf(html)).toContain('The factory suggests something else.')
    expect(textOf(html)).toContain('Look at it…')
    expect(textOf(html)).not.toContain('Take it back')
  })
  it('while the rules are read: a quiet skeleton; not read: said, with Try again, and the doors that need no rule stay', () => {
    expect(textOf(draw({ state: 'loading' }))).not.toContain('Change a line')
    const failed = draw({ state: 'error', doors: askDoorsOf({ ...all, choices: [] }) })
    expect(textOf(failed)).toContain('We could not read what you can ask.')
    expect(textOf(failed)).toContain('Something is wrong')
  })
  it('Italian speaks to a company (voi), with a word for every door', () => {
    expect(textOf(draw({}, 'it'))).toContain('Un altro giorno')
    for (const locale of ['en', 'it'] as const)
      for (const id of [...idsOf(askDoorsOf(all)), 'RESUME']) for (const part of ['title', 'hint']) expect(CATALOGUE[locale]['portal-order-page']![`askFactory.${id}.${part}`], `${locale} ${id}.${part}`).toBeTruthy()
  })
  it('wall: another brand’s window holds nothing of this one, and never an office number', () => {
    const html = draw({ subtitle: 'Your order 3 · Beta jackets', linesHref: `/p/${BRAND_BETA.code}/orders/order-3?tab=lines` })
    expect(textOf(html)).not.toMatch(/\b(SO|RQ|SH)-/)
    expect(scanText(html, BRAND_ALPHA)).toEqual([])
  })
})
