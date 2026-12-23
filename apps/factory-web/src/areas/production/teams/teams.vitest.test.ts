import { readFileSync } from 'node:fs'
import { createElement } from 'react'
import { describe, expect, it } from 'vitest'
import { render, textOf } from '../../../lib/record-thread/parts/testing'
import { chipClassOf } from '../../_shared/record-frame/band-chip'
import { CATALOGUE } from '../../../lib/i18n/messages'
import { Note } from '../../../lib/note/Note'
import { ownLettersOf, pictureOf } from '../../../lib/people-picture/model'
import { pictureSchema, sourceOfPicture } from '../../../lib/people-picture/schema'
import type { TeamsBoard } from './api'
import { BOARD, BY_RULE_SALES, designScreen, KIAN, LIA, NO_TEAM, NOOR, PEOPLE, SPLIT_PRINTED, TOGETHER } from './fixtures'
import { designScreen as partScreen } from './parts/fixtures'
import {
  addTeam,
  boardModelOf,
  candidatesOf,
  canSplitOf,
  evenShares,
  factMarksOf,
  giveDraftOf,
  openDraftOf,
  suggestionOf,
  giveHeldOf,
  lastDayOf,
  lendBodyOf,
  lendDraftOf,
  lendHeldOf,
  lendMaxDayOf,
  lendProblemOf,
  lendTeamsOf,
  loadOf,
  marksOf,
  mayTakeAllOut,
  modeNoteOf,
  partModelOf,
  peopleByTeamOf,
  problemKeyOf,
  putBodyOf,
  putInCharge,
  removeTeam,
  rowFactsOf,
  setMode,
  setShare,
  shareEvenly,
  splitHeldOf,
  startedEmpty,
  sumLineOf,
  takeAllOutHeldOf,
  teamsAnswerOf,
  teamsRightsOf,
  withNoTeam,
  type RowFacts,
} from './model'
import { OrderTeamPartView } from './view/OrderTeamPartView'
import { TeamFactsLine } from './view/TeamFactsLine'
import { TeamsBoardView } from './view/TeamsBoardView'

/**
 * owb-ss7 (S3 web B; design plan § 5za, § 5zd, § 5ze) — Production › Teams (7.1), "Give to a team…" and "Lend a person" (7.2), the
 * order's Team part (7.3). Written, not run (Owner rule: checks at the end). Made-up data (fixtures.ts).
 */

const source = (path: string): string => readFileSync(new URL(path, import.meta.url), 'utf8')
const apiError = (kind: string, issues: { path: string }[] = []) => ({ kind, issues })

describe('7.1 the Teams page — the board model', () => {
  const board = boardModelOf(BOARD, PEOPLE)

  it('"No team yet" first, then the teams in the API\'s order; counts: teams, orders with a team (each once), orders with none', () => {
    expect(board.columns.map((column) => column.key)).toEqual(['none', NOOR.id, KIAN.id, LIA.id])
    expect(board.teams).toBe(3)
    expect(board.withTeam).toBe(4) // order-100 is on two teams: counted once
    expect(board.noTeam).toBe(1)
  })

  it('a board with no "No team yet" column still draws it first, empty', () => {
    const only = boardModelOf({ ...BOARD, columns: BOARD.columns.filter((column) => column.team !== null) }, null)
    expect(only.columns[0]).toMatchObject({ key: 'none', team: null, cards: [] })
    expect(only.noTeam).toBe(0)
  })

  it('null figures: a small team shows "—" (no number of its own), a team with a limit "n of max", without one "n"', () => {
    expect(board.columns.find((column) => column.key === LIA.id)!.load).toEqual({ kind: 'small' })
    expect(board.columns.find((column) => column.key === NOOR.id)!.load).toEqual({ kind: 'of', inWork: 9, max: 12 })
    expect(loadOf({ inWork: 3, maxBaskets: null })).toEqual({ kind: 'count', inWork: 3 })
    // Privacy: Team Lia's card is late, but the API sent no LATE mark: the page never counts one itself.
    expect(board.columns.find((column) => column.key === LIA.id)!.marks.map((mark) => mark.code)).toEqual(['NO_NEW_ORDERS'])
  })

  it('marks: known codes once each, a number after ":", aliases read as one, unknown codes and zero counts left out', () => {
    expect(marksOf(['LATE:1', 'OVER_LIMIT', 'SOMETHING_NEW'])).toEqual([
      { code: 'OVER_LIMIT', count: null },
      { code: 'LATE', count: 1 },
    ])
    expect(marksOf(['missing_today:2', 'MISSING_TODAY'])).toEqual([{ code: 'MISSING_TODAY', count: 2 }])
    expect(marksOf(['TAKES_NO_NEW_ORDER', 'PAUSED'])).toEqual([{ code: 'NO_NEW_ORDERS', count: null }])
    expect(marksOf(['MISSING_TODAY:0'])).toEqual([])
  })

  it('"In charge" only on an order that several teams make', () => {
    const noor = board.columns.find((column) => column.key === NOOR.id)!
    expect(noor.cards.find((card) => card.orderId === 'order-100')!.inCharge).toBe(true)
    expect(noor.cards.find((card) => card.orderId === 'order-104')!.inCharge).toBe(false)
    expect(board.columns.find((column) => column.key === LIA.id)!.cards[0]!.inCharge).toBe(false)
  })

  it('people: the leader first; without people.view no chips (null), with it each team its members and its line', () => {
    expect(board.columns.find((column) => column.key === NOOR.id)!.people!.map((member) => member.name)).toEqual(['Noor Nadir', 'Omar Ortis', 'Petra Pane'])
    expect(board.columns.find((column) => column.key === LIA.id)!.lineId).toBeNull()
    expect(boardModelOf(BOARD, null).columns.every((column) => column.people === null)).toBe(true)
    expect(peopleByTeamOf(null)).toBeNull()
  })


  it('rights from the session: give = production.teams.assign, lend = people.loans.manage, a new team = who keeps the teams or the structure', () => {
    expect(teamsRightsOf(['workorders.view', 'orders.view'])).toEqual({ give: false, lend: false, newTeam: false, editTeam: false, people: false })
    expect(teamsRightsOf(['production.teams.assign', 'people.loans.manage', 'people.structure.manage', 'people.view'])).toEqual({ give: true, lend: true, newTeam: true, editTeam: true, people: true })
    // The production manager: the page sends the leader to them for a team, so they make one; the profile stays with who keeps the structure.
    expect(teamsRightsOf(['people.view', 'people.teams.manage'])).toMatchObject({ newTeam: true, editTeam: false })
  })
})

describe('7.1 the Teams page — what a reader sees', () => {
  const html = (id: string) => render(createElement(TeamsBoardView, { model: designScreen.cases.find((item) => item.id === id)!.model }))

  it('the production manager: the columns, the customer CODE (never a name), "—" with "Small teams show no numbers", marks in words', () => {
    const page = html('manager')
    const text = textOf(page)
    expect(text).toContain('No team yet')
    expect(text).toContain('Team Noor')
    // owb-ss-lm3c (look match): the facts in the prototype's words, the number in bold — "9 of 12 baskets in work".
    expect(text).toMatch(/9\s+of 12 baskets in work/)
    expect(text).toContain('2 missing today')
    // owr-s3-17: these two pins MOVED — the board's marks are the design's flags now, in the design's small letters (teams.js:65)
    expect(text).toContain('over its limit')
    expect(text).toContain('1 late')
    expect(text).toContain('takes no new order')
    expect(text).toContain('Brand Alpha')
    // A line the server sent without a name (a reader without orders.view) keeps the CODE.
    expect(text).toContain('C-GAMMA · 4 baskets')
    expect(page).toContain('aria-label="Small teams show no numbers."')
    expect(text).not.toContain('SOMETHING_NEW')
    expect(text).toContain('Give to a team…')
    expect(text).toContain('Change the team…')
    expect(text).toContain('New team…')
    expect(page).toContain('/w/demo/sales/orders/order-104?tab=production')
    expect(page).toContain('aria-label="Lend Omar Ortis…"')
    expect(page).not.toContain('aria-label="Lend Noor Nadir…"') // the leader is not lent from the board
  })

  it('owb-ss-lm3f: the card\'s department bar — one segment a department in its tone, done / here now / to come in words; none when not known', () => {
    const page = html('manager')
    expect(page).toContain('class="fw-tm-dbar"')
    expect(page).toContain('data-state="NOW"')
    expect(textOf(page)).toContain('Cutting: done')
    expect(textOf(page)).toContain('Packing: to come')
    // Three orders carry a route (order-107, order-104, order-103): one bar a card; order-100 and order-105 none.
    expect(page.match(/class="fw-tm-dbar"/g)!.length).toBe(3)
  })

  it('owb-ss-lm3c look match: the answer line, the facts, not started, "2 teams · in charge", the readers\' note; no phone filter', () => {
    const text = textOf(html('manager'))
    expect(text).toMatch(/3 teams\s*· 4 orders with a team\s*·\s*1 order with no team yet\s*\./)
    expect(text).toMatch(/2\s+orders/)
    // owb-ss-lm3f (S3 lead): an orders.view reader reads the subject and the customer's name, as the prototype's card.
    expect(text).toContain('SO-2026-0107 · Race suits 2027')
    expect(text).toContain('Brand Alpha · not started')
    expect(text).toContain('2 teams · in charge')
    expect(text).not.toContain('All teams')
    expect(textOf(html('sales'))).toContain('The production manager gives orders to teams.')
    expect(html('manager')).toContain('/w/demo/people/structure?unit=')
  })

  it('sales reads: no Give, no New team, no lend, "You read this page"', () => {
    const text = textOf(html('sales'))
    expect(text).toContain('You read this page')
    expect(text).not.toContain('Give to a team…')
    expect(text).not.toContain('New team…')
    expect(html('sales')).not.toContain('Lend ')
  })

  it('"All sites" with several: the page asks for the site; failed: the words and Try again', () => {
    expect(textOf(html('site'))).toContain('Teams work on one site. Choose the site:')
    expect(textOf(html('failed'))).toContain('Try again')
  })

  it('every case draws in Italian too, with no key left on screen', () => {
    for (const item of designScreen.cases) {
      const text = textOf(render(createElement(TeamsBoardView, { model: item.model }), 'it'))
      expect(text, item.id).not.toMatch(/\b(head|column|load|mark|card|people|site|filter|error|notice)\.[A-Za-z]/)
    }
  })
})

