import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { areaRailItems, areaSubNavGroups, type AreaNav, type AreaNavItem } from '@nexus/ui/patterns/shell/index'
import { EVENT_CATALOGUE } from '@nexus/factory-domain/events/catalogue' // gh-b-27
import { createTranslator, messagesFor } from '../../lib/i18n/messages'
import { LOCALES } from '../../lib/i18n/locales'
import { officeAreaDeclarations, officeNavFor, OFFICE_NAV, translateNav } from '../nav/office-nav'
import { permissionCheck } from '../../lib/session/session'
import {
  AT_OUR_WAREHOUSE,
  BASKETS_ON_BOARD,
  boardCountsOf,
  boardCountWanted,
  INCOMING_WAITING,
  movesTheBoard,
  movesTheCounts,
  NAV_COUNT_BADGES,
  NAV_COUNT_EVENTS,
  NAV_COUNT_WORDS,
  navCountsOf,
  navCountsWanted,
  navCountWordsOf,
  ORDERS_ALL,
  PRICES_NOT_EQUAL,
  READY_TO_SHIP,
  readsTheBoardAgain,
  readsTheCountsAgain,
  STRUCTURES_NEVER_USED,
  TEAMS_NO_TEAM,
  withNavCountWords,
} from './use-nav-counts'

/**
 * F-SA-210 (sales plan N1, pick P1) + owr-b-4 (order workflow, the rest; R2 § 3 C1–C2, coverage O1; prototype ui.js `pageCount`,
 * `railHTML`): the menu's numbers — ONE shell read (GET /shell/nav-counts) mapped to the nav rows' badge keys. The pure part: an unknown
 * count has no key (no badge, never a guessed 0); each answer key lands on its ONE row (Orders · Incoming · Teams · Order structures ·
 * Ready to ship · Our warehouses · Finance › Prices by customer) and Incoming's on the Sales rail too; only a person who holds a counted
 * page's right asks; the live changes that move them; each row's screen-reader name says the count in words, en + it. Plain numbers:
 * the design's colours wait for owr-b-7. The Baskets board keeps its own read (owb-fl-lm9).
 */

const shell = (locale: (typeof LOCALES)[number]) => createTranslator(locale, messagesFor(locale, ['shell']).shell!)
/** Every declared row, built or not (Finance › Prices by customer shows once S4 builds its page). */
const DECLARED: AreaNav = { view: 'office', areas: officeAreaDeclarations().map((declaration) => declaration.area) }
const rowsOf = (nav: AreaNav): AreaNavItem[] => nav.areas.flatMap((area) => (area.sections ?? []).flatMap((section) => section.items))
const rowOf = (nav: AreaNav, id: string): AreaNavItem => rowsOf(nav).find((item) => item.id === id)!

/** The answer key → the row that draws its number. */
const ROW_OF: Readonly<Record<keyof typeof NAV_COUNT_BADGES, string>> = {
  orders: 'sales-orders',
  incoming: 'sales-incoming',
  teams: 'production-teams',
  orderStructures: 'production-order-structures',
  readyToShip: 'shipping-ready-to-ship',
  ourWarehouses: 'shipping-our-warehouses',
  pricesNotEqual: 'finance-prices-by-customer',
}

/** A reader of every counted page (Finance › Prices by customer: pricelists.view AND the price grain). */
const EVERY_COUNT = ['orders.view', 'sales.inquiries.view', 'workorders.view', 'production.structures.rules', 'shipping.view', 'pricelists.view', 'money.price']

