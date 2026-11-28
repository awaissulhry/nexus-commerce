import { createElement } from 'react'
import { renderToString } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { messagesFor } from '../../lib/i18n/messages'
import { I18nProvider } from '../../lib/i18n/provider'
import { MY_DAY_PATH, myDaySchema } from './api'
import { DAY_TILES, dayToneOf } from './model'
import { MeView, type MeModel } from './view/MeView'

/**
 * owb-fl-lm8 (S5 LM round 2; LF look/S5.md row 14; the lead's settle: My day = counts only, no money, no PIN) — Me's three tiles with
 * today's numbers from GET /floor/me/day: the number big on top, the tile in its tone above zero (Started cyan, Done emerald, Problems
 * red), slate at zero; no number known (a site of stations, not read yet) → the tiles as before, never a made-up zero.
 */

const model = (day: MeModel['day']): MeModel => ({
  name: 'Omar Operator',
  role: 'WORKER',
  profile: { team: null, leader: null, departments: [], floorLocales: ['en'] },
  state: 'ready',
  departments: [],
  department: null,
  languageName: 'English',
  settings: { large: false, sound: true },
  online: true,
  waiting: 0,
  recorded: 0,
  jobs: [],
  day,
})
const draw = (day: MeModel['day']) => renderToString(createElement(I18nProvider, { locale: 'en', messages: messagesFor('en', ['floor', 'floor-help2']) }, createElement(MeView, { model: model(day), onAction: () => undefined })))

describe('My day\'s numbers (look row 14)', () => {
  it('come from their own read: counts only (no money key), null at a site of stations', () => {
    expect(MY_DAY_PATH).toBe('/floor/me/day')
    expect(myDaySchema.parse({ counts: { started: 2, done: 1, problems: 0 } }).counts).toEqual({ started: 2, done: 1, problems: 0 })
    expect(myDaySchema.parse({ counts: null }).counts).toBeNull()
    expect(myDaySchema.safeParse({ counts: { started: 2, done: 1 } }).success).toBe(false)
  })

  it('a tile takes its tone above zero, slate at zero or unknown', () => {
    expect(DAY_TILES.map((tile) => dayToneOf(tile, 3))).toEqual(['cyan', 'emerald', 'red'])
    expect(DAY_TILES.map((tile) => dayToneOf(tile, 0))).toEqual(['slate', 'slate', 'slate'])
    expect(dayToneOf('done', null)).toBe('slate')
  })

  it('draws each number over its word, in order, the tone of the ones above zero; "Only you see this." stays', () => {
    const html = draw({ started: 2, done: 1, problems: 0 })
    expect(html.match(/fw-me-daynum/g)?.length).toBe(3)
    const order = ['>2<', 'Started', '>1<', 'Done', '>0<', 'Problems', 'Only you see this.'].map((word) => html.indexOf(word))
    expect(order.every((at) => at > 0)).toBe(true)
    expect([...order].sort((a, b) => a - b)).toEqual(order)
    expect(html).toContain('fw-dept-tone-cyan')
    expect(html).toContain('fw-dept-tone-emerald')
    expect(html).not.toContain('fw-dept-tone-red')
    // owb-fl-lm10 row 14: Problems wears the triangle (P `alert`), as the basket's Problem tile.
    expect(html).toContain('lucide-triangle-alert')
    expect(html).not.toContain('lucide-circle-alert')
  })

  it('no number known: the tiles without a number (never a zero that is not true)', () => {
    const html = draw(null)
    expect(html).not.toContain('fw-me-daynum')
    expect(html).toContain('Started')
    expect(draw(undefined)).not.toContain('fw-me-daynum')
  })
})
