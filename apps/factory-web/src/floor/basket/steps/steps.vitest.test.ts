import { createElement, type ReactElement } from 'react'
import { renderToString } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import { LOCALES } from '../../../lib/i18n/locales'
import { messagesFor } from '../../../lib/i18n/messages'
import { I18nProvider } from '../../../lib/i18n/provider'
import type { BasketStep } from '../api'
import { CUTTING, PACKING, PATCH, QUALITY, route, STITCHING } from '../fixtures'
import { deptOf } from '../model'
import { GIVE_UNDO_MS, takeBackSaid, undoGroupsOf, UndoStore } from '../undo/store'
import { UNDO_WINDOW_MS } from '../../tasks/scans/model'
import { UndoBar } from '../undo/view/UndoBar'
import { chosenOf, editsOf, EMPTY_DRAFT, hereDepartmentOf, manyRowsOf, planMany, planOne, READY_KEY, routeViewOf, savedLinesOf, stepRowsOf, turnStep, type ManyBasket } from './model'
import { StepsBody, StepsFoot, type StepsWindowModel } from './view/StepsWindowView'
import { RouteEditorView, type RouteEditorModel } from '../route/view/RouteEditorView'

/**
 * owb-fl6 — the Steps window, Change all, the route editor and the Undo bar (written, run at the end: Owner rule). The rules of design
 * § 5zg: forward asks nothing; back asks why; a worker's back is refused in words; Ready to ship only after the last step is reported
 * (lead settle 7); Change all moves the baskets whose own route has the step and says how many stay; the last step is never skippable;
 * an added step goes before the last; the warning when no quality check is left; ONE Undo bar, also for a group.
 */

const rowsOf = (steps: readonly BasketStep[]) => stepRowsOf(steps, 'en')
const rowAt = (steps: readonly BasketStep[], key: string) => rowsOf(steps).find((row) => row.key === key)!

describe('the Steps window of one basket', () => {
  it('a row per step and Ready to ship: done, "It is here", "Next", later', () => {
    expect(rowsOf(route(3)).map((row) => row.state)).toEqual(['done', 'done', 'done', 'here', 'next', 'later', 'later'])
    expect(rowsOf(route(3)).at(-1)?.key).toBe(READY_KEY)
    expect(rowsOf(route(6)).at(-1)?.state).toBe('here')
  })

  it('forward asks nothing (a worker too); a tap where it is does nothing', () => {
    const steps = route(3)
    expect(planOne(steps, rowsOf(steps), rowAt(steps, 'op-6'), { leader: false })).toEqual({ kind: 'go', move: { kind: 'FORWARD', toOperationId: 'op-6' } })
    expect(planOne(steps, rowsOf(steps), rowAt(steps, 'op-4'), { leader: true })).toEqual({ kind: 'none' })
  })

  it('back asks why (a leader); a worker\'s back is refused in words', () => {
    const steps = route(3)
    expect(planOne(steps, rowsOf(steps), rowAt(steps, 'op-2'), { leader: false })).toEqual({ kind: 'refused', why: 'leaderBack' })
    expect(planOne(steps, rowsOf(steps), rowAt(steps, 'op-2'), { leader: true }).kind).toBe('ask')
    expect(planOne(steps, rowsOf(steps), rowAt(steps, 'op-2'), { leader: true, why: 'REDO' })).toEqual({ kind: 'go', move: { kind: 'BACK', toOperationId: 'op-2', reason: 'REDO' } })
  })

  it('Ready to ship only after the last step is reported (settle 7)', () => {
    const steps = route(3)
    expect(planOne(steps, rowsOf(steps), rowAt(steps, READY_KEY), { leader: true })).toEqual({ kind: 'refused', why: 'packFirst' })
    // A redo after Packing: Packing has its report, the basket is back at Stitching.
    const redo = route(3).map((step) => (step.operationId === 'op-6' ? { ...step, state: 'DONE' as const } : step))
    expect(planOne(redo, rowsOf(redo), rowAt(redo, READY_KEY), { leader: true })).toEqual({ kind: 'go', move: { kind: 'FORWARD', toOperationId: null } })
  })
})

