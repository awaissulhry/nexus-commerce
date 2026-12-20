import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createElement } from 'react'
import { describe, expect, it } from 'vitest'
import { fixedDepartments } from '../../../../../lib/department/model'
import { departmentWordsFor } from '../../../../../lib/department/words'
import { LOCALES } from '../../../../../lib/i18n/locales'
import { CATALOGUE } from '../../../../../lib/i18n/messages'
import { render, textOf } from '../../../../../lib/record-thread/parts/testing'
import { RouteView, type RouteViewModel } from '../view/RouteView'
import { routeRouting } from './api'
import { CUSTOMER_ROUTE, DEPT_ROWS, demoRouteRouting, MODEL_ROUTE } from './fixtures'
import {
  answerOf,
  chosenRouteOf,
  deptLooksOf,
  forWhomOf,
  freshDepartmentsOf,
  mayOpenBuilder,
  problemKeyOf,
  routeAnswerOf,
  routeChipsOf,
  routeEditHeld,
  routeLineOf,
  routeRowsOf,
  ruleNotesOf,
  rulesOfChosen,
  stepDepartment,
  totalMinutesOf,
  type RouteEditFacts,
} from './model'

/**
 * owb-pd6 step 6.1 (S4; design plan § 5u, § 5v) — the Route tab's model: the chips come from the revision's routes, the steps table of
 * the chosen route (department chip by id, else by number), the minutes of one piece, the rules as notes, and the builder's doors:
 * held on a RELEASED revision with words ("Start revision n to change the route"), never open without product.routing.manage.
 * Written, not run (Owner rule: checks at the end). Made-up data only.
 */

const HERE = dirname(fileURLToPath(import.meta.url))
const fixed = fixedDepartments(departmentWordsFor('en'))
const looks = deptLooksOf(DEPT_ROWS, 'en')
const words = (locale: (typeof LOCALES)[number]) => CATALOGUE[locale]['products-route'] ?? {}
const has = (locale: (typeof LOCALES)[number], key: string) => key in words(locale) || (`${key}_one` in words(locale) && `${key}_other` in words(locale))

const facts = (over: Partial<RouteEditFacts> = {}): RouteEditFacts => ({
  manage: true,
  styleStatus: 'ACTIVE',
  revision: { revision: 3, status: 'DRAFT' },
  draft: null,
  highest: 3,
  busy: false,
  departments: 'ready',
  ...over,
})

describe('the chips come from the routes', () => {
  it('"Product route" first, then one chip per model or customer route, the chosen one pressed', () => {
    const routing = demoRouteRouting()
    expect(routeChipsOf(routing, null).map((chip) => [chip.kind, chip.name, chip.pressed])).toEqual([
      ['PRODUCT', '', true],
      ['MODEL', 'With molded sliders', false],
      ['CUSTOMER', 'Brand Alpha checks twice', false],
    ])
    expect(routeChipsOf(routing, CUSTOMER_ROUTE.id).map((chip) => chip.pressed)).toEqual([false, false, true])
    expect(routeChipsOf(routing, CUSTOMER_ROUTE.id)[2]!.party).toEqual({ id: 'party-alpha', code: 'ALPHA', name: 'Brand Alpha' })
  })

  it('before the server\'s routes wave (no `routes`) only the product\'s route; a chosen route that is gone falls back to it', () => {
    const before = demoRouteRouting({ routes: undefined })
    expect(routeChipsOf(before, null).map((chip) => chip.kind)).toEqual(['PRODUCT'])
    expect(chosenRouteOf(before, MODEL_ROUTE.id)).toBeNull()
    expect(routeChipsOf(before, MODEL_ROUTE.id)[0]!.pressed).toBe(true)
  })

  it('the read keeps working on today\'s answer: no rules, no routes, no department on a step', () => {
    const today = { routing: { revision: { id: 'r', revision: 2, status: 'RELEASED', version: 4 }, editable: false, steps: [{ id: 's', seq: 10, code: 'CUC-MAN', name: 'Sleeves', workCentreKind: 'SEWING', standardMinutes: '17', extra: 'unknown field' }] } }
    const parsed = routeRouting.parse(today.routing)
    expect(parsed.routes).toBeUndefined()
    expect(routeRowsOf(parsed, null, looks, fixed)).toEqual([{ no: 1, dept: null, name: 'Sleeves', minutes: '17' }])
  })

  it('who the chosen route is for, and the answer line', () => {
    expect(forWhomOf(null)).toEqual({ key: 'routes.forProduct' })
    expect(forWhomOf(MODEL_ROUTE)).toEqual({ key: 'routes.forModel' })
    expect(forWhomOf(CUSTOMER_ROUTE)).toEqual({ key: 'routes.forCustomer', params: { customer: 'ALPHA · Brand Alpha' } })
    expect(forWhomOf({ ...MODEL_ROUTE, party: { id: 'p', code: 'BETA', name: 'Brand Beta' } })).toEqual({ key: 'routes.forModelOnly', params: { customer: 'BETA · Brand Beta' } })
    expect(answerOf(demoRouteRouting())).toEqual([
      { key: 'routes.answerSteps', params: { count: 6 } },
      { key: 'routes.answerOthers', params: { count: 2 } },
    ])
    expect(answerOf(demoRouteRouting({ routes: [] }))).toHaveLength(1)
  })
})