describe('the shell read → the counts by badge key (owr-b-4)', () => {
  it('unknown (no answer, or a key the answer lacks) → no key, so no badge', () => {
    expect(navCountsOf(null)).toEqual({})
    expect(navCountsOf({})).toEqual({})
    expect(navCountsOf({ orders: 4 })).toEqual({ [ORDERS_ALL]: 4 })
  })

  it('every key of the answer lands under its row\'s badge key, 0 included (the design system draws a badge only above 0)', () => {
    const answer = { orders: 12, incoming: 3, teams: 2, orderStructures: 1, readyToShip: 5, ourWarehouses: 0, pricesNotEqual: 7 }
    expect(navCountsOf(answer)).toEqual({
      [ORDERS_ALL]: 12,
      [INCOMING_WAITING]: 3,
      [TEAMS_NO_TEAM]: 2,
      [STRUCTURES_NEVER_USED]: 1,
      [READY_TO_SHIP]: 5,
      [AT_OUR_WAREHOUSE]: 0,
      [PRICES_NOT_EQUAL]: 7,
    })
  })

  it('never a number that is no count: below 0 or not whole → no key', () => {
    expect(navCountsOf({ orders: -1, teams: 1.5, incoming: 2 })).toEqual({ [INCOMING_WAITING]: 2 })
  })

  it('each badge key sits on its ONE row, and Incoming\'s on the Sales rail too; no row carries a badge nobody counts', () => {
    for (const [key, row] of Object.entries(ROW_OF)) expect(rowOf(DECLARED, row).badge, key).toBe(NAV_COUNT_BADGES[key as keyof typeof NAV_COUNT_BADGES])
    expect(DECLARED.areas.find((area) => area.id === 'sales')!.badge).toBe(INCOMING_WAITING)
    const counted = new Set<string>([...Object.values(NAV_COUNT_BADGES), BASKETS_ON_BOARD])
    const badges = rowsOf(DECLARED).flatMap((item) => [item, ...(item.children ?? [])]).filter((item) => item.badge).map((item) => item.badge!)
    expect(badges.filter((badge) => !counted.has(badge))).toEqual([])
    expect(new Set(badges)).toEqual(counted)
    // The built menu draws them all (owr-s4-4 built and flipped Finance › Prices by customer, the red "not equal" count's row).
    expect(rowsOf(OFFICE_NAV).filter((item) => item.badge).map((item) => item.id).sort()).toEqual([...Object.values(ROW_OF), 'production-baskets'].sort())
  })
})

describe('who asks, and what moves the numbers', () => {
  it('only a person who holds a counted page\'s right asks; Finance › Prices asks both of its rights', () => {
    for (const right of ['orders.view', 'orders.view.own', 'sales.inquiries.view', 'workorders.view', 'production.structures.manage', 'production.structures.rules', 'shipping.view']) expect(navCountsWanted([right]), right).toBe(true)
    expect(navCountsWanted(['pricelists.view', 'money.price'])).toBe(true)
    expect(navCountsWanted(['pricelists.view'])).toBe(false)
    expect(navCountsWanted(['money.price'])).toBe(false)
    expect(navCountsWanted(['parties.view', 'home.view'])).toBe(false)
    expect(navCountsWanted([])).toBe(false)
  })

  it('read again on Incoming\'s events and on an order\'s, a request\'s or a shipment\'s change — not on a floor scan or a help call', () => {
    for (const type of NAV_COUNT_EVENTS) expect(movesTheCounts(type), type).toBe(true)
    for (const type of ['inquiry.received', 'order_change_request.answered', 'sales_order.status_changed', 'sales_order.brand_price_changed', 'portal_order_request.sent', 'shipment.arrived_at_warehouse', 'shipment.forwarded', 'shipment.status_changed']) {
      expect(movesTheCounts(type), type).toBe(true)
    }
    for (const type of ['production.scan_recorded', 'workorder.released', 'help_call.raised', 'thread.message_posted']) expect(movesTheCounts(type), type).toBe(false)
  })
})

