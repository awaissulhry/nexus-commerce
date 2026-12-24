import { createElement, type ReactElement, type ReactNode } from 'react'
import { renderToString } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import { ELSEWHERE_REASONS } from '@nexus/factory-domain/production/serials/owed'
import { LABEL_WAITS } from '@nexus/factory-domain/quality/release/basket'
import { FloorWordsProvider } from '../../lib/floor-words/provider'
import { messagesFor } from '../../lib/i18n/messages'
import { I18nProvider } from '../../lib/i18n/provider'
import type { OwedLine } from '../../record-panels/labels-owed/api'
import { FLOOR_OWED_NS, OwedCard, type OwedCardModel, type OwedSheet } from './view/OwedCard'

vi.mock('react-dom', async (original) => ({ ...(await original<typeof import('react-dom')>()), createPortal: (node: ReactNode) => node }))
vi.mock('@nexus/ui/components/useHydrated', () => ({ useHydrated: () => true }))
vi.stubGlobal('document', { body: null, activeElement: null })

/** Labels still to print on the phone: said over the open box in the person's language, with both acts, and nothing is held. */
const LOCALES = ['en', 'it', 'ur'] as const
const draw = (element: ReactElement, locale: (typeof LOCALES)[number] = 'en') =>
  renderToString(createElement(FloorWordsProvider, { locale, children: createElement(I18nProvider, { locale: locale === 'ur' ? 'en' : locale, messages: messagesFor(locale, ['floor', 'floor-tasks', 'floor-help2', FLOOR_OWED_NS]), children: element }) }))
    .replaceAll('&#x27;', "'")
    .replaceAll('<!-- -->', '')

const line = (extra: Partial<OwedLine> = {}): OwedLine => ({
  workOrder: { id: 'wo-1', number: 'WO-12' },
  style: { id: 'style-1', code: 'SEED-SUIT', name: 'Seed suit' },
  workOrderSizeId: 'cell-1',
  colourway: { code: 'BLK', name: 'Black' },
  size: '50',
  tracking: 'BATCH',
  owed: 2,
  left: 0,
  unlabelled: 2,
  printerFailed: false,
  elsewhere: [],
  toLook: 0,
  looks: [],
  looked: [],
  may: { print: true, elsewhere: true, look: true },
  ...extra,
})
const card = (lines: OwedLine[], extra: Partial<OwedCardModel> = {}, locale: (typeof LOCALES)[number] = 'en') =>
  draw(createElement(OwedCard, { model: { read: { total: lines.reduce((sum, one) => sum + one.owed, 0), toLook: lines.reduce((sum, one) => sum + one.toLook, 0), lines }, language: locale, busy: null, waits: [], said: null, sheet: null, ...extra }, onAction: () => undefined }), locale)

