import { createElement } from 'react'
import { renderToString } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { FloorWordsProvider } from '../../../lib/floor-words/provider'
import { CATALOGUE, messagesFor } from '../../../lib/i18n/messages'
import { I18nProvider } from '../../../lib/i18n/provider'
import { FLOOR_NAMESPACES } from '../routes'
import { lookedAt, lookOpen, tickStep, workHold, type OperationSteps } from './checks'
import { designScreen } from './fixtures'
import { NO_COUNTS, openingOf, type BundleCard } from './model'
import { OperationView, type OperationViewModel } from './view/OperationView'

/** A Done that the server refuses because nobody looked at the garment is answered on the same ticket, with one press. Made-up data. */
const sample = (id: string) => designScreen.cases.find((entry) => entry.id === id)!.model as OperationViewModel
const list: OperationSteps = {
  steps: [{ code: 'TRIM', words: 'Trim the threads', required: true, tick: null }],
  open: 1,
  look: [
    { code: 'ZIPS', words: 'Zips', points: ['ZIPS', 'REFLECTIVES'], done: false },
    { code: 'ARMOUR', words: 'Armour', points: ['ARMOUR_FITTED'], done: true },
  ],
}
const hold = (steps: OperationSteps | null, counts = NO_COUNTS) => workHold({ steps, asked: [], lots: [], counts, expected: 5 })
const draw = (model: OperationViewModel, locale: 'en' | 'it') =>
  renderToString(createElement(FloorWordsProvider, { locale, children: createElement(I18nProvider, { locale, messages: messagesFor(locale, [...FLOOR_NAMESPACES]), children: createElement(OperationView, { model, onAction: () => undefined }) }) }))

describe('nobody looked at the garment yet', () => {
  it('the ticket opens at the step the server names, wherever the basket stands; an older server, that names none, keeps the way to its page', () => {
    const { step } = sample('look')
    const card = { ...(step as { card: BundleCard }).card, next: null, hint: { code: 'CHECK_POINTS', message: 'm', fix: 'f' } }
    const last = card.operations.at(-1)!
    expect(openingOf({ ...card, look: last.id })).toEqual({ kind: 'counts', operation: last })
    expect(openingOf(card)).toMatchObject({ kind: 'waits', code: 'CHECK_POINTS' })
  })

  it('holds the Finish before every other step, until each open tile is answered; a tick on another step takes nothing away', () => {
    expect(hold(list)).toEqual({ key: 'look' })
    expect(lookOpen(list).map((tile) => tile.code)).toEqual(['ZIPS'])
    const ticked = tickStep(list, 'TRIM', 'DONE', new Date('2026-12-01T08:00:00Z'), null)
    expect(hold(ticked)).toEqual({ key: 'look' })
    expect(hold(lookedAt(ticked, ['ZIPS']))).toBeNull()
    expect([lookOpen(null), lookOpen({ look: null }), lookOpen({})]).toEqual([[], [], []])
  })

  it('asks nothing of a count without one good garment: nobody has to say that a bad one is good', () => {
    expect(hold({ ...list, open: 0, steps: [] }, { scrap: { STAIN: 2 }, rework: { RESTITCH: 3 }, typedGood: null })).toBeNull()
    expect(hold({ ...list, open: 0, steps: [] }, { scrap: { STAIN: 2 }, rework: {}, typedGood: null })).toEqual({ key: 'look' })
  })

  it('names every open point above its one press, and says at the Finish why it waits', () => {
    const html = draw(sample('look'), 'it')
    const point = (code: string) => html.indexOf(CATALOGUE.it['floor-final']![`item.${code}`]!)
    const press = html.indexOf('Tutto bene')
    for (const code of ['ZIPS', 'REFLECTIVES', 'ARMOUR_FITTED']) expect([code, point(code) > 0, point(code) < press]).toEqual([code, true, true])
    expect(html.split('Prima guarda il capo').length).toBeGreaterThan(2)
  })

  it('a refusal for it has one press that opens the points', () => {
    const { step } = sample('look')
    const { card } = step as { card: BundleCard }
    const refused = { ...sample('look'), step: { kind: 'refused', code: 'CHECK_POINTS', message: 'm', fix: 'f', card, scanned: card.bundle.code } } as OperationViewModel
    expect(draw(refused, 'en')).toContain('Look at it now')
  })
})