describe('each counted row says its number in words and the design system draws it (both languages)', () => {
  const nav = officeNavFor(permissionCheck(EVERY_COUNT), DECLARED)
  const answer = { orders: 12, incoming: 3, teams: 2, orderStructures: 1, readyToShip: 5, ourWarehouses: 4, pricesNotEqual: 7 }

  it('every badge has its words, a plural pair in en and it', () => {
    for (const locale of LOCALES) {
      const t = shell(locale)
      for (const key of Object.values(NAV_COUNT_WORDS)) {
        expect(t(key, { count: 1 }), `${locale} ${key}`).not.toBe(key)
        expect(t(key, { count: 2 }), `${locale} ${key}`).not.toBe(key)
      }
    }
    const words = navCountWordsOf(shell('en'))
    expect(words(ORDERS_ALL, 1)).toBe('Orders, 1 order')
    expect(words(ORDERS_ALL, 12)).toBe('Orders, 12 orders')
    expect(words(INCOMING_WAITING, 3)).toBe('Incoming, 3 to answer') // FR-12 (R2 #20): the number is Incoming's To answer rows
    expect(words(TEAMS_NO_TEAM, 2)).toBe('Teams, 2 orders with no team yet')
    expect(words(STRUCTURES_NEVER_USED, 1)).toBe('Order structures, 1 rule never used')
    expect(words(READY_TO_SHIP, 5)).toBe('Ready to ship, 5 orders')
    expect(words(AT_OUR_WAREHOUSE, 1)).toBe('Our warehouses, 1 shipment at our warehouse')
    expect(words(PRICES_NOT_EQUAL, 7)).toBe('Prices by customer, 7 lines not equal')
    expect(words(BASKETS_ON_BOARD, 5)).toBe('Baskets board, 5 baskets')
    const parole = navCountWordsOf(shell('it'))
    expect(parole(ORDERS_ALL, 1)).toBe('Ordini, 1 ordine')
    expect(parole(INCOMING_WAITING, 4)).toBe('In arrivo, 4 da rispondere')
    expect(parole(TEAMS_NO_TEAM, 1)).toBe('Squadre, 1 ordine ancora senza squadra')
    expect(parole(PRICES_NOT_EQUAL, 2)).toBe('Prezzi per cliente, 2 righe non uguali')
    // A badge nobody names in words keeps the bare number (never a wrong row's words).
    expect(words('nobody.counts.this', 3)).toBe('3')
  })

  it('the rows draw the numbers above 0 with their words; 0 and unknown draw nothing; nothing changes while nothing is known', () => {
    expect(withNavCountWords(nav, {}, navCountWordsOf(shell('en')))).toBe(nav)
    for (const locale of LOCALES) {
      const t = shell(locale)
      const counts = navCountsOf(answer)
      const translated = translateNav(withNavCountWords(nav, counts, navCountWordsOf(t)), (key) => (key.startsWith('shell:') ? t(key.slice('shell:'.length)) : t(key)))
      for (const [key, row] of Object.entries(ROW_OF)) {
        const area = translated.areas.find((entry) => (entry.sections ?? []).some((section) => section.items.some((item) => item.id === row)))!
        const drawn = (known: Record<string, number>) => areaSubNavGroups(area, { path: area.href, count: (badge) => known[badge] }).flatMap((group) => group.items).find((item) => item.id === row)!
        const badge = NAV_COUNT_BADGES[key as keyof typeof NAV_COUNT_BADGES]
        expect(drawn(counts).badge, `${locale} ${row}`).toBe(String(counts[badge]))
        expect(drawn(counts).ariaLabel, `${locale} ${row}`).toBe(t(NAV_COUNT_WORDS[badge]!, { count: counts[badge]! }))
        expect(drawn({ [badge]: 0 }).badge, `${locale} ${row}`).toBeUndefined()
        expect(drawn({}).badge, `${locale} ${row}`).toBeUndefined()
      }
    }
  })

  it('the Sales rail carries Incoming\'s number; no other rail icon carries one', () => {
    const counts = navCountsOf(answer)
    const rail = areaRailItems(nav, (badge) => counts[badge])
    const sales = nav.areas.findIndex((area) => area.id === 'sales')
    expect(rail[sales]!.badge).toBe(3)
    expect(rail.filter((item, at) => at !== sales && item.badge !== undefined)).toEqual([])
    // Unknown → no number on the rail either.
    expect(areaRailItems(nav, () => undefined)[sales]!.badge).toBeUndefined()
  })

  it('a person without a page\'s right has no such row, so no number shows for it', () => {
    const shippingOnly = officeNavFor(permissionCheck(['shipping.view']), DECLARED)
    expect(rowsOf(shippingOnly).filter((item) => item.badge).map((item) => item.id).sort()).toEqual(['shipping-our-warehouses', 'shipping-ready-to-ship'])
    // Sales holds pricelists.view without the price grain: no Finance › Prices row (areas/finance/nav.ts alsoNeeds).
    expect(rowsOf(officeNavFor(permissionCheck(['pricelists.view']), DECLARED)).map((item) => item.id)).not.toContain('finance-prices-by-customer')
  })
})

