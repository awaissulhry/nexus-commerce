import { readFileSync } from 'node:fs'
import { createElement, type ComponentType, type ReactElement } from 'react'
import { renderToString } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { STARTER_LIBRARY } from '@nexus/factory-domain/quality/defects/standard'
import { STARTER_GRADES } from '@nexus/factory-domain/quality/defects/grades'
import { STARTER_PLANS } from '@nexus/factory-domain/quality/plans/starter'
import { STANDARD_COURSES } from '@nexus/factory-domain/safety/training/rules'
import { FLOOR_DATA_NS } from '../../lib/floor-words/data-words'
import { FloorWordsProvider } from '../../lib/floor-words/provider'
import { baseLocaleOf, type FloorLocale } from '../../lib/i18n/locales'
import { CATALOGUE, messagesFor, URDU } from '../../lib/i18n/messages'
import { I18nProvider } from '../../lib/i18n/provider'
import { defectWords, failWords, photoTargets, pointWords, sheetCheckWords } from './final-inspection/plan/model'
import type { FinalDefect, Sheet, SheetCheck } from './final-inspection/plan/api'
import { helpCallName } from './incident/model'
import { designScreen as inlineScreen } from './inline/fixtures'
import { CHECK_FAMILIES, checkWords } from './shared/plan-checks'
import { designScreen as trainingScreen } from './training/fixtures'
import { FLOOR_NAMESPACES } from './routes'

/**
 * owr-a-gh-floor-data-3 (glitch hunt, the floor's Urdu phase 2; lead 43): the company rows that start from a domain starter — the defect
 * library, the leather grades, the starter plans' checks (incoming leather, the in-line first piece, the final jacket check) and the
 * standard courses — are floor-data families with Urdu; the screens that show them (in-line, incoming, final bench, training) ask in the
 * floor's data language, and so do the other company names that read nameI18n / labelI18n with the page's locale (PPE items, MyDay's
 * off-standard codes, the board's PC columns, the incident's help call). The office's own Urdu wins; a renamed row keeps its English;
 * Italian and English as before.
 */

const src = (path: string): string => readFileSync(new URL(path, import.meta.url), 'utf8')
const ur = (key: string): string => URDU[FLOOR_DATA_NS]![key]!
const URDU_LETTERS = /[\u0600-\u06FF]/

type Row = { readonly key: string; readonly it: string; readonly en: string }
const SHOWN_PLANS = ['INC-LEATHER', 'INL-FIRST', 'FIN-JACKET']
const FAMILIES: Record<string, Row[]> = {
  DEFECT: STARTER_LIBRARY.flatMap((category) => category.defects.map((defect) => ({ key: `DEFECT.${defect.code}`, it: defect.labelIt, en: defect.labelEn }))),
  GRADE: STARTER_GRADES.map((grade) => ({ key: `GRADE.${grade.code}`, it: grade.labelIt, en: grade.labelEn })),
  CHECK: STARTER_PLANS.filter((plan) => SHOWN_PLANS.includes(plan.code)).flatMap((plan) => plan.checks.map((check) => ({ key: `CHECK.${plan.code}.${check.code}`, it: check.labelIt, en: check.labelEn }))),
  COURSE: STANDARD_COURSES.map((course) => ({ key: `COURSE.${course.code}`, it: course.nameI18n.it!, en: course.nameI18n.en! })),
}

describe('owr-a-gh-floor-data-3 — floor-data holds the starters word for word', () => {
  it('it and en are the domain\'s words; every one has its Urdu; the plan families are the ones the benches show', () => {
    for (const [family, rows] of Object.entries(FAMILIES)) {
      const of = (language: 'it' | 'en') => Object.fromEntries(Object.entries(CATALOGUE[language][FLOOR_DATA_NS] ?? {}).filter(([key]) => key.split('.')[0] === family))
      expect(of('it'), family).toEqual(Object.fromEntries(rows.map((row) => [row.key, row.it])))
      expect(of('en'), family).toEqual(Object.fromEntries(rows.map((row) => [row.key, row.en])))
      for (const row of rows) expect(URDU[FLOOR_DATA_NS]?.[row.key], row.key).toMatch(URDU_LETTERS)
    }
    expect(CHECK_FAMILIES).toEqual(SHOWN_PLANS.map((code) => `CHECK.${code}`))
    expect(FLOOR_NAMESPACES).toContain(FLOOR_DATA_NS)
  })

  it('the final jacket check copies the W1 checklist\'s Urdu (the same codes): one word for one check on the floor', () => {
    const items = ['EN17092_CLASS_LABEL', 'SIZE_LABEL', 'CE_MARK', 'CARE_LABEL', 'FIBRE_COMPOSITION', 'ANIMAL_ORIGIN_PHRASE', 'ZIPS', 'REFLECTIVES', 'ARMOUR_FITTED', 'HANGTAGS', 'USER_INFORMATION', 'PACKAGING']
    for (const code of items) expect(ur(`CHECK.FIN-JACKET.${code}`), code).toBe(URDU['floor-final']![`item.${code}`])
  })
})

