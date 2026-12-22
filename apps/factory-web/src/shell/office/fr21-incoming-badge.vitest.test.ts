import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { areaRailItems, areaSubNavGroups, findAreaNavPlace, type AreaNav } from '@nexus/ui/patterns/shell/index'
import { createTranslator, messagesFor } from '../../lib/i18n/messages'
import { permissionCheck } from '../../lib/session/session'
import { addressOf, DESIGN_TILES } from '../../areas/sales/inquiries/model'
import { officeNavFor, translateNav } from '../nav/office-nav'
import { INCOMING_WAITING, NAV_COUNT_DOORS, ORDERS_ALL, navCountsOf, navCountWordsOf, navRowDoorOf, withNavCountWords } from './use-nav-counts'

/**
 * FR-12 (fix round 2026-12-21, R2 #20) — the rail's Sales number (7) was not on Incoming's page (its five design tiles said 5, 2, …).
 * The number is, by definition, Incoming's "To answer" rows: requests New or In progress, portal orders sent, change requests open
 * (factory-domain sales/incoming/rules.ts TO_ANSWER = the API's waitingCount, GET /shell/nav-counts `incoming`). So: no new tile; the
 * Incoming row (the badge's door) opens Incoming at those rows (`?tile=TO_ANSWER`) while its number shows, and the row's words say
 * "{n} to answer" (en + it). Only the link changes: the row's address (the lit row, crumbs, the palette) stays `/sales/incoming`.
 * Written, not run (Owner rule: checks at the end).
 */

const shell = (locale: 'en' | 'it') => createTranslator(locale, messagesFor(locale, ['shell']).shell!)
/** A reader of the requests who reads no orders (the buyer): their Incoming is the list itself. */
const nav: AreaNav = officeNavFor(permissionCheck(['quotes.view', 'sales.inquiries.view']))
const salesOf = (of: AreaNav) => of.areas.find((area) => area.id === 'sales')!
const PREFIX = '/w/SCA'
/** The sub-sidebar as the office shell draws it (OfficeShellView: the link through `navRowDoorOf`, the prefix added). */
const incomingRow = (of: AreaNav, counts: Readonly<Record<string, number>>, path = '/sales/orders') => {
  const count = (badge: string) => counts[badge]
  return areaSubNavGroups(salesOf(of), { path, href: (address) => `${PREFIX}${navRowDoorOf(address, count)}`, count })
    .flatMap((group) => group.items)
    .find((item) => item.id === 'sales-incoming')!
}

describe('FR-12 (R2 #20) — the Incoming row opens exactly what its number counts', () => {
  const counts = navCountsOf({ incoming: 7 })

  it('a reader of the orders opens Incoming as it is: its card says the same number, a line for what is no order', () => {
    const row = incomingRow(officeNavFor(permissionCheck(['orders.view', 'sales.inquiries.view'])), navCountsOf({ orders: 12, incoming: 7 }))
    expect(row.href).toBe(`${PREFIX}/sales/incoming`)
    expect(row.badge).toBe('7')
  })

  it('with a number: the row\'s link is Incoming at To answer, its badge the number; the Sales rail carries the same number', () => {
    const row = incomingRow(nav, counts)
    expect(row.href).toBe(`${PREFIX}/sales/incoming?tile=TO_ANSWER`)
    expect(row.badge).toBe('7')
    const rail = areaRailItems(nav, (badge) => counts[badge])
    expect(rail[nav.areas.findIndex((area) => area.id === 'sales')]!.badge).toBe(7)
    // the rail's Sales opens Sales as before (Orders first, F-SA-210): only the Incoming row's link carries the tile
    expect(salesOf(nav).href).toBe('/sales')
    expect(salesOf(nav).badge).toBe(INCOMING_WAITING)
  })

  it('no number (0, unknown): Incoming as it opens by itself — never an empty "To answer" the menu did not promise', () => {
    expect(incomingRow(nav, navCountsOf({ incoming: 0 })).href).toBe(`${PREFIX}/sales/incoming`)
    expect(incomingRow(nav, {}).href).toBe(`${PREFIX}/sales/incoming`)
  })

  it('only the Incoming row has a door; every other row opens its own address', () => {
    expect(Object.keys(NAV_COUNT_DOORS)).toEqual(['/sales/incoming'])
    expect(NAV_COUNT_DOORS['/sales/incoming']).toEqual({ badge: INCOMING_WAITING, door: '/sales/incoming?tile=TO_ANSWER', unless: ORDERS_ALL })
    const quotes = areaSubNavGroups(salesOf(nav), { path: '/sales/orders', href: (address) => navRowDoorOf(address, (badge) => counts[badge]), count: (badge) => counts[badge] })
      .flatMap((group) => group.items)
      .find((item) => item.id === 'sales-quotes')!
    expect(quotes.href).toBe('/sales/quotes')
    expect(navRowDoorOf('/sales/quotes', () => 9)).toBe('/sales/quotes')
  })

  it('the page reads the door as its saved row "To answer" (no new tile: the design\'s five stay)', () => {
    const door = new URL(`https://factory.test${navRowDoorOf('/sales/incoming', (badge) => counts[badge])}`)
    expect(addressOf(door.searchParams).tile).toBe('TO_ANSWER')
    expect(DESIGN_TILES).toEqual(['NEW', 'WAITING_US', 'WAITING_CUSTOMER', 'QUOTED_THIS_WEEK', 'MINE'])
  })

  it('the row stays the lit row on Incoming, the door\'s address included (its address is still /sales/incoming)', () => {
    expect(incomingRow(nav, counts, '/sales/incoming').active).toBe(true)
    expect(findAreaNavPlace(nav, '/sales/incoming?tile=TO_ANSWER')?.item?.id).toBe('sales-incoming')
    expect(incomingRow(nav, counts, '/sales/orders').active).toBe(false)
  })
})

describe('FR-12 (R2 #20) — the badge\'s words say "{n} to answer" (en + it)', () => {
  it('the row\'s screen-reader name', () => {
    for (const [locale, said] of [['en', 'Incoming, 7 to answer'], ['it', 'In arrivo, 7 da rispondere']] as const) {
      const t = shell(locale)
      const named = translateNav(withNavCountWords(nav, navCountsOf({ incoming: 7 }), navCountWordsOf(t)), (key) => (key.startsWith('shell:') ? t(key.slice('shell:'.length)) : t(key)))
      expect(incomingRow(named, navCountsOf({ incoming: 7 })).ariaLabel, locale).toBe(said)
      expect(navCountWordsOf(t)(INCOMING_WAITING, 1), locale).toBe(locale === 'en' ? 'Incoming, 1 to answer' : 'In arrivo, 1 da rispondere')
    }
  })

  it('never "waiting on us" / "ferme da noi" again (that is the WAITING_US tile\'s idea: over one working day)', () => {
    for (const locale of ['en', 'it'] as const) {
      const text = readFileSync(new URL(`../../../messages/${locale}/shell.json`, import.meta.url), 'utf8')
      expect(text, locale).not.toMatch(/"incomingWaiting_(one|other)": "[^"]*(waiting on us|ferm[ae] da noi)/)
    }
  })

  it('the office shell draws the sub-sidebar through the door (source pin)', () => {
    const view = readFileSync(new URL('./view/OfficeShellView.tsx', import.meta.url), 'utf8')
    expect(view).toContain('areaSubNavGroups(headArea, { path: model.path, href: (address) => toHref(navRowDoorOf(address, count)), count })')
  })
})