describe('labels still to print, on the floor', () => {
  it('nothing owed draws nothing; what left without is the office\'s to read', () => {
    expect(card([])).toBe('')
    expect(card([line({ owed: 0, left: 2 })])).toBe('')
  })

  it('says how many, of which garment, and offers both acts in every language of the floor', () => {
    const html = card([line()])
    for (const words of ['2 garments have no label yet', 'Seed suit · Black 50', 'Print now', 'They have one from elsewhere…']) expect(html).toContain(words)
    expect(card([line({ owed: 1, printerFailed: true })])).toContain('The printer did not print it.')
    for (const locale of LOCALES) expect(card([line()], {}, locale), locale).not.toMatch(/floor-owed|\{\w+\}|>owed/)
    expect(card([line()], {}, 'ur')).toContain('ابھی چھاپیں')
  })

  it('of an order only for named people it says the size alone, with no dot before it', () => {
    const html = card([line({ style: { id: 'style-1', code: '', name: '' }, colourway: { code: '', name: '' }, size: 'One size' })])
    expect(html).toContain('<bdi>One size</bdi>')
  })

  it('who may do neither reads whom to ask, and that the packing goes on; there is no button that would say no', () => {
    const html = card([line({ may: { print: false, elsewhere: false, look: false } })])
    expect(html).not.toContain('<button')
    expect(html).toContain('You can go on packing.')
  })

  it('why it does not print now, in words of this language', () => {
    for (const label of LABEL_WAITS)
      for (const locale of LOCALES) {
        const html = card([line()], { waits: [{ workOrderSizeId: 'cell-1', label, labelWhy: null }] }, locale)
        expect(html, `${label} ${locale}`).toContain('role="alert"')
        expect(html, `${label} ${locale}`).not.toContain(`wait.${label}`)
      }
  })

  it('the reason of a label from elsewhere stands on the card in the person\'s language, with its undo', () => {
    const noted = line({ owed: 0, elsewhere: [{ id: 'note-1', quantity: 2, reason: ELSEWHERE_REASONS[0]!.words.en, at: '2026-12-22T10:00:00.000Z' }] })
    expect(card([noted])).toContain('2 garments have a label from elsewhere: It was sewn in before.')
    expect(card([noted], {}, 'ur')).toContain(ELSEWHERE_REASONS[0]!.words.ur)
    expect(card([noted])).toContain('Undo')
    expect(card([{ ...noted, may: { print: true, elsewhere: false, look: true } }])).not.toContain('Undo')
  })

  it('a label that came after the check: put it on, then one tap says that it is on and good; the tap can be taken back', () => {
    const later = line({ owed: 0, unlabelled: 0, toLook: 1 })
    for (const words of ['1 garment: put its label on', 'Seed suit · Black 50', 'The label is on and good']) expect(card([later])).toContain(words)
    expect(card([later]).match(/<button/g)).toHaveLength(2)
    expect(card([later])).toContain('Not good')
    expect(card([{ ...later, may: { print: false, elsewhere: false, look: true } }])).not.toContain('Not good')
    expect(card([{ ...later, may: { print: false, elsewhere: false, look: false } }])).not.toContain('<button')
    const said = line({ owed: 0, unlabelled: 0, looked: [{ at: '2026-12-22T10:00:00.000Z', quantity: 2, by: null, mine: true }] })
    expect(card([said])).toContain('2 labels are on and good.')
    expect(card([said])).toContain('By you, 22/12 11:00')
    expect(card([said])).toContain('Undo')
    for (const locale of LOCALES) expect(card([later, said], {}, locale), locale).not.toMatch(/look_|looked_|toLook|\{\w+\}/)
  })

  it('the answer of a press is said on the card', () => {
    for (const key of ['printed', 'pdf', 'again', 'printer', 'changed', 'held', 'offline', 'failed', 'forbidden'] as const) for (const locale of LOCALES) expect(card([], { said: { key, count: 2 } }, locale), key).not.toMatch(/said\.|^$/)
  })

  const sheet = (extra: Partial<OwedSheet> = {}): OwedSheet => ({ act: 'elsewhere', line: line(), quantity: 2, serialIds: [], stage: 'reason', busy: false, pinProblem: null, ...extra })
  it('the window: how many only of several, one tap on a reason or own words, then the PIN', () => {
    const model = (one: OwedSheet) => card([one.line], { sheet: one })
    const why = model(sheet())
    for (const words of ['Where is the label from?', '2 garments', 'One more', 'It was sewn in before.', 'The customer puts its own on.', 'In your words']) expect(why).toContain(words)
    expect(model(sheet({ line: line({ owed: 1 }), quantity: 1 }))).not.toContain('One more')
    const pin = model(sheet({ stage: 'pin', pinProblem: 'wrong' }))
    for (const words of ['Your PIN signs it', '2 garments have a label from elsewhere. Your PIN signs it.', 'Wrong PIN. Try again.']) expect(pin).toContain(words)
  })
  it('the labels were made and their PDF did not come: it is said, with the press that brings it', () => {
    expect(card([line({ owed: 0, toLook: 2 })])).not.toContain('Print the 2 labels of')
    expect(card([], { file: { came: false, name: 'WO-12 50', count: 2 } })).toMatch(/the PDF did not come.*<button.*Print the 2 labels of WO-12 50/s)
    for (const locale of LOCALES) expect(card([], { file: { came: false, name: 'WO-12 50', count: 2 } }, locale), locale).not.toMatch(/file\.(lost|again)/)
  })

  it('not good: a reason prints it again with one tap and no PIN; garments with a number are chosen by it', () => {
    const later = line({ owed: 0, unlabelled: 0, toLook: 2 })
    const why = card([later], { sheet: sheet({ act: 'notGood', line: later }) })
    for (const words of ['What is wrong with the label?', '2 garments', 'It cannot be read.', 'It is damaged.', 'It is lost.', 'Print it again']) expect(why).toContain(words)
    const numbered = line({ owed: 0, unlabelled: 0, tracking: 'SERIAL', toLook: 2, looks: [{ id: 's-1', serial: 'SN-1' }, { id: 's-2', serial: 'SN-2' }] })
    const which = card([numbered], { sheet: sheet({ act: 'notGood', line: numbered }) })
    for (const words of ['SN-1', 'SN-2', 'Tap the garments whose label is not good.']) expect(which).toContain(words)
    for (const locale of LOCALES) expect(card([later], { sheet: sheet({ act: 'notGood', line: later }) }, locale), locale).not.toMatch(/notGood|printAgain|\{\w+\}/)
  })
})
