import { describe, expect, it } from 'vitest'
import { ForbiddenError } from '@nexus/factory-domain/core/errors'
import type { Actor } from '@nexus/factory-domain/core/permissions'
import { SHEET_LIFE_KEEPS } from '@nexus/factory-domain/sales/orders-sheet/rules'
import { BASKET_BOARD_FILTERS, STUCK_FILTERS, TEAMS_BOARD_FILTERS } from '@nexus/factory-domain/views/filters/lists/production'
import { ORDER_SHEET_FILTERS } from '@nexus/factory-domain/views/filters/lists/sales'
import type { ListFilterSpec } from '@nexus/factory-domain/views/filters/spec'
import type { CommandCaller } from '../../core/command'
import type { FloorContext, OfficeContext } from '../../core/context'
import { basketsBoard } from '../../modules/production/baskets/board'
import { boardAsks, keepsBasket, type FilteredFact } from '../../modules/production/baskets/board-filter'
import { stuckBundles } from '../../modules/production/bundles/tracked'
import { teamsBoardFilter } from '../../modules/production/order-teams/board-filter'
import { orderSheet } from '../../modules/sales/orders/sheet'
import { keepsUnder } from '../../modules/sales/orders/sheet-filter'
import { askOnlyCaller, askOnlyClient, everyAsk } from './testing/ask-only'

/**
 * N33 — the bars of the orders list, the baskets board, the teams board and the stuck bundles, without a database: every way they can ask
 * is a question the database knows, and what the bar keeps of a card is what the card says. What they find, and their walls: the *.pg tests.
 */

const ID = '0190f0e2-6666-7000-8000-000000000001'
const OTHER = '0190f0e2-6666-7000-8000-000000000002'
const today = '2026-12-17' as never
const { client } = askOnlyClient()
const office = (...permissions: string[]): Actor => ({ audience: 'office', tenantId: ID, grants: [{ permissions: permissions as never, companies: 'all', sites: 'all', parties: 'all' }] })

const LISTS: readonly [ListFilterSpec, rights: string[], (caller: CommandCaller, f: string) => Promise<unknown>][] = [
  [ORDER_SHEET_FILTERS, ['orders.view', 'workorders.view'], (caller, f) => orderSheet(caller, { f, life: 'all', limit: 10 } as never)],
  [BASKET_BOARD_FILTERS, ['workorders.view'], (caller, f) => basketsBoard(caller, { f } as never)],
  [STUCK_FILTERS, ['workorders.view'], (caller, f) => stuckBundles(caller, { f })],
]

describe('N33 — the boards and the orders list', () => {
  for (const [spec, rights, ask] of LISTS) {
    it(`${spec.list} answers every field and refuses an unknown one`, async () => {
      const caller = askOnlyCaller(client, rights as never)
      for (const f of everyAsk(spec)) await expect(ask(caller, f), f).resolves.toBeDefined()
      await expect(ask(caller, 'notAField:X')).rejects.toThrow(/does not know one of these filters/)
    })
  }

  it('production.teams-board answers every field and refuses an unknown one; no filter is no filter', async () => {
    const actor = office('workorders.view')
    for (const f of everyAsk(TEAMS_BOARD_FILTERS)) await expect(teamsBoardFilter(actor, f, today)!.keptOf(client, [ID], new Map()), f).resolves.toEqual(new Set())
    expect(() => teamsBoardFilter(actor, 'notAField:X', today)).toThrow(/does not know one of these filters/)
    expect(teamsBoardFilter(actor, undefined, today)).toBeNull()
  })
})

describe('N33 — the baskets board', () => {
  const context = (audience: 'office' | 'floor') => ({ ...office('workorders.view'), audience }) as unknown as OfficeContext | FloorContext
  const fact = (over: object = {}) => ({ department: { id: ID }, teams: [{ id: ID }], ready: false, state: 'WAITING', first: false, problem: null, late: null, ...over }) as unknown as FilteredFact
  const keeps = (f: string, over?: object) => keepsBasket(boardAsks(context('office'), f))!(fact(over))

  it('the floor has no filter bar: its board with a filter is refused, without one it is as before', () => {
    expect(() => boardAsks(context('floor'), 'mark:LATE')).toThrow(ForbiddenError)
    expect(boardAsks(context('floor'), undefined).size).toBe(0)
  })

  it('a field the read answers itself asks nothing of the card', () => {
    expect(keepsBasket(boardAsks(context('office'), `customer:${ID};due:late`))).toBeNull()
  })

  it('the state is the one the card says: a basket ready to ship is READY, whatever its last work said', () => {
    expect([keeps('state:WAITING'), keeps('state:READY'), keeps('state:READY', { ready: true }), keeps('state:WAITING', { ready: true })]).toEqual([true, false, true, false])
  })

  it('a basket with two teams is with both; one in no department is in none', () => {
    expect([keeps(`team:${OTHER}`), keeps(`team:${OTHER}`, { teams: [{ id: ID }, { id: OTHER }] })]).toEqual([false, true])
    expect([keeps(`department:${ID}`), keeps(`department:${ID}`, { department: null })]).toEqual([true, false])
  })

  it('several marks are "one of these"; several fields are "all of these"', () => {
    expect([keeps('mark:FIRST,PROBLEM'), keeps('mark:FIRST,PROBLEM', { problem: {} }), keeps('mark:LATE', { late: {} })]).toEqual([false, true, true])
    expect(keeps('mark:FIRST;state:WORKING', { first: true })).toBe(false)
  })
})

describe('N33 — the states of the orders list', () => {
  it('no state picked: the tab as it is; a tab beside picked states keeps only itself; All keeps every picked one', () => {
    expect(keepsUnder('ready', SHEET_LIFE_KEEPS.ready, null)).toEqual([SHEET_LIFE_KEEPS.ready])
    expect(keepsUnder('all', SHEET_LIFE_KEEPS.all, ['drafts', 'ready'])).toEqual([SHEET_LIFE_KEEPS.drafts, SHEET_LIFE_KEEPS.ready])
    expect(keepsUnder('ready', SHEET_LIFE_KEEPS.ready, ['drafts', 'ready'])).toEqual([SHEET_LIFE_KEEPS.ready])
    expect(keepsUnder('ready', SHEET_LIFE_KEEPS.ready, ['drafts'])).toEqual([])
  })
})
