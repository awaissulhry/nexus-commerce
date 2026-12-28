/**
 * A word of a channel that Nexus does not know: told once a day for each word, in the log and in Channels › Activity, and no alarm
 * about a job. (That the order, the shipment and the parcel keep their state is tested where each is read.)
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'

const state = vi.hoisted(() => ({ db: null as any, warn: vi.fn() }))
vi.mock('@nexus/database', async (importOriginal) => {
  const { formulaDatabase } = await import('../test-support/formula-database.js')
  state.db = await formulaDatabase()
  return { ...await importOriginal<any>(), default: state.db.client, prisma: state.db.client }
})
vi.mock('../lib/queue.js', async () => (await import('../test-support/fake-queue-module.js')).fakeQueueModule())
vi.mock('../utils/logger.js', () => ({ logger: { info: vi.fn(), warn: state.warn, error: vi.fn(), debug: vi.fn() } }))

import prisma from '../db.js'
import { LEGACY_WORKSPACE_ID, withWorkspace } from '../lib/workspace-context.js'
import { overdueCronJobs } from './alert-evaluator.service.js'
import { activityDetail, listActivity } from './channel-desk/activity.js'
import { tellUnknownWord, UNKNOWN_WORD_JOB } from './channel-word.js'

const SECOND = 'second_words'
const scoped = <T>(work: () => Promise<T>, workspaceId = LEGACY_WORKSPACE_ID) => withWorkspace({ workspaceId, actorUserId: null, membershipId: null, roleKeys: [] }, work)
const NOW = new Date('2026-12-25T10:00:00Z'), later = (hours: number) => new Date(NOW.getTime() + hours * 3_600_000)
const said = (word: string, example = '404-1', at = NOW) => tellUnknownWord({ channel: 'Amazon', about: 'the state of an order', word, example }, at)
const rows = () => prisma.cronRun.findMany({ where: { jobName: UNKNOWN_WORD_JOB }, orderBy: { startedAt: 'asc' } })

beforeAll(async () => {
  await state.db.db.exec(`INSERT INTO "Workspace" (id, name, status, "createdByUserId", "creationKey", "updatedAt") VALUES ('${SECOND}', 'Second business', 'active', 'test', '${SECOND}', now())`)
}, 120_000)
beforeEach(async () => { state.warn.mockClear(); await state.db.db.exec('DELETE FROM "CronRun"') })
afterAll(async () => { await state.db?.close() }, 60_000)

describe('a word that Nexus does not know', () => {
  it('🔴 is told once a day for each word, with the first order; the next day again', () => scoped(async () => {
    await said('Frozen', '404-1'); await said('Frozen', '404-2', later(3)); await said('Thawed', '404-3', later(4)); await said('Frozen', '404-4', later(25))
    expect((await rows()).map((r) => r.errorMessage)).toEqual([
      'Amazon says “Frozen” for the state of an order. Nexus does not know this word: what is here already keeps its state. First seen: 404-1.',
      expect.stringContaining('“Thawed”'), expect.stringContaining('First seen: 404-4.'),
    ])
    expect(state.warn).toHaveBeenCalledTimes(3)
  }))

  it('each business hears its own', async () => {
    await scoped(() => said('Frozen')); await scoped(() => said('Frozen'), SECOND)
    expect([(await scoped(rows)).length, (await scoped(rows, SECOND)).length]).toEqual([1, 1])
  })

  it('stands in Channels › Activity with its words, without a button to run it, and is no overdue job', () => scoped(async () => {
    for (const day of [0, 1, 2, 3, 4]) await said('Frozen', '404-1', later(day * 24 + day))
    const now = later(9 * 24)
    const page = await listActivity({ kind: 'errors', hours: 24 * 14 }, null, now)
    expect(page.total).toBe(5)
    expect(page.rows[0]).toMatchObject({ kind: 'job', title: 'A word that Nexus does not know', word: 'New word', act: null, what: { words: expect.stringContaining('Amazon says “Frozen”') } })
    expect(page.rows[0].job).toBeUndefined()
    const detail = await activityDetail('job', page.rows[0].id, { userId: null, seesRaw: true }, now)
    expect([detail.steps.map((s) => s.words), detail.facts]).toEqual([['Nexus read this word for the first time today'], []])
    expect(await overdueCronJobs(now.getTime())).toEqual([])
  }))

  it('never stops the reading: the database says no, and only the log knows', () => scoped(async () => {
    await state.db.db.exec(`ALTER TABLE "CronRun" ADD CONSTRAINT test_refuses CHECK ("jobName" <> '${UNKNOWN_WORD_JOB}')`)
    try { await expect(said('Frozen')).resolves.toBeUndefined() } finally { await state.db.db.exec('ALTER TABLE "CronRun" DROP CONSTRAINT test_refuses') }
    expect(state.warn).toHaveBeenLastCalledWith(expect.stringContaining('could not be put into Channels › Activity'), expect.anything())
  }))
})
