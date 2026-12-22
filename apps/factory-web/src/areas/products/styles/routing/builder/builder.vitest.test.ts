import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createElement } from 'react'
import { describe, expect, it } from 'vitest'
import { LOCALES } from '../../../../../lib/i18n/locales'
import { CATALOGUE } from '../../../../../lib/i18n/messages'
import { render, textOf } from '../../../../../lib/record-thread/parts/testing'
import { DEPT_ROWS } from '../route/fixtures'
import { deptLooksOf } from '../route/model'
import type { RouteSource, RouteTemplate } from './api'
import {
  addStep,
  builderProblems,
  copyOptionsOf,
  copySteps,
  copyStepsOf,
  endIndexFor,
  flowOrderOf,
  kindOfLooks,
  lineBody,
  LINE_STEPS_MAX,
  minutesInputOf,
  minutesOut,
  moveStep,
  paletteOf,
  productBody,
  refusalOf,
  removeStep,
  reorderSteps,
  routeBody,
  routeProblems,
  saveHeldOf,
  setForWhom,
  setMinutes,
  setName,
  setReason,
  startBuilder,
  stepRowsOf,
  templateHeldOf,
  type BuilderState,
} from './model'
import { RouteBuilderBody, type BuilderViewModel } from './view/RouteBuilder'

/**
 * owb-pd6 step 6.2 (S4; design plan § 5w; prototype prod.js rbAdd, rbDrop, rbMove, rbUp, rbDown, rbDel, rbCopy, rbErrors, rbSave) — the
 * route builder's model: add (with + before a last Packing; a drop at its place), move, take out, copy, the rule codes (the server's:
 * TOO_FEW, LAST_NOT_PACKING, DEPARTMENT_CLOSED; NO_QUALITY a note), the save bodies (the product route keeps each kept step's
 * `stepId`), and a line's exception needs its reason. Written, not run (Owner rule). Made-up data only.
 */

const HERE = dirname(fileURLToPath(import.meta.url))
const looks = deptLooksOf(DEPT_ROWS, 'en')
const kindOf = kindOfLooks(looks)
const words = (locale: (typeof LOCALES)[number]) => CATALOGUE[locale]['products-route'] ?? {}
const has = (locale: (typeof LOCALES)[number], key: string) => key in words(locale) || (`${key}_one` in words(locale) && `${key}_other` in words(locale))

/** The product route of today: Pattern → Cutting → Patch & print → Stitching → Quality → Packing, its steps kept. */
const leather = (): BuilderState =>
  startBuilder('product', [
    { stepId: 'step-0', departmentId: 'dept-1', minutes: '30.000' },
    { stepId: 'step-1', departmentId: 'dept-2', minutes: '40' },
    { stepId: 'step-2', departmentId: 'dept-3', minutes: '40.5' },
    { stepId: 'step-3', departmentId: 'dept-4', minutes: '60' },
    { stepId: 'step-4', departmentId: 'dept-5', minutes: '15' },
    { stepId: 'step-5', departmentId: 'dept-6', minutes: null },
  ])
const ids = (state: BuilderState) => state.steps.map((step) => step.departmentId)
const codes = (state: BuilderState) => builderProblems(state, looks).errors.map((issue) => issue.code)

describe('the start', () => {
  it('the product route keeps its steps\' ids and shows their minutes plainly; other modes keep no step id', () => {
    const state = leather()
    expect(state.steps.map((step) => step.stepId)).toEqual(['step-0', 'step-1', 'step-2', 'step-3', 'step-4', 'step-5'])
    expect(state.steps.map((step) => step.minutes)).toEqual(['30', '40', '40.5', '60', '15', ''])
    expect(state.steps.every((step) => !step.fresh)).toBe(true)
    expect(startBuilder('route', [{ stepId: 'x', departmentId: 'dept-1', minutes: '1' }]).steps[0]!.stepId).toBeUndefined()
    expect(startBuilder('new', [{ departmentId: 'dept-1', minutes: null }], { fresh: true }).steps[0]!.fresh).toBe(true)
  })

  it('minutes: the server\'s decimal as the field shows it, and what is sent', () => {
    expect([minutesInputOf('12.500'), minutesInputOf('8'), minutesInputOf(null), minutesInputOf('x')]).toEqual(['12.5', '8', '', ''])
    expect([minutesOut(''), minutesOut(' 12 '), minutesOut('12,5'), minutesOut('-1'), minutesOut('1e3')]).toEqual([undefined, '12', '12.5', null, null])
  })
})

