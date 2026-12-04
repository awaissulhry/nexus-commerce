import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import type { FactoryClient } from '@nexus/factory-db'
import { officeStartedIds } from './requests'

/**
 * owr-s4-23 (S2's yes, 2026-12-01) — `officeStartedIds`, the od-s s.2 rule (Owner yes 1a: the office discards only a draft an office person
 * started) for many drafts at once: ONE `user.findMany` (id in the uuid ids AND audience OFFICE); a null or non-uuid id is skipped; the
 * one-draft `startedByOffice` asks the same function (ONE rule). A fake client records the read; no database. Written, not run (Owner rule).
 */

const A = '0193a1b2-0000-7000-8000-00000000000a'
const B = '0193a1b2-0000-7000-8000-00000000000b'
const C = '0193a1b2-0000-7000-8000-00000000000c'

function recording(rows: readonly { id: string }[]): { db: Pick<FactoryClient, 'user'>; calls: unknown[] } {
  const calls: unknown[] = []
  const db = { user: { findMany: async (args: unknown) => (calls.push(args), rows) } } as unknown as Pick<FactoryClient, 'user'>
  return { db, calls }
}

describe('owr-s4-23 — officeStartedIds: the office-started rule for many drafts at once', () => {
  it('ONE read: the uuid ids once each, audience OFFICE; the answer = the office people among them', async () => {
    const { db, calls } = recording([{ id: A }, { id: C }])
    const started = await officeStartedIds(db, [A, B, null, A, 'not-a-uuid', C])
    expect(calls).toEqual([{ where: { id: { in: [A, B, C] }, audience: 'OFFICE' }, select: { id: true } }])
    expect([...started].sort()).toEqual([A, C])
    expect(started.has(B)).toBe(false)
  })

  it('no uuid id at all (null, a system writer): no read, nobody started it in the office', async () => {
    const { db, calls } = recording([{ id: A }])
    expect((await officeStartedIds(db, [])).size).toBe(0)
    expect((await officeStartedIds(db, [null, 'system', ''])).size).toBe(0)
    expect(calls).toEqual([])
  })

  it('ONE rule: the one-draft `startedByOffice` asks officeStartedIds (no second count of its own)', () => {
    const source = readFileSync(new URL('./requests.ts', import.meta.url), 'utf8')
    const one = source.slice(source.indexOf('async function startedByOffice('), source.indexOf('// ---- end od-s s.2'))
    expect(one).toContain('officeStartedIds(db, [createdById])')
    expect(one).not.toContain('user.count')
    expect(source).toContain("export async function officeStartedIds(db: Pick<FactoryClient, 'user'>, createdIds: readonly (string | null)[]): Promise<Set<string>>")
    // owr-s2-ov1a (pin moved; BLOCKS A4): the office's discard asks it as a WARNING — a draft the customer started passes with a reason
    // (override/CUSTOMER_DRAFT); the right stays orders.manage on the customer
    expect(source).toContain("if (writer.door === 'office') return { order: false, discard: can(writer.actor, ORDERS_MANAGE, scope) }")
    expect(source).toContain("if (writer.door !== 'office' || (await startedByOffice(writer, row.createdById))) return []")
  })
})