// ── owb-fl-lm9 (LM look row 28; P/ui.js pageCount 'board'): Production › Baskets board's number, the baskets on the board ──
describe('the Baskets board row with its number (owb-fl-lm9)', () => {
  const basketsOf = (nav: ReturnType<typeof officeNavFor>) => nav.areas.find((area) => area.id === 'production')!.sections!.flatMap((section) => section.items).find((item) => item.id === 'production-baskets')!
  const nav = officeNavFor(permissionCheck(['workorders.view']))

  it('unknown → no key; a known number, 0 included, under the row\'s badge key', () => {
    expect(boardCountsOf(null)).toEqual({})
    expect(boardCountsOf({ count: 5 })).toEqual({ [BASKETS_ON_BOARD]: 5 })
    expect(boardCountsOf({ count: 0 })).toEqual({ [BASKETS_ON_BOARD]: 0 })
    expect(basketsOf(OFFICE_NAV).badge).toBe(BASKETS_ON_BOARD)
  })

  it('asked only by a person who reaches the board (workorders.view), and only on a Production page (where its row is drawn)', () => {
    expect(boardCountWanted(['workorders.view'], '/production/baskets')).toBe(true)
    expect(boardCountWanted(['workorders.view'], '/production/teams')).toBe(true)
    expect(boardCountWanted(['workorders.view'], '/production')).toBe(true)
    expect(boardCountWanted(['workorders.view'], '/sales/orders')).toBe(false)
    expect(boardCountWanted(['workorders.view'], '/productions')).toBe(false)
    expect(boardCountWanted(['production.reports.view'], '/production/reports')).toBe(false)
  })

  it('read again on what may move a basket (production, work orders), not on a help call or a sales change', () => {
    for (const type of ['production.scan_recorded', 'production.bundle_created', 'workorder.released', 'workorder.status_changed']) expect(movesTheBoard(type), type).toBe(true)
    for (const type of ['help_call.raised', 'inquiry.received', 'sales_order.status_changed']) expect(movesTheBoard(type), type).toBe(false)
  })

  it('says the number in words for a screen reader and the design system draws it above 0, in both languages', () => {
    for (const locale of LOCALES) {
      const t = shell(locale)
      const counted = withNavCountWords(nav, { [BASKETS_ON_BOARD]: 5 }, navCountWordsOf(t))
      const translated = translateNav(counted, (key) => (key.startsWith('shell:') ? t(key.slice('shell:'.length)) : t(key)))
      const production = translated.areas.find((area) => area.id === 'production')!
      const row = (counts: Record<string, number>) => areaSubNavGroups(production, { path: '/production/baskets', count: (badge) => counts[badge] }).flatMap((group) => group.items).find((item) => item.id === 'production-baskets')!
      expect(row({ [BASKETS_ON_BOARD]: 5 }).badge, locale).toBe('5')
      expect(row({ [BASKETS_ON_BOARD]: 5 }).ariaLabel, locale).toBe(t('nav.production.basketsOnBoard', { count: 5 }))
      expect(row({ [BASKETS_ON_BOARD]: 0 }).badge, locale).toBeUndefined()
      expect(row({}).badge, locale).toBeUndefined()
    }
    expect(shell('en')('nav.production.basketsOnBoard', { count: 1 })).toBe('Baskets board, 1 basket')
    expect(shell('en')('nav.production.basketsOnBoard', { count: 5 })).toBe('Baskets board, 5 baskets')
    expect(shell('it')('nav.production.basketsOnBoard', { count: 1 })).toBe('Tabellone dei cesti, 1 cesto')
    expect(shell('it')('nav.production.basketsOnBoard', { count: 5 })).toBe('Tabellone dei cesti, 5 cesti')
  })
})
// ── end owb-fl-lm9 ──