describe('add, move, take out', () => {
  it('+ puts a department at the end, but before a last Packing (Packing itself goes last)', () => {
    expect(endIndexFor(leather(), 'dept-5', kindOf)).toBe(5)
    const twice = addStep(leather(), 'dept-5', kindOf)
    expect(ids(twice)).toEqual(['dept-1', 'dept-2', 'dept-3', 'dept-4', 'dept-5', 'dept-5', 'dept-6'])
    expect(twice.steps[5]).toMatchObject({ fresh: true, minutes: '' })
    expect(twice.steps[5]!.stepId).toBeUndefined()
    expect(ids(addStep(leather(), 'dept-6', kindOf)).slice(-2)).toEqual(['dept-6', 'dept-6'])
    // A department may be there twice: the keys stay one per row.
    expect(new Set(twice.steps.map((step) => step.key)).size).toBe(twice.steps.length)
  })

  it('a drop at a row\'s place puts it there', () => {
    expect(ids(addStep(leather(), 'dept-8', kindOf, 0))[0]).toBe('dept-8')
    expect(ids(addStep(leather(), 'dept-8', kindOf, 99)).at(-1)).toBe('dept-8')
  })

  it('a step moves anywhere (free order: ↑ ↓, Alt+↑ / Alt+↓, a drag); out of range changes nothing', () => {
    const moved = moveStep(leather(), 4, 1)
    expect(ids(moved)).toEqual(['dept-1', 'dept-5', 'dept-2', 'dept-3', 'dept-4', 'dept-6'])
    expect(moved.steps[1]!.stepId).toBe('step-4')
    expect(moveStep(leather(), 0, -1)).toEqual(leather())
    expect(moveStep(leather(), 5, 6)).toEqual(leather())
  })

  it('the sortable list\'s order is taken only when it holds exactly the route\'s keys', () => {
    const state = leather()
    const keys = state.steps.map((step) => step.key)
    expect(ids(reorderSteps(state, [...keys].reverse()))[0]).toBe('dept-6')
    expect(reorderSteps(state, keys.slice(1))).toBe(state)
    expect(reorderSteps(state, [keys[0]!, keys[0]!, ...keys.slice(2)])).toBe(state)
  })

  it('take a step out; minutes per step', () => {
    expect(ids(removeStep(leather(), 2))).toEqual(['dept-1', 'dept-2', 'dept-4', 'dept-5', 'dept-6'])
    expect(removeStep(leather(), 9)).toEqual(leather())
    expect(setMinutes(leather(), 0, '33').steps[0]!.minutes).toBe('33')
  })

  it('"Start from a copy" replaces the steps with new rows (no step is kept)', () => {
    const copied = copySteps(leather(), [
      { departmentId: 'dept-7', minutes: '4' },
      { departmentId: 'dept-8', minutes: null },
      { departmentId: 'dept-5', minutes: '5' },
      { departmentId: 'dept-6', minutes: '2' },
    ])
    expect(ids(copied)).toEqual(['dept-7', 'dept-8', 'dept-5', 'dept-6'])
    expect(copied.steps.every((step) => step.fresh && step.stepId === undefined)).toBe(true)
    expect(productBody(copied, 7).steps.every((step) => !('stepId' in step))).toBe(true)
  })

  it('the departments to add: the open ones in the factory\'s order, with how often each is in the route', () => {
    const palette = paletteOf(addStep(leather(), 'dept-5', kindOf), looks, new Set(['dept-9']))
    expect(palette.map((row) => row.dept.shortName)).toEqual(['Design', 'Pattern', 'Cutting', 'Molding', 'Patch & print', 'Stitching', 'Assembly', 'Quality', 'Packing'])
    expect(palette.find((row) => row.id === 'dept-5')!.count).toBe(2)
    expect(palette.find((row) => row.id === 'dept-9')!.fresh).toBe(true)
    // owr-s4-11 (look SP-10, prototype DEPTS `fresh`): every department that is not on the floor says "new", as the Route tab does
    expect(palette.filter((row) => row.fresh).map((row) => row.dept.shortName)).toEqual(['Design', 'Molding', 'Assembly'])
    expect(paletteOf(leather(), looks, new Set(['dept-1'])).find((row) => row.id === 'dept-1')!.fresh).toBe(true)
    const closed = deptLooksOf(DEPT_ROWS.map((row) => (row.id === 'dept-8' ? { ...row, status: 'CLOSED' as const } : row)), 'en')
    expect(paletteOf(leather(), closed, new Set()).some((row) => row.id === 'dept-8')).toBe(false)
  })
})