// Three baskets of one order in two work orders: two suits (the six steps), one molded part with no Stitching.
const suit = (id: string, at: number, wo: string): ManyBasket => ({ bundleId: id, code: id.toUpperCase(), steps: route(at).map((step) => ({ ...step, operationId: `${wo}-${step.operationId}` })) })
const molded: ManyBasket = {
  bundleId: 'b3',
  code: 'B3',
  steps: [PATCH, QUALITY, PACKING].map((department, index) => ({ operationId: `wo2-op-${index + 1}`, seq: (index + 1) * 10, name: department.name, department, state: index === 0 ? 'HERE' : index === 1 ? 'NEXT' : 'TODO', added: false })),
}
const ORDER = [suit('b1', 2, 'wo1'), suit('b2', 3, 'wo1'), molded]

describe('Change all on an order', () => {
  it('All · the ones at one step · Choose', () => {
    expect(chosenOf(ORDER, { mode: 'all' })).toHaveLength(3)
    expect(chosenOf(ORDER, { mode: 'at', departmentId: PATCH.id }).map((basket) => basket.bundleId)).toEqual(['b1', 'b3'])
    expect(chosenOf(ORDER, { mode: 'chosen', ids: ['b2'] }).map((basket) => basket.bundleId)).toEqual(['b2'])
    expect(hereDepartmentOf(ORDER[1]!)).toBe(STITCHING.id)
  })

  it('the rows: the departments of their routes in route order, how many are at each, Ready to ship', () => {
    const rows = manyRowsOf(ORDER, 'en')
    expect(rows.map((row) => row.dept?.no ?? READY_KEY)).toEqual([1, 2, 3, 4, 5, 6, READY_KEY])
    expect(rows.find((row) => row.key === PATCH.id)?.here).toBe(2)
  })

  it('a basket whose own route lacks the step stays, and the window says how many; one call per target step', () => {
    const plan = planMany(ORDER, STITCHING.id, { leader: true })
    expect(plan.stay).toBe(1)
    expect(plan.ask).toBe(false)
    expect(plan.groups).toEqual([{ kind: 'FORWARD', toOperationId: 'wo1-op-4', bundleIds: ['b1'] }])
  })

  it('any going back asks why first (a leader); a worker\'s back stays', () => {
    expect(planMany(ORDER, CUTTING.id, { leader: true })).toMatchObject({ ask: true, groups: [] })
    const told = planMany(ORDER, CUTTING.id, { leader: true, why: 'MISTAKE' })
    // b1 and b2 share their work order's Cutting step; the molded part has no Cutting: it stays.
    expect(told.groups).toEqual([{ kind: 'BACK', toOperationId: 'wo1-op-2', bundleIds: ['b1', 'b2'], reason: 'MISTAKE' }])
    expect(told.stay).toBe(1)
    expect(planMany(ORDER, CUTTING.id, { leader: false }).stay).toBe(3)
  })

  it('Ready to ship: only baskets whose last step is reported; the others stay', () => {
    expect(planMany(ORDER, READY_KEY, { leader: true })).toMatchObject({ stay: 3, groups: [] })
  })
})