// ── gh-b-17 (glitch hunt 12-07, S4's speed sweep row 8 "Shell"): the menu's numbers (GET /shell/nav-counts, 11 queries) are read when
// the shell mounts, then on the poll, the reconnect, Retry and a live change that moves a count — never because another page opened ──
describe('what reads the numbers again (gh-b-17)', () => {
  const source = readFileSync(new URL('./use-nav-counts.ts', import.meta.url), 'utf8')

  it('a page opened alone sends no menu read; the Baskets board\'s number still reads on each Production page (as before)', () => {
    expect(readsTheCountsAgain({ kind: 'page' })).toBe(false)
    expect(readsTheBoardAgain({ kind: 'page' })).toBe(true)
  })

  it('the tab\'s fallback poll, a reconnect and the frame\'s Retry (the bus\'s read-again) read both again', () => {
    expect(readsTheCountsAgain({ kind: 'resync' })).toBe(true)
    expect(readsTheBoardAgain({ kind: 'resync' })).toBe(true)
  })

  it('a live change that moves a count reads the menu again; one that moves none does not (the board follows its own)', () => {
    for (const type of [...NAV_COUNT_EVENTS, 'sales_order.status_changed', 'portal_order_request.sent', 'shipment.arrived_at_warehouse']) {
      expect(readsTheCountsAgain({ kind: 'change', type }), type).toBe(true)
    }
    for (const type of ['production.scan_recorded', 'workorder.released', 'help_call.raised', 'thread.message_posted']) expect(readsTheCountsAgain({ kind: 'change', type }), type).toBe(false)
    expect(readsTheBoardAgain({ kind: 'change', type: 'production.scan_recorded' })).toBe(true)
    expect(readsTheBoardAgain({ kind: 'change', type: 'sales_order.status_changed' })).toBe(false)
  })

  it('the hook asks them: the page key only for a count that follows the page; the menu\'s read never takes the page', () => {
    expect(source).toContain("const again = enabled && reads({ kind: 'page' }) ? path : ''")
    expect(source).toContain('}, [enabled, again, load, stop])')
    expect(source).toContain("useLiveChanges({ onChange: (change) => reads({ kind: 'change', type: change.type }) && soon(), onReconnect: () => reads({ kind: 'resync' }) && soon() }, enabled)")
    expect(source).toContain('const menu = useCount(wanted, path, readMenu, readsTheCountsAgain, SETTLE_MS)')
    expect(source).toContain('const board = useCount(boardWanted, path, readBoard, readsTheBoardAgain, BOARD_SETTLE_MS)')
    // The menu's read depends on the company and the site only (another one is another read), never on the page.
    expect(source).toContain('const readMenu = useCallback(async () => navCountsOf(await fetchNavCounts(api, siteId)), [api, siteId])')
    expect(source).not.toContain('wanted ? path')
  })
})
// ── end gh-b-17 ──

// ── gh-b-27 (glitch hunt 12-07): Teams and Order structures changed with no live change, so their numbers waited for a reload; their
// writes now send a hint (factory-domain production/events.ts) the menu's read follows ──
describe('Teams and Order structures read again on their own hints (gh-b-27)', () => {
  const HINTS = ['production.order_teams_changed', 'production.order_structure_changed']

  it('an order\'s teams changed and an order structure or rule changed move the menu\'s numbers', () => {
    for (const type of HINTS) {
      expect(NAV_COUNT_EVENTS, type).toContain(type)
      expect(movesTheCounts(type), type).toBe(true)
      expect(readsTheCountsAgain({ kind: 'change', type }), type).toBe(true)
    }
    // Not a family: another production change still moves no menu number.
    for (const type of ['production.order_print_started', 'production.department_changed', 'production.order_teams', 'production.order_structures_changed']) expect(movesTheCounts(type), type).toBe(false)
  })

  it('each is a declared event the office receives live: Teams by the order\'s or the work\'s readers, Order structures by the pages\' (the rights the counts ask)', () => {
    expect(EVENT_CATALOGUE.get('production.order_teams_changed', 1).live).toMatchObject({ permission: 'orders.view', also: 'workorders.view', floor: null })
    expect(EVENT_CATALOGUE.get('production.order_structure_changed', 1).live).toMatchObject({ permission: 'production.structures.manage', also: 'production.structures.rules', floor: null })
    // The people the menu asks a count for hold one of them (Teams: workorders.view; Order structures: .manage or .rules).
    for (const right of ['workorders.view', 'production.structures.manage', 'production.structures.rules']) expect(navCountsWanted([right]), right).toBe(true)
  })
})
// ── end gh-b-27 ──