describe('the steps table', () => {
  it('the product\'s route: its steps in order, each with its department chip and minutes; the minutes of one piece', () => {
    const rows = routeRowsOf(demoRouteRouting(), null, looks, fixed)
    expect(rows.map((row) => [row.no, row.dept?.shortName, row.minutes])).toEqual([
      [1, 'Pattern', '30'],
      [2, 'Cutting', '40'],
      [3, 'Patch & print', '40.5'],
      [4, 'Stitching', '60'],
      [5, 'Quality', '15'],
      [6, 'Packing', '8'],
    ])
    expect(totalMinutesOf(rows)).toBe('193.5')
  })

  it('a model or customer route: its own steps; a department may be there twice; a step without minutes is left out of the sum', () => {
    const rows = routeRowsOf(demoRouteRouting(), CUSTOMER_ROUTE, looks, fixed)
    expect(rows.map((row) => row.dept?.no)).toEqual([2, 4, 5, 5, 6])
    expect(totalMinutesOf(rows)).toBe('125')
    expect(totalMinutesOf([{ minutes: null }, { minutes: '' }])).toBeNull()
    expect(totalMinutesOf([{ minutes: '0.1' }, { minutes: '0.2' }])).toBe('0.3')
  })

  it('a department by its id, else by its number (the rows, then the fixed table of the nine), else none', () => {
    expect(stepDepartment(looks, 'dept-8', 8, fixed)?.shortName).toBe('Molding')
    expect(stepDepartment([], 'dept-8', 8, fixed)?.shortName).toBe('Molding')
    expect(stepDepartment(looks, 'gone', 40, fixed)).toBeNull()
    expect(stepDepartment(looks, null, null, fixed)).toBeNull()
  })

  it('the departments in the factory\'s ONE order, with what the builder asks (kind, on the floor, closed, version)', () => {
    expect(looks.map((look) => look.dept.shortName)).toEqual(['Design', 'Pattern', 'Cutting', 'Molding', 'Patch & print', 'Stitching', 'Assembly', 'Quality', 'Packing'])
    expect(looks.find((look) => look.id === 'dept-6')).toMatchObject({ kind: 'PACKING', floorReady: true, closed: false, version: 1 })
    expect(deptLooksOf([{ ...DEPT_ROWS[0]!, status: 'CLOSED' }], 'en')[0]!.closed).toBe(true)
  })
})

describe('the rules as notes', () => {
  it('errors and warnings of the chosen route become words; a code this web does not know says so plainly', () => {
    const routing = demoRouteRouting({ rules: { errors: ['LAST_NOT_PACKING', 'SOMETHING_NEW'], warnings: ['NO_QUALITY', 'LATER'] } })
    expect(ruleNotesOf(rulesOfChosen(routing, null))).toEqual({ errors: ['rule.LAST_NOT_PACKING', 'rule.other'], warnings: ['rule.NO_QUALITY', 'rule.otherWarning'] })
    expect(ruleNotesOf(rulesOfChosen(routing, MODEL_ROUTE))).toEqual({ errors: [], warnings: ['rule.NO_QUALITY'] })
    expect(ruleNotesOf(undefined)).toEqual({ errors: [], warnings: [] })
  })
})