describe('the route editor', () => {
  const steps = route(3)

  it('lists what is still to come; the last step apart and never skippable', () => {
    const view = routeViewOf(steps, EMPTY_DRAFT, 'en')
    expect(view.ahead.map((step) => step.operationId)).toEqual(['op-5'])
    expect(view.last?.operationId).toBe('op-6')
    expect(turnStep(EMPTY_DRAFT, view, 'op-6')).toBe(EMPTY_DRAFT)
  })

  it('Skip, Put back, Add a step (before the last); Save waits for a change and a reason', () => {
    const view = routeViewOf(steps, EMPTY_DRAFT, 'en')
    const skipped = turnStep(EMPTY_DRAFT, view, 'op-5')
    expect(routeViewOf(steps, skipped, 'en').ahead[0]?.skipped).toBe(true)
    expect(routeViewOf(steps, skipped, 'en').canSave).toBe(false)
    const ready = { ...skipped, adds: [CUTTING.id], why: 'NOT_NEEDED' as const }
    expect(routeViewOf(steps, ready, 'en').canSave).toBe(true)
    expect(editsOf(steps, ready)).toEqual([
      { kind: 'SKIP', operationId: 'op-5', departmentId: QUALITY.id },
      { kind: 'ADD', departmentId: CUTTING.id },
    ])
    const before = steps.map((step) => (step.operationId === 'op-5' ? { ...step, state: 'SKIPPED' as const } : step))
    expect(editsOf(before, turnStep(EMPTY_DRAFT, routeViewOf(before, EMPTY_DRAFT, 'en'), 'op-5'))).toEqual([{ kind: 'PUT_BACK', operationId: 'op-5', departmentId: QUALITY.id }])
  })

  it('after Save: saved; how many stay; the warning when no quality check is left (a warning, not a stop)', () => {
    expect(savedLinesOf({ stay: 0, warnings: [] })).toEqual(['saved'])
    expect(savedLinesOf({ stay: 2, warnings: ['NO_QUALITY_LEFT'] })).toEqual(['saved', 'stay', 'noQuality'])
  })
})

