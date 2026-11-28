import { describe, expect, it } from 'vitest'
import { structureChangesOf, type ChangeAuditRow } from './changes'

/**
 * owb-ss-lm4c — "Changes" of Order structures (prototype rules.js rulesPage, rlog): one change per request, newest first, with the
 * facts its words need. Made-up ids.
 */

let n = 0
const row = (requestId: string, action: string, recordType: string, recordId: string, before: unknown, after: unknown): ChangeAuditRow => ({
  id: `a-${++n}`,
  at: `2026-11-28T10:00:${String(60 - n).padStart(2, '0')}.000Z`,
  requestId,
  audience: 'OFFICE',
  actorId: 'user-sam',
  action,
  recordType,
  recordId,
  before,
  after,
})

describe('the changes of the rules and structures, one per request', () => {
  it('a new rule and the rules it moved down are ONE change; a request of moves only is the rule that went up; on/off; closed; a structure; one order by hand', () => {
    const rows = [
      row('q-hand', 'production.setOrderStructure', 'SalesOrder', 'order-1', { byHand: null }, { byHand: { structureId: 's-race', why: 'Show piece' } }),
      row('q-back', 'production.endOrderStructure', 'SalesOrder', 'order-2', { byHand: { structureId: null, why: 'x' } }, { byHand: null, backToTheRules: true }),
      row('q-off', 'production.updateStructureRule', 'OrderStructureRule', 'r-vest', { partyId: null, category: 'VEST', structureId: 's-race', active: true, note: null }, { partyId: null, category: 'VEST', structureId: 's-race', active: false, note: null }),
      row('q-move', 'production.moveStructureRule', 'OrderStructureRule', 'r-vest', { sortOrder: 1 }, { sortOrder: 2 }),
      row('q-move', 'production.moveStructureRule', 'OrderStructureRule', 'r-gloves', { sortOrder: 2 }, { sortOrder: 1 }),
      row('q-add', 'production.moveStructureRule', 'OrderStructureRule', 'r-gloves', { sortOrder: 1 }, { sortOrder: 2 }),
      row('q-add', 'production.createStructureRule', 'OrderStructureRule', 'r-vest', null, { sortOrder: 1, partyId: null, category: 'VEST', structureId: 's-race', note: null, placedBy: 'BODY' }),
      row('q-close', 'production.closeStructureRule', 'OrderStructureRule', 'r-old', { closed: false, sortOrder: 3 }, { closed: true }),
      row('q-s', 'production.createOrderStructure', 'OrderStructure', 's-race', null, { name: 'Race team', teamIds: [], peopleUserIds: [], note: null }),
      row('q-other', 'production.replanOrderTeams', 'SalesOrder', 'order-1', null, {}),
    ]
    const changes = structureChangesOf(rows)
    expect(changes.map((change) => change.kind)).toEqual(['ORDER_BY_HAND', 'ORDER_BACK', 'RULE_OFF', 'RULE_MOVED', 'RULE_ADDED', 'RULE_CLOSED', 'STRUCTURE_ADDED'])
    const [hand, back, off, moved, added, closed, structure] = changes
    expect(hand).toMatchObject({ orderId: 'order-1', structureId: 's-race', ruleId: null })
    expect(back).toMatchObject({ orderId: 'order-2', structureId: null })
    expect(off).toMatchObject({ ruleId: 'r-vest', when: { partyId: null, category: 'VEST' }, wasWhen: null, structureId: 's-race' })
    expect(moved).toMatchObject({ ruleId: 'r-gloves', place: 1, when: null })
    expect(added).toMatchObject({ ruleId: 'r-vest', place: 1, when: { partyId: null, category: 'VEST' }, structureId: 's-race' })
    expect(closed).toMatchObject({ ruleId: 'r-old', place: 3 })
    expect(structure).toMatchObject({ structureId: 's-race', structureName: 'Race team' })
  })

  it('a changed rule says its when and structure before and after; a note alone is a change without a before', () => {
    const [changed, note] = structureChangesOf([
      row('q-1', 'production.updateStructureRule', 'OrderStructureRule', 'r-1', { partyId: 'p-1', category: 'GLOVES', structureId: 's-1', active: true, note: null }, { partyId: 'p-1', category: 'SUIT', structureId: 's-2', active: true, note: null }),
      row('q-2', 'production.updateStructureRule', 'OrderStructureRule', 'r-1', { partyId: 'p-1', category: 'SUIT', structureId: 's-2', active: true, note: null }, { partyId: 'p-1', category: 'SUIT', structureId: 's-2', active: true, note: 'Made-up note' }),
    ])
    expect(changed).toMatchObject({ kind: 'RULE_CHANGED', when: { partyId: 'p-1', category: 'SUIT' }, wasWhen: { partyId: 'p-1', category: 'GLOVES' }, structureId: 's-2', wasStructureId: 's-1' })
    expect(note).toMatchObject({ kind: 'RULE_CHANGED', wasWhen: null, wasStructureId: null })
  })
})