describe('the rules (the server\'s codes)', () => {
  it('two steps or more; the last step is Packing; no quality check is a note, not a stop', () => {
    expect(routeProblems([], looks).errors).toEqual(['TOO_FEW', 'LAST_NOT_PACKING'])
    expect(routeProblems([{ departmentId: 'dept-6', fresh: true }], looks).errors).toEqual(['TOO_FEW'])
    expect(routeProblems(leather().steps, looks)).toEqual({ errors: [], warnings: [] })
    const molded = copySteps(leather(), [{ departmentId: 'dept-7' }, { departmentId: 'dept-8' }, { departmentId: 'dept-6' }])
    expect(routeProblems(molded.steps, looks)).toEqual({ errors: [], warnings: ['NO_QUALITY'] })
    expect(codes(moveStep(leather(), 5, 0))).toEqual(['LAST_NOT_PACKING'])
  })

  it('a closed department may not come in new; one the route already had stays', () => {
    const closed = deptLooksOf(DEPT_ROWS.map((row) => (row.id === 'dept-3' ? { ...row, status: 'CLOSED' as const } : row)), 'en')
    expect(routeProblems(leather().steps, closed).errors).toEqual([])
    expect(routeProblems(addStep(leather(), 'dept-3', kindOfLooks(closed)).steps, closed).errors).toEqual(['DEPARTMENT_CLOSED'])
  })

  it('the window\'s own: minutes that are not a number, a step with no department, a new route\'s name and customer', () => {
    expect(codes(setMinutes(leather(), 1, 'ten'))).toEqual(['MINUTES_BAD'])
    expect(codes(startBuilder('product', [{ departmentId: null, minutes: null }, { departmentId: 'dept-6', minutes: null }]))).toEqual(['NO_DEPARTMENT'])
    const fresh = startBuilder('new', leather().steps, { fresh: true })
    expect(codes(fresh)).toEqual(['NAME_NEEDED'])
    expect(codes(setForWhom(setName(fresh, 'With sliders'), 'CUSTOMER', null))).toEqual(['CUSTOMER_NEEDED'])
    expect(codes(setForWhom(setName(fresh, 'With sliders'), 'CUSTOMER', 'party-alpha'))).toEqual([])
  })

  it('the notes: no quality check, a department two times in a row, steps without minutes', () => {
    const notes = builderProblems(copySteps(leather(), [{ departmentId: 'dept-2' }, { departmentId: 'dept-2' }, { departmentId: 'dept-6' }]), looks).notes
    expect(notes.map((issue) => issue.code)).toEqual(['NO_QUALITY', 'TWICE_IN_A_ROW', 'NO_MINUTES'])
    expect(notes[1]!.words).toEqual({ key: 'builder.note.twice', params: { name: 'Cutting' } })
    expect(notes[2]!.words).toEqual({ key: 'builder.note.noMinutes', params: { count: 3 } })
    // Every step has its minutes: nothing is said. The route of a structure has no minutes of its own.
    expect(builderProblems({ ...leather(), steps: leather().steps.map((step) => ({ ...step, minutes: '10' })) }, looks).notes).toEqual([])
    expect(builderProblems({ ...leather(), mode: 'structure', steps: leather().steps.map((step) => ({ ...step, minutes: '' })) }, looks).notes).toEqual([])
  })

  it('Save is held by the first error, in words; a save running holds it too', () => {
    expect(saveHeldOf(leather(), looks, false)).toBeNull()
    expect(saveHeldOf(removeStep(leather(), 5), looks, false)).toEqual({ key: 'rule.LAST_NOT_PACKING' })
    expect(saveHeldOf(leather(), looks, true)).toEqual({ key: 'held.busy' })
  })
})

describe('one order line needs its reason', () => {
  const line = () => startBuilder('line', [{ departmentId: 'dept-7', minutes: '4' }, { departmentId: 'dept-8', minutes: '6' }, { departmentId: 'dept-5', minutes: '5' }, { departmentId: 'dept-6', minutes: '2' }])
  it('without a reason Save is held with words; with one it saves', () => {
    expect(codes(line())).toEqual(['REASON_NEEDED'])
    expect(saveHeldOf(line(), looks, false)).toEqual({ key: 'builder.error.REASON_NEEDED' })
    expect(saveHeldOf(setReason(line(), '   '), looks, false)).toEqual({ key: 'builder.error.REASON_NEEDED' })
    expect(saveHeldOf(setReason(line(), 'The customer sends the finished shells'), looks, false)).toBeNull()
  })
  it('the line\'s body: the steps, the reason, the line\'s version when it has one', () => {
    const state = setReason(line(), ' The customer sends the finished shells ')
    expect(lineBody(state, 3)).toEqual({ version: 3, steps: [{ departmentId: 'dept-7', minutes: '4' }, { departmentId: 'dept-8', minutes: '6' }, { departmentId: 'dept-5', minutes: '5' }, { departmentId: 'dept-6', minutes: '2' }], reason: 'The customer sends the finished shells' })
    expect('version' in lineBody(state, null)).toBe(false)
  })
})