describe('7.2 "Give to a team…" — the window model', () => {
  it('the draft from the read: rows, ONE in charge, together or split, the start (Save waits while nothing changed)', () => {
    const draft = giveDraftOf(TOGETHER)
    expect(draft.rows.map((row) => row.teamId)).toEqual([NOOR.id, KIAN.id])
    expect(draft.mode).toBe('TOGETHER')
    expect(draft.inCharge).toBe(NOOR.id)
    expect(giveHeldOf(draft)).toEqual({ key: 'give.held.unchanged' })
    expect(giveDraftOf(SPLIT_PRINTED).mode).toBe('SPLIT')
  })

  it('add / take off / put in charge: a team once, the first team in charge, in charge moves when its team goes', () => {
    let draft = giveDraftOf(NO_TEAM)
    expect(startedEmpty(draft)).toBe(true)
    expect(giveHeldOf(draft)).toEqual({ key: 'give.held.addTeam' })
    draft = addTeam(draft, KIAN.id)
    expect(draft.inCharge).toBe(KIAN.id)
    expect(addTeam(draft, KIAN.id).rows).toHaveLength(1)
    draft = addTeam(draft, NOOR.id)
    draft = putInCharge(draft, NOOR.id)
    expect(draft.inCharge).toBe(NOOR.id)
    expect(putInCharge(draft, 'team-gone').inCharge).toBe(NOOR.id)
    draft = removeTeam(draft, NOOR.id)
    expect(draft.inCharge).toBe(KIAN.id)
    expect(giveHeldOf(draft)).toBeNull()
    expect(putBodyOf(draft)).toEqual({ version: 1, rows: [{ teamId: KIAN.id, inCharge: true, basketShare: null }] })
  })

  it('even split: 12 over 5 → 3 3 2 2 2; 12 over 2 → 6 6; nothing over none', () => {
    expect(evenShares(12, 5)).toEqual([3, 3, 2, 2, 2])
    expect(evenShares(12, 2)).toEqual([6, 6])
    expect(evenShares(5, 0)).toEqual([])
  })

  it('split: shared evenly when chosen, the line "n of 12 baskets are given", held while they do not add up or a share is 0', () => {
    let draft = setMode(giveDraftOf(TOGETHER), 'SPLIT')
    expect(draft.rows.map((row) => row.share)).toEqual([6, 6])
    expect(sumLineOf(draft)).toEqual({ state: 'ok', words: { key: 'give.sum.ok', params: { given: 12, planned: 12 } } })
    expect(giveHeldOf(draft)).toBeNull()
    draft = setShare(draft, NOOR.id, 9)
    expect(sumLineOf(draft)!.state).toBe('over')
    expect(giveHeldOf(draft)).toEqual({ key: 'give.held.notAddUp', params: { given: 15, planned: 12 } })
    draft = setShare(draft, KIAN.id, 0)
    expect(giveHeldOf(draft)).toEqual({ key: 'give.held.shareZero' })
    draft = setShare(draft, KIAN.id, 1)
    expect(sumLineOf(draft)).toMatchObject({ state: 'short', words: { params: { count: 2 } } })
    draft = shareEvenly(draft)
    expect(draft.rows.map((row) => row.share)).toEqual([6, 6])
    expect(setShare(draft, NOOR.id, 99).rows[0]!.share).toBe(12) // never more than the planned baskets
    expect(putBodyOf(draft).rows.map((row) => row.basketShare)).toEqual([6, 6])
  })

  it('adding a team to a split shares again; under two teams they work together; back to together drops the shares', () => {
    let draft = setMode(giveDraftOf(TOGETHER), 'SPLIT')
    draft = addTeam(draft, LIA.id)
    expect(draft.rows.map((row) => row.share)).toEqual([4, 4, 4])
    draft = removeTeam(removeTeam(draft, LIA.id), KIAN.id)
    expect(draft.mode).toBe('TOGETHER')
    expect(draft.rows[0]!.share).toBeNull()
    expect(setMode(setMode(giveDraftOf(TOGETHER), 'SPLIT'), 'TOGETHER').rows.every((row) => row.share === null)).toBe(true)
  })

  it('split is held with words: one team, more teams than baskets, after the print', () => {
    expect(splitHeldOf(giveDraftOf({ ...NO_TEAM, rows: [TOGETHER.rows[0]!] }))).toEqual({ key: 'give.held.splitTwo' })
    const tiny = giveDraftOf({ ...TOGETHER, plannedBaskets: 1 })
    expect(canSplitOf(tiny)).toBe(false)
    expect(splitHeldOf(tiny)).toEqual({ key: 'give.held.splitTooFew', params: { count: 1, teams: 2 } })
    expect(setMode(tiny, 'SPLIT').mode).toBe('TOGETHER')
    expect(splitHeldOf(giveDraftOf(SPLIT_PRINTED))).toEqual({ key: 'give.held.sharedAtPrint' })
  })

  it('after the print: the shares stay (read only), a split row cannot be taken off, a team added works with every basket', () => {
    let draft = giveDraftOf(SPLIT_PRINTED)
    expect(draft.rows.every((row) => row.locked)).toBe(true)
    expect(removeTeam(draft, KIAN.id).rows).toHaveLength(2)
    expect(setShare(draft, NOOR.id, 3).rows[0]!.share).toBe(7)
    expect(setMode(draft, 'TOGETHER').mode).toBe('SPLIT')
    expect(shareEvenly(draft)).toBe(draft)
    expect(sumLineOf(draft)).toBeNull()
    expect(modeNoteOf(draft)).toEqual({ key: 'give.note.sharedAtPrint' })
    draft = addTeam(draft, LIA.id)
    expect(draft.rows[2]).toEqual({ teamId: LIA.id, share: null, locked: false })
    expect(giveHeldOf(draft)).toBeNull()
    expect(putBodyOf(draft).rows).toEqual([
      { teamId: NOOR.id, inCharge: true, basketShare: 7 },
      { teamId: KIAN.id, inCharge: false, basketShare: 5 },
      { teamId: LIA.id, inCharge: false, basketShare: null },
    ])
    expect(removeTeam(draft, LIA.id).rows).toHaveLength(2)
  })

  // owr-s3-16 (prototype teams.js:139 tmSave): this pin MOVED — Save with no row saved "no team" before; it refuses now, in the design's
  // words, and "Take every team out" is the one path to no team.
  it('taking every row off an order that had teams: Save refuses and names the other door; no line promises "no team"', () => {
    const draft = removeTeam(removeTeam(giveDraftOf(TOGETHER), NOOR.id), KIAN.id)
    expect(draft.rows).toEqual([])
    expect(giveHeldOf(draft)).toEqual({ key: 'give.held.addTeamOrOut' })
    expect(modeNoteOf(draft)).toBeNull()
    expect(mayTakeAllOut(draft)).toBe(true)
    expect(takeAllOutHeldOf(draft)).toBeNull()
    expect(putBodyOf(withNoTeam(draft)).rows).toEqual([])
  })

  it('the why goes with the save only when typed', () => {
    const draft = { ...addTeam(giveDraftOf(NO_TEAM), NOOR.id), why: '  a big order ' }
    expect(putBodyOf(draft)).toEqual({ version: 1, rows: [{ teamId: NOOR.id, inCharge: true, basketShare: null }], why: 'a big order' })
  })

  it('"Add a team": the teams not on the order, the suggested one first (worked for this customer, takes new orders), the search', () => {
    // order-107 is C-ALPHA's; Team Noor has another C-ALPHA order (order-104): suggested.
    const draft = giveDraftOf(NO_TEAM)
    const list = candidatesOf(draft, BOARD, '')
    expect(list.map((candidate) => [candidate.facts.face.id, candidate.suggested])).toEqual([
      [NOOR.id, true],
      [KIAN.id, false],
      [LIA.id, false],
    ])
    expect(list[0]!.facts.workedForCustomer).toBe(true)
    expect(candidatesOf(draft, BOARD, 'kian').map((candidate) => candidate.facts.face.id)).toEqual([KIAN.id])
    expect(candidatesOf(draft, BOARD, 'TÉAM lía').map((candidate) => candidate.facts.face.id)).toEqual([LIA.id])
    expect(candidatesOf(draft, null, '')).toEqual([])
  })

  it('owb-ss-lm3c: an order with no team opens with the suggestion on it (worked for the customer, else the least work); never after a team is on it', () => {
    expect(suggestionOf(giveDraftOf(NO_TEAM), BOARD)).toBe(NOOR.id)
    expect(openDraftOf(giveDraftOf(NO_TEAM), BOARD).rows.map((row) => row.teamId)).toEqual([NOOR.id])
    expect(openDraftOf(giveDraftOf(NO_TEAM), BOARD).inCharge).toBe(NOOR.id)
    // No team worked for the customer: the team that takes new orders with the least baskets in work.
    const stranger = { ...BOARD, columns: BOARD.columns.map((column) => ({ ...column, orders: column.orders.map((order) => ({ ...order, customerCode: order.orderId === 'order-107' ? 'C-NEW' : order.customerCode })) })) }
    expect(suggestionOf(giveDraftOf(NO_TEAM), stranger)).not.toBe(LIA.id)
    expect(suggestionOf(giveDraftOf(NO_TEAM), null)).toBeNull()
    expect(suggestionOf(giveDraftOf(TOGETHER), BOARD)).toBeNull()
  })

  it('"worked for this customer" reads the board\'s history: a team with no order of the customer now is marked, the most recent is suggested (fix list item 3)', () => {
    // order-107 is C-ALPHA's; Team Kian has no C-ALPHA order now, but made one in August: marked, not suggested (Noor's is newer).
    const draft = giveDraftOf(NO_TEAM)
    const list = candidatesOf(draft, BOARD, '')
    expect(list.find((candidate) => candidate.facts.face.id === KIAN.id)).toMatchObject({ suggested: false, facts: { workedForCustomer: true } })
    expect(list.find((candidate) => candidate.facts.face.id === LIA.id)!.facts.workedForCustomer).toBe(false)
    // Kian's C-ALPHA order is the newest: Kian is suggested and first.
    const newer: TeamsBoard = { ...BOARD, teams: BOARD.teams.map((team) => (team.id === KIAN.id ? { ...team, workedFor: [{ customerCode: 'C-ALPHA', last: '2026-11-25T08:00:00.000Z' }] } : team)) }
    expect(candidatesOf(draft, newer, '').map((candidate) => [candidate.facts.face.id, candidate.suggested])).toEqual([
      [KIAN.id, true],
      [NOOR.id, false],
      [LIA.id, false],
    ])
  })

  it('a team that takes no new order is never suggested, but it stays in the list with its mark', () => {
    // order-105 is C-BETA's; only Team Lia (takes no new order) and Noor/Kian (order-100, C-BETA) worked for C-BETA.
    const draft = giveDraftOf({ ...NO_TEAM, orderId: 'order-105' })
    const list = candidatesOf(draft, BOARD, '')
    expect(list.find((candidate) => candidate.suggested)!.facts.face.id).toBe(NOOR.id)
    const lia = list.find((candidate) => candidate.facts.face.id === LIA.id)!
    expect(lia.suggested).toBe(false)
    expect(lia.facts.takesNewOrders).toBe(false)
  })

  it('row facts: the read\'s for a team on the order, the board\'s for one added in the window (null figures stay null)', () => {
    const draft = addTeam(giveDraftOf(TOGETHER), LIA.id)
    const facts = rowFactsOf(draft, TOGETHER, BOARD)
    expect(facts.get(NOOR.id)).toMatchObject({ workedForCustomer: true, missingToday: 2, load: { kind: 'of', inWork: 9, max: 12 } })
    expect(facts.get(LIA.id)).toMatchObject({ load: { kind: 'small' }, people: null, takesNewOrders: false })
  })
})