describe('ONE Undo bar', () => {
  it('keeps this person\'s last change; a new one replaces it; another person sees nothing; an Undo moves the screens\' count', () => {
    const store = new UndoStore()
    store.put('w1', { kind: 'move', groupIds: ['g1', 'g2'], code: null, count: 3, from: null, to: deptOf(QUALITY, 'en'), toReady: false })
    expect(store.getSnapshot().entry?.kind).toBe('move')
    store.forget('w2')
    expect(store.getSnapshot().entry).toBeNull()
    store.put('w1', { kind: 'move', groupIds: ['g3'], code: 'B-0431', count: 1, from: deptOf(STITCHING, 'en'), to: deptOf(QUALITY, 'en'), toReady: false })
    store.start()
    store.finish('undone')
    expect(store.getSnapshot()).toMatchObject({ entry: null, changes: 1, said: null })
    store.put('w1', { kind: 'move', groupIds: ['g4'], code: 'B-0431', count: 1, from: null, to: null, toReady: true })
    store.finish('moved')
    expect(store.getSnapshot()).toMatchObject({ entry: null, said: 'moved' })
    // owb-fl-f1c: an Undo kept on the phone: the bar goes, the screens do not read again (nothing changed at the office yet).
    store.put('w1', { kind: 'move', groupIds: ['g5'], code: 'B-0431', count: 1, from: null, to: null, toReady: true })
    store.finish('kept')
    expect(store.getSnapshot()).toMatchObject({ entry: null, said: 'kept', changes: 1 })
    // The move itself still waits on the phone: the bar stays for a later Undo.
    store.put('w1', { kind: 'move', groupIds: [], kept: ['c1'], code: 'B-0431', count: 1, from: null, to: null, toReady: true })
    store.finish('waiting')
    expect(store.getSnapshot()).toMatchObject({ entry: { kept: ['c1'] }, said: 'waiting', changes: 1 })
  })

  it('owb-fl-f1c: an Undo takes back the groups the office named and the kept moves the sync recorded; a move not sent yet waits', () => {
    const entry = { kind: 'move' as const, groupIds: ['g1'], kept: ['c1', 'c2', 'c3', 'c4'], code: null, count: 4, from: null, to: null, toReady: false }
    const items = [
      { clientEventId: 'c1', state: 'recorded' as const, result: { type: 'BasketMove', id: 'g2' } },
      { clientEventId: 'c2', state: 'waiting' as const, result: null },
      // Refused: it moved nothing, there is nothing to take back. c4: not on this phone (gone): nothing to name.
      { clientEventId: 'c3', state: 'refused' as const, result: null },
    ]
    expect(undoGroupsOf(entry, items)).toEqual({ groupIds: ['g1', 'g2'], waiting: 1 })
    expect(undoGroupsOf({ ...entry, kept: undefined }, items)).toEqual({ groupIds: ['g1'], waiting: 0 })
    for (const said of ['kept', 'waiting'] as const) {
      for (const locale of LOCALES) {
        const html = draw(createElement(UndoBar, { model: { entry: null, busy: false, said }, onUndo: () => undefined, onClose: () => undefined }), locale)
        const words = messagesFor(locale, ['floor-basket'])['floor-basket']![`undo.${said}`]!
        expect(words.length).toBeGreaterThan(0)
        expect(html).toContain(words.replace(/'/g, '&#x27;'))
        expect(html).not.toContain(`undo.${said}`)
      }
    }
  })

  const draw = (element: ReactElement, locale: (typeof LOCALES)[number] = 'en') => renderToString(createElement(I18nProvider, { locale, messages: messagesFor(locale, ['floor', 'floor-basket']) }, element))

  // owr-s5-2 step 2 (P/fsteps.js fundoBar `l.give`, undoLast: taken back to nobody): moved to the new truth — a give nobody held has
  // Undo too (this phone's take-back) while its Undo time lasts; after it, the bar says what was done with only the cross.
  it('a group says how many and offers Undo; a give nobody held before offers Undo too, until its Undo time is over', () => {
    const many = draw(createElement(UndoBar, { model: { entry: { kind: 'move', groupIds: ['g1'], code: null, count: 3, from: null, to: deptOf(QUALITY, 'en'), toReady: false }, busy: false, said: null }, onUndo: () => undefined, onClose: () => undefined }))
    expect(many).toContain('3 baskets')
    expect(many).toContain('Undo')
    // owr-s5-19 step 3 (W-97 (2), S5-13 (2)): moved to the new truth — a give's person is the letters + the first name (P fundoBar
    // `pFace` + `name.split(' ')[0]`), so the made-up person is named as a site that names workers names one (a give needs a name).
    const nobody = { kind: 'give' as const, code: 'B-0431', from: null, to: 'Petra Printer', assignment: { id: 'a1', version: 1 }, backTo: null }
    const give = draw(createElement(UndoBar, { model: { entry: nobody, busy: false, said: null }, onUndo: () => undefined, onClose: () => undefined }))
    expect(give).toContain('<bdi>Petra</bdi>')
    expect(give).toContain('>PP<')
    expect(give).toContain('>Undo<')
    expect(give).toContain('lucide-rotate-ccw')
    const over = draw(createElement(UndoBar, { model: { entry: { ...nobody, expired: true }, busy: false, said: null }, onUndo: () => undefined, onClose: () => undefined }))
    expect(over).toContain('<bdi>Petra</bdi>')
    expect(over).not.toContain('>Undo<')
    expect(over).toContain('aria-label="Close"')
  })

  it('owr-s5-2: a give nobody held keeps its Undo for GIVE_UNDO_MS (before the server\'s own end), then the bar keeps it without Undo', () => {
    vi.useFakeTimers()
    try {
      const store = new UndoStore()
      store.put('w1', { kind: 'give', code: 'B-0431', from: null, to: 'Person 2', assignment: { id: 'a1', version: 1 }, backTo: null })
      expect(GIVE_UNDO_MS).toBeLessThan(UNDO_WINDOW_MS)
      vi.advanceTimersByTime(GIVE_UNDO_MS - 1)
      expect(store.getSnapshot().entry).toMatchObject({ kind: 'give', code: 'B-0431' })
      expect(store.getSnapshot().entry).not.toHaveProperty('expired', true)
      vi.advanceTimersByTime(1)
      expect(store.getSnapshot().entry).toMatchObject({ kind: 'give', expired: true })
      // A give that had a holder keeps today's Undo (the reassign back): no end on the bar.
      store.put('w1', { kind: 'give', code: 'B-0405', from: 'Person 1', to: 'Person 2', assignment: { id: 'a2', version: 1 }, backTo: 'p1' })
      vi.advanceTimersByTime(GIVE_UNDO_MS * 2)
      expect(store.getSnapshot().entry).not.toHaveProperty('expired', true)
      // An older give's end never touches the newer entry.
      store.put('w1', { kind: 'give', code: 'B-0500', from: null, to: 'Person 3', assignment: { id: 'a3', version: 1 }, backTo: null })
      vi.advanceTimersByTime(GIVE_UNDO_MS - 10)
      store.put('w1', { kind: 'move', groupIds: ['g9'], code: 'B-0501', count: 1, from: null, to: null, toReady: true })
      vi.advanceTimersByTime(20)
      expect(store.getSnapshot().entry).toMatchObject({ kind: 'move', code: 'B-0501' })
    } finally {
      vi.useRealTimers()
    }
  })

  it('owr-s5-2: the take-back\'s answers — too late and not this phone\'s close the bar and say so; changed says the design\'s "moved"', () => {
    const store = new UndoStore()
    const give = { kind: 'give' as const, code: 'B-0431', from: null, to: 'Person 2', assignment: { id: 'a1', version: 1 }, backTo: null }
    for (const said of ['late', 'notYours'] as const) {
      store.put('w1', give)
      store.finish(said)
      expect(store.getSnapshot()).toMatchObject({ entry: null, said })
    }
    const refused = (code: string) => ({ kind: 'refused' as const, code, message: 'English words', fix: null })
    expect(takeBackSaid(refused('TOO_LATE'))).toBe('late')
    expect(takeBackSaid(refused('NOT_YOURS'))).toBe('notYours')
    expect(takeBackSaid(refused('CHANGED'))).toBe('moved')
    expect(takeBackSaid(refused('PAST_DAY'))).toBe('failed')
    expect(takeBackSaid({ kind: 'conflict', message: null })).toBe('moved')
    expect(takeBackSaid({ kind: 'notFound' })).toBe('moved')
    expect(takeBackSaid({ kind: 'offline' })).toBe('failed')
    for (const said of ['late', 'notYours'] as const) {
      for (const locale of LOCALES) {
        const html = draw(createElement(UndoBar, { model: { entry: null, busy: false, said }, onUndo: () => undefined, onClose: () => undefined }), locale)
        const words = messagesFor(locale, ['floor-basket'])['floor-basket']![`undo.${said}`]!
        expect(words.length).toBeGreaterThan(0)
        expect(html).toContain(words.replace(/'/g, '&#x27;'))
        expect(html).not.toContain(`undo.${said}`)
      }
    }
  })

  it('ONE basket\'s picture stands at the start of the bar (owb-fl-lm6 row 24, P fundoBar); many baskets: none', () => {
    const pic = { id: 'bnd-1', label: 'Suit · No. 19', picture: { fileId: 'file-1', src: 'https://files.example.com/b-0405.jpg', expiresAt: '2026-11-28T12:00:00.000Z' }, at: 0 }
    const one = draw(createElement(UndoBar, { model: { entry: { kind: 'move', groupIds: ['g1'], code: 'B-0405', count: 1, from: deptOf(QUALITY, 'en'), to: null, toReady: true, pic }, busy: false, said: null }, onUndo: () => undefined, onClose: () => undefined }))
    expect(one.indexOf('fw-bk-undo-pic')).toBeGreaterThan(0)
    expect(one.indexOf('fw-bk-undo-pic')).toBeLessThan(one.indexOf('B-0405'))
    // owb-fl-lm10 row 24: Undo wears ↻ (P rotate-ccw, the Steps window's Back), not ↩.
    expect(one).toContain('lucide-rotate-ccw')
    expect(one).not.toContain('lucide-undo-2')
    const give = draw(createElement(UndoBar, { model: { entry: { kind: 'give', code: 'B-0405', from: 'Person 1', to: 'Person 2', assignment: { id: 'a1', version: 1 }, backTo: 'p1', pic }, busy: false, said: null }, onUndo: () => undefined, onClose: () => undefined }))
    expect(give).toContain('fw-bk-undo-pic')
    const many = draw(createElement(UndoBar, { model: { entry: { kind: 'move', groupIds: ['g1'], code: null, count: 3, from: null, to: deptOf(QUALITY, 'en'), toReady: false, pic }, busy: false, said: null }, onUndo: () => undefined, onClose: () => undefined }))
    expect(many).not.toContain('fw-bk-undo-pic')
  })

  it('the Steps window: a worker reads who changes the route; a leader has Change the route; back asks why in three taps', () => {
    const base: StepsWindowModel = { open: true, title: 'Steps · B-0431', state: 'ready', mode: 'steps', one: { rows: rowsOf(route(3)), offRoute: false }, many: null, leader: false, canRoute: false, whyTo: null, route: null, said: null, done: [], busy: false }
    // The window itself draws only in a browser (the DS Modal waits for hydration): its body and its foot are drawn here.
    const both = (model: StepsWindowModel, locale: (typeof LOCALES)[number] = 'en') => draw(createElement(StepsBody, { model, onAction: () => undefined }), locale) + draw(createElement(StepsFoot, { model, onAction: () => undefined }), locale)
    for (const locale of LOCALES) expect(both(base, locale).match(/(?:^|[\s>"])(?:steps|route|stepBar|state)\.[a-zA-Z]+/)?.[0] ?? null).toBeNull()
    const worker = both(base)
    expect(worker).toContain('Only the team leader changes the route.')
    expect(worker).toContain('It is here')
    expect(both({ ...base, leader: true, canRoute: true })).toContain('Change the route')
    const why = both({ ...base, leader: true, mode: 'why', whyTo: { dept: deptOf(CUTTING, 'en'), ready: false, name: 'Cutting' } })
    for (const words of ['Work again', 'Moved by mistake', 'Other']) expect(why).toContain(words)
  })
})

describe('owb-fl-lm7 — the route window\'s "for whom" (P/fsteps.js fsEditModal)', () => {
  const draw = (model: RouteEditorModel) => renderToString(createElement(I18nProvider, { locale: 'en', messages: messagesFor('en', ['floor', 'floor-basket']) }, createElement(RouteEditorView, { model, onAction: () => undefined })))
  const base: RouteEditorModel = { view: routeViewOf(route(2), EMPTY_DRAFT, 'en'), draft: EMPTY_DRAFT, scopes: ['one', 'order'], chosen: 0, addOpen: false, departments: [], added: [], own: false, busy: false }

  it('"All baskets of the order (2)": the count of the order\'s baskets beside the words', () => {
    const html = draw({ ...base, orderCount: 2 })
    expect(html).toContain('Only this basket')
    expect(html).toMatch(/All baskets of the order(?:<!-- -->)? <bdi>\(2\)<\/bdi>/)
  })

  it('no count known: the words alone (as before)', () => {
    const html = draw({ ...base, orderCount: null })
    expect(html).toContain('All baskets of the order')
    expect(html).not.toMatch(/All baskets of the order[^<]*<bdi>/)
  })
})

describe('owr-s5-f2 — a route change\'s steps for My record (P fsteps.js:101, prod.js:259 stepsWord)', () => {
  it('the kept steps in order, the added departments before the last step, the last; a skipped step is left out', async () => {
    const { routeStepsOf } = await import('./model')
    const dept = (id: string, no: number, shortName: string) => ({ id, no, shortName }) as unknown as import('../../../lib/department/model').Department
    const step = (operationId: string, d: ReturnType<typeof dept>, skipped = false) => ({ operationId, dept: d, departmentId: d.id ?? null, name: operationId, skipped, added: false })
    const view = { ahead: [step('op-4', dept('d-4', 4, 'Stitching')), step('op-5', dept('d-5', 5, 'Quality'), true)], last: step('op-6', dept('d-6', 6, 'Packing')), changed: true, canSave: true }
    const extra = dept('d-3', 3, 'Patch & print')
    expect(routeStepsOf(view, ['d-3'], (id) => (id === 'd-3' ? extra : null))).toEqual([
      { no: 4, name: 'Stitching', id: 'd-4' },
      { no: 3, name: 'Patch & print', id: 'd-3' },
      { no: 6, name: 'Packing', id: 'd-6' },
    ])
    expect(routeStepsOf({ ...view, last: null }, ['d-unknown'], () => null)).toEqual([{ no: 4, name: 'Stitching', id: 'd-4' }])
  })
})
