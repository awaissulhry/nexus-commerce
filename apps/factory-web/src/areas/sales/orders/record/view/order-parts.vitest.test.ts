import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { RECORD_TABS } from '../../model'
import type { OrderRecordModel } from '../record-model'
import * as direct from './order-parts.direct'
import { anyWindowAsked } from './order-parts-asked'

/** The browser's own file: by its address, for the tests get the other one by its name (vitest.config.ts). */
const later = (await import(/* @vite-ignore */ new URL('./order-parts.later.ts', import.meta.url).href)) as typeof direct
import { designScreen } from '../fixtures'

const read = (path: string) => readFileSync(new URL(path, import.meta.url), 'utf8')
const CLOSED = { act: null, again: false, step: false, back: false, confirm: false }

describe('the parts of the order that come later', () => {
  it('the tests have the same parts as the browser', () => {
    expect(Object.keys(direct).sort()).toEqual(Object.keys(later).sort())
  })
  it('every tab but the first has its program for later, and the page draws each', () => {
    const source = read('./order-parts.later.ts')
    for (const tab of RECORD_TABS.filter((one) => one !== 'overview')) expect(source, tab).toMatch(new RegExp(`const TABS[^\\n]*\\b${tab}\\b`))
  })
  it('the page itself imports none of them: it would bring them at once again', () => {
    for (const file of ['./OrderRecordView.tsx', '../OrderRecord.tsx'])
      for (const part of ['ChangesTab', 'FilesTab', 'LinesTab', 'MoneyTab', 'OrderWindows', 'ProductionTab', 'ShipmentsTab']) expect(read(file), `${file} ${part}`).not.toMatch(new RegExp(`^import \\{[^}]*\\} from '[./a-z-]*/${part}'`, 'm'))
  })
})

describe('a window that is wanted before its program is here', () => {
  const quiet = {} as OrderRecordModel
  it('none on a page as it opens', () => {
    expect(anyWindowAsked({ model: quiet, asked: CLOSED })).toBe(false)
    // Of the page's design cases: those that show a window, and only those, want one.
    const cases = designScreen.cases.map((one) => ({ id: one.id, wants: anyWindowAsked({ model: one.model.record, asked: CLOSED }) }))
    expect(cases.filter(({ wants }) => wants).length).toBeGreaterThan(5)
    expect(cases.filter(({ wants }) => !wants).length).toBeGreaterThan(20)
  })
  it.each([
    ['the band’s act', {}, { act: 'printStart' }],
    ['Take back…', {}, { back: true }],
    ['a window of a tab', { dialog: { kind: 'promise' } }, {}],
    ['a gate', { gateActs: { dialog: null, controls: { open: 'step-1' } } }, {}],
    ['Lift… of several', { workOrderActs: { dialog: null, holdOrder: null, liftMany: ['1'] } }, {}],
    ['Note to the floor…', { people: { assign: null, note: {} } }, {}],
    ['a request', { requestDoor: { parts: { window: { review: {} }, lift: null } } }, {}],
  ])('%s', (_name, model, asked) => {
    expect(anyWindowAsked({ model: model as unknown as OrderRecordModel, asked: { ...CLOSED, ...asked } as never })).toBe(true)
  })
})