describe('the builder\'s doors: who, and why not', () => {
  it('a draft revision with the right: nothing holds the builder', () => {
    expect(routeEditHeld(facts())).toBeNull()
    expect(mayOpenBuilder(facts())).toBe(true)
  })

  it('no builder without product.routing.manage (the designer and sales never open it): held with words', () => {
    expect(routeEditHeld(facts({ manage: false }))).toEqual({ key: 'held.noRight' })
    expect(mayOpenBuilder(facts({ manage: false }))).toBe(false)
    // The right wins over every other reason: the person learns first that it is not theirs.
    expect(routeEditHeld(facts({ manage: false, revision: { revision: 2, status: 'RELEASED' } }))).toEqual({ key: 'held.noRight' })
  })

  it('a RELEASED revision is read only: "Start revision n to change the route", or the draft that is open', () => {
    expect(routeEditHeld(facts({ revision: { revision: 2, status: 'RELEASED' }, highest: 2 }))).toEqual({ key: 'held.released', params: { revision: 2, next: 3 } })
    expect(routeEditHeld(facts({ revision: { revision: 2, status: 'RELEASED' }, draft: { revision: 3 } }))).toEqual({ key: 'held.draftOpen', params: { revision: 2, draft: 3 } })
    expect(mayOpenBuilder(facts({ revision: { revision: 2, status: 'RELEASED' } }))).toBe(false)
    for (const locale of LOCALES) expect(words(locale)['held.released'], locale).toContain('{next}')
  })

  it('an archived product, a write running, the departments not read: each holds with its words', () => {
    expect(routeEditHeld(facts({ styleStatus: 'ARCHIVED' }))).toEqual({ key: 'held.archived' })
    expect(routeEditHeld(facts({ busy: true }))).toEqual({ key: 'held.busy' })
    expect(routeEditHeld(facts({ departments: 'reading' }))).toEqual({ key: 'held.departmentsReading' })
    expect(routeEditHeld(facts({ departments: 'failed' }))).toEqual({ key: 'held.departmentsFailed' })
    expect(routeEditHeld(facts({ revision: null }))).toEqual({ key: 'held.noRevision' })
  })

  it('a failed call is a problem key, never the API\'s English', () => {
    expect(problemKeyOf({ kind: 'forbidden' })).toBe('problem.forbidden')
    expect(problemKeyOf({ kind: 'conflict' })).toBe('problem.conflict')
    expect(problemKeyOf({ kind: 'unavailable' })).toBe('problem.offline')
    expect(problemKeyOf(new Error('boom'))).toBe('problem.unavailable')
  })
})

describe('owb-pd-lm4: the line on top, the routes answer, the new departments (prototype prodOpsTab)', () => {
  const routing = demoRouteRouting()
  it('the line names the product route: "6 steps in the product’s route." and the departments with arrows, plus the other routes', () => {
    const line = routeLineOf(routeRowsOf(routing, null, looks, fixed), 2)
    expect(line.lead).toEqual({ key: 'routes.lineSteps', params: { count: 6 } })
    expect(line.path).toBe('Pattern → Cutting → Patch & print → Stitching → Quality → Packing')
    expect(line.others).toEqual({ key: 'routes.lineOthers', params: { count: 2 } })
    expect(routeLineOf([], 0)).toEqual({ lead: { key: 'routes.lineEmpty' }, path: '', others: null })
  })
  it('the answer: the product’s route goes through all six; a model skips Patch & print and Quality and has one step more; a customer’s route', () => {
    expect(routeAnswerOf(null, routeRowsOf(routing, null, looks, fixed), fixed)).toEqual({ strong: { key: 'routes.answerProduct' }, name: null, rest: [{ key: 'routes.answerProductFor' }, { key: 'routes.all' }] })
    const model = routeAnswerOf(MODEL_ROUTE, routeRowsOf(routing, MODEL_ROUTE, looks, fixed), fixed)
    expect(model.name).toBe('With molded sliders')
    expect(model.rest).toEqual([{ key: 'routes.answerModel' }, { key: 'routes.skips', params: { departments: 'Patch & print, Quality' } }])
    const customer = routeAnswerOf(CUSTOMER_ROUTE, routeRowsOf(routing, CUSTOMER_ROUTE, looks, fixed), fixed)
    expect(customer.rest[0]).toEqual({ key: 'routes.answerCustomer', params: { customer: 'Brand Alpha' } })
  })
  it('a department not on the floor’s six is a new department (once), from its look', () => {
    expect(freshDepartmentsOf(routeRowsOf(routing, MODEL_ROUTE, looks, fixed), looks).map((dept) => dept.shortName)).toEqual(['Molding'])
    expect(freshDepartmentsOf(routeRowsOf(routing, null, looks, fixed), looks)).toEqual([])
  })
})

