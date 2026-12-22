import { describe, expect, it } from 'vitest'
import { ForbiddenError, ValidationError } from '@nexus/factory-domain/core/errors'
import type { Actor, Permission } from '@nexus/factory-domain/core/permissions'
import { businessDayRange } from '@nexus/factory-domain/core/time'
import { listFilters, type DayAsk } from '@nexus/factory-domain/views/filters/spec'
import { EXPORT_SOURCES } from '../exports/sources'
import { amountRange, asksOf, choiceOf, dayWhere, filterWhere, numberRange } from './where'
import { filterSources } from './sources'
import { mayRead } from './source'

/**
 * N33 — the filter bar on the server, without a database: what a term asks (400 and 403 in words), its where, and the guard that a
 * list, its description and its Export file know the same fields (a file never holds more rows than the screen).
 */

const ID = '0190f0e2-6666-7000-8000-000000000001'
const SPEC = listFilters({
  list: 'test.orders',
  fields: [
    { key: 'customer', kind: 'choice' },
    { key: 'status', kind: 'choice', values: ['OPEN', 'DONE'] },
    { key: 'due', kind: 'day', words: ['late', 'this-week', 'none'] },
    { key: 'total', kind: 'amount', needs: ['money.price'] },
  ],
})
const office = (permissions: readonly Permission[]): Actor => ({ audience: 'office', tenantId: ID, grants: [{ permissions, companies: 'all', sites: 'all', parties: 'all' }] })
interface Where {
  partyId?: object
  status?: object
  due?: object | null
  total?: object
  open?: boolean
}
const whereOf = (actor: Actor, term: string) =>
  filterWhere<typeof SPEC, Where>(SPEC, asksOf(actor, SPEC, term), {
    customer: ({ values }) => ({ partyId: { in: values } }),
    status: null,
    due: (ask) => dayWhere<Where>(ask, { today: '2026-12-17' as never, column: (due) => ({ due }), open: { open: true } }) as Where,
    total: (ask) => ({ total: amountRange(ask) }),
  })

describe('N33 — what a term asks', () => {
  it('every asked field once, all of them; a field the list computes itself is left to it', () => {
    const actor = office(['money.price'])
    expect(whereOf(actor, '')).toEqual({ AND: [] })
    expect(whereOf(actor, `customer:${ID};status:OPEN;total<=250000`)).toEqual({ AND: [{ partyId: { in: [ID] } }, { total: { lte: 250000n } }] })
    expect(choiceOf(asksOf(actor, SPEC, 'status:OPEN,DONE'), 'status')).toEqual(['OPEN', 'DONE'])
  })

  it('an unknown field, a wrong value or an id that is none: 400; a field without its right: 403, never dropped', () => {
    const actor = office(['orders.view'])
    for (const term of ['price>=1', 'status:NOPE', 'customer:abc', 'due>=tomorrow', 'due:soon']) expect(() => asksOf(actor, SPEC, term), term).toThrow(ValidationError)
    expect(() => asksOf(actor, SPEC, 'total<=250000')).toThrow(ForbiddenError)
    expect(asksOf(office(['money.price']), SPEC, 'total<=250000').get('total')).toEqual({ kind: 'amount', min: null, max: 250000 })
  })

  it('Late is before today AND still open; No date; a window; a moment’s days are the site’s', () => {
    const day = (ask: Partial<DayAsk>, zone?: string) => dayWhere<Where>({ kind: 'day', words: [], from: null, to: null, ...ask }, { today: '2026-12-17' as never, column: (due) => ({ due }), open: { open: true }, ...(zone ? { zone } : {}) })
    expect(day({ words: ['late', 'none'] })).toEqual({ AND: [{ OR: [{ AND: [{ due: { lte: new Date('2026-12-16T00:00:00.000Z') } }, { open: true }] }, { due: null }] }] })
    expect(day({ from: '2026-12-01', to: '2026-12-09' })).toEqual({ AND: [{ due: { gte: new Date('2026-12-01T00:00:00.000Z'), lte: new Date('2026-12-09T00:00:00.000Z') } }] })
    expect(day({ from: '2026-12-01', to: '2026-12-01' }, 'Europe/Rome')).toEqual({ AND: [{ due: { gte: businessDayRange('2026-12-01' as never, 'Europe/Rome').start, lt: businessDayRange('2026-12-01' as never, 'Europe/Rome').end } }] })
    expect(numberRange({ kind: 'number', min: 1, max: null })).toEqual({ gte: 1 })
  })
})

/** The page's second and third grid keep their bar under another name in the address; their file reads that one. */
const OTHER_NAME: Readonly<Record<string, string>> = { 'people.piecerates.ledger': 'f2', 'plant.preventive.register': 'f2' }

describe('N33 — every list with a bar', () => {
  const SOURCES = filterSources()

  it('is registered once, with a right of its own', () => {
    expect(SOURCES.length).toBeGreaterThan(0)
    expect(new Set(SOURCES.map((source) => source.spec.list)).size).toBe(SOURCES.length)
    for (const source of SOURCES) {
      expect(source.permissions.length, source.spec.list).toBeGreaterThan(0)
      expect(mayRead(source, office([])), source.spec.list).toBe(false)
      const keys = source.spec.fields.map((field) => field.key)
      expect(new Set(keys).size, source.spec.list).toBe(keys.length)
    }
  })

  it('has an Export file that reads the same bar: its fields are known, another one is refused in words', () => {
    for (const { spec } of SOURCES) {
      const file = EXPORT_SOURCES.find((source) => source.listKey === spec.list)
      if (!file) continue // no file of this list
      const term = spec.fields
        .map((field) => (field.kind === 'choice' ? `${field.key}:${field.values?.[0] ?? (field.codes ? 'X' : ID)}` : field.kind === 'day' ? `${field.key}:${field.words[0]}` : `${field.key}>=1`))
        .join(';')
      const name = OTHER_NAME[spec.list] ?? 'f'
      const query = file.query(new URLSearchParams({ [name]: term })) as { f?: string }
      expect(JSON.stringify(query), spec.list).toContain(JSON.stringify(term).slice(1, -1))
      expect(() => file.query(new URLSearchParams({ [name]: 'notAField:1' })), spec.list).toThrow(/one of its filters is not known/)
    }
  })

  it('every list has its own door and a right: a door lost in an import would open the choices to nobody, or to all', () => {
    for (const source of filterSources()) {
      expect(typeof source.door, source.spec.list).toBe('function')
      expect(source.permissions.length, source.spec.list).toBeGreaterThan(0)
    }
  })
})
