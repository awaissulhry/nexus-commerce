import { describe, expect, it } from 'vitest'
import type { Reader } from './store'
import { repairRefOf, repairRefsOf, repairsNumbered, repairSeqOf } from './their-number'

const at = (id: string, partyId: string, companyId: string, day: number, stage = 'RECEIVED') => ({ id, partyId, companyId, createdAt: new Date(Date.UTC(2026, 11, day)), stage })
const ROWS = [at('c', 'brand-a', 'house', 9), at('a', 'brand-a', 'house', 1), at('b', 'brand-a', 'house', 5, 'CANCELLED'), at('x', 'brand-b', 'house', 2), at('y', 'brand-a', 'other-house', 3), at('z2', 'brand-b', 'house', 7), at('z1', 'brand-b', 'house', 7)]

/** A reader of these rows, in the order asked for. */
const reader = (rows = ROWS) =>
  ({
    repairOrder: {
      findMany: async ({ where, distinct }: { where?: { OR: { partyId: string; companyId: string }[] }; distinct?: unknown }) => {
        const found = rows.filter((row) => !where || where.OR.some((place) => place.partyId === row.partyId && place.companyId === row.companyId))
        if (distinct) return [...new Map(found.map((row) => [`${row.companyId}:${row.partyId}`, row])).values()]
        return [...found].sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime() || a.id.localeCompare(b.id))
      },
    },
  }) as unknown as Reader
const row = (id: string) => ROWS.find((entry) => entry.id === id)!

describe("a customer's own number of a repair", () => {
  it('counts their repairs at that company by the time each was made; a cancelled one keeps its place', async () => {
    const refOf = await repairRefsOf(reader(), ROWS)
    expect(Object.fromEntries(ROWS.map((entry) => [entry.id, refOf(entry.id)]))).toEqual({ a: '#1', b: '#2', c: '#3', y: '#1', x: '#1', z1: '#2', z2: '#3' })
    expect(await repairRefOf(reader(), row('c'))).toBe('#3')
    expect(await repairSeqOf(reader(), row('c'))).toBe(3)
  })

  it('never moves when more repairs come, theirs or of others', async () => {
    const later = [...ROWS, at('d', 'brand-a', 'house', 12), at('w', 'brand-c', 'house', 1)]
    expect(await repairRefOf(reader(later), row('b'))).toBe('#2')
    expect(await repairRefOf(reader(later), row('c'))).toBe('#3')
  })

  it('finds a repair by it: of one customer, or of every one the reader sees', async () => {
    expect(await repairsNumbered(reader(), 2, [row('a')])).toEqual(['b'])
    expect((await repairsNumbered(reader(), 1)).sort()).toEqual(['a', 'x', 'y'])
    expect(await repairsNumbered(reader(), 9)).toEqual([])
    expect(await repairSeqOf(reader(), { id: 'gone', partyId: 'brand-a', companyId: 'house' })).toBeNull()
  })
})
