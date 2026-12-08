import { readFileSync } from 'node:fs'
import { createElement, type ComponentType, type ReactElement } from 'react'
import { renderToString } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { fixedDepartments, FIXED_DEPARTMENTS } from '../lib/department/model'
import { departmentUrduWordsFor, departmentWordsFor } from '../lib/department/words'
import { FloorWordsProvider } from '../lib/floor-words/provider'
import { baseLocaleOf, type FloorLocale } from '../lib/i18n/locales'
import { CATALOGUE, catalogueFor, createTranslator, messagesFor, URDU } from '../lib/i18n/messages'
import { I18nProvider } from '../lib/i18n/provider'
import { dayOf } from '../lib/record-thread/parts/time'
import { message as chatMessage, NOW } from './chat/fixtures'
import { rowModelOf, type ChatWords } from './chat/model'
import { designScreen as instructionsScreen } from './tasks/instructions/fixtures'
import { materialName } from './tasks/instructions/model'
import { FLOOR_NAMESPACES } from './tasks/routes'

/**
 * owr-a-gh-floor-words-4 (glitch hunt, the floor's Urdu; lead 43): four floor words that still came in the page's language (`en` under
 * Urdu) — the floor chat's department after a worker's name, Instructions' material names, the cutting room's three planned-roll words
 * (S5's walk fix) and the fixed nine departments' names the floor draws until the departments read answers.
 */

const src = (path: string): string => readFileSync(new URL(path, import.meta.url), 'utf8')
const URDU_LETTERS = /[\u0600-\u06FF]/

describe('owr-a-gh-floor-words-4 — the floor chat names a worker\'s department in the floor\'s language', () => {
  const words = (locale: 'en' | 'it', floorLocale?: FloorLocale): ChatWords => ({ t: createTranslator(locale, catalogueFor(locale, 'floor-chat', 'office')), locale, today: dayOf(NOW), ...(floorLocale ? { floorLocale } : {}) })
  const PATCH = { number: 3, name: 'Patch & print', shortName: 'Patch', nameI18n: { it: 'Toppe e stampa', ur: 'پیچ ورک اور پرنٹنگ' } }
  const worker = chatMessage(1, { face: 'WORKER', name: 'Seed Worker A1-1', department: PATCH, text: 'Made up' })

  it('Urdu: the department\'s own Urdu name (the page\'s locale is en); none written: its own name', () => {
    expect(rowModelOf(worker, false, words('en', 'ur')).org).toBe('پیچ ورک اور پرنٹنگ')
    expect(rowModelOf({ ...worker, department: { ...PATCH, nameI18n: { it: 'Toppe e stampa' } } }, false, words('en', 'ur')).org).toBe('Patch & print')
  })

  it('Italian and English floors, and no floor language (a design case): as before', () => {
    expect(rowModelOf(worker, false, words('it', 'it')).org).toBe('Toppe e stampa')
    expect(rowModelOf(worker, false, words('en', 'en')).org).toBe('Patch & print')
    expect(rowModelOf(worker, false, words('it')).org).toBe('Toppe e stampa')
  })
})

describe('owr-a-gh-floor-words-4 — Instructions: a material\'s name in the floor\'s language', () => {
  function onFloor(spoken: FloorLocale, view: ComponentType<{ model: unknown }>, model: unknown): string {
    const tree: ReactElement = createElement(I18nProvider, { locale: baseLocaleOf(spoken), messages: messagesFor(spoken, FLOOR_NAMESPACES) }, createElement(FloorWordsProvider, { locale: spoken }, createElement(view, { model })))
    return renderToString(tree)
  }
  type SpecModel = { step: { kind: 'open'; work: { spec: { materials: { item: { code: string; name: string; nameI18n: Record<string, string> } }[] } } } }
  const base = instructionsScreen.cases.find((entry) => entry.id === 'spec')!.model as unknown as SpecModel
  const withUrdu = (): SpecModel => {
    const work = base.step.work
    const materials = work.spec.materials.map((row, index) => (index === 0 ? { ...row, item: { ...row.item, nameI18n: { ...row.item.nameI18n, ur: 'گائے کی کھال 1.2 ملی میٹر' } } } : row))
    return { ...base, step: { ...base.step, work: { ...work, spec: { ...work.spec, materials } } } }
  }

  it('Urdu: the office\'s Urdu name; a material with none keeps its own name (never the page\'s English pick)', () => {
    const ur = onFloor('ur', instructionsScreen.view as ComponentType<{ model: unknown }>, withUrdu())
    expect(ur).toContain('PEL-120 · گائے کی کھال 1.2 ملی میٹر')
    expect(ur).toContain('FOD-110 · Fodera termica')
    expect(ur).not.toContain('Thermal lining')
  })

  it('English and Italian floors: as before', () => {
    expect(onFloor('en', instructionsScreen.view as ComponentType<{ model: unknown }>, withUrdu())).toContain('PEL-120 · Cowhide 1.2 mm')
    expect(onFloor('it', instructionsScreen.view as ComponentType<{ model: unknown }>, withUrdu())).toContain('PEL-120 · Pelle bovina 1,2 mm')
    expect(materialName({ code: 'A', name: 'Pelle', nameI18n: { ur: ' ' } }, 'ur')).toBe('Pelle')
    expect(src('./tasks/instructions/view/SpecPages.tsx')).toContain('materialName(row.item, dataLanguage)')
  })
})

describe('owr-a-gh-floor-words-4 — catalogue words the Urdu floor lacked', () => {
  it('the cutting room\'s planned-roll words (S5\'s walk fix): Urdu with the English placeholders', () => {
    for (const key of ['spread.pliesPlanned', 'spread.planned_one', 'spread.planned_other']) {
      const english = CATALOGUE.en['floor-fabriccut']![key]!
      const urdu = URDU['floor-fabriccut']![key]!
      expect(urdu, key).toMatch(URDU_LETTERS)
      expect(urdu.match(/\{\w+\}/g) ?? [], key).toEqual(english.match(/\{\w+\}/g) ?? [])
    }
  })

  it('the department catalogue is whole in Urdu; the fixed nine (drawn until the read answers) say the seed\'s Urdu names', () => {
    for (const key of Object.keys(CATALOGUE.en.department!)) expect(URDU.department![key], key).toBeTruthy()
    for (const key of Object.keys(CATALOGUE.en.department!).filter((name) => name.startsWith('fixed.'))) expect(URDU.department![key], key).toMatch(URDU_LETTERS)
    const urdu = fixedDepartments(departmentUrduWordsFor())
    expect(urdu.map((dept) => dept.no)).toEqual(FIXED_DEPARTMENTS.map((fixed) => fixed.no))
    for (const dept of urdu) {
      expect(dept.name, `${dept.no}`).toMatch(URDU_LETTERS)
      expect(dept.shortName, `${dept.no}`).toMatch(URDU_LETTERS)
    }
    expect(urdu.find((dept) => dept.no === 2)).toMatchObject({ name: 'کٹنگ', shortName: 'کٹنگ' })
    // the office and an Italian or English floor: unchanged
    expect(fixedDepartments(departmentWordsFor('en')).find((dept) => dept.no === 3)).toMatchObject({ name: 'Patchwork & printing', shortName: 'Patch & print' })
    expect(fixedDepartments(departmentWordsFor('it')).find((dept) => dept.no === 2)?.name).not.toMatch(URDU_LETTERS)
  })
})
