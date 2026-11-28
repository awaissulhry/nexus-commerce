import { describe, expect, it } from 'vitest'
import en from '../../../../messages/en/production-baskets.json'
import { boardSchema, teamAsksSchema } from './api'
import { board, card, route, step } from './fixtures'
import { allCards, basketWordsOf, cardPictureOf, cardStateOf, columnsOf, customerWords, moveRow, moveTargets, orderHref, printAgainReady, READY, targetIds } from './model'
import { isEmpty, lateOpen, mayAnswerLate, mayShare, promiseReasonFor, proposedPromise } from './parts/from-the-floor/model'
import it_ from '../../../../messages/it/production-baskets.json'
import { showsTeamAsks, teamPictureSourceOf } from './parts/team-asks/model'

describe('owb-fl9 — the Baskets board (office)', () => {
  it('has one column per department in use, in the server\'s order, then Ready to ship', () => {
    const columns = columnsOf(board, 'en')
    expect(columns.map((column) => column.key)).toEqual(['dept-1', 'dept-2', 'dept-8', READY])
    expect(columns.map((column) => column.department?.no ?? null)).toEqual([1, 2, 8, null])
    // An empty department in use keeps its column (the board keeps its shape).
    expect(columns[0]!.cards).toEqual([])
    expect(allCards(board).map((entry) => entry.code)).toEqual(['B-0431', 'B-0385', 'B-0402'])
  })

  it('names the customer on the office card and only the CODE on the floor card', () => {
    expect(customerWords(card(), 'office')).toBe('Seed Racing Example')
    expect(customerWords(card(), 'floor')).toBe('SEED')
    // The server left the name out (a person not allowed that customer): the office reads the code too.
    expect(customerWords(card({ customer: { code: 'SEED', name: null } }), 'office')).toBe('SEED')
  })

  it('says the state, and Ready to ship in that column', () => {
    expect(cardStateOf(card({ state: 'PAUSED' }), false)).toBe('PAUSED')
    expect(cardStateOf(card({ state: 'something new' }), false)).toBe('WAITING')
    expect(cardStateOf(card(), true)).toBe('READY')
  })

  it('owb-fl-lm3b: a picture with no address yet (src null) is no picture, never a failed read of the whole board', () => {
    const answer = boardSchema.parse({ ...board, columns: [{ department: board.columns[1]!.department, baskets: [{ ...card(), picture: { fileId: 'file-1', src: null } }] }] })
    expect(answer.columns[0]!.baskets[0]!.picture).toBeNull()
    expect(cardPictureOf('B-0431', 'bundle-0431', null)).toBeNull()
    expect(cardPictureOf('B-0431', 'bundle-0431', { fileId: 'file-1', src: 'https://example.com/p.png' })?.held.url).toBe('https://example.com/p.png')
  })

  it('owb-fl-lm3b: the card\'s words are "label · size · leather", each only when named', () => {
    expect(basketWordsOf({ label: 'Suit', size: '50', leather: 'Kangaroo' })).toBe('Suit · 50 · Kangaroo')
    expect(basketWordsOf({ label: 'Suit', size: null, leather: '' })).toBe('Suit')
    expect(basketWordsOf(null)).toBe('')
  })
})

describe('owb-fl9 — "Move it to" offers only the steps of ITS route', () => {
  it('lists the route\'s steps (never a skipped one, never where it is) and Ready to ship; back before, forward after', () => {
    const targets = moveTargets(route, 'op-cut')
    expect(targetIds(targets)).toEqual(['op-pattern', 'op-stitch', 'op-quality', 'op-pack', null])
    expect(targets.find((target) => target.operationId === 'op-pattern')!.kind).toBe('BACK')
    expect(targets.find((target) => target.operationId === 'op-stitch')!.kind).toBe('FORWARD')
    expect(targetIds(targets)).not.toContain('op-patch')
    expect(targetIds(targets)).not.toContain('op-cut')
  })

  it('holds Ready to ship until the route\'s last step is done (settle 7), in words', () => {
    expect(moveTargets(route, 'op-cut').at(-1)).toMatchObject({ operationId: null, held: 'PACK_FIRST' })
    const packed = [...route.slice(0, 5), step('op-pack', 60, 'DONE')]
    expect(moveTargets(packed, 'op-quality').at(-1)).toMatchObject({ operationId: null, held: null })
    expect(en.window.packFirst).toBe('Pack it first: Packed at Packing makes it ready to ship.')
  })

  it('owb-fl-lm3b: the row draws EVERY department of its route (the one it is at filled, not a button), then Ready to ship', () => {
    const row = moveRow(route, 'op-cut')
    expect(row.map((entry) => entry.operationId)).toEqual(['op-pattern', 'op-cut', 'op-stitch', 'op-quality', 'op-pack', null])
    expect(row.find((entry) => entry.operationId === 'op-cut')).toMatchObject({ here: true, target: null })
    expect(row.find((entry) => entry.operationId === 'op-pattern')?.target?.kind).toBe('BACK')
    expect(row.at(-1)).toMatchObject({ here: false, target: { held: 'PACK_FIRST' } })
    expect(moveRow(route, null).at(-1)).toMatchObject({ here: true, target: null })
    expect(en.window.moveHint).toBe('Forward or back, to a department of its route. The history keeps who moved it.')
  })

  it('from Ready to ship, every step of its route is back', () => {
    const targets = moveTargets(route, null)
    expect(targets.every((target) => target.kind === 'BACK')).toBe(true)
    expect(targetIds(targets)).not.toContain(null)
  })

  it('shows "Print its card and pages again…" only once S3\'s slot says it is built', () => {
    expect(printAgainReady({ PrintAgainWindow: () => null })).toBe(false)
    expect(printAgainReady({ PrintAgainWindow: () => null, PRINT_AGAIN_READY: true })).toBe(true)
    expect(orderHref('/w/A', 'order-100', 'files')).toBe('/w/A/sales/orders/order-100?tab=files')
  })
})

