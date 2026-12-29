import type { Grant } from '@nexus/factory-domain/core/permissions'
import { describe, expect, it } from 'vitest'
import type { OfficeContext } from '../../core/context'
import { todayOfCompanies } from '../../core/today'
import { ownClock, taskClock } from './clock'

/** What a person's own list calls "today": 21:00 in Rome is one in the morning of the next day in Lahore. */

const NOW = new Date('2026-12-28T20:00:00.000Z')
const [ITALY, LAHORE] = ['c-italy', 'c-lahore']
const companies = [
  { id: ITALY, timezone: 'Europe/Rome' },
  { id: LAHORE, timezone: 'Asia/Karachi' },
]
const sites = [
  { id: 's-italy', timezone: 'Europe/Rome' },
  // A plant in Lahore of the company in Italy.
  { id: 's-lahore', timezone: 'Asia/Karachi' },
]
const person = (grants: readonly Pick<Grant, 'companies'>[]): OfficeContext =>
  ({ audience: 'office', tenantId: 't', actorId: 'u', grants: grants.map((grant) => ({ permissions: [], sites: 'all', parties: 'all', ...grant })) }) as unknown as OfficeContext
const db = { company: { findMany: async () => companies }, site: { findMany: async () => sites } } as unknown as Parameters<typeof taskClock>[0]

describe('the clock a person works by', () => {
  const group = todayOfCompanies(companies, NOW)
  it('is the one of their companies when those have one day, else Italy’s', () => {
    expect(ownClock(group, person([{ companies: [LAHORE] }]))).toEqual({ day: '2026-12-29', zone: 'Asia/Karachi' })
    expect(ownClock(group, person([{ companies: [ITALY] }]))).toEqual({ day: '2026-12-28', zone: 'Europe/Rome' })
    expect(ownClock(group, person([{ companies: [ITALY] }, { companies: [LAHORE] }]))).toEqual({ day: '2026-12-28', zone: 'Europe/Rome' })
    expect(ownClock(group, person([{ companies: 'all' }]))).toEqual({ day: '2026-12-28', zone: 'Europe/Rome' })
    expect(ownClock(group, person([]))).toEqual({ day: '2026-12-28', zone: 'Europe/Rome' })
  })
})

describe('the day a task counts on', () => {
  it('is its plant’s, without one its company’s, else the person’s own', async () => {
    const clock = await taskClock(db, person([{ companies: [LAHORE] }]), NOW)
    expect(clock.of({ siteId: 's-lahore', companyId: ITALY })).toBe('2026-12-29')
    expect(clock.of({ siteId: 's-italy', companyId: ITALY })).toBe('2026-12-28')
    expect(clock.of({ siteId: null, companyId: ITALY })).toBe('2026-12-28')
    expect(clock.of({ siteId: null, companyId: LAHORE })).toBe('2026-12-29')
    expect(clock.of({ siteId: null, companyId: null })).toBe('2026-12-29')
    expect(clock.own).toBe('2026-12-29')
  })

  it('asks each task for its own day, and one plain question when the day is the same everywhere', async () => {
    const late = (day: string) => ({ dueDate: { lt: day } })
    const two = await taskClock(db, person([{ companies: [LAHORE] }]), NOW)
    expect(two.where(late)).toEqual({
      OR: [
        { AND: [{ siteId: { in: ['s-italy'] } }, late('2026-12-28')] },
        { AND: [{ siteId: { in: ['s-lahore'] } }, late('2026-12-29')] },
        { AND: [{ siteId: null, companyId: { in: [ITALY] } }, late('2026-12-28')] },
        { AND: [{ siteId: null, companyId: { in: [LAHORE] } }, late('2026-12-29')] },
        { AND: [{ siteId: null, companyId: null }, late('2026-12-29')] },
      ],
    })
    const one = await taskClock(db, person([{ companies: [LAHORE] }]), new Date('2026-12-28T10:00:00.000Z'))
    expect(one.where(late)).toEqual(late('2026-12-28'))
  })
})
