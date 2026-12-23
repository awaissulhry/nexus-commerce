import { readFileSync } from 'node:fs'
import { createElement } from 'react'
import { renderToString } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import type { Department } from '../lib/department/model'
import { CATALOGUE, messagesFor, URDU } from '../lib/i18n/messages'
import { I18nProvider } from '../lib/i18n/provider'
import { QUALITY, route, STITCHING } from './basket/fixtures'
import { deptOf } from './basket/model'
import { RouteEditorView, type RouteEditorModel } from './basket/route/view/RouteEditorView'
import { addableOf, EMPTY_DRAFT, routeViewOf } from './basket/steps/model'
import { StepsBody, type StepsWindowModel } from './basket/steps/view/StepsWindowView'

/**
 * owr-s5-16 (S5 look leftovers, look/S5.md rows W-4, W-6, W-19, W-83, W-90, W-94, W-95; written, not run — Owner rule) — the basket page
 * and its windows' small parts as the prototype draws them:
 *   W-6     the team leader's Pause on another worker's basket (basket.vitest), the server's pause for them (terminal PG)
 *   W-6/19  no basket picture: the Problem and Ask windows show the floor's no-picture mark (the shirt), never an empty grey square
 *   W-83    Show the place with no picture: the shirt behind the nine places; no second Close at the foot (P has the × only)
 *   W-94    Change all on an order: "Steps · <order number>"; the chips "Stitching 1" (a space)
 *   W-95    Add a step offers only what the site can do (the read's `addable`); none → no Add a step
 *   W-90    a held red tile in dark keeps its red; Save the note strong (handover.vitest); the words field focused (here: Tell the office)
 *   W-4     the department window: the worker's words (the leader's sentence for a leader); "Skip to content" in the floor's language;
 *           the no-network words name no tablet
 * Made-up data only.
 */

const src = (path: string): string => readFileSync(new URL(path, import.meta.url), 'utf8')
const css = src
const words = (locale: 'en' | 'it' | 'ur', namespace: string, key: string): string | undefined => (locale === 'ur' ? URDU[namespace] : CATALOGUE[locale][namespace])?.[key]
const draw = (element: ReturnType<typeof createElement>) => renderToString(createElement(I18nProvider, { locale: 'en', messages: messagesFor('en', ['floor', 'floor-basket']) }, element))

describe('W-6, W-19, W-83: a basket with no picture', () => {
  it('the Problem and Ask windows draw the shirt mark in the picture square (P basketPic always draws a garment)', () => {
    const view = src('./basket/help/view/HelpWindowView.tsx')
    // PR-14 (#3336): a stored picture is drawn by StoreImage (an <img>, never an expired address); no picture still draws the shirt.
    expect(view).toContain('{model.basket.picture ? <StoreImage src={model.basket.picture} alt="" /> : <Shirt className="fw-h2-nopic" />}')
    const sheet = css('./basket/help/help2.css')
    expect(sheet).toContain('.fw-h2-basket-pic > .fw-h2-nopic {')
  })

  it('Show the place: the shirt behind the nine places, and the window closes by its × only (no foot Close)', () => {
    const spot = src('./basket/help/view/SpotWindow.tsx')
    expect(spot).toContain('{picture ? <StoreImage src={picture} alt="" /> : <Shirt className="fw-h2-nopic" aria-hidden />}') // PR-14 (#3336)
    expect(spot).not.toContain('footer=')
    expect(spot).not.toContain("t('window.close')")
    const sheet = css('./basket/help/help2.css')
    const mark = sheet.slice(sheet.indexOf('.fw-h2-spots > .fw-h2-nopic {'), sheet.indexOf('}', sheet.indexOf('.fw-h2-spots > .fw-h2-nopic {')))
    expect(mark).toContain('pointer-events: none;')
    expect(mark).toContain('position: absolute;')
  })
})