describe('owr-a-gh-floor-data-3 — plan checks and defects in the floor\'s data language', () => {
  const grain = { code: 'GRAIN', labelIt: 'Fiore senza difetti nelle zone utili', labelEn: 'Grain free of defects in the usable zones' }
  it('checkWords: Italian and English the plan\'s own; Urdu the plan\'s own Urdu, else the starter\'s, else English', () => {
    expect(checkWords(grain, 'it')).toBe(grain.labelIt)
    expect(checkWords(grain, 'en')).toBe(grain.labelEn)
    expect(checkWords(grain, 'ur')).toBe(ur('CHECK.INC-LEATHER.GRAIN'))
    expect(checkWords({ ...grain, labelI18n: { ur: 'دفتر کے الفاظ' } }, 'ur')).toBe('دفتر کے الفاظ')
    expect(checkWords({ ...grain, labelEn: 'Our own grain words' }, 'ur')).toBe('Our own grain words')
    // a code repeated with other English (the end-of-line plan's "Photo of the defect"): the English decides, never a wrong Urdu
    expect(checkWords({ code: 'DEFECT_PHOTO', labelIt: 'Foto dei difetti trovati', labelEn: 'Photo of the defects found' }, 'ur')).toBe(ur('CHECK.INC-LEATHER.DEFECT_PHOTO'))
    expect(checkWords({ code: 'DEFECT_PHOTO', labelIt: 'Foto del difetto', labelEn: 'Photo of the defect' }, 'ur')).toBe('Photo of the defect')
    // an Italian-only label still reads (as before)
    expect(checkWords({ code: 'X', labelIt: 'Solo italiano', labelEn: '' }, 'en')).toBe('Solo italiano')
  })

  const sheetCheck = (code: string, labelIt: string, labelEn: string): SheetCheck => ({ code, label: labelEn, labelIt, labelEn, missingWords: false }) as unknown as SheetCheck
  it('the final bench: defects, checks, chart points, photo slots and the result line say the floor\'s words; no language: the read', () => {
    const defects = [{ id: 'd1', code: 'STAIN', label: 'Stain', severity: 'MINOR', needsDetail: false }] as FinalDefect[]
    expect(defectWords(defects, 'STAIN', 'ur')).toBe(ur('DEFECT.STAIN'))
    expect(defectWords(defects, 'STAIN', 'en')).toBe('Stain')
    expect(defectWords(defects, 'STAIN')).toBe('Stain') // the fail note: English, as read
    expect(defectWords(defects, 'GONE', 'ur')).toBe('GONE')
    const chest = sheetCheck('CHEST', 'Mezzo torace', 'Chest half')
    expect(sheetCheckWords(chest, 'ur')).toBe(ur('CHECK.FIN-JACKET.CHEST'))
    expect(sheetCheckWords(chest, 'it')).toBe('Chest half') // Italian / English: the sheet's own label (read in that language)
    expect(sheetCheckWords(chest)).toBe('Chest half')
    expect(pointWords({ checkCode: 'CHEST', label: 'Chest half' }, [chest], 'ur')).toBe(ur('CHECK.FIN-JACKET.CHEST'))
    expect(pointWords({ checkCode: null, label: 'Torace' }, [chest], 'ur')).toBe('Torace')
    const zips = { ...sheetCheck('ZIPS', 'Cerniere', 'Zips'), photoRequired: false, type: 'PASS_FAIL', onChart: false, results: [{ id: 'r1', outcome: 'FAIL', photos: [] }] } as unknown as SheetCheck
    const sheet = { checks: [zips], photos: { slots: [{ code: 'ZIPS', labelIt: 'Cerniere', labelEn: 'Zips', mandatory: true, photos: 0, state: 'MISSING' }], waiting: [], mandatoryMissing: [], words: '' }, chart: { outOfTolerance: 0, points: [] }, identity: { ok: null }, counter: { classes: [] } } as unknown as Sheet
    expect(photoTargets(sheet, 'ur')[0]?.label).toBe(ur('CHECK.FIN-JACKET.ZIPS'))
    expect(photoTargets(sheet, 'en')[0]?.label).toBe('Zips') // Final.tsx names the photo file from the page's language: English
    expect(failWords(sheet, 'ur')[0]?.params).toEqual({ names: ur('CHECK.FIN-JACKET.ZIPS') })
    expect(failWords(sheet)[0]?.params).toEqual({ names: 'Zips' })
  })

  it('the incident\'s help call: a standard type nobody renamed says the floor\'s Urdu; the page\'s language as before', () => {
    const type = { code: 'MAINTENANCE', labelIt: 'Manutenzione', labelEn: 'Maintenance', labelI18n: {} }
    const english = CATALOGUE.en[FLOOR_DATA_NS]!['HELP_CALL.MAINTENANCE']!
    expect(helpCallName({ ...type, labelEn: english }, 'en', (key) => `ur:${key}`)).toBe(ur('HELP_CALL.MAINTENANCE'))
    expect(helpCallName({ ...type, labelEn: english }, 'en', null)).toBe(english)
  })
})