describe('what is sent', () => {
  it('the product route keeps each kept step\'s stepId (its depth survives); a new step has none; empty minutes are left out', () => {
    const state = setMinutes(addStep(removeStep(leather(), 2), 'dept-5', kindOf), 0, '31')
    const body = productBody(state, 7)
    expect(body.version).toBe(7)
    expect(body.steps).toEqual([
      { stepId: 'step-0', departmentId: 'dept-1', minutes: '31' },
      { stepId: 'step-1', departmentId: 'dept-2', minutes: '40' },
      { stepId: 'step-3', departmentId: 'dept-4', minutes: '60' },
      { stepId: 'step-4', departmentId: 'dept-5', minutes: '15' },
      { departmentId: 'dept-5' },
      { stepId: 'step-5', departmentId: 'dept-6' },
    ])
  })

  it('a model route is for any customer (no party); a customer route names its customer', () => {
    const fresh = setName(startBuilder('new', leather().steps, { fresh: true }), '  With sliders  ')
    expect(routeBody(fresh)).toMatchObject({ name: 'With sliders', kind: 'MODEL', partyId: null })
    expect(routeBody(setForWhom(fresh, 'CUSTOMER', 'party-alpha'))).toMatchObject({ kind: 'CUSTOMER', partyId: 'party-alpha' })
    expect(routeBody(setForWhom(setForWhom(fresh, 'CUSTOMER', 'party-alpha'), 'MODEL', 'party-alpha')).partyId).toBeNull()
  })
})

describe('ready-made routes and "Start from a copy"', () => {
  const templates: RouteTemplate[] = [
    { id: 'tpl-1', name: 'Leather garment', steps: [{ departmentId: 'dept-1', number: 1, minutes: null }, { departmentId: 'dept-6', number: 6, minutes: null }], status: 'OPEN', version: 1 },
    { id: 'tpl-2', name: 'Molded part', steps: [{ departmentId: 'dept-7', number: 7, minutes: null }, { departmentId: 'dept-8', number: 8, minutes: null }, { departmentId: 'dept-5', number: 5, minutes: null }, { departmentId: 'dept-6', number: 6, minutes: null }], status: 'OPEN', version: 1 },
    { id: 'tpl-3', name: 'Old way', steps: [], status: 'CLOSED', version: 2 },
  ]
  const sources: RouteSource[] = [
    { styleId: 'style-2', code: 'DEMO-KNS-01', name: 'Knee slider, molded', revision: 1, product: templates[1]!.steps, routes: [{ id: 'route-x', name: 'Checked twice', kind: 'MODEL', steps: templates[0]!.steps }] },
  ]

  it('the choices: the OPEN ready-made routes, then each product\'s route and its other routes', () => {
    const options = copyOptionsOf(templates, sources)
    expect(options.templates.map((option) => option.value)).toEqual(['tpl:tpl-1', 'tpl:tpl-2'])
    expect(options.products).toEqual([
      { value: 'prod:style-2', name: 'DEMO-KNS-01 Knee slider, molded', steps: 4 },
      { value: 'var:style-2:route-x', name: 'DEMO-KNS-01 Knee slider, molded · Checked twice', steps: 2 },
    ])
    expect(copyStepsOf('tpl:tpl-2', templates, sources)).toHaveLength(4)
    expect(copyStepsOf('var:style-2:route-x', templates, sources)).toHaveLength(2)
    expect(copyStepsOf('prod:gone', templates, sources)).toBeNull()
  })

  it('"Save as ready-made" needs a route that keeps the rules and a name no other ready-made route has (open or closed)', () => {
    expect(templateHeldOf(leather(), 'Leather, checked twice', templates, looks, false)).toBeNull()
    expect(templateHeldOf(leather(), '  ', templates, looks, false)).toEqual({ key: 'builder.template.nameNeeded' })
    expect(templateHeldOf(leather(), 'molded PART', templates, looks, false)).toEqual({ key: 'builder.template.nameTaken' })
    expect(templateHeldOf(leather(), 'Old way', templates, looks, false)).toEqual({ key: 'builder.template.nameClosed' })
    expect(templateHeldOf(removeStep(leather(), 5), 'New', templates, looks, false)).toEqual({ key: 'rule.LAST_NOT_PACKING' })
  })
})

