import { readFileSync } from 'node:fs'
import { createElement, type ReactElement } from 'react'
import { renderToString } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import { FloorWordsProvider } from '../lib/floor-words/provider'
import type { FloorLocale } from '../lib/i18n/locales'
import { CATALOGUE, messagesFor, placeholdersOf, URDU } from '../lib/i18n/messages'
import { I18nProvider } from '../lib/i18n/provider'
import type { BasketStep } from './basket/api'
import { basketRead, CUTTING, PACKING, PATCH, PATTERN, QUALITY, route, STITCHING } from './basket/fixtures'
import { DepartmentPickWindow, DepartmentTiles, type DepartmentPickModel } from './basket/home/view/DepartmentPick'
import { deptEnglishOf, deptOf, viewOf } from './basket/model'
import { StepDot } from './basket/parts'
import { offRouteOf, stepRowsOf } from './basket/steps/model'
import { StepsBody, StepsWindowView, type StepsWindowModel } from './basket/steps/view/StepsWindowView'
import { HELP_CALL_NAMED, helpCallName } from './tasks/incident/model'

/**
 * owr-s5-n1 — two floor fixes of look17b (design/order-workflow-rest-2026-11-29/look/S5.md § look17b; the prototype P/js):
 *   L17b-N1  the Steps window's "Not on its route" from the basket's OWN place on its route (P/fsteps.js:63 `on`, P/core.js:39 onRoute),
 *            never from the reader's department;
 *   S5-8     an Urdu floor's leftovers (L17b-2): the small English line under the department tiles and the Steps rows (P/floor.js:127,
 *            P/fsteps.js:30 sNameL), and Urdu words for the hidden "Department N:", the windows' Close and the incident's help button.
 * Written, run at the end (Owner rule "checks only at the end").
 */

// The DS Modal opens only in a browser (null until hydrated, then a portal): here it draws in place, with the Close word it was given.
vi.mock('../lib/i18n/ds-parts', async (original) => {
  const actual = await original<typeof import('../lib/i18n/ds-parts')>()
  const { createElement: h } = await import('react')
  const Modal = ({ open, children, labels }: { open: boolean; children?: unknown; labels?: { close?: string } }) =>
    open ? h('section', { role: 'dialog', 'data-close': labels?.close ?? 'none' }, children as never) : null
  return { ...actual, Modal }
})

const src = (path: string): string => readFileSync(new URL(path, import.meta.url), 'utf8')
/** A floor screen drawn as the floor app draws it: the floor's language, Urdu = its drafts over English (the page language English). */
const drawIn = (locale: FloorLocale, node: ReactElement, namespaces: readonly string[] = ['floor', 'floor-basket', 'floor-help2']): string =>
  renderToString(createElement(FloorWordsProvider, { locale, children: createElement(I18nProvider, { locale: locale === 'ur' ? 'en' : locale, messages: messagesFor(locale, [...namespaces]), children: node }) }))
const ur = (namespace: string, key: string): string => URDU[namespace]![key]!
const en = (namespace: string, key: string): string => CATALOGUE.en[namespace]![key]!
/** FloorWords' two lines: the Urdu (as given), then its small English word hidden from a screen reader. */
const pair = (main: string, english: string): string =>
  `<span class="fw-fwords"><span class="fw-fwords-main" lang="ur" dir="rtl">${main}</span><span class="fw-fwords-sub" aria-hidden="true" lang="en" dir="ltr">${english}</span></span>`

// Made-up Urdu names on the fixtures' departments (as the seed's nameI18n.ur).
const CUT_UR = { ...CUTTING, nameI18n: { it: 'Taglio', ur: 'کٹنگ' } }
const STITCH_UR = { ...STITCHING, nameI18n: { it: 'Cucito', ur: 'سلائی' } }