describe('W-94: Change all on an order', () => {
  it('the window says the order\'s number (the customer\'s code only when the read named none); the leader\'s home hands it over', () => {
    const steps = src('./basket/steps/StepsWindow.tsx')
    expect(steps).toContain("const orderWord = target.kind === 'order' ? target.number || target.label : ''")
    expect(steps).toContain("tb('steps.title', { code: orderWord })")
    expect(src('./leader/LeaderHome.tsx')).toContain('number: group.order.number ?? null')
  })

  it('the department chips read "Stitching 1": the name, a space, the count', () => {
    const stitching = deptOf(STITCHING, 'en')!
    const quality = deptOf(QUALITY, 'en')!
    const model: StepsWindowModel = {
      open: true,
      title: 'Steps · SEED-SO-0100',
      state: 'ready',
      mode: 'steps',
      one: null,
      many: {
        rows: [],
        baskets: [
          { bundleId: 'bnd-1', code: 'B-0405', here: stitching, chosen: true },
          { bundleId: 'bnd-2', code: 'B-0406', here: quality, chosen: true },
        ],
        choice: { mode: 'all' },
        at: [
          { id: 'dept-4', dept: stitching, count: 1 },
          { id: 'dept-5', dept: quality, count: 1 },
        ],
        chosen: 2,
      },
      leader: true,
      canRoute: false,
      whyTo: null,
      route: null,
      said: null,
      done: [],
      busy: false,
    }
    const html = draw(createElement(StepsBody, { model, onAction: () => undefined }))
    expect(html).toMatch(/>Stitching<\/span> <bdi>1<\/bdi>/)
    expect(html).toMatch(/>Quality<\/span> <bdi>1<\/bdi>/)
  })
})

describe('W-95: Add a step offers only what the site can do', () => {
  const dept = (no: number, name: string, extra: Partial<Department> = {}): Department => ({ no, tone: 'slate', icon: 'circle', name, shortName: name, id: `dept-${no}`, ...extra })
  const ALL = [dept(2, 'Cutting'), dept(3, 'Patch & print'), dept(5, 'Quality'), dept(9, 'Assembly', { closed: true }), { ...dept(7, 'Design'), id: null }]

  it('the open departments every basket\'s read names; a read that names none leaves the open ones (as before)', () => {
    expect(addableOf(ALL, [['dept-2', 'dept-5']]).map((one) => one.no)).toEqual([2, 5])
    expect(addableOf(ALL, [['dept-2', 'dept-5'], ['dept-5']]).map((one) => one.no)).toEqual([5])
    expect(addableOf(ALL, [undefined]).map((one) => one.no)).toEqual([2, 3, 5])
    expect(addableOf(ALL, []).map((one) => one.no)).toEqual([2, 3, 5])
    expect(addableOf(ALL, [[]])).toEqual([])
    // A closed department or one with no server id is never offered, whatever the read says.
    expect(addableOf(ALL, [['dept-9']])).toEqual([])
  })

  it('the route window: none to add → no Add a step (never a tile Save would refuse); some → Add a step', () => {
    const base: RouteEditorModel = { view: routeViewOf(route(2), EMPTY_DRAFT, 'en'), draft: EMPTY_DRAFT, scopes: [], chosen: 0, addOpen: false, departments: [], added: [], own: false, busy: false }
    const label = CATALOGUE.en['floor-basket']!['route.addStep']!
    expect(draw(createElement(RouteEditorView, { model: base, onAction: () => undefined }))).not.toContain(label)
    expect(draw(createElement(RouteEditorView, { model: { ...base, departments: [dept(5, 'Quality')] }, onAction: () => undefined }))).toContain(label)
    const open = draw(createElement(RouteEditorView, { model: { ...base, departments: [dept(5, 'Quality')], addOpen: true }, onAction: () => undefined }))
    expect(open.match(/fw-bk-dtile/g)?.length).toBe(1)
  })

  it('the web reads `route.addable` from the basket read (optional: an older answer offers the open ones)', () => {
    expect(src('./basket/api.ts')).toContain('addable: z.array(z.string()).optional()')
    expect(src('./basket/steps/StepsWindow.tsx')).toContain('departments: addableOf(departments, one ? [one.route.addable] : chosen.map((basket) => basket.addable)),')
  })
})

