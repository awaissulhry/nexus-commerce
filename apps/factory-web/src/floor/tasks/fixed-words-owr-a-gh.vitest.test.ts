import { readFileSync } from 'node:fs'
import { createElement, type ReactElement, type ReactNode } from 'react'
import { renderToString } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import { MATERIAL_REASON_TILES } from '@nexus/factory-domain/production/calls/rules'
import { CUT_OVERRIDE_REASONS } from '@nexus/factory-domain/production/cutting/checks'
import { HANDOVER_LOOK } from '@nexus/factory-domain/production/dispatch/handover'
import { EXTRA_REASONS } from '@nexus/factory-domain/production/extraops/rules'
import { FLOOR_NOTE_TILES } from '@nexus/factory-domain/production/floornotes/rules'
import { OVERRIDE_REASONS } from '@nexus/factory-domain/production/guards/rules'
import { ON_BEHALF_REASONS } from '@nexus/factory-domain/production/onbehalf/rules'
import { CORRECTION_REFUSAL_TILES } from '@nexus/factory-domain/production/scans/correction-refusals'
import { SCRAP_REFUSAL_TILES } from '@nexus/factory-domain/production/scrap/approval'
import { FAILURE_CODES, HAND_BACK_ACTIONS } from '@nexus/factory-domain/plant/jobs/close'
import { FLOOR_DATA_NS } from '../../lib/floor-words/data-words'
import { FloorWordsProvider } from '../../lib/floor-words/provider'
import { callAskWords } from '../../lib/line-board/model'
import { CATALOGUE, messagesFor, URDU } from '../../lib/i18n/messages'
import { I18nProvider } from '../../lib/i18n/provider'
import { actionTiles, failureTiles } from './machine/depth'
import { FloorDoItAnyway } from './shared/view/FloorDoItAnyway'

/**
 * owr-a-gh-floor-fixed-words (glitch hunt, the floor's Urdu phase 2; lead 43): the fixed tables the floor shows (material asks, scrap
 * and correction refusals, hand-back actions, failure codes, extra-operation reasons, floor notes, on-behalf reasons, cut-anyway
 * reasons, handover topics) are floor-data families with Urdu; the override tiles' own Urdu now shows (the screens passed the page
 * locale). Each screen asks in the floor's language; the office, an Italian or English floor read as before.
 */

// The DS Modal draws into a portal once hydrated (nothing in a server render): here an open window draws its title and body in place.
vi.mock('../../lib/i18n/ds-parts', async (original) => ({
  ...(await original<typeof import('../../lib/i18n/ds-parts')>()),
  Modal: ({ open, title, children }: { readonly open: boolean; readonly title: ReactNode; readonly children: ReactNode }) => (open ? createElement('section', null, createElement('h2', null, title), children) : null),
}))

type Row = { readonly code: string; readonly it: string; readonly en: string }
const flat = (rows: readonly { readonly code: string; readonly labelIt: string; readonly labelEn: string }[]): Row[] => rows.map((row) => ({ code: row.code, it: row.labelIt, en: row.labelEn }))
const nested = (rows: readonly { readonly code: string; readonly label: { readonly it: string; readonly en: string } }[]): Row[] => rows.map((row) => ({ code: row.code, it: row.label.it, en: row.label.en }))
const FAMILIES: Record<string, Row[]> = {
  MATERIAL_ASK: flat(MATERIAL_REASON_TILES),
  SCRAP_REFUSAL: flat(SCRAP_REFUSAL_TILES),
  CORRECTION_REFUSAL: flat(CORRECTION_REFUSAL_TILES),
  HAND_BACK: flat(HAND_BACK_ACTIONS),
  FAILURE: flat(FAILURE_CODES),
  EXTRA_REASON: nested(EXTRA_REASONS),
  FLOOR_NOTE: nested(FLOOR_NOTE_TILES),
  ON_BEHALF: nested(ON_BEHALF_REASONS),
  CUT_ANYWAY: nested(CUT_OVERRIDE_REASONS),
  HANDOVER: Object.entries(HANDOVER_LOOK).map(([code, look]) => ({ code, it: look.labelIt, en: look.labelEn })),
}
const ur = (key: string): string => URDU[FLOOR_DATA_NS]![key]!

