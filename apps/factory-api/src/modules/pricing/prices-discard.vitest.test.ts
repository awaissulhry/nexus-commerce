import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import type { PricesView } from '@nexus/factory-domain/pricing/contracts'
import { withDiscards } from './prices'

/**
 * owr-s4-23 (S2's yes 2026-12-01; prototype js/sheet.js:127 the draft's bin `maySell()`) — the office Prices read's `mayDiscard`: on each
 * shown DRAFT row, S2's office discard rule (orders.manage on its customer AND an office person started it — S2's `officeStartedIds`,
 * imported, never copied), one batch per answer; never at the portal, never on a SENT or ORDER row, never in the count or the build.
 * Source pins + the pure join; the behaviour is prices-departments.pg.vitest.test.ts "DS". Written, not run (Owner rule).
 */

/** The file's text without its comments (block and line comments; strings are kept). */
const code = (text: string): string => text.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:'"`\\])\/\/.*$/gm, '$1')
const prices = code(readFileSync(new URL('./prices.ts', import.meta.url), 'utf8'))
const between = (from: string, to: string): string => prices.slice(prices.indexOf(from), prices.indexOf(to, prices.indexOf(from)))

const row = (kind: 'DRAFT' | 'SENT' | 'ORDER', id: string) => ({ kind, id, number: '', subject: '', life: kind, version: 1, customer: null, picture: null, lines: [], totals: { pieces: 0, own: null, factory: null, compared: 0, unequal: 0, open: 0, diff: '0.00' } })
const view = { currency: 'EUR', orders: [row('DRAFT', 'd1'), row('DRAFT', 'd2'), row('SENT', 's1'), row('ORDER', 'o1')], kpis: { notEqual: 0, notPriced: 0, equal: 0, ownTotal: '0.00', officialTotal: '0.00' }, tabs: { all: 4, neq: 0, open: 0, eq: 0 }, lastChange: null } as unknown as PricesView

describe('owr-s4-23 — the office Prices read says who may delete each DRAFT row', () => {
  it('the join: a DRAFT row the answer holds carries its `mayDiscard`; a SENT or ORDER row never (even if a map named it); a row not asked keeps none', () => {
    const joined = withDiscards(view, new Map([['d1', true], ['d2', false], ['s1', true], ['o1', true]]))
    const by = new Map(joined.orders.map((order) => [order.id, order]))
    expect(by.get('d1')!.mayDiscard).toBe(true)
    expect(by.get('d2')!.mayDiscard).toBe(false)
    expect(by.get('s1')).not.toHaveProperty('mayDiscard')
    expect(by.get('o1')).not.toHaveProperty('mayDiscard')
    expect(withDiscards(view, new Map()).orders.every((order) => !('mayDiscard' in order))).toBe(true)
    expect(joined.orders.map((order) => order.id)).toEqual(['d1', 'd2', 's1', 'o1'])
  })

  it('S2’s rule imported and called, never copied: orders.manage on the customer AND started in the office, one batch for the shown drafts', () => {
    expect(prices).toContain("import { officeStartedIds } from '../sales/portal-ordering/requests'")
    const rule = between('async function officeDiscards(', 'export function withDiscards(')
    expect(rule).toContain("const drafts = built.filter((order) => order.kind === 'DRAFT' && shown.has(order.id))")
    expect(rule).toContain('if (drafts.length === 0) return new Map()')
    expect(rule).toContain('select: { id: true, createdById: true }')
    expect(rule).toContain('const office = await officeStartedIds(client, [...creators.values()])')
    expect(rule).toContain('can(actor, ORDERS_MANAGE, { companyId: draft.companyId, partyId: draft.partyId }) && by !== null && office.has(by)')
    expect(rule.match(/officeStartedIds\(/g)).toHaveLength(1)
    // no copy of S2's rule here
    expect(prices).not.toMatch(/audience: 'OFFICE'/)
    expect(prices).not.toContain('user.count(')
  })

  it('the office door only: the office read joins it before its bars; the portal read, the count and the build never', () => {
    const officeRead = between('export async function readOfficePrices(', 'export async function readPortalPrices(')
    expect(officeRead).toContain('const view = withDiscards(shown, await officeDiscards(request, scope.actor, shown, built))')
    expect(officeRead).toContain('return withLineWhere(withDepartments(view, await officeDepartments(request, context, shownOrders(view, built), now)), await officeLineWhere(request, context, shownOrders(view, built), now), \'office\')' /* pin moved (owr-s4-f6, #2641) */)
    expect(between('export async function readPortalPrices(', 'export async function readOfficeNotEqual(')).not.toMatch(/[Dd]iscard/)
    expect(between('export async function notEqualCount(', 'function officeOf(')).not.toMatch(/[Dd]iscard/)
    expect(between('export async function buildPriceOrders(', 'const minorPlacesOf')).not.toMatch(/[Dd]iscard|createdById/)
    expect(between('export async function builtLineOf(', 'export function ownPriceProblem(')).not.toMatch(/[Dd]iscard/)
  })

  it('the contract: optional, a boolean — an answer without it still parses', () => {
    const contract = readFileSync(new URL('../../../../../packages/factory-domain/src/pricing/contracts.ts', import.meta.url), 'utf8')
    expect(contract).toContain('  mayDiscard: z.boolean().optional(),')
  })
})
