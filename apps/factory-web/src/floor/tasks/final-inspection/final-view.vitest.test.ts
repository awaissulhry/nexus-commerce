import { HOLDS } from '../../frame/same-place'
import { createElement } from 'react'
import { renderToString } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { FloorWordsProvider } from '../../../lib/floor-words/provider'
import { messagesFor } from '../../../lib/i18n/messages'
import { FLOOR_NAMESPACES } from '../routes'
import { I18nProvider } from '../../../lib/i18n/provider'
import { designScreen } from './fixtures'
import { answeredOf, releaseWaitsOf, type Check } from './model'
import { FinalView, type FinalViewModel } from './view/FinalView'

/** What a signature says is what was seen: the page never says "passed" before a check, nor offers a release that leads nowhere. Made-up data. */
const sample = (id: string): FinalViewModel => designScreen.cases.find((entry) => entry.id === id)!.model as FinalViewModel
const draw = (model: FinalViewModel, locale: 'en' | 'it' = 'en') =>
  renderToString(createElement(FloorWordsProvider, { locale, children: createElement(I18nProvider, { locale, messages: messagesFor(locale, [...FLOOR_NAMESPACES]), children: createElement(FinalView, { model, onAction: () => undefined }) }) }))
const checklist = (change: (answers: readonly { code: string; ok: boolean; note: string | null }[]) => unknown): FinalViewModel => {
  const model = sample('checklist') as FinalViewModel & { step: { inspection: { checklist: never } } }
  return { ...model, step: { ...model.step, inspection: { ...model.step.inspection, result: 'PASS', defects: [], checklist: change(model.step.inspection.checklist) } } } as unknown as FinalViewModel
}

describe('the result', () => {
  it('counts the checks that are answered, of all that the inspection asks', () => {
    expect(answeredOf([{ code: 'ZIPS', ok: true }, { code: 'SOMETHING', ok: true }], ['GARMENT', 'ARMOUR'])).toEqual({ done: 1, total: 3 })
  })

  it('says "not checked yet" before anything is answered, and passes nothing before all is', () => {
    const none = draw(checklist(() => []))
    expect(none).toContain('Not checked yet: 0 of')
    expect(none).not.toContain('Result now: PASS')
    expect(draw(checklist(() => []), 'it')).toContain('Non ancora controllato: 0 di')
    expect(draw(checklist(() => [{ code: 'ZIPS', ok: true, note: null }]))).toMatch(/1 of \d+ checked/)
  })
})

describe('one press for a group', () => {
  it('stands once, under the last check of the group, and not in the bar at the foot', () => {
    const html = draw(checklist(() => []))
    expect(html.match(/aria-label="Group passes: /g)).toHaveLength(1)
    expect(html.indexOf('Group passes')).toBeGreaterThan(html.lastIndexOf('fw-final-item"'))
    expect(html.indexOf('Group passes')).toBeLessThan(html.indexOf('Not checked yet'))
  })

  it('every answer names its check, and the press for the group its group: a second tap on the next group is another act, and is held', () => {
    const html = draw(checklist(() => []))
    const names = [...html.matchAll(/aria-label="((?:Pass|Fail|Group passes): [^"]+)"/g)].map((found) => found[1])
    expect(names.length).toBeGreaterThan(2)
    expect(new Set(names).size).toBe(names.length)
    expect(HOLDS).toContain('.fw-final-acts')
    expect(html.match(/fw-final-acts/g)).toHaveLength(2)
  })
})

describe('"Release to ship"', () => {
  const cell = (id: string, held: string | null, open = 0) => ({ id, held, checks: Array.from({ length: open }, () => ({ state: 'OPEN' })) })
  it('while every size has something open, the first of them is what is shown', () => {
    expect(releaseWaitsOf({ cells: [cell('a', 'nothing'), cell('b', 'checks', 3), cell('c', 'checks', 1)] })).toEqual({ cellId: 'b', open: 3 })
    // One size can go: the release opens it. Held for another reason (the network, the role): that reason is the button's.
    expect([releaseWaitsOf({ cells: [cell('a', 'checks', 3), cell('b', null)] }), releaseWaitsOf({ cells: [cell('a', 'offline')] }), releaseWaitsOf({ cells: [cell('a', 'nothing')] })]).toEqual([null, null, null])
  })

  it('says how much is open instead, on the page', () => {
    const red = sample('gate-red') as FinalViewModel & { step: { order: { cells: { held: string | null; checks: Check[] }[] } } }
    const open: Check = { code: 'LABELS', state: 'OPEN', message: 'BLK 50 has 0 garment label(s) printed.', messageIt: 'BLK 50: manca l’etichetta di 2 capi.', fix: null }
    const model = { ...red, online: true, step: { ...red.step, order: { ...red.step.order, main: 'release', holds: [], cells: red.step.order.cells.map((one) => ({ ...one, held: 'checks', checks: [open] })) } } } as unknown as FinalViewModel
    const html = draw(model, 'it')
    expect(html).toContain('Mostra cosa manca (1)')
    expect(html).not.toContain('Rilascia per la spedizione')
    expect(html).toContain('BLK 50: manca l’etichetta di 2 capi.')
    expect(html).not.toContain('garment label(s) printed')
  })
})

describe('a restricted order', () => {
  it('is no row: a number and who to ask, never "nothing to inspect"; opened by its code it says who names people', () => {
    const list = sample('empty') as FinalViewModel & { step: { kind: 'pick' } }
    expect(draw(list)).toContain('Nothing')
    const closed = draw({ ...list, step: { ...list.step, onlyNamed: 1 } } as FinalViewModel)
    expect(closed).toContain('1 order here is only for named people. Ask the team leader.')
    expect(closed).not.toContain('Nothing')
    for (const locale of ['en', 'it'] as const) {
      const html = draw({ ...list, step: { kind: 'problem', code: 'WO-DEMO-0042', problem: { kind: 'refused', code: 'NAMED_ONLY', message: 'x-raw', fix: null } } } as unknown as FinalViewModel, locale)
      expect(html).toContain(locale === 'en' ? 'They name you with one press' : 'ti sceglie con un tocco')
      expect(html).not.toContain('x-raw')
    }
  })
})
