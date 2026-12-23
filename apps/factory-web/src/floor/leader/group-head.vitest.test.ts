import { createElement } from 'react'
import { renderToString } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { messagesFor } from '../../lib/i18n/messages'
import { I18nProvider } from '../../lib/i18n/provider'
import type { BasketTeam } from '../basket/api'
import { basketHome, FRAME, STITCHING } from '../basket/fixtures'
import { deptOf } from '../basket/model'
import { groupLate, groupsOf, groupTitleOf, leaderForYouOf, loadOf, orderDayOf, rowLookOf, teamBasketsOf, teamNumbersOf } from './model'
import { LeaderHomeView, type LeaderHomeViewModel } from './view/LeaderHomeView'

/**
 * owb-fl-lm8 (S5 LM round 2; LF look/S5.md row 17, G6; P/fsteps.js ordGroups `og-h`, lbRow) — the leader's order group head as the
 * prototype draws it ("SEED-C1 · Team suit — riders" over "SEED-SO-0104 · 1 basket · 24/11/2026") and the team rows' sub-line, new
 * design, person ("Mine" for the leader's own), and For-you pictures, from the team read's new fields.
 */

const [first] = basketHome().here
const PICTURE = { fileId: 'file-9', src: 'https://files.example.com/b-0405.jpg', expiresAt: '2026-11-28T12:00:00.000Z' }
const TEAM: BasketTeam = {
  team: { id: 'team-1', name: 'Team Noor', picture: null },
  numbers: { working: 1, waiting: 0, late: 1, problem: 0 },
  forYou: [{ kind: 'PROBLEM', bundleId: 'bnd-B-0405', code: 'B-0405', words: 'Material missing', at: '2026-11-28T09:00:00.000Z', picture: PICTURE }],
  orders: [
    {
      salesOrderId: 'so-104',
      customerCode: 'SEED-C1',
      picture: null,
      subject: 'Team suit — riders',
      number: 'SEED-SO-0104',
      due: '2026-11-24',
      baskets: [{ ...first!, bundleId: 'bnd-B-0405', code: 'B-0405', state: 'WORKING', label: 'Race suit No. 19', pieces: null, worker: { name: 'Tilde Team-leader', mine: true }, flags: { first: false, late: true, problem: false, newDesign: true } }],
    },
  ],
  people: [],
  missing: 0,
  missingSet: false,
  ask: null,
  doneToday: 0,
  handover: null,
}

const model = (): LeaderHomeViewModel => ({
  frame: FRAME,
  pick: { current: deptOf(STITCHING, 'en'), open: false, departments: [deptOf(STITCHING, 'en')!], stations: null, problem: null, busy: false },
  part: 'baskets',
  state: 'ready',
  team: TEAM,
  numbers: teamNumbersOf(TEAM),
  filter: null,
  forYou: leaderForYouOf(TEAM, []),
  groups: groupsOf(TEAM, null).map((group) => ({ group, late: groupLate(group), rows: group.rows.map((row) => rowLookOf(row, 'en', null)) })),
  total: teamBasketsOf(TEAM),
  readAt: 0,
  people: [],
  load: loadOf(TEAM),
  asks: 0,
  chain: null,
  canHandover: false,
  locale: 'en',
})

describe('the Team part\'s chain card (look row 31; P/floor.js linesCard)', () => {
  it('shows the chain\'s picture with "+n", the customer\'s code before its name, and this device\'s step done / all', () => {
    const chainCard = { name: 'Team wear', customer: 'SEED-C4', picture: { fileId: 'file-c', src: 'https://files.example.com/hoodie.jpg' }, more: 1, step: { name: 'Sleeves and finish', department: null, done: 36, total: 96 }, stepsDone: 1, steps: 6 }
    const html = renderToString(createElement(I18nProvider, { locale: 'en', messages: messagesFor('en', ['floor', 'floor-basket', 'floor-board', 'floor-lineview']) }, createElement(LeaderHomeView, { model: { ...model(), part: 'team', chain: 'Team wear', chainCard }, onAction: () => undefined })))
    const part = html.slice(html.indexOf('fw-ld-chain'))
    const order = ['https://files.example.com/hoodie.jpg', '+1', 'SEED-C4 · Team wear', 'Sleeves and finish', '36/96'].map((word) => part.indexOf(word))
    expect(order.every((at) => at >= 0)).toBe(true)
    expect([...order].sort((a, b) => a - b)).toEqual(order)
    // owb-fl-lm10 row 18: the step and its count on ONE line, the step's name cut with "…" (never a second line).
    expect(part).toContain('fw-ld-chips is-one')
    expect(part).toContain('<bdi class="fw-ld-chip-cut">Sleeves and finish</bdi>')
    // Without a card (an older answer): the name alone, as before.
    const plain = renderToString(createElement(I18nProvider, { locale: 'en', messages: messagesFor('en', ['floor', 'floor-basket', 'floor-board', 'floor-lineview']) }, createElement(LeaderHomeView, { model: { ...model(), part: 'team', chain: 'Team wear' }, onAction: () => undefined })))
    expect(plain).toContain('Team wear')
    expect(plain).not.toContain('36/96')
  })
})

