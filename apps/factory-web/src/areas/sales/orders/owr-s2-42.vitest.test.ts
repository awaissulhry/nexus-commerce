import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { orderPeopleOf, personChipsOf, type MemberFace } from './record/overview/people'

/**
 * owr-s2-42 — the last S2 fix PR: look round 8's S2 rows (LF2/look/S2.md "## Real-side round 8", "Next PR — S2's" 1–9) + the portal's
 * banknote. Each item's pins move to the design's truth (the prototype, read only), never loosened; every word in en AND it.
 */

const read = (path: string): string => readFileSync(new URL(path, import.meta.url), 'utf8')

// ---- item 1: r10 (prototype rec.js orderBody "ONE notice, and only on Overview") ---------------------------------------------------------
describe('owr-s2-42 item 1 — r10: on the flow face no reapproval or deposit notice over a tab (no "1 more notice" fold there)', () => {
  const view = read('./record/view/OrderRecordView.tsx')

  it('the reapproval banner ("Waiting for the customer to accept the change · Amended · rev n") stands on Overview only on the flow face', () => {
    expect(view).toContain("{order.reapprovalNeededAt && !isFinal(order) && (!model.flow || model.tab === 'overview') && (")
    // ONE reapproval banner on the page, never a second copy.
    expect(view.match(/order\.reapprovalNeededAt &&/g)?.length).toBe(1)
  })

  it('the deposit banners (overdue, not asked, open) step back on every tab of the flow face — the gate 39a gave WaitingBanner', () => {
    expect(view).toContain('{depositOverdue && depositRequest && notOverview && notMoney && !model.flow && <Banner')
    expect(view).toContain("{gate.state === 'MISSING' && !isFinal(order) && notOverview && notMoney && !model.flow && <Banner")
    expect(view).toContain("{gate.state === 'WAITING' && !depositOverdue && depositRequest && notOverview /* F-OO-111 */ && notMoney && !model.flow /* owr-s2-42 item 1 */ && <Banner")
    // 39a's gate, unchanged beside them.
    expect(view).toContain('{model.depth && notOverview /* F-OO-111 */ && !model.flow && <WaitingBanner')
  })

  it('Overview keeps the deposit strip with its doors (one place per fact); the older face keeps every banner as before', () => {
    expect(read('./record/overview/where.ts')).toContain("strips.push({ key: 'deposit', kind: 'deposit'")
    // The older face (no flow): the reapproval on every tab, the deposit on every tab but Overview and Money (F-OO-111, F-OM-fx3).
    expect(view.match(/notOverview/g)?.length).toBe(5)
    expect(view.match(/notMoney/g)?.length).toBe(6)
  })
})

// ---- item 2: S2-41 ONE count (prototype rec.js:104 `n: membersOf(o.id).length || null`) ------------------------------------------------
describe('owr-s2-42 item 2 — the People card counts the chat\'s members, the band\'s number; the role chips stay, not counted', () => {
  const face = (key: string, name: string): MemberFace => ({ key, userId: key.replace('u:', ''), name, hidden: false })
  // The look copy's SEED-SO-0001 after round 8's write: the buyer and the designer in the chat; the supervisor and the backup from production.
  const members = [face('u:u-buyer', 'Seed Portal Buyer'), face('u:u-dario', 'Dario Designer')]
  const production = { supervisor: { id: 'u-sup', name: 'Seed Production Supervisor', active: true, from: 'ORDER' as const, me: false }, backup: { id: 'u-bak', name: 'Seed Production Backup', active: true }, answersCustomer: { id: 'u-sup', name: 'Seed Production Supervisor', active: true }, places: [] }

  it('two members, four chips: the count is 2 (the band\'s "2 people"), the chips are 4 (the supervisor and the backup stay in the card)', () => {
    const onOrder = orderPeopleOf(members, () => '')
    expect(onOrder.length).toBe(2)
    expect(personChipsOf(onOrder, production).length).toBe(4)
  })

  it('the card passes the members\' number as its count; the band\'s own faces go through the SAME rule (orderPeopleOf)', () => {
    const card = read('./record/view/overview/PeopleCard.tsx')
    expect(card).toContain('<FlowPeople members={members} count={onOrder.length} chips={personChipsOf(onOrder, ')
    expect(card).toContain('count={count /* owr-s2-42 item 2: the members only (0: no count) */}')
    expect(card).not.toContain('count={chips.length}')
    const view = read('./record/view/OrderRecordView.tsx')
    expect(view).toContain("flowMembers?.state === 'ready' ? orderPeopleOf(flowMembers.people, () => '') : order.people")
    expect(view).not.toContain('flowMembers.people.flatMap(')
  })

  it('a hidden face or a member twice is never counted twice nor at all (one rule for both numbers)', () => {
    const twice = [...members, face('u:u-buyer', 'Seed Portal Buyer'), { key: 'factory:1', userId: null, name: null, hidden: true }]
    expect(orderPeopleOf(twice, () => '').length).toBe(2)
  })
})