describe('L17b-N1 — "Not on its route" is the basket\'s own place on its route (P/fsteps.js:63, P/core.js:39 onRoute)', () => {
  it('a reader in another department on a basket that IS on its route: no line (the look: Tilde at 4 Stitching on a basket at Design)', () => {
    const view = viewOf(basketRead({ here: { departmentId: 'dept-7', sameDepartment: false, onRoute: false, takeHereOperationId: null } }))!
    // the old rule read the reader's department and said "Not on its route" here
    expect(!view.here.onRoute && view.here.departmentId !== null).toBe(true)
    expect(offRouteOf(view.route.steps, view.place.operationId)).toBe(false)
  })

  it('a basket whose place step is not a live step of its route: the line (a step the route does not hold, or one skipped for it)', () => {
    expect(offRouteOf(route(3), 'op-9')).toBe(true)
    const skipped: BasketStep[] = route(3).map((step) => (step.operationId === 'op-5' ? { ...step, state: 'SKIPPED' } : step))
    expect(offRouteOf(skipped, 'op-5')).toBe(true)
  })

  it('on its route: its place step, each of them; Ready to ship (no place step) is on it', () => {
    for (const step of route(3)) expect(offRouteOf(route(3), step.operationId), step.operationId).toBe(false)
    expect(offRouteOf(route(6), null)).toBe(false)
  })

  it('the Steps window takes the line from the basket\'s place, never from the reader\'s department (`here`)', () => {
    const container = src('./basket/steps/StepsWindow.tsx')
    expect(container).toContain('offRoute: offRouteOf(one.route.steps, one.place.operationId)')
    expect(container).not.toContain('one.here.onRoute')
  })

  it('drawn: the line only when the basket stands off its route', () => {
    const steps = route(3)
    const base: StepsWindowModel = { open: true, title: 'Steps · B-0431', state: 'ready', mode: 'steps', one: { rows: stepRowsOf(steps, 'en'), offRoute: offRouteOf(steps, 'op-4') }, many: null, leader: false, canRoute: false, whyTo: null, route: null, said: null, done: [], busy: false }
    const words = en('floor-basket', 'stepBar.offRoute')
    expect(drawIn('en', createElement(StepsBody, { model: base, onAction: () => undefined }))).not.toContain(words)
    expect(drawIn('en', createElement(StepsBody, { model: { ...base, one: { rows: base.one!.rows, offRoute: offRouteOf(steps, 'op-9') } }, onAction: () => undefined }))).toContain(words)
  })
})