describe('W-90, W-91: the held red tiles in dark, the words field focused', () => {
  it('a held red tile in dark: the dashed line and the words in red on the window\'s ground (light keeps the grey)', () => {
    const sheet = css('./basket/basket.css')
    const dark = sheet.slice(sheet.indexOf(":root.dark .fw-bk-red[aria-disabled='true'].nds-floor-btn {"), sheet.indexOf('}', sheet.indexOf(":root.dark .fw-bk-red[aria-disabled='true'].nds-floor-btn {")))
    expect(dark).toContain('border-color: var(--nds-danger-strong);')
    expect(dark).toContain('color: var(--nds-danger-text);')
    expect(dark).toContain('background: transparent;')
    expect(sheet).toContain(":root.dark .fw-bk-red[aria-disabled='true'].nds-floor-btn .nds-floor-icon {\n  color: var(--nds-danger-strong);\n}")
  })

  it('Tell the office: "A few words" takes the focus when the window opens (the DS Modal focuses `data-autofocus`)', () => {
    expect(src('./me/view/TellOfficeWindow.tsx')).toMatch(/<Input id="fw-me-tell-words"[^>]*data-autofocus/)
  })
})

describe('W-4: the department window, the skip link, the no-network words', () => {
  it('a worker reads the worker\'s words (P/floor.js:128 deptNote + deptTest); a team leader the leader\'s sentence', () => {
    // Pin moved (owr-s5-40 step 2d): the line is the floor's two-line word (fw: Urdu above its small English word; one word in it / en).
    expect(src('./basket/home/view/DepartmentPick.tsx')).toContain("fw(model.leader ? 'dept.note' : 'dept.noteWorker')")
    expect(words('en', 'floor-basket', 'dept.noteWorker')).toBe('Tap the department where you work now.') // what to do, for who really changes the department (it is no test)
    expect(words('en', 'floor-basket', 'dept.note')).toBe('This device stands in one department. Tap to change it.') // pin moved (fix round 21 Dec, FR-4 R3 #11): true on a tablet and on a phone
    for (const locale of ['it', 'ur'] as const) expect(words(locale, 'floor-basket', 'dept.noteWorker'), locale).toBeTruthy()
    // Both hosts of the window say who reads it.
    expect(src('./basket/home/home-kit.ts')).toContain("leader: me?.permissions.includes('floor.lead') ?? false")
    expect(src('./frame/PhoneHeadHost.tsx')).toContain('useDepartmentPickWith({ api, online, sessionEnded, locale, person, leader, warehouse }')
  })

  it('"Skip to content" speaks the floor\'s language (the frame sets the root link\'s words, and puts them back when it leaves)', () => {
    const frame = src('./frame/view/FloorFrameView.tsx')
    expect(frame).toContain("const skipWords = t('frame.skip')")
    expect(frame).toContain("document.querySelector<HTMLAnchorElement>('body > a.fw-skip')")
    expect(frame).toContain('link.textContent = before')
    expect(words('en', 'floor', 'frame.skip')).toBe('Skip to content')
    expect(words('it', 'floor', 'frame.skip')).toBe('Vai al contenuto')
    expect(words('ur', 'floor', 'frame.skip')).toBeTruthy()
  })

  it('the no-network words name no tablet: the same words on a phone and on a tablet', () => {
    expect(words('en', 'floor', 'frame.offline')).toBe('No network. Your work is saved on this device.')
    expect(words('en', 'floor', 'frame.offline')).not.toMatch(/tablet|phone/i)
    expect(words('it', 'floor', 'frame.offline')).not.toMatch(/tablet|telefono/i)
    expect(words('ur', 'floor', 'frame.offline')).not.toContain('ٹیبلٹ')
  })
})
