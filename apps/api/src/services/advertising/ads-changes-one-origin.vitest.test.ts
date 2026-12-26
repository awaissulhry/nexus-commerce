/**
 * The change feed of one rule or one schedule is a search of its own: on a busy account its older changes, and their undo,
 * stay there. The database here is a list that knows `in`, the order and `take`.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'

const RULE = 'cmaaaaaaaaaaaaaaaaaaaaaa1', at = (minutes: number) => new Date(Date.now() - minutes * 60_000)
type Row = Record<string, unknown>
const { db, list } = vi.hoisted(() => ({
  db: { hist: [] as Row[], log: [] as Row[] },
  list: (rows: () => Row[], who: string, when: string) => async (q: { where: Record<string, { in?: string[] }>; take?: number }) =>
    rows().filter((r) => [who, 'actionType'].every((k) => !q.where[k]?.in || q.where[k]!.in!.includes(String(r[k])))).sort((a, b) => Number(b[when]) - Number(a[when])).slice(0, q.take),
}))
vi.mock('../../db.js', () => ({ default: new Proxy({
  campaignBidHistory: { findMany: list(() => db.hist, 'changedBy', 'changedAt') },
  advertisingActionLog: { findMany: list(() => db.log, 'userId', 'createdAt') },
  userProfile: { findMany: async (q: { where: { id: { in: string[] } } }) => (q.where.id.in.includes('u1') ? [{ id: 'u1', displayName: 'Kim', email: 'kim@example.test' }] : []) },
  automationRule: { findMany: async () => [{ id: 'cmaaaaaaaaaaaaaaaaaaaaaa1', name: 'Winners get more' }] },
} as Record<string, unknown>, { get: (t, k) => t[String(k)] ?? { findMany: async () => [] } }) }))
import { actorsOfOrigin, listChanges, opsOfField, parseActor } from './ads-changes.service.js'

const change = (id: string, actor: string, minutes: number, from: number, to: number) => {
  db.hist.push({ id: `h${id}`, entityType: 'CAMPAIGN', entityId: `c${id}`, campaignId: `c${id}`, field: 'dailyBudget', oldValue: String(from), newValue: String(to), changedAt: at(minutes), changedBy: actor, reason: null })
  db.log.push({ id: `l${id}`, createdAt: at(minutes), actionType: 'AD_BUDGET_UPDATE', entityType: 'CAMPAIGN', entityId: `c${id}`, userId: actor, amazonResponseStatus: 'SUCCESS', rolledBackAt: null, payloadBefore: { dailyBudget: from }, payloadAfter: { dailyBudget: to }, evidence: null, outboundQueueId: null })
}
beforeEach(() => { db.hist = []; db.log = [] })

describe('the changes of one rule', () => {
  it('are found, with their undo, behind more changes of others than the feed reads', async () => {
    change('mine', `automation:${RULE}`, 600, 10, 12)
    for (let i = 0; i < 30; i++) change(`other${i}`, 'user:u1', i + 1, 5, 6)
    const { items } = await listChanges({ originKind: 'rule', originId: RULE, limit: 2 })
    expect(items.map((r) => [r.entity.id, r.origin.name, r.undoable, r.undoActionLogId, r.delivery?.state])).toEqual([['cmine', 'Winners get more', true, 'lmine', 'APPLIED']])
  })
  it('never show the changes of another writer', async () => {
    change('a', `automation:automation:${RULE}`, 5, 1, 2); change('b', 'automation:cmbbbbbbbbbbbbbbbbbbbbbb2', 4, 1, 2)
    expect((await listChanges({ originKind: 'rule', originId: RULE })).items.map((r) => r.entity.id)).toEqual(['ca'])
    expect((await listChanges({ originKind: 'rule', originId: RULE, actors: ['user:u1'] })).items).toEqual([])
  })
})

describe('the changes of one field', () => {
  it('are found, with their undo, behind more writes of other fields than the feed reads', async () => {
    change('mine', 'user:u1', 600, 10, 12)
    for (let i = 0; i < 30; i++) db.log.push({ id: `b${i}`, createdAt: at(i + 1), actionType: 'AD_BID_UPDATE', entityType: 'AD_TARGET', entityId: `t${i}`, userId: 'automation:rank-x', amazonResponseStatus: 'SUCCESS', rolledBackAt: null, payloadBefore: { bidCents: 1 }, payloadAfter: { bidCents: 2 }, evidence: null, outboundQueueId: null })
    const { items } = await listChanges({ field: 'dailyBudget', limit: 2 })
    expect(items.map((r) => [r.entity.id, r.field, r.undoable, r.undoActionLogId])).toEqual([['cmine', 'dailyBudget', true, 'lmine']])
    expect((await listChanges({ limit: 2 })).items.map((r) => r.field)).toEqual(['AD_BID_UPDATE', 'AD_BID_UPDATE'])
  })
  it('places keep the note of a change that was stopped; a field nobody pairs reads all, as before', () => {
    expect([opsOfField('PLACEMENT_TOP'), opsOfField('bid'), opsOfField('state'), opsOfField(undefined)]).toEqual([['update_placement_bidding', 'stopped_placement_change'], ['AD_BID_UPDATE'], null, null])
  })
})

it('every actor it searches for reads back as the same one', () => {
  for (const [kind, id] of [['rule', RULE], ['schedule', 's1'], ['plan', 'p1'], ['manual', 'u1']] as const) {
    const actors = actorsOfOrigin(kind, id)!
    expect(actors.length, kind).toBeGreaterThan(0)
    for (const a of actors) expect(parseActor(a).origin, a).toMatchObject({ kind, id })
  }
  expect([actorsOfOrigin('job', 'x'), actorsOfOrigin('rule', undefined), actorsOfOrigin(undefined, 'x')]).toEqual([null, null, null])
})
it('🔴 a change by hand has the name of its person, and never says that somebody was "deleted"', async () => {
  change('a', 'user:u1', 5, 1, 2); change('b', 'user:gone', 4, 1, 2); change('c', 'user:console', 3, 1, 2)
  expect((await listChanges({})).items.map((r) => r.origin.name).sort()).toEqual(['A person', 'A person', 'Kim'])
})
