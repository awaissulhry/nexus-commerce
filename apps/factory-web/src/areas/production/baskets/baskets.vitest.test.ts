import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import en from '../../../../messages/en/production-baskets.json'
import { boardSchema, teamAsksSchema, undoMove } from './api'
import { board, card, route, step } from './fixtures'
import { allCards, basketWordsOf, cardPictureOf, cardStateOf, columnsOf, customerWords, departmentOf, movedTo, moveRow, moveTargets, orderHref, printAgainReady, READY, targetIds } from './model'
import { answerOf, lateOpen, mayAnswerLate, mayDecideOf, promiseReasonFor, proposedPromise } from './parts/from-the-floor/model'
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

  it('owb-fl-lm10 row 29: the window\'s title and the card print say "label · leather", each only when named — never the size', () => {
    const words = { label: 'Suit', size: '50', leather: 'Kangaroo' }
    expect(basketWordsOf(words)).toBe('Suit · Kangaroo')
    expect(basketWordsOf({ label: 'Suit', leather: '' })).toBe('Suit')
    expect(basketWordsOf({ label: null, leather: 'Kangaroo' })).toBe('Kangaroo')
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
  // owr-s5-29 step 2 (pin moved to the new truth; P fplus.js:191): nothing from the floor is the design's "Nothing yet." answer of the
  // card, not today's "Nothing from the floor for this order yet." line.
  const empty = { started: true, photos: [], late: [], customerPhotos: { fromFloor: 0, fromChat: 0 } }
  it('says the design\'s answer when the floor sent nothing; one open warning is one thing that waits', () => {
    expect(answerOf(empty)).toEqual({ lead: { kind: 'nothingYet' }, withCustomer: null })
    expect(answerOf({ ...empty, late: [{ id: 'l1', days: 2, reason: 'MATERIAL', state: 'OPEN', at: '2026-11-28T09:00:00.000Z', basketCodes: ['B-0431'] }] }).lead).toEqual({ kind: 'waits', count: 1 })
    expect([en.floor.nothingYet, en.floor.nothingYetMore]).toEqual(['Nothing yet.', 'A photo from the floor comes here. You share it with one tap.'])
    expect(en.floor).not.toHaveProperty('empty')
  })

  // owr-s5-32 step 4 (pin moved to the new truth): Share / Keep inside follow the SERVER's word for this order (the read's `mayDecide`:
  // files.upload + files.manage, or orders.manage on the order) — no longer the session's files.manage (`mayShare` is gone).
  it('lets who the server says may decide on this order share a photo, and only orders.manage answer a late warning', () => {
    expect(mayDecideOf({ ...empty, mayDecide: true })).toBe(true)
    expect(mayDecideOf({ ...empty, mayDecide: false })).toBe(false)
    expect(mayDecideOf(empty)).toBe(false)
    expect(mayDecideOf(null)).toBe(false)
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

  it('owb-fl-lm10 G1: the office loads the ONE solid table (lib/dept-solid); the window\'s current step, the column heads and the card edges draw it', () => {
    const read = (file: string) => readFileSync(new URL(file, import.meta.url), 'utf8')
    for (const view of ['./view/BasketWindow.tsx', './view/BoardView.tsx']) expect(read(view), view).toContain("import '../../../../lib/dept-solid/dept-solid.css'")
    const css = read('./baskets.css')
    expect(css).toContain('.fw-bb-mstep[data-here] {\n  border-color: var(--fw-dept-solid, var(--fw-dept-fg));\n  background: var(--fw-dept-solid, var(--fw-dept-fg));')
    expect(css).toContain('border-bottom: 2px solid var(--fw-dept-solid, var(--fw-dept-fg));')
    expect(css).toContain('border-inline-start: 3px solid var(--fw-dept-solid, var(--fw-dept-fg));')
    expect(css).toContain('.fw-bb-card[data-problem] {\n  border-inline-start-color: var(--nds-danger-strong);')
    expect(css).not.toContain('--fw-dept-solid:')
  })

  it('owr-s5-18: the two windows take the design\'s widths through the frame\'s own prop (owr-b-18), no own CSS for the size', () => {
    const read = (file: string) => readFileSync(new URL(file, import.meta.url), 'utf8')
    // Change the promise (prototype `.paymodal` 520) and the basket window (prototype `.wide` 860): WindowShell's `width`, once each.
    const promise = read('./parts/from-the-floor/PromiseWindow.tsx')
    expect(promise.match(/width=\{\d+\}/g)).toEqual(['width={520}'])
    const basket = read('./view/BasketWindow.tsx')
    expect(basket.match(/width=\{\d+\}/g)).toEqual(['width={860}'])
    expect(basket).toContain('size="xl"\n      width={860}\n')
    // The size lives in the frame alone (lib/window-shell/window-width.css): the board's CSS sets no window width (its phone query
    // `max-width: 520px` is not a width).
    expect(read('./baskets.css')).not.toMatch(/fw-win-w|(?<![-\w])width:\s*(520|860)px/)
  })
})

describe('a move by hand has its Undo, as on the phone', () => {
  const host = readFileSync(new URL('./BasketWindowHost.tsx', import.meta.url), 'utf8')

  it('the message names the basket and where it went; Ready to ship has no department', () => {
    expect(movedTo(route, 'op-cut', 'en')).toBe(departmentOf(route[1]!.department!, 'en').shortName)
    expect(movedTo(route, 'op-stitch', 'en')).toBe(route[3]!.name) // no department on this step: its own name
    expect(movedTo(route, null, 'en')).toBeNull()
    expect(movedTo(route, 'op-gone', 'en')).toBeNull()
    expect(en.window.moved).toBe('{code}: moved to {place}. The floor sees it at once.')
    expect(it_.window.moved).toBe('{code}: spostato a {place}. Il reparto lo vede subito.')
  })

  it('Undo is the server\'s own take-back of that move, one key for every press', async () => {
    const sent: unknown[] = []
    const api = { request: async (method: string, path: string, options: { body?: unknown; idempotencyKey?: string }) => (sent.push([method, path, options.body, options.idempotencyKey]), { undone: 1 }) }
    expect(await undoMove(api as never, 'grp-1', 'key-1')).toEqual({ undone: 1 })
    expect(sent).toEqual([['POST', '/production/baskets/moves/grp-1/undo', { clientEventId: 'key-1' }, 'key-1']])
  })

  it('the window closes first, so the message can be pressed; changed since: it says so and stays', () => {
    const went = host.slice(host.indexOf('  const moved = '), host.indexOf('  const sendMove = '))
    expect(went).toMatch(/onClose\(\)[\s\S]*doneWithUndo\(\{/)
    expect(went).toContain("if ((await undoMove(api, groupId, key)).undone > 0) return 'undone'")
    expect(went).toContain("toast(handWords('undo.changed'), 'danger')")
    // An answer with no move to name has no way back: a plain message, never an Undo.
    expect(went).toContain("if (!groupId) return toast(message, 'success')")
  })
})
