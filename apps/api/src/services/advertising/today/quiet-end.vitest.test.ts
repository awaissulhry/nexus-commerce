/**
 * Quiet with an end. Its end may only let a question come back: it never answers one, never writes to a campaign and never sends.
 * So the fake database here has the two tables of the questions and nothing else: any other write would throw.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'

const { db, decide } = vi.hoisted(() => ({
  db: {
    adsRuleSuggestion: { findUnique: vi.fn(), updateMany: vi.fn(async () => ({ count: 1 })), findMany: vi.fn(async () => []) },
    adsSuggestionMute: { findMany: vi.fn(async (): Promise<unknown[]> => []), upsert: vi.fn(async (_: unknown) => ({})), deleteMany: vi.fn(async () => ({ count: 1 })) },
    ebayAdsProposal: { updateMany: vi.fn(async () => ({ count: 1 })) },
    $executeRaw: vi.fn(async () => 0),
  },
  decide: vi.fn(async (_by: unknown, ids: string[]) => ids.map((id) => ({ id, ok: true, detail: 'rejected' }))),
}))
vi.mock('../../../db.js', () => ({ default: db }))
vi.mock('../../../utils/logger.js', () => ({ logger: { warn: vi.fn(), info: vi.fn(), error: vi.fn(), debug: vi.fn() } }))
vi.mock('../../marketing/ebay-ads-automation.service.js', () => ({ decideProposals: decide }))
vi.mock('./asks.js', () => ({ IDEA_NO: 'no' }))

import { recommendationMuteKeys } from '../ads-recommendation-mutes.service.js'
import { endQuiet, mutedKeys, muteSuggestion, sweepSuggestionLifecycle } from '../ads-suggestions.service.js'
import { answerAsks } from './answers.js'

const now = new Date('2026-03-10T09:00:00Z'), past = new Date('2026-03-10T08:59:00Z'), soon = new Date(Date.now() + 86_400_000), gone = new Date(Date.now() - 1000)
beforeEach(() => vi.clearAllMocks())

describe('the end of quiet', () => {
  it('takes the row away and calls its questions "not true any more", so only its rule can ask again', async () => {
    db.adsSuggestionMute.findMany.mockResolvedValueOnce([{ id: 'm1', scope: 'rules', entityType: 'AD_TARGET', entityId: 't1' }, { id: 'm2', scope: 'ai', entityType: 'CAMPAIGN', entityId: 'c1' }])
    expect(await endQuiet(now)).toBe(2)
    expect(db.adsSuggestionMute.findMany).toHaveBeenCalledWith(expect.objectContaining({ where: { until: { not: null, lte: now } } }))
    expect(db.adsRuleSuggestion.updateMany.mock.calls).toEqual([[{ where: { entityType: 'AD_TARGET', entityId: 't1', status: 'muted' }, data: { status: 'expired', decidedAt: now, decidedBy: 'system:quiet-over' } }]])
    expect(db.adsSuggestionMute.deleteMany.mock.calls.map((c) => (c as unknown[])[0])).toEqual([{ where: { id: 'm1' } }, { where: { id: 'm2' } }])
  })
  it('never says yes: no question becomes "applied", and nothing waits by itself', async () => {
    db.adsSuggestionMute.findMany.mockResolvedValueOnce([{ id: 'm1', scope: 'rules', entityType: 'AD_TARGET', entityId: 't1' }])
    await sweepSuggestionLifecycle(now)
    const written = JSON.stringify(db.adsRuleSuggestion.updateMany.mock.calls)
    expect(written).not.toMatch(/applied|"pending"/)
    expect(decide).not.toHaveBeenCalled()
  })
  it('without an end it stays, as every row before', async () => {
    db.adsSuggestionMute.findMany.mockResolvedValueOnce([{ entityType: 'AD_TARGET', entityId: 'old', until: null }, { entityType: 'AD_TARGET', entityId: 'open', until: soon }, { entityType: 'AD_TARGET', entityId: 'over', until: gone }])
    expect([...await mutedKeys('rules')]).toEqual(['AD_TARGET|old', 'AD_TARGET|open'])
  })
  it('of an idea lets it be counted again', async () => {
    const r = (entityId: string, until: Date | null) => ({ entityType: 'RECOMMENDATION', entityId, createdBy: 'user:1', createdAt: past, until })
    db.adsSuggestionMute.findMany.mockResolvedValueOnce([r('bid:a', null), r('bid:b', new Date(now.getTime() + 1)), r('bid:c', past)])
    expect([...(await recommendationMuteKeys(now)).hidden]).toEqual(['RECOMMENDATION|bid:a', 'RECOMMENDATION|bid:b'])
  })
})

describe('a word of a person besides a yes', () => {
  it('quiet for some days keeps its end and who said it', async () => {
    db.adsRuleSuggestion.findUnique.mockResolvedValue({ id: 's1', entityType: 'AD_TARGET', entityId: 't1', entityName: 'kettle', marketplace: 'IT', status: 'pending' })
    await muteSuggestion('s1', { by: 'user:7', until: soon })
    expect(db.adsSuggestionMute.upsert).toHaveBeenCalledWith(expect.objectContaining({ create: expect.objectContaining({ until: soon, createdBy: 'user:7' }), update: { until: soon, createdBy: 'user:7' } }))
  })
  it('each question is answered where it lives, and one that is gone says so', async () => {
    db.adsRuleSuggestion.findUnique.mockResolvedValue(null)
    decide.mockResolvedValueOnce([{ id: 'p1', ok: true, detail: 'snoozed' }])
    const out = await answerAsks('quiet', [{ from: 'rule', ref: 's9' }, { from: 'ebay', ref: 'p1' }, { from: 'idea', ref: 'bid:t1', label: 'kettle' }, { from: 'asked', ref: 'a1' }], { by: 'user:7', days: 30, mayEbay: true })
    expect(out.map((o) => [o.id, o.ok])).toEqual([['rule:s9', false], ['ebay:p1', true], ['idea:bid:t1', true], ['asked:a1', false]])
    expect(out[0]!.error).toMatch(/not there any more/)
    expect(decide).toHaveBeenCalledWith('7', ['p1'], 'reject', 30)
  })
  it('a no to an idea lasts 7 days; for good on eBay is its longest time', async () => {
    await answerAsks('no', [{ from: 'idea', ref: 'bid:t1' }], { by: 'user:7', days: null, mayEbay: true })
    const row = (db.adsSuggestionMute.upsert.mock.calls[0]![0] as { create: { reason: string; until: Date } }).create
    expect(row.reason).toBe('no'); expect(Math.round((row.until.getTime() - Date.now()) / 86_400_000)).toBe(7)
    await answerAsks('quiet', [{ from: 'ebay', ref: 'p2' }], { by: 'user:7', days: null, mayEbay: true })
    expect(decide).toHaveBeenLastCalledWith('7', ['p2'], 'reject', 3650)
  })
  it('🔴 a question of eBay needs the right to change the automation, as at its own door: no word of that person arrives there; a rule of Amazon and an idea do not need it', async () => {
    for (const say of ['no', 'quiet', 'again', 'wake'] as const) {
      const out = await answerAsks(say, [{ from: 'ebay', ref: 'p1' }, { from: 'rule', ref: 's1' }, { from: 'idea', ref: 'bid:t1' }], { by: 'user:7', days: null, mayEbay: false })
      expect(out[0], say).toEqual({ id: 'ebay:p1', ok: false, error: 'The question of an eBay rule needs the permission to change ads automation' }); expect(out[1]!.error, say).not.toMatch(/permission/); expect(out[2]!.ok, say).toBe(true)
    }
    expect([decide.mock.calls.length, db.ebayAdsProposal.updateMany.mock.calls.length]).toEqual([0, 0])
    // The one of Amazon went on to where its question lives.
    expect(db.adsRuleSuggestion.findUnique.mock.calls.length).toBeGreaterThan(0)
  })
})