describe('S5-8 (1) — the small English line under the department tiles and the Steps rows (P/floor.js:127, P/fsteps.js:30 sNameL)', () => {
  const urdu = [CUT_UR, STITCHING].map((look) => deptOf(look, 'ur')!)
  const english = [CUT_UR, STITCHING].map((look) => deptOf(look, 'en')!)

  it('deptEnglishOf: on an Urdu floor a department with an Urdu name has its English short name; one with none (English shown) has none', () => {
    expect(deptEnglishOf('ur', urdu, english)).toEqual({ 'dept-2': 'Cutting' })
  })

  it('deptEnglishOf: Italian and English floors have no second line', () => {
    for (const locale of ['it', 'en']) expect(deptEnglishOf(locale, [CUT_UR, STITCHING].map((look) => deptOf(look, locale)!), english), locale).toEqual({})
  })

  it('a department tile in Urdu: "2 · کٹنگ" (number and name each isolated) over its small "Cutting"; a department with no Urdu name one line', () => {
    const model: DepartmentPickModel = { current: null, open: true, departments: urdu, stations: null, problem: null, busy: false, english: deptEnglishOf('ur', urdu, english) }
    const html = drawIn('ur', createElement(DepartmentTiles, { model, onAction: () => undefined }))
    expect(html).toContain(`<span class="fw-dpick-name">${pair('<bdi>2</bdi> · <bdi>کٹنگ</bdi>', 'Cutting')}</span>`)
    expect(html).toContain('<span class="fw-dpick-name"><bdi>4</bdi> · <bdi>Stitching</bdi></span>')
  })

  it('the tiles in Italian and English: one line, as before (owr-s5-39\'s markup)', () => {
    for (const locale of ['it', 'en'] as const) {
      const depts = [CUT_UR, STITCHING].map((look) => deptOf(look, locale)!)
      const html = drawIn(locale, createElement(DepartmentTiles, { model: { current: null, open: true, departments: depts, stations: null, problem: null, busy: false, english: deptEnglishOf(locale, depts, english) }, onAction: () => undefined }))
      expect(html, locale).not.toContain('fw-fwords')
      expect(html, locale).toContain(`<span class="fw-dpick-name"><bdi>2</bdi> · <bdi>${locale === 'it' ? 'Taglio' : 'Cutting'}</bdi></span>`)
    }
  })

  const steps = (): BasketStep[] => route(3).map((step) => ({ ...step, department: step.department?.id === 'dept-2' ? CUT_UR : step.department?.id === 'dept-4' ? STITCH_UR : step.department }))
  const stepsModel = (locale: FloorLocale): StepsWindowModel => {
    const looks = [PATTERN, CUT_UR, PATCH, STITCH_UR, QUALITY, PACKING]
    return { open: true, title: 'Steps · B-0431', state: 'ready', mode: 'steps', one: { rows: stepRowsOf(steps(), locale), offRoute: false }, many: null, leader: false, canRoute: false, whyTo: null, route: null, said: null, done: [], busy: false, english: deptEnglishOf(locale, looks.map((look) => deptOf(look, locale)!), looks.map((look) => deptOf(look, 'en')!)) }
  }

  it('a Steps row in Urdu: the Urdu name over its small English short name; "Ready to ship" in two lines; a step with no Urdu name one', () => {
    const html = drawIn('ur', createElement(StepsBody, { model: stepsModel('ur'), onAction: () => undefined }))
    expect(html).toContain(pair('کٹنگ', 'Cutting'))
    expect(html).toContain(pair('سلائی', 'Stitching'))
    expect(html).toContain(pair(ur('floor-basket', 'state.READY'), en('floor-basket', 'state.READY')))
    expect(html).toContain('<span class="fw-bk-sr-w"><span>Packing</span></span>')
  })

  it('the Steps rows in Italian and English: one line, as before', () => {
    for (const locale of ['it', 'en'] as const) expect(drawIn(locale, createElement(StepsBody, { model: stepsModel(locale), onAction: () => undefined })), locale).not.toContain('fw-fwords')
  })

  it('the row\'s two lines stand at its start (P v2.css:1228 `.enw{text-align:right}` right to left); the tile\'s stay centred', () => {
    expect(src('./basket/basket.css')).toContain('.fw-bk-sr-w .fw-fwords {\n  align-items: flex-start;\n  text-align: start;\n}')
  })

  it('the containers give the views the map from the same departments read in the words\' base (English for Urdu)', () => {
    expect(src('./basket/steps/StepsWindow.tsx')).toContain('const english = useMemo(() => deptEnglishOf(locale, departments, inBase), [locale, departments, inBase])')
    expect(src('./frame/phone-head.ts')).toContain('const english = useMemo(() => deptEnglishOf(locale, departments, inBase), [locale, departments, inBase])')
  })
})