describe('7.2 "Lend a person" — the window model', () => {
  const today = '2026-11-28'

  it('the last day: Today · 3 days · A week · a day picked; at most 31 days (today counts)', () => {
    expect(lastDayOf('TODAY', today, '')).toBe('2026-11-28')
    expect(lastDayOf('THREE_DAYS', today, '')).toBe('2026-11-30')
    expect(lastDayOf('WEEK', today, '')).toBe('2026-12-04')
    expect(lastDayOf('DAY', today, '2026-12-20')).toBe('2026-12-20')
    expect(lastDayOf('DAY', today, '')).toBeNull()
    expect(lendMaxDayOf(today)).toBe('2026-12-28')
  })

  it('held with words: no team, a team with no line (L9), a day out of range, a long reason — and NO reason lends (owr-s3-15 D13)', () => {
    const draft = lendDraftOf({ employeeId: 'emp-omar', name: 'Omar Ortis' }, NOOR.id)
    expect(lendHeldOf(draft, null, today)).toEqual({ key: 'lend.held.team' })
    expect(lendHeldOf({ ...draft, toTeamId: LIA.id }, null, today)).toEqual({ key: 'lend.held.noLine' })
    expect(lendHeldOf({ ...draft, toTeamId: KIAN.id, until: 'DAY', picked: '2026-12-29' }, 'line-b', today)).toEqual({ key: 'lend.held.day', params: { count: 31 } })
    expect(lendHeldOf({ ...draft, toTeamId: KIAN.id, until: 'DAY', picked: '2026-11-27' }, 'line-b', today)).toEqual({ key: 'lend.held.day', params: { count: 31 } })
    // owr-s3-15 (D13; teams.js:106 "Why (not needed)"; plan.md "No reason given" on a lend, the server's owr-s3-4): no reason lends
    expect(lendHeldOf({ ...draft, toTeamId: KIAN.id }, 'line-b', today)).toBeNull()
    expect(lendHeldOf({ ...draft, toTeamId: KIAN.id, reason: '   ' }, 'line-b', today)).toBeNull()
    expect(lendBodyOf({ ...draft, toTeamId: KIAN.id, reason: '  ' }, 'line-b', today, '2026-11-28T09:15:00.000Z', (day) => `${day}T22:59:00.000Z`)?.reason).toBe('')
    expect(lendHeldOf({ ...draft, toTeamId: KIAN.id, reason: 'x'.repeat(301) }, 'line-b', today)).toEqual({ key: 'lend.held.reasonLong', params: { count: 300 } })
    expect(lendHeldOf({ ...draft, toTeamId: KIAN.id, until: 'WEEK', reason: 'a big order' }, 'line-b', today)).toBeNull()
  })

  it('the body of today\'s loans API: the team\'s line, the team, from now to the end of the last day, the reason', () => {
    const draft = { ...lendDraftOf({ employeeId: 'emp-omar', name: 'Omar Ortis' }, NOOR.id), toTeamId: KIAN.id, until: 'THREE_DAYS' as const, reason: ' a big order ' }
    expect(lendBodyOf(draft, 'line-b', today, '2026-11-28T09:15:00.000Z', (day) => `${day}T22:59:00.000Z`)).toEqual({
      employeeId: 'emp-omar',
      toLineId: 'line-b',
      toTeamId: KIAN.id,
      startsAt: '2026-11-28T09:15:00.000Z',
      endsAt: '2026-11-30T22:59:00.000Z',
      reason: 'a big order',
    })
  })

  it('the home team is never offered; refusals in words from today\'s codes', () => {
    expect(lendTeamsOf({ homeTeamId: NOOR.id }, BOARD).map((team) => team.id)).toEqual([KIAN.id, LIA.id])
    expect(lendProblemOf(apiError('conflict', [{ path: 'refusal/LOAN_OVERLAP' }]))).toBe('lend.refusal.LOAN_OVERLAP')
    expect(lendProblemOf(apiError('conflict', [{ path: 'refusal/TEAM_NO_LINE' }]))).toBe('lend.held.noLine')
    expect(lendProblemOf(apiError('conflict', [{ path: 'refusal/SOMETHING' }]))).toBe('error.conflict')
    expect(lendProblemOf(apiError('forbidden'))).toBe('error.forbidden')
  })
})

describe('7.3 the order\'s Team part — per right, and after the print', () => {
  it('the production manager: no team → Give to a team…; teams → Change…', () => {
    expect(partModelOf(NO_TEAM, false)).toMatchObject({ empty: true, button: 'GIVE', answer: { key: 'part.none' } })
    // A restricted order is never said to be open to every worker.
    expect(partModelOf({ ...NO_TEAM, restricted: true }, false)).toMatchObject({ empty: true, answer: { key: 'part.noneNamed' } })
    expect([giveDraftOf({ ...NO_TEAM, restricted: true }).restricted, giveDraftOf(NO_TEAM).restricted]).toEqual([true, false])
    for (const locale of ['en', 'it'] as const) for (const key of ['part.noneNamed', 'part.noneNamedRest', 'give.emptyNamed', 'give.off.lineNamed']) expect(CATALOGUE[locale]['order-teams']?.[key], `${locale} ${key}`).not.toMatch(/Every worker|Ogni operaio/)
    expect(partModelOf(TOGETHER, false)).toMatchObject({ empty: false, button: 'CHANGE', answer: { key: 'part.together', params: { teams: 'Team Noor + Team Kian', team: 'Team Noor' } } })
  })

  it('sales: Ask for another team, then "Asked"; given by its order structure says so', () => {
    expect(partModelOf(BY_RULE_SALES, false)).toMatchObject({ button: 'ASK', byRule: true, answer: { key: 'part.one', params: { team: 'Team Kian' } } })
    expect(partModelOf(BY_RULE_SALES, true).button).toBe('ASKED')
  })

  it('a person with neither right has no button', () => {
    expect(partModelOf({ ...TOGETHER, may: { give: false, ask: false } }, false).button).toBeNull()
  })

  it('in charge is said only when teams work together; a split says each team\'s baskets; before the print they are "to come"', () => {
    expect(partModelOf(TOGETHER, false).chips.map((chip) => chip.inCharge)).toEqual([true, false])
    expect(partModelOf(SPLIT_PRINTED, false).chips.map((chip) => [chip.inCharge, chip.share])).toEqual([
      [false, 7],
      [false, 5],
    ])
    expect(teamsAnswerOf(SPLIT_PRINTED)).toEqual({ key: 'part.split', params: { teams: 'Team Noor: 7 · Team Kian: 5' } })
    expect(teamsAnswerOf({ ...SPLIT_PRINTED, printed: false })).toMatchObject({ key: 'part.splitSoon' })
    expect(partModelOf(SPLIT_PRINTED, false).soon).toBe(false)
    expect(partModelOf(TOGETHER, false).soon).toBe(true)
  })

  it('owr-s3-fin2 (finish audit row 17; teams.js:152): the ask is ONE press — no window, no why; the page says the manager is asked', () => {
    const part = source('./parts/OrderTeamPart.tsx')
    expect(part).toContain('onAsk: sendAsk')
    expect(part).toContain("toast(t('part.askedToast'), 'success')")
    expect(part).not.toContain('AskTeamWindow')
    expect(source('./api.ts')).toContain('{ body: {}, schema: z.object({ taskId: z.string() })')
    expect(CATALOGUE.en['order-teams']?.['part.askedToast']).toBe('The production manager is asked.')
    expect(CATALOGUE.en['order-teams']?.['ask.title']).toBeUndefined()
  })

  it('the part as drawn: the team chips, the one button, the answer, in both languages, no key left', () => {
    for (const item of partScreen.cases) {
      for (const locale of ['en', 'it'] as const) {
        const text = textOf(render(createElement(OrderTeamPartView, { model: item.model }), locale))
        expect(text, `${item.id} ${locale}`).not.toMatch(/\b(part|give|ask|error|common)\.[A-Za-z]/)
      }
    }
    const together = textOf(render(createElement(OrderTeamPartView, { model: partScreen.cases.find((item) => item.id === 'manager-together')!.model })))
    expect(together).toContain('Team Noor')
    // owr-s3-23 (look S2 round 7, S2R7-3): this pin MOVED — the mark was a tag beside the chip; the design says it as small words
    // INSIDE the team's pill, after the leader (prototype teams.js:117 ` · in charge`)
    expect(together).toContain('Team Noor Noor Nadir · in charge Team Kian Kian Kole')
    expect(together).not.toContain('In charge')
    expect(together).toContain('Change the team…')
    const asked = textOf(render(createElement(OrderTeamPartView, { model: partScreen.cases.find((item) => item.id === 'sales-asked')!.model })))
    // owb-ss-lm3c (look match, prototype teamSec): an ask already sent is the yellow "asked" flag where the button was.
    expect(asked).toMatch(/\basked\b/)
    expect(asked).not.toContain('Ask for another team')
  })
})

