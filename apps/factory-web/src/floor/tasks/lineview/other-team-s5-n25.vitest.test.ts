import { readFileSync } from 'node:fs'
import { createElement, type ReactElement, type ReactNode } from 'react'
import { renderToString } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import { ApiError } from '../../../lib/api/errors'
import { CATALOGUE, createTranslator, messagesFor, URDU } from '../../../lib/i18n/messages'
import { I18nProvider } from '../../../lib/i18n/provider'
import { anywayWarningsOf, knownWords } from '../shared/anyway'
import { taskProblemOf } from '../shared/task-api'
import { designScreen } from './fixtures'
import { ENTRY_WARNINGS, reassignAnywayOf, reassignWarningWords, TEAM_WARNINGS } from './model'
import { LineViewScreen, type LineViewModel } from './view/LineViewScreen'

/**
 * S5 N25 (owner round 2026-12-17, G8) — the tablet's Line view: scanning on behalf of a person, or reassigning, when the bundle or the
 * person is another team's: "Do it anyway…" with a reason, never a stop. Every line in the screen's own words. Made-up data.
 */

vi.mock('../../../lib/i18n/ds-parts', async (original) => ({
  ...(await original<typeof import('../../../lib/i18n/ds-parts')>()),
  Modal: ({ open, title, children }: { readonly open: boolean; readonly title: ReactNode; readonly children: ReactNode }) => (open ? createElement('section', { 'data-window': 'open' }, createElement('h2', null, title), children) : null),
}))

const src = (path: string) => readFileSync(new URL(path, import.meta.url), 'utf8')
const draw = (element: ReactElement) => renderToString(createElement(I18nProvider, { locale: 'en', messages: messagesFor('en', ['floor', 'floor-lineview', 'floor-tasks', 'reason-kit', 'ds-words']) }, element))
const passable = (codes: readonly string[]) => taskProblemOf(new ApiError('conflict', 409, 'conflict', 'Refused.', null, codes.map((code) => ({ path: `override/${code}`, message: `The API's words for ${code}.` }))))
const t = createTranslator('en', CATALOGUE.en['floor-lineview']!)
const CODES = ['TAKE_OVER_RUNNING', 'BASKET_OTHER_TEAM', 'PERSON_OTHER_TEAM']

describe('S5 N25 — another team\'s bundle or person on the tablet', () => {
  it('a reassign: the three warnings open the window, each line in the screen\'s words (no key left), in en, it and ur', () => {
    const warnings = reassignAnywayOf(passable(CODES))!
    expect(reassignWarningWords(warnings, t).map((one) => one.words)).toEqual(CODES.map((code) => CATALOGUE.en['floor-lineview']![`anyway.${code}`]))
    for (const code of CODES) for (const words of [CATALOGUE.en, CATALOGUE.it, URDU]) expect(words['floor-lineview']![`anyway.${code}`], code).toBeTruthy()
  })

  it('an entry for a person: the team warnings open the window; with a code it does not know, no window', () => {
    expect(anywayWarningsOf(passable(['BASKET_OTHER_TEAM', 'PERSON_OTHER_TEAM']), knownWords(TEAM_WARNINGS, t))!.map((one) => one.code)).toEqual(TEAM_WARNINGS)
    expect(anywayWarningsOf(passable(['BASKET_OTHER_TEAM', 'MORE_THAN_PASSED']), knownWords(TEAM_WARNINGS, t))).toBeNull()
    // An entry for a person: nobody looked at the garment yet asks the same way, in the floor's words.
    const looked = anywayWarningsOf(passable(['CHECK_POINTS_NOT_TICKED', 'PACK_POINTS_NOT_TICKED']), knownWords(ENTRY_WARNINGS, t))!
    expect(looked.every((one) => one.words.length > 20 && !one.words.startsWith('anyway.'))).toBe(true)
  })

  it('the window is drawn over the reason step with its lines and the act; closed, nothing', () => {
    const base = designScreen.cases.find((entry) => entry.id === 'behalf-reason')!.model
    const step = base.step as Extract<LineViewModel['step'], { kind: 'behalf' }>
    const html = draw(createElement(LineViewScreen, { model: { ...base, step: { ...step, teamAnyway: [{ code: 'BASKET_OTHER_TEAM', words: t('anyway.BASKET_OTHER_TEAM') }] } } }))
    expect(html).toContain('data-window="open"')
    expect(html).toContain(t('anyway.BASKET_OTHER_TEAM'))
    expect(html.slice(html.indexOf('data-window="open"'))).toContain(t('action.enter'))
    expect(draw(createElement(LineViewScreen, { model: base }))).not.toContain('data-window="open"')
  })

  it('what one window passed stays passed while the other asks (source pins)', () => {
    const container = src('./LineView.tsx')
    expect(container).toContain("if (shown.kind === 'behalf' && shown.kindAnyway) void sendEntry(kindReasonOf(action.override.reason), shown.passed?.override)")
    expect(container).toContain("if (shown.kind === 'behalf' && shown.teamAnyway) void sendEntry(shown.passed?.kindReason, widerOverride(shown.passed?.override ?? null, action.override.codes, action.override.reason))")
  })
})