describe('owr-a-gh-floor-data-3 — on the floor in Urdu (through the provider, never a direct "ur")', () => {
  function onFloor(spoken: FloorLocale, view: ComponentType<{ model: unknown }>, model: unknown): string {
    const tree: ReactElement = createElement(I18nProvider, { locale: baseLocaleOf(spoken), messages: messagesFor(spoken, FLOOR_NAMESPACES) }, createElement(FloorWordsProvider, { locale: spoken }, createElement(view, { model })))
    return renderToString(tree)
  }

  it('in-line first piece: a starter check in Urdu, a renamed check in its own English; Italian as before', () => {
    type Model = { step: { record: { checks: { code: string; labelIt: string; labelEn: string; labelI18n?: Record<string, string> }[] } } }
    const base = inlineScreen.cases.find((entry) => entry.id === 'fp-checks')!.model as unknown as Model
    const [first, second, ...rest] = base.step.record.checks
    const checks = [
      { ...first!, code: 'SAFETY_SEAMS', labelIt: 'Cuciture di sicurezza (doppie o triple) nelle zone di impatto', labelEn: 'Safety seams (double or triple) in the impact zones', labelI18n: {} },
      { ...second!, code: 'PROTECTOR_POCKETS', labelIt: 'Tasche', labelEn: 'Our own pocket check', labelI18n: {} },
      ...rest,
    ]
    const model = { ...base, step: { ...base.step, record: { ...base.step.record, checks } } }
    const urdu = onFloor('ur', inlineScreen.view as ComponentType<{ model: unknown }>, model)
    expect(urdu).toContain(ur('CHECK.INL-FIRST.SAFETY_SEAMS'))
    expect(urdu).toContain('Our own pocket check')
    const italian = onFloor('it', inlineScreen.view as ComponentType<{ model: unknown }>, model)
    expect(italian).toContain('Cuciture di sicurezza (doppie o triple) nelle zone di impatto')
    expect(italian).not.toContain(ur('CHECK.INL-FIRST.SAFETY_SEAMS'))
  })

  it('training: a standard course in Urdu, another course in its own English; Italian as before', () => {
    type Course = { id: string; code: string; name: string; nameI18n: Record<string, string> }
    type Model = { step: { sessions: { course: Course }[] } }
    const base = trainingScreen.cases.find((entry) => entry.id === 'sessions')!.model as unknown as Model
    const sessions = base.step.sessions.map((session, index) => (index === 0 ? { ...session, course: { ...session.course, code: 'GENERAL' } } : session))
    const model = { ...base, step: { ...base.step, sessions } }
    const urdu = onFloor('ur', trainingScreen.view as ComponentType<{ model: unknown }>, model)
    expect(urdu).toContain(ur('COURSE.GENERAL'))
    expect(urdu).toContain('Clicking press: specific training')
    expect(onFloor('it', trainingScreen.view as ComponentType<{ model: unknown }>, model)).toContain('Formazione generale lavoratori')
  })

  it('the other screens ask in the floor\'s data language (source pins: incoming, final bench, MyDay, board, PPE)', () => {
    const incoming = src('./incoming/view/IncomingView.tsx')
    expect(incoming).toContain('const lang = useDataLanguage()')
    expect(incoming).toContain("label(grade, 'GRADE')")
    expect(incoming).toContain("label(defect, 'DEFECT')")
    expect(incoming).not.toContain('checkWords(check, locale)')
    const bench = src('./final-inspection/plan/view/PlanBench.tsx')
    expect(bench).not.toMatch(/\{check\.label\}|title=\{check\.label\}|title=\{point\.label\}/)
    expect(bench).toContain('photoTargets(bench.sheet, lang)')
    expect(bench).toContain('failWords(sheet, lang)')
    expect(src('./final-inspection/Final.tsx')).toContain('defectWords(defects.list, action.reasonId)') // the fail note stays English
    expect(src('./inline/view/InlineView.tsx')).toContain("defectTiles(list.defects, lang, t('defects.critical'))")
    expect(src('./myday/view/MyDayScreen.tsx')).not.toContain('labelI18n[locale]')
    expect(src('../board/view/BoardView.tsx')).toContain('columnsOf(model.board, lang)')
    const training = src('./training/view/TrainingView.tsx')
    expect(training).toContain('tileOrder(items, lang)')
    expect(training).toContain('itemName(item, lang)')
  })
})
