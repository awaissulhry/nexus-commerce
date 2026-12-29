/** A saved report that is deleted is not mailed any more. Before, its schedule went on, and no list showed it. */
import { beforeEach, describe, expect, it, vi } from 'vitest'

const db = vi.hoisted(() => ({
  savedReport: { findUnique: vi.fn(async () => ({ id: 'r1' })), update: vi.fn((a: unknown) => ({ saved: a })) },
  reportSchedule: { updateMany: vi.fn((a: unknown) => ({ schedules: a })), findMany: vi.fn(async (_a: unknown) => [] as unknown[]) },
  $transaction: vi.fn(async (x: unknown[]) => x),
}))
vi.mock('../../db.js', () => ({ default: db, prisma: db }))
import { archiveSavedReport } from './ads-saved-reports.service.js'
import { runDueSchedules } from './ads-report-schedules.service.js'
import { listSchedules } from './ads-report-schedules-crud.service.js'

beforeEach(() => vi.clearAllMocks())
describe('a deleted report', () => {
  it('takes its mails with it, in one step', async () => {
    await archiveSavedReport('r1')
    expect(db.$transaction).toHaveBeenCalledWith([{ schedules: { where: { savedReportId: 'r1', isActive: true }, data: { isActive: false } } }, { saved: { where: { id: 'r1' }, data: { isArchived: true } } }])
  })
  it('one that was deleted before is not sent and not listed', async () => {
    await runDueSchedules(new Date('2026-12-21T07:00:00Z')); await listSchedules()
    expect(db.reportSchedule.findMany.mock.calls.map(([a]) => (a as { where: unknown }).where)).toEqual([{ isActive: true, savedReport: { isArchived: false } }, { savedReport: { isArchived: false } }])
  })
})
