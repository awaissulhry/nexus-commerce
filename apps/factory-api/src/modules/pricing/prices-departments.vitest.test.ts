import { readdirSync, readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

/**
 * owr-s4-20d (look S4 K17, P1 / P8) — the ONE department rule on the Prices reads: they ask S2's `orderDepartmentsIn` / `orderDepartmentsOf`
 * (sales/portal-orders/departments.ts, imported and called), never a copy of it, behind the walls it has today (the portal: the share
 * level from PROGRESS on and the party's own orders; the office: orders.view OR workorders.view on the customer, the office orders
 * sheet's `seesProduction`). Source pins; the behaviour is prices-departments.pg.vitest.test.ts. Written, not run (Owner rule).
 */

/** The file's text without its comments (block and line comments; strings are kept). */
const code = (text: string): string => text.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:'"`\\])\/\/.*$/gm, '$1')
const raw = readFileSync(new URL('./prices.ts', import.meta.url), 'utf8')
const prices = code(raw)
const between = (from: string, to: string): string => prices.slice(prices.indexOf(from), prices.indexOf(to, prices.indexOf(from)))

describe('owr-s4-20d — the ONE department rule on the Prices reads', () => {
  it('imports S2’s rule from its own file and calls it; no part of the rule is copied into pricing', () => {
    expect(prices).toContain("import { orderDepartmentsIn, orderDepartmentsOf, type OrderDepartment } from '../sales/portal-orders/departments'")
    expect(prices).toContain('orderDepartmentsIn(client, seen.map((order) => ({ id: order.id, partyId: order.partyId, status: order.life })), now)')
    expect(prices).toContain('orderDepartmentsOf(reader, orders.map((order) => order.id), now)')
    const folder = new URL('./', import.meta.url)
    for (const name of readdirSync(folder).filter((file) => file.endsWith('.ts') && !file.includes('.test.'))) {
      const text = code(readFileSync(new URL(name, folder), 'utf8'))
      expect(text, name).not.toMatch(/lineRouteFacts\(|routeDepartmentIds/)
    }
    // Pin moved (owr-s4-f6, #2641): a piece's "Where it is" reads its slowest basket through S5's own facts function — called from its
    // file, never copied (prices.ts holds the call only, nowhere else in pricing).
    expect(prices).toMatch(/import \{[^}]*\bbasketFacts\b[^}]*\} from '\.\.\/production\/baskets\/board-store'/)
    for (const name of readdirSync(folder).filter((file) => file.endsWith('.ts') && !file.includes('.test.') && file !== 'prices.ts')) {
      expect(code(readFileSync(new URL(name, folder), 'utf8')), name).not.toMatch(/basketFacts\(/)
    }
  })

  it('the office wall: the production wall of the office orders sheet (orders.view OR workorders.view, through mayOn)', () => {
    const office = between('async function officeDepartments(', 'async function portalDepartments(')
    expect(office).toContain('mayOn(context, ORDERS_VIEW, order) || mayOn(context, WORKORDERS_VIEW, order)')
    expect(office).toContain('if (seen.length === 0) return new Map()')
    expect(prices).toContain("import { mayOn } from '../sales/orders/access'")
  })

  it('the portal wall: from share level PROGRESS on (owr-s2-21), the party’s own orders (orderDepartmentsOf reads them again for the party)', () => {
    const portal = between('async function portalDepartments(', 'export async function notEqualCount(')
    expect(portal).toContain("if (!shares(await reader.inTenant((client) => shareLevelOf(client, reader.session.partyId)), 'progress')) return new Map()")
    expect(portal.indexOf("'progress'")).toBeLessThan(portal.indexOf('orderDepartmentsOf('))
  })

  it('a request row has none; only the shown ORDER rows are read; the count, the writes and the KPIs build no bar', () => {
    expect(prices).toContain("departments: order.kind === 'ORDER' ? (departments.get(order.id) ?? null) : null")
    expect(between('function shownOrders(', 'async function officeDepartments(')).toContain("order.kind === 'ORDER' && shown.has(order.id)")
    // both reads end with the bar, on the rows the answer shows
    // pins moved (owr-s4-f6, #2641): each read ends with the bar, then each piece's "Where it is", on the rows the answer shows
    expect(between('export async function readOfficePrices(', 'export async function readPortalPrices(')).toContain('return withLineWhere(withDepartments(view, await officeDepartments(request, context, shownOrders(view, built), now)), await officeLineWhere(request, context, shownOrders(view, built), now), \'office\')')
    expect(between('export async function readPortalPrices(', 'export async function readOfficeNotEqual(')).toContain('return withLineWhere(withDepartments(view, await portalDepartments(reader, shownOrders(view, built), now)), await portalLineWhere(reader, shownOrders(view, built), now), \'portal\')')
    // the ONE count and the build never read a department
    expect(between('export async function notEqualCount(', 'function officeOf(')).not.toMatch(/[Dd]epartments/)
    expect(between('export async function readPriceOrders(', 'const minorPlacesOf')).not.toMatch(/[Dd]epartments/)
    expect(between('export async function builtLineOf(', 'export function ownPriceProblem(')).not.toMatch(/[Dd]epartments/)
  })
})