describe('S5-8 (2) — Urdu words for what an Urdu floor still said in English (L17b-2 (2))', () => {
  it('the hidden "Department 4:" of a Steps row: the floor\'s Urdu word; Italian and English the department catalogue\'s, as before', () => {
    const dot = (locale: FloorLocale) => drawIn(locale, createElement(StepDot, { dept: deptOf(STITCHING, locale)!, ready: false }))
    expect(dot('ur')).toContain(`<span class="nds-vh">${ur('floor-basket', 'dept.number').replace('{no}', '4')}</span>`)
    expect(dot('en')).toContain('<span class="nds-vh">Department 4:</span>')
    expect(dot('it')).toContain('<span class="nds-vh">Reparto 4:</span>')
  })

  it('the step bar and the dock\'s chip say it the same way (one hook, parts.tsx useDeptNumberWords)', () => {
    for (const file of ['./basket/page/view/StepBar.tsx', './basket/dock/BasketDock.tsx']) {
      expect(src(file), file).toContain('const numberWords = useDeptNumberWords()')
      expect(src(file), file).not.toContain("t('chip.number'")
    }
  })

  it('a floor window\'s Close in Urdu (the Modal\'s own `labels`): the floor\'s word; Italian and English the catalogue\'s (none given)', () => {
    const pick: DepartmentPickModel = { current: null, open: true, departments: [deptOf(STITCHING, 'en')!], stations: null, problem: null, busy: false }
    const window = (locale: FloorLocale) => drawIn(locale, createElement(DepartmentPickWindow, { model: pick, onAction: () => undefined }))
    expect(window('ur')).toContain(`data-close="${ur('floor-help2', 'window.close')}"`)
    for (const locale of ['it', 'en'] as const) expect(window(locale), locale).toContain('data-close="none"')
    const steps: StepsWindowModel = { open: true, title: 'Steps · B-0431', state: 'ready', mode: 'steps', one: { rows: stepRowsOf(route(3), 'ur'), offRoute: false }, many: null, leader: false, canRoute: false, whyTo: null, route: null, said: null, done: [], busy: false }
    expect(drawIn('ur', createElement(StepsWindowView, { model: steps, onAction: () => undefined }))).toContain(`data-close="${ur('floor-help2', 'window.close')}"`)
  })

  it('the windows look17b read pass it: Department, Steps, Problem / Ask, Photo (the camera window and its offline window)', () => {
    for (const file of ['./basket/home/view/DepartmentPick.tsx', './basket/steps/view/StepsWindowView.tsx', './basket/help/view/HelpWindowView.tsx', './basket/help/view/MediaWindow.tsx', './basket/photo/PhotoTile.tsx']) {
      expect(src(file), file).toContain('const labels = useFloorWindowLabels()')
      expect(src(file), file).toContain('labels={labels}')
    }
  })

  const type = (code: string, labelI18n: Record<string, string> = {}) => ({ code, labelIt: code === 'TEAM_LEADER' ? 'Capo reparto' : 'Sicurezza', labelEn: code === 'TEAM_LEADER' ? 'Team leader' : 'Safety', labelI18n })
  const urduT = (key: string) => `ur:${key}`

  it('the incident\'s help button on an Urdu floor: the floor\'s Urdu name of the call, where the site names it in no Urdu', () => {
    expect([...HELP_CALL_NAMED]).toEqual(['SAFETY', 'TEAM_LEADER'])
    expect(helpCallName(type('TEAM_LEADER'), 'en', urduT)).toBe('ur:emergency.callName.TEAM_LEADER')
    expect(helpCallName(type('SAFETY'), 'en', urduT)).toBe('ur:emergency.callName.SAFETY')
  })

  it('the site\'s own words otherwise: its own Urdu name first, another call, an Italian / English floor', () => {
    expect(helpCallName(type('TEAM_LEADER', { ur: 'سپروائزر' }), 'en', urduT)).toBe('سپروائزر')
    expect(helpCallName({ ...type('TEAM_LEADER'), code: 'SHIFT_LEAD', labelEn: 'Shift lead' }, 'en', urduT)).toBe('Shift lead')
    expect(helpCallName(type('TEAM_LEADER'), 'en', null)).toBe('Team leader')
    // Fix round 21 Dec (FR-4, R3 F1): the old standard "Capo reparto" (the Floor supervisor's name) says the team leader's own name;
    // a site's own Italian stays.
    expect(helpCallName(type('TEAM_LEADER'), 'it', null)).toBe('Capo squadra')
    expect(helpCallName({ ...type('TEAM_LEADER'), labelIt: 'Responsabile di linea' }, 'it', null)).toBe('Responsabile di linea')
    // The button stands also where the site has no kind of call for a person hurt: then with the floor's own word for it.
    expect(src('./tasks/incident/Incident.tsx')).toContain("const label = helpType ? helpCallName(helpType, locale, urdu) : ti('emergency.callName.SAFETY')")
  })

  it('the words: in English, Italian and Urdu, the same {placeholders}; Urdu letters in the drafts', () => {
    const keys = [
      ['floor-basket', 'dept.number'],
      ['floor-incident', 'emergency.callName.SAFETY'],
      ['floor-incident', 'emergency.callName.TEAM_LEADER'],
    ] as const
    for (const [namespace, key] of keys) {
      const words = { en: messagesFor('en', [namespace])[namespace]![key]!, it: messagesFor('it', [namespace])[namespace]![key]!, ur: ur(namespace, key) }
      for (const [locale, text] of Object.entries(words)) expect(text, `${locale} ${namespace} ${key}`).toBeTruthy()
      expect(words.ur, key).toMatch(/[؀-ۿ]/)
      expect(placeholdersOf(words.it), key).toEqual(placeholdersOf(words.en))
      expect(placeholdersOf(words.ur), key).toEqual(placeholdersOf(words.en))
    }
  })
})