describe('a refusal in words', () => {
  it('a known code (its own, an issue\'s, the end of an issue\'s path) first, then a rule, then the kind of answer', () => {
    expect(refusalOf({ kind: 'conflict', code: 'conflict', issues: [{ path: 'name/NAME_TAKEN' }] })).toEqual({ key: 'refusal.NAME_TAKEN' })
    expect(refusalOf({ kind: 'invalid', code: 'validation_failed', issues: [{ code: 'NAME_EMPTY' }] })).toEqual({ key: 'refusal.NAME_EMPTY' })
    expect(refusalOf({ kind: 'conflict', code: 'FLOOR_FIXED' })).toEqual({ key: 'refusal.FLOOR_FIXED' })
    expect(refusalOf({ kind: 'invalid', code: 'validation_failed', issues: [{ path: ['steps', 'LAST_NOT_PACKING'] }] })).toEqual({ key: 'rule.LAST_NOT_PACKING' })
    expect(refusalOf({ kind: 'conflict', code: 'conflict' })).toEqual({ key: 'problem.conflict' })
    expect(refusalOf({ kind: 'forbidden', code: 'forbidden' })).toEqual({ key: 'problem.forbidden' })
  })
  // owb-pd8 (pd2 landed): the server's real answers — rules 400 at `refusal/<code>`, NAME_TAKEN 409 by what was saved, the line's codes.
  it('pd2: a rule refused with 400 at refusal/<code> says the rule\'s words', () => {
    for (const code of ['TOO_FEW', 'LAST_NOT_PACKING', 'DEPARTMENT_CLOSED']) expect(refusalOf({ kind: 'invalid', code: 'validation_failed', issues: [{ path: `refusal/${code}`, message: 'x' }] }, 'route')).toEqual({ key: `rule.${code}` })
  })
  it('pd2: NAME_TAKEN 409 says whose name it is — a department, a route of the revision, an open ready-made route', () => {
    const taken = { kind: 'conflict', code: 'conflict', issues: [{ path: 'refusal/NAME_TAKEN', message: 'x' }] }
    expect(refusalOf(taken)).toEqual({ key: 'refusal.NAME_TAKEN' })
    expect(refusalOf(taken, 'route')).toEqual({ key: 'refusal.NAME_TAKEN_ROUTE' })
    expect(refusalOf(taken, 'template')).toEqual({ key: 'refusal.NAME_TAKEN_TEMPLATE' })
  })
  it('pd2: a line\'s refusals — ONLY_PRODUCTION_MANAGER 403, NOT_A_MODEL 400 — in words, in both languages (owr-s4-ec E23: no FROZEN)', () => {
    expect(refusalOf({ kind: 'forbidden', code: 'forbidden', issues: [{ path: 'refusal/ONLY_PRODUCTION_MANAGER' }] }, 'line')).toEqual({ key: 'refusal.ONLY_PRODUCTION_MANAGER' })
    expect(refusalOf({ kind: 'invalid', code: 'validation_failed', issues: [{ path: 'refusal/NOT_A_MODEL' }] }, 'line')).toEqual({ key: 'refusal.NOT_A_MODEL' })
    for (const locale of LOCALES)
      for (const key of ['refusal.NAME_TAKEN_ROUTE', 'refusal.NAME_TAKEN_TEMPLATE', 'refusal.ONLY_PRODUCTION_MANAGER', 'refusal.NOT_A_MODEL', 'builder.error.TOO_MANY'])
        expect(CATALOGUE[locale]['products-route']?.[key], `${locale} ${key}`).toBeTruthy()
  })
})

describe('owb-pd-f1d (pd-f1b): taking out a route an order line picked', () => {
  it('ROUTE_IN_USE 409 is said in its own words, in it and en', () => {
    expect(refusalOf({ kind: 'conflict', code: 'conflict', issues: [{ path: 'refusal/ROUTE_IN_USE', message: 'An order line uses this route.' }] }, 'route')).toEqual({ key: 'refusal.ROUTE_IN_USE' })
    for (const locale of LOCALES) expect(CATALOGUE[locale]['products-route']?.['refusal.ROUTE_IN_USE'], locale).toBeTruthy()
    const container = readFileSync(join(HERE, '../route/RouteContainer.tsx'), 'utf8')
    expect(container).toContain("setActProblem(refusalOf(error, 'route').key)")
  })
})

describe('owb-pd8 (pd2 LINE_EXCEPTION_STEPS_MAX): one line\'s route has at most 50 steps', () => {
  it('51 steps hold Save with words; 50 save', () => {
    const steps = (count: number) => Array.from({ length: count }, (_, index) => ({ departmentId: index === count - 1 ? 'dept-6' : 'dept-5', minutes: '1' }))
    const at = (count: number) => setReason(startBuilder('line', steps(count)), 'Made by hand')
    expect(saveHeldOf(at(51), looks, false)).toEqual({ key: 'builder.error.TOO_MANY', params: { max: LINE_STEPS_MAX } })
    expect(builderProblems(at(50), looks).errors.map((issue) => issue.code)).not.toContain('TOO_MANY')
  })
})