describe('the face draws its model', () => {
  const ready = (over: Partial<RouteViewModel> = {}): RouteViewModel => {
    const routing = demoRouteRouting()
    const rows = routeRowsOf(routing, null, looks, fixed)
    return {
      state: 'ready',
      problem: null,
      chips: routeChipsOf(routing, null),
      chosen: null,
      rows,
      total: totalMinutesOf(rows),
      notes: ruleNotesOf(routing.rules),
      line: routeLineOf(rows, 2),
      answer: routeAnswerOf(null, rows, fixed),
      fresh: [],
      lock: null,
      held: null,
      start: null,
      busy: false,
      actProblem: null,
      ...over,
    }
  }
  const actions = { onChoose: () => undefined, onEdit: () => undefined, onNew: () => undefined, onTakeOut: () => undefined, onRetry: () => undefined }

  it('chips, the steps with their department chips, the minutes of one piece, the doors, who decides the route', () => {
    const html = render(createElement(RouteView, { model: ready(), actions }))
    const text = textOf(html)
    for (const part of ['6 steps in the product’s route.', 'Pattern → Cutting → Patch & print → Stitching → Quality → Packing.', 'The product’s route.', 'Every order uses it, if no other route is chosen.', 'It goes through every floor department from 1 to 6.', 'Which route', 'With molded sliders', 'Brand Alpha checks twice', 'Edit this route…', 'New route…', '193.5 minutes for one piece.', 'Who decides the route', '1 · The product', '3 · One order line', 'When']) expect(text, part).toContain(part)
    // owb-pd-lm4: the step is a flag (the department's icon and the step's number); the department is its name.
    expect(html.match(/class="fw-rt-flag /g)?.length).toBe(6)
    expect(html).toContain('aria-pressed="true"')
    // "Take out" only for a chosen model or customer route.
    expect(text).not.toContain('Take out')
    expect(textOf(render(createElement(RouteView, { model: ready({ chosen: MODEL_ROUTE }), actions })))).toContain('Take out')
  })

  it('a released revision: the doors stay and say why; ONE lock line (owb-pd-lm4: the prototype\'s words, the band starts the revision)', () => {
    const held = { key: 'held.released', params: { revision: 2, next: 3 } }
    const html = render(createElement(RouteView, { model: ready({ held, start: { next: 3 }, lock: { revision: 2 } }), actions: { ...actions, onStartRevision: () => undefined } }))
    expect(html).toContain('aria-disabled="true"')
    expect(textOf(html)).toContain('Revision 2 is released: it is frozen. Start the next revision to change it.')
  })

  it('owr-s4-11 (look SP-9 / W70): the steps table spans the card — this tab\'s own classes, never the record thread\'s; "Which route" 34 px pills', () => {
    const html = render(createElement(RouteView, { model: ready({ lock: { revision: 2 } }), actions }))
    for (const own of ['fw-rtv-body', 'fw-rtv-scroll', 'fw-rtv-lock', 'fw-rtv-chip']) expect(html, own).toContain(`class="${own}"`)
    for (const thread of ['fw-rt-body', 'fw-rt-scroll', 'fw-rt-lock', 'fw-rt-chip']) expect(html, thread).not.toContain(`class="${thread}"`)
    const css = readFileSync(join(HERE, 'route.css'), 'utf8')
    expect(css).not.toMatch(/^\.fw-rt-(body|scroll|lock|chip)(?![\w-])/m)
    expect(css).toMatch(/\.fw-rt-chips \.nds-fchip \{\s*height: 34px;\s*padding: 0 13px;/)
    expect(readFileSync(join(HERE, '../view/RouteView.tsx'), 'utf8')).not.toContain('size="md"')
  })

  it('a new department: its tag in the table and the note at the end', () => {
    const molding = looks.find((look) => look.dept.shortName === 'Molding')!.dept
    const text = textOf(render(createElement(RouteView, { model: ready({ fresh: [molding], rows: [{ no: 1, dept: molding, name: '', minutes: '6' }] }), actions })))
    expect(text).toContain('new department')
    expect(text).toContain('Molding is a new department.')
  })

  it('no office around (the design index): one quiet line, no doors; in Italian too, with no key left on screen', () => {
    for (const locale of LOCALES) {
      const html = render(createElement(RouteView, { model: { ...ready(), state: 'outside' }, actions }), locale)
      expect(textOf(html)).not.toMatch(/\b(routes|held|action|who|col|rule)\.[a-zA-Z]/)
      expect(html).not.toContain('Edit this route')
    }
  })
})

describe('words and looks', () => {
  it('products-route has the same keys in it and en', () => {
    expect(Object.keys(words('it')).sort()).toEqual(Object.keys(words('en')).sort())
  })

  it('every key the Route tab names exists in both languages', () => {
    const sources = ['model.ts', 'RouteContainer.tsx', '../view/RouteView.tsx'].map((file) => readFileSync(join(HERE, file), 'utf8')).join('\n')
    const keys = [...sources.matchAll(/['"`]((?:routes|col|rule|action|held|who|more|common|problem)\.[A-Za-z_.]+[A-Za-z_])['"`]/g)].map((match) => match[1]!)
    // The tab itself reads the products catalogue with `t` and this one with `tr`.
    const tab = [...readFileSync(join(HERE, '../view/RoutingTab.tsx'), 'utf8').matchAll(/\btr\(\s*'([\w.]+)'/g)].map((match) => match[1]!)
    const named = [...new Set([...keys, ...tab, 'rule.TOO_FEW', 'rule.LAST_NOT_PACKING', 'rule.DEPARTMENT_CLOSED', 'rule.NO_QUALITY'])]
    expect(named.length).toBeGreaterThan(30)
    for (const locale of LOCALES) expect(named.filter((key) => !has(locale, key)), locale).toEqual([])
  })

  it('layout only, DS tokens only, the room decides (container queries, no media query)', () => {
    const css = readFileSync(join(HERE, 'route.css'), 'utf8')
    expect(css).not.toMatch(/#[0-9a-f]{3,8}\b|rgba?\(|hsla?\(/i)
    expect(css).toContain('@container sec (min-width: 900px)')
    expect(css).not.toContain('@media')
  })
})

// owr-s4-6b (S5's ask, shared-asks 2026-11-29 23:11; S4's yes 23:29): ONE hint line under Instructions — how a line of the instructions
// becomes a floor step (the floor's checklist reads `[ ] CODE words`, `[o]`, `[p]`; factory-domain production/checklists).
describe('the Instructions window: how a line becomes a floor step', () => {
  it('ONE hint line under the field (only where the instructions are typed), its words in both languages', () => {
    const tab = readFileSync(join(HERE, '../view/RoutingTab.tsx'), 'utf8')
    expect(tab.match(/t\('routing\.instructionsMarks'\)/g)?.length).toBe(1)
    const dialog = tab.slice(tab.indexOf('function InstructionsDialog'), tab.indexOf('function SubcontractCell'))
    expect(dialog.indexOf("t('routing.instructionsMarks')")).toBeGreaterThan(dialog.indexOf("hint={t('routing.instructionsHint')}"))
    // owr-s4-17 (moved pin): the Save button's held words have their own ") : (" (`busy ? t('held.busy') : (step.instructions ?? '')`); the
    // read-only branch is the LAST one, before the plain paragraph of the instructions
    expect(dialog.indexOf("t('routing.instructionsMarks')")).toBeLessThan(dialog.lastIndexOf(') : ('))
    expect(dialog.lastIndexOf(') : (')).toBeLessThan(dialog.indexOf("<p>{step.instructions ?? '—'}</p>"))
    expect(CATALOGUE.en['products']?.['routing.instructionsMarks']).toBe('[ ] CODE words = a step to tick · [o] = may stay open · [p] = needs a photo')
    expect(CATALOGUE.it['products']?.['routing.instructionsMarks']).toBe('[ ] CODICE parole = un passo da spuntare · [o] = può restare aperto · [p] = serve una foto')
  })
})

// owr-s4-14b (look SP-9 / W70; lead 68 § 7.4 names a closed More for Compliance / Patterns / Versions): the Route tab's closed "More: the
// depth of n steps" — kept, why: an existing feature, nothing is lost. None of its facts shows elsewhere on the tab (the route face draws
// department, flag and minutes only); it holds the minutes strip, scan points, side-by-side groups, outside workshops, machines,
// instructions and the routing in depth, with their writes.
describe('the closed More of the Route tab stays (kept, why)', () => {
  it('the More holds the steps\' depth the route face never draws, and says why it stays', () => {
    const tab = readFileSync(join(HERE, '../view/RoutingTab.tsx'), 'utf8')
    const more = tab.slice(tab.indexOf("<Disclosure summary={tr('more.summary', { count: routing.steps.length })}>"), tab.indexOf('</Disclosure>'))
    for (const part of ['<MetricStrip', "t('routing.col.scanned')", "t('routing.col.parallel')", "t('routing.col.subcontracted')", "t('routing.col.machine')", '<DepthSection']) expect(more, part).toContain(part)
    expect(tab).toContain('owr-s4-14b (look SP-9 / W70): kept, why — an')
    const face = ['RouteContainer.tsx', '../view/RouteView.tsx'].map((file) => readFileSync(join(HERE, file), 'utf8')).join('\n')
    for (const absent of [/scanned|scanPoint/i, /subcontract/i, /parallelGroup/, /instructions/i]) expect(face, String(absent)).not.toMatch(absent)
  })
})

// owr-s4-15b (look SP-9 / W70; design prod.js:273 the steps table, :274 Who decides, v2.css:883 `.kv dd`, :888 `table.lt2`): the step rows
// 38 px, the Department column a fifth in (where the design's starts), the design's head; Who decides' words at the value weight.
describe('owr-s4-15b — the Route tab\'s table and Who decides as the design', () => {
  const css = () => readFileSync(join(HERE, 'route.css'), 'utf8')
  it('SP-9: step rows 38 px, 13 px words, the design\'s padding and bold 11.5 px head; the Step column 20 % wide', () => {
    expect(css()).toMatch(/\.fw-rt-table tbody tr \{\s*height: 38px;\s*\}/)
    expect(css()).toMatch(/\.fw-rt-table \{[^}]*font-size: var\(--nds-font-size-base\);/)
    expect(css()).toMatch(/\.fw-rt-table td \{\s*padding: var\(--nds-space-8\) var\(--nds-space-10\);/)
    expect(css()).toMatch(/\.fw-rt-table th \{[^}]*font-size: var\(--nds-font-size-xs-plus\);\s*font-weight: var\(--nds-font-weight-bold\);/)
    expect(css()).toMatch(/\.fw-rt-no \{\s*width: 20%;/)
    expect(css()).not.toMatch(/\.fw-rt-no \{\s*width: 4\.5rem;/)
  })
  it('SP-9: Who decides — each level\'s words at the design\'s value weight (600)', () => {
    expect(css()).toMatch(/\.fw-rt-who \.nds-kv dd \{[^}]*font-weight: var\(--nds-font-weight-semibold\);/)
    expect(readFileSync(join(HERE, '../view/RouteView.tsx'), 'utf8')).toContain('<div className="fw-rt-who">')
  })
  // owr-s4-20c (look round 4 SP-9 / W70, phone 390: one fact a row; design prod.js:274 `kv`, v2.css:893 phone `.kv{grid-template-columns:1fr 1fr}`)
  it('SP-9 / W70 (owr-s4-20c): Who decides — two facts a row on a phone (never one), four where the section is wide', () => {
    expect(css()).toMatch(/\.fw-rt-who \{\n {2}display: grid;\n {2}grid-template-columns: repeat\(2, minmax\(0, 1fr\)\);/)
    expect(css()).toMatch(/@container sec \(min-width: 900px\) \{\n {2}\.fw-rt-who \{\n {4}grid-template-columns: repeat\(4, minmax\(0, 1fr\)\);/)
    expect(css()).not.toMatch(/\.fw-rt-who \{\n {2}display: grid;\n {2}grid-template-columns: minmax\(0, 1fr\);/)
  })
})
