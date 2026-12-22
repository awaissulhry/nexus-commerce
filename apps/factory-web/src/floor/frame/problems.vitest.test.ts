import { readFileSync } from 'node:fs'
import { createElement } from 'react'
import { renderToString } from 'react-dom/server'
import { afterEach, describe, expect, it } from 'vitest'
import { LOCALES } from '../../lib/i18n/locales'
import { CATALOGUE, messagesFor, URDU } from '../../lib/i18n/messages'
import { I18nProvider } from '../../lib/i18n/provider'
import type { FloorBoard, FloorBoardCard } from '../board/api'
import { problemsOf } from '../board/model'
import { signedInFrame } from './fixtures'
import { phoneHead } from './phone-head'
import { phoneNavOf } from './phone-nav'
import { PhoneBar, PhoneTabs } from './view/PhoneBars'
import { FloorFrameView } from './view/FloorFrameView'

/**
 * owr-s5-4 F1 (look row F1; P/floor.js floorApp `probs` + `.nb` on the Board tab, the tab row AND the bottom bar) — the team leader's
 * Board tab carries the open problems of the floor's baskets as a red number (written, run at the end: the Owner's rule). The count comes
 * from the Board's own read of the Whole floor (no new read): the frame's host reads it once for a leader, the Board on each read.
 */

const card = (code: string, problem: boolean): FloorBoardCard => ({ bundleId: `b-${code}`, code, picture: null, flags: problem ? { problem: { callId: `c-${code}` } } : {} }) as FloorBoardCard
const dept = { id: 'd-4', number: 4, name: 'Stitching', tone: 'cyan', icon: 'shirt' }
const board = (columns: readonly (readonly FloorBoardCard[])[], ready: readonly FloorBoardCard[] = []): FloorBoard => ({ columns: columns.map((baskets) => ({ department: dept, baskets: [...baskets] })), readyToShip: [...ready] })
const draw = (element: ReturnType<typeof createElement>, locale: (typeof LOCALES)[number] = 'en') => renderToString(createElement(I18nProvider, { locale, messages: messagesFor(locale, ['floor', 'floor-basket']) }, element))

describe('the count: the open problems of the floor\'s baskets (P `S.baskets.filter((b) => b.problem && !b.shipped)`)', () => {
  it('every column and Ready to ship; a basket without a problem never counts', () => {
    expect(problemsOf(board([[card('B-1', true), card('B-2', false)], [card('B-3', true)]], [card('B-4', true)]))).toBe(3)
    expect(problemsOf(board([[card('B-1', false)]]))).toBe(0)
    expect(problemsOf(board([]))).toBe(0)
  })

  it('the head\'s store keeps it per person: another person on the phone starts with none', () => {
    phoneHead.reset()
    phoneHead.noteProblems('w-lead', 4)
    expect(phoneHead.get()).toMatchObject({ person: 'w-lead', problems: 4 })
    phoneHead.noteTeam('w-other', null)
    expect(phoneHead.get().problems).toBeNull()
    // The department window opened before the first answer came stays open.
    phoneHead.reset()
    phoneHead.openPick()
    phoneHead.noteDepartment('w-1', null)
    phoneHead.noteTeam('w-1', null)
    expect(phoneHead.get()).toMatchObject({ person: 'w-1', open: true })
    phoneHead.reset()
  })
})

describe('the red number on Board (the tab row and the bottom bar)', () => {
  afterEach(() => phoneHead.reset())
  const nav = phoneNavOf({ leader: true, onChain: false, path: '/floor', from: null })

  for (const locale of LOCALES) {
    it(`in ${locale}: on Board only, in the red solid step, its words for a screen reader`, () => {
      for (const element of [createElement(PhoneTabs, { nav, onPage: () => undefined, problems: 3 }), createElement(PhoneBar, { nav, onPage: () => undefined, problems: 3 })]) {
        const html = draw(element, locale)
        expect(html.match(/class="fw-fnb fw-dept-tone-red"/g)).toHaveLength(1)
        expect(html).toContain('aria-hidden="true">3</span>')
        expect(html).toContain(CATALOGUE[locale]['floor']!['nav.problems_other']!.replace('{count}', '3'))
        // the number sits on the Board button, not on Baskets, Scan or Me
        const board = html.indexOf(CATALOGUE[locale]['floor']![element.type === PhoneTabs ? 'nav.boardLong' : 'nav.board']!)
        expect(board).toBeGreaterThan(0)
        expect(html.indexOf('fw-fnb')).toBeGreaterThan(board)
        expect(html.indexOf('fw-fnb')).toBeLessThan(html.indexOf(CATALOGUE[locale]['floor']!['nav.scan']!, board))
      }
    })
  }

  it('none, or not read yet: no number', () => {
    expect(draw(createElement(PhoneBar, { nav, onPage: () => undefined, problems: 0 }))).not.toContain('fw-fnb')
    expect(draw(createElement(PhoneTabs, { nav, onPage: () => undefined, problems: null }))).not.toContain('fw-fnb')
    expect(draw(createElement(PhoneTabs, { nav, onPage: () => undefined }))).not.toContain('fw-fnb')
  })

  it('a worker has no Board, so no number', () => {
    expect(draw(createElement(PhoneBar, { nav: phoneNavOf({ leader: false, onChain: false, path: '/floor', from: null }), onPage: () => undefined, problems: 5 }))).not.toContain('fw-fnb')
  })

  it('the frame draws the head\'s count on every page (the bar and the tab row read the same store)', () => {
    phoneHead.noteProblems('w-1', 2)
    const html = draw(createElement(FloorFrameView, { frame: { ...signedInFrame('tile.baskets'), phone: { nav, person: 'w-1' } } }, 'job'))
    expect(html.match(/class="fw-fnb fw-dept-tone-red"/g)).toHaveLength(2)
  })

  it('the words in Urdu (drafts); the bar\'s number sits at the reading end (logical, it turns in Urdu); DS tokens only', () => {
    expect(URDU['floor']!['nav.problems_other']).toContain('{count}')
    const css = readFileSync(new URL('./phone.css', import.meta.url), 'utf8')
    const rule = css.slice(css.indexOf('.fw-fbar .fw-fnb {'))
    expect(rule).toContain('inset-inline-end: 18%;')
    expect(rule.slice(0, rule.indexOf('}'))).not.toMatch(/(^|[^-\w])(left|right)\s*:/m)
    expect(css.slice(css.indexOf('.fw-fnb {'))).toContain('background: var(--fw-dept-solid, var(--nds-danger-strong));')
  })

  it('the count comes from the Board\'s own read of the Whole floor (no new read): the host once for a leader, the Board on each read', () => {
    const host = readFileSync(new URL('./PhoneHeadHost.tsx', import.meta.url), 'utf8')
    expect(host).toContain("readFloorBoard(api, 'floor')")
    expect(host).toContain('if (leader && asked.current.problems !== person)')
    const boardPage = readFileSync(new URL('../board/Board.tsx', import.meta.url), 'utf8')
    expect(boardPage).toContain("if (scope === 'floor' && person) phoneHead.noteProblems(person, problemsOf(answer.value))")
  })
})
