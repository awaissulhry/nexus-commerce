import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { orderPeopleOf, personChipsOf, type MemberFace } from './record/overview/people'
import { requestHeadOf, requestTitleOf } from './draft/request-title'
import { addPeopleOf, requestChatOf } from './draft/view/DraftOverview'
import { onChatInfoAsk, takePendingAdd, type ChatInfoAsk } from '../../../lib/chat-panel/profile/bus'
import type { FrameDoor } from '../../_shared/record-frame/model'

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

// ---- item 3: S2-17 the Sent page (prototype chat.js:28 the chat's title; rec.js:104 People → app.js:119 `chatPeople`) --------------------
describe('owr-s2-42 item 3 — the Sent page: the chat\'s title is the band\'s; "+ Add people" opens the confirmed order\'s door', () => {
  const words = { draft: 'Draft order', newOrder: 'New order' }

  it('(a) ONE head for the band and the chat: the band read\'s number + subject, else the draft\'s; "<number> · New order" with no subject', () => {
    expect(requestTitleOf(requestHeadOf({ number: 'SEED-RQ-0001', subject: null }, { number: null, subject: 'old' }), words)).toBe('SEED-RQ-0001 · New order')
    expect(requestTitleOf(requestHeadOf(null, { number: 'SEED-RQ-0001', subject: 'Race suits 2027' }), words)).toBe('SEED-RQ-0001 · Race suits 2027')
    expect(requestTitleOf(requestHeadOf(null, { number: null }), words)).toBe('Draft order · New order')
    expect(requestHeadOf(undefined, undefined)).toEqual({ number: null, subject: null })
  })

  it('(a) the page\'s chat title goes through it — never draftTitleOf (the first line\'s style "SEED-JKT-01 Seed leather jacket")', () => {
    const page = read('./draft/OfficeDraftPage.tsx')
    expect(page).toContain("const title = record ? requestTitleOf(requestHeadOf(band, record.request), { draft: flow('owr.band.draft'), newOrder: flow('owr.band.newOrder') }) : ''")
    expect(page).not.toContain('const title = record ? draftTitleOf(')
    expect(page).toContain('title={title} recordLabel={title}')
    // the band reads the same helper
    expect(read('./draft/view/OfficeDraftView.tsx')).toContain('const { number, subject } = requestHeadOf(model.band, record?.request)')
  })

  it('(b) a Sent order in the chat panel: the panel at the record, then ITS chat info with the Add people box open (S1\'s door, no copy)', () => {
    const asks: ChatInfoAsk[] = []
    const stop = onChatInfoAsk((ask) => void asks.push(ask))
    const steps: string[] = []
    const chat = requestChatOf({ id: 'rq-1', status: 'SENT' }, true)
    expect(chat).toEqual({ recordType: 'PortalOrderRequest', recordId: 'rq-1' })
    const add = addPeopleOf(true, { openDoor: (door: FrameDoor) => void steps.push(`door:${door}`), showThread: () => void steps.push('show') }, chat)
    add?.()
    stop()
    expect(steps).toEqual(['show'])
    expect(asks).toEqual([{ chat: { recordType: 'PortalOrderRequest', recordId: 'rq-1' }, add: true, opened: true }])
    expect(takePendingAdd({ recordType: 'PortalOrderRequest', recordId: 'rq-1' })).toBe(true)
  })

  it('(b) a Draft (S1\'s chat reads no draft) or no chat panel: today\'s Followers door; a reader who may not: no door', () => {
    expect(requestChatOf({ id: 'rq-1', status: 'DRAFT' }, true)).toBeNull()
    expect(requestChatOf({ id: 'rq-1', status: 'SENT' }, false)).toBeNull()
    const doors: FrameDoor[] = []
    addPeopleOf(true, { openDoor: (door: FrameDoor) => void doors.push(door), showThread: () => undefined }, null)?.()
    expect(doors).toEqual(['followers'])
    expect(addPeopleOf(false, { openDoor: () => undefined, showThread: () => undefined }, { recordType: 'PortalOrderRequest', recordId: 'rq-1' })).toBeNull()
  })

  it('(b) the Sent page hands its frame the record (its chat in the ONE panel, as the confirmed order\'s); the view imports S1\'s bus, never a copy', () => {
    const view = read('./draft/view/OfficeDraftView.tsx')
    expect(view).toContain("{...(record.request.status === 'SENT' ? { record: { type: 'PortalOrderRequest', id: record.request.id } } : {})}")
    const overview = read('./draft/view/DraftOverview.tsx')
    expect(overview).toContain("import { askChatInfo } from '../../../../../lib/chat-panel/profile/bus'")
    expect(overview).toContain('askChatInfo(chat, { add: true, opened: true })')
    expect(overview).not.toContain("'/chat/threads/")
  })
})
