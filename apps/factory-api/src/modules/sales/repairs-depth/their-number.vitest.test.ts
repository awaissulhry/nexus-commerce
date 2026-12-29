import { describe, expect, it } from 'vitest'
import type { Reader } from './store'
import { repairMadeAt, repairRefOf, repairRefsOf, repairsNumbered, repairSeqOf } from './their-number'

const at = (id: string, partyId: string, companyId: string, day: number, stage = 'RECEIVED') => ({ id, partyId, companyId, createdAt: new Date(Date.UTC(2026, 11, day)), stage })
const ROWS = [at('c', 'brand-a', 'house', 9), at('a', 'brand-a', 'house', 1), at('b', 'brand-a', 'house', 5, 'CANCELLED'), at('x', 'brand-b', 'house', 2), at('y', 'brand-a', 'other-house', 3), at('z2', 'brand-b', 'house', 7), at('z1', 'brand-b', 'house', 7)]

/** A reader of these rows, in the order asked for. */
const reader = (rows = ROWS) => {
  const found = (where: { OR?: { partyId: string; companyId: string }[]; partyId?: string; companyId?: string }) => {
    const places = where.OR ?? (where.partyId ? [{ partyId: where.partyId, companyId: where.companyId! }] : null)
    return [...rows].filter((entry) => !places || places.some((place) => place.partyId === entry.partyId && place.companyId === entry.companyId)).sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime() || a.id.localeCompare(b.id))
  }
  return { repairOrder: { findMany: async (asked: { where: object }) => found(asked.where), findFirst: async (asked: { where: object }) => found(asked.where).at(-1) ?? null } } as unknown as Reader
}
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

  it('stays when a press that waited for another one comes later with the earlier time', async () => {
    const place = { companyId: 'house', partyId: 'brand-a' }
    const second = new Date(Date.UTC(2026, 11, 20, 9, 0, 2))
    const waited = new Date(Date.UTC(2026, 11, 20, 9, 0, 1))
    const before = [...ROWS, { ...at('second', 'brand-a', 'house', 20), createdAt: await repairMadeAt(reader(), place, second) }]
    expect(await repairRefOf(reader(before), before.at(-1)!)).toBe('#4')
    const madeAt = await repairMadeAt(reader(before), place, waited)
    expect(madeAt.getTime()).toBe(second.getTime() + 1)
    const after = [...before, { ...at('first', 'brand-a', 'house', 20), createdAt: madeAt }]
    expect([await repairRefOf(reader(after), before.at(-1)!), await repairRefOf(reader(after), after.at(-1)!)]).toEqual(['#4', '#5'])
    // The first repair of a customer, and one in peace: now.
    expect(await repairMadeAt(reader(), { companyId: 'house', partyId: 'nobody-yet' }, waited)).toBe(waited)
    expect(await repairMadeAt(reader(), place, waited)).toBe(waited)
  })

  it('finds a repair by it: of one customer, or of every one the reader sees', async () => {
    expect(await repairsNumbered(reader(), 2, [row('a')])).toEqual(['b'])
    expect((await repairsNumbered(reader(), 1)).sort()).toEqual(['a', 'x', 'y'])
    expect(await repairsNumbered(reader(), 9)).toEqual([])
    expect(await repairSeqOf(reader(), { id: 'gone', partyId: 'brand-a', companyId: 'house' })).toBeNull()
  })
})
