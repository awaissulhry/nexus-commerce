import { createElement, type ComponentType, type ReactElement } from 'react'
import { renderToString } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { standardReasonsOf } from '@nexus/factory-domain/reasons/standard'
import { W1_SCAN_REASONS } from '@nexus/factory-domain/production/scans/reasons'
import { STARTER_CLASSES, STARTER_SYMPTOMS } from '@nexus/factory-domain/plant/starter'
import { designScreen as helpScreen } from '../../floor/tasks/help/fixtures'
import { FLOOR_NAMESPACES } from '../../floor/tasks/routes'
import { departmentOfAnswer } from '../department/model'
import { baseLocaleOf, type FloorLocale } from '../i18n/locales'
import { CATALOGUE, messagesFor, URDU } from '../i18n/messages'
import { I18nProvider } from '../i18n/provider'
import { reasonWords } from '../line-board/model'
import { dataWords, FLOOR_DATA_NS } from './data-words'
import { FloorWordsProvider } from './provider'

/**
 * owr-a-gh-floor-data-labels (glitch hunt, the Urdu walk W1 W5 W10; lead 43 picked A): company data rows (reasons, help-call types,
 * machine classes and symptoms) and the department words in the floor's language. The office's Urdu wins; a standard row nobody renamed
 * takes the floor catalogue's Urdu; a renamed row never does; Italian and English (the office, an Italian or English floor) unchanged.
 */

const REASON_LISTS = ['PAUSE', 'HELP_CALL', 'DOWNTIME', 'HOLD', 'RETURN'] as const

describe('owr-a-gh-floor-data-labels — the floor-data catalogue is the domain\'s standard lists', () => {
  it('it and en hold exactly the factory-domain standard words; every one has its Urdu; a floor catalogue', () => {
    expect(FLOOR_NAMESPACES).toContain(FLOOR_DATA_NS)
    expect(FLOOR_NAMESPACES).toContain('department')
    const want: Record<'it' | 'en', Record<string, string>> = { it: {}, en: {} }
    for (const list of REASON_LISTS) for (const row of standardReasonsOf(list as never)) Object.assign(want.it, { [`${list}.${row.code}`]: row.labelIt }) && Object.assign(want.en, { [`${list}.${row.code}`]: row.labelEn })
    for (const row of W1_SCAN_REASONS) Object.assign(want.it, { [`${row.kind}.${row.code}`]: row.label.it }) && Object.assign(want.en, { [`${row.kind}.${row.code}`]: row.label.en })
    for (const row of STARTER_CLASSES) Object.assign(want.it, { [`CLASS.${row.code}`]: row.labelIt }) && Object.assign(want.en, { [`CLASS.${row.code}`]: row.labelEn })
    for (const row of STARTER_SYMPTOMS) Object.assign(want.it, { [`SYMPTOM.${row.code}`]: row.labelIt }) && Object.assign(want.en, { [`SYMPTOM.${row.code}`]: row.labelEn })
    // owr-a-gh-floor-fixed-words: the families this test knows (later families are pinned by their own tests, e.g. fixed-words-owr-a-gh).
    const PART_ONE = new Set<string>([...REASON_LISTS, 'SCRAP', 'REWORK', 'CLASS', 'SYMPTOM'])
    const ours = (words: Readonly<Record<string, string>> | undefined) => Object.fromEntries(Object.entries(words ?? {}).filter(([key]) => PART_ONE.has(key.split('.')[0]!)))
    expect(ours(CATALOGUE.it[FLOOR_DATA_NS])).toEqual(want.it)
    expect(ours(CATALOGUE.en[FLOOR_DATA_NS])).toEqual(want.en)
    for (const key of Object.keys(want.en)) expect(URDU[FLOOR_DATA_NS]?.[key], key).toMatch(/[\u0600-\u06FF]/)
  })
})

describe('owr-a-gh-floor-data-labels — dataWords', () => {
  const material = { code: 'MATERIAL', labelIt: 'Materiale', labelEn: 'Material', labelI18n: {} }
  it('Italian and English: the row\'s own words, as before (the office and an Italian or English floor)', () => {
    expect(dataWords(material, 'HELP_CALL', 'it')).toBe('Materiale')
    expect(dataWords(material, 'HELP_CALL', 'en')).toBe('Material')
    expect(reasonWords(material, 'en', 'HELP_CALL')).toBe('Material')
  })

  it('Urdu: the office\'s own words first, then the standard\'s Urdu for a row nobody renamed, else English', () => {
    expect(dataWords({ ...material, labelI18n: { ur: 'سامان' } }, 'HELP_CALL', 'ur')).toBe('سامان')
    expect(dataWords(material, 'HELP_CALL', 'ur')).toBe(URDU[FLOOR_DATA_NS]!['HELP_CALL.MATERIAL'])
    // renamed by the office (its English is not the standard's): never the standard Urdu — it would say what the office did not write
    expect(dataWords({ ...material, labelEn: 'Leather and thread' }, 'HELP_CALL', 'ur')).toBe('Leather and thread')
    // the same code in another list means another thing: the family decides
    expect(dataWords({ code: 'MACHINE', labelIt: 'Macchina ferma', labelEn: 'Machine stopped' }, 'PAUSE', 'ur')).toBe(URDU[FLOOR_DATA_NS]!['PAUSE.MACHINE'])
    expect(dataWords({ code: 'MACHINE', labelIt: 'Macchina ferma', labelEn: 'Machine stopped' }, 'HELP_CALL', 'ur')).toBe('Machine stopped')
    // several families in order; no family: no standard words
    expect(dataWords({ code: 'RESTITCH', labelIt: 'x', labelEn: 'Stitching to redo' }, ['SCRAP', 'REWORK'], 'ur')).toBe(URDU[FLOOR_DATA_NS]!['REWORK.RESTITCH'])
    expect(dataWords(material, '', 'ur')).toBe('Material')
  })
})

