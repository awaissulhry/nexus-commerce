/**
 * The change feed of one rule or one schedule is a search of its own: on a busy account its older changes, and their undo,
 * stay there. The database here is a list that knows `in`, the order and `take`.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'

const RULE = 'cmaaaaaaaaaaaaaaaaaaaaaa1', at = (minutes: number) => new Date(Date.now() - minutes * 60_000)
type Row = Record<string, unknown>
const { db, list } = vi.hoisted(() => ({
  db: { hist: [] as Row[], log: [] as Row[], broken: false },
  list: (rows: () => Row[], who: string, when: string) => async (q: { where: Record<string, { in?: string[] }>; take?: number }) =>
    rows().filter((r) => [who, 'actionType'].every((k) => !q.where[k]?.in || q.where[k]!.in!.includes(String(r[k])))).sort((a, b) => Number(b[when]) - Number(a[when])).slice(0, q.take),
}))
vi.mock('../../db.js', () => ({ default: new Proxy({
  campaignBidHistory: { findMany: list(() => db.hist, 'changedBy', 'changedAt') },
  advertisingActionLog: { findMany: list(() => db.log, 'userId', 'createdAt') },
  userProfile: { findMany: async (q: { where: { id: { in: string[] } } }) => (q.where.id.in.includes('u1') ? [{ id: 'u1', displayName: 'Kim', email: 'kim@example.test' }] : []) },
  adMutation: { findMany: async () => { if (db.broken) throw new Error('no answer'); return [] } },
  automationRule: { findMany: async () => [{ id: 'cmaaaaaaaaaaaaaaaaaaaaaa1', name: 'Winners get more' }] },
} as Record<string, unknown>, { get: (t, k) => t[String(k)] ?? { findMany: async () => [] } }) }))
import { actorsOfOrigin, listChanges, opsOfField, parseActor } from './ads-changes.service.js'

const change = (id: string, actor: string, minutes: number, from: number, to: number) => {
  db.hist.push({ id: `h${id}`, entityType: 'CAMPAIGN', entityId: `c${id}`, campaignId: `c${id}`, field: 'dailyBudget', oldValue: String(from), newValue: String(to), changedAt: at(minutes), changedBy: actor, reason: null })
  db.log.push({ id: `l${id}`, createdAt: at(minutes), actionType: 'AD_BUDGET_UPDATE', entityType: 'CAMPAIGN', entityId: `c${id}`, userId: actor, amazonResponseStatus: 'SUCCESS', rolledBackAt: null, payloadBefore: { dailyBudget: from }, payloadAfter: { dailyBudget: to }, evidence: null, outboundQueueId: null })
}
beforeEach(() => { db.hist = []; db.log = []; db.broken = false })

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

describe('a reader of a whole time', () => {
  it('🔴 hears from when on every line is here, when there are more lines than it reads', async () => {
    for (let i = 0; i < 6; i++) change(`c${i}`, 'user:u1', (i + 1) * 10, 5, 6)
    const cut = await listChanges({ limit: 4, most: 4 }), whole = await listChanges({ limit: 50, most: 50 })
    expect([cut.items.length, cut.items.at(-1)!.at.getTime() === cut.readFrom!.getTime()]).toEqual([4, true])
    expect([whole.items.length, whole.readFrom]).toEqual([6, null])
  })
  it('🔴 also when one table alone has more: its older lines are missing, though the list is short', async () => {
    for (let i = 0; i < 3; i++) change(`c${i}`, 'user:u1', (i + 1) * 10, 5, 6)
    // Lines of the other table that the first one says already: they leave the list, but they filled the read.
    for (let i = 0; i < 9; i++) db.log.push({ ...db.log[0]!, id: `x${i}` })
    const cut = await listChanges({ limit: 8, most: 8 })
    expect(cut.items.length).toBeLessThan(8); expect(cut.readFrom).not.toBeNull()
  })
  it('🔴 what became of them could not be read: it says so, and calls no change "on its way" for it', async () => {
    change('a', 'user:u1', 5, 1, 2); db.log[0]!.amazonResponseStatus = 'PENDING'
    expect((await listChanges({ limit: 9, most: 9 })).items[0]!.delivery?.state).toBe('PENDING')
    db.broken = true
    const { items, deliveryUnread } = await listChanges({ limit: 9, most: 9 })
    expect([items.length, items[0]!.delivery, deliveryUnread]).toEqual([1, null, true])
  })
  it('a page of the feed answers as before: no such word in it', async () => { change('a', 'user:u1', 5, 1, 2); expect(Object.keys(await listChanges({}))).not.toContain('readFrom') })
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