describe('the window draws its model', () => {
  const view = (state: BuilderState, over: Partial<BuilderViewModel> = {}): BuilderViewModel => ({
    mode: state.mode,
    subtitle: 'DEMO-JKT-01 · Demo jacket · the product\'s route',
    palette: paletteOf(state, looks, new Set()),
    steps: stepRowsOf(state, looks),
    total: '193.5',
    errors: builderProblems(state, looks).errors.map((issue) => issue.words),
    notes: builderProblems(state, looks).notes.map((issue) => issue.words),
    copy: { state: 'ready', templates: [], products: [], query: '' },
    route: null,
    line: state.mode === 'line' ? { reason: state.reason } : null,
    template: null,
    save: { held: saveHeldOf(state, looks, false), busy: false, problem: null },
    ...over,
  })
  const actions = {
    onAdd: () => undefined, onDrop: () => undefined, onReorder: () => undefined, onMove: () => undefined, onRemove: () => undefined, onMinutes: () => undefined,
    onCopy: () => undefined, onQuery: () => undefined, onName: () => undefined, onForWhom: () => undefined, onParty: () => undefined, onReason: () => undefined,
    onTemplateName: () => undefined, onSaveTemplate: () => undefined, onTemplateOpen: () => undefined, onSave: () => undefined, onClose: () => undefined,
  }

  it('departments with +, the route with minutes and its buttons; in both languages with no key left', () => {
    for (const locale of LOCALES) {
      const html = render(createElement(RouteBuilderBody, { model: view(leather()), actions }), locale)
      expect(textOf(html)).not.toMatch(/\b(builder|rule|routes|held)\.[a-zA-Z]/)
      expect(html.match(/data-rb-key=/g)?.length).toBe(6)
    }
    const en = textOf(render(createElement(RouteBuilderBody, { model: view(leather()), actions })))
    for (const part of ['Departments', 'The route', 'Start from a copy, then change it', '193.5 minutes for one piece']) expect(en, part).toContain(part)
    // The window's name and its foot (Save the route) are the shell's: the DS dialog draws only in a browser.
    // owr-s4-11 (look SP-10): "Save the route" carries the design's check.
    expect(readFileSync(join(HERE, 'view/RouteBuilder.tsx'), 'utf8')).toContain("act={{ words: t(`builder.save.${model.mode}`), onAct: actions.onSave, held: model.save.held ? say(model.save.held) : null, busy: model.save.busy, icon: <Check size={14} /> }}")
  })

  it('owr-s4-11 (look SP-10, prototype routeBuilder): a department row starts with the "⋯" mark and says "new" off the floor; "Save as ready-made" is solid', () => {
    const source = readFileSync(join(HERE, 'view/RouteBuilder.tsx'), 'utf8')
    expect(source).toContain('<MoreHorizontal size={14} className="fw-rb-grip" aria-hidden />')
    expect(source).not.toContain('GripVertical')
    const html = render(createElement(RouteBuilderBody, { model: view(leather()), actions }))
    expect(html.match(/<li class="fw-rb-dept"/g)?.length).toBe(9)
    // owr-s4-17 (moved pin): a palette row is draggable (`<li class="fw-rb-dept" draggable="true">`, prototype prod.js:318 `class="rb-dept" draggable="true"`) —
    // the row's words start after its opening tag
    const deptRows = html.split('<li class="fw-rb-dept"').slice(1).map((row) => textOf(row.slice(row.indexOf('>') + 1, row.indexOf('</li>'))))
    const newTags = deptRows.filter((text) => text.includes('new'))
    expect(newTags.map((text) => text.split('new')[0]!.trim())).toEqual(['Design', 'Molding', 'Assembly'])
    // the ready-made save: only a running save holds it; a press that cannot save says why under it (the design's sayBad)
    const tpl = { name: '', open: [], closed: [], busy: false, problem: null, done: null }
    const solid = render(createElement(RouteBuilderBody, { model: view(leather(), { template: tpl }), actions }))
    const button = solid.match(/<button[^>]*>(?:(?!<\/button>).)*Save as ready-made/s)?.[0] ?? ''
    expect(button).not.toContain('aria-disabled')
    const said = textOf(render(createElement(RouteBuilderBody, { model: view(leather(), { template: { ...tpl, problem: { key: 'builder.template.nameNeeded' } } }), actions })))
    expect(said).toContain('Type a name for the ready-made route first.')
    const window = readFileSync(join(HERE, 'RouteBuilderWindow.tsx'), 'utf8')
    expect(window).toContain('const refused = templateHeldOf(state, templateName, templates.list, looks, templateBusy)')
    expect(window).toContain('setTemplateProblem(refused)')
    expect(source).toContain("heldReason={model.template.busy ? t('held.busy') : null} onClick={actions.onSaveTemplate}")
  })

  // owr-s4-6b (C3; owr-b-7's OrderedList renderTrailing; prototype prod.js rbDel): was "× inside the step, before ↑ ↓".
  it('a step row reads "flag n · name · [min] min · ↑ ↓ ×": the × that takes the step out stands AFTER ↑ ↓, in the list\'s trailing slot', () => {
    const html = render(createElement(RouteBuilderBody, { model: view(leather()), actions }))
    const rows = html.split('data-nds-reorder-item').slice(1)
    expect(rows).toHaveLength(6)
    for (const [index, row] of rows.entries()) {
      const down = row.indexOf('lucide-arrow-down')
      const out = row.indexOf('aria-label="Take step')
      expect(down, `row ${index + 1}`).toBeGreaterThan(-1)
      expect(out, `row ${index + 1}`).toBeGreaterThan(down)
      // the step's own part (flag, name, minutes) no longer holds the ×
      const content = row.slice(row.indexOf('nds-ordered-list-content'), row.indexOf('lucide-arrow-up'))
      expect(content, `row ${index + 1}`).not.toContain('Take step')
    }
    // A route of one step: nothing to move, still something to take out.
    const one = render(createElement(RouteBuilderBody, { model: view(startBuilder('product', [{ stepId: 'step-5', departmentId: 'dept-6', minutes: '10' }])), actions }))
    expect(one).not.toContain('lucide-arrow-down')
    expect(one.match(/aria-label="Take step 1, /g)?.length).toBe(1)
    expect(readFileSync(join(HERE, 'view/RouteBuilder.tsx'), 'utf8')).toContain('renderTrailing={(key, index) => {')
  })

  // owr-s4-14c (look round 2 SP-10; prototype prod.js:316-321): was "the key hints in ONE ⓘ" and a "Find a product to copy from" field
  // beside the select. The design draws neither.
  it('owr-s4-14c (SP-10): no ⓘ after "n minutes for one piece"; "Start from a copy" is ONE field (the DS Combobox) with the search typed into it', () => {
    const source = readFileSync(join(HERE, 'view/RouteBuilder.tsx'), 'utf8')
    expect(source).not.toContain('DetailPopover')
    expect(source).not.toContain('builder.keys')
    expect(source).not.toContain("t('builder.copy.find')")
    const products = [{ value: 'prod:style-1', name: 'DEMO-JKT-02 · Demo jacket', steps: 6 }]
    const templates = [{ value: 'tpl:t-1', name: 'Molded, checked twice', steps: 4 }]
    const html = render(createElement(RouteBuilderBody, { model: view(leather(), { copy: { state: 'ready', templates, products, query: '' } }), actions }))
    const text = textOf(html)
    expect(text).not.toContain('Keys of the route builder')
    expect(text).not.toContain('Find a product to copy from')
    expect(html).not.toContain('type="search"')
    // ONE field: the Combobox's input, its words "Choose a route to copy…", the room's width (builder.css)
    expect(html.match(/class="nds-combo-in"/g)?.length).toBe(1)
    expect(html).toContain('placeholder="Choose a route to copy…"')
    expect(source).toContain('onInput={(event) => actions.onQuery((event.target as HTMLInputElement).value ?? \'\')}')
    // the choices: the ready-made routes first, each saying its group (a Combobox has no group heads)
    expect(source).toContain("t('builder.copy.inGroup', { group: t('builder.copy.templates')")
    for (const locale of LOCALES) for (const key of ['builder.copy.inGroup', 'builder.copy.none']) expect(has(locale, key), `${locale} ${key}`).toBe(true)
    for (const locale of LOCALES) for (const key of ['builder.keysLabel', 'builder.copy.find']) expect(has(locale, key), `${locale} ${key} is gone`).toBe(false)
    const css = readFileSync(join(HERE, 'builder.css'), 'utf8')
    expect(css).toContain('.fw-rb-copyone .nds-combo {\n  display: flex;\n  width: 100%;')
  })

  it('owr-s4-14c (SP-10, prototype phone): a narrow room keeps the step\'s name whole and puts its ↑ ↓ × on a second line', () => {
    const css = readFileSync(join(HERE, 'builder.css'), 'utf8')
    const narrow = css.slice(css.indexOf('@container fwroom (max-width: 719px)'))
    expect(narrow).toContain('.fw-rb-drop .nds-ordered-list-item {\n    flex-wrap: wrap;')
    expect(narrow).toContain('.fw-rb-drop .nds-ordered-list-content {\n    flex: 1 1 calc(100% - 2.5rem);')
    expect(narrow).toContain('.fw-rb-drop .nds-ordered-list-content + * {\n    margin-inline-start: auto;')
    expect(narrow).toContain('.fw-rb-step .fw-rb-name {\n    overflow: visible;\n    white-space: normal;')
  })

  // owr-s4-14c (S3 look W2-6b; prototype prod.js:313-330 routeBuilder `pl`): the route of an order structure (Production › Order
  // structures › Build the route…). Product mode stays as it is.
  it('owr-s4-14c (W2-6b): a structure\'s route — the foot says "Back" (it goes back to its structure), not Cancel', () => {
    const source = readFileSync(join(HERE, 'view/RouteBuilder.tsx'), 'utf8')
    expect(source).toContain("leave={model.mode === 'structure' ? t('builder.back') : undefined}")
    for (const locale of LOCALES) expect(has(locale, 'builder.back'), `${locale} builder.back`).toBe(true)
    expect(CATALOGUE.en['products-route']?.['builder.back']).toBe('Back')
    expect(CATALOGUE.it['products-route']?.['builder.back']).toBe('Indietro')
  })

  it('owr-s4-14c (W2-6b): a structure\'s route says "the minutes come from each product" — never "No minutes typed yet." or a total', () => {
    const structure = startBuilder('structure', [{ departmentId: 'dept-1', minutes: null }, { departmentId: 'dept-6', minutes: null }])
    for (const locale of LOCALES) {
      const text = textOf(render(createElement(RouteBuilderBody, { model: view(structure, { total: null }), actions }), locale))
      expect(text, locale).toContain(CATALOGUE[locale]['products-route']?.['builder.minutesFromProduct'] ?? '?')
      expect(text, locale).not.toContain(CATALOGUE[locale]['products-route']?.['routes.noMinutes'] ?? '?')
    }
    expect(textOf(render(createElement(RouteBuilderBody, { model: view(structure, { total: '40' }), actions })))).not.toContain('minutes for one piece')
    // product mode stays as it is
    expect(textOf(render(createElement(RouteBuilderBody, { model: view(leather(), { total: null }), actions })))).toContain('No minutes typed yet.')
  })

  // owr-s4-15b (S3 look W2-6b re-shoot; prototype css/v2.css:1334 `.rb-plan .rb-min{display:none}`): no minutes field on a structure's step.
  it('owr-s4-15b (W2-6b): a structure\'s route has NO minutes field on any step; product mode keeps one per step', () => {
    const structure = startBuilder('structure', [{ departmentId: 'dept-1', minutes: null }, { departmentId: 'dept-6', minutes: '12' }])
    const plan = render(createElement(RouteBuilderBody, { model: view(structure), actions }))
    expect(plan).not.toContain('fw-rb-min')
    expect(plan).not.toMatch(/inputmode="decimal"/i) // React 19 writes inputMode: match either case
    const product = render(createElement(RouteBuilderBody, { model: view(leather()), actions }))
    expect(product.match(/fw-rb-min/g)?.length).toBe(leather().steps.length)
    expect(readFileSync(new URL('./view/RouteBuilder.tsx', import.meta.url), 'utf8')).toContain("{model.mode === 'structure' ? null : (")
  })

  it('owr-s4-14c (W2-6b; prototype prod.js:240 DEPTS): a structure\'s route lists the departments in the flow\'s order; product mode keeps the factory\'s order', () => {
    // the seed's order: the three new departments last (their seq after the six of the floor)
    const seeded = deptLooksOf(DEPT_ROWS.map((entry) => ({ ...entry, seq: entry.number })), 'en')
    const names = (mode: 'structure' | 'product') => paletteOf(startBuilder(mode, []), seeded, new Set()).map((row) => row.dept.shortName)
    expect(names('structure')).toEqual(['Design', 'Pattern', 'Cutting', 'Molding', 'Patch & print', 'Stitching', 'Assembly', 'Quality', 'Packing'])
    expect(names('product')).toEqual(['Pattern', 'Cutting', 'Patch & print', 'Stitching', 'Quality', 'Packing', 'Design', 'Molding', 'Assembly'])
    // a department made later follows the flow, in the factory's order
    const later = { ...seeded[0]!, id: 'dept-10', dept: { ...seeded[0]!.dept, no: 10, shortName: 'Laser cutting' } }
    expect(flowOrderOf([later, ...seeded]).map((look) => look.dept.shortName).slice(-2)).toEqual(['Packing', 'Laser cutting'])
  })

  it('a line with no reason: the reason field, and the reason\'s words among what holds Save', () => {
    const state = startBuilder('line', leather().steps)
    const text = textOf(render(createElement(RouteBuilderBody, { model: view(state), actions })))
    expect(text).toContain('Why is this order different?')
    expect(text).toContain('Say why this order is different.')
    // One order line: no "Save as ready-made".
    expect(text).not.toContain('Save as ready-made')
  })
})

describe('words and looks', () => {
  it('every key the builder names exists in both languages', () => {
    const sources = ['model.ts', 'RouteBuilderWindow.tsx', 'view/RouteBuilder.tsx'].map((file) => readFileSync(join(HERE, file), 'utf8')).join('\n')
    const keys = [...sources.matchAll(/['"`]((?:builder|rule|routes|refusal|held|problem)\.[A-Za-z_.]+[A-Za-z_])['"`]/g)].map((match) => match[1]!)
    const built = [
      ...['product', 'route', 'new', 'line'].flatMap((mode) => [`builder.title.${mode}`, `builder.save.${mode}`, `builder.subtitle.${mode}`]),
      ...['NO_DEPARTMENT', 'MINUTES_BAD', 'NAME_NEEDED', 'CUSTOMER_NEEDED', 'REASON_NEEDED'].map((code) => `builder.error.${code}`),
      ...['NAME_EMPTY', 'NAME_TAKEN', 'FLOOR_FIXED', 'CLOSED', 'CODE_TAKEN', 'PRINTED', 'NOT_DRAFT'].map((code) => `refusal.${code}`),
    ]
    const named = [...new Set([...keys, ...built])]
    expect(named.length).toBeGreaterThan(40)
    for (const locale of LOCALES) expect(named.filter((key) => !has(locale, key)), locale).toEqual([])
  })

  it('layout only, DS tokens only; the window\'s room decides (route first in a narrow room)', () => {
    const css = readFileSync(join(HERE, 'builder.css'), 'utf8')
    expect(css).not.toMatch(/#[0-9a-f]{3,8}\b|rgba?\(|hsla?\(/i)
    expect(css).toContain('@container fwroom (min-width: 720px)')
    expect(css).not.toContain('@media')
    expect(css.indexOf("'route'")).toBeLessThan(css.indexOf("'depts'"))
  })
})