describe('owr-a-gh-floor-data-labels — on the floor in Urdu', () => {
  function onFloor(spoken: FloorLocale, view: ComponentType<{ model: unknown }>, model: unknown): string {
    const tree: ReactElement = createElement(I18nProvider, { locale: baseLocaleOf(spoken), messages: messagesFor(spoken, FLOOR_NAMESPACES) }, createElement(FloorWordsProvider, { locale: spoken }, createElement(view, { model })))
    return renderToString(tree)
  }
  it('a call\'s card: a standard type in Urdu, a renamed type ("Machine", not the standard "Machine problem") in its own English', () => {
    // The page Help itself shows six pictures with the floor's own words; a call that is out is called by its type's name.
    const card = (id: string, spoken: FloorLocale) => onFloor(spoken, helpScreen.view as ComponentType<{ model: unknown }>, helpScreen.cases.find((entry) => entry.id === id)!.model)
    expect(card('call-seen', 'ur')).toContain(URDU[FLOOR_DATA_NS]!['HELP_CALL.MATERIAL'])
    expect(card('call-machine', 'ur')).toContain('Machine')
    expect(card('call-machine', 'ur')).not.toContain(URDU[FLOOR_DATA_NS]!['HELP_CALL.MACHINE'])
    expect(card('call-seen', 'en')).toContain('Material')
    expect(card('call-seen', 'en')).not.toContain(URDU[FLOOR_DATA_NS]!['HELP_CALL.MATERIAL'])
  })

  // Six pictures stand first and say the app's own words; the site's other calls have a row each under "More": there the data's words are read.
  it('the help page, under "More": a standard type in Urdu, a renamed type ("Another team", not the standard\'s words) in its own English', () => {
    const tiles = helpScreen.cases.find((entry) => entry.id === 'tiles')!.model
    const row = (code: string, labelIt: string, labelEn: string) => ({ ...tiles.station!.tiles[0]!, type: { ...tiles.station!.tiles[0]!.type, id: `type-${code.toLowerCase()}`, code, labelIt, labelEn, labelI18n: {} } })
    const model = { ...tiles, station: { ...tiles.station!, tiles: [...tiles.station!.tiles, row('TEAM_PEOPLE', 'Squadra: più persone oggi', 'Team: more people today'), row('TEAM_OTHER_TEAM', "Un'altra squadra", 'Another team')] } }
    const ur = onFloor('ur', helpScreen.view as ComponentType<{ model: unknown }>, model)
    expect(ur).toContain(URDU[FLOOR_DATA_NS]!['HELP_CALL.TEAM_PEOPLE'])
    expect(ur).toContain('>Another team<')
    expect(ur).not.toContain(URDU[FLOOR_DATA_NS]!['HELP_CALL.TEAM_OTHER_TEAM'])
    const en = onFloor('en', helpScreen.view as ComponentType<{ model: unknown }>, model)
    expect(en).toContain('Team: more people today')
    expect(en).not.toContain(URDU[FLOOR_DATA_NS]!['HELP_CALL.TEAM_PEOPLE'])
  })

  // owr-a-gh-floor-words-4 (pin moved, named): the fixed nine's catalogue names now have Urdu too — the floor draws the fixed table until
  // the departments read answers (or when it fails); a read row still never takes them (`fixedShortOf` reads only it / en).
  it('departments: the hidden "Department {no}:" in Urdu on the floor; their names stay the data\'s (nameI18n.ur), as S5 set', () => {
    const cutting = { id: 'd2', number: 2, name: 'Cutting', shortName: 'Cutting', nameI18n: { ur: 'کٹنگ' }, tone: 'orange', icon: 'scissors', status: 'OPEN' } as never
    expect(departmentOfAnswer(cutting, 'ur').name).toBe('کٹنگ')
    expect(departmentOfAnswer({ ...(cutting as object), nameI18n: {} } as never, 'ur').name).toBe('Cutting')
    expect(departmentOfAnswer(cutting, 'en').name).toBe('Cutting')
    expect(URDU.department!['chip.number']).toBe('شعبہ {no}:')
    expect(departmentOfAnswer({ ...(cutting as object), nameI18n: {} } as never, 'ur').shortName).toBe('Cutting')
    expect(URDU.department!['fixed.2.name']).toBe('کٹنگ')
  })
})