describe('owb-fl9 — From the floor', () => {
  const empty = { photos: [], changes: [], late: [] }
  it('says one sentence when the floor sent nothing', () => {
    expect(isEmpty(empty)).toBe(true)
    expect(isEmpty({ ...empty, late: [{ id: 'l1', days: 2, reason: 'MATERIAL', state: 'OPEN', at: '2026-11-28T09:00:00.000Z', basketCodes: ['B-0431'] }] })).toBe(false)
    expect(en.floor.empty).toBe('Nothing from the floor for this order yet.')
  })

  it('lets only sales or the owner share a photo, and only orders.manage answer a late warning', () => {
    expect(mayShare(['files.upload', 'files.manage'])).toBe(true)
    expect(mayShare(['files.upload'])).toBe(false)
    expect(mayAnswerLate(['orders.manage'])).toBe(true)
    expect(mayAnswerLate(['workorders.view'])).toBe(false)
    expect(lateOpen({ state: 'OPEN' })).toBe(true)
    expect(lateOpen({ state: 'KEPT' })).toBe(false)
  })

  it('proposes the promise moved by the late days, and the reason the customer reads', () => {
    expect(proposedPromise('2026-12-10', 2)).toBe('2026-12-12')
    expect(proposedPromise('2026-12-30', 5)).toBe('2027-01-04')
    expect(proposedPromise(null, 2)).toBe('')
    expect(promiseReasonFor('MATERIAL')).toBe('MATERIAL_LATE')
    expect(promiseReasonFor('REDO')).toBe('QUALITY')
    expect(promiseReasonFor('PEOPLE')).toBe('CAPACITY')
  })
})

describe('owb-fl-lm4 — Asked by a team leader (the Teams page)', () => {
  const answer = {
    asks: [
      { callId: 'call-1', siteId: 'site-1', team: { id: 'team-1', name: 'Team Example', pictureKind: 'ICON', pictureIcon: 'scissors', pictureColour: 'purple' }, kind: 'PEOPLE', at: '2026-11-28T09:42:00.000Z', by: null, version: 1, canDone: true },
      { callId: 'call-2', siteId: 'site-1', team: { id: 'team-2', name: 'Team Two', pictureKind: 'LETTERS', pictureIcon: null, pictureColour: null }, kind: 'LESS', at: '2026-11-28T10:05:00.000Z', by: 'Tilde Example', version: 1 },
    ],
    more: false,
  }

  it('reads the open asks; Done only where the reader may say it (absent: no Done)', () => {
    const read = teamAsksSchema.parse(answer)
    expect(read.asks.map((ask) => [ask.kind, ask.canDone])).toEqual([['PEOPLE', true], ['LESS', false]])
    expect(() => teamAsksSchema.parse({ asks: [{ ...answer.asks[0], kind: 'SALES' }] })).toThrow()
  })

  it('draws the section only while an ask is open (never an empty one)', () => {
    expect(showsTeamAsks(teamAsksSchema.parse(answer).asks)).toBe(true)
    expect(showsTeamAsks([])).toBe(false)
    expect(showsTeamAsks(null)).toBe(false)
  })

  it("draws the team's badge (letters, or its icon on its tone) and words for every ask in it and en", () => {
    expect(teamPictureSourceOf(teamAsksSchema.parse(answer).asks[0]!.team)).toEqual({ name: 'Team Example', who: 'team', kind: 'ICON', icon: 'scissors', colour: 'purple' })
    for (const words of [en, it_] as Record<string, any>[]) {
      expect(Object.keys(words.teamAsks.kind).sort()).toEqual(['LESS', 'PEOPLE', 'TEAM'])
      for (const key of ['title', 'asks', 'done', 'doneLabel', 'doneFailed']) expect(typeof words.teamAsks[key]).toBe('string')
    }
    expect(en.teamAsks.title).toBe('Asked by a team leader')
    expect(en.teamAsks.kind.PEOPLE).toBe('more people today')
  })
})
