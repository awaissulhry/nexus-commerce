import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { RECORD_TABS } from '../../model'
import type { OrderRecordModel } from '../record-model'
import * as direct from './order-parts.direct'
import { closeAsked, windowAsked } from './order-parts-asked'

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
  const close = () => undefined
  it('none on a page as it opens', () => {
    expect(windowAsked({ model: quiet, asked: CLOSED, close })).toBeNull()
    // Of the page's design cases: those that show a window, and only those, want one.
    const cases = designScreen.cases.map((one) => ({ id: one.id, wants: windowAsked({ model: one.model.record, asked: CLOSED, close }) !== null }))
    expect(cases.filter(({ wants }) => wants).length).toBeGreaterThan(5)
    expect(cases.filter(({ wants }) => !wants).length).toBeGreaterThan(20)
  })
  const said: string[] = []
  const tells = (name: string) => () => void said.push(name)
  const acts = { workOrderActs: { onCloseDialog: tells('dialog of a work order'), onCloseOrderHold: tells('hold'), onCloseLiftMany: tells('lift many') }, gateActs: { onCloseDialog: tells('gate'), onOpen: tells('step of a gate') }, people: { assign: { onClose: tells('assign') }, note: { onClose: tells('note') } }, depth: { onDialog: tells('depth'), onCloseWithdrawAnyway: tells('withdraw anyway') }, scheduleSteps: { onWaive: tells('waive'), onOpen: tells('open a step') } }
  it.each([
    ['act', {}, { act: 'printStart' }],
    ['again', {}, { again: true }],
    ['step', {}, { step: true }],
    ['back', {}, { back: true }],
    ['confirm', {}, { confirm: true }],
    ['page dialog', { dialog: { kind: 'promise' } }, {}],
    ['floor', { floorAsks: { done: {} } }, {}],
    ['waits', { page: { waits: { open: true, onClose: tells('waits') } } }, {}],
    ['waive', { scheduleSteps: { waiving: {}, opening: null } }, {}],
    ['open a step', { scheduleSteps: { waiving: null, opening: {} } }, {}],
    ['request', { requestDoor: { parts: { window: { review: {}, nav: { onOpen: tells('request') } }, lift: null } } }, {}],
    ['lift of a request', { requestDoor: { parts: { window: { review: null, nav: {} }, lift: {}, actions: { onLiftClose: tells('lift of a request') } } } }, {}],
    ['depth', { depth: { dialog: {}, withdrawAnyway: null } }, {}],
    ['withdraw anyway', { depth: { dialog: null, withdrawAnyway: {} } }, {}],
    ['zoom', { zoomAt: 'file-1', mockupPages: {} }, {}],
    ['dialog of a work order', { workOrderActs: { dialog: {}, holdOrder: null, liftMany: null } }, {}],
    ['hold', { workOrderActs: { dialog: null, holdOrder: {}, liftMany: null } }, {}],
    ['lift many', { workOrderActs: { dialog: null, holdOrder: null, liftMany: ['1'] } }, {}],
    ['make work orders', { makeWorkOrders: { dialog: {} } }, {}],
    ['change', { orderChanges: { review: {} } }, {}],
    ['decline', { links: { state: 'ready', decline: {} } }, {}],
    ['gate', { gateActs: { dialog: {}, controls: { open: null } } }, {}],
    ['step of a gate', { gateActs: { dialog: null, controls: { open: 'step-1' } } }, {}],
    ['assign', { people: { assign: {}, note: null } }, {}],
    ['note', { people: { assign: null, note: {} } }, {}],
  ])('%s: wanted, and sent away it is closed on its page: the next press asks anew', (name, model, asked) => {
    said.length = 0
    const actions = { ...acts, onDialog: tells('page dialog'), floorAsks: { onDoneClose: tells('floor') }, onZoomClose: tells('zoom'), makeWorkOrders: { dialog: { onNew: tells('make work orders') } }, orderChanges: { onOpen: tells('change') }, links: { onDeclineCancel: tells('decline') } }
    const props = { model, actions, asked: { ...CLOSED, ...asked }, close: (which: string) => void said.push(which) } as unknown as Parameters<typeof windowAsked>[0]
    expect(windowAsked(props)).toBeTruthy()
    closeAsked(props)
    expect(said).toEqual([name])
  })
})