describe('walls and seams', () => {
  it('a part another page mounts: no session → nothing drawn; no right (403) or no route (404) → no part, no error line', () => {
    const part = source('./parts/OrderTeamPart.tsx')
    expect(part).toContain('const office = useOfficeOrNull()')
    expect(part).toContain('if (!office) return null')
    expect(part).toContain("hidden: problem === 'error.forbidden' || problem === 'error.notFound'")
    expect(problemKeyOf(apiError('forbidden'), false)).toBe('error.forbidden')
    expect(problemKeyOf(apiError('not_found'), false)).toBe('error.notFound')
    expect(problemKeyOf(apiError('conflict'), true)).toBe('error.conflict')
  })

  it('the base\'s slot keeps its export name, props and owner line', () => {
    const part = source('./parts/OrderTeamPart.tsx')
    expect(part).toContain('SLOT — owner: S3 (owb-ss7)')
    expect(part).toContain('export function OrderTeamPart(')
    expect(part).toContain('export interface OrderTeamPartProps {')
    expect(part).toContain('readonly companyId: string')
    expect(part).toContain('readonly orderId: string')
  })

  it('the customer never sees a team: no portal file reads these routes; the board is an office page — the customer\'s name only as the API sends it (orders.view), else the CODE (owb-ss-lm3f, moved from "codes only")', () => {
    expect(source('./api.ts')).not.toMatch(/partyName/)
    expect(source('./view/TeamsBoardView.tsx')).toContain('card.customerName ?? card.customerCode')
  })

  it('no figure about one person: the people chips carry names only, a team\'s figures come from the API', () => {
    const view = source('./view/TeamsBoardView.tsx')
    expect(view).not.toMatch(/member\.(count|baskets|speed|done|rank)/)
    expect(source('./model.ts')).not.toMatch(/\.filter\(\(order\) => order\.late\)\.length/)
  })

  it('the API picture: letters, 12 icons, 10 tones; an unknown kind reads as letters; the API\'s letters win when they are 1–2 letters', () => {
    expect(pictureSchema.parse({ kind: 'PHOTO', icon: 'scissors', colour: 'orange', letters: 'TN' }).kind).toBe('LETTERS')
    expect(pictureOf(sourceOfPicture('Team Noor', { kind: 'ICON', icon: 'scissors', colour: 'orange', letters: 'TN' }, 'team'))).toMatchObject({ look: 'icon', icon: 'scissors', tone: 'orange', who: 'team' })
    expect(pictureOf(sourceOfPicture('Dora Campione', { kind: 'LETTERS', icon: null, colour: null, letters: 'dx' }, 'person')).letters).toBe('DX')
    expect(ownLettersOf('ABC')).toBeNull()
    expect(ownLettersOf('#')).toBeNull()
    expect(pictureOf(sourceOfPicture('Dora Campione', null, 'person')).letters).toBe('DC')
  })

  it('the words: teams-board and order-teams have the same keys in en and it', () => {
    for (const namespace of ['teams-board', 'order-teams']) {
      const en = Object.keys(CATALOGUE.en[namespace] ?? {}).sort()
      const it = Object.keys(CATALOGUE.it[namespace] ?? {}).sort()
      expect(en.length, namespace).toBeGreaterThan(20)
      expect(it, namespace).toEqual(en)
    }
  })

  it('the page replaces the base\'s stub and the window speaks through the window shell', () => {
    expect(source('../../../app/(office)/w/[company]/production/teams/page.tsx')).toContain('<TeamsPage />')
    for (const file of ['./view/GiveTeamsWindow.tsx', './view/LendWindow.tsx']) expect(source(file), file).toContain('<WindowShell')
    // owb-ss-lm3g (S5 ask, owb-fl-lm4): the team leaders' open asks sit after the answer line, before the board (prototype "Asked by a team leader").
    expect(source('./TeamsPage.tsx')).toContain('asks={<TeamAsksPart siteId={siteId} />}')
    expect(source('./view/TeamsBoardView.tsx')).toMatch(/\{asks\}\s*\{model\.notice/)
    // owb-ss-lm3c (look match, prototype lendModal): Lend = one press a team row (Until that day first), the date and Why above; foot Close.
    expect(source('./view/LendWindow.tsx')).toContain("const CHOICES: readonly LendUntil[] = ['DAY', ...LEND_UNTIL.filter((until) => until !== 'DAY')]")
    expect(source('./view/LendWindow.tsx')).not.toContain('act={')
  })
})

// ---- owr-s3-13 (owr-b-18 18.1, #2392; prototype teams.js:91 `.modal.tmmodal` v2.css:1115 · teams.js:105 modalShell `wide` v2.css:408) ----
describe('owr-s3-13: The teams of this order is 780 wide, Lend 860, as the design', () => {
  it('Give names `width={780}`, Lend `width={860}`; neither keeps the DS 660 `size="lg"`', () => {
    const give = source('./view/GiveTeamsWindow.tsx')
    const lend = source('./view/LendWindow.tsx')
    expect(give).toContain('      width={780} // owr-s3-13')
    expect(lend).toContain("title={t('lend.title', { name: draft.name })} width={860} closeHeld=")
    for (const [file, text] of [['give', give], ['lend', lend]] as const) {
      expect(text.match(/<WindowShell\b/g), file).toHaveLength(1)
      expect(text, file).not.toMatch(/<WindowShell[^>]*size="lg"/)
    }
  })
})

// ---- owr-s3-15 (look re-shoot 3: D6 + D12 on W2-T, D13 on W2-L; prototype teams.js:84-109, v2.css:1075, :1115, q-office.css:56-61) ----
describe('owr-s3-15 (D12): The teams of this order as the design — the check, the tint, the flag, the Why field, Take every team out', () => {
  const give = source('./view/GiveTeamsWindow.tsx')
  const facts = source('./view/TeamFactsLine.tsx')
  const hook = source('./use-give.ts')
  const css = source('./teams.css')

  it('D6 — teams.js:99 `icon:\'check\'`: Save wears the check', () => {
    expect(give).toContain("{ words: t('give.act'), onAct: actions.onSave, held: held ? t(held.key, held.params) : null, busy: model.busy, icon: <Check size={14} aria-hidden /> }")
  })

  it('(c) teams.js:88 — the row of the team in charge is tinted with ONE team too, in the primary\'s line and soft ground', () => {
    expect(give).toContain("className={`fw-tm-row${boss ? ' is-boss' : ''}${row.locked")
    expect(give).not.toContain("boss && many ? ' is-boss'")
    expect(css).toMatch(/\.fw-tm-row\.is-boss \{\s*border-color: var\(--nds-primary\);\s*background: var\(--nds-primary-soft\);/)
    expect(giveDraftOf({ ...TOGETHER, rows: TOGETHER.rows.slice(0, 1) }).inCharge).toBe(NOOR.id)
  })

  // owr-s3-16: this pin MOVED — the flag was S3's own span (a copy of the design's `.flag` in teams.css); it is the base's band chip now,
  // the one drawing of that flag, as every other mark of the line (the block "owr-s3-16 … the marks" below).
  it('(d) teams.js:84 — "worked for this customer" is the emerald flag with its check, in small letters (en + it)', () => {
    expect(facts).toContain('<Tag tone="success" className={chipClassOf(\'success\')}>\n              <Check size={12} aria-hidden />\n              {t(\'give.worked\')}')
    expect(facts).not.toContain('<Tag tone="success">')
    expect(chipClassOf('success')).toBe('fw-band-chip is-emerald')
    expect(CATALOGUE.en['order-teams']?.['give.worked']).toBe('worked for this customer')
    expect(CATALOGUE.it['order-teams']?.['give.worked']).toBe('ha lavorato per questo cliente')
  })

  it('(b) v2.css:1075 + q-office.css:60-61 — the Why field 40 high (44 on a phone), its label 12.5 px semibold in the second text colour', () => {
    expect(give).toContain('<Input size="sm" fieldClassName="fw-tm-inp" value={draft.why}')
    expect(css).toMatch(/\.nds-field\.fw-tm-inp \{\s*height: 40px;/)
    expect(css).toMatch(/\.fw-tm-field > span:first-child \{\s*font-size: var\(--nds-font-size-sm-plus\);\s*font-weight: var\(--nds-font-weight-semibold\);\s*color: var\(--nds-text-2\);/)
    expect(css).toMatch(/@media \(max-width: 719px\) \{\s*\.nds-field\.fw-tm-inp \{\s*height: 44px;/)
  })

  it('(a) teams.js:98 / :144 — "Take every team out": the design\'s line and button for an order that has a team (en + it)', () => {
    expect(give).toContain('{mayTakeAllOut(draft) ? (\n        <div className="fw-tm-off">')
    expect(give).toContain("<span className=\"fw-tm-quiet\">{t(draft.restricted ? 'give.off.lineNamed' : 'give.off.line')}</span>")
    expect(give).toContain('heldReason={offHeld ? t(offHeld.key, offHeld.params) : null} onClick={actions.onTakeAllOut}>')
    expect(CATALOGUE.en['order-teams']?.['give.off.line']).toBe('This order with no team at all: every worker sees its baskets.')
    expect(CATALOGUE.en['order-teams']?.['give.off.act']).toBe('Take every team out')
    for (const key of ['give.off.line', 'give.off.act']) expect(CATALOGUE.it['order-teams']?.[key], key).toBeTruthy()
    expect(css).toMatch(/\.fw-tm-off \{[^}]*justify-content: space-between;[^}]*padding-top: var\(--nds-space-10\);\s*border-top: 1px solid var\(--nds-border-subtle\);/)
  })

  it('it is a new face on the SAME command: the PUT with no row at the version read, the why when typed — never a new route', () => {
    const draft = giveDraftOf(TOGETHER)
    expect(mayTakeAllOut(draft)).toBe(true)
    expect(takeAllOutHeldOf(draft)).toBeNull()
    expect(putBodyOf(withNoTeam(draft))).toEqual({ version: 3, rows: [] })
    expect(putBodyOf(withNoTeam({ ...draft, why: ' the customer asked ' }))).toEqual({ version: 3, rows: [], why: 'the customer asked' })
    // an order with no team has nothing to take out: the line is not drawn
    expect(mayTakeAllOut(giveDraftOf(NO_TEAM))).toBe(false)
    // a share fixed at the first print stays (the server's SHARES_FIXED): the button waits with words
    expect(takeAllOutHeldOf(giveDraftOf(SPLIT_PRINTED))).toEqual({ key: 'give.held.sharedAtPrint' })
    expect(hook).toContain('put(current.orderId, withNoTeam(current.draft))')
    expect(hook).toContain('putOrderTeams(api, orderId, putBodyOf(draft))')
    expect(hook.match(/putOrderTeams\(/g)).toHaveLength(1)
    expect(hook).toContain('onTakeAllOut: clear,')
  })

  it('teams.js:144 tmClear\'s toast: the Teams page says the order has no team now (en + it)', () => {
    expect(source('./TeamsPage.tsx')).toContain("setNotice({ key: answer.rows.length > 0 ? 'notice.saved' : answer.restricted ? 'notice.noTeamNamed' : 'notice.noTeam' })")
    expect(CATALOGUE.en['teams-board']?.['notice.noTeamNamed']).toBe('The order has no team now. Only team leaders, the people named for it today, and the people who cut, pick or repair it see its baskets.')
    expect(CATALOGUE.en['teams-board']?.['notice.noTeam']).toBe('The order has no team now. Every worker sees its baskets.')
    expect(CATALOGUE.it['teams-board']?.['notice.noTeam']).toBeTruthy()
  })
})

describe('owr-s3-15 (D13): Lend as the design — "Why (not needed)", the two fields 40 high, the sentence\'s comma', () => {
  const lend = source('./view/LendWindow.tsx')
  const css = source('./teams.css')

  it('(a) teams.js:106 — the label says "Why (not needed)"; the words that asked for a reason are gone (en + it)', () => {
    expect(CATALOGUE.en['teams-board']?.['lend.reason']).toBe('Why (not needed)')
    expect(CATALOGUE.it['teams-board']?.['lend.reason']).toBe('Perché (facoltativo)')
    for (const locale of ['en', 'it'] as const) expect(CATALOGUE[locale]['teams-board']?.['lend.held.reason'], locale).toBeUndefined()
    expect(source('./model.ts')).not.toContain("words('lend.held.reason')")
  })

  it('the server takes no reason (owr-s3-4): the contract\'s reason is not needed, none or blank is kept as "No reason given"', () => {
    expect(source('../../../../../factory-api/src/modules/people/teams/contract.ts')).toContain('reason: z.string().trim().max(LOAN_LIMITS.reason).optional()')
    expect(source('../../../../../factory-api/src/modules/people/teams/loans.ts')).toContain('const reason = loanReasonOf(body.reason)')
  })

  it('(b) q-office.css:60-61 — the last day and the Why are 40 high (44 on a phone)', () => {
    expect(lend).toContain('<DateField className="fw-tm-date" value={draft.picked || model.today}')
    expect(lend).toContain('<Input size="sm" fieldClassName="fw-tm-inp" value={draft.reason}')
    expect(css).toMatch(/\.nds-datefield\.fw-tm-date > \.nds-listbox-btn \{\s*min-height: 40px;/)
    expect(css).toMatch(/\.nds-datefield\.fw-tm-date > \.nds-listbox-btn \{\s*min-height: 44px;/)
  })

  it('(c) teams.js:105 — "…until when, and why." (en + it)', () => {
    expect(CATALOGUE.en['teams-board']?.['lend.body']).toBe('The home team stays. After the last day the person is back in it. The history keeps who lent whom, until when, and why.')
    expect(CATALOGUE.it['teams-board']?.['lend.body']).toMatch(/fino a quando, e perché\.$/)
  })
})

// ---- owr-s3-16 (the "seen, left" list of owr-s3-15: the teams window; prototype teams.js:84, :88, :96, :139, v2.css:77-79, :856, :1115-1119) ----
// Written, not run by the builder (the lead runs the checks).
describe('owr-s3-16: The teams of this order — the marks are the design\'s flags (teams.js:84)', () => {
  const facts = source('./view/TeamFactsLine.tsx')
  const css = source('./teams.css')
  const row = (over: Partial<RowFacts> = {}): RowFacts => ({
    face: NOOR,
    leaderName: 'Noor Nadir',
    people: 4,
    load: { kind: 'of', inWork: 13, max: 12 },
    workedForCustomer: true,
    takesNewOrders: false,
    overLimit: true,
    missingToday: 2,
    late: 3,
    ...over,
  })

  it('the design\'s order: worked for this customer · takes no new order · over its limit · n missing today · n late', () => {
    expect(factMarksOf(row())).toEqual({ worked: true, marks: [{ code: 'NO_NEW_ORDERS', count: null }, { code: 'OVER_LIMIT', count: null }, { code: 'MISSING_TODAY', count: 2 }, { code: 'LATE', count: 3 }] })
    expect(factMarksOf(row({ workedForCustomer: false, takesNewOrders: true, overLimit: false, missingToday: null, late: null }))).toEqual({ worked: false, marks: [] })
  })

  it('each mark is the base\'s band chip on a DS Tag, in the design\'s tone, with its icon — never a flag of S3\'s own', () => {
    expect(facts).toContain("import { chipClassOf } from '../../../_shared/record-frame/band-chip'")
    expect(facts).toContain('const MARK_ICON: Readonly<Record<MarkCode, LucideIcon>> = { NO_NEW_ORDERS: Pause, OVER_LIMIT: AlertTriangle, MISSING_TODAY: AlertTriangle, LATE: Clock }')
    expect(facts).toContain('<Tag key={mark.code} tone={tone} className={chipClassOf(tone)}>\n                <Icon size={12} aria-hidden />')
    // the copy of the flag's look is gone from S3's sheet and view
    expect(facts).not.toContain('fw-tm-flag')
    expect(css).not.toContain('fw-tm-flag')
    // the tones: slate (takes no new order), red (over its limit, late), yellow (missing today), emerald (worked)
    const html = render(createElement(TeamFactsLine, { facts: row() }))
    const flags = [...html.matchAll(/<span class="nds-tag (\w+) fw-band-chip is-(\w+)">(.*?)<\/span>/g)].map((hit) => [hit[1], hit[2], textOf(hit[3]!)])
    expect(flags).toEqual([
      ['success', 'emerald', 'worked for this customer'],
      ['neutral', 'slate', 'takes no new order'],
      ['danger', 'red', 'over its limit'],
      ['warning', 'yellow', '2 missing today'],
      ['danger', 'red', '3 late'],
    ])
    // an icon in every flag (lucide draws an svg), 12 px
    expect(html.match(/<span class="nds-tag \w+ fw-band-chip is-\w+"><svg[^>]*width="12"/g)).toHaveLength(5)
  })

  // owr-s3-17: the last line of this pin MOVED — the board said "Over its limit" in its own words; its marks are the design's flags
  // now and say the design's small letters too (teams.js:65), so the two catalogues say one mark in the same words.
  it('the flags\' words in small letters, en + it; the board\'s flags say the same words', () => {
    const en = CATALOGUE.en['order-teams'] ?? {}
    expect([en['mark.NO_NEW_ORDERS'], en['mark.OVER_LIMIT'], en['mark.MISSING_TODAY_n'], en['mark.LATE_n']]).toEqual(['takes no new order', 'over its limit', '{count} missing today', '{count} late'])
    for (const locale of ['en', 'it'] as const)
      for (const key of ['mark.OVER_LIMIT', 'mark.NO_NEW_ORDERS', 'mark.MISSING_TODAY', 'mark.MISSING_TODAY_n', 'mark.LATE', 'mark.LATE_n']) {
        const said = CATALOGUE[locale]['order-teams']?.[key] ?? ''
        expect(said, `${locale} ${key}`).toBeTruthy()
        expect(said, `${locale} ${key}`).toBe(said.toLocaleLowerCase(locale))
      }
    expect(CATALOGUE.en['teams-board']?.['mark.OVER_LIMIT']).toBe('over its limit')
  })
})

describe('owr-s3-16: The teams of this order — Save with no row refuses (teams.js:139)', () => {
  const give = source('./view/GiveTeamsWindow.tsx')

  it('no row: Save waits with the design\'s words; an order that had no team is told "Add a team first." only (it has no "Take every team out")', () => {
    expect(giveHeldOf(giveDraftOf(NO_TEAM))).toEqual({ key: 'give.held.addTeam' })
    const emptied = removeTeam(removeTeam(giveDraftOf(TOGETHER), NOOR.id), KIAN.id)
    expect(giveHeldOf(emptied)).toEqual({ key: 'give.held.addTeamOrOut' })
    expect(mayTakeAllOut(giveDraftOf(NO_TEAM))).toBe(false)
    expect(CATALOGUE.en['order-teams']?.['give.held.addTeamOrOut']).toBe('Add a team first. Or press “Take every team out”.')
    expect(CATALOGUE.it['order-teams']?.['give.held.addTeamOrOut']).toContain(CATALOGUE.it['order-teams']?.['give.off.act'] ?? '?')
    // the hook asks the same gate before the PUT
    expect(source('./use-give.ts')).toContain('if (!current.draft || !current.orderId || current.busy || giveHeldOf(current.draft)) return')
  })

  // owr-s3-17 round 3: the first pin MOVED — the line was quiet words; it is the design's info note with its icon now (teams.js:93),
  // the same ONE line in the same words (the block "owr-s3-17 round 3" below pins the note).
  it('the empty window says the design\'s ONE line; the words that promised "no team" by Save are gone (en + it)', () => {
    expect(give).toContain("<Note tone=\"info\" icon={<Info aria-hidden />}>\n          {t(draft.restricted ? 'give.emptyNamed' : 'give.empty')}\n        </Note>")
    expect(give).not.toContain('give.note.noTeam')
    expect(source('./model.ts')).not.toContain('give.note.noTeam')
    for (const locale of ['en', 'it'] as const) expect(CATALOGUE[locale]['order-teams']?.['give.note.noTeam'], locale).toBeUndefined()
    expect(CATALOGUE.en['order-teams']?.['give.empty']).toBe('Add a team below. With no team, every worker sees the baskets of this order.')
  })
})

describe('owr-s3-16: The teams of this order — the row box and the "Add a team" cards (v2.css:1115, :1119, :856)', () => {
  const css = source('./teams.css')

  it('a row: a 1.5 px line, corner 12, 8 / 10 px inside, its 38 px picture, the name in bold; the rows 6 px apart', () => {
    expect(css).toMatch(/\.fw-tm-row \{[^}]*gap: var\(--nds-space-8\) var\(--nds-space-10\);\s*padding: var\(--nds-space-8\) var\(--nds-space-10\);\s*border: 1\.5px solid var\(--nds-border\);\s*border-radius: var\(--nds-radius-2xl\);\s*background: var\(--nds-surface\);/)
    expect(css).toMatch(/\.fw-tm-row > \.fw-ppic \{\s*width: 38px;\s*height: 38px;/)
    expect(css).toMatch(/\.fw-tm-row \.fw-tm-row-name,\s*\.fw-tm-cand \.fw-tm-row-name \{\s*font-weight: var\(--nds-font-weight-bold\);/)
    expect(css).toMatch(/\.fw-tm-rows,\s*\.fw-tm-cands \{\s*display: flex;\s*flex-direction: column;\s*gap: var\(--nds-space-6\);/)
    // the team in charge keeps its tint over the new line (owr-s3-15 D12 c): the rule stands after the row's
    expect(css.indexOf('.fw-tm-row.is-boss {')).toBeGreaterThan(css.indexOf('.fw-tm-row {'))
  })

  it('an "Add a team" card: the design\'s choice card — a 1.5 px line, corner 12, 8 / 12 px inside, its 34 px picture; over it the line goes strong', () => {
    expect(css).toMatch(/\.fw-tm-cand \{[^}]*gap: var\(--nds-space-12\);\s*width: 100%;\s*padding: var\(--nds-space-8\) var\(--nds-space-12\);\s*border: 1\.5px solid var\(--nds-border\);\s*border-radius: var\(--nds-radius-2xl\);/)
    expect(css).toMatch(/\.fw-tm-cand > \.fw-ppic \{\s*width: 34px;\s*height: 34px;/)
    expect(css).toMatch(/\.fw-tm-cand:hover \{\s*border-color: var\(--nds-border-strong\);/)
    expect(css).toMatch(/\.fw-tm-cand:focus-visible \{\s*outline: 2px solid var\(--nds-text-link\);\s*outline-offset: -2px;/)
  })

  it('a long list scrolls in its own box on a PC (232 px), never on a phone; "Add a team" / "To which team" are 13 px semibold', () => {
    expect(css).toMatch(/@media \(min-width: 720px\) \{\s*\.fw-tm-cands \{\s*max-height: 232px;\s*overflow: auto;/)
    expect(css).toMatch(/\.fw-tm-h3 \{\s*margin: 0;\s*font-size: var\(--nds-font-size-base\);\s*font-weight: var\(--nds-font-weight-semibold\);/)
    // tokens only in what this PR wrote
    expect(css.replace(/\/\*[\s\S]*?\*\//g, '')).not.toMatch(/#[0-9a-fA-F]{3,8}\b|rgba?\(|hsla?\(/)
  })
})

// ---- owr-s3-17 (look re-shoot 4, R4-2: the last sizes; owr-s3-16's "Left, named" b + c; prototype teams.js:62, :65, :71, :84-108,
// ui.js:49, v2.css:67, :77-79, :802, :1115-1116, q-office.css:61, base.css:58) ----
// Written, not run by the builder (the lead runs the checks).
describe('owr-s3-17 (R4-2): the last sizes of the two team windows', () => {
  const css = source('./teams.css').replace(/\/\*[\s\S]*?\*\//g, '')
  const lend = source('./view/LendWindow.tsx')

  it('Lend — teams.js:105 `pFace(pid, 44)`: the face is 44 px (the picture part\'s large size is 48), its letters at the design\'s share of it', () => {
    expect(lend).toContain("<PeoplePicture source={{ name: draft.name, who: 'person' }} size=\"lg\" nameBeside />")
    expect(css).toMatch(/\.fw-tm-lend-who > \.fw-ppic\.is-lg \{\s*width: 44px;\s*height: 44px;\s*font-size: calc\(44px \* 0\.38\);\s*\}/)
    // three classes: over the picture part's own `.fw-ppic.is-lg` whatever the order of the two sheets
    expect(source('../../../lib/people-picture/people-picture.css')).toMatch(/\.fw-ppic\.is-lg \{\s*width: var\(--nds-space-48\);/)
  })

  it('Lend — teams.js:105 `<p class="muted">`: the sentence at the body\'s 13 px; the teams window\'s own note keeps the 12 px of a `.small` line', () => {
    expect(lend).toContain("<p className=\"fw-tm-note\">{t('lend.body')}</p>")
    expect(css).toMatch(/\.fw-tm-lend > \.fw-tm-note \{\s*font-size: var\(--nds-font-size-base\);\s*\}/)
    // owr-s3-19 (look re-shoot 6, R6-1 + R6-2): the teams window's parts 10 px apart (v2.css:1074), Lend's 14 (v2.css:851)
    expect(css).toMatch(/\.fw-tm-give \{[^}]*gap: var\(--nds-space-10\);/)
    expect(css).toMatch(/\.fw-tm-lend \{[^}]*gap: var\(--nds-space-14\);/)
    expect(css).toMatch(/\.fw-tm-note \{\s*margin: 0;\s*font-size: var\(--nds-font-size-sm\);\s*color: var\(--nds-text-2\);/)
  })

  it('the teams window — base.css:58, v2.css:1116: a row\'s two lines of words at the design\'s line height (a row with a flag was 77 high, the design\'s 81)', () => {
    expect(css).toMatch(/\.fw-tm-row-t \{\s*display: flex;\s*flex-direction: column;\s*gap: var\(--nds-space-2\);\s*min-width: 0;\s*line-height: 1\.45;\s*\}/)
    // the row and the "Add a team" card share the block of words, so both follow (v2.css:1119 `.tm-add .choice` holds the same `.tm-t`)
    expect(source('./view/GiveTeamsWindow.tsx').match(/<span className="fw-tm-row-t">/g)).toHaveLength(2)
  })

  it('tokens only in the sheet', () => {
    expect(css).not.toMatch(/#[0-9a-fA-F]{3,8}\b|rgba?\(|hsla?\(/)
  })
})

describe('owr-s3-17 (teams.js:90, :92; v2.css:802; q-office.css:61): the teams window\'s pressed buttons wear the unit window\'s pill — the SAME rule', () => {
  const give = source('./view/GiveTeamsWindow.tsx')
  const css = source('./teams.css')
  const structureCss = source('../../people/structure/structure.css')

  it('They work together / They split the baskets and In charge / Put in charge carry `fw-fs-pill` and say pressed; the solid pressed face is gone', () => {
    expect(give).toContain("<Button size=\"sm\" className=\"fw-fs-pill\" aria-pressed={!split} onClick={() => actions.onMode('TOGETHER')}")
    expect(give).toContain("<Button size=\"sm\" className=\"fw-fs-pill\" aria-pressed={split} onClick={() => actions.onMode('SPLIT')}")
    expect(give).toContain("<Button size=\"sm\" className=\"fw-fs-pill\" aria-pressed={boss} title={t('give.inChargeHint')} onClick={() => actions.onInCharge(row.teamId)}>")
    expect(give.match(/className="fw-fs-pill" aria-pressed=/g)).toHaveLength(3)
    expect(give).not.toContain(' active={')
  })

  it('ONE pressed rule: it lives in the Factory structure\'s sheet, the window loads that sheet, and teams.css writes no pressed face', () => {
    expect(give).toContain("import '../../../people/structure/structure.css'\nimport '../teams.css'")
    expect(structureCss.match(/\.fw-fs-pill\.nds-btn\[aria-pressed='true'\]/g)).toHaveLength(1)
    expect(structureCss).toMatch(/\.fw-fs-pill\.nds-btn\[aria-pressed='true'\],\s*\.fw-fs-kinds \.fw-fs-kind\.nds-btn\[aria-pressed='true'\] \{\s*background: var\(--nds-primary-soft\);\s*border-color: var\(--nds-primary\);\s*color: var\(--nds-primary\);/)
    expect(css).not.toContain('fw-fs-pill')
    expect(css).not.toContain('aria-pressed')
  })

  it('30 high, 40 on a phone (the pill\'s own rule); "Share them evenly" is 40 on a phone too (`fw-fs-sbtn`, the same phone rule)', () => {
    expect(structureCss).toMatch(/\.fw-fs-pill\.nds-btn \{\s*height: 30px;/)
    expect(structureCss).toMatch(/@media \(max-width: 719px\) \{\s*\.fw-fs-pill\.nds-btn \{\s*height: 40px;/)
    expect(give).toContain('<Button size="sm" className="fw-fs-sbtn" onClick={actions.onEven}>')
    expect(structureCss).toMatch(/@media \(max-width: 719px\) \{\s*\.nds-btn\.sm\.fw-fs-sbtn \{\s*height: 40px;/)
  })

  it('the design\'s icons: users · swap on the two ways, the person with a check on In charge / Put in charge', () => {
    expect(give).toContain("<Users size={14} aria-hidden />\n              {t('give.mode.TOGETHER')}")
    expect(give).toContain("<ArrowRightLeft size={14} aria-hidden />\n              {t('give.mode.SPLIT')}")
    expect(give).toContain("<UserCheck size={14} aria-hidden />\n                      {boss ? t('give.inCharge') : t('give.putInCharge')}")
    expect(give).not.toContain('<Split ')
  })
})

describe('owr-s3-17 (teams.js:62, :65, :71; ui.js:49 lateFlag; v2.css:77-79): the Teams board\'s marks are the design\'s flags', () => {
  const view = source('./view/TeamsBoardView.tsx')
  const manager = designScreen.cases.find((item) => item.id === 'manager')!.model
  const flagsOf = (html: string) => [...html.matchAll(/<span class="nds-tag (\w+) fw-band-chip is-(\w+)">(.*?)<\/span>/g)].map((hit) => [hit[1], hit[2], textOf(hit[3]!)])
  const columnOf = (html: string, team: string) => html.slice(html.indexOf(`<section class="fw-tm-col" aria-label="${team}">`)).split('</section>')[0]!

  it('each mark is the base\'s band chip on a DS Tag, in the design\'s tone, with its 12 px icon — no plain DS tag stays on the board', () => {
    expect(view).toContain("import { chipClassOf, flagClassOf } from '../../../_shared/record-frame/band-chip'")
    expect(view.match(/<Tag /g)).toHaveLength(5)
    expect(view.match(/<Tag [^>]*className=\{(chipClassOf|flagClassOf)\(/g)).toHaveLength(5)
    const page = render(createElement(TeamsBoardView, { model: manager }))
    const flags = flagsOf(page)
    const flag = (words: string) => flags.find((each) => each[2] === words)
    expect(flag('over its limit')).toEqual(['danger', 'red', 'over its limit'])
    expect(flag('takes no new order')).toEqual(['neutral', 'slate', 'takes no new order'])
    expect(flag('2 missing today')).toEqual(['warning', 'yellow', '2 missing today'])
    expect(flag('1 late')).toEqual(['danger', 'red', '1 late'])
    // a card: Late (ui.js:49), and "2 teams · in charge" in the design's violet (teams.js:62)
    expect(flag('Late')).toEqual(['danger', 'red', 'Late'])
    expect(flag('2 teams · in charge')).toEqual(['info', 'violet', '2 teams · in charge'])
    expect(flag('2 teams')).toEqual(['info', 'violet', '2 teams'])
    // every tag of the page is a flag, each with its icon
    expect(page.match(/class="nds-tag /g)!.length).toBe(flags.length)
    expect(page.match(/<span class="nds-tag \w+ fw-band-chip is-\w+"><svg[^>]*width="12"/g)!.length).toBe(flags.length)
  })

  it('a split order\'s card: "split · 3 baskets" in the design\'s blue with the design\'s swap', () => {
    const split: TeamsBoard = { ...BOARD, columns: BOARD.columns.map((column) => (column.team?.id === NOOR.id ? { ...column, orders: column.orders.map((order) => (order.orderId === 'order-104' ? { ...order, share: 3 } : order)) } : column)) }
    const page = render(createElement(TeamsBoardView, { model: { ...manager, board: boardModelOf(split, PEOPLE) } }))
    expect(flagsOf(page).find((each) => each[2] === 'split · 3 baskets')).toEqual(['info', 'blue', 'split · 3 baskets'])
    expect(view).toContain("<ArrowRightLeft size={12} aria-hidden />\n            {t('card.splitShare', { count: card.share })}")
    expect(view).not.toContain('ArrowLeftRight')
  })

  it('teams.js:65 — the flags stand where the design puts them: over its limit · takes no new order after the baskets, n missing today · n late after the people', () => {
    const page = render(createElement(TeamsBoardView, { model: manager }))
    expect(textOf(columnOf(page, 'Team Kian'))).toMatch(/14\s+of 12 baskets in work\s+over its limit\s+4\s+people\s+1 late/)
    expect(textOf(columnOf(page, 'Team Noor'))).toMatch(/9\s+of 12 baskets in work\s+6\s+people\s+2 missing today/)
    expect(view).toContain("const LOAD_MARKS: readonly MarkCode[] = ['OVER_LIMIT', 'NO_NEW_ORDERS']")
    expect(view).toContain('{column.marks.filter((mark) => LOAD_MARKS.includes(mark.code)).map(flag)}\n          {team.people !== null ?')
    expect(view).toContain('{column.marks.filter((mark) => !LOAD_MARKS.includes(mark.code)).map(flag)}\n        </div>')
  })

  it('teams.js:71 — a reader\'s "You read this page" is the slate flag with the eye (en + it)', () => {
    const sales = designScreen.cases.find((item) => item.id === 'sales')!.model
    expect(flagsOf(render(createElement(TeamsBoardView, { model: sales }))).find((each) => each[2] === 'You read this page')).toEqual(['neutral', 'slate', 'You read this page'])
    expect(flagsOf(render(createElement(TeamsBoardView, { model: sales }), 'it')).some((each) => each[1] === 'slate' && each[2] === CATALOGUE.it['teams-board']?.['head.readOnly'])).toBe(true)
  })

  it('the board\'s mark words are the design\'s small letters, the same as the window\'s (en + it)', () => {
    for (const locale of ['en', 'it'] as const)
      for (const key of ['mark.OVER_LIMIT', 'mark.NO_NEW_ORDERS', 'mark.MISSING_TODAY', 'mark.MISSING_TODAY_n', 'mark.LATE', 'mark.LATE_n']) {
        const said = CATALOGUE[locale]['teams-board']?.[key] ?? ''
        expect(said, `${locale} ${key}`).toBeTruthy()
        expect(said, `${locale} ${key}`).toBe(said.toLocaleLowerCase(locale))
        expect(said, `${locale} ${key}`).toBe(CATALOGUE[locale]['order-teams']?.[key])
      }
    // a card's own flag keeps the design's capital (ui.js:49 "Late")
    expect(CATALOGUE.en['teams-board']?.['card.late']).toBe('Late')
  })
})

// ---- owr-s3-17 round 3 (look re-shoot 5, R5-2 + the empty window; prototype js/teams.js:93, :96) ----
// Written, not run by the builder (the lead runs the checks).
describe('owr-s3-17 round 3: The teams of this order — no "Suggested" mark on a card; the empty window\'s line is the design\'s info note', () => {
  const give = source('./view/GiveTeamsWindow.tsx')

  it('R5-2 — teams.js:96: an "Add a team" card carries the team\'s name and facts only; the word is gone (en + it)', () => {
    expect(give).toContain('<span className="fw-tm-row-name">{candidate.facts.face.name}</span>\n                    <TeamFactsLine facts={candidate.facts} />')
    expect(give).not.toContain('candidate.suggested')
    expect(give).not.toContain('give.suggested')
    for (const locale of ['en', 'it'] as const) expect(CATALOGUE[locale]['order-teams']?.['give.suggested'], locale).toBeUndefined()
    // the only tags left in the window are a locked share and "together" on a printed split — none on a card to add
    expect(give.match(/<Tag /g)).toHaveLength(2)
    const card = give.slice(give.indexOf('<button type="button" className="fw-tm-cand"'), give.indexOf('<Plus size={16} aria-hidden />'))
    expect(card).not.toContain('<Tag')
  })

  it('the order of the cards is as it was: the team the window would choose first, then the API\'s order', () => {
    // order-107 is C-ALPHA's; Team Noor worked for C-ALPHA most recently and takes new orders
    const list = candidatesOf(giveDraftOf(NO_TEAM), BOARD, '')
    expect(list[0]!.facts.face.id).toBe(NOOR.id)
    expect(list.map((candidate) => candidate.suggested)).toEqual([true, ...list.slice(1).map(() => false)])
    // the model still knows it (the opening draft takes that team): only the mark on the card went
    expect(suggestionOf(giveDraftOf(NO_TEAM), BOARD)).toBe(NOOR.id)
  })

  it('teams.js:93 — the empty window: the shared note part (lib/note), tone info, with the info icon and the design\'s exact words', () => {
    expect(give).toContain("import { Note } from '../../../../lib/note/Note'")
    expect(give).toContain("<Note tone=\"info\" icon={<Info aria-hidden />}>\n          {t(draft.restricted ? 'give.emptyNamed' : 'give.empty')}\n        </Note>")
    expect(give).not.toContain("<p className=\"fw-tm-quiet\">{t('give.empty')}</p>")
    expect(CATALOGUE.en['order-teams']?.['give.empty']).toBe('Add a team below. With no team, every worker sees the baskets of this order.')
    expect(CATALOGUE.it['order-teams']?.['give.empty']).toBeTruthy()
    // as drawn: the note with its icon and the one line, in both languages — the shared part, never a copy in teams.css
    const drawn = (locale: 'en' | 'it') => render(createElement(Note, { tone: 'info', icon: createElement('svg', { 'aria-hidden': true }) }, CATALOGUE[locale]['order-teams']?.['give.empty']), locale)
    expect(drawn('en')).toContain('<div class="fw-note is-info" role="note"><span class="fw-note-ic" aria-hidden="true"><svg aria-hidden="true"></svg></span><div class="fw-note-body">Add a team below. With no team, every worker sees the baskets of this order.</div></div>')
    expect(textOf(drawn('it'))).toBe(CATALOGUE.it['order-teams']?.['give.empty'])
    expect(source('./teams.css')).not.toContain('fw-note')
  })
})

// ---- owr-s3-23 (look S2 round 7, S2R7-2 + S2R7-3; prototype teams.js:117 teamSec, :48 tChip, rec.js:12, v2.css:32, :882, :1066) ----

describe('owr-s3-23: the order\'s Team part — ONE quiet line with no team; ONE pill a team, the leader inside it', () => {
  const css = source('./teams.css').replace(/\/\*[\s\S]*?\*\//g, '')
  const view = source('./view/OrderTeamPartView.tsx')
  const drawn = (model: Parameters<typeof OrderTeamPartView>[0]['model'], locale: 'en' | 'it' = 'en') => render(createElement(OrderTeamPartView, { model }), locale)
  const caseOf = (id: string) => partScreen.cases.find((item) => item.id === id)!.model
  const ready = (read: Parameters<typeof partModelOf>[0]) => ({ state: 'ready' as const, problem: null, part: partModelOf(read, false) })

  it('S2R7-2 — no team: the kit\'s quiet answer (the second text colour) and NOTHING under it — no empty box, no list, no chip', () => {
    const none = drawn(caseOf('manager-none'))
    expect(none).toContain('<p class="fw-pt-answer is-lead is-quiet"><b>No team yet.</b> Every worker sees its baskets.</p>')
    expect(none).not.toContain('fw-otm')
    expect(none).not.toContain('fw-ppic-chip')
    expect(drawn(caseOf('manager-none'), 'it')).toContain('<p class="fw-pt-answer is-lead is-quiet"><b>Ancora nessuna squadra.</b> Ogni operaio vede i suoi cesti.</p>')
    // the part has no box of its own any more: with no team it hands the section kit no body at all
    expect(view).not.toContain('className="fw-otm"')
    expect(css).not.toMatch(/\.fw-otm \{/)
  })

  it('S2R7-3 — a team: its picture, its name and the leader in ONE pill; the answer above it is not quiet', () => {
    const together = drawn(caseOf('manager-together'))
    expect(together).toContain('<p class="fw-pt-answer is-lead">')
    expect(together).not.toContain('is-quiet')
    expect(together).toMatch(/<ul class="fw-otm-chips"><li><span class="fw-ppic-chip"><span class="fw-ppic is-sm is-team t-[a-z]+" aria-hidden="true">.*?<\/span><span class="fw-ppic-name" title="Team Noor">Team Noor<\/span><small class="fw-ppic-sub">Noor Nadir · in charge<\/small><\/span><\/li><li>/)
    // the second team is not in charge: its leader alone
    expect(together).toContain('<span class="fw-ppic-name" title="Team Kian">Team Kian</span><small class="fw-ppic-sub">Kian Kole</small></span></li></ul>')
    expect(together.match(/<small class="fw-ppic-sub">/g)).toHaveLength(2)
    expect(drawn(caseOf('manager-together'), 'it')).toContain('<small class="fw-ppic-sub">Noor Nadir · responsabile</small>')
    // ONE team: never "in charge" (only teams that work together say it)
    expect(drawn(caseOf('sales-ask'))).toContain('<span class="fw-ppic-name" title="Team Kian">Team Kian</span><small class="fw-ppic-sub">Kian Kole</small></span></li></ul>')
  })

  it('a split says each team\'s baskets after the leader — "to come" before the print; a team with no leader says so', () => {
    const printed = drawn(caseOf('manager-split-printed'))
    expect(printed).toContain('<small class="fw-ppic-sub">Noor Nadir · 7 baskets</small>')
    expect(printed).toContain('<small class="fw-ppic-sub">Kian Kole · 5 baskets</small>')
    expect(printed).not.toContain('in charge</small>')
    const soon = drawn(ready({ ...SPLIT_PRINTED, printed: false }))
    expect(soon).toContain('<small class="fw-ppic-sub">Noor Nadir · 7 baskets to come</small>')
    expect(drawn(ready({ ...SPLIT_PRINTED, printed: false }), 'it')).toContain('<small class="fw-ppic-sub">Noor Nadir · 7 cesti in arrivo</small>')
    const noLeader = drawn(ready({ ...BY_RULE_SALES, rows: [{ ...BY_RULE_SALES.rows[0]!, team: LIA }] }))
    expect(noLeader).toContain('<span class="fw-ppic-name" title="Team Lia">Team Lia</span><small class="fw-ppic-sub">no leader yet</small>')
  })

  it('the words: "in charge" in small letters inside the pill; the teams window keeps its own button word', () => {
    expect(CATALOGUE.en['order-teams']?.['part.inCharge']).toBe('in charge')
    expect(CATALOGUE.it['order-teams']?.['part.inCharge']).toBe('responsabile')
    expect(CATALOGUE.en['order-teams']?.['part.noLeader']).toBe('no leader yet')
    expect(CATALOGUE.en['order-teams']?.['give.inCharge']).toBe('In charge')
    expect(CATALOGUE.it['order-teams']?.['give.inCharge']).toBe('Responsabile')
  })

  it('v2.css:32 — the pills are ONE row that wraps, 8 px apart; no words and no tag stand outside a pill', () => {
    expect(css).toMatch(/\.fw-otm-chips \{\s*display: flex;\s*flex-wrap: wrap;\s*align-items: center;\s*gap: var\(--nds-space-8\);\s*min-width: 0;\s*margin: 0;\s*padding: 0;\s*list-style: none;\s*\}/)
    expect(css).toMatch(/\.fw-otm-chips > li \{\s*display: inline-flex;\s*min-width: 0;\s*max-width: 100%;\s*\}/)
    expect(css).not.toContain('fw-otm-sub')
    expect(css).not.toMatch(/\.fw-otm-chip \{/)
    expect(view).not.toContain('fw-otm-sub')
    expect(view).not.toContain('<Tag tone="info">')
    expect(view).toContain("sub={[chip.leaderName ?? t('part.noLeader'), chip.inCharge ? t('part.inCharge') : null, chip.share !== null ? t(part.soon ? 'part.shareSoon' : 'part.share', { count: chip.share }) : null].filter(Boolean).join(' · ')}")
  })

  it('reading and failed: the part still draws its own state under the head (not quiet)', () => {
    expect(drawn(caseOf('reading'))).toContain('aria-busy="true"')
    expect(drawn(caseOf('failed'))).not.toContain('fw-ppic-chip')
    expect(textOf(drawn(caseOf('failed')))).toContain('The team of this order could not be read.')
  })
})

// ---- owr-s3-fin3 (finish audit row 19; prototype teams.js:154 teamNew → `unew||team`, :64 the pencil → org.js:285 unitEditOpen →
// `uedit|<id>`, org.js:294-295 unitSave): the unit window opens OVER the Teams page. Written, not run by the builder (the lead runs the checks).
describe('owr-s3-fin3 (teams.js:154, :64; org.js:285, :294-295): New team… and a column\'s pencil open the unit window over the Teams page', () => {
  const manager = designScreen.cases.find((item) => item.id === 'manager')!.model
  const sales = designScreen.cases.find((item) => item.id === 'sales')!.model
  const page = source('./TeamsPage.tsx')
  const view = source('./view/TeamsBoardView.tsx')
  const calls: string[] = []
  const actions = {
    onRetry: () => undefined,
    onSite: () => undefined,
    onGive: () => undefined,
    onLend: () => undefined,
    onPerson: () => undefined,
    onNewTeam: () => void calls.push('new'),
    onEditTeam: (teamId: string) => void calls.push(`edit:${teamId}`),
    onDismissNotice: () => undefined,
  }

  it('the board: New team… and each team\'s pencil are buttons (no link away), with the same words, size, look and icon', () => {
    const html = render(createElement(TeamsBoardView, { model: manager, actions }))
    expect(html).toMatch(/<button type="button" class="nds-btn sm"><svg[^>]*>[\s\S]*?<\/svg>New team…<\/button>/)
    for (const team of ['Team Noor', 'Team Kian', 'Team Lia']) expect(html, team).toContain(`<button type="button" class="nds-btn quiet sm icon" aria-label="Edit the profile of ${team}" title="Edit the profile of ${team}"><svg`)
    expect(html).not.toContain('?new=team')
    expect(html).not.toContain('edit=1')
    expect(html).not.toMatch(/<a [^>]*>[^<]*New team…/)
    // the column head still opens the team's profile (a link); a reader of the page has neither button
    expect(html).toContain('/w/demo/people/structure?unit=')
    const read = render(createElement(TeamsBoardView, { model: sales, actions }))
    expect(textOf(read)).not.toContain('New team…')
    expect(read).not.toContain('Edit the profile of')
    expect(calls).toEqual([]) // drawing presses nothing
  })

  it('the buttons ask the page: onNewTeam() and onEditTeam(<the team\'s id>); the view model has no address for them any more', () => {
    expect(view).toContain('<Button size="sm" onClick={() => actions?.onNewTeam()}>\n              <Plus size={14} aria-hidden />\n              {t(\'head.newTeam\')}\n            </Button>')
    expect(view).toContain('<Button size="sm" variant="quiet" className="icon" onClick={() => actions?.onEditTeam(team.id)} aria-label={t(\'column.edit\', { team: team.name })} title={t(\'column.edit\', { team: team.name })}>')
    expect(view).not.toContain('newTeamHref')
    expect(view).not.toContain('&edit=1')
    expect(page).not.toContain('newTeamHref')
    expect(page).toContain("onNewTeam: () => (session.permissions.includes('people.teams.manage') ? teamPeople.openNew() : setNewAsked(true)),")
    expect(page).toContain('onEditTeam: editTeam,')
  })

  it('the page: the structure\'s window over the board — New team… under the top unit as a team, the pencil reads the unit and edits it', () => {
    expect(page).toContain("import { useUnitWindow } from '../../people/structure/use-unit-window'")
    expect(page).toContain('<UnitWindow model={unitWindow.model} actions={unitWindow.actions} />')
    expect(page).toMatch(/<WithMessages namespaces=\{\[BOARD_NS, ORDER_TEAMS_NS, [^\]]*STRUCTURE_NS\]\}>/)
    // the structure (the parent, the names, the colour) is read only for a reader who may make units
    expect(page).toContain('if (!rights.editTeam) return\n    const id = ++structureId.current\n    getStructure(api)')
    // teams.js:154 teamNew: oeInit(null, rootUnits()[0], true) — as the structure page's ?new=team
    expect(page).toContain('openNew(tree?.roots[0]?.unit.id ?? null, true)')
    // teams.js:64 → org.js:285: a team's id is its unit's
    expect(page).toContain('getUnit(api, teamId)\n      .then(openEdit)')
  })

  it('org.js:294-295: a new team → its People tab; an edit → "The profile is saved." on the board, read again; the words are the structure\'s', () => {
    expect(page).toContain("onMade: (id) => router.push(structureHref(`${prefix}/people/structure`, { unit: id, tab: 'people', made: true })),")
    expect(page).toContain('setNotice({ key: `${STRUCTURE_NS}:notice.saved` })\n      load()\n      loadStructure()')
    expect(CATALOGUE.en['factory-structure']?.['notice.saved']).toBe('The profile is saved.')
    const saved = { ...manager, notice: { key: 'factory-structure:notice.saved' } }
    expect(textOf(render(createElement(TeamsBoardView, { model: saved, actions })))).toContain('The profile is saved.')
    expect(textOf(render(createElement(TeamsBoardView, { model: saved, actions }), 'it'))).toContain(CATALOGUE.it['factory-structure']?.['notice.saved'] ?? '—')
    // the board's own notices keep their words
    expect(textOf(render(createElement(TeamsBoardView, { model: { ...manager, notice: { key: 'notice.saved' } }, actions })))).toContain('The teams are saved.')
  })
})

// ---- S5 N25 (owner round 2026-12-17; picture office-person): a person of a column opens what they have now ----------------------------
describe('S5 N25: a person pressed opens what they have now', () => {
  const manager = designScreen.cases.find((item) => item.id === 'manager')!.model
  const page = source('./TeamsPage.tsx')

  it('with the right, every person is a button that opens their window, the leader too; without it, a lend press as before', () => {
    const html = render(createElement(TeamsBoardView, { model: { ...manager, hands: true } }))
    for (const name of ['Noor Nadir', 'Omar Ortis', 'Petra Pane']) expect(html, name).toContain(`aria-label="What ${name} has now" aria-haspopup="dialog"`)
    expect(html).not.toContain('aria-label="Lend ')
    const before = render(createElement(TeamsBoardView, { model: { ...manager, hands: false } }))
    expect(before).not.toContain('has now"')
  })

  it('the page: the right is the history\'s; "Lend…" of the window opens the lend window in its place', () => {
    expect(page).toContain('const hands = session.permissions.includes(HISTORY_RIGHT)')
    expect(page).toContain('onPerson: (member, team) => setHandOf({ member, team }),')
    expect(page).toMatch(/onLend=\{\s*rights\.lend && !handOf\.member\.isLead/)
    expect(page).toContain('lend.open(handOf.member, handOf.team.id)')
  })

  it('the toasts with the Undo outlive the window: they stand in the shell\'s one place, and the page mounts no second', () => {
    expect(page).not.toContain('ToastProvider')
  })
})