describe('the order group head (look row 17)', () => {
  it('first line: the customer\'s CODE and the order\'s subject; without a subject the code alone', () => {
    expect(groupTitleOf({ customerCode: 'SEED-C1', subject: 'Team suit — riders' })).toBe('SEED-C1 · Team suit — riders')
    expect(groupTitleOf({ customerCode: 'SEED-C1', subject: null })).toBe('SEED-C1')
    expect(groupTitleOf({ customerCode: 'SEED-C1' })).toBe('SEED-C1')
  })

  it('the promised day as dd/mm/yyyy, the day itself; nothing for none or a broken one', () => {
    expect(orderDayOf('2026-11-24', 'en')).toBe('24/11/2026')
    expect(orderDayOf('2026-11-24', 'it')).toBe('24/11/2026')
    expect(orderDayOf('2026-11-24', 'ur')).toBe('24/11/2026')
    expect(orderDayOf(null, 'en')).toBe('')
    expect(orderDayOf('24/11/2026', 'en')).toBe('')
  })
})

describe('the team rows (look G6)', () => {
  it('take the row\'s own person ("Mine" for the leader), what the basket is and its new design; else the holder Who has what names', () => {
    const look = rowLookOf(TEAM.orders[0]!.baskets[0]!, 'en', 'Somebody Else')
    expect(look).toMatchObject({ worker: 'Tilde Team-leader', mine: true, label: 'Race suit No. 19', pieces: null, newDesign: true })
    // Sent back by Quality: the leader's row says it, as the worker's own list does.
    expect([look.sentBack, rowLookOf({ ...first!, sentBack: true }, 'en').sentBack]).toEqual([false, true])
    const plain = rowLookOf(first!, 'en', 'Ada Demo')
    expect(plain).toMatchObject({ worker: 'Ada Demo', mine: false, label: null, pieces: null, newDesign: false })
  })

  it('the Baskets part draws the head, the sub-line, New design, "Mine" and the For-you picture', () => {
    const html = renderToString(createElement(I18nProvider, { locale: 'en', messages: messagesFor('en', ['floor', 'floor-basket', 'floor-board', 'floor-lineview']) }, createElement(LeaderHomeView, { model: model(), onAction: () => undefined })))
    expect(html).toContain('SEED-C1 · Team suit — riders')
    const head = ['SEED-SO-0104', ' · 1 basket', ' · 24/11/2026'].map((word) => html.indexOf(word))
    expect(head.every((at) => at > 0)).toBe(true)
    expect([...head].sort((a, b) => a - b)).toEqual(head)
    // The row (its main button): the number, the sub-line, the state, New design, then the person.
    const part = html.slice(html.indexOf('fw-ld-row-main'))
    const row = ['B-0405', 'Race suit No. 19', 'Working', 'New design', 'Mine'].map((word) => part.indexOf(word))
    expect(row.every((at) => at >= 0)).toBe(true)
    expect([...row].sort((a, b) => a - b)).toEqual(row)
    expect(html).toContain(PICTURE.src)
  })
})

describe('an order no team has', () => {
  const loose = { ...TEAM.orders[0]!, salesOrderId: 'so-105', number: 'SEED-SO-0105', subject: 'Gloves', noTeam: true, baskets: [{ ...TEAM.orders[0]!.baskets[0]!, bundleId: 'bnd-B-0500', code: 'B-0500', flags: { first: true, late: false, problem: false } }] }
  const both: BasketTeam = { ...TEAM, orders: [loose, TEAM.orders[0]!] }

  it("stands under the team's own orders and is no load of the team, also when its basket is first", () => {
    expect(groupsOf(both, null).map((group) => group.order.salesOrderId)).toEqual(['so-104', 'so-105'])
    expect(teamBasketsOf(both)).toBe(2)
    expect(loadOf(both)).toEqual({ orders: 1, baskets: 1 })
  })

  it('says "No team yet" on its head and is given out like every order', () => {
    const drawn = { ...model(), team: both, groups: groupsOf(both, null).map((group) => ({ group, late: groupLate(group), rows: group.rows.map((row) => rowLookOf(row, 'en', null)) })) }
    const html = renderToString(createElement(I18nProvider, { locale: 'en', messages: messagesFor('en', ['floor', 'floor-basket', 'floor-board', 'floor-lineview']) }, createElement(LeaderHomeView, { model: drawn, onAction: () => undefined })))
    expect(html.match(/No team yet/g)).toHaveLength(1)
    expect(html.indexOf('No team yet')).toBeGreaterThan(html.indexOf('SEED-SO-0104'))
    expect(html.match(/Give the order…/g)).toHaveLength(2)
  })
})