describe('owr-a-gh-floor-fixed-words', () => {
  it('floor-data holds each fixed table word for word (it, en) and every word in Urdu', () => {
    for (const [family, rows] of Object.entries(FAMILIES)) {
      const of = (language: 'it' | 'en') => Object.fromEntries(Object.entries(CATALOGUE[language][FLOOR_DATA_NS] ?? {}).filter(([key]) => key.split('.')[0] === family))
      expect(of('it'), family).toEqual(Object.fromEntries(rows.map((row) => [`${family}.${row.code}`, row.it])))
      expect(of('en'), family).toEqual(Object.fromEntries(rows.map((row) => [`${family}.${row.code}`, row.en])))
      for (const row of rows) expect(URDU[FLOOR_DATA_NS]?.[`${family}.${row.code}`], `${family}.${row.code}`).toMatch(/[\u0600-\u06FF]/)
    }
  })

  it('the tiles and words in Urdu; Italian and English as before', () => {
    expect(actionTiles('ur').find((tile) => tile.code === 'CLEANED')?.label).toBe(ur('HAND_BACK.CLEANED'))
    expect(failureTiles('ur').find((tile) => tile.code === 'WORN_PART')?.label).toBe(ur('FAILURE.WORN_PART'))
    expect(actionTiles('it').find((tile) => tile.code === 'CLEANED')?.label).toBe('Pulita')
    expect(callAskWords({ reasonCode: 'MATERIAL_SHORT', requestedQuantity: '4' }, 'en', 'ur')).toBe(`${ur('MATERIAL_ASK.MATERIAL_SHORT')} · 4`)
    expect(callAskWords({ reasonCode: 'MATERIAL_SHORT', requestedQuantity: '4' }, 'en')).toBe('Ran out · 4')
  })

  it('the override window on an Urdu floor shows the tiles in Urdu (set through the provider, not a direct language)', () => {
    const NAMESPACES = ['floor', 'floor-tasks', 'reason-kit', 'ds-words']
    const window = (): ReactElement => createElement(FloorDoItAnyway, { open: true, onClose: () => undefined, warnings: [], act: { words: 'Act', run: () => undefined } })
    const urdu = renderToString(createElement(FloorWordsProvider, { locale: 'ur' }, createElement(I18nProvider, { locale: 'en', messages: messagesFor('ur', NAMESPACES) }, window())))
    expect(urdu).toContain(OVERRIDE_REASONS[0]!.label.ur!)
    const english = renderToString(createElement(I18nProvider, { locale: 'en', messages: messagesFor('en', NAMESPACES) }, window()))
    expect(english).toContain(OVERRIDE_REASONS[0]!.label.en)
  })

  it('the screens ask in the floor language', () => {
    const src = (path: string) => readFileSync(new URL(path, import.meta.url), 'utf8')
    expect(src('./help/model.ts')).toContain("list: 'MATERIAL_ASK'")
    const help = src('./help/view/HelpView.tsx')
    expect(help).toContain('callAskWords({ reasonCode: ask.reason, requestedQuantity: null }, locale, lang)')
    expect(help).toContain('callAskWords(call, locale, lang)')
    const line = src('./lineview/view/LineViewScreen.tsx')
    for (const said of ["'SCRAP_REFUSAL' : 'CORRECTION_REFUSAL', lang)", "'HANDOVER', lang)", "'ON_BEHALF', lang)", 'overrideReasonLabel(entry, lang)', 'callAskWords(call, locale, lang)']) expect(line).toContain(said)
    expect(src('./machine/view/CloseBody.tsx')).toContain('actionTiles(lang)')
    expect(src('./scans/view/ExtraView.tsx')).toContain("'EXTRA_REASON', lang)")
    expect(src('./scans/view/NoteView.tsx')).toContain("'FLOOR_NOTE', lang)")
    expect(src('./cutting/view/AnywayDialog.tsx')).toContain("'CUT_ANYWAY', lang)")
    expect(src('./cutting/Cut.tsx')).toContain("'CUT_ANYWAY', lang)")
    expect(src('./scans/view/OverrideDialog.tsx')).toContain('overrideTiles(model?.reasons ?? [], lang)')
    expect(src('../sign-in/view/WelcomeView.tsx').match(/'HANDOVER', lang\)/g)).toHaveLength(2)
  })
})
